import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from kb_api.auth.keys import (
    CACHE_SECONDS,
    MAX_BYTES,
    MAX_STALE_SECONDS,
    MIN_REFETCH_SECONDS,
    KeySet,
    KeysUnavailable,
    fetch_over_https,
)

from .support import Clock, Signer, Source, key_list

pytestmark = pytest.mark.anyio

OLD = Signer("old")
NEW = Signer("new")


def make(*signers: Signer) -> tuple[KeySet, Source, Clock]:
    source, clock = Source(*signers), Clock()
    return KeySet(source, clock), source, clock


async def test_the_list_is_fetched_once_and_then_kept_for_a_while() -> None:
    keys, source, clock = make(OLD)
    assert await keys.get("old") is not None
    clock.now += CACHE_SECONDS - 1
    assert await keys.get("old") is not None
    assert source.fetches == 1


async def test_the_list_is_fetched_again_when_it_is_old() -> None:
    keys, source, clock = make(OLD)
    await keys.get("old")
    clock.now += CACHE_SECONDS
    await keys.get("old")
    assert source.fetches == 2


async def test_a_new_key_is_found_without_waiting_for_the_old_list_to_expire() -> None:
    keys, source, clock = make(OLD)
    await keys.get("old")
    source.signers.append(NEW)  # the project rotated its keys
    clock.now += MIN_REFETCH_SECONDS
    assert await keys.get("new") is not None
    assert source.fetches == 2


async def test_made_up_key_names_cannot_make_the_server_fetch_over_and_over() -> None:
    keys, source, clock = make(OLD)
    await keys.get("old")
    clock.now += MIN_REFETCH_SECONDS
    for number in range(50):
        assert await keys.get(f"made-up-{number}") is None
    assert source.fetches == 2  # one allowed re-fetch, then none until the pause is over
    clock.now += MIN_REFETCH_SECONDS
    assert await keys.get("made-up-x") is None
    assert source.fetches == 3


async def test_a_key_that_was_taken_away_stops_working_once_the_list_is_renewed() -> None:
    keys, source, clock = make(OLD, NEW)
    assert await keys.get("old") is not None
    source.signers.remove(OLD)
    clock.now += CACHE_SECONDS
    assert await keys.get("old") is None
    assert await keys.get("new") is not None


async def test_with_no_list_at_all_the_answer_is_unavailable() -> None:
    keys, source, _ = make(OLD)
    source.broken = True
    with pytest.raises(KeysUnavailable):
        await keys.get("old")


async def test_a_short_outage_keeps_the_keys_we_have() -> None:
    keys, source, clock = make(OLD)
    await keys.get("old")
    source.broken = True
    clock.now += CACHE_SECONDS
    assert await keys.get("old") is not None


async def test_a_failed_fetch_is_not_repeated_on_every_request() -> None:
    keys, source, clock = make(OLD)
    await keys.get("old")
    source.broken = True
    clock.now += CACHE_SECONDS
    for _ in range(20):
        await keys.get("old")
    assert source.fetches == 2  # the one that failed, not twenty


async def test_a_long_outage_stops_trusting_the_old_keys() -> None:
    keys, source, clock = make(OLD)
    await keys.get("old")
    source.broken = True
    clock.now += MAX_STALE_SECONDS + CACHE_SECONDS
    with pytest.raises(KeysUnavailable):
        await keys.get("old")


async def test_the_keys_come_back_after_an_outage() -> None:
    keys, source, clock = make(OLD)
    await keys.get("old")
    source.broken = True
    clock.now += MAX_STALE_SECONDS + CACHE_SECONDS
    with pytest.raises(KeysUnavailable):
        await keys.get("old")
    source.broken = False
    clock.now += MIN_REFETCH_SECONDS
    assert await keys.get("old") is not None


@pytest.mark.parametrize(
    "raw",
    [b"", b"not json", b"[]", b'{"keys": "nope"}', b'{"keys": [1, 2]}', b'{"nokeys": []}'],
)
async def test_a_broken_list_is_not_a_crash(raw: bytes) -> None:
    keys, source, _ = make(OLD)
    source.raw = raw
    with pytest.raises(KeysUnavailable):
        await keys.get("old")


