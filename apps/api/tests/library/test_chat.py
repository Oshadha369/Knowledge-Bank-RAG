"""The chat API through real HTTP requests, a real token, a real database and the stand-in
models: chats, the event stream, saving, scope, the daily limit, and other people's chats."""

import json
import uuid
from collections.abc import AsyncIterator
from typing import Any

import pytest

from kb_api.embeddings import ProviderBusy
from kb_api.embeddings.errors import LimitInfo
from kb_api.embeddings.fake import FakeEmbedder
from kb_api.rag.fake_model import FakeAnswerModel
from kb_api.rag.prompt import NOT_FOUND
from kb_api.rag.service import RagLimits, RagService
from tests.conftest import Database
from tests.pdfs import make_pdf

from .conftest import FakeStore, Person, owner_query

PLANTS = make_pdf(
    [
        "Plants make food from sunlight in their leaves.",
        "Roots take water from the soil. Roots also hold the plant in place.",
    ]
)
SPACE = make_pdf(["The moon orbits the earth every twenty seven days."])
ROOTS = "Where do roots take water from?"


class Scripted(FakeAnswerModel):
    """The stand-in model that can be made to fail, and records what it was asked."""

    def __init__(self) -> None:
        self.fail_after: int | None = None
        self.limit: LimitInfo | None = None
        self.prompts: list[str] = []
        self.rewrites: list[str] = []

    async def stream(self, system: str, prompt: str) -> AsyncIterator[str]:
        self.prompts.append(prompt)
        for index, word in enumerate(self._answer(prompt).split(" ")):
            if self.fail_after is not None and index >= self.fail_after:
                raise ProviderBusy("dropped", None, self.limit)
            yield word + " "

    async def complete(self, system: str, prompt: str) -> str:
        self.rewrites.append(prompt)
        return await super().complete(system, prompt)


MODEL = Scripted()


@pytest.fixture
def model() -> Scripted:
    MODEL.fail_after = None
    MODEL.limit = None
    MODEL.prompts.clear()
    MODEL.rewrites.clear()
    return MODEL


@pytest.fixture
def rag(model: Scripted) -> RagService:
    return RagService(FakeEmbedder(), model, RagLimits())


def read(person: Person, path: str, body: Any = None) -> tuple[int, list[tuple[str, Any]], Any]:
    """POSTs and reads a whole stream: the status, the events, and the body if it was not one."""
    with person.http.stream(
        "POST", f"/api/v1{path}", headers=person.headers, json=body
    ) as response:
        raw = response.read().decode()
        if "text/event-stream" not in response.headers.get("content-type", ""):
            return response.status_code, [], response.json() if raw else None
    events = []
    for block in raw.strip().split("\n\n"):
        name, data = block.split("\n")
        events.append((name.removeprefix("event: "), json.loads(data.removeprefix("data: "))))
    return response.status_code, events, None


def names(events: list[tuple[str, Any]]) -> list[str]:
    return [name for name, _ in events]


def ready_book(person: Person, store: FakeStore, shelf: str, data: bytes, name: str) -> str:
    ticket = person.upload(shelf, store, filename=f"{name}.pdf", data=data)
    assert person.post(f"/documents/{ticket['document']['id']}/complete").status_code == 202
    assert person.get(f"/documents/{ticket['document']['id']}").json()["status"] == "ready"
    return str(ticket["document"]["id"])


def new_chat(person: Person) -> str:
    response = person.post("/chats", {})
    assert response.status_code == 201, response.text
    return str(response.json()["id"])


def ask(person: Person, chat: str, content: str = ROOTS, **extra: Any) -> Any:
    return read(person, f"/chats/{chat}/messages", {"content": content, **extra})


def messages(person: Person, chat: str) -> list[dict[str, Any]]:
    body = person.get(f"/chats/{chat}/messages").json()
    assert body["next_cursor"] is None
    return list(body["items"])


@pytest.fixture
def library(ann: Person, store: FakeStore) -> dict[str, str]:
    shelf = ann.shelf()
    return {
        "shelf": shelf["id"],
        "plants": ready_book(ann, store, shelf["id"], PLANTS, "Plants"),
        "space": ready_book(ann, store, shelf["id"], SPACE, "Space"),
    }


