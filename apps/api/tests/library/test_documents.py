import uuid
from typing import Any

import pytest

from tests.conftest import Database

from .conftest import PDF, FakeStore, Person, owner_query

DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
ZIP = b"PK\x03\x04" + b"0" * 60


def used(database: Database, person: Person) -> int:
    rows = owner_query(database, "SELECT storage_used_bytes FROM profiles WHERE id = $1", person.id)
    return int(rows[0][0]) if rows else 0  # no row yet: nothing was ever stored


def status_of(person: Person, ticket: dict[str, Any]) -> str:
    return str(person.get(f"/documents/{ticket['document']['id']}").json()["status"])


def finish(person: Person, ticket: dict[str, Any]) -> Any:
    return person.post(f"/documents/{ticket['document']['id']}/complete")


# The upload link


def test_an_upload_link_records_the_book_and_signs_the_upload(ann: Person) -> None:
    shelf = ann.shelf()
    body = {
        "shelf_id": shelf["id"],
        "filename": "Cell Biology.pdf",
        "mime_type": "application/pdf",
        "size_bytes": 123,
    }
    response = ann.post("/documents/upload-url", body)
    assert response.status_code == 201
    ticket = response.json()
    document = ticket["document"]
    assert (document["name"], document["original_filename"]) == ("Cell Biology", "Cell Biology.pdf")
    assert (document["status"], document["size_bytes"], document["page_count"]) == (
        "uploading",
        123,
        None,
    )
    assert document["error_message"] is None and document["shelf_id"] == shelf["id"]
    upload = ticket["upload"]
    assert upload["method"] == "PUT" and upload["expires_in"] == 600
    assert upload["headers"] == {"Content-Type": "application/pdf"}
    assert f"staging/{ann.id}/{document['id']}" in upload["url"]
    assert "storage_key" not in document


def test_what_the_person_typed_never_reaches_the_storage_key(ann: Person) -> None:
    shelf = ann.shelf()
    ticket = ann.post(
        "/documents/upload-url",
        {
            "shelf_id": shelf["id"],
            "filename": "../../etc/passwd\x00.pdf",
            "mime_type": "application/pdf",
            "size_bytes": 10,
        },
    ).json()
    assert ticket["document"]["original_filename"] == "passwd.pdf"
    assert "etc" not in ticket["upload"]["url"] and ".." not in ticket["upload"]["url"]


@pytest.mark.parametrize(
    ("filename", "mime"),
    [
        ("virus.exe", "application/octet-stream"),
        ("page.html", "text/html"),
        ("notes.pdf", "text/html"),  # right name, wrong type
        ("notes.txt", "application/pdf"),  # right type, wrong name
        ("noextension", "application/pdf"),
        ("image.png", "image/png"),
    ],
)
def test_only_the_listed_file_types_are_accepted(ann: Person, filename: str, mime: str) -> None:
    shelf = ann.shelf()
    response = ann.post(
        "/documents/upload-url",
        {"shelf_id": shelf["id"], "filename": filename, "mime_type": mime, "size_bytes": 10},
    )
    assert response.status_code == 422, filename
    assert response.json()["error"]["code"] in {"unsupported_file_type", "validation_error"}


def test_markdown_may_arrive_as_plain_text_and_is_stored_as_markdown(ann: Person) -> None:
    shelf = ann.shelf()
    ticket = ann.post(
        "/documents/upload-url",
        {"shelf_id": shelf["id"], "filename": "a.MD", "mime_type": "text/plain", "size_bytes": 5},
    ).json()
    assert ticket["document"]["mime_type"] == "text/markdown"


def test_a_file_over_the_limit_is_refused_before_anything_is_reserved(
    ann: Person, database: Database
) -> None:
    shelf = ann.shelf()
    response = ann.post(
        "/documents/upload-url",
        {
            "shelf_id": shelf["id"],
            "filename": "big.pdf",
            "mime_type": "application/pdf",
            "size_bytes": 10_001,
        },
    )
    assert response.status_code == 422 and response.json()["error"]["code"] == "file_too_large"
    assert used(database, ann) == 0


