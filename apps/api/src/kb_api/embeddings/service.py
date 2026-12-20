"""Asking the model for vectors, patiently: waits and tries again when it is busy, and checks what
comes back before anything is saved."""

import asyncio
import logging
import random
import time
from collections.abc import Awaitable, Callable

from kb_api.config import Settings
from kb_api.embeddings.errors import ProviderBusy, ProviderRejected
from kb_api.embeddings.fake import FakeEmbedder
from kb_api.embeddings.gemini import GeminiEmbedder
from kb_api.embeddings.provider import EmbeddingProvider, is_valid_vector
from kb_api.modelusage.recorder import UsageRecorder

log = logging.getLogger("kb_api.embeddings")

FIRST_WAIT = 2.0
LONGEST_WAIT = 30.0


def make_provider(settings: Settings, usage: UsageRecorder | None = None) -> EmbeddingProvider:
    if settings.embedding_provider == "fake":
        log.warning("embeddings use the FAKE model: search will not understand meanings")
        return FakeEmbedder()
    if settings.gemini_api_key is None:  # the settings refuse to start without it
        raise ValueError("KB_GEMINI_API_KEY is not set")
    return GeminiEmbedder(
        settings.gemini_api_key.get_secret_value(),
        settings.embedding_model,
        concurrency=settings.embedding_concurrency,
        timeout=settings.embedding_timeout_seconds,
        usage=usage,
    )


async def embed_texts(
    provider: EmbeddingProvider,
    texts: list[str],
    *,
    retries: int,
    deadline: float | None = None,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    clock: Callable[[], float] = time.monotonic,
) -> list[list[float]]:
    """Vectors for the texts, in order. `deadline` is a time on `clock` that must not be passed,
    neither by a call nor by a wait: the job has a time limit of its own, and running into it would
    blame the book. Raises ProviderBusy once the tries or the time are used up, and
    ProviderRejected for an answer that cannot be used."""
    for attempt in range(retries + 1):
        remaining = None if deadline is None else deadline - clock()
        if remaining is not None and remaining <= 0:
            raise ProviderBusy("out of time")
        try:
            async with asyncio.timeout(remaining):
                vectors = await provider.embed(texts)
        except TimeoutError:
            raise ProviderBusy("out of time") from None
        except ProviderBusy as problem:
            if attempt == retries or problem.daily_limit:
                raise  # a used-up day cannot be waited out in a few seconds
            wait = max(problem.retry_after or 0.0, min(LONGEST_WAIT, FIRST_WAIT * 2**attempt))
            wait += random.SystemRandom().uniform(0, wait / 4)  # workers must not move together
            if deadline is not None and clock() + wait >= deadline:
                raise ProviderBusy("out of time") from None  # no point waiting past the job's end
            log.warning("the embedding model is busy", extra={"attempt": attempt + 1})
            await sleep(wait)
            continue
        if len(vectors) != len(texts) or not all(is_valid_vector(v) for v in vectors):
            raise ProviderRejected("the model returned the wrong number or shape of vectors")
        return vectors
    raise AssertionError("unreachable")  # pragma: no cover
