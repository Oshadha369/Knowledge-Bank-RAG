"""The S3 store: what the signed links promise, and how its calls to the service are made.

The calls are checked with botocore's Stubber (no network). That the real service enforces the
signature is that service's job: it is checked by hand against the real store, not here.
"""

import io
from urllib.parse import parse_qs, unquote, urlsplit

import pytest
from botocore.stub import Stubber

from kb_api.storage import S3Store, StorageUnavailable


def make(**changes: object) -> S3Store:
    values: dict[str, object] = {
        "bucket": "kb-bucket",
        "access_key_id": "AKIA-TEST",
        "secret_access_key": "secret-test",
        "region": "auto",
        "endpoint": "http://storage:8333",
        "public_endpoint": "https://files.example.com",
    }
    return S3Store(**{**values, **changes})  # type: ignore[arg-type]


def test_the_upload_link_fixes_the_type_and_the_size() -> None:
    signed = make().sign_upload(
        "user/doc/original", content_type="application/pdf", size=123, expires_in=600
    )
    parts = urlsplit(signed.url)
    query = parse_qs(parts.query)
    assert (parts.scheme, parts.netloc, parts.path) == (
        "https",
        "files.example.com",
        "/kb-bucket/user/doc/original",
    )
    assert query["X-Amz-Expires"] == ["600"]
    # Signed headers: the storage service refuses an upload that differs in any of these.
    assert query["X-Amz-SignedHeaders"] == ["content-length;content-type;host"]
    assert signed.method == "PUT"
    assert signed.headers == {"Content-Type": "application/pdf"}


def test_links_use_the_public_address_not_the_private_one() -> None:
    store = make()
    assert (
        "storage:8333"
        not in store.sign_upload("k", content_type="text/plain", size=1, expires_in=60).url
    )
    assert "files.example.com" in store.sign_download(
        "k", expires_in=60, content_type="text/plain", filename=None
    )
    plain = make(public_endpoint=None)
    assert (
        urlsplit(
            plain.sign_download("k", expires_in=60, content_type="text/plain", filename=None)
        ).netloc
        == "storage:8333"
    )


def test_a_download_is_sent_as_an_attachment_under_the_original_name() -> None:
    url = make().sign_download(
        "k", expires_in=300, content_type="text/markdown", filename='Résumé "final".md'
    )
    query = parse_qs(urlsplit(url).query)
    assert query["response-content-type"] == ["text/markdown"]
    disposition = query["response-content-disposition"][0]
    assert disposition.startswith("attachment; filename*=UTF-8''")
    name = disposition.split("''", 1)[1]
    assert '"' not in name and " " not in name  # the name is percent-encoded
    assert unquote(name) == 'Résumé "final".md'
    assert query["X-Amz-Expires"] == ["300"]


def test_the_view_link_is_shown_in_the_page_not_downloaded() -> None:
    url = make().sign_download("k", expires_in=300, content_type="application/pdf", filename=None)
    assert parse_qs(urlsplit(url).query)["response-content-disposition"] == ["inline"]


@pytest.mark.anyio
class TestCalls:
    @pytest.fixture
    def anyio_backend(self) -> str:
        return "asyncio"

    async def test_stat_reports_the_size_or_none(self) -> None:
        store = make()
        with Stubber(store._client) as stub:
            stub.add_response(
                "head_object", {"ContentLength": 42}, {"Bucket": "kb-bucket", "Key": "a"}
            )
            stub.add_client_error("head_object", "404", http_status_code=404)
            assert (await store.stat("a")).size == 42  # type: ignore[union-attr]
            assert await store.stat("a") is None

    async def test_a_service_error_is_one_plain_exception_without_details(self) -> None:
        store = make()
        with Stubber(store._client) as stub:
            stub.add_client_error("head_object", "InternalError", "secret-detail", 500)
            with pytest.raises(StorageUnavailable) as caught:
                await store.stat("a")
        assert "secret-detail" not in str(caught.value) and "kb-bucket" not in str(caught.value)

    async def test_a_copy_happens_only_if_the_file_is_still_the_one_that_was_checked(self) -> None:
        store = make()
        with Stubber(store._client) as stub:
            stub.add_response(
                "copy_object",
                {},
                {
                    "Bucket": "kb-bucket",
                    "Key": "final",
                    "CopySource": {"Bucket": "kb-bucket", "Key": "staged"},
                    "CopySourceIfMatch": '"abc"',
                },
            )
            await store.copy("staged", "final", if_etag='"abc"')
            stub.add_client_error("copy_object", "PreconditionFailed", http_status_code=412)
            with pytest.raises(StorageUnavailable):
                await store.copy("staged", "final", if_etag='"abc"')

    async def test_only_the_start_of_a_file_is_read(self) -> None:
        store = make()
        with Stubber(store._client) as stub:
            stub.add_response(
                "get_object",
                {"Body": _body(b"%PDF-")},
                {"Bucket": "kb-bucket", "Key": "a", "Range": "bytes=0-4095"},
            )
            assert await store.read_start("a", 4096) == b"%PDF-"

    async def test_deleting_sends_every_key_and_tolerates_missing_files(self) -> None:
        store = make()
        with Stubber(store._client) as stub:
            stub.add_response(
                "delete_objects",
                {},
                {
                    "Bucket": "kb-bucket",
                    "Delete": {"Objects": [{"Key": "a"}, {"Key": "b"}], "Quiet": True},
                },
            )
            await store.delete(["a", "b"])

    async def test_deleting_many_files_is_split_into_batches_of_a_thousand(self) -> None:
        store = make()
        keys = [f"k{i}" for i in range(2001)]
        with Stubber(store._client) as stub:
            for _ in range(3):
                stub.add_response("delete_objects", {})
            await store.delete(keys)
            stub.assert_no_pending_responses()

    async def test_a_partly_failed_delete_is_reported(self) -> None:
        store = make()
        with Stubber(store._client) as stub:
            stub.add_response(
                "delete_objects", {"Errors": [{"Key": "a", "Code": "AccessDenied", "Message": "x"}]}
            )
            with pytest.raises(StorageUnavailable):
                await store.delete(["a"])

    async def test_deleting_nothing_makes_no_call(self) -> None:
        store = make()
        with Stubber(store._client) as stub:
            await store.delete([])
            stub.assert_no_pending_responses()


def _body(data: bytes) -> object:
    from botocore.response import StreamingBody

    return StreamingBody(io.BytesIO(data), len(data))
