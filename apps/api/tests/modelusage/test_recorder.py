"""The recorder against the real Valkey of the test stack (docker compose up -d cache)."""

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta

import pytest
from valkey import Valkey

from kb_api.embeddings.errors import LimitInfo
from kb_api.modelusage.recorder import UsageRecorder
from tests.conftest import VALKEY_URL

MODEL = "test-model"
T0 = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)


class Clock:
    def __init__(self) -> None:
        self.now = T0

    def __call__(self) -> datetime:
        return self.now


@pytest.fixture
def client() -> Iterator[Valkey]:
    connection = Valkey.from_url(VALKEY_URL, socket_connect_timeout=1, socket_timeout=1)
    for key in connection.scan_iter(f"kb:usage:{MODEL}:*"):
        connection.delete(key)
    yield connection
    for key in connection.scan_iter(f"kb:usage:{MODEL}:*"):
        connection.delete(key)
    connection.close()


def test_each_accepted_request_is_counted_for_its_pacific_day(client: Valkey) -> None:
    clock = Clock()
    recorder = UsageRecorder(client, clock=clock)
    for _ in range(3):
        recorder.succeeded(MODEL)
    seen = recorder.read(MODEL)
    assert seen.readable and seen.requests_today == 3 and seen.last_success_at == T0
    clock.now = T0 + timedelta(days=1)  # a new Pacific day starts from zero
    assert recorder.read(MODEL).requests_today == 0


def test_a_reported_limit_is_remembered_until_its_reset(client: Valkey) -> None:
    clock = Clock()
    recorder = UsageRecorder(client, clock=clock)
    recorder.limited(MODEL, LimitInfo("day", 1000, 3600.0))
    seen = recorder.read(MODEL)
    assert seen.active_limit is not None and seen.active_limit.window == "day"
    assert seen.active_limit.reset_at == T0 + timedelta(hours=1)
    assert seen.daily_limit == 1000
    clock.now = T0 + timedelta(hours=2)  # past the reset: no longer limited, size still known
    after = recorder.read(MODEL)
    assert after.active_limit is None and after.daily_limit == 1000


def test_a_daily_limit_without_a_wait_resets_at_midnight_pacific(client: Valkey) -> None:
    recorder = UsageRecorder(client, clock=Clock())
    recorder.limited(MODEL, LimitInfo("day", None, None))
    limit = recorder.read(MODEL).active_limit
    assert limit is not None and limit.reset_at == datetime(2026, 12, 21, 8, 0, tzinfo=UTC)


def test_a_short_limit_does_not_set_the_daily_size(client: Valkey) -> None:
    recorder = UsageRecorder(client, clock=Clock())
    recorder.limited(MODEL, LimitInfo("minute", 100, 30.0))
    assert recorder.read(MODEL).daily_limit is None


def test_recording_and_reading_never_raise_when_valkey_is_gone() -> None:
    dead = Valkey.from_url("valkey://127.0.0.1:1/0", socket_connect_timeout=0.2, socket_timeout=0.2)
    recorder = UsageRecorder(dead)
    recorder.succeeded(MODEL)
    recorder.limited(MODEL, LimitInfo("day", 1, 1.0))
    assert recorder.read(MODEL).readable is False
    recorder.close()
