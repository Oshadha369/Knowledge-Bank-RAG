"""Writing an answer and sending it as Server-Sent Events.

Order of events: `start`, any number of `token`, then `citation` for each source, then `done`; or
`error` instead of `done` if the answer could not be finished. Whatever happens, even if the person
closes the page, what was written is saved first (`incomplete: true` unless it finished).
"""

import asyncio
import json
import logging
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

import anyio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from kb_api.chat.asking import Question, save_answer
from kb_api.db.engine import user_session
from kb_api.embeddings import ProviderBusy
from kb_api.embeddings.errors import ProviderRejected
from kb_api.rag.service import RagService
from kb_api.rag.types import Citation, Finished, Passage, Token

log = logging.getLogger("kb_api.chat")

FAILED_MESSAGE = "Something went wrong while writing the answer. Please try again."
SAVE_SECONDS = 10  # the most a save after the person left may take: shutdown must not hang
MAX_AT_ONCE = 3  # answers one person may have being written at the same time
BUSY_MESSAGE = "The assistant is busy right now. Please try again in a moment."
DAILY_LIMIT_MESSAGE = "The AI allowance for today is used up. It works again after the reset."


def sse(event: str, data: dict[str, Any]) -> bytes:
    return f"event: {event}\ndata: {json.dumps(data, separators=(',', ':'))}\n\n".encode()