# The list of chats


def test_a_new_chat_has_a_plain_title_and_can_be_renamed_and_deleted(ann: Person) -> None:
    chat = ann.post("/chats", {}).json()
    assert chat["title"] == "New chat"
    renamed = ann.patch(f"/chats/{chat['id']}", {"title": "  Plants  "})
    assert renamed.status_code == 200 and renamed.json()["title"] == "Plants"
    assert ann.delete(f"/chats/{chat['id']}").status_code == 204
    assert ann.get(f"/chats/{chat['id']}/messages").status_code == 404
    assert ann.delete(f"/chats/{chat['id']}").json()["error"]["code"] == "chat_not_found"


def test_a_chat_can_be_created_with_a_title_or_with_no_body_at_all(ann: Person) -> None:
    assert ann.post("/chats", {"title": "Exam"}).json()["title"] == "Exam"
    assert ann.post("/chats").json()["title"] == "New chat"


@pytest.mark.parametrize("title", ["", "   ", "x" * 121, "bad\x00title"])
def test_a_bad_title_is_refused(ann: Person, title: str) -> None:
    chat = new_chat(ann)
    assert ann.patch(f"/chats/{chat}", {"title": title}).status_code == 422
    assert ann.post("/chats", {"title": title}).status_code == 422


def test_chats_come_most_recent_first_in_pages(ann: Person) -> None:
    ids = [new_chat(ann) for _ in range(3)]
    first = ann.get("/chats?limit=2").json()
    assert [c["id"] for c in first["items"]] == [ids[2], ids[1]] and first["next_cursor"]
    rest = ann.get(f"/chats?limit=2&cursor={first['next_cursor']}").json()
    assert [c["id"] for c in rest["items"]] == [ids[0]] and rest["next_cursor"] is None
    assert ann.get("/chats?cursor=nonsense").status_code == 422


def test_a_chat_that_was_just_used_moves_to_the_top(ann: Person, library: dict[str, str]) -> None:
    older, newer = new_chat(ann), new_chat(ann)
    ask(ann, older)
    assert [c["id"] for c in ann.get("/chats").json()["items"]][:2] == [older, newer]


# Asking


def test_an_answer_streams_in_order_and_is_the_same_after_a_reload(
    ann: Person, library: dict[str, str]
) -> None:
    chat = new_chat(ann)
    status, events, _ = ask(ann, chat)
    assert status == 200
    kinds = names(events)
    assert kinds[0] == "start" and kinds[-1] == "done"
    assert kinds.count("citation") == 1 and "error" not in kinds
    assert kinds.index("citation") > max(i for i, k in enumerate(kinds) if k == "token")
    start, done = events[0][1], events[-1][1]
    streamed = "".join(data["text"] for name, data in events if name == "token").strip()
    citation = next(data for name, data in events if name == "citation")
    assert citation == {
        "index": 1,
        "document_id": library["plants"],
        "document_name": "Plants",
        "document_available": True,
        "page": 2,
        "quote": citation["quote"],
    }
    assert done["message_id"] == start["message_id"] and done["incomplete"] is False
    assert done["tokens_in"] > 0 and done["tokens_out"] > 0

    saved = messages(ann, chat)
    assert [m["role"] for m in saved] == ["user", "assistant"]
    assert saved[0]["id"] == start["user_message_id"] and saved[0]["content"] == ROOTS
    assert saved[1]["id"] == start["message_id"] and saved[1]["content"] == streamed
    assert saved[1]["citations"] == [citation] and saved[1]["incomplete"] is False


def test_the_first_question_names_the_chat_and_later_ones_do_not(
    ann: Person, library: dict[str, str]
) -> None:
    chat = new_chat(ann)
    ask(ann, chat)
    ask(ann, chat, "What do plants make?")
    assert ann.get("/chats").json()["items"][0]["title"] == ROOTS


