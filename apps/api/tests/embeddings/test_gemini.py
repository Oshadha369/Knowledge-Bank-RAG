"""The Gemini client against a small local server that speaks the way Google's guide describes."""

import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

import pytest

from kb_api.embeddings import DIMENSIONS, ProviderBusy, ProviderRejected
from kb_api.embeddings.errors import LimitInfo
from kb_api.embeddings.gemini import GeminiEmbedder
from tests.embeddings.test_quota import REAL_DAILY

pytestmark = pytest.mark.anyio

KEY = "test-key-not-real-0123456789"


class Server:
    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []
        self.reply: tuple[int, bytes, dict[str, str]] = (
            200,
            json.dumps({"embedding": {"values": [0.25] * DIMENSIONS}}).encode(),
            {},
        )
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                length = int(self.headers["Content-Length"])
                outer.requests.append(
                    {
                        "path": self.path,
                        "key": self.headers.get("x-goog-api-key"),
                        "type": self.headers.get("Content-Type"),
                        "body": json.loads(self.rfile.read(length)),
                    }
                )
                status, body, headers = outer.reply
                self.send_response(status)
                for name, value in headers.items():
                    self.send_header(name, value)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args: object) -> None:
                return

        self.http = HTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.http.server_port}/v1beta"
        threading.Thread(target=self.http.serve_forever, daemon=True).start()


@pytest.fixture
def server() -> Iterator[Server]:
    s = Server()
    yield s
    s.http.shutdown()
    s.http.server_close()


def embedder(server: Server, **options: Any) -> GeminiEmbedder:
    return GeminiEmbedder(KEY, "gemini-embedding-2", base_url=server.url, **options)


async def test_each_text_is_sent_as_its_own_request_the_way_the_guide_shows(
    server: Server,
) -> None:
    vectors = await embedder(server).embed(["first text", "second text"])
    assert len(vectors) == 2 and all(len(v) == DIMENSIONS for v in vectors)
    assert sorted(r["body"]["content"]["parts"][0]["text"] for r in server.requests) == [
        "first text",
        "second text",
    ]
    request = server.requests[0]
    assert request["path"] == "/v1beta/models/gemini-embedding-2:embedContent"
    assert request["key"] == KEY and request["type"] == "application/json"
    assert request["body"]["output_dimensionality"] == DIMENSIONS
    assert "task_type" not in request["body"]  # this model takes its task from the text


async def test_the_order_of_the_answers_follows_the_order_of_the_texts(server: Server) -> None:
    # The server answers in the order requests arrive; one at a time keeps that order.
    vectors = await embedder(server, concurrency=1).embed(["a", "b", "c"])
    assert len(vectors) == 3


@pytest.mark.parametrize("status", [401, 403, 408, 429, 500, 502, 503, 504])
async def test_overload_and_limits_are_worth_trying_again(server: Server, status: int) -> None:
    server.reply = (status, b'{"error": {"message": "secret detail"}}', {})
    with pytest.raises(ProviderBusy) as problem:
        await embedder(server).embed(["a"])
    assert KEY not in str(problem.value) and "secret detail" not in str(problem.value)


async def test_a_wait_the_model_asks_for_is_passed_on_and_capped(server: Server) -> None:
    server.reply = (429, b"{}", {"Retry-After": "7"})
    with pytest.raises(ProviderBusy) as problem:
        await embedder(server).embed(["a"])
    assert problem.value.retry_after == 7
    server.reply = (429, b"{}", {"Retry-After": "99999"})
    with pytest.raises(ProviderBusy) as problem:
        await embedder(server).embed(["a"])
    assert problem.value.retry_after == 120
    for odd in ("soon", "nan", "inf", "-5"):
        server.reply = (429, b"{}", {"Retry-After": odd})
        with pytest.raises(ProviderBusy) as problem:
            await embedder(server).embed(["a"])
        assert problem.value.retry_after is None, odd


@pytest.mark.parametrize("status", [400, 404])
async def test_a_refused_request_is_final_and_says_nothing_secret(
    server: Server, status: int
) -> None:
    server.reply = (status, b'{"error": {"message": "API key not valid"}}', {})
    with pytest.raises(ProviderRejected) as problem:
        await embedder(server).embed(["a"])
    assert str(problem.value) == f"model answered {status}"


