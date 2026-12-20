"""Reading Google's 429 answer. The first body is the real shape (an answer received on
20 December 2026, with the quota names kept and nothing else)."""

import json

import pytest

from kb_api.embeddings.errors import LimitInfo
from kb_api.embeddings.quota import parse_limit

REAL_DAILY = json.dumps(
    {
        "error": {
            "code": 429,
            "message": "You exceeded your current quota.",
            "status": "RESOURCE_EXHAUSTED",
            "details": [
                {"@type": "type.googleapis.com/google.rpc.Help", "links": []},
                {
                    "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                    "violations": [
                        {
                            "quotaMetric": "generativelanguage.googleapis.com/embed_content_free_tier_requests",
                            "quotaId": "EmbedContentRequestsPerDayPerProjectPerModel-FreeTier",
                            "quotaDimensions": {"model": "gemini-embedding-2"},
                            "quotaValue": "1000",
                        }
                    ],
                },
                {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "19096s"},
            ],
        }
    }
).encode()


def test_the_real_daily_answer_gives_the_window_the_size_and_the_wait() -> None:
    assert parse_limit(REAL_DAILY) == LimitInfo("day", 1000, 19096.0)


def test_a_per_minute_limit_is_not_a_daily_one() -> None:
    body = REAL_DAILY.replace(b"PerDay", b"PerMinute").replace(b"19096s", b"34s")
    info = parse_limit(body)
    assert (info.window, info.retry_after) == ("minute", 34.0)


def test_a_daily_token_limit_counts_as_daily() -> None:
    body = REAL_DAILY.replace(b"EmbedContentRequestsPerDay", b"GenerateContentInputTokensPerDay")
    assert parse_limit(body).window == "day"


@pytest.mark.parametrize("body", [b"", b"not json", b"[]", b'{"error": 5}', b'{"error": {}}'])
def test_an_answer_without_details_says_nothing_so_nothing_is_assumed(body: bytes) -> None:
    assert parse_limit(body) == LimitInfo("other", None, None)


def test_the_retry_after_header_is_used_when_the_body_has_no_delay() -> None:
    assert parse_limit(b"{}", 7.0) == LimitInfo("other", None, 7.0)


@pytest.mark.parametrize("delay", ["soon", "-3s", "nans", "5m", 5])
def test_an_odd_delay_is_ignored(delay: object) -> None:
    body = json.dumps(
        {"error": {"details": [{"@type": "x.RetryInfo", "retryDelay": delay}]}}
    ).encode()
    assert parse_limit(body).retry_after is None


def test_a_limit_size_that_is_not_a_number_is_ignored() -> None:
    body = REAL_DAILY.replace(b'"1000"', b'"lots"')
    assert parse_limit(body).limit is None