@pytest.mark.parametrize("size", [0, -1, "10", 1.5, None])
def test_the_size_must_be_a_whole_positive_number(ann: Person, size: object) -> None:
    shelf = ann.shelf()
    response = ann.post(
        "/documents/upload-url",
        {
            "shelf_id": shelf["id"],
            "filename": "a.pdf",
            "mime_type": "application/pdf",
            "size_bytes": size,
        },
    )
    assert response.status_code == 422


def test_a_book_cannot_be_added_to_someone_elses_shelf(
    ann: Person, ben: Person, database: Database
) -> None:
    theirs = ben.shelf()
    response = ann.post(
        "/documents/upload-url",
        {
            "shelf_id": theirs["id"],
            "filename": "a.pdf",
            "mime_type": "application/pdf",
            "size_bytes": 10,
        },
    )
    assert response.status_code == 404 and response.json()["error"]["code"] == "shelf_not_found"
    assert used(database, ann) == 0
    assert ben.get(f"/shelves/{theirs['id']}/documents").json()["items"] == []


# Finishing the upload


def test_finishing_an_upload_starts_processing_and_the_stub_makes_it_ready(
    ann: Person, store: FakeStore, database: Database
) -> None:
    ticket = ann.upload(ann.shelf()["id"], store)
    response = finish(ann, ticket)
    assert response.status_code == 202
    assert response.json() == {"id": ticket["document"]["id"], "status": "processing"}
    assert status_of(ann, ticket) == "ready"  # the stub ran right after the answer
    jobs = owner_query(database, "SELECT status FROM ingestion_jobs")
    assert [j[0] for j in jobs] == ["succeeded"]


def test_finishing_twice_changes_nothing(ann: Person, store: FakeStore, database: Database) -> None:
    ticket = ann.upload(ann.shelf()["id"], store)
    finish(ann, ticket)
    again = finish(ann, ticket)
    assert again.status_code == 202 and again.json()["status"] == "ready"
    assert len(owner_query(database, "SELECT 1 FROM ingestion_jobs")) == 1


def test_finishing_before_the_file_arrived_is_a_conflict(ann: Person, store: FakeStore) -> None:
    ticket = ann.upload(ann.shelf()["id"], store, put=False)
    response = finish(ann, ticket)
    assert response.status_code == 409 and response.json()["error"]["code"] == "upload_incomplete"
    assert status_of(ann, ticket) == "uploading"


def test_a_partly_received_file_is_a_conflict(ann: Person, store: FakeStore) -> None:
    ticket = ann.upload(ann.shelf()["id"], store, put=False)
    store.files[f"staging/{ann.id}/{ticket['document']['id']}"] = PDF[:50]
    assert finish(ann, ticket).status_code == 409


@pytest.mark.parametrize(
    ("filename", "mime", "data"),
    [
        ("fake.pdf", "application/pdf", b"MZ\x90\x00 this is a program, not a pdf" + b"0" * 80),
        ("fake.pdf", "application/pdf", b"<html><script>alert(1)</script></html>" + b"0" * 80),
        ("fake.docx", DOCX, b"%PDF-1.7 not a zip" + b"0" * 80),
        ("fake.txt", "text/plain", b"hello\x00world" + b"0" * 80),
        ("fake.txt", "text/plain", b"\xff\xfe\xfd binary" + b"0" * 80),
    ],
)
def test_a_file_that_is_not_what_its_name_says_fails_with_a_friendly_reason(
    ann: Person, store: FakeStore, database: Database, filename: str, mime: str, data: bytes
) -> None:
    ticket = ann.upload(ann.shelf()["id"], store, filename=filename, mime_type=mime, data=data)
    response = finish(ann, ticket)
    assert response.status_code == 202 and response.json()["status"] == "failed"
    document = ann.get(f"/documents/{ticket['document']['id']}").json()
    assert document["status"] == "failed"
    assert "doesn't look like" in document["error_message"]
    assert "Traceback" not in document["error_message"]
    assert used(database, ann) == len(data)  # still counted until the book is deleted


