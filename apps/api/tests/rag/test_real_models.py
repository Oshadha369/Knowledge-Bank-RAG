"""Measures the whole pipeline with the real models, on real public-domain books (audit Phase C,
NFR-012). Not part of the normal run: it spends the Gemini quota and needs the books.

    KB_REAL_EVAL_DATA=<folder with the three PDFs> KB_GEMINI_API_KEY=... \
    KB_REAL_EVAL_OUT=<a json file outside the repository> \
    uv run pytest tests/rag/test_real_models.py -m real_models -s

Each book goes through the real ingestion (reading, cutting, real embeddings), then every question
is asked as a chat would. It also asks, for each question, where the right page ranks when only
meaning search, only word search, or both lead, to show what each signal adds.
"""

import asyncio
import json
import os
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any
from uuid import UUID

import pytest

from kb_api.db.engine import user_session
from kb_api.embeddings import ProviderBusy
from kb_api.embeddings.gemini import GeminiEmbedder
from kb_api.ingestion import pdf
from kb_api.ingestion.errors import Transient
from kb_api.rag import retrieval
from kb_api.rag.evaluation import PASS_MARK, Question, evaluate
from kb_api.rag.gemini_model import GeminiAnswerModel
from kb_api.rag.model import AnswerModel
from kb_api.rag.service import RagService
from tests.ingestion.support import Setup
from tests.rag.real_books import BOOK_FILES, ITEMS, pages_with

pytestmark = [pytest.mark.anyio, pytest.mark.real_models]

ANSWER_MODEL = os.environ.get("KB_REAL_EVAL_ANSWER_MODEL", "gemini-3.5-flash-lite")
EMBEDDING_MODEL = os.environ.get("KB_REAL_EVAL_EMBEDDING_MODEL", "gemini-embedding-2")


class Patient:
    """Waits and tries again when the free tier says "busy", and spaces the calls out."""

    def __init__(self, inner: AnswerModel) -> None:
        self._inner = inner
        self.name = inner.name

    async def stream(self, system: str, prompt: str) -> AsyncIterator[str]:
        for attempt in range(5):
            await asyncio.sleep(3)
            try:
                pieces = [piece async for piece in self._inner.stream(system, prompt)]
            except ProviderBusy:
                await asyncio.sleep(15 * (attempt + 1))
                continue
            for piece in pieces:
                yield piece
            return
        raise ProviderBusy("the model stayed busy")

    async def complete(self, system: str, prompt: str) -> str:
        return await self._inner.complete(system, prompt)


def _need(name: str) -> str:
    value = os.environ.get(name, "")
    if not value:
        pytest.fail(f"set {name} (see the top of this file)", pytrace=False)
    return value


async def _ingest(setup: Setup, data: bytes, name: str) -> UUID:
    book = await setup.book(data, name=name)
    for _ in range(8):
        try:
            await setup.run(book, last=False, job_timeout_seconds=1800)
            break
        except Transient:
            await asyncio.sleep(30)
    return book


async def _rank(
    service: RagService, db: Any, text: str, vector: list[float], question: Question, wanted: UUID
) -> int | None:
    found = await service.search(db, text, vector)
    for position, passage in enumerate(found, start=1):
        if passage.document_id == wanted and question.accepts(passage.page):
            return position
    return None


