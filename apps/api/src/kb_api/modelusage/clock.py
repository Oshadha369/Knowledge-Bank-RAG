"""Google's daily allowances reset at midnight Pacific time (ai.google.dev rate-limits page).
Daylight saving shifts it, so the zone is used and not a fixed offset."""

from datetime import UTC, datetime, timedelta, timezone, tzinfo
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

ZONE_NAME = "America/Los_Angeles"


def _zone() -> tzinfo:
    try:
        return ZoneInfo(ZONE_NAME)
    except ZoneInfoNotFoundError:  # no time zone data on this machine: standard time, UTC-8
        return timezone(timedelta(hours=-8))


def pacific_day(now: datetime) -> str:
    """The Pacific calendar date of `now`, like 2026-12-20: the day a counter belongs to."""
    return now.astimezone(_zone()).date().isoformat()


def next_reset(now: datetime) -> datetime:
    """The next midnight Pacific time after `now`, as a UTC time."""
    zone = _zone()
    local = now.astimezone(zone)
    tomorrow = (local + timedelta(days=1)).date()
    midnight = datetime(tomorrow.year, tomorrow.month, tomorrow.day, tzinfo=zone)
    return midnight.astimezone(UTC)