def test_a_renamed_chat_keeps_its_name_after_a_question(
    ann: Person, library: dict[str, str]
) -> None:
    chat = ann.post("/chats", {"title": "Exam"}).json()["id"]
    ask(ann, chat)
    assert ann.get("/chats").json()["items"][0]["title"] == "Exam"


def test_a_very_long_question_gives_a_title_that_fits(ann: Person, library: dict[str, str]) -> None:
    chat = new_chat(ann)
    ask(ann, chat, "Where do roots take water from? " * 100)
    title = ann.get("/chats").json()["items"][0]["title"]
    assert 1 <= len(title) <= 120


def test_a_question_the_books_cannot_answer_gets_the_plain_sentence(
    ann: Person, library: dict[str, str]
) -> None:
    chat = new_chat(ann)
    _, events, _ = ask(ann, chat, "What is the capital of Australia?")
    assert names(events)[-1] == "done" and "citation" not in names(events)
    assert messages(ann, chat)[1]["content"] == NOT_FOUND


def test_mentioned_books_are_the_only_ones_searched(ann: Person, library: dict[str, str]) -> None:
    chat = new_chat(ann)
    _, events, _ = ask(ann, chat, ROOTS, mentioned_document_ids=[library["space"]])
    assert "citation" not in names(events)
    _, events, _ = ask(ann, chat, ROOTS, mentioned_document_ids=[library["plants"]])
    assert "citation" in names(events)
    user = [m for m in messages(ann, chat) if m["role"] == "user"]
    assert [m["mentioned_document_ids"] for m in user] == [
        [library["space"]],
        [library["plants"]],
    ]


def test_a_shelf_limits_the_search_when_nothing_is_mentioned(
    ann: Person, store: FakeStore, library: dict[str, str]
) -> None:
    other = ann.shelf("Astronomy")
    chat = new_chat(ann)
    _, events, _ = ask(ann, chat, ROOTS, shelf_id=other["id"])
    assert "citation" not in names(events)
    _, events, _ = ask(ann, chat, ROOTS, shelf_id=library["shelf"])
    assert "citation" in names(events)


def test_an_unknown_book_is_refused_not_dropped(
    ann: Person, ben: Person, store: FakeStore, library: dict[str, str]
) -> None:
    """Dropping it would search the whole library instead of what was asked for."""
    theirs = ready_book(ben, store, ben.shelf()["id"], SPACE, "Theirs")
    chat = new_chat(ann)
    for mentioned in ([str(uuid.uuid4())], [theirs], [library["plants"], theirs]):
        status, _, body = ask(ann, chat, ROOTS, mentioned_document_ids=mentioned)
        assert status == 404 and body["error"]["code"] == "document_not_found"
    assert messages(ann, chat) == []  # nothing was saved, and no question was spent


def test_an_unknown_shelf_is_refused(ann: Person, library: dict[str, str]) -> None:
    status, _, body = ask(ann, new_chat(ann), ROOTS, shelf_id=str(uuid.uuid4()))
    assert status == 404 and body["error"]["code"] == "shelf_not_found"


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"content": ""},
        {"content": "   "},
        {"content": "x" * 4001},
        {"content": "ok", "mentioned_document_ids": [str(uuid.uuid4())] * 21},
        {"content": "ok", "mentioned_document_ids": ["nope"]},
        {"content": "ok", "extra": 1},
        {"content": "bad\x00"},
    ],
)
def test_a_bad_question_is_refused_before_any_stream(ann: Person, body: dict[str, Any]) -> None:
    status, events, answer = read(ann, f"/chats/{new_chat(ann)}/messages", body)
    assert status == 422 and events == [] and answer["error"]["code"] == "validation_error"


def test_a_question_at_the_longest_length_is_accepted(ann: Person, library: dict[str, str]) -> None:
    status, events, _ = ask(ann, new_chat(ann), "x" * 4000)
    assert status == 200 and names(events)[-1] == "done"


def test_repeated_mentions_count_once(ann: Person, library: dict[str, str]) -> None:
    chat = new_chat(ann)
    ask(ann, chat, ROOTS, mentioned_document_ids=[library["plants"]] * 3)
    assert messages(ann, chat)[0]["mentioned_document_ids"] == [library["plants"]]


