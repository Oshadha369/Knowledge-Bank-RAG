"""Makes sign-in tokens the way Supabase does, with keys made for the test."""

import base64
import hashlib
import hmac
import json
import time
import uuid
from typing import Any

import jwt
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from jwt.algorithms import ECAlgorithm, RSAAlgorithm

from tests.conftest import PROJECT_URL

ISSUER = f"{PROJECT_URL}/auth/v1"
AUDIENCE = "authenticated"


class Signer:
    """One signing key: it signs tokens, and publishes its public half the way the project does."""

    def __init__(self, kid: str, alg: str = "ES256") -> None:
        self.kid = kid
        self.alg = alg
        if alg == "ES256":
            self.private: Any = ec.generate_private_key(ec.SECP256R1())
            self.jwk = ECAlgorithm.to_jwk(self.private.public_key(), as_dict=True)
        else:
            self.private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
            self.jwk = RSAAlgorithm.to_jwk(self.private.public_key(), as_dict=True)
        self.jwk.update({"kid": kid, "alg": alg, "use": "sig"})

    def token(
        self,
        claims: dict[str, Any] | None = None,
        *,
        headers: dict[str, Any] | None = None,
        remove: tuple[str, ...] = (),
    ) -> str:
        body = {**good_claims(), **(claims or {})}
        for name in remove:
            body.pop(name, None)
        head = {"kid": self.kid, **(headers or {})}
        return jwt.encode(body, self.private, algorithm=self.alg, headers=head)


def good_claims(**changes: Any) -> dict[str, Any]:
    now = int(time.time())
    return {
        "iss": ISSUER,
        "aud": AUDIENCE,
        "sub": str(uuid.uuid4()),
        "role": "authenticated",
        "email": "reader@example.com",
        "iat": now,
        "exp": now + 3600,
        "session_id": str(uuid.uuid4()),
        "is_anonymous": False,
        "user_metadata": {"display_name": "Sam Reader"},
        **changes,
    }


def key_list(*signers: Signer) -> bytes:
    return json.dumps({"keys": [signer.jwk for signer in signers]}).encode()


class Clock:
    """Time that only moves when a test says so."""

    def __init__(self) -> None:
        self.now = 1_000.0

    def __call__(self) -> float:
        return self.now


class Source:
    """A key list that a test can change, that counts how often it was fetched, and can break."""

    def __init__(self, *signers: Signer) -> None:
        self.signers = list(signers)
        self.fetches = 0
        self.broken = False
        self.raw: bytes | None = None

    def __call__(self) -> bytes:
        self.fetches += 1
        if self.broken:
            raise OSError("down")
        return self.raw if self.raw is not None else key_list(*self.signers)


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def hand_made(header: dict[str, Any], claims: dict[str, Any], secret: bytes | None = None) -> str:
    """A token put together by hand, so it can be wrong in ways the library refuses to write."""
    head = _b64(json.dumps(header).encode())
    body = _b64(json.dumps(claims).encode())
    signature = (
        hmac.new(secret, f"{head}.{body}".encode(), hashlib.sha256).digest() if secret else b""
    )
    return f"{head}.{body}.{_b64(signature)}"