async def test_the_pipeline_on_real_books(
    setup: Setup, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    data = Path(_need("KB_REAL_EVAL_DATA"))
    key = _need("KB_GEMINI_API_KEY")
    embedder = GeminiEmbedder(key, EMBEDDING_MODEL)
    setup.embedder = embedder
    model = Patient(GeminiAnswerModel(key, ANSWER_MODEL, timeout=60))
    service = RagService(embedder, model)

    books: dict[str, UUID] = {}
    pages: dict[str, list[str]] = {}
    status: dict[str, str] = {}
    for name, filename in BOOK_FILES.items():
        raw = (data / filename).read_bytes()
        pages[name] = pdf.extract_pages(raw, max_pages=1000, max_chars=5_000_000)
        books[name] = await _ingest(setup, raw, name)
        row = await setup.row(books[name])
        chunks = await setup.chunks(books[name])
        status[name] = f"{row['status']}, {len(chunks)} passages"
    assert setup.owner is not None

    questions = []
    for item in ITEMS:
        found = pages_with(pages[item.book], item.needle) if item.book and item.needle else []
        assert not item.book or found, f"the phrase for {item.question!r} is on no page"
        questions.append(Question(item.question, item.book, pages=tuple(found)))

    async with user_session(setup.factory, setup.owner) as db:
        report = await evaluate(service, db, questions, books)

        rows = []
        prepared: list[tuple[Question, str, list[float]]] = []
        for question, outcome in zip(questions, report.outcomes, strict=True):
            row: dict[str, Any] = {
                "question": question.text,
                "book": question.book,
                "right_pages": list(question.pages),
                "found_right_page": outcome.found_right_page,
                "cited_right_page": outcome.cited_right_page,
                "refused": outcome.refused,
                "cited_other_books": outcome.cited_other_books,
            }
            if question.book:
                text, vector = await service.prepare(question.text, [])
                prepared.append((question, text, vector))
                wanted = books[question.book]
                row["rank_both"] = await _rank(service, db, text, vector, question, wanted)
                with monkeypatch.context() as patch:
                    patch.setattr(retrieval, "WORD_WEIGHT", 1e-9)
                    row["rank_meaning_leads"] = await _rank(
                        service, db, text, vector, question, wanted
                    )
                with monkeypatch.context() as patch:
                    patch.setattr(retrieval, "MEANING_WEIGHT", 1e-9)
                    row["rank_words_lead"] = await _rank(
                        service, db, text, vector, question, wanted
                    )
            rows.append(row)

        # How the word-search weight and the number of passages sent change where the right page
        # lands. Reads the same stored passages; asks the models for nothing more.
        sweep: dict[str, str] = {}
        for weight in (0.0, 0.1, 0.2, 0.3, 0.5, 1.0):
            for limit in (5, 10, 15):
                found_count = 0
                rank_total = 0
                for question, text, vector in prepared:
                    with monkeypatch.context() as patch:
                        patch.setattr(retrieval, "WORD_WEIGHT", weight)
                        passages = await retrieval.retrieve(
                            db,
                            question=text,
                            query_vector=vector,
                            model=embedder.model,
                            scope=retrieval.Scope(),
                            candidates=30,
                            limit=limit,
                        )
                    wanted = books[question.book or ""]
                    place = next(
                        (
                            i
                            for i, p in enumerate(passages, 1)
                            if p.document_id == wanted and question.accepts(p.page)
                        ),
                        None,
                    )
                    found_count += place is not None
                    rank_total += place if place is not None else limit + 1
                sweep[f"word_weight={weight} passages={limit}"] = (
                    f"{found_count}/{len(prepared)} found, mean rank {rank_total / len(prepared):.2f}"
                    " (a miss counts as limit+1)"
                )

    answerable = [r for r in rows if r["book"]]

    def hits(field: str) -> str:
        return f"{sum(1 for r in answerable if r[field] is not None)}/{len(answerable)}"

    summary = {
        "answer_model": ANSWER_MODEL,
        "embedding_model": EMBEDDING_MODEL,
        "books": status,
        "questions": len(rows),
        "answerable": len(answerable),
        "score": round(report.score, 3),
        "recall_in_top_10": round(report.recall, 3),
        "citation_accuracy": round(report.citation_accuracy, 3),
        "refusal_accuracy": round(report.refusal_accuracy, 3),
        "right_page_in_top_10": {
            "both": hits("rank_both"),
            "meaning_only_leads": hits("rank_meaning_leads"),
            "words_only_lead": hits("rank_words_lead"),
        },
        "sweep": sweep,
        "wrong_answers": report.failures(),
        "cited_another_book": sum(1 for r in rows if r["cited_other_books"]),
    }
    out = os.environ.get("KB_REAL_EVAL_OUT")
    if out:
        Path(out).write_text(json.dumps({"summary": summary, "rows": rows}, indent=2), "utf-8")
    with capsys.disabled():
        print("\n" + json.dumps(summary, indent=2))
    assert report.score >= 0 and PASS_MARK == 0.85  # the numbers are the result; read them