def test_only_the_last_questions_are_shown_to_the_model_for_a_follow_up(
    ann: Person, library: dict[str, str], model: Scripted
) -> None:
    chat = new_chat(ann)
    for number in range(9):
        ask(ann, chat, f"Question number {number}?")
    ask(ann, chat, "And the last one?")
    prompt = model.rewrites[-1]
    assert "Question number 8?" in prompt and "Question number 3?" in prompt
    assert "Question number 2?" not in prompt  # six earlier questions, no more


# Failures


def test_a_model_that_fails_midway_keeps_what_was_written_and_says_so(
    ann: Person, library: dict[str, str], model: Scripted
) -> None:
    model.fail_after = 3
    chat = new_chat(ann)
    status, events, _ = ask(ann, chat)
    assert status == 200
    assert names(events)[-1] == "error" and "done" not in names(events)
    assert events[-1][1]["code"] == "provider_unavailable"
    assert "busy" in events[-1][1]["message"]
    saved = messages(ann, chat)[1]
    assert saved["incomplete"] is True and saved["content"].startswith("Roots take water")
    assert saved["id"] == events[0][1]["message_id"]


def test_an_incomplete_answer_can_be_written_again(
    ann: Person, library: dict[str, str], model: Scripted
) -> None:
    model.fail_after = 3
    chat = new_chat(ann)
    ask(ann, chat)
    model.fail_after = None
    stuck = messages(ann, chat)[1]["id"]
    status, events, _ = read(ann, f"/chats/{chat}/messages/{stuck}/regenerate")
    assert status == 200 and names(events)[-1] == "done"
    assert messages(ann, chat)[1]["incomplete"] is False


def test_a_failure_before_the_first_word_still_keeps_an_answer_to_write_again(
    ann: Person, library: dict[str, str], model: Scripted
) -> None:
    model.fail_after = 0
    chat = new_chat(ann)
    _, events, _ = ask(ann, chat)
    assert names(events) == ["start", "error"]
    saved = messages(ann, chat)
    assert [m["role"] for m in saved] == ["user", "assistant"] and saved[1]["incomplete"] is True


# The daily limit


# The daily limit


class TestDailyLimit:
    @pytest.fixture
    def limits(self) -> dict[str, Any]:
        return {"daily_question_limit": 3}

    def test_the_daily_limit_stops_the_next_question_with_a_plain_message(
        self: object, ann: Person, ben: Person, library: dict[str, str]
    ) -> None:
        chat = new_chat(ann)
        for _ in range(3):
            assert ask(ann, chat)[0] == 200
        status, events, body = ask(ann, chat)
        assert status == 403 and events == []
        assert body["error"]["code"] == "quota_exceeded" and "limit" in body["error"]["message"]
        assert len(messages(ann, chat)) == 6  # the refused question was not saved
        assert ask(ben, new_chat(ben))[0] == 200  # everyone has their own count

    def test_writing_an_answer_again_counts_as_a_question(
        self: object, ann: Person, library: dict[str, str]
    ) -> None:
        chat = new_chat(ann)
        ask(ann, chat)
        ask(ann, chat)
        answer = messages(ann, chat)[-1]["id"]
        assert read(ann, f"/chats/{chat}/messages/{answer}/regenerate")[0] == 200
        last = messages(ann, chat)[-1]["id"]
        status, _, body = read(ann, f"/chats/{chat}/messages/{last}/regenerate")
        assert status == 403 and body["error"]["code"] == "quota_exceeded"
        assert messages(ann, chat)[-1]["id"] == last  # the refusal left the answer where it was

    def test_a_question_is_recorded_as_usage_with_its_size(
        self: object, ann: Person, library: dict[str, str], database: Database
    ) -> None:
        ask(ann, new_chat(ann))
        (row,) = owner_query(
            database,
            "SELECT kind::text, tokens_in, tokens_out FROM usage_events WHERE kind = 'chat'",
        )
        assert row[0] == "chat" and row[1] > 0 and row[2] > 0


# Writing an answer again


