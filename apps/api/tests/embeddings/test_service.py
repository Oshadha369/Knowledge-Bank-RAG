import pytest

from kb_api.embeddings import DIMENSIONS, ProviderBusy, ProviderRejected, embed_texts

pytestmark = pytest.mark.anyio

GOOD = [0.5] * DIMENSIONS


class Script:
    """A provider that does what a list says, one call at a time."""

    model = "script"

    def __init__(self, *steps: object) -> None:
        self.steps = list(steps)
        self.calls = 0

    async def embed(self, texts: list[str]) -> list[list[float]]:
        self.calls += 1
        step = self.steps.pop(0)
        if isinstance(step, Exception):
            raise step
        return step  # type: ignore[return-value]


class Clock:
    def __init__(self) -> None:
        self.waits: list[float] = []

    async def sleep(self, seconds: float) -> None:
        self.waits.append(seconds)


async def test_a_good_answer_is_returned_without_waiting() -> None:
    clock = Clock()
    provider = Script([GOOD, GOOD])
    assert await embed_texts(provider, ["a", "b"], retries=3, sleep=clock.sleep) == [GOOD, GOOD]
    assert provider.calls == 1 and clock.waits == []


async def test_a_busy_model_is_waited_for_with_growing_pauses() -> None:
    clock = Clock()
    provider = Script(ProviderBusy("x"), ProviderBusy("x"), [GOOD])
    assert await embed_texts(provider, ["a"], retries=3, sleep=clock.sleep) == [GOOD]
    assert provider.calls == 3
    assert 2 <= clock.waits[0] <= 2.5 and 4 <= clock.waits[1] <= 5  # doubles, a little jitter


async def test_the_models_own_wait_is_respected_when_it_is_longer() -> None:
    clock = Clock()
    provider = Script(ProviderBusy("x", retry_after=20), [GOOD])
    await embed_texts(provider, ["a"], retries=2, sleep=clock.sleep)
    assert clock.waits[0] >= 20


async def test_when_the_tries_are_used_up_the_busy_error_is_raised() -> None:
    clock = Clock()
    provider = Script(*[ProviderBusy("x")] * 3)
    with pytest.raises(ProviderBusy):
        await embed_texts(provider, ["a"], retries=2, sleep=clock.sleep)
    assert provider.calls == 3 and len(clock.waits) == 2


async def test_a_refusal_is_not_tried_again() -> None:
    clock = Clock()
    provider = Script(ProviderRejected("no"), [GOOD])
    with pytest.raises(ProviderRejected):
        await embed_texts(provider, ["a"], retries=3, sleep=clock.sleep)
    assert provider.calls == 1 and clock.waits == []


@pytest.mark.parametrize(
    "answer",
    [[GOOD], [GOOD, GOOD, GOOD], [GOOD, [0.5] * 10], [GOOD, [float("nan")] * DIMENSIONS]],
    ids=["too few", "too many", "wrong size", "not a number"],
)
async def test_an_answer_that_does_not_fit_is_refused_before_anything_is_saved(
    answer: list[list[float]],
) -> None:
    with pytest.raises(ProviderRejected):
        await embed_texts(Script(answer), ["a", "b"], retries=0)


class Slow:
    model = "slow"

    async def embed(self, texts: list[str]) -> list[list[float]]:
        import asyncio

        await asyncio.sleep(5)
        return [GOOD for _ in texts]


async def test_no_call_is_made_when_the_time_is_already_up() -> None:
    provider = Script([GOOD])
    with pytest.raises(ProviderBusy, match="out of time"):
        await embed_texts(provider, ["a"], retries=3, deadline=10.0, clock=lambda: 10.0)
    assert provider.calls == 0


async def test_a_wait_that_would_pass_the_deadline_is_not_started() -> None:
    clock, now = Clock(), [0.0]
    provider = Script(ProviderBusy("x"), [GOOD])
    with pytest.raises(ProviderBusy, match="out of time"):
        await embed_texts(
            provider, ["a"], retries=3, deadline=1.0, sleep=clock.sleep, clock=lambda: now[0]
        )
    assert clock.waits == [] and provider.calls == 1  # the 2 s pause would end after the deadline


async def test_a_call_that_runs_past_the_deadline_is_cut_off() -> None:
    import time

    with pytest.raises(ProviderBusy, match="out of time"):
        await embed_texts(Slow(), ["a"], retries=3, deadline=time.monotonic() + 0.2)


async def test_a_used_up_day_is_not_waited_out_or_tried_again() -> None:
    from kb_api.embeddings.errors import LimitInfo

    clock = Clock()
    done = ProviderBusy("x", 120, LimitInfo("day", 1000, 19096.0))
    provider = Script(done, [GOOD])
    with pytest.raises(ProviderBusy):
        await embed_texts(provider, ["a"], retries=4, sleep=clock.sleep)
    assert provider.calls == 1 and clock.waits == []
