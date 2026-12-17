from typing import Any

import pytest

from tests.conftest import Database

from .conftest import PDF, FakeStore, Person, owner_query


def used(database: Database, person: Person) -> int:
    rows = owner_query(database, "SELECT storage_used_bytes FROM profiles WHERE id = $1", person.id)
    return int(rows[0][0]) if rows else 0  # no row yet: nothing was ever stored


@pytest.fixture
def limits() -> dict[str, Any]:
    return {"storage_quota_bytes": int(len(PDF) * 2.5)}


def test_the_storage_limit_is_enforced_and_deleting_gives_space_back(
    ann: Person, store: FakeStore, database: Database
) -> None:
    shelf = ann.shelf()
    one = ann.upload(shelf["id"], store, put=False)
    two = ann.upload(shelf["id"], store, filename="two.pdf", put=False)
    assert used(database, ann) == 2 * len(PDF)
    over = ann.post(
        "/documents/upload-url",
        {
            "shelf_id": shelf["id"],
            "filename": "c.pdf",
            "mime_type": "application/pdf",
            "size_bytes": len(PDF),
        },
    )
    assert over.status_code == 403 and over.json()["error"]["code"] == "quota_exceeded"
    assert used(database, ann) == 2 * len(PDF)  # the refused request took nothing
    assert ann.delete(f"/documents/{one['document']['id']}").status_code == 204
    assert used(database, ann) == len(PDF)
    assert two["document"]["id"]


def test_one_person_using_all_their_space_does_not_affect_another(
    ann: Person, ben: Person, store: FakeStore
) -> None:
    ann.upload(ann.shelf()["id"], store, put=False)
    ann.upload(ann.shelf("Two")["id"], store, put=False)
    other = ben.shelf()
    assert ben.upload(other["id"], store, put=False)["document"]["status"] == "uploading"