def test_a_text_file_cut_in_the_middle_of_a_letter_is_still_text(
    ann: Person, store: FakeStore
) -> None:
    data = ("é" * 3000).encode()  # the first 4096 bytes end inside a two-byte letter
    ticket = ann.upload(
        ann.shelf()["id"], store, filename="n.txt", mime_type="text/plain", data=data
    )
    assert finish(ann, ticket).json()["status"] == "processing"


def test_office_files_must_look_like_zip_archives(ann: Person, store: FakeStore) -> None:
    ticket = ann.upload(ann.shelf()["id"], store, filename="a.docx", mime_type=DOCX, data=ZIP)
    assert finish(ann, ticket).json()["status"] == "processing"


def test_a_failed_book_can_be_tried_again_once_the_file_is_right(
    ann: Person, store: FakeStore
) -> None:
    ticket = ann.upload(ann.shelf()["id"], store, data=b"nonsense" * 20)
    finish(ann, ticket)
    key = f"staging/{ann.id}/{ticket['document']['id']}"
    again = ann.post(f"/documents/{ticket['document']['id']}/retry")
    assert again.status_code == 202 and again.json()["status"] == "failed"  # same file, same answer
    store.files[key] = b"%PDF-1.7 " + b"0" * 151  # same size, now a real header
    assert len(store.files[key]) == len(b"nonsense" * 20)
    again = ann.post(f"/documents/{ticket['document']['id']}/retry")
    assert again.json()["status"] == "processing"
    assert status_of(ann, ticket) == "ready"


def test_only_a_failed_book_can_be_retried(ann: Person, store: FakeStore) -> None:
    ticket = ann.upload(ann.shelf()["id"], store)
    response = ann.post(f"/documents/{ticket['document']['id']}/retry")
    assert response.status_code == 409 and response.json()["error"]["code"] == "document_not_failed"


def test_when_the_file_store_is_down_the_book_stays_as_it_was(
    ann: Person, store: FakeStore
) -> None:
    ticket = ann.upload(ann.shelf()["id"], store)
    store.down = True
    response = finish(ann, ticket)
    assert response.status_code == 503 and response.json()["error"]["code"] == "storage_unavailable"
    store.down = False
    assert status_of(ann, ticket) == "uploading"
    assert finish(ann, ticket).status_code == 202


