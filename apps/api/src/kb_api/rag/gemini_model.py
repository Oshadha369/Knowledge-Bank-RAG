"""Google's Gemini answering model over its plain REST API (no SDK, no extra package).

Follows the generateContent reference: POST `/v1beta/models/{model}:streamGenerateContent?alt=sse`
with `systemInstruction`, `contents` and `generationConfig`; every `data:` line is a JSON chunk
whose words are in `candidates[0].content.parts[].text`. The key goes in the `x-goog-api-key`
header, never in the address.

**Not yet run against Google** (no key; DESIGN.md P-10, P-13). Google's pages did not document the
error body, 429 and 503 behaviour, the exact end of the stream, or which header generateContent
accepts, and the main text-generation guide has moved to a different "Interactions" API. Expect to
adjust this file at the first real run. Errors never carry the key, the prompt or the answer.
"""

import asyncio
import json
import urllib.error
import urllib.request
from collections.abc import AsyncIterator
from typing import Any
from urllib.parse import urlsplit

from kb_api.embeddings.errors import ProviderBusy, ProviderRejected
from kb_api.embeddings.gemini import OPENER, busy_or_rejected
from kb_api.modelusage.recorder import UsageRecorder

BASE_URL = "https://generativelanguage.googleapis.com/v1beta"
MAX_LINE_BYTES = 1_000_000
MAX_ANSWER_CHARS = 30_000
MAX_LINES = 20_000
MAX_OUTPUT_TOKENS = 1024
BLOCKED = "the model declined to answer"


class GeminiAnswerModel:
    def __init__(
        self,
        api_key: str,
        model: str,
        *,
        timeout: float = 60,
        total_seconds: float = 180,
        base_url: str = BASE_URL,
        usage: UsageRecorder | None = None,
    ) -> None:
        parts = urlsplit(base_url)
        local = parts.scheme == "http" and parts.hostname == "127.0.0.1" and parts.username is None
        if (
            not (parts.scheme == "https" and parts.hostname and parts.username is None)
            and not local
        ):
            raise ValueError("the model address must use https")
        self.name = model
        self._key = api_key
        self._url = f"{base_url}/models/{model}:streamGenerateContent?alt=sse"
        self._timeout = timeout
        self._total = total_seconds
        self._usage = usage

    async def complete(self, system: str, prompt: str) -> str:
        return "".join([piece async for piece in self.stream(system, prompt)])

    async def stream(self, system: str, prompt: str) -> AsyncIterator[str]:
        try:
            async with asyncio.timeout(self._total):  # however slowly the lines trickle in
                response = await asyncio.to_thread(self._open, system, prompt)
                sent = lines = 0
                try:
                    while lines < MAX_LINES:
                        line = await asyncio.to_thread(self._read_line, response)
                        if line is None:
                            return
                        lines += 1
                        for piece in self._pieces(line):
                            sent += len(piece)
                            if sent > MAX_ANSWER_CHARS:
                                return
                            yield piece
                finally:
                    response.close()
        except TimeoutError:
            raise ProviderBusy("the model took too long") from None

    def _open(self, system: str, prompt: str) -> Any:
        body = json.dumps(
            {
                "systemInstruction": {"parts": [{"text": system}]},
                "contents": [{"role": "user", "parts": [{"text": prompt}]}],
                "generationConfig": {"maxOutputTokens": MAX_OUTPUT_TOKENS},
            }
        ).encode()
        request = urllib.request.Request(  # noqa: S310 - https or loopback only, see __init__
            self._url,
            data=body,
            method="POST",
            headers={"Content-Type": "application/json", "x-goog-api-key": self._key},
        )
        try:
            response = OPENER.open(request, timeout=self._timeout)
        except urllib.error.HTTPError as problem:
            raise busy_or_rejected(problem, self.name, self._usage) from None
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError):
            raise ProviderBusy("could not reach the model") from None
        if self._usage is not None:
            self._usage.succeeded(self.name)
        return response

    @staticmethod
    def _read_line(response: Any) -> str | None:
        try:
            raw = response.readline(MAX_LINE_BYTES)
        except (TimeoutError, ConnectionError, OSError):
            raise ProviderBusy("the connection to the model dropped") from None
        return raw.decode("utf-8", errors="replace") if raw else None

    @staticmethod
    def _pieces(line: str) -> list[str]:
        line = line.strip()
        if not line.startswith("data:"):
            return []
        try:
            chunk = json.loads(line.removeprefix("data:").strip())
        except ValueError:
            raise ProviderRejected("the model's answer was not JSON") from None
        if not isinstance(chunk, dict):
            return []
        feedback = chunk.get("promptFeedback")
        if isinstance(feedback, dict) and feedback.get("blockReason"):
            raise ProviderRejected(BLOCKED)
        pieces: list[str] = []
        candidates = chunk.get("candidates")
        for candidate in candidates[:1] if isinstance(candidates, list) else []:
            if not isinstance(candidate, dict):
                continue
            content = candidate.get("content")
            parts = content.get("parts") if isinstance(content, dict) else None
            for part in parts if isinstance(parts, list) else []:
                text = part.get("text") if isinstance(part, dict) else None
                if isinstance(text, str):
                    pieces.append(text)
            if candidate.get("finishReason") in {"SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST"}:
                raise ProviderRejected(BLOCKED)
        return pieces
