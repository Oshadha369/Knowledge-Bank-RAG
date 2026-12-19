import json
import logging
import time

import pytest
from fastapi import APIRouter
from fastapi.testclient import TestClient
from pydantic import BaseModel

from kb_api.config import Settings
from kb_api.errors import ApiError
from kb_api.main import create_app

HEX32 = r"^[0-9a-f]{32}$"


class Item(BaseModel):
    name: str


def app_with_test_routes(settings: Settings) -> TestClient:
    app = create_app(settings)
    router = APIRouter()

    @router.post("/api/v1/_test/validate")
    async def validate(item: Item) -> Item:
        return item

    @router.get("/api/v1/_test/known")
    async def known() -> None:
        raise ApiError(
            409, "shelf_name_taken", "You already have a shelf with that name.", {"name": "x"}
        )

    @router.get("/api/v1/_test/crash")
    async def crash() -> None:
        raise RuntimeError("private text from a book")

    app.include_router(router)
    return TestClient(app, raise_server_exceptions=False)


def test_health_is_public_and_matches_the_contract(client: TestClient) -> None:
    response = client.get("/api/v1/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_swagger_is_available(client: TestClient) -> None:
    assert client.get("/docs").status_code == 200
    assert "/api/v1/health" in client.get("/openapi.json").json()["paths"]


def test_every_response_carries_a_request_id(client: TestClient) -> None:
    import re

    assert re.match(HEX32, client.get("/api/v1/health").headers["x-request-id"])


def test_a_plain_request_id_from_the_caller_is_kept(client: TestClient) -> None:
    response = client.get("/api/v1/health", headers={"X-Request-ID": "web-7f3a9c21"})
    assert response.headers["x-request-id"] == "web-7f3a9c21"


@pytest.mark.parametrize("offered", ["short", "has spaces in it!", "x" * 65, "line\tbreak-id"])
def test_an_odd_request_id_is_replaced(client: TestClient, offered: str) -> None:
    response = client.get("/api/v1/health", headers={"X-Request-ID": offered})
    assert response.headers["x-request-id"] != offered


def test_an_unknown_address_gets_the_standard_error_body(client: TestClient) -> None:
    response = client.get("/api/v1/nothing-here")
    body = response.json()
    assert response.status_code == 404
    assert set(body) == {"error"}
    assert body["error"]["code"] == "not_found"
    assert body["error"]["request_id"] == response.headers["x-request-id"]


def test_a_wrong_method_gets_the_standard_error_body(client: TestClient) -> None:
    response = client.post("/api/v1/health")
    assert response.status_code == 405
    assert response.json()["error"]["code"] == "method_not_allowed"


def test_invalid_input_names_the_field_and_does_not_echo_it(settings: Settings) -> None:
    client = app_with_test_routes(settings)
    response = client.post("/api/v1/_test/validate", json={"name": {"secret": "private note"}})
    body = response.json()["error"]
    assert response.status_code == 422
    assert body["code"] == "validation_error"
    assert "name" in body["details"]["fields"]
    assert "private note" not in response.text


def test_a_failure_raised_on_purpose_keeps_its_code_and_details(settings: Settings) -> None:
    response = app_with_test_routes(settings).get("/api/v1/_test/known")
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "shelf_name_taken"
    assert response.json()["error"]["details"] == {"name": "x"}


def test_a_crash_is_reported_without_details_and_with_the_request_id(settings: Settings) -> None:
    response = app_with_test_routes(settings).get("/api/v1/_test/crash")
    body = response.json()["error"]
    assert response.status_code == 500
    assert body["code"] == "internal_error"
    assert "private text" not in response.text
    assert body["request_id"] == response.headers["x-request-id"]


def test_the_log_has_the_request_id_and_leaves_out_the_query_and_crash_text(
    settings: Settings, capfd: pytest.CaptureFixture[str]
) -> None:
    client = app_with_test_routes(settings)
    client.get("/api/v1/health?q=my+private+search", headers={"X-Request-ID": "log-check-0001"})
    client.get("/api/v1/_test/crash")
    for handler in logging.getLogger().handlers:
        handler.flush()
    lines = [
        json.loads(line) for line in capfd.readouterr().out.splitlines() if line.startswith("{")
    ]
    health = next(line for line in lines if line.get("path") == "/api/v1/health")
    assert health["request_id"] == "log-check-0001"
    assert health["status"] == 200
    assert health["method"] == "GET"
    assert "private" not in json.dumps(lines)
    crash = next(line for line in lines if line["message"] == "unhandled error")
    assert crash["exception"] == "RuntimeError"


def test_only_listed_web_addresses_are_allowed(client: TestClient) -> None:
    allowed = client.get("/api/v1/health", headers={"Origin": "http://localhost:3000"})
    assert allowed.headers["access-control-allow-origin"] == "http://localhost:3000"
    refused = client.get("/api/v1/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in refused.headers


def test_the_database_pool_is_ready_at_startup_and_closed_at_shutdown(settings: Settings) -> None:
    # The address points nowhere: starting must not need the database.
    app = create_app(settings)
    with TestClient(app):
        assert app.state.database is not None
        engine = app.state.database.kw["bind"]
        # At start the server tries to open one connection ahead of the first request. Nothing
        # answers here, so that try ends on its own and must leave nothing checked out.
        deadline = time.monotonic() + 10
        while engine.sync_engine.pool.checkedout() and time.monotonic() < deadline:
            time.sleep(0.05)
        assert engine.sync_engine.pool.checkedout() == 0
    assert engine.sync_engine.pool.checkedout() == 0
