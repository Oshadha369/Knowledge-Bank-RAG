"""The stream itself, without HTTP: a person who leaves, a stop in the middle, and the rule that
no database transaction stays open while the model writes."""

import asyncio
import time
from collections.abc import AsyncIterator
from typing import Any
from uuid import UUID

import asyncpg
import pytest
from sqlalchemy import text

from kb_api.auth.tokens import Principal
from kb_api.chat import asking
from kb_api.chat.asking import Question
from kb_api.chat.generation import Generations, stream_answer
from kb_api.chat.schemas import MessageCreate
from kb_api.embeddings.fake import FakeEmbedder
from kb_api.rag.fake_model import FakeAnswerModel
from kb_api.rag.service import RagLimits, RagService
from tests.ingestion.support import Setup
from tests.pdfs import make_pdf

pytestmark = pytest.mark.anyio

PLANTS = make_pdf(["Roots take water from the soil. Roots also hold the plant in place."])
ROOTS = "Where do roots take water from?"


class Slow(FakeAnswerModel):
    """Writes one word, then waits until told to go on (or forever)."""

    def __init__(self, *, busy_connections: Any = None) -> None:
        self.go = asyncio.Event()
        self.first = asyncio.Event()
        self.during: list[Any] = []
        self.probe = busy_connections

    async def stream(self, system: str, prompt: str) -> AsyncIterator[str]:
        if self.probe is not None:
            self.during.append(await self.probe())
        yield "Roots "
        self.first.set()
        await self.go.wait()
        yield "take water. [1]"


async def start(setup: Setup, model: FakeAnswerModel) -> tuple[Question, RagService, Principal]:
    owner = await setup.person()
    document = await setup.book(PLANTS, name="Plants", owner=owner)
    await setup.run(document)
    who = Principal(user_id=owner, email="a@example.test", display_name=None)
    async with setup.factory() as session, session.begin():
        await session.execute(text("select set_config('app.user_id', :u, true)"), {"u": str(owner)})
        await session.execute(
            text("INSERT INTO chats (id, user_id, title) VALUES (:c, :u, 'New chat')"),
            {"c": CHAT, "u": owner},
        )
    question = await asking.begin_question(
        setup.factory, who, CHAT, MessageCreate(content=ROOTS), daily_limit=100
    )
    return question, RagService(FakeEmbedder(), model, RagLimits()), who


CHAT = UUID("00000000-0000-4000-8000-000000000001")


async def saved(setup: Setup, question: Question) -> asyncpg.Record | None:
    return await setup.seed.db.fetchrow(
        "SELECT content, incomplete, citations FROM messages WHERE id = $1", question.assistant_id
    )


def event_names(chunks: list[bytes]) -> list[str]:
    return [c.decode().split("\n")[0].removeprefix("event: ") for c in chunks]


async def test_a_person_who_leaves_still_gets_what_was_written_saved(setup: Setup) -> None:
    model = Slow()
    question, rag, _ = await start(setup, model)
    generations = Generations()
    stream = stream_answer(
        question=question, factory=setup.factory, rag=rag, generations=generations
    )
    seen = [await anext(stream), await anext(stream)]  # start, then the first word
    assert event_names(seen) == ["start", "token"]
    await stream.aclose()  # what the server does when the connection closes
    row = await saved(setup, question)
    assert row is not None and row["incomplete"] is True and row["content"] == "Roots"
    assert len(generations) == 0  # nothing is left running


async def test_a_cancelled_stream_still_saves_what_was_written(setup: Setup) -> None:
    """The server cancels the task, not only closes the generator, when the client is gone."""
    model = Slow()
    question, rag, _ = await start(setup, model)
    generations = Generations()
    chunks: list[bytes] = []

    async def run() -> None:
        async for chunk in stream_answer(
            question=question, factory=setup.factory, rag=rag, generations=generations
        ):
            chunks.append(chunk)

    task = asyncio.ensure_future(run())
    await asyncio.wait_for(model.first.wait(), 10)
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    row = await saved(setup, question)
    assert row is not None and row["incomplete"] is True and row["content"].startswith("Roots")
    assert len(generations) == 0


