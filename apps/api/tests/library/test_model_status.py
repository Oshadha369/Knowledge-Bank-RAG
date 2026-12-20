"""GET /model-status over real HTTP: who may ask, and what it says for each case."""

from collections.abc import Iterator
from typing import Any

import pytest
from valkey import Valkey

from kb_api.embeddings.errors import LimitInfo
from tests.conftest import VALKEY_URL

from .conftest import Person

EMBED = "gemini-embedding-2"


@pytest.fixture
def limits() -> dict[str, Any]:
    return {
        "embedding_provider": "gemini",
        "answer_provider": "gemini",
        "gemini_api_key": "test-key-not-real",
    }


@pytest.fixture(autouse=True)
def clean() -> Iterator[None]:
    connection = Valkey.from_url(VALKEY_URL, socket_connect_timeout=1, socket_timeout=1)

    def wipe() -> None:
        for key in connection.scan_iter("kb:usage:*"):
            connection.delete(key)

    wipe()
    yield
    wipe()
    connection.close()


def models(person: Person) -> dict[str, Any]:
    response = person.get("/model-status")
    assert response.status_code == 200
    return {item["purpose"]: item for item in response.json()["models"]}


def test_only_a_signed_in_person_may_ask(ann: Person) -> None:
    assert ann.http.get("/api/v1/model-status").status_code == 401


def test_both_models_are_listed_by_name_and_purpose(ann: Person) -> None:
    seen = models(ann)
    assert seen["embeddings"]["model"] == EMBED and seen["answers"]["provider"] == "gemini"
    assert seen["embeddings"]["status"] == "unknown"  # nothing recorded yet: not "healthy"
    assert seen["embeddings"]["remaining_percent"] is None


def test_accepted_requests_are_counted_and_a_reported_limit_makes_the_percentage(
    ann: Person,
) -> None:
    usage = ann.http.app.state.model_usage  # type: ignore[attr-defined]
    for _ in range(250):
        usage.succeeded(EMBED)
    seen = models(ann)["embeddings"]
    assert seen["status"] == "available" and seen["requests_today"] == 250
    assert seen["daily_limit"] is None and seen["remaining_percent"] is None
    usage.limited(EMBED, LimitInfo("day", 1000, 1.0))  # Google reports the size
    # ... which has already passed by the time we look, so the size stays and the limit is gone
    import time

    time.sleep(1.2)
    seen = models(ann)["embeddings"]
    assert seen["daily_limit"] == 1000 and seen["remaining"] == 750
    assert seen["remaining_percent"] == 75.0 and seen["percent_basis"] == "counted_by_app"


def test_a_used_up_day_is_reported_with_the_reset_google_gave(ann: Person) -> None:
    ann.http.app.state.model_usage.limited(EMBED, LimitInfo("day", 1000, 19096.0))  # type: ignore[attr-defined]
    seen = models(ann)["embeddings"]
    assert seen["status"] == "daily_limit_reached" and seen["remaining_percent"] == 0.0
    assert seen["reset_source"] == "reported_by_provider" and seen["resets_at"]


def test_the_answer_says_nothing_about_keys_or_people(ann: Person) -> None:
    text = ann.get("/model-status").text
    assert "test-key-not-real" not in text and str(ann.id) not in text
