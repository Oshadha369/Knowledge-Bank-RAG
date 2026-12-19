"""The profile, the data export and deleting an account, over real HTTP with a real database."""

import threading
import uuid
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, ClassVar
from uuid import UUID

import pytest

from kb_api.account.supabase_admin import AuthAdminUnavailable, SupabaseAdmin
from tests.conftest import Database

from .conftest import FakeStore, Person, owner_query
from .test_chat import PLANTS, ROOTS, ask, new_chat, ready_book


class FakeAdmin:
    """Supabase's admin API in a list."""

    def __init__(self) -> None:
        self.deleted: list[UUID] = []
        self.down = False

    async def delete_user(self, user_id: UUID) -> None:
        if self.down:
            raise AuthAdminUnavailable
        self.deleted.append(user_id)


ADMIN = FakeAdmin()


@pytest.fixture
def auth_admin() -> FakeAdmin:
    ADMIN.deleted.clear()
    ADMIN.down = False
    return ADMIN


@pytest.fixture
def limits() -> dict[str, Any]:
    return {"daily_question_limit": 7, "rate_limit_per_minute": 10_000}


def delete_me(person: Person, body: Any = None) -> Any:
    body = {"confirmation": "DELETE"} if body is None else body
    return person.http.request("DELETE", "/api/v1/me", headers=person.headers, json=body)


# Profile


def test_a_first_visit_creates_the_profile_with_the_limits(ann: Person) -> None:
    profile = ann.get("/me").json()
    assert profile["id"] == str(ann.id) and profile["email"]
    assert profile["storage_used_bytes"] == 0
    assert profile["storage_limit_bytes"] == 1024 * 1024 * 1024
    assert profile["max_file_size_bytes"] == 10_000  # the test's setting
    assert (profile["questions_today"], profile["questions_daily_limit"]) == (0, 7)
    assert profile["created_at"]


def test_usage_shows_in_the_profile(ann: Person, store: FakeStore) -> None:
    ready_book(ann, store, ann.shelf()["id"], PLANTS, "Plants")
    ask(ann, new_chat(ann), ROOTS)
    profile = ann.get("/me").json()
    assert profile["storage_used_bytes"] == len(PLANTS)
    assert profile["questions_today"] == 1


def test_the_display_name_can_be_changed(ann: Person) -> None:
    assert ann.patch("/me", {"display_name": "  Ann Lee "}).json()["display_name"] == "Ann Lee"
    assert ann.get("/me").json()["display_name"] == "Ann Lee"


@pytest.mark.parametrize("body", [{}, {"display_name": ""}, {"display_name": " "},
                                  {"display_name": "x" * 81}, {"display_name": "a\x00"},
                                  {"display_name": None}, {"display_name": "ok", "email": "x@y.z"}])  # fmt: skip
def test_a_bad_display_name_is_refused(ann: Person, body: dict[str, Any]) -> None:
    assert ann.patch("/me", body).status_code == 422


def test_each_person_sees_only_their_own_profile(ann: Person, ben: Person) -> None:
    ann.patch("/me", {"display_name": "Ann"})
    assert ben.get("/me").json()["display_name"] != "Ann"
    assert ben.get("/me").json()["id"] == str(ben.id)


# Export


