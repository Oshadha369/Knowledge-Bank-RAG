"""Highlights, bookmarks, notes and reading state over real HTTP, with a real database."""

import uuid
from typing import Any

import pytest

from .conftest import FakeStore, Person
from .test_chat import PLANTS, ready_book

RECT = {"x": 0.1, "y": 0.2, "w": 0.5, "h": 0.05}


@pytest.fixture
def book(ann: Person, store: FakeStore) -> str:
    """A two-page book."""
    return ready_book(ann, store, ann.shelf()["id"], PLANTS, "Plants")


def highlight(person: Person, book: str, **fields: Any) -> Any:
    body = {"page": 1, "rects": [RECT], "color": "yellow", **fields}
    return person.post(f"/documents/{book}/highlights", body)


# Highlights


def test_a_highlight_is_saved_listed_changed_and_deleted(ann: Person, book: str) -> None:
    created = highlight(ann, book, text_excerpt="Plants make food", note="Remember")
    assert created.status_code == 201, created.text
    item = created.json()
    assert (item["page"], item["color"], item["rects"]) == (1, "yellow", [RECT])
    assert item["text_excerpt"] == "Plants make food" and item["note"] == "Remember"
    assert ann.get(f"/documents/{book}/highlights").json()["items"][0]["id"] == item["id"]
    changed = ann.patch(f"/highlights/{item['id']}", {"color": "blue"}).json()
    assert changed["color"] == "blue" and changed["note"] == "Remember"
    cleared = ann.patch(f"/highlights/{item['id']}", {"note": None}).json()
    assert cleared["note"] is None and cleared["color"] == "blue"
    assert ann.delete(f"/highlights/{item['id']}").status_code == 204
    assert ann.get(f"/documents/{book}/highlights").json()["items"] == []
    assert ann.delete(f"/highlights/{item['id']}").json()["error"]["code"] == "highlight_not_found"


def test_highlights_come_in_page_order_in_pages(ann: Person, book: str) -> None:
    for page in (2, 1, 2):
        highlight(ann, book, page=page)
    first = ann.get(f"/documents/{book}/highlights?limit=2").json()
    assert [h["page"] for h in first["items"]] == [1, 2] and first["next_cursor"]
    rest = ann.get(f"/documents/{book}/highlights?limit=2&cursor={first['next_cursor']}").json()
    assert [h["page"] for h in rest["items"]] == [2] and rest["next_cursor"] is None
    assert ann.get(f"/documents/{book}/highlights?cursor=junk").status_code == 422


@pytest.mark.parametrize(
    "fields",
    [
        {"page": 0},
        {"page": 3},  # the book has two pages
        {"page": 1.5},
        {"rects": []},
        {"rects": [{"x": 2, "y": 0, "w": 0.1, "h": 0.1}]},
        {"rects": [{"x": 0, "y": 0, "w": 0.1}]},
        {"rects": [RECT] * 201},
        {"color": "purple"},
        {"note": "x" * 5001},
        {"text_excerpt": "bad\x00"},
        {"extra": 1},
    ],
)
def test_a_bad_highlight_is_refused(ann: Person, book: str, fields: dict[str, Any]) -> None:
    assert highlight(ann, book, **fields).status_code == 422


@pytest.mark.parametrize("body", [{}, {"color": None}, {"color": "purple"}, {"extra": 1}])
def test_a_bad_highlight_change_is_refused(ann: Person, book: str, body: dict[str, Any]) -> None:
    item = highlight(ann, book).json()
    assert ann.patch(f"/highlights/{item['id']}", body).status_code == 422


# Bookmarks


def test_a_page_has_at_most_one_bookmark(ann: Person, book: str) -> None:
    first = ann.post(f"/documents/{book}/bookmarks", {"page": 2, "label": "  Roots "})
    assert first.status_code == 201 and first.json()["label"] == "Roots"
    again = ann.post(f"/documents/{book}/bookmarks", {"page": 2})
    assert again.status_code == 409 and again.json()["error"]["code"] == "bookmark_exists"
    ann.post(f"/documents/{book}/bookmarks", {"page": 1})
    items = ann.get(f"/documents/{book}/bookmarks").json()["items"]
    assert [b["page"] for b in items] == [1, 2] and items[0]["label"] is None
    assert ann.delete(f"/bookmarks/{first.json()['id']}").status_code == 204
    assert ann.post(f"/documents/{book}/bookmarks", {"page": 2}).status_code == 201


@pytest.mark.parametrize("body", [{}, {"page": 0}, {"page": 3}, {"page": 1, "label": "x" * 121}])
def test_a_bad_bookmark_is_refused(ann: Person, book: str, body: dict[str, Any]) -> None:
    assert ann.post(f"/documents/{book}/bookmarks", body).status_code == 422


