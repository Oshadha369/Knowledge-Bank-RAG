"""What the usage page says, for each thing that can be known (nothing here is estimated)."""

from datetime import UTC, datetime, timedelta

from kb_api.modelusage.clock import next_reset, pacific_day
from kb_api.modelusage.recorder import UNREADABLE, ActiveLimit, RawUsage
from kb_api.modelusage.status import build_status

NOW = datetime(2026, 12, 20, 12, 0, tzinfo=UTC)


def status(raw: RawUsage, provider: str = "gemini"):  # type: ignore[no-untyped-def]
    return build_status(
        model="gemini-embedding-2",
        purpose="embeddings",
        provider=provider,  # type: ignore[arg-type]
        raw=raw,
        now=NOW,
    )


def raw(
    count: int = 0, *, ok: bool = True, limit: ActiveLimit | None = None, daily: int | None = None
) -> RawUsage:
    return RawUsage(True, count, NOW if ok else None, limit, daily)


def test_a_practice_model_has_nothing_to_show() -> None:
    result = status(raw(5), "fake")
    assert result.status == "unknown" and result.remaining_percent is None
    assert "practice model" in result.message


def test_unreadable_records_are_unknown_not_zero() -> None:
    result = status(UNREADABLE)
    assert result.status == "unknown" and result.requests_today is None
    assert result.remaining_percent is None and result.resets_at is None


def test_without_a_reported_limit_there_is_a_count_but_no_percentage() -> None:
    result = status(raw(37))
    assert result.status == "available" and result.requests_today == 37
    assert result.daily_limit is None and result.remaining_percent is None
    assert result.percent_basis is None


def test_the_percentage_is_the_count_against_the_limit_google_reported() -> None:
    result = status(raw(250, daily=1000))
    assert (result.remaining, result.remaining_percent) == (750, 75.0)
    assert result.percent_basis == "counted_by_app"


def test_going_over_the_reported_size_never_shows_a_negative_amount() -> None:
    result = status(raw(1200, daily=1000))
    assert (result.remaining, result.remaining_percent) == (0, 0.0)


def test_a_used_up_day_is_zero_whatever_our_own_count_says() -> None:
    limit = ActiveLimit("day", 1000, NOW + timedelta(hours=5), NOW)
    result = status(raw(120, limit=limit, daily=1000))
    assert result.status == "daily_limit_reached"
    assert (result.remaining, result.remaining_percent) == (0, 0.0)
    assert result.resets_at == NOW + timedelta(hours=5)
    assert result.reset_source == "reported_by_provider" and result.reset_zone is None


def test_a_short_limit_is_busy_and_keeps_the_percentage_from_the_count() -> None:
    limit = ActiveLimit("minute", 100, NOW + timedelta(seconds=30), NOW)
    result = status(raw(500, limit=limit, daily=1000))
    assert result.status == "busy" and result.remaining_percent == 50.0
    assert result.resets_at == NOW + timedelta(seconds=30)


def test_with_no_limit_the_reset_is_the_documented_midnight_pacific() -> None:
    result = status(raw(1))
    assert result.reset_source == "documented_schedule"
    assert result.reset_zone == "America/Los_Angeles"
    assert result.resets_at == datetime(2026, 12, 21, 8, 0, tzinfo=UTC)  # midnight PST = 08:00 UTC


def test_a_model_never_used_is_unknown_not_healthy() -> None:
    result = status(raw(0, ok=False))
    assert result.status == "unknown"


def test_the_pacific_day_follows_daylight_saving() -> None:
    assert pacific_day(datetime(2026, 12, 20, 7, 59, tzinfo=UTC)) == "2026-12-19"
    assert pacific_day(datetime(2026, 12, 20, 8, 0, tzinfo=UTC)) == "2026-12-20"
    summer = datetime(2026, 7, 1, 6, 59, tzinfo=UTC)
    assert pacific_day(summer) == "2026-06-30"  # PDT is UTC-7
    assert next_reset(summer) == datetime(2026, 7, 1, 7, 0, tzinfo=UTC)