def test_a_crash_in_the_reader_fails_the_book_with_a_friendly_reason(
    ann: Person, store: FakeStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    from kb_api.library import ingestion_stub

    real = ingestion_stub.user_session
    calls = {"n": 0}

    def flaky(*args: Any, **kwargs: Any) -> Any:
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("boom")
        return real(*args, **kwargs)

    monkeypatch.setattr(ingestion_stub, "user_session", flaky)
    ticket = ann.upload(ann.shelf()["id"], store)
    finish(ann, ticket)
    document = ann.get(f"/documents/{ticket['document']['id']}").json()
    assert document["status"] == "failed"
    assert "boom" not in document["error_message"]


def test_the_file_is_checked_in_staging_then_moved_and_staging_is_emptied(
    ann: Person, store: FakeStore
) -> None:
    ticket = ann.upload(ann.shelf()["id"], store)
    base = f"{ann.id}/{ticket['document']['id']}"
    assert list(store.files) == [f"staging/{base}"]
    finish(ann, ticket)
    assert list(store.files) == [f"{base}/original"]
    assert store.copies == [(f"staging/{base}", f"{base}/original")]
    assert store.files[f"{base}/original"] == PDF


def test_an_upload_link_that_is_still_valid_cannot_change_an_approved_file(
    ann: Person, store: FakeStore
) -> None:
    ticket = ann.upload(ann.shelf()["id"], store)
    base = f"{ann.id}/{ticket['document']['id']}"
    finish(ann, ticket)
    store.files[f"staging/{base}"] = PDF.replace(b"x", b"y")  # a late upload to the old link
    assert store.files[f"{base}/original"] == PDF
    # The book is deleted later: the stray file goes too.
    assert ann.delete(f"/documents/{ticket['document']['id']}").status_code == 204
    assert store.files == {}


def test_a_file_swapped_after_the_check_is_not_approved(
    ann: Person, store: FakeStore, monkeypatch: pytest.MonkeyPatch
) -> None:
    ticket = ann.upload(ann.shelf()["id"], store)
    base = f"{ann.id}/{ticket['document']['id']}"
    real = store.read_start

    async def swap_after_reading(key: str, count: int) -> bytes:
        start = await real(key, count)
        store.files[key] = b"MZ evil" + b"0" * (len(PDF) - 7)  # same size, different content
        return start

    monkeypatch.setattr(store, "read_start", swap_after_reading)
    response = finish(ann, ticket)
    assert response.status_code == 503  # the copy refused: the file was not the one checked
    assert f"{base}/original" not in store.files
    assert status_of(ann, ticket) == "uploading"


def test_deleting_a_book_that_was_never_finished_removes_what_was_uploaded(
    ann: Person, store: FakeStore, database: Database
) -> None:
    ticket = ann.upload(ann.shelf()["id"], store)
    assert ann.delete(f"/documents/{ticket['document']['id']}").status_code == 204
    assert store.files == {} and used(database, ann) == 0


# Viewing and downloading


def test_a_ready_pdf_has_a_view_link(ann: Person, store: FakeStore) -> None:
    ticket = ann.upload(ann.shelf()["id"], store)
    document_id = ticket["document"]["id"]
    not_yet = ann.get(f"/documents/{document_id}/view-url")
    assert not_yet.status_code == 409 and not_yet.json()["error"]["code"] == "document_not_ready"
    finish(ann, ticket)
    link = ann.get(f"/documents/{document_id}/view-url").json()
    assert link["expires_in"] == 300 and f"{ann.id}/{document_id}/original" in link["url"]
    assert "type=application/pdf" in link["url"]


def test_an_office_file_has_no_view_link_until_the_real_reader_exists(
    ann: Person, store: FakeStore
) -> None:
    ticket = ann.upload(ann.shelf()["id"], store, filename="a.docx", mime_type=DOCX, data=ZIP)
    finish(ann, ticket)
    response = ann.get(f"/documents/{ticket['document']['id']}/view-url")
    assert response.status_code == 409 and response.json()["error"]["code"] == "document_not_ready"


def test_the_original_can_be_downloaded_under_its_own_name(ann: Person, store: FakeStore) -> None:
    ticket = ann.upload(ann.shelf()["id"], store, filename="a.docx", mime_type=DOCX, data=ZIP)
    document_id = ticket["document"]["id"]
    assert ann.get(f"/documents/{document_id}/download-url").status_code == 409  # still uploading
    finish(ann, ticket)
    link = ann.get(f"/documents/{document_id}/download-url").json()
    assert "name=a.docx" in link["url"] and link["expires_in"] == 300


# Lists and search


def make(person: Person, store: FakeStore, shelf: str, *names: str) -> list[dict[str, Any]]:
    return [person.upload(shelf, store, filename=f"{name}.pdf")["document"] for name in names]


def test_a_shelf_lists_its_books_newest_first_in_pages(ann: Person, store: FakeStore) -> None:
    shelf = ann.shelf()
    first, second, third = make(ann, store, shelf["id"], "one", "two", "three")
    page = ann.get(f"/shelves/{shelf['id']}/documents?limit=2").json()
    assert [d["id"] for d in page["items"]] == [third["id"], second["id"]]
    rest = ann.get(f"/shelves/{shelf['id']}/documents?limit=2&cursor={page['next_cursor']}").json()
    assert [d["id"] for d in rest["items"]] == [first["id"]] and rest["next_cursor"] is None


def test_the_name_filter_ignores_case_and_treats_percent_and_underscore_as_letters(
    ann: Person, store: FakeStore
) -> None:
    shelf = ann.shelf()
    make(ann, store, shelf["id"], "Cell Biology", "100% sure", "a_b", "axb")
    names = lambda q: sorted(  # noqa: E731
        d["name"]
        for d in ann.get(f"/shelves/{shelf['id']}/documents", params={"q": q}).json()["items"]
    )
    assert names("cell") == ["Cell Biology"]
    assert names("%") == ["100% sure"]
    assert names("_") == ["a_b"]
    assert names("a_b") == ["a_b"]
    assert names("") == ["100% sure", "Cell Biology", "a_b", "axb"]
    assert ann.get(f"/shelves/{shelf['id']}/documents", params={"q": "x" * 201}).status_code == 422


def test_search_covers_every_shelf_and_filters_by_shelf_and_status(
    ann: Person, store: FakeStore
) -> None:
    a, b = ann.shelf("A"), ann.shelf("B")
    [one] = make(ann, store, a["id"], "alpha")
    [two] = make(ann, store, b["id"], "alpha two")
    finish(ann, {"document": one})
    found = lambda query: sorted(  # noqa: E731
        d["id"] for d in ann.get(f"/search?{query}").json()["items"]
    )
    assert found("") == sorted([one["id"], two["id"]])
    assert found("q=ALPHA") == sorted([one["id"], two["id"]])
    assert found(f"shelf_id={b['id']}") == [two["id"]]
    assert found("status=ready") == [one["id"]]
    assert found("status=uploading") == [two["id"]]
    assert ann.get("/search?status=banana").status_code == 422
    assert ann.get(f"/search?shelf_id={uuid.uuid4()}").json()["items"] == []


# Rename and move


def test_a_book_can_be_renamed_and_moved(ann: Person, store: FakeStore) -> None:
    a, b = ann.shelf("A"), ann.shelf("B")
    [doc] = make(ann, store, a["id"], "old")
    changed = ann.patch(f"/documents/{doc['id']}", {"name": "New name", "shelf_id": b["id"]})
    assert changed.status_code == 200
    assert (changed.json()["name"], changed.json()["shelf_id"]) == ("New name", b["id"])
    assert ann.get(f"/shelves/{a['id']}/documents").json()["items"] == []
    assert changed.json()["original_filename"] == "old.pdf"


@pytest.mark.parametrize("body", [{}, {"name": ""}, {"name": None}, {"shelf_id": "nope"}, {"x": 1}])
def test_a_bad_book_change_is_refused(ann: Person, store: FakeStore, body: dict[str, Any]) -> None:
    [doc] = make(ann, store, ann.shelf()["id"], "x")
    assert ann.patch(f"/documents/{doc['id']}", body).status_code == 422


def test_a_book_cannot_be_moved_to_a_shelf_that_is_not_yours(
    ann: Person, ben: Person, store: FakeStore
) -> None:
    [doc] = make(ann, store, ann.shelf()["id"], "x")
    theirs = ben.shelf()
    response = ann.patch(f"/documents/{doc['id']}", {"shelf_id": theirs["id"]})
    assert response.status_code == 404 and response.json()["error"]["code"] == "shelf_not_found"
    assert ben.get(f"/shelves/{theirs['id']}/documents").json()["items"] == []


# Deleting


def test_deleting_a_book_removes_its_file_and_gives_the_space_back(
    ann: Person, store: FakeStore, database: Database
) -> None:
    ticket = ann.upload(ann.shelf()["id"], store)
    finish(ann, ticket)
    key = f"{ann.id}/{ticket['document']['id']}/original"
    assert key in store.files and used(database, ann) == len(PDF)
    assert ann.delete(f"/documents/{ticket['document']['id']}").status_code == 204
    assert store.files == {} and key in store.deleted
    assert used(database, ann) == 0
    assert owner_query(database, "SELECT 1 FROM documents") == []
    assert owner_query(database, "SELECT 1 FROM ingestion_jobs") == []
    gone = ann.get(f"/documents/{ticket['document']['id']}")
    assert gone.status_code == 404 and gone.json()["error"]["code"] == "document_not_found"


def test_if_the_file_store_is_down_nothing_is_deleted_and_trying_again_works(
    ann: Person, store: FakeStore, database: Database
) -> None:
    ticket = ann.upload(ann.shelf()["id"], store)
    document_id = ticket["document"]["id"]
    store.down = True
    response = ann.delete(f"/documents/{document_id}")
    assert response.status_code == 503 and response.json()["error"]["code"] == "storage_unavailable"
    assert ann.get(f"/documents/{document_id}").status_code == 200
    assert used(database, ann) == len(PDF)
    store.down = False
    assert ann.delete(f"/documents/{document_id}").status_code == 204
    assert store.files == {} and used(database, ann) == 0


def test_deleting_a_shelf_removes_every_file_on_it(
    ann: Person, store: FakeStore, database: Database
) -> None:
    keep, drop = ann.shelf("Keep"), ann.shelf("Drop")
    [kept] = make(ann, store, keep["id"], "kept")
    make(ann, store, drop["id"], "one", "two", "three")
    assert len(store.files) == 4
    assert ann.delete(f"/shelves/{drop['id']}").status_code == 204
    assert list(store.files) == [f"staging/{ann.id}/{kept['id']}"]  # never finished: still staged
    assert used(database, ann) == len(PDF)
    assert len(owner_query(database, "SELECT 1 FROM documents")) == 1


def test_a_failed_shelf_delete_leaves_the_shelf_and_its_books(
    ann: Person, store: FakeStore
) -> None:
    shelf = ann.shelf()
    make(ann, store, shelf["id"], "one")
    store.down = True
    assert ann.delete(f"/shelves/{shelf['id']}").status_code == 503
    store.down = False
    assert ann.get(f"/shelves/{shelf['id']}/documents").json()["items"][0]["name"] == "one"


# Other people's data


def test_nobody_can_reach_another_persons_book_in_any_way(
    ann: Person, ben: Person, store: FakeStore, database: Database
) -> None:
    ticket = ann.upload(ann.shelf()["id"], store)
    finish(ann, ticket)
    doc = ticket["document"]["id"]
    attempts = [
        ben.get(f"/documents/{doc}"),
        ben.patch(f"/documents/{doc}", {"name": "mine now"}),
        ben.delete(f"/documents/{doc}"),
        ben.post(f"/documents/{doc}/complete"),
        ben.post(f"/documents/{doc}/retry"),
        ben.get(f"/documents/{doc}/view-url"),
        ben.get(f"/documents/{doc}/download-url"),
    ]
    for response in attempts:
        assert response.status_code == 404, response.request.url
        assert response.json()["error"]["code"] == "document_not_found"
    assert ben.get("/search").json()["items"] == []
    assert ann.get(f"/documents/{doc}").json()["name"] == "notes"
    assert len(store.files) == 1 and all(key.startswith("staging/") for key in store.deleted)
    assert used(database, ann) == len(PDF)


def test_nobody_can_see_or_change_another_persons_shelf(ann: Person, ben: Person) -> None:
    shelf = ann.shelf()
    assert ben.get("/shelves").json()["items"] == []
    for response in (
        ben.patch(f"/shelves/{shelf['id']}", {"name": "mine"}),
        ben.delete(f"/shelves/{shelf['id']}"),
        ben.get(f"/shelves/{shelf['id']}/documents"),
    ):
        assert response.status_code == 404
        assert response.json()["error"]["code"] == "shelf_not_found"
    assert ann.get("/shelves").json()["items"][0]["name"] == "Biology"


# Signing in


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("get", "/shelves"),
        ("post", "/shelves"),
        ("patch", f"/shelves/{uuid.uuid4()}"),
        ("delete", f"/shelves/{uuid.uuid4()}"),
        ("get", f"/shelves/{uuid.uuid4()}/documents"),
        ("get", "/search"),
        ("post", "/documents/upload-url"),
        ("get", f"/documents/{uuid.uuid4()}"),
        ("patch", f"/documents/{uuid.uuid4()}"),
        ("delete", f"/documents/{uuid.uuid4()}"),
        ("post", f"/documents/{uuid.uuid4()}/complete"),
        ("post", f"/documents/{uuid.uuid4()}/retry"),
        ("get", f"/documents/{uuid.uuid4()}/view-url"),
        ("get", f"/documents/{uuid.uuid4()}/download-url"),
    ],
)
def test_every_endpoint_needs_sign_in(ann: Person, method: str, path: str) -> None:
    response = getattr(ann.http, method)(f"/api/v1{path}")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "token_missing"
