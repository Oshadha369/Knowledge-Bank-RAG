"""The whole path: a real HTTP request, a real token, a real database and real counters."""

import asyncio
import uuid
from collections.abc import Iterator
from typing import Any

import asyncpg
import pytest
from fastapi import APIRouter, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text
from valkey.asyncio import Valkey

from kb_api.auth.dependencies import CurrentUser, UserDb
from kb_api.main import create_app
from tests.conftest import VALKEY_URL, Database, make_settings

from .support import Signer, Source

ES = Signer("key-es")


def run(coro: Any) -> Any:
    return asyncio.run(coro)


def query(database: Database, sql: str, *args: Any) -> list[asyncpg.Record]:
    async def go() -> list[asyncpg.Record]:
        connection = await asyncpg.connect(database.owner_url)
        try:
            return list(await connection.fetch(sql, *args))
        finally:
            await connection.close()

    return run(go())


def build(database: Database, source: Source | None = None, **settings: Any) -> FastAPI:
    config = make_settings(database_url=database.app_url, **settings)
    app = create_app(config, key_fetch=source or Source(ES))
    router = APIRouter(prefix="/api/v1/_t")

    @router.get("/who")
    async def who(person: CurrentUser) -> dict[str, str | None]:
        return {"id": str(person.user_id), "email": person.email, "name": person.display_name}

    @router.post("/shelves")
    async def add_shelf(db: UserDb, name: str) -> None:
        await db.execute(
            text(
                "INSERT INTO shelves (user_id, name, color, icon, position) "
                "VALUES (app_user_id(), :name, 'red', 'book', 0)"
            ),
            {"name": name},
        )

    @router.get("/shelves")
    async def shelves(db: UserDb) -> list[str]:
        return list((await db.execute(text("SELECT name FROM shelves ORDER BY name"))).scalars())

    @router.post("/commit-fails")
    async def commit_fails(db: UserDb) -> str:
        await db.execute(
            text("CREATE TEMP TABLE twice (x int, UNIQUE (x) DEFERRABLE INITIALLY DEFERRED)")
        )
        await db.execute(text("INSERT INTO twice VALUES (1), (1)"))
        return "this answer must not be sent: the commit fails first"

    app.include_router(router)
    return app


@pytest.fixture
def web(database: Database, fresh_counters: None) -> Iterator[TestClient]:
    run(_clean(database))
    with TestClient(build(database), raise_server_exceptions=False) as client:
        yield client


async def _clean(database: Database) -> None:
    connection = await asyncpg.connect(database.owner_url)
    try:
        await connection.execute("TRUNCATE profiles CASCADE")
    finally:
        await connection.close()


@pytest.fixture
def fresh_counters() -> None:
    """Valkey database 15 emptied, so earlier requests do not count against this test."""

    async def flush() -> None:
        client = Valkey.from_url(VALKEY_URL, socket_connect_timeout=2)
        try:
            await client.flushdb()
        except Exception as problem:  # not skipped: a missing Valkey must fail the run
            pytest.fail(
                f"No test Valkey ({type(problem).__name__}): `docker compose up -d cache`.",
                pytrace=False,
            )
        finally:
            await client.aclose()

    run(flush())


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def person(**claims: Any) -> tuple[uuid.UUID, dict[str, str]]:
    who = uuid.uuid4()
    return who, bearer(ES.token({"sub": str(who), **claims}))


# Signing in


@pytest.mark.parametrize(
    "header",
    [None, "", "Bearer", "Bearer ", "Basic dXNlcjpwYXNz", "Token abc", "bearer"],
)
def test_no_usable_token_means_please_sign_in(web: TestClient, header: str | None) -> None:
    sent = {} if header is None else {"Authorization": header}
    response = web.get("/api/v1/_t/who", headers=sent)
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "token_missing"
    assert response.headers["www-authenticate"] == "Bearer"


def test_the_word_bearer_may_be_written_in_any_case(web: TestClient) -> None:
    _, headers = person()
    assert (
        web.get(
            "/api/v1/_t/who", headers={"Authorization": "BEARER " + headers["Authorization"][7:]}
        ).status_code
        == 200
    )


def test_a_good_token_is_accepted_and_says_who(web: TestClient) -> None:
    who, headers = person(email="ann@example.com")
    response = web.get("/api/v1/_t/who", headers=headers)
    assert response.status_code == 200
    assert response.json() == {"id": str(who), "email": "ann@example.com", "name": "Sam Reader"}


def test_an_expired_token_says_so(web: TestClient) -> None:
    _, headers = person(exp=1_000)
    response = web.get("/api/v1/_t/who", headers=headers)
    assert (response.status_code, response.json()["error"]["code"]) == (401, "token_expired")


def test_a_forged_token_is_refused(web: TestClient) -> None:
    forger = Signer("key-es")
    response = web.get("/api/v1/_t/who", headers=bearer(forger.token()))
    assert (response.status_code, response.json()["error"]["code"]) == (401, "token_invalid")


def test_a_huge_token_is_refused_before_it_is_read(web: TestClient) -> None:
    response = web.get("/api/v1/_t/who", headers=bearer("a" * 9000))
    assert (response.status_code, response.json()["error"]["code"]) == (401, "token_invalid")