def test_the_export_holds_everything_the_person_stored(
    ann: Person, ben: Person, store: FakeStore
) -> None:
    shelf = ann.shelf()
    book = ready_book(ann, store, shelf["id"], PLANTS, "Plants")
    ann.post(f"/documents/{book}/highlights", {"page": 1, "color": "pink",
                                               "rects": [{"x": 0, "y": 0, "w": 1, "h": 1}]})  # fmt: skip
    ann.post(f"/documents/{book}/bookmarks", {"page": 2})
    ann.post("/notes", {"content": "a note"})
    chat = new_chat(ann)
    ask(ann, chat, ROOTS)
    ben.shelf("Secret")
    ben.post("/notes", {"content": "not yours"})

    data = ann.get("/me/export").json()
    assert data["exported_at"] and data["profile"]["id"] == str(ann.id)
    assert [s["name"] for s in data["shelves"]] == ["Biology"]
    assert [d["id"] for d in data["documents"]] == [book]
    assert [h["color"] for h in data["highlights"]] == ["pink"]
    assert [b["page"] for b in data["bookmarks"]] == [2]
    assert [n["content"] for n in data["notes"]] == ["a note"]
    (conversation,) = data["chats"]
    assert conversation["chat"]["id"] == chat
    assert [m["role"] for m in conversation["messages"]] == ["user", "assistant"]
    assert "Secret" not in str(data) and "not yours" not in str(data)


def test_the_export_of_an_empty_account_is_empty_lists(ann: Person) -> None:
    data = ann.get("/me/export").json()
    for part in ("shelves", "documents", "highlights", "bookmarks", "notes", "chats"):
        assert data[part] == []


def test_the_export_follows_every_page(ann: Person) -> None:
    for number in range(103):
        ann.post("/notes", {"content": f"n{number}"})
    for number in range(101):
        ann.shelf(f"Shelf {number}")
    data = ann.get("/me/export").json()
    assert len(data["notes"]) == 103 and len(data["shelves"]) == 101


# Deleting


def tables_of(database: Database, person: Person) -> dict[str, int]:
    counts = {}
    for table, column in [("profiles", "id"), ("shelves", "user_id"), ("documents", "user_id"),
                          ("document_chunks", "user_id"), ("highlights", "user_id"),
                          ("bookmarks", "user_id"), ("notes", "user_id"), ("chats", "user_id"),
                          ("usage_events", "user_id")]:  # fmt: skip
        sql = f"SELECT count(*) FROM {table} WHERE {column} = $1"  # noqa: S608 - fixed names
        counts[table] = int(owner_query(database, sql, person.id)[0][0])
    counts["messages"] = int(
        owner_query(
            database,
            "SELECT count(*) FROM messages m JOIN chats c ON c.id = m.chat_id WHERE c.user_id = $1",
            person.id,
        )[0][0]
    )
    return counts


def test_deleting_an_account_removes_every_row_and_file_and_the_login(
    ann: Person, ben: Person, store: FakeStore, database: Database, auth_admin: FakeAdmin
) -> None:
    book = ready_book(ann, store, ann.shelf()["id"], PLANTS, "Plants")
    ann.post(f"/documents/{book}/highlights", {"page": 1, "color": "pink",
                                               "rects": [{"x": 0, "y": 0, "w": 1, "h": 1}]})  # fmt: skip
    ann.post(f"/documents/{book}/bookmarks", {"page": 1})
    ann.post("/notes", {"content": "a note"})
    ask(ann, new_chat(ann), ROOTS)
    theirs = ready_book(ben, store, ben.shelf()["id"], PLANTS, "Theirs")
    before = tables_of(database, ann)
    assert all(count > 0 for count in before.values()), before
    assert store.files

    assert delete_me(ann).status_code == 204

    assert tables_of(database, ann) == dict.fromkeys(before, 0)
    assert not [key for key in store.files if str(ann.id) in key]
    assert auth_admin.deleted == [ann.id]
    # Someone else's data is untouched.
    assert ben.get(f"/documents/{theirs}").json()["status"] == "ready"
    assert any(str(ben.id) in key for key in store.files)


def test_the_word_delete_must_be_typed_exactly(ann: Person, auth_admin: FakeAdmin) -> None:
    ann.shelf()
    for body in [{}, {"confirmation": "delete"}, {"confirmation": "DELETE "}, {"confirmation": ""},
                 {"confirmation": "DELETE", "extra": 1}]:  # fmt: skip
        assert delete_me(ann, body).status_code == 422
    assert delete_me(ann, "DELETE").status_code == 422
    assert auth_admin.deleted == [] and len(ann.get("/shelves").json()["items"]) == 1


