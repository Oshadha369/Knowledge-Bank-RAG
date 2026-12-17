import base64
import json
import time
import uuid
from typing import Any

import jwt
import pytest
from cryptography.hazmat.primitives import serialization

from kb_api.auth.keys import KeySet
from kb_api.auth.tokens import TokenVerifier
from kb_api.errors import ApiError

from .support import AUDIENCE, ISSUER, Clock, Signer, Source, good_claims, hand_made

pytestmark = pytest.mark.anyio

ES = Signer("key-es", "ES256")
RS = Signer("key-rs", "RS256")


def verifier(*signers: Signer) -> TokenVerifier:
    return TokenVerifier(KeySet(Source(*signers), Clock()), ISSUER, AUDIENCE)


async def refused(token: str, code: str, status: int = 401) -> None:
    with pytest.raises(ApiError) as caught:
        await verifier(ES, RS).verify(token)
    assert (caught.value.status, caught.value.code) == (status, code)
    if status == 401:
        assert caught.value.headers == {"WWW-Authenticate": "Bearer"}


def b64(data: dict[str, Any]) -> str:
    return base64.urlsafe_b64encode(json.dumps(data).encode()).rstrip(b"=").decode()


@pytest.mark.parametrize("signer", [ES, RS], ids=["ES256", "RS256"])
async def test_a_good_token_says_who_is_signed_in(signer: Signer) -> None:
    person = uuid.uuid4()
    token = signer.token({"sub": str(person), "email": "ann@example.com"})
    who = await verifier(ES, RS).verify(token)
    assert (who.user_id, who.email, who.display_name) == (person, "ann@example.com", "Sam Reader")


async def test_a_person_with_no_display_name_has_none() -> None:
    who = await verifier(ES).verify(ES.token({"user_metadata": {}}))
    assert who.display_name is None


async def test_a_very_long_display_name_is_cut_to_80_characters() -> None:
    who = await verifier(ES).verify(ES.token({"user_metadata": {"display_name": "x" * 500}}))
    assert who.display_name == "x" * 80


async def test_an_expired_token_says_so() -> None:
    await refused(ES.token({"exp": int(time.time()) - 600}), "token_expired")


async def test_a_token_that_ended_a_moment_ago_is_still_accepted() -> None:
    assert await verifier(ES).verify(ES.token({"exp": int(time.time()) - 10}))


async def test_a_token_from_the_future_is_refused() -> None:
    await refused(ES.token({"iat": int(time.time()) + 3600}), "token_invalid")


async def test_a_token_signed_with_another_key_is_refused() -> None:
    forger = Signer("key-es", "ES256")  # claims the right key name, but is not that key
    await refused(forger.token(), "token_invalid")


async def test_a_token_that_was_changed_after_signing_is_refused() -> None:
    head, body, signature = ES.token().split(".")
    claims = json.loads(base64.urlsafe_b64decode(body + "=="))
    claims["sub"] = str(uuid.uuid4())
    await refused(f"{head}.{b64(claims)}.{signature}", "token_invalid")


@pytest.mark.parametrize(
    ("change", "what"),
    [
        ({"aud": "anon"}, "another audience"),
        ({"aud": ["something-else"]}, "an audience list without ours"),
        ({"iss": "https://evil.example/auth/v1"}, "another issuer"),
        ({"iss": ISSUER + "/"}, "an issuer that differs by a slash"),
    ],
)
async def test_a_token_for_someone_else_is_refused(change: dict[str, Any], what: str) -> None:
    await refused(ES.token(change), "token_invalid")
    assert what


@pytest.mark.parametrize("name", ["exp", "iat", "sub", "aud", "iss"])
async def test_a_token_missing_a_required_claim_is_refused(name: str) -> None:
    await refused(ES.token(remove=(name,)), "token_invalid")


@pytest.mark.parametrize(
    "change",
    [
        {"role": "service_role"},
        {"role": "anon"},
        {"role": None},
        {"is_anonymous": True},
        {"email": ""},
        {"email": None},
        {"email": 42},
        {"sub": "not-a-uuid"},
    ],
)
async def test_a_token_that_is_not_a_signed_in_person_is_refused(change: dict[str, Any]) -> None:
    await refused(ES.token(change), "token_invalid")


async def test_the_shared_secret_trick_is_refused() -> None:
    """Sign with HS256, using the public key as the secret: a classic way to forge a token."""
    public_pem = ES.private.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    forged = hand_made({"alg": "HS256", "typ": "JWT", "kid": ES.kid}, good_claims(), public_pem)
    await refused(forged, "token_invalid")


async def test_an_unsigned_token_is_refused() -> None:
    unsigned = hand_made({"alg": "none", "typ": "JWT", "kid": ES.kid}, good_claims())
    await refused(unsigned, "token_invalid")


async def test_a_token_that_claims_a_different_algorithm_than_its_key_is_refused() -> None:
    """An RSA key name with an EC-signed token: the library alone would raise a TypeError here."""
    mixed = jwt.encode(good_claims(), ES.private, algorithm="ES256", headers={"kid": RS.kid})
    await refused(mixed, "token_invalid")
    other_way = jwt.encode(good_claims(), RS.private, algorithm="RS256", headers={"kid": ES.kid})
    await refused(other_way, "token_invalid")


@pytest.mark.parametrize("kid", ["nobody-knows-me", 12, None, ["key-es"], {"a": 1}])
async def test_a_token_naming_an_unknown_or_odd_key_is_refused(kid: Any) -> None:
    odd = hand_made({"alg": "ES256", "typ": "JWT", "kid": kid}, good_claims())
    await refused(odd, "token_invalid")


async def test_a_token_with_no_key_name_is_refused() -> None:
    body = jwt.encode(good_claims(), ES.private, algorithm="ES256")  # no kid in the header
    await refused(body, "token_invalid")


@pytest.mark.parametrize("junk", ["", "abc", "a.b.c", "....", "Bearer", "x" * 5000, "é.é.é"])
async def test_junk_is_refused(junk: str) -> None:
    await refused(junk, "token_invalid")


async def test_when_the_keys_cannot_be_fetched_the_answer_is_try_again_not_you_are_wrong() -> None:
    source = Source(ES)
    source.broken = True
    checker = TokenVerifier(KeySet(source, Clock()), ISSUER, AUDIENCE)
    with pytest.raises(ApiError) as caught:
        await checker.verify(ES.token())
    assert (caught.value.status, caught.value.code) == (503, "provider_unavailable")


async def test_control_and_direction_characters_are_removed_from_the_display_name() -> None:
    name = "Sam\u202e Re\x00ader\n"
    who = await verifier(ES).verify(ES.token({"user_metadata": {"display_name": name}}))
    assert who.display_name == "Sam Reader"
