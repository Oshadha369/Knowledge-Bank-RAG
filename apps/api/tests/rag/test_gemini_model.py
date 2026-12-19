"""The Gemini answer client against a local server that streams the way Google's reference says."""

import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

import pytest

from kb_api.embeddings import ProviderBusy, ProviderRejected
from kb_api.rag.gemini_model import MAX_ANSWER_CHARS, GeminiAnswerModel

pytestmark = pytest.mark.anyio

KEY = "test-key-not-real-0123456789"


def chunk(text: str, **extra: Any) -> bytes:
    body = {"candidates": [{"content": {"role": "model", "parts": [{"text": text}]}, **extra}]}
    return b"data: " + json.dumps(body).encode() + b"\r\n\r\n"


class Server:
    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []
        self.status = 200
        self.headers: dict[str, str] = {}
        self.body = chunk("Roots ") + chunk("drink ") + chunk("water [1].", finishReason="STOP")
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                length = int(self.headers["Content-Length"])
                outer.requests.append(
                    {
                        "path": self.path,
                        "key": self.headers.get("x-goog-api-key"),
                        "body": json.loads(self.rfile.read(length)),
                    }
                )
                self.send_response(outer.status)
                self.send_header("Content-Type", "text/event-stream")
                for name, value in outer.headers.items():
                    self.send_header(name, value)
                self.end_headers()
                self.wfile.write(outer.body)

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


def model(server: Server) -> GeminiAnswerModel:
    return GeminiAnswerModel(KEY, "gemini-test", timeout=5, base_url=server.url)


async def test_the_answer_arrives_a_piece_at_a_time_and_the_request_has_the_documented_shape(
    server: Server,
) -> None:
    pieces = [p async for p in model(server).stream("RULES", "PASSAGES and Question: why?")]
    assert pieces == ["Roots ", "drink ", "water [1]."]
    (request,) = server.requests
    assert request["path"] == "/v1beta/models/gemini-test:streamGenerateContent?alt=sse"
    assert (
        request["key"] == KEY and KEY not in request["path"]
    )  # the key is a header, not an address
    body = request["body"]
    assert body["systemInstruction"] == {"parts": [{"text": "RULES"}]}
    assert body["contents"] == [
        {"role": "user", "parts": [{"text": "PASSAGES and Question: why?"}]}
    ]
    assert body["generationConfig"]["maxOutputTokens"] > 0


async def test_complete_joins_the_pieces(server: Server) -> None:
    assert await model(server).complete("s", "p") == "Roots drink water [1]."


@pytest.mark.parametrize("status", [401, 403, 408, 429, 500, 503])
async def test_limits_and_overload_are_worth_trying_again(server: Server, status: int) -> None:
    server.status, server.body = status, b'{"error": {"message": "secret detail"}}'
    with pytest.raises(ProviderBusy) as problem:
        _ = [p async for p in model(server).stream("s", "p")]
    assert KEY not in str(problem.value) and "secret detail" not in str(problem.value)


async def test_a_refused_request_is_final(server: Server) -> None:
    server.status, server.body = 400, b"{}"
    with pytest.raises(ProviderRejected, match="400"):
        _ = [p async for p in model(server).stream("s", "p")]


async def test_a_blocked_prompt_or_answer_is_refused_with_a_neutral_message(
    server: Server,
) -> None:
    server.body = b'data: {"promptFeedback": {"blockReason": "SAFETY"}}\r\n\r\n'
    with pytest.raises(ProviderRejected, match="declined"):
        _ = [p async for p in model(server).stream("s", "p")]
    server.body = chunk("partial", finishReason="SAFETY")
    with pytest.raises(ProviderRejected, match="declined"):
        _ = [p async for p in model(server).stream("s", "p")]


async def test_lines_that_are_not_data_and_empty_chunks_are_ignored(server: Server) -> None:
    server.body = b": keep-alive\r\n\r\ndata: {}\r\n\r\n" + chunk("ok")
    assert [p async for p in model(server).stream("s", "p")] == ["ok"]


async def test_a_chunk_that_is_not_json_is_refused(server: Server) -> None:
    server.body = b"data: not json\r\n\r\n"
    with pytest.raises(ProviderRejected):
        _ = [p async for p in model(server).stream("s", "p")]


async def test_a_runaway_answer_is_cut_off(server: Server) -> None:
    server.body = b"".join(chunk("x" * 10_000) for _ in range(10))
    total = sum([len(p) async for p in model(server).stream("s", "p")])
    assert total <= MAX_ANSWER_CHARS


async def test_redirects_are_not_followed_so_the_key_goes_nowhere_else(server: Server) -> None:
    server.status, server.headers = 307, {"Location": "http://127.0.0.1:1/x"}
    with pytest.raises(ProviderRejected):
        _ = [p async for p in model(server).stream("s", "p")]


async def test_an_unreachable_model_is_worth_trying_again() -> None:
    gone = GeminiAnswerModel(KEY, "m", timeout=2, base_url="http://127.0.0.1:1/v1beta")
    with pytest.raises(ProviderBusy):
        _ = [p async for p in gone.stream("s", "p")]


@pytest.mark.parametrize(
    "address", ["http://example.com/v1beta", "http://127.0.0.1.evil.example/v1beta", "ftp://x/y"]
)
def test_the_key_is_only_ever_sent_over_https_or_to_this_computer(address: str) -> None:
    with pytest.raises(ValueError, match="https"):
        GeminiAnswerModel(KEY, "m", base_url=address)


@pytest.mark.parametrize(
    "body",
    [
        b'data: {"promptFeedback": null, "candidates": [null]}\r\n\r\n',
        b'data: {"candidates": "no"}\r\n\r\n',
        b'data: {"candidates": [{"content": null}]}\r\n\r\n',
        b'data: {"candidates": [{"content": {"parts": [1, null, {"text": 5}]}}]}\r\n\r\n',
        b"data: []\r\n\r\n",
    ],
)
async def test_oddly_shaped_chunks_are_skipped_not_crashed_on(server: Server, body: bytes) -> None:
    server.body = body + chunk("fine")
    assert [p async for p in model(server).stream("s", "p")] == ["fine"]


async def test_a_stream_that_trickles_forever_is_cut_off() -> None:
    import socket
    import time

    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    listener.listen(1)
    port = listener.getsockname()[1]

    def serve() -> None:
        connection, _ = listener.accept()
        connection.recv(65536)
        connection.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\n")
        try:
            while True:  # empty events forever: never any words
                connection.sendall(b": keep-alive\n")
                time.sleep(0.05)
        except OSError:
            return
        finally:
            connection.close()

    threading.Thread(target=serve, daemon=True).start()
    slow = GeminiAnswerModel(
        KEY, "m", timeout=5, total_seconds=1, base_url=f"http://127.0.0.1:{port}/v1beta"
    )
    started = time.monotonic()
    with pytest.raises(ProviderBusy, match="too long"):
        _ = [p async for p in slow.stream("s", "p")]
    assert time.monotonic() - started < 4
    time.sleep(0.3)  # let the stand-in notice the client has gone and close its end
    listener.close()