def test_the_last_answer_is_replaced_by_a_new_one(ann: Person, library: dict[str, str]) -> None:
    chat = new_chat(ann)
    ask(ann, chat)
    old = messages(ann, chat)[1]["id"]
    status, events, _ = read(ann, f"/chats/{chat}/messages/{old}/regenerate")
    assert status == 200 and names(events)[0] == "start" and names(events)[-1] == "done"
    assert events[0][1]["message_id"] != old
    assert events[0][1]["user_message_id"] == messages(ann, chat)[0]["id"]
    after = messages(ann, chat)
    assert [m["role"] for m in after] == ["user", "assistant"]
    assert after[1]["id"] == events[0][1]["message_id"]
    assert [c["page"] for c in after[1]["citations"]] == [2]


def test_regenerating_keeps_the_books_that_were_mentioned(
    ann: Person, library: dict[str, str]
) -> None:
    chat = new_chat(ann)
    ask(ann, chat, ROOTS, mentioned_document_ids=[library["space"]])
    old = messages(ann, chat)[1]["id"]
    _, events, _ = read(ann, f"/chats/{chat}/messages/{old}/regenerate")
    assert "citation" not in names(events)  # still only the space book is searched


def test_only_the_last_answer_can_be_written_again(ann: Person, library: dict[str, str]) -> None:
    chat = new_chat(ann)
    ask(ann, chat)
    ask(ann, chat)
    first_answer, first_question = messages(ann, chat)[1]["id"], messages(ann, chat)[0]["id"]
    for target in (first_answer, first_question):
        status, _, body = read(ann, f"/chats/{chat}/messages/{target}/regenerate")
        assert status == 409 and body["error"]["code"] == "message_not_regenerable"
    assert len(messages(ann, chat)) == 4
    status, _, body = read(ann, f"/chats/{chat}/messages/{uuid.uuid4()}/regenerate")
    assert status == 404 and body["error"]["code"] == "message_not_found"


# Stopping


def test_stopping_something_that_is_not_running_is_not_an_error(
    ann: Person, library: dict[str, str]
) -> None:
    chat = new_chat(ann)
    ask(ann, chat)
    answer = messages(ann, chat)[1]["id"]
    assert ann.post(f"/chats/{chat}/messages/{answer}/stop").status_code == 204
    assert ann.post(f"/chats/{chat}/messages/{uuid.uuid4()}/stop").status_code == 204
    assert ann.post(f"/chats/{uuid.uuid4()}/messages/{answer}/stop").status_code == 404


# Other people's chats


def test_nobody_can_reach_another_persons_chat(
    ann: Person, ben: Person, library: dict[str, str]
) -> None:
    chat = new_chat(ann)
    ask(ann, chat)
    answer = messages(ann, chat)[1]["id"]
    assert ben.get(f"/chats/{chat}/messages").status_code == 404
    assert ben.patch(f"/chats/{chat}", {"title": "Mine now"}).status_code == 404
    assert ben.delete(f"/chats/{chat}").status_code == 404
    assert ask(ben, chat)[0] == 404
    assert read(ben, f"/chats/{chat}/messages/{answer}/regenerate")[0] == 404
    assert ben.post(f"/chats/{chat}/messages/{answer}/stop").status_code == 404
    assert ben.get("/chats").json()["items"] == []
    assert len(messages(ann, chat)) == 2  # untouched


def test_requests_without_a_sign_in_are_refused(web: Any) -> None:
    chat = str(uuid.uuid4())
    for method, path in [
        ("get", "/chats"),
        ("post", "/chats"),
        ("get", f"/chats/{chat}/messages"),
        ("post", f"/chats/{chat}/messages"),
        ("post", f"/chats/{chat}/messages/{chat}/stop"),
        ("post", f"/chats/{chat}/messages/{chat}/regenerate"),
    ]:
        assert getattr(web, method)(f"/api/v1{path}").status_code == 401, path


# Books that are deleted