def estimate_tokens(text: str) -> int:
    """About four characters to a token. The model's own count is not given with a streamed
    answer, so the numbers in `done` and in the usage record are estimates."""
    return max(1, -(-len(text) // 4)) if text else 0


@dataclass
class Running:
    user_id: UUID
    chat_id: UUID
    stop: asyncio.Event = field(default_factory=asyncio.Event)


class Generations:
    """The answers being written right now by this server process, by answer id.

    One process only: a stop request that reaches another process finds nothing and does nothing
    (DESIGN.md D-59). Behind several workers the stop would have to travel through Valkey.
    """

    def __init__(self) -> None:
        self._running: dict[UUID, Running] = {}

    def add(self, answer_id: UUID, running: Running) -> None:
        self._running[answer_id] = running

    def remove(self, answer_id: UUID) -> None:
        self._running.pop(answer_id, None)

    def stop(self, answer_id: UUID, user_id: UUID, chat_id: UUID) -> bool:
        """Asks an answer to finish early. Only its owner, in its own chat, can."""
        running = self._running.get(answer_id)
        if running is None or running.user_id != user_id or running.chat_id != chat_id:
            return False
        running.stop.set()
        return True

    def count(self, user_id: UUID) -> int:
        return sum(1 for running in self._running.values() if running.user_id == user_id)

    def __len__(self) -> int:
        return len(self._running)


_STOPPED = object()
_END = object()


async def _next(events: AsyncIterator[Token | Finished], stop: asyncio.Event) -> object:
    """The next event, or `_STOPPED` as soon as a stop is asked for, even while the model is
    still thinking and has written nothing."""
    if stop.is_set():
        return _STOPPED
    fetch = asyncio.ensure_future(anext(events, _END))
    waiter = asyncio.ensure_future(stop.wait())
    try:
        await asyncio.wait({fetch, waiter}, return_when=asyncio.FIRST_COMPLETED)
    finally:
        waiter.cancel()
        if not fetch.done():
            fetch.cancel()
            # Wait until the model's stream has really stopped: closing it while it is still
            # running is an error. Shielded, because this may be a cancellation in progress.
            with anyio.CancelScope(shield=True):
                await asyncio.gather(fetch, return_exceptions=True)
    if fetch.cancelled():
        return _STOPPED
    return fetch.result()


async def stream_answer(
    *,
    question: Question,
    factory: async_sessionmaker[AsyncSession],
    rag: RagService,
    generations: Generations,
) -> AsyncIterator[bytes]:
    running = Running(question.user_id, question.chat_id)
    generations.add(question.assistant_id, running)
    written: list[str] = []
    passages: list[Passage] = []
    finished: Finished | None = None
    outcome = "error"  # until it is known to be better
    error_message = FAILED_MESSAGE
    error_code = "provider_unavailable"
    saved = False
    try:
        yield sse(
            "start",
            {
                "message_id": str(question.assistant_id),
                "user_message_id": str(question.user_message_id),
            },
        )
        try:
            # Reading the books takes a short transaction of its own, closed before the model
            # starts writing.
            # The rewrite and the embedding call the model, so they run before it, with no
            # transaction open at all.
            search_text, vector = await rag.prepare(question.text, question.history)
            async with user_session(factory, question.user_id) as db:
                passages = await rag.search(
                    db,
                    search_text,
                    vector,
                    mentioned_document_ids=question.mentioned,
                    shelf_id=question.shelf_id,
                )
            events = rag.answer_from(search_text, passages)
            try:
                while True:
                    event = await _next(events, running.stop)
                    if event is _STOPPED:
                        outcome = "stopped"
                        break
                    if event is _END:
                        outcome = "finished" if finished else "error"
                        break
                    if isinstance(event, Token):
                        written.append(event.text)
                        yield sse("token", {"text": event.text})
                    elif isinstance(event, Finished):
                        finished = event
            finally:
                await events.aclose()  # type: ignore[attr-defined]
        except (ProviderBusy, ProviderRejected) as problem:
            log.warning("the model could not be used for an answer")
            outcome, error_message = "error", BUSY_MESSAGE
            if isinstance(problem, ProviderBusy) and problem.daily_limit:
                error_code, error_message = "ai_limit_reached", DAILY_LIMIT_MESSAGE
        except Exception:
            log.exception("writing an answer failed")
            outcome = "error"

        content, citations = _keep(outcome, finished, written, passages, rag)
        incomplete = outcome != "finished"
        tokens_in = estimate_tokens(question.text) + sum(estimate_tokens(p.text) for p in passages)
        tokens_out = estimate_tokens(content)
        try:
            await save_answer(
                factory,
                question,
                content=content,
                citations=citations,
                incomplete=incomplete,
                tokens_in=tokens_in,
                tokens_out=tokens_out,
            )
            saved = True
        except Exception:
            log.exception("could not save an answer")
            outcome, error_message = "error", FAILED_MESSAGE
            saved = True  # do not try again below
        for citation in citations:
            yield sse("citation", _citation_event(citation))
        if outcome == "error":
            yield sse("error", {"code": error_code, "message": error_message})
        else:
            yield sse(
                "done",
                {
                    "message_id": str(question.assistant_id),
                    "tokens_in": tokens_in,
                    "tokens_out": tokens_out,
                    "incomplete": incomplete,
                },
            )
    finally:
        # The person left (the connection closed) or the server is stopping: keep what was
        # written. Shielded, because the task is being cancelled and a save would be cancelled too.
        if not saved:
            with anyio.move_on_after(SAVE_SECONDS, shield=True):
                try:
                    content, citations = _keep("dropped", finished, written, passages, rag)
                    await save_answer(
                        factory,
                        question,
                        content=content,
                        citations=citations,
                        incomplete=True,
                        tokens_in=estimate_tokens(question.text)
                        + sum(estimate_tokens(p.text) for p in passages),
                        tokens_out=estimate_tokens(content),
                    )
                except Exception:
                    log.exception("could not save an answer after the connection closed")
        generations.remove(question.assistant_id)


def _keep(
    outcome: str,
    finished: Finished | None,
    written: list[str],
    passages: list[Passage],
    rag: RagService,
) -> tuple[str, list[Citation]]:
    """What to save. A finished answer is the checked one; anything else is what was written."""
    if outcome == "finished" and finished is not None:
        return finished.content, finished.citations
    return rag.partial("".join(written), passages)


def _citation_event(citation: Citation) -> dict[str, Any]:
    return {
        "index": citation.index,
        "document_id": str(citation.document_id),
        "document_name": citation.document_name,
        "document_available": True,
        "page": citation.page,
        "quote": citation.quote,
    }