def test_a_storage_failure_deletes_nothing_and_trying_again_finishes(
    ann: Person, store: FakeStore, database: Database, auth_admin: FakeAdmin
) -> None:
    ready_book(ann, store, ann.shelf()["id"], PLANTS, "Plants")
    store.down = True
    assert delete_me(ann).status_code == 503
    assert tables_of(database, ann)["documents"] == 1 and auth_admin.deleted == []
    store.down = False
    assert delete_me(ann).status_code == 204
    assert tables_of(database, ann)["documents"] == 0 and auth_admin.deleted == [ann.id]


def test_if_the_login_cannot_be_closed_the_data_is_gone_and_the_answer_says_so(
    ann: Person, store: FakeStore, database: Database, auth_admin: FakeAdmin
) -> None:
    ready_book(ann, store, ann.shelf()["id"], PLANTS, "Plants")
    auth_admin.down = True
    response = delete_me(ann)
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "account_deletion_incomplete"
    assert tables_of(database, ann)["documents"] == 0
    auth_admin.down = False
    assert delete_me(ann).status_code == 204 and auth_admin.deleted == [ann.id]


def test_an_account_with_nothing_in_it_can_be_deleted(ann: Person, auth_admin: FakeAdmin) -> None:
    assert delete_me(ann).status_code == 204


def test_account_requests_need_a_sign_in(web: Any) -> None:
    assert web.get("/api/v1/me").status_code == 401
    assert web.patch("/api/v1/me", json={"display_name": "x"}).status_code == 401
    assert web.request("DELETE", "/api/v1/me", json={"confirmation": "DELETE"}).status_code == 401
    assert web.get("/api/v1/me/export").status_code == 401


# The Supabase admin client, against a stand-in server


class Stand(BaseHTTPRequestHandler):
    seen: ClassVar[list[tuple[str, str, dict[str, str]]]] = []
    status = 200
    location: str | None = None

    def do_DELETE(self) -> None:
        Stand.seen.append((self.command, self.path, dict(self.headers)))
        self.send_response(Stand.status)
        if Stand.location:
            self.send_header("Location", Stand.location)
        self.end_headers()

    def log_message(self, *_: Any) -> None:
        pass


@pytest.fixture
def stand() -> Iterator[str]:
    Stand.seen, Stand.status, Stand.location = [], 200, None
    server = HTTPServer(("127.0.0.1", 0), Stand)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    server.server_close()


@pytest.mark.anyio
async def test_the_admin_client_asks_supabase_to_delete_the_user(stand: str) -> None:
    user = uuid.uuid4()
    await SupabaseAdmin(stand + "/", " secret-key ").delete_user(user)
    ((method, path, headers),) = Stand.seen
    assert (method, path) == ("DELETE", f"/auth/v1/admin/users/{user}")
    sent = {name.lower(): value for name, value in headers.items()}
    assert sent["apikey"] == "secret-key" and sent["authorization"] == "Bearer secret-key"


@pytest.mark.anyio
async def test_a_user_who_is_already_gone_is_fine(stand: str) -> None:
    Stand.status = 404
    await SupabaseAdmin(stand, "k").delete_user(uuid.uuid4())


@pytest.mark.anyio
@pytest.mark.parametrize("status", [401, 403, 500, 503])
async def test_a_refusal_is_reported_without_the_key(stand: str, status: int) -> None:
    Stand.status = status
    with pytest.raises(AuthAdminUnavailable) as problem:
        await SupabaseAdmin(stand, "secret-key").delete_user(uuid.uuid4())
    assert "secret-key" not in repr(problem.value)


@pytest.mark.anyio
async def test_the_key_never_follows_a_redirect(stand: str) -> None:
    Stand.status, Stand.location = 302, "http://127.0.0.1:1/elsewhere"
    with pytest.raises(AuthAdminUnavailable):
        await SupabaseAdmin(stand, "k").delete_user(uuid.uuid4())
    assert len(Stand.seen) == 1


