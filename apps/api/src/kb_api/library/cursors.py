"""Opaque page cursors. A cursor holds the sort values of the last row of the page before.

It is not signed: it only picks where to continue, and the database shows a person nothing but
their own rows, so a made-up cursor cannot reach anyone else's data.
"""

import base64
import binascii
import json
from collections.abc import Sequence

from kb_api.errors import ApiError


def encode(values: Sequence[str | int]) -> str:
    raw = json.dumps(list(values), separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode(cursor: str | None, kinds: Sequence[type]) -> list[str | int] | None:
    """The values in a cursor, or None for the first page. A damaged cursor is a 422."""
    if cursor is None:
        return None
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        values = json.loads(base64.urlsafe_b64decode(padded.encode()))
    except (binascii.Error, ValueError, UnicodeDecodeError):
        raise BAD from None
    if (
        not isinstance(values, list)
        or len(values) != len(kinds)
        or any(type(value) is not kind for value, kind in zip(values, kinds, strict=True))
    ):
        raise BAD
    return values


BAD = ApiError(
    422,
    "validation_error",
    "That page link is not valid. Please start again from the first page.",
    {"fields": {"cursor": "not a valid cursor"}},
)
