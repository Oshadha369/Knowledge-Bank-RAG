"""The file store. `ObjectStore` is what the rest of the code uses. `S3Store` speaks the S3
protocol, which Cloudflare R2 and most other storage services understand; only settings differ.

boto3 blocks, so each call runs in a thread. Signing a link needs no network call.
"""

import asyncio
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any, Protocol, TypeVar
from urllib.parse import quote

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

T = TypeVar("T")


class StorageUnavailable(Exception):
    """The storage service could not be reached or refused the call."""


@dataclass(frozen=True)
class SignedRequest:
    url: str
    method: str
    headers: dict[str, str]
    expires_in: int


@dataclass(frozen=True)
class StoredObject:
    size: int
    etag: str


class ObjectStore(Protocol):
    def sign_upload(
        self, key: str, *, content_type: str, size: int, expires_in: int
    ) -> SignedRequest: ...

    def sign_download(
        self, key: str, *, expires_in: int, content_type: str, filename: str | None
    ) -> str: ...

    async def stat(self, key: str) -> StoredObject | None: ...

    async def read_start(self, key: str, count: int) -> bytes: ...

    async def copy(self, source: str, target: str, *, if_etag: str) -> None: ...

    async def download(self, key: str, *, max_bytes: int) -> bytes: ...

    async def upload(self, key: str, data: bytes, *, content_type: str) -> None: ...

    async def delete(self, keys: list[str]) -> None: ...


def _content_disposition(filename: str) -> str:
    """`attachment` with a name safe for any header: the UTF-8 form, percent-encoded."""
    return f"attachment; filename*=UTF-8''{quote(filename, safe='')}"


class S3Store:
    def __init__(
        self,
        *,
        bucket: str,
        access_key_id: str,
        secret_access_key: str,
        region: str,
        endpoint: str | None,
        public_endpoint: str | None,
    ) -> None:
        self._bucket = bucket

        def make(address: str | None) -> Any:
            return boto3.client(
                "s3",
                aws_access_key_id=access_key_id,
                aws_secret_access_key=secret_access_key,
                region_name=region,
                endpoint_url=address,
                config=Config(
                    signature_version="s3v4",
                    s3={"addressing_style": "path"},
                    connect_timeout=5,
                    read_timeout=15,
                    retries={"max_attempts": 2, "mode": "standard"},
                ),
            )

        self._client = make(endpoint)
        # Links are signed for the address people's browsers use. Signing needs no connection.
        self._signer = make(public_endpoint or endpoint)

    def sign_upload(
        self, key: str, *, content_type: str, size: int, expires_in: int
    ) -> SignedRequest:
        # Content-Type and Content-Length are part of the signature, so the storage service refuses
        # an upload of a different type or size than the one that was checked and counted.
        url: str = self._signer.generate_presigned_url(
            "put_object",
            Params={
                "Bucket": self._bucket,
                "Key": key,
                "ContentType": content_type,
                "ContentLength": size,
            },
            ExpiresIn=expires_in,
            HttpMethod="PUT",
        )
        return SignedRequest(
            url=url,
            method="PUT",
            # Content-Length is signed too, but browsers set it themselves: it is not listed here.
            headers={"Content-Type": content_type},
            expires_in=expires_in,
        )

    def sign_download(
        self, key: str, *, expires_in: int, content_type: str, filename: str | None
    ) -> str:
        params: dict[str, Any] = {
            "Bucket": self._bucket,
            "Key": key,
            # Whatever the file claims to be, the browser is told its checked type, so an upload
            # can never be served as a web page.
            "ResponseContentType": content_type,
        }
        if filename is not None:
            params["ResponseContentDisposition"] = _content_disposition(filename)
        else:
            params["ResponseContentDisposition"] = "inline"
        url: str = self._signer.generate_presigned_url(
            "get_object", Params=params, ExpiresIn=expires_in, HttpMethod="GET"
        )
        return url

    async def stat(self, key: str) -> StoredObject | None:
        def call() -> StoredObject | None:
            try:
                head = self._client.head_object(Bucket=self._bucket, Key=key)
            except ClientError as problem:
                if problem.response.get("Error", {}).get("Code") in {
                    "404",
                    "NoSuchKey",
                    "NotFound",
                }:
                    return None
                raise
            return StoredObject(size=int(head["ContentLength"]), etag=str(head.get("ETag", "")))

        return await self._run(call)

    async def read_start(self, key: str, count: int) -> bytes:
        def call() -> bytes:
            reply = self._client.get_object(
                Bucket=self._bucket, Key=key, Range=f"bytes=0-{count - 1}"
            )
            data: bytes = reply["Body"].read(count)
            return data

        return await self._run(call)

    async def copy(self, source: str, target: str, *, if_etag: str) -> None:
        """Copies inside the bucket, only if the source is still the file that was checked."""

        def call() -> None:
            self._client.copy_object(
                Bucket=self._bucket,
                Key=target,
                CopySource={"Bucket": self._bucket, "Key": source},
                CopySourceIfMatch=if_etag,
            )

        await self._run(call)

    async def download(self, key: str, *, max_bytes: int) -> bytes:
        """The whole file, or StorageUnavailable if it is larger than `max_bytes`."""

        def call() -> bytes:
            reply = self._client.get_object(Bucket=self._bucket, Key=key)
            data: bytes = reply["Body"].read(max_bytes + 1)
            if len(data) > max_bytes:
                raise StorageUnavailable("the file is larger than expected")
            return data

        return await self._run(call)

    async def upload(self, key: str, data: bytes, *, content_type: str) -> None:
        def call() -> None:
            self._client.put_object(
                Bucket=self._bucket, Key=key, Body=data, ContentType=content_type
            )

        await self._run(call)

    async def delete(self, keys: list[str]) -> None:
        def call() -> None:
            # At most 1000 keys per call. Deleting a key that is already gone is not an error.
            for start in range(0, len(keys), 1000):
                reply = self._client.delete_objects(
                    Bucket=self._bucket,
                    Delete={
                        "Objects": [{"Key": key} for key in keys[start : start + 1000]],
                        "Quiet": True,
                    },
                )
                if reply.get("Errors"):
                    raise StorageUnavailable("some files could not be deleted")

        await self._run(call)

    @staticmethod
    async def _run(call: Callable[[], T]) -> T:
        try:
            return await asyncio.to_thread(call)
        except StorageUnavailable:
            raise
        except (BotoCoreError, ClientError) as problem:
            # Say what kind of failure, never the address or keys inside the message.
            raise StorageUnavailable(type(problem).__name__) from None
