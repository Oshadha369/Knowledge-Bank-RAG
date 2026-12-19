"""One error body for every failure: {"error": {code, message, request_id, details?}}."""

import logging
from collections.abc import Mapping
from typing import Any, cast

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from kb_api.request_context import HEADER, current_request_id

log = logging.getLogger("kb_api.errors")


class ApiError(Exception):
    """A failure the API reports on purpose. The message is shown to the user: keep it friendly."""

    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        details: Mapping[str, Any] | None = None,
        headers: Mapping[str, str] | None = None,
    ) -> None:
        super().__init__(code)
        self.status = status
        self.code = code
        self.message = message
        self.details = details
        self.headers = headers


_STATUS_DEFAULTS: dict[int, tuple[str, str]] = {
    401: ("token_missing", "Please sign in to continue."),
    404: ("not_found", "We could not find that."),
    405: ("method_not_allowed", "That action is not available here."),
    429: ("rate_limited", "You are going a little fast. Please wait a moment and try again."),
}
_INTERNAL = ("internal_error", "Something went wrong on our side. Please try again.")


def _body(
    code: str, message: str, details: Mapping[str, Any] | None = None
) -> dict[str, dict[str, Any]]:
    error: dict[str, Any] = {"code": code, "message": message, "request_id": current_request_id()}
    if details:
        error["details"] = dict(details)
    return {"error": error}


def _respond(
    status: int,
    code: str,
    message: str,
    details: Mapping[str, Any] | None = None,
    headers: Mapping[str, str] | None = None,
) -> JSONResponse:
    # The header is set here too: the handler for crashes runs outside the middleware that adds it.
    sent = {**(headers or {}), HEADER: current_request_id()}
    return JSONResponse(_body(code, message, details), status_code=status, headers=sent)


async def _api_error(_: Request, exc: Exception) -> JSONResponse:
    exc = cast(ApiError, exc)  # Starlette calls a handler only for the type it was added for
    # Several are shared module-level objects raised again and again: without this each raise would
    # add its frames (and the sessions in them) to the traceback they already carry.
    exc.__traceback__ = None
    exc.__context__ = None
    return _respond(exc.status, exc.code, exc.message, exc.details, exc.headers)


async def _http_error(_: Request, exc: Exception) -> JSONResponse:
    exc = cast(
        StarletteHTTPException, exc
    )  # Starlette calls a handler only for the type it was added for
    if exc.status_code >= 500:
        return _respond(exc.status_code, *_INTERNAL)
    code, message = _STATUS_DEFAULTS.get(
        exc.status_code, ("bad_request", "That request could not be understood.")
    )
    return _respond(exc.status_code, code, message, headers=exc.headers)


async def _invalid_input(_: Request, exc: Exception) -> JSONResponse:
    exc = cast(
        RequestValidationError, exc
    )  # Starlette calls a handler only for the type it was added for
    # Name the fields at fault, never echo what was sent: it may be private.
    fields: dict[str, str] = {}
    for problem in exc.errors():
        place = ".".join(str(part) for part in problem["loc"] if part != "body")
        fields.setdefault(place or "request", str(problem["msg"]))
    return _respond(
        422,
        "validation_error",
        "Please check what you entered and try again.",
        {"fields": fields},
    )


async def _unexpected(_: Request, exc: Exception) -> JSONResponse:
    log.error("unhandled error", exc_info=(type(exc), exc, exc.__traceback__))
    return _respond(500, *_INTERNAL)


def install_error_handlers(app: FastAPI) -> None:
    app.add_exception_handler(ApiError, _api_error)
    app.add_exception_handler(StarletteHTTPException, _http_error)
    app.add_exception_handler(RequestValidationError, _invalid_input)
    app.add_exception_handler(Exception, _unexpected)
