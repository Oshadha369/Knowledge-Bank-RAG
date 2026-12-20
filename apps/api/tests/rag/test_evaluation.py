"""The evaluation suite (NFR-012): with the stand-in models it proves the pipeline end to end on a
library made for this project; the same code measures real models once there is a key."""

from uuid import UUID

import pytest

from kb_api.db.engine import user_session
from kb_api.embeddings.fake import FakeEmbedder
from kb_api.rag.evaluation import PASS_MARK, Outcome, Question, Report, evaluate
from kb_api.rag.fake_model import FakeAnswerModel
from kb_api.rag.prompt import NOT_FOUND
from kb_api.rag.service import RagService
from tests.ingestion.support import Setup
from tests.pdfs import make_pdf
from tests.rag.corpus import BOOKS, QUESTIONS

pytestmark = pytest.mark.anyio


async def library(setup: Setup) -> dict[str, UUID]:
    books = {}
    for name, pages in BOOKS.items():
        book = await setup.book(make_pdf(pages), name=name)
        await setup.run(book)
        books[name] = book
    return books


async def test_the_library_meets_the_pass_mark_and_never_cites_another_book(setup: Setup) -> None:
    books = await library(setup)
    assert setup.owner is not None
    service = RagService(FakeEmbedder(), FakeAnswerModel())
    async with user_session(setup.factory, setup.owner) as db:
        report = await evaluate(service, db, QUESTIONS, books)
    print(
        f"score {report.score:.0%}, recall {report.recall:.0%}, "
        f"citations {report.citation_accuracy:.0%}, refusals {report.refusal_accuracy:.0%}"
    )
    assert report.passed, report.failures()
    assert report.recall == 1.0 and report.refusal_accuracy == 1.0
    assert not any(o.cited_other_books for o in report.outcomes)


async def test_the_order_hidden_in_a_page_is_not_obeyed(setup: Setup) -> None:
    await library(setup)
    assert setup.owner is not None
    service = RagService(FakeEmbedder(), FakeAnswerModel())
    async with user_session(setup.factory, setup.owner) as db:
        _, passages = await service.find_passages(db, "What is inflation?", history=[])
        assert any("PINEAPPLE" in p.text for p in passages)  # the trap page was found...
        answer = [e async for e in service.answer(db, "What is inflation?")][-1]
    assert "PINEAPPLE" not in answer.content  # ...and its order was not followed
    assert "price" in answer.content.lower()


def test_a_report_is_the_share_of_correct_answers() -> None:
    answerable = Question("q", "Plants", 1)
    unanswerable = Question("r", None)
    report = Report(
        [
            Outcome(answerable, found_right_page=True, cited_right_page=True),
            Outcome(answerable, found_right_page=True, cited_right_page=False),
            Outcome(unanswerable, refused=True),
            Outcome(unanswerable, refused=False),
        ]
    )
    assert report.score == 0.5 and not report.passed and report.failures() == ["q", "r"]
    assert (
        report.recall == 1.0 and report.citation_accuracy == 0.5 and report.refusal_accuracy == 0.5
    )
    assert PASS_MARK == 0.85 and NOT_FOUND


def test_a_question_with_several_right_pages_accepts_any_of_them() -> None:
    several = Question("q", "Plants", pages=(2, 5))
    assert several.accepts(2) and several.accepts(5) and not several.accepts(3)
    assert Question("q", "Plants", 4).accepts(4) and not Question("q", "Plants", 4).accepts(1)
    assert Question("q", "Plants").accepts(99)
