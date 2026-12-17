import pytest
from pydantic import ValidationError

from kb_api.config import Settings

GOOD_URL = "postgresql://user:secret-pass@localhost:5432/test"


def make(**values: object) -> Settings:
    base: dict[str, object] = {
        "supabase_url": "https://test-project.supabase.co",
        "valkey_url": "valkey://localhost:6379/0",
    }
    return Settings(_env_file=None, **{**base, **values})  # type: ignore[arg-type]


def test_start_fails_when_the_database_is_not_configured(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("KB_DATABASE_URL", raising=False)
    with pytest.raises(ValidationError, match="database_url"):
        make()


def test_start_fails_when_the_database_address_is_not_postgres() -> None:
    with pytest.raises(ValidationError) as caught:
        make(database_url="mysql://user:secret-pass@localhost/db")
    assert "secret-pass" not in str(caught.value)


def test_start_fails_without_the_sign_in_project_or_the_counters(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for name in ("KB_SUPABASE_URL", "KB_VALKEY_URL"):
        monkeypatch.delenv(name, raising=False)
    with pytest.raises(ValidationError) as caught:
        Settings(_env_file=None, database_url=GOOD_URL)  # type: ignore[arg-type,call-arg]
    assert "supabase_url" in str(caught.value)
    assert "valkey_url" in str(caught.value)


@pytest.mark.parametrize(
    "address",
    [
        "http://abc.supabase.co",  # not https
        "ftp://abc.supabase.co",
        "https://abc.supabase.co/auth/v1",  # the project address only
        "https://user:pass@abc.supabase.co",
        "https://abc.supabase.co?x=1",
        "not an address",
    ],
)
def test_the_sign_in_project_must_be_a_plain_https_address(address: str) -> None:
    with pytest.raises(ValidationError, match="supabase_url"):
        make(database_url=GOOD_URL, supabase_url=address)


def test_the_issuer_and_the_key_list_follow_from_the_project_address() -> None:
    settings = make(database_url=GOOD_URL, supabase_url="https://abc.supabase.co/")
    assert settings.jwt_issuer == "https://abc.supabase.co/auth/v1"
    assert settings.jwks_url == "https://abc.supabase.co/auth/v1/.well-known/jwks.json"


def test_a_local_test_server_may_use_plain_http() -> None:
    assert make(
        database_url=GOOD_URL, supabase_url="http://127.0.0.1:9999"
    ).supabase_url.startswith("http://")


def test_the_counter_address_must_be_valkey_or_redis() -> None:
    with pytest.raises(ValidationError, match="valkey_url"):
        make(database_url=GOOD_URL, valkey_url="http://localhost:6379")


@pytest.mark.parametrize("limit", [0, -5, 10_001])
def test_the_request_limit_must_be_sensible(limit: int) -> None:
    with pytest.raises(ValidationError, match="rate_limit_per_minute"):
        make(database_url=GOOD_URL, rate_limit_per_minute=limit)


def test_the_password_stays_out_of_printed_settings() -> None:
    settings = make(database_url=GOOD_URL)
    assert "secret-pass" not in repr(settings)
    assert "secret-pass" not in str(settings)


def test_web_addresses_come_from_a_comma_separated_list(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("KB_DATABASE_URL", GOOD_URL)
    monkeypatch.setenv("KB_CORS_ORIGINS", "https://a.example, https://b.example")
    assert make().cors_origins == ["https://a.example", "https://b.example"]


def test_a_wildcard_web_address_is_refused() -> None:
    with pytest.raises(ValidationError, match="exact web addresses"):
        make(database_url=GOOD_URL, cors_origins=["*"])


def test_an_unknown_log_level_is_refused() -> None:
    with pytest.raises(ValidationError, match="log_level"):
        make(database_url=GOOD_URL, log_level="chatty")
