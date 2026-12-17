"""Answering a question from a person's books: rewrite it if it is a follow-up, find passages,
ask the model, stream its words, then check the sources it named (Q-13: plain text with [n]
markers, checked at the end).

An answer is only kept if it is grounded: one that names no real passage is replaced by the plain
"not found" sentence, and made-up source numbers are removed. The streamed words are what the
model said; `Finished.content` is the checked version and replaces them. BE-8 puts this behind the
chat endpoints and the event stream.
"""

import logging
import time
from collections.abc import AsyncGenerator, AsyncIterator
from contextlib import aclosing
from dataclasses import dataclass
from typing import cast
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from kb_api.embeddings import EmbeddingProvider, ProviderBusy, embed_texts
from kb_api.embeddings.errors import ProviderRejected
from kb_api.embeddings.prompts import as_query
from kb_api.rag.citations import citations_for, is_not_found, numbers_in, remove_invented
from kb_api.rag.model import AnswerModel
from kb_api.rag.prompt import (
    NOT_FOUND,
    REWRITE_SYSTEM,
    SYSTEM,
    build_prompt,
    build_rewrite_prompt,
)
from kb_api.rag.retrieval import Scope, retrieve
from kb_api.rag.types import Citation, Finished, Passage, Token

log = logging.getLogger("kb_api.rag")

MAX_REWRITTEN = 500
MAX_QUESTION = 4000
MAX_HISTORY = 6


@dataclass(frozen=True)
class RagLimits:
    candidates: int = 30  # per search, before the two are fused
    passages: int = 10  # sent to the model (P-11)
    # Someone is waiting for the answer, and a database connection is held meanwhile: the question
    # is embedded with one retry and gives up after this many seconds.
    embedding_retries: int = 1
    embedding_seconds: float = 15.0


class RagService:
    def __init__(
        self,
        embedder: EmbeddingProvider,
        model: AnswerModel,
        limits: RagLimits | None = None,
    ) -> None:
        self._embedder = embedder
        self._model = model
        self._limits = limits or RagLimits()

    async def standalone_question(self, question: str, history: list[str]) -> str:
        """A follow-up like "and the second one?" made to stand alone. Any trouble means the
        question is used as it was written: a failed rewrite must never block an answer."""
        if not history:
            return question
        try:
            rewritten = await self._model.complete(
                REWRITE_SYSTEM, build_rewrite_prompt(history, question)
            )
        except (ProviderBusy, ProviderRejected):
            log.warning("could not rewrite a question; using it as written")
            return question
        one_line = " ".join(rewritten.split())[:MAX_REWRITTEN]
        return one_line or question

    async def prepare(self, question: str, history: list[str]) -> tuple[str, list[float]]:
        """The question as it will be searched for (rewritten if it was a follow-up) and its
        meaning vector. Both call the model, so this needs no database and a caller should not
        hold a transaction open while it runs."""
        question = question.strip()[:MAX_QUESTION]
        search_text = await self.standalone_question(question, history[-MAX_HISTORY:])
        (vector,) = await embed_texts(
            self._embedder,
            [as_query(search_text)],
            retries=self._limits.embedding_retries,
            deadline=time.monotonic() + self._limits.embedding_seconds,
        )
        return search_text, vector

    async def search(
        self,
        db: AsyncSession,
        search_text: str,
        vector: list[float],
        *,
        mentioned_document_ids: tuple[UUID, ...] = (),
        shelf_id: UUID | None = None,
    ) -> list[Passage]:
        return await retrieve(
            db,
            question=search_text,
            query_vector=vector,
            model=self._embedder.model,
            scope=Scope(mentioned_document_ids, shelf_id),
            candidates=self._limits.candidates,
            limit=self._limits.passages,
        )

    async def find_passages(
        self,
        db: AsyncSession,
        question: str,
        *,
        history: list[str],
        mentioned_document_ids: tuple[UUID, ...] = (),
        shelf_id: UUID | None = None,
    ) -> tuple[str, list[Passage]]:
        """The question as it was searched for (rewritten if it was a follow-up), and the passages
        found, best first."""
        search_text, vector = await self.prepare(question, history)
        passages = await self.search(
            db,
            search_text,
            vector,
            mentioned_document_ids=mentioned_document_ids,
            shelf_id=shelf_id,
        )
        return search_text, passages

    async def answer(
        self,
        db: AsyncSession,
        question: str,
        *,
        history: list[str] | None = None,
        mentioned_document_ids: tuple[UUID, ...] = (),
        shelf_id: UUID | None = None,
    ) -> AsyncIterator[Token | Finished]:
        """Yields Token events as the model writes, then one Finished. Raises ProviderBusy or
        ProviderRejected when the embedding or the answering model cannot be used; the caller
        keeps the tokens it already saw as an incomplete answer."""
        search_text, passages = await self.find_passages(
            db,
            question,
            history=history or [],
            mentioned_document_ids=mentioned_document_ids,
            shelf_id=shelf_id,
        )
        async for event in self.answer_from(search_text, passages):
            yield event

    async def answer_from(
        self, search_text: str, passages: list[Passage]
    ) -> AsyncIterator[Token | Finished]:
        """The second half of `answer`, for a caller that found the passages in a database session
        of its own and closed it: no connection is held while the model writes."""
        if not passages:  # nothing to ground an answer in: do not ask the model at all
            yield Token(NOT_FOUND)
            yield Finished(NOT_FOUND, [], not_found=True)
            return
        written: list[str] = []
        prompt = build_prompt(search_text, passages)
        # `aclosing`: the model's stream is closed as soon as this one is, not when it is collected.
        stream = cast("AsyncGenerator[str, None]", self._model.stream(SYSTEM, prompt))
        async with aclosing(stream) as pieces:
            async for piece in pieces:
                written.append(piece)
                yield Token(piece)
        yield self._check("".join(written), passages_count=len(passages), passages=passages)

    @staticmethod
    def partial(written: str, passages: list[Passage]) -> tuple[str, list[Citation]]:
        """What to keep of an answer that stopped early: the words so far, without source numbers
        that name nothing, and the sources it did name."""
        cleaned, _ = remove_invented(written, len(passages))
        return cleaned.strip(), citations_for(cleaned, passages)

    @staticmethod
    def _check(answer: str, *, passages_count: int, passages: list[Passage]) -> Finished:
        if is_not_found(answer):
            return Finished(NOT_FOUND, [], not_found=True, passages_used=passages_count)
        cleaned, removed = remove_invented(answer, passages_count)
        citations = citations_for(cleaned, passages)
        if not citations:
            # Words with no real source behind them are not an answer from the person's books.
            log.warning("an answer named no real source; replaced by 'not found'")
            return Finished(
                NOT_FOUND, [], not_found=True, removed_markers=removed, passages_used=passages_count
            )
        return Finished(
            cleaned.strip(),
            citations,
            not_found=False,
            removed_markers=removed,
            passages_used=passages_count,
        )


__all__ = ["RagLimits", "RagService", "numbers_in"]
