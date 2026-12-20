"""Measuring whether answers are right (NFR-012, Q-18: a pass mark of 85%).

Three things are checked for each question: was the right page among the passages found (recall),
did the answer cite that page (citation accuracy), and did a question the books cannot answer get
the plain "not found" sentence. The score is the share of questions answered correctly: a cited
right page for an answerable one, a refusal for an unanswerable one. Run with the stand-in models
this proves the pipeline; run with real models and real books it measures the product.
"""

from dataclasses import dataclass, field
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from kb_api.rag.service import RagService
from kb_api.rag.types import Finished

PASS_MARK = 0.85


@dataclass(frozen=True)
class Question:
    text: str
    book: str | None  # the book that holds the answer; None for a question the books cannot answer
    page: int | None = None
    history: tuple[str, ...] = ()
    pages: tuple[int, ...] = ()  # when several pages hold the answer, any of them is right

    def accepts(self, page: int) -> bool:
        if self.pages:
            return page in self.pages
        return self.page is None or page == self.page


@dataclass
class Outcome:
    question: Question
    found_right_page: bool = False
    cited_right_page: bool = False
    refused: bool = False
    cited_other_books: bool = False

    @property
    def correct(self) -> bool:
        if self.question.book is None:
            return self.refused
        return self.cited_right_page


@dataclass
class Report:
    outcomes: list[Outcome] = field(default_factory=list)

    def _share(self, flags: list[bool]) -> float:
        return sum(flags) / len(flags) if flags else 1.0

    @property
    def score(self) -> float:
        return self._share([o.correct for o in self.outcomes])

    @property
    def recall(self) -> float:
        return self._share([o.found_right_page for o in self.outcomes if o.question.book])

    @property
    def citation_accuracy(self) -> float:
        return self._share([o.cited_right_page for o in self.outcomes if o.question.book])

    @property
    def refusal_accuracy(self) -> float:
        return self._share([o.refused for o in self.outcomes if o.question.book is None])

    @property
    def passed(self) -> bool:
        return self.score >= PASS_MARK

    def failures(self) -> list[str]:
        return [o.question.text for o in self.outcomes if not o.correct]


async def evaluate(
    service: RagService, db: AsyncSession, questions: list[Question], books: dict[str, UUID]
) -> Report:
    """Asks every question the way a chat would, with no mentions (the whole library)."""
    report = Report()
    for question in questions:
        outcome = Outcome(question)
        history = list(question.history)
        _, passages = await service.find_passages(db, question.text, history=history)
        wanted = books.get(question.book) if question.book else None
        outcome.found_right_page = any(
            p.document_id == wanted and question.accepts(p.page) for p in passages
        )
        finished = None
        async for event in service.answer(db, question.text, history=history):
            if isinstance(event, Finished):
                finished = event
        if finished is None:  # cannot happen: every answer ends with Finished
            raise RuntimeError("the answer never finished")
        outcome.refused = finished.not_found
        outcome.cited_right_page = any(
            c.document_id == wanted and question.accepts(c.page) for c in finished.citations
        )
        outcome.cited_other_books = any(c.document_id != wanted for c in finished.citations)
        report.outcomes.append(outcome)
    return report