async def test_stop_ends_the_answer_early_with_done_and_incomplete(setup: Setup) -> None:
    model = Slow()
    question, rag, who = await start(setup, model)
    generations = Generations()
    chunks: list[bytes] = []

    async def run() -> None:
        async for chunk in stream_answer(
            question=question, factory=setup.factory, rag=rag, generations=generations
        ):
            chunks.append(chunk)

    task = asyncio.ensure_future(run())
    await asyncio.wait_for(model.first.wait(), 10)
    # Someone else cannot stop it; its owner, in its own chat, can.
    assert not generations.stop(question.assistant_id, UUID(int=1), CHAT)
    assert not generations.stop(question.assistant_id, who.user_id, UUID(int=2))
    assert generations.stop(question.assistant_id, who.user_id, CHAT)
    await asyncio.wait_for(task, 10)
    assert event_names(chunks)[0] == "start" and event_names(chunks)[-1] == "done"
    assert b'"incomplete":true' in chunks[-1]
    row = await saved(setup, question)
    assert row is not None and row["incomplete"] is True and row["content"] == "Roots"


async def test_stop_works_before_the_model_has_written_anything(setup: Setup) -> None:
    class Silent(FakeAnswerModel):
        async def stream(self, system: str, prompt: str) -> AsyncIterator[str]:
            await asyncio.sleep(60)
            yield "never"

    question, rag, who = await start(setup, Silent())
    generations = Generations()
    chunks: list[bytes] = []

    async def run() -> None:
        async for chunk in stream_answer(
            question=question, factory=setup.factory, rag=rag, generations=generations
        ):
            chunks.append(chunk)

    task = asyncio.ensure_future(run())
    while not chunks:
        await asyncio.sleep(0.01)
    await asyncio.sleep(0.2)  # now it waits for the model
    generations.stop(question.assistant_id, who.user_id, CHAT)
    await asyncio.wait_for(task, 10)
    assert event_names(chunks)[-1] == "done" and b'"incomplete":true' in chunks[-1]


async def test_no_transaction_is_open_while_the_model_writes(setup: Setup) -> None:
    async def open_transactions() -> int:
        return int(
            await setup.seed.db.fetchval(
                "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                "AND state LIKE 'idle in transaction%' AND pid <> pg_backend_pid()"
            )
        )

    model = Slow(busy_connections=open_transactions)
    question, rag, _ = await start(setup, model)
    model.go.set()
    chunks = [
        c
        async for c in stream_answer(
            question=question, factory=setup.factory, rag=rag, generations=Generations()
        )
    ]
    assert event_names(chunks)[-1] == "done"
    assert model.during == [0]


async def test_the_first_word_comes_well_inside_three_seconds(setup: Setup) -> None:
    """NFR-001 with the stand-in model: it measures this code (database, search, events), not
    Google's model, whose speed is not tested here."""
    question, rag, _ = await start(setup, FakeAnswerModel())
    began = time.monotonic()
    stream = stream_answer(
        question=question, factory=setup.factory, rag=rag, generations=Generations()
    )
    names: list[str] = []
    async for chunk in stream:
        names.append(event_names([chunk])[0])
        if names[-1] == "token":
            break
    elapsed = time.monotonic() - began
    await stream.aclose()
    assert elapsed < 3, elapsed


async def test_no_transaction_is_open_while_a_follow_up_is_rewritten(setup: Setup) -> None:
    """The rewrite calls the model too, before the books are read."""
    seen: list[int] = []

    async def open_transactions() -> int:
        return int(
            await setup.seed.db.fetchval(
                "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                "AND state LIKE 'idle in transaction%' AND pid <> pg_backend_pid()"
            )
        )

    class Probing(Slow):
        async def complete(self, system: str, prompt: str) -> str:
            seen.append(await open_transactions())
            return await super().complete(system, prompt)

    model = Probing()
    model.go.set()
    first, rag, who = await start(setup, model)
    second = await asking.begin_question(
        setup.factory, who, CHAT, MessageCreate(content="And the soil?"), daily_limit=100
    )
    assert second.history == [ROOTS]
    chunks = [
        c
        async for c in stream_answer(
            question=second, factory=setup.factory, rag=rag, generations=Generations()
        )
    ]
    assert event_names(chunks)[0] == "start" and seen == [0]
    del first
