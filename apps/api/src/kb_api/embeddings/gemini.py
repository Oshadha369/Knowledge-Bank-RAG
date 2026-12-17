"""Google's Gemini embedding model over its plain REST API (no SDK, so no extra dependency).

One request per text, as in the BE-0 spike. The request follows Google's embeddings guide: POST
`/v1beta/models/{model}:embedContent` with the key in `x-goog-api-key`, a `content` with one text
part and `output_dimensionality`; the answer holds `embedding.values`.

**Not yet run against Google** (no key; DESIGN.md P-10, P-13): the guide does not document the
error body, the 429 and 503 behaviour or a Retry-After header, so those are handled defensively.
The key and the text never appear in an error message or a log.
"""

import asyncio
import json
import math
import urllib.error
import urllib.request
from typing import Any
from urllib.parse import urlsplit

from kb_api.embeddings.errors import ProviderBusy, ProviderRejected
from kb_api.embeddings.provider import DIMENSIONS, is_valid_vector

BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
MAX_ANSWER_BYTES = 2_000_000
# 401 and 403 mean our key is wrong or was withdrawn: a problem of ours, not of the book, so books
# wait for it to be mended instead of failing for good.
BUSY_CODES = {401, 403, 408, 429, 500, 502, 503, 504}


class NoRedirects(urllib.request.HTTPRedirectHandler):
    """A redirect would carry the key header to wherever it points."""

    def redirect_request(self, *args: object, **kwargs: object) -> None:
        return None


OPENER = urllib.request.build_opener(NoRedirects)


class GeminiEmbedder:
    def __init__(
        self,
        api_key: str,
        model: str,
        *,
        concurrency: int = 4,
        timeout: float = 30,
        base_url: str = BASE_URL,
    ) -> None:
        parts = urlsplit(base_url)
        local = parts.scheme == "http" and parts.hostname == "127.0.0.1" and parts.username is None
        if (
            not (parts.scheme == "https" and parts.hostname and parts.username is None)
            and not local
        ):
            raise ValueError("the model address must use https")  # the key travels in a header
        self.model = model
        self._key = api_key
        self._url = f"{base_url}/models/{model}:embedContent"
        self._concurrency = concurrency
        self._timeout = timeout

    async def embed(self, texts: list[str]) -> list[list[float]]:
        gate = asyncio.Semaphore(self._concurrency)

        async def one(text: str) -> list[float]:
            async with gate:
                return await asyncio.to_thread(self._post, text)

        # When one request fails the ones still waiting for a turn are cancelled, so a limit does
        # not make us send more requests.
        tasks = [asyncio.ensure_future(one(text)) for text in texts]
        try:
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_EXCEPTION)
            for task in done:
                if task.exception() is not None:
                    raise task.exception()  # type: ignore[misc]
            return [task.result() for task in tasks]
        finally:
            for task in tasks:
                task.cancel()

    def _post(self, text: str) -> list[float]:
        body = json.dumps(
            {"content": {"parts": [{"text": text}]}, "output_dimensionality": DIMENSIONS}
        ).encode()
        request = urllib.request.Request(  # noqa: S310 - https or loopback only, see __init__
            self._url,
            data=body,
            method="POST",
            headers={"Content-Type": "application/json", "x-goog-api-key": self._key},
        )
        try:
            with OPENER.open(request, timeout=self._timeout) as answer:
                data: Any = json.loads(answer.read(MAX_ANSWER_BYTES))
        except urllib.error.HTTPError as problem:
            problem.close()
            if problem.code in BUSY_CODES:
                raise ProviderBusy(f"model answered {problem.code}", wait_hint(problem)) from None
            raise ProviderRejected(f"model answered {problem.code}") from None
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError):
            raise ProviderBusy("could not reach the model") from None
        except ValueError:
            raise ProviderRejected("the model's answer was not JSON") from None
        embedding = data.get("embedding") if isinstance(data, dict) else None
        values = embedding.get("values") if isinstance(embedding, dict) else None
        if not isinstance(values, list) or not is_valid_vector(values):
            raise ProviderRejected("the model's answer had no usable vector")
        return [float(x) for x in values]


def wait_hint(problem: urllib.error.HTTPError) -> float | None:
    value = problem.headers.get("Retry-After") if problem.headers else None
    try:
        seconds = float(value) if value is not None else None
    except ValueError:
        return None
    if seconds is None or not math.isfinite(seconds) or seconds < 0:
        return None
    return min(seconds, 120.0)