def test_a_deleted_book_leaves_the_answer_readable_without_its_quote(
    ann: Person, library: dict[str, str]
) -> None:
    chat = new_chat(ann)
    ask(ann, chat, ROOTS, mentioned_document_ids=[library["plants"]])
    assert ann.delete(f"/documents/{library['plants']}").status_code == 204
    user, answer = messages(ann, chat)
    assert user["mentioned_document_ids"] == []
    (citation,) = answer["citations"]
    assert citation["document_available"] is False and citation["quote"] is None
    assert citation["document_name"] == "Plants" and answer["content"]


def test_a_renamed_book_shows_its_new_name_in_old_answers(
    ann: Person, library: dict[str, str]
) -> None:
    chat = new_chat(ann)
    ask(ann, chat)
    ann.patch(f"/documents/{library['plants']}", {"name": "Botany"})
    assert messages(ann, chat)[1]["citations"][0]["document_name"] == "Botany"


def test_messages_come_oldest_first_in_pages(ann: Person, library: dict[str, str]) -> None:
    chat = new_chat(ann)
    ask(ann, chat)
    ask(ann, chat)
    first = ann.get(f"/chats/{chat}/messages?limit=3").json()
    assert [m["role"] for m in first["items"]] == ["user", "assistant", "user"]
    rest = ann.get(f"/chats/{chat}/messages?limit=3&cursor={first['next_cursor']}").json()
    assert [m["role"] for m in rest["items"]] == ["assistant"] and rest["next_cursor"] is None


def test_every_event_has_exactly_the_fields_the_contract_names(
    ann: Person, library: dict[str, str], model: Scripted
) -> None:
    import yaml

    from .test_contract import CONTRACT

    schemas = yaml.safe_load(CONTRACT.read_text(encoding="utf-8"))["components"]["schemas"]
    wanted = {
        "start": "StartEvent",
        "token": "TokenEvent",
        "citation": "Citation",
        "done": "DoneEvent",
        "error": "ErrorEvent",
    }
    _, good, _ = ask(ann, new_chat(ann))
    model.fail_after = 2
    _, bad, _ = ask(ann, new_chat(ann))
    seen = {name: data for name, data in [*good, *bad]}
    assert set(seen) == set(wanted)
    for name, data in seen.items():
        schema = schemas[wanted[name]]
        assert set(data) == set(schema["properties"]) == set(schema["required"]), name


def test_a_deleted_books_quotes_are_emptied_in_the_database_too(
    ann: Person, library: dict[str, str], database: Database
) -> None:
    chat = new_chat(ann)
    ask(ann, chat)
    ask(ann, chat, "What do plants make?")
    stored = owner_query(database, "SELECT citations::text FROM messages WHERE citations <> '[]'")
    assert stored and all("Roots take water" in row[0] for row in stored[:1])
    ann.delete(f"/documents/{library['plants']}")
    after = owner_query(database, "SELECT citations::text FROM messages WHERE role = 'assistant'")
    assert all("Roots take water" not in row[0] for row in after)
    assert any('"quote": null' in row[0] for row in after)


def test_only_a_few_answers_may_be_written_at_once_by_one_person(
    ann: Person, ben: Person, library: dict[str, str], web: Any
) -> None:
    from kb_api.chat.generation import MAX_AT_ONCE, Running

    generations = web.app.state.generations
    for _ in range(MAX_AT_ONCE):
        generations.add(uuid.uuid4(), Running(ann.id, uuid.uuid4()))
    status, _, body = ask(ann, new_chat(ann))
    assert status == 429 and body["error"]["code"] == "rate_limited"
    assert ask(ben, new_chat(ben))[0] == 200  # someone else is not held up


def test_a_used_up_daily_allowance_gets_its_own_code_so_the_page_can_explain(
    ann: Person, library: dict[str, str], model: Scripted
) -> None:
    model.fail_after = 0
    model.limit = LimitInfo("day", 1000, 19096.0)
    chat = new_chat(ann)
    status, events, _ = ask(ann, chat)
    assert status == 200 and names(events)[-1] == "error"
    assert events[-1][1]["code"] == "ai_limit_reached"
    assert "allowance" in events[-1][1]["message"]
    assert messages(ann, chat)[1]["incomplete"] is True  # still saved, so it can be written again
