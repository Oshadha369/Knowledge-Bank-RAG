"""Checks a sign-in token and says who it belongs to. Nothing else is trusted from the request."""

import uuid
from dataclasses import dataclass
from typing import Any

import jwt

from kb_api.auth.keys import KeySet, KeysUnavailable
from kb_api.errors import ApiError

# Only asymmetric algorithms. Accepting HS256 would let someone who knows the public key sign a
# token with it, as if it were a shared secret. "none" is never accepted.
ALGORITHMS = ("ES256", "RS256")
LEEWAY_SECONDS = 30
REQUIRED = ("exp", "iat", "sub", "aud", "iss")


@dataclass(frozen=True)
class Principal:
    """The signed-in person, as the token states it."""

    user_id: uuid.UUID
    email: str
    display_name: str | None


def _unauthorized(code: str, message: str) -> ApiError:
    return ApiError(401, code, message, headers={"WWW-Authenticate": "Bearer"})


MISSING = _unauthorized("token_missing", "Please sign in to continue.")
EXPIRED = _unauthorized("token_expired", "Your session has ended. Please sign in again.")
INVALID = _unauthorized("token_invalid", "Please sign in again.")


class TokenVerifier:
    def __init__(self, keys: KeySet, issuer: str, audience: str) -> None:
        self._keys = keys
        self._issuer = issuer
        self._audience = audience

    async def verify(self, token: str) -> Principal:
        try:
            header = jwt.get_unverified_header(token)
        except jwt.PyJWTError:
            raise INVALID from None
        # The algorithm is judged before any key is looked up, and the token never chooses its own.
        kid = header.get("kid")
        if header.get("alg") not in ALGORITHMS or not isinstance(kid, str):
            raise INVALID

        try:
            key = await self._keys.get(kid)
        except KeysUnavailable:
            raise ApiError(
                503, "provider_unavailable", "Sign-in is not available right now. Please try again."
            ) from None
        # The key decides the algorithm, not the token: an RSA key never checks an EC signature.
        if key is None or key.algorithm_name != header["alg"]:
            raise INVALID

        try:
            claims: dict[str, Any] = jwt.decode(
                token,
                key.key,
                algorithms=[header["alg"]],
                audience=self._audience,
                issuer=self._issuer,
                leeway=LEEWAY_SECONDS,
                options={"require": list(REQUIRED)},
            )
        except jwt.ExpiredSignatureError:
            raise EXPIRED from None
        except (jwt.PyJWTError, TypeError, ValueError):
            # A malformed token must be a 401, whatever the library raises.
            raise INVALID from None
        return self._principal(claims)

    @staticmethod
    def _principal(claims: dict[str, Any]) -> Principal:
        # A token for a service, or for an anonymous visitor, is not a person signed in.
        if claims.get("role") != "authenticated" or claims.get("is_anonymous") is True:
            raise INVALID
        email = claims.get("email")
        if not isinstance(email, str) or not email or len(email) > 320:
            raise INVALID
        try:
            user_id = uuid.UUID(str(claims["sub"]))
        except ValueError:
            raise INVALID from None
        meta = claims.get("user_metadata")
        name = meta.get("display_name") if isinstance(meta, dict) else None
        # People edit this field themselves: drop control and direction-changing characters.
        clean = "".join(c for c in name if c.isprintable()).strip() if isinstance(name, str) else ""
        display = clean[:80] or None
        return Principal(user_id=user_id, email=email, display_name=display)