def test_bookmarks_are_listed_in_pages(ann: Person, book: str) -> None:
    for page in (1, 2):
        ann.post(f"/documents/{book}/bookmarks", {"page": page})
    first = ann.get(f"/documents/{book}/bookmarks?limit=1").json()
    rest = ann.get(f"/documents/{book}/bookmarks?limit=1&cursor={first['next_cursor']}").json()
    assert [b["page"] for b in first["items"] + rest["items"]] == [1, 2]
    assert rest["next_cursor"] is None


# Notes


def test_notes_for_a_book_and_for_the_library(ann: Person, book: str) -> None:
    mine = ann.post("/notes", {"document_id": book, "title": "Roots", "content": "Water"}).json()
    library = ann.post("/notes", {"content": "Read more"}).json()
    assert mine["document_id"] == book and library["document_id"] is None
    assert library["title"] is None
    every = ann.get("/notes").json()["items"]
    assert {n["id"] for n in every} == {mine["id"], library["id"]}
    assert [n["id"] for n in ann.get(f"/notes?document_id={book}").json()["items"]] == [mine["id"]]
    edited = ann.patch(f"/notes/{mine['id']}", {"content": "Water and minerals", "title": None})
    assert edited.json()["content"] == "Water and minerals" and edited.json()["title"] is None
    assert ann.get("/notes").json()["items"][0]["id"] == mine["id"]  # most recently changed first
    assert ann.delete(f"/notes/{mine['id']}").status_code == 204
    assert ann.delete(f"/notes/{mine['id']}").json()["error"]["code"] == "note_not_found"


def test_notes_come_in_pages(ann: Person) -> None:
    for number in range(3):
        ann.post("/notes", {"content": f"note {number}"})
    first = ann.get("/notes?limit=2").json()
    rest = ann.get(f"/notes?limit=2&cursor={first['next_cursor']}").json()
    assert [n["content"] for n in first["items"] + rest["items"]] == ["note 2", "note 1", "note 0"]
    assert rest["next_cursor"] is None


@pytest.mark.parametrize(
    "body",
    [{}, {"content": ""}, {"content": "x" * 20001}, {"content": "ok", "title": "x" * 121},
     {"content": "bad\x00"}, {"content": "ok", "document_id": "nope"}],
)  # fmt: skip
def test_a_bad_note_is_refused(ann: Person, body: dict[str, Any]) -> None:
    assert ann.post("/notes", body).status_code == 422


@pytest.mark.parametrize("body", [{}, {"content": None}, {"content": ""}, {"extra": 1}])
def test_a_bad_note_change_is_refused(ann: Person, body: dict[str, Any]) -> None:
    note = ann.post("/notes", {"content": "ok"}).json()
    assert ann.patch(f"/notes/{note['id']}", body).status_code == 422


# Reading state


def test_a_book_never_opened_has_the_default_reading_state(ann: Person, book: str) -> None:
    assert ann.get(f"/documents/{book}/reading-state").json() == {
        "last_page": 1,
        "zoom": 1.0,
        "zoom_mode": "fit_width",
        "updated_at": None,
    }


def test_the_reading_state_is_saved_and_replaced(ann: Person, book: str) -> None:
    state = {"last_page": 2, "zoom": 1.5, "zoom_mode": "custom"}
    saved = ann.http.put(f"/api/v1/documents/{book}/reading-state", headers=ann.headers, json=state)
    assert saved.status_code == 200 and saved.json()["updated_at"] is not None
    assert ann.get(f"/documents/{book}/reading-state").json()["last_page"] == 2
    ann.http.put(
        f"/api/v1/documents/{book}/reading-state",
        headers=ann.headers,
        json={**state, "last_page": 1, "zoom_mode": "fit_width"},
    )
    now = ann.get(f"/documents/{book}/reading-state").json()
    assert (now["last_page"], now["zoom_mode"], now["zoom"]) == (1, "fit_width", 1.5)


@pytest.mark.parametrize(
    "state",
    [
        {"last_page": 0, "zoom": 1, "zoom_mode": "custom"},
        {"last_page": 3, "zoom": 1, "zoom_mode": "custom"},
        {"last_page": 1, "zoom": 0.1, "zoom_mode": "custom"},
        {"last_page": 1, "zoom": 6, "zoom_mode": "custom"},
        {"last_page": 1, "zoom": 1, "zoom_mode": "wide"},
        {"last_page": 1, "zoom": 1},
    ],
)
def test_a_bad_reading_state_is_refused(ann: Person, book: str, state: dict[str, Any]) -> None:
    response = ann.http.put(
        f"/api/v1/documents/{book}/reading-state", headers=ann.headers, json=state
    )
    assert response.status_code == 422


