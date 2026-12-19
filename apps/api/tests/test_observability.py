"""Error tracking (BE-10): off by default, and when on it sends no personal data."""

import json
from collections.abc import Iterator
from typing import Any, ClassVar

import pytest
import sentry_sdk
from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from sentry_sdk.transport import Transport

from kb_api.main import create_app
from kb_api.observability import clean_text, configure_error_tracking, scrub_event
from tests.conftest import make_settings

DSN = "https://publickey@o0.ingest.example.test/1"


class Capture(Transport):
    """Keeps what would have been sent, so a test can read it."""

    sent: ClassVar[list[bytes]] = []

    def __init__(self, options: dict[str, Any] | None = None) -> None:
        super().__init__(options)
        Capture.sent = []

    def capture_envelope(self, envelope: Any) -> None:
        for item in envelope.items:
            Capture.sent.append(json.dumps(item.payload.json, default=str).encode())


@pytest.fixture(autouse=True)
def sentry_off_afterwards() -> Iterator[None]:
    yield
    sentry_sdk.get_client().close()
    sentry_sdk.init()  # no address: the disabled client


def test_nothing_is_sent_without_an_address() -> None:
    assert configure_error_tracking(make_settings()) is False
    assert not sentry_sdk.get_client().is_active()


def test_an_address_switches_it_on() -> None:
    assert configure_error_tracking(make_settings(sentry_dsn=DSN), transport=Capture()) is True
    assert sentry_sdk.get_client().is_active()


def test_the_address_is_not_printed_with_the_settings() -> None:
    assert "publickey" not in repr(make_settings(sentry_dsn=DSN))


def test_emails_tokens_and_keys_in_a_message_are_replaced() -> None:
    text = "ann@example.com sent eyJhbGciOi.eyJzdWIiOi.c2ln with AIzaSyA1234567890abcdef"
    cleaned = clean_text(text)
    assert "ann@example.com" not in cleaned
    assert "eyJhbGciOi" not in cleaned and "AIza" not in cleaned
    assert "[email]" in cleaned and "[token]" in cleaned and "[key]" in cleaned


def test_an_event_keeps_where_it_happened_and_drops_who_and_what() -> None:
    event: Any = {
        "user": {"id": "u1", "email": "ann@example.com"},
        "server_name": "my-laptop",
        "request": {
            "method": "POST",
            "url": "https://api.example.test/api/v1/chats?q=my+secret+question",
            "headers": {"Authorization": "Bearer abc"},
            "cookies": {"s": "1"},
            "data": {"question": "my secret question"},
            "query_string": "q=my+secret+question",
        },
        "exception": {
            "values": [
                {
                    "type": "ValueError",
                    "value": "bad ann@example.com",
                    "stacktrace": {"frames": [{"function": "f", "vars": {"text": "private"}}]},
                }
            ]
        },
    }
    out = scrub_event(event)
    flat = json.dumps(out)
    for private in ("ann@example.com", "my secret question", "Bearer", "my-laptop", "private"):
        assert private not in flat
    assert out["request"] == {
        "method": "POST",
        "url": "https://api.example.test/api/v1/chats",
    }
    assert out["exception"]["values"][0]["type"] == "ValueError"


def test_a_crash_while_answering_is_reported_without_what_the_person_sent() -> None:
    configure_error_tracking(make_settings(sentry_dsn=DSN), transport=Capture())
    app = FastAPI()

    @app.post("/boom")
    async def boom(request: Request) -> None:
        body = await request.json()
        raise RuntimeError(f"failed for {body['who']}")

    # Built from pieces: Sentry also sends a few lines of our own source code, and the finished
    # words must not appear in this file.
    private_question = "what-is-" + "my-private-" + "diagnosis"
    private_email = "ann" + "@example.com"
    with TestClient(app, raise_server_exceptions=False) as client:
        answer = client.post(
            "/boom?q=" + private_question,
            json={"who": private_email, "question": private_question},
            headers={
                "Authorization": "Bearer eyJabcdefgh.eyJabcdefgh.sigsigsig",
                "Cookie": "session=cookie-value-123",
            },
        )
    assert answer.status_code == 500
    sentry_sdk.flush()
    reported = b" ".join(Capture.sent).decode()
    assert "RuntimeError" in reported  # it was reported
    for private in (
        private_email,
        private_question,
        "eyJabcdefgh",
        "cookie-value-123",
        "testclient",  # the client address
    ):
        assert private not in reported, private


def test_the_app_starts_error_tracking_from_its_settings() -> None:
    settings = make_settings(sentry_dsn=DSN)
    create_app(settings)
    assert sentry_sdk.get_client().is_active()