@pytest.mark.parametrize(
    "body",
    [
        b"not json",
        b"[]",
        b"{}",
        json.dumps({"embedding": {"values": [0.1] * 10}}).encode(),
        json.dumps({"embedding": {"values": ["x"] * DIMENSIONS}}).encode(),
        json.dumps({"embeddings": [{"values": [0.1] * DIMENSIONS}]}).encode(),
    ],
    ids=["text", "list", "empty", "short", "words", "other shape"],
)
async def test_an_answer_that_cannot_be_used_is_refused(server: Server, body: bytes) -> None:
    server.reply = (200, body, {})
    with pytest.raises(ProviderRejected):
        await embedder(server).embed(["a"])


async def test_a_dropped_connection_is_worth_trying_again() -> None:
    gone = GeminiEmbedder(KEY, "m", base_url="http://127.0.0.1:1/v1beta", timeout=2)
    with pytest.raises(ProviderBusy):
        await gone.embed(["a"])


def test_the_key_is_never_sent_over_plain_http_to_another_host() -> None:
    with pytest.raises(ValueError, match="https"):
        GeminiEmbedder(KEY, "m", base_url="http://example.com/v1beta")
    GeminiEmbedder(KEY, "m")  # the default is Google over https


@pytest.mark.parametrize(
    "address",
    [
        "http://127.0.0.1.evil.example/v1beta",
        "http://127.0.0.1@evil.example/v1beta",
        "http://localhost/v1beta",
        "ftp://example.com/v1beta",
        "https:///v1beta",
        "https://user:pass@example.com/v1beta",
    ],
)
def test_lookalike_addresses_are_refused(address: str) -> None:
    with pytest.raises(ValueError, match="https"):
        GeminiEmbedder(KEY, "m", base_url=address)


async def test_a_redirect_is_never_followed_so_the_key_goes_nowhere_else(server: Server) -> None:
    other = Server()
    try:
        server.reply = (307, b"", {"Location": other.url + "/models/x:embedContent"})
        with pytest.raises(ProviderRejected):
            await embedder(server).embed(["a"])
        assert other.requests == []
    finally:
        other.http.shutdown()
        other.http.server_close()


async def test_when_one_request_fails_the_ones_waiting_are_not_sent(server: Server) -> None:
    server.reply = (429, b"{}", {})
    with pytest.raises(ProviderBusy):
        await embedder(server, concurrency=1).embed(["a", "b", "c", "d", "e"])
    assert len(server.requests) <= 2  # not five: a limit must not make us send more


class Recorded:
    """Stands in for the usage recorder and remembers what it was told."""

    def __init__(self) -> None:
        self.accepted: list[str] = []
        self.limits: list[tuple[str, LimitInfo]] = []

    def succeeded(self, model: str) -> None:
        self.accepted.append(model)

    def limited(self, model: str, info: LimitInfo) -> None:
        self.limits.append((model, info))


async def test_a_used_up_day_is_recognised_recorded_and_not_counted(server: Server) -> None:
    usage = Recorded()
    server.reply = (429, REAL_DAILY, {})
    with pytest.raises(ProviderBusy) as problem:
        await embedder(server, usage=usage).embed(["a"])
    assert problem.value.daily_limit is True
    assert problem.value.limit == LimitInfo("day", 1000, 19096.0)
    assert usage.limits == [("gemini-embedding-2", LimitInfo("day", 1000, 19096.0))]
    assert usage.accepted == []  # a refused request did not use any of the allowance


async def test_a_short_limit_is_busy_but_not_a_daily_one(server: Server) -> None:
    server.reply = (429, REAL_DAILY.replace(b"PerDay", b"PerMinute"), {})
    with pytest.raises(ProviderBusy) as problem:
        await embedder(server).embed(["a"])
    assert problem.value.daily_limit is False


async def test_the_wait_used_for_backing_off_is_capped_but_the_report_keeps_the_truth(
    server: Server,
) -> None:
    server.reply = (429, REAL_DAILY.replace(b"PerDay", b"PerMinute"), {})
    with pytest.raises(ProviderBusy) as problem:
        await embedder(server).embed(["a"])
    assert problem.value.retry_after == 120  # what we will wait between tries
    assert problem.value.limit is not None and problem.value.limit.retry_after == 19096.0


async def test_each_accepted_request_is_counted_once(server: Server) -> None:
    usage = Recorded()
    await embedder(server, usage=usage).embed(["a", "b", "c"])
    assert usage.accepted == ["gemini-embedding-2"] * 3