# Other people, other books


def test_nobody_can_reach_or_change_another_persons_annotations(
    ann: Person, ben: Person, book: str
) -> None:
    mine = highlight(ann, book).json()
    mark = ann.post(f"/documents/{book}/bookmarks", {"page": 1}).json()
    note = ann.post("/notes", {"document_id": book, "content": "private"}).json()
    missing = [
        ben.get(f"/documents/{book}/highlights"),
        highlight(ben, book),
        ben.patch(f"/highlights/{mine['id']}", {"color": "pink"}),
        ben.delete(f"/highlights/{mine['id']}"),
        ben.get(f"/documents/{book}/bookmarks"),
        ben.post(f"/documents/{book}/bookmarks", {"page": 2}),
        ben.delete(f"/bookmarks/{mark['id']}"),
        ben.post("/notes", {"document_id": book, "content": "mine now"}),
        ben.patch(f"/notes/{note['id']}", {"content": "changed"}),
        ben.delete(f"/notes/{note['id']}"),
        ben.get(f"/documents/{book}/reading-state"),
        ben.http.put(
            f"/api/v1/documents/{book}/reading-state",
            headers=ben.headers,
            json={"last_page": 1, "zoom": 1, "zoom_mode": "custom"},
        ),
    ]
    assert [r.status_code for r in missing] == [404] * len(missing)
    assert ben.get("/notes").json()["items"] == []
    assert ann.get("/notes").json()["items"][0]["content"] == "private"
    assert ann.get(f"/documents/{book}/highlights").json()["items"][0]["color"] == "yellow"


def test_an_unknown_book_is_not_found(ann: Person) -> None:
    unknown = str(uuid.uuid4())
    assert highlight(ann, unknown).status_code == 404
    assert ann.get(f"/documents/{unknown}/bookmarks").status_code == 404
    assert ann.post("/notes", {"document_id": unknown, "content": "x"}).status_code == 404


def test_deleting_a_book_deletes_what_was_written_on_it(ann: Person, book: str) -> None:
    highlight(ann, book)
    ann.post(f"/documents/{book}/bookmarks", {"page": 1})
    ann.post("/notes", {"document_id": book, "content": "about the book"})
    ann.post("/notes", {"content": "about everything"})
    ann.delete(f"/documents/{book}")
    assert [n["content"] for n in ann.get("/notes").json()["items"]] == ["about everything"]


def test_annotations_need_a_sign_in(web: Any) -> None:
    unknown = uuid.uuid4()
    for method, path in [
        ("get", f"/documents/{unknown}/highlights"),
        ("get", f"/documents/{unknown}/bookmarks"),
        ("get", "/notes"),
        ("get", f"/documents/{unknown}/reading-state"),
        ("delete", f"/notes/{unknown}"),
    ]:
        assert getattr(web, method)(f"/api/v1{path}").status_code == 401, path


def test_a_page_number_too_big_for_the_database_is_a_clear_422(ann: Person, book: str) -> None:
    import base64
    import json

    def cursor(values: list[Any]) -> str:
        return base64.urlsafe_b64encode(json.dumps(values).encode()).decode().rstrip("=")

    huge = 10**300
    stamp = "2026-01-01T00:00:00+00:00"
    one = str(uuid.uuid4())
    assert (
        ann.get(f"/documents/{book}/highlights?cursor={cursor([huge, stamp, one])}").status_code
        == 422
    )
    assert ann.get(f"/documents/{book}/bookmarks?cursor={cursor([huge, one])}").status_code == 422
    assert ann.get(f"/documents/{book}/bookmarks?cursor={cursor([-1, one])}").status_code == 422


def test_there_is_a_limit_to_how_many_a_person_may_keep(
    ann: Person, book: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    from kb_api.annotations import service

    monkeypatch.setattr(service, "MAX_HIGHLIGHTS_PER_BOOK", 2)
    monkeypatch.setattr(service, "MAX_BOOKMARKS_PER_BOOK", 1)
    monkeypatch.setattr(service, "MAX_NOTES", 1)
    assert [highlight(ann, book).status_code for _ in range(3)] == [201, 201, 409]
    assert ann.post(f"/documents/{book}/bookmarks", {"page": 1}).status_code == 201
    over = ann.post(f"/documents/{book}/bookmarks", {"page": 2})
    assert over.status_code == 409 and over.json()["error"]["code"] == "limit_reached"
    assert [ann.post("/notes", {"content": "x"}).status_code for _ in range(2)] == [201, 409]