@pytest.mark.anyio
async def test_a_server_that_cannot_be_reached_is_reported() -> None:
    with pytest.raises(AuthAdminUnavailable):
        await SupabaseAdmin("http://127.0.0.1:1", "k").delete_user(uuid.uuid4())


@pytest.mark.parametrize(("key", "kind"), [(None, "NoAdmin"), ("", "NoAdmin"), ("  ", "NoAdmin"),
                                            ("a-key", "SupabaseAdmin")])  # fmt: skip
def test_the_login_is_only_touched_when_a_service_key_is_set(key: str | None, kind: str) -> None:
    from fastapi.testclient import TestClient

    from kb_api.main import create_app
    from tests.conftest import make_settings

    extra = {} if key is None else {"supabase_service_role_key": key}
    with TestClient(create_app(make_settings(**extra))) as client:
        assert type(client.app.state.auth_admin).__name__ == kind  # type: ignore[attr-defined]


# What the security review of BE-9 found


def test_a_token_cannot_bring_a_deleted_account_back(
    ann: Person, database: Database, auth_admin: FakeAdmin
) -> None:
    ann.shelf()
    assert delete_me(ann).status_code == 204
    for response in (ann.get("/me"), ann.get("/shelves"), ann.post("/chats", {})):
        assert response.status_code == 401
        assert response.json()["error"]["code"] == "account_deleted"
    assert owner_query(database, "SELECT 1 FROM profiles WHERE id = $1", ann.id) == []
    # Refused requests write nothing: the memory of the deletion is still there.
    assert owner_query(database, "SELECT 1 FROM deleted_accounts WHERE user_id = $1", ann.id) != []
    assert delete_me(ann).status_code == 204  # trying again is harmless


def test_after_an_hour_the_same_person_may_start_again(
    ann: Person, database: Database, auth_admin: FakeAdmin
) -> None:
    delete_me(ann)
    owner_query(
        database,
        "UPDATE deleted_accounts SET deleted_at = now() - interval '2 hours' WHERE user_id = $1 "
        "RETURNING 1",
        ann.id,
    )
    assert ann.get("/me").status_code == 200  # a new, empty account (no admin key was set)
    assert ann.get("/shelves").json()["items"] == []
    # Starting again also forgets the old deletion.
    assert owner_query(database, "SELECT 1 FROM deleted_accounts WHERE user_id = $1", ann.id) == []


def test_somebody_elses_deletion_does_not_stop_me(
    ann: Person, ben: Person, auth_admin: FakeAdmin
) -> None:
    delete_me(ann)
    assert ben.get("/me").status_code == 200


def test_personal_data_is_not_cached(ann: Person) -> None:
    assert "no-store" in ann.get("/me").headers["cache-control"]
    assert "no-store" in ann.get("/me/export").headers["cache-control"]


def test_exports_and_deletions_are_limited_to_a_few_a_minute(
    ann: Person, auth_admin: FakeAdmin
) -> None:
    codes = [ann.get("/me/export").status_code for _ in range(4)]
    assert codes == [200, 200, 200, 429]
    codes = [delete_me(ann, {"confirmation": "nope"}).status_code for _ in range(4)]
    assert codes == [422] * 4  # a refused request is not counted: it never reached the call
    codes = [delete_me(ann).status_code for _ in range(4)]
    assert codes[:3] == [204] * 3 and codes[3] == 429


@pytest.mark.parametrize("key", ["has space", "line\nbreak", "tab\there", "ünï"])
def test_a_service_key_with_odd_characters_stops_the_server_at_start(key: str) -> None:
    from kb_api.config import Settings
    from tests.conftest import make_settings

    with pytest.raises(ValueError, match="supabase_service_role_key") as problem:
        make_settings(supabase_service_role_key=key)
    assert key not in str(problem.value)
    assert Settings is not None