def test_the_error_never_repeats_the_token(web: TestClient) -> None:
    secret = "eyJ.secret-looking-value.sig"  # noqa: S105
    response = web.get("/api/v1/_t/who", headers=bearer(secret))
    assert "secret-looking-value" not in response.text


def test_the_sign_in_service_being_down_is_a_503_not_a_401(
    database: Database, fresh_counters: None
) -> None:
    source = Source(ES)
    source.broken = True
    with TestClient(build(database, source), raise_server_exceptions=False) as client:
        _, headers = person()
        response = client.get("/api/v1/_t/who", headers=headers)
    assert (response.status_code, response.json()["error"]["code"]) == (503, "provider_unavailable")


# The person's own data


def test_a_first_visit_creates_the_profile_and_later_visits_leave_it_alone(
    web: TestClient, database: Database
) -> None:
    who, headers = person(user_metadata={"display_name": "Ann"})
    assert web.get("/api/v1/_t/shelves", headers=headers).status_code == 200
    rows = query(database, "SELECT id, display_name FROM profiles")
    assert [(row["id"], row["display_name"]) for row in rows] == [(who, "Ann")]
    other = bearer(ES.token({"sub": str(who), "user_metadata": {"display_name": "Changed"}}))
    web.get("/api/v1/_t/shelves", headers=other)
    assert query(database, "SELECT display_name FROM profiles")[0]["display_name"] == "Ann"


def test_two_people_never_see_each_other_s_rows(web: TestClient) -> None:
    _, ann = person()
    _, ben = person()
    assert (
        web.post("/api/v1/_t/shelves", params={"name": "Ann's secrets"}, headers=ann).status_code
        == 200
    )
    assert web.get("/api/v1/_t/shelves", headers=ann).json() == ["Ann's secrets"]
    assert web.get("/api/v1/_t/shelves", headers=ben).json() == []


def test_the_person_comes_from_the_token_and_nothing_else_in_the_request(web: TestClient) -> None:
    ann_id, ann = person()
    _, ben = person()
    web.post("/api/v1/_t/shelves", params={"name": "Ann's secrets"}, headers=ann)
    pretend = {**ben, "X-User-Id": str(ann_id), "X-Forwarded-User": str(ann_id)}
    assert (
        web.get("/api/v1/_t/shelves", headers=pretend, params={"user_id": str(ann_id)}).json() == []
    )


def test_a_failure_at_commit_is_reported_not_hidden(web: TestClient) -> None:
    """A rule that is only checked when the transaction ends, broken on purpose by the route."""
    _, headers = person()
    response = web.post("/api/v1/_t/commit-fails", headers=headers)
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "internal_error"


# Limits


def test_a_person_over_the_limit_is_asked_to_wait(database: Database, fresh_counters: None) -> None:
    with TestClient(build(database, rate_limit_per_minute=3), raise_server_exceptions=False) as web:
        _, ann = person()
        _, ben = person()
        assert [web.get("/api/v1/_t/who", headers=ann).status_code for _ in range(3)] == [200] * 3
        blocked = web.get("/api/v1/_t/who", headers=ann)
        assert blocked.status_code == 429
        assert blocked.json()["error"]["code"] == "rate_limited"
        assert 1 <= int(blocked.headers["retry-after"]) <= 60
        assert (
            web.get("/api/v1/_t/who", headers=ben).status_code == 200
        )  # someone else is unaffected


def test_a_flood_of_bad_tokens_from_one_address_is_slowed(
    database: Database, fresh_counters: None
) -> None:
    with TestClient(build(database, rate_limit_per_minute=2), raise_server_exceptions=False) as web:
        codes = [web.get("/api/v1/_t/who", headers=bearer("bad")).status_code for _ in range(25)]
    assert codes[:20] == [401] * 20  # the address allowance is ten times a person's
    assert 429 in codes[20:]


def test_the_health_check_is_never_counted(database: Database, fresh_counters: None) -> None:
    with TestClient(build(database, rate_limit_per_minute=1), raise_server_exceptions=False) as web:
        assert {web.get("/api/v1/health").status_code for _ in range(30)} == {200}


def test_when_the_counters_are_down_people_can_still_work(
    database: Database, fresh_counters: None
) -> None:
    app = build(database, valkey_url="valkey://127.0.0.1:1/0")  # nothing listens there
    with TestClient(app, raise_server_exceptions=False) as web:
        _, headers = person()
        assert web.get("/api/v1/_t/who", headers=headers).status_code == 200


# Nothing is public by accident

PUBLIC = {"/api/v1/health", "/openapi.json", "/docs", "/docs/oauth2-redirect", "/redoc"}


def test_every_route_except_the_health_check_needs_a_signed_in_person(settings: Any) -> None:
    """Read from the OpenAPI file, so a route added later without sign-in fails this test."""
    app = create_app(settings)
    app.include_router(_example_protected_router())
    document = app.openapi()
    open_routes = {
        path
        for path, methods in document["paths"].items()
        for operation in methods.values()
        if "security" not in operation
    }
    assert open_routes == {"/api/v1/health"}
    assert "/api/v1/_example" in document["paths"]  # the check does see routes added later


def _example_protected_router() -> APIRouter:
    router = APIRouter()

    @router.get("/api/v1/_example")
    async def example(person: CurrentUser) -> str:
        return str(person.user_id)

    return router