async def test_a_shared_secret_in_the_list_is_ignored() -> None:
    keys, source, _ = make()
    source.raw = (
        json.dumps(
            {"keys": [{"kty": "oct", "kid": "secret", "k": "c2VjcmV0", "alg": "HS256"}]}
        ).encode()
        + b" "
    )
    assert await keys.get("secret") is None


async def test_a_key_without_a_name_is_ignored() -> None:
    keys, source, _ = make(OLD)
    nameless = {k: v for k, v in OLD.jwk.items() if k != "kid"}
    source.raw = json.dumps({"keys": [nameless, NEW.jwk]}).encode()
    assert await keys.get("new") is not None


# The real download function, against a small server of our own.


class Handler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        if self.path == "/ok":
            self.respond(200, key_list(OLD))
        elif self.path == "/big":
            self.respond(200, b"x" * (MAX_BYTES + 10))
        elif self.path == "/elsewhere":
            self.send_response(302)
            self.send_header("Location", "http://127.0.0.1:1/stolen")
            self.end_headers()
        else:
            self.respond(404, b"{}")

    def respond(self, status: int, body: bytes) -> None:
        self.send_response(status)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_: object) -> None:
        return


@pytest.fixture
def server() -> Iterator[str]:
    httpd = HTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{httpd.server_port}"
    httpd.shutdown()
    httpd.server_close()
    thread.join()


def test_the_download_returns_the_list(server: str) -> None:
    assert json.loads(fetch_over_https(server + "/ok")())["keys"][0]["kid"] == "old"


def test_a_redirect_is_not_followed(server: str) -> None:
    with pytest.raises(OSError, match="302"):
        fetch_over_https(server + "/elsewhere")()


def test_an_oversized_answer_is_refused(server: str) -> None:
    with pytest.raises(KeysUnavailable, match="too large"):
        fetch_over_https(server + "/big")()


def test_an_error_answer_is_an_error(server: str) -> None:
    with pytest.raises(OSError, match="404"):
        fetch_over_https(server + "/missing")()


@pytest.mark.parametrize(
    "url", ["http://example.com/keys", "ftp://example.com/keys", "file:///etc/passwd"]
)
def test_only_https_or_a_local_server_is_fetched(url: str) -> None:
    with pytest.raises(KeysUnavailable, match="https"):
        fetch_over_https(url)()


async def test_an_outage_with_no_keys_is_not_fetched_on_every_request() -> None:
    keys, source, _ = make(OLD)
    source.broken = True
    for _ in range(20):
        with pytest.raises(KeysUnavailable):
            await keys.get("old")
    assert source.fetches == 1  # the others waited out the pause


async def test_after_the_pause_an_outage_is_tried_again() -> None:
    keys, source, clock = make(OLD)
    source.broken = True
    with pytest.raises(KeysUnavailable):
        await keys.get("old")
    source.broken = False
    clock.now += MIN_REFETCH_SECONDS
    assert await keys.get("old") is not None


async def test_one_unusable_key_does_not_stop_the_others() -> None:
    keys, source, _ = make(OLD)
    bad = {"kty": "EC", "kid": "bad", "crv": "P-999", "x": "AA", "y": "AA", "use": "sig"}
    source.raw = json.dumps({"keys": [bad, OLD.jwk]}).encode()
    assert await keys.get("old") is not None
    assert await keys.get("bad") is None


async def test_a_key_not_meant_for_signatures_is_ignored() -> None:
    keys, source, _ = make(OLD)
    source.raw = json.dumps({"keys": [{**OLD.jwk, "use": "enc"}]}).encode()
    assert await keys.get("old") is None


def test_a_look_alike_local_address_is_not_fetched() -> None:
    with pytest.raises(KeysUnavailable, match="https"):
        fetch_over_https("http://localhost.evil.example/keys")()
