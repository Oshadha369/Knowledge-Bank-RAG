import uuid

import pytest

from .conftest import FakeStore, Person


def test_a_new_shelf_gets_the_next_position_and_a_colour(ann: Person) -> None:
    first, second = ann.shelf("Biology"), ann.shelf("Chemistry", color="blue", icon="globe")
    assert (first["position"], second["position"]) == (0, 1)
    assert first["document_count"] == 0 and first["icon"] == "book"
    assert (second["color"], second["icon"]) == ("blue", "globe")
    assert first["color"] != second["color"] or first["color"] == "red"


def test_shelves_come_back_in_order_with_pages(ann: Person) -> None:
    for name in ("A", "B", "C"):
        ann.shelf(name)
    page = ann.get("/shelves?limit=2").json()
    assert [s["name"] for s in page["items"]] == ["A", "B"] and page["next_cursor"]
    rest = ann.get(f"/shelves?limit=2&cursor={page['next_cursor']}").json()
    assert [s["name"] for s in rest["items"]] == ["C"] and rest["next_cursor"] is None


@pytest.mark.parametrize(
    "cursor",
    [
        "!!",
        "e30",
        "WyJ4Il0",
        "WzEsMV0",
        "Wzk5OTk5OTk5OTk5LCJ4Il0",  # [99999999999, "x"]: position too large
        "WzEsIm5vdC1hLXV1aWQiXQ",  # [1, "not-a-uuid"]
    ],
)
def test_a_damaged_page_cursor_is_a_clear_422(ann: Person, cursor: str) -> None:
    response = ann.get(f"/shelves?cursor={cursor}")
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


def test_shelf_names_are_unique_ignoring_case(ann: Person, ben: Person) -> None:
    ann.shelf("History")
    clash = ann.post("/shelves", {"name": "history"})
    assert clash.status_code == 409 and clash.json()["error"]["code"] == "shelf_name_taken"
    assert ben.post("/shelves", {"name": "History"}).status_code == 201  # another person: fine


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"name": ""},
        {"name": "   "},
        {"name": "x" * 81},
        {"name": "Bell\x07"},
        {"name": "ok", "color": "mauve"},
        {"name": "ok", "icon": "skull"},
        {"name": "ok", "owner": "someone"},
        {"name": None},
    ],
)
def test_a_bad_new_shelf_is_refused(ann: Person, body: dict[str, object]) -> None:
    response = ann.post("/shelves", body)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


def test_a_shelf_can_be_renamed_recoloured_and_moved(ann: Person) -> None:
    a, b, c = ann.shelf("A"), ann.shelf("B"), ann.shelf("C")
    changed = ann.patch(f"/shelves/{c['id']}", {"name": "Z", "color": "pink", "position": 0})
    assert changed.status_code == 200
    assert (changed.json()["name"], changed.json()["color"], changed.json()["position"]) == (
        "Z",
        "pink",
        0,
    )
    assert [s["name"] for s in ann.get("/shelves").json()["items"]] == ["Z", "A", "B"]
    assert [s["position"] for s in ann.get("/shelves").json()["items"]] == [0, 1, 2]
    assert ann.patch(f"/shelves/{a['id']}", {"position": 99}).json()["position"] == 2
    assert b["id"]


def test_renaming_to_a_name_in_use_is_refused_but_to_itself_is_fine(ann: Person) -> None:
    ann.shelf("A")
    b = ann.shelf("B")
    assert ann.patch(f"/shelves/{b['id']}", {"name": "a"}).status_code == 409
    assert ann.patch(f"/shelves/{b['id']}", {"name": "B"}).status_code == 200


@pytest.mark.parametrize("body", [{}, {"name": None}, {"position": -1}, {"position": "1"}])
def test_a_bad_shelf_change_is_refused(ann: Person, body: dict[str, object]) -> None:
    shelf = ann.shelf()
    assert ann.patch(f"/shelves/{shelf['id']}", body).status_code == 422


def test_a_shelf_that_does_not_exist_is_not_found(ann: Person) -> None:
    for call in (
        lambda: ann.patch(f"/shelves/{uuid.uuid4()}", {"name": "x"}),
        lambda: ann.delete(f"/shelves/{uuid.uuid4()}"),
        lambda: ann.get(f"/shelves/{uuid.uuid4()}/documents"),
    ):
        response = call()
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "shelf_not_found"


def test_a_shelf_id_that_is_not_an_id_is_a_validation_error(ann: Person) -> None:
    assert ann.delete("/shelves/not-an-id").status_code == 422


def test_deleting_a_shelf_renumbers_the_rest(ann: Person, store: FakeStore) -> None:
    a, b, c = ann.shelf("A"), ann.shelf("B"), ann.shelf("C")
    assert ann.delete(f"/shelves/{b['id']}").status_code == 204
    assert [(s["name"], s["position"]) for s in ann.get("/shelves").json()["items"]] == [
        ("A", 0),
        ("C", 1),
    ]
    assert a["id"] and c["id"]


def test_the_document_count_follows_the_books(ann: Person, store: FakeStore) -> None:
    shelf = ann.shelf()
    ann.upload(shelf["id"], store)
    ann.upload(shelf["id"], store, filename="two.pdf")
    assert ann.get("/shelves").json()["items"][0]["document_count"] == 2
