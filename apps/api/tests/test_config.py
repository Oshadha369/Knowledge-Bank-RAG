import pytest
from pydantic import ValidationError

from kb_api.config import Settings
from tests.conftest import make_settings

GOOD_URL = "postgresql://user:secret-pass@localhost:5432/test"


def make(**values: object) -> Settings:
    base: dict[str, object] = {
        "supabase_url": "https://test-project.supabase.co",
        "valkey_url": "valkey://localhost:6379/0",
        "embedding_provider": "fake",
        "answer_provider": "fake",
        "storage_bucket": "kb-files",
        "storage_access_key_id": "access-key-id",
        "storage_secret_access_key": "secret-access-key",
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


def test_start_fails_without_the_file_storage_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("STORAGE_BUCKET", "STORAGE_ACCESS_KEY_ID", "STORAGE_SECRET_ACCESS_KEY"):
        monkeypatch.delenv(f"KB_{name}", raising=False)
    with pytest.raises(ValidationError) as caught:
        Settings(  # type: ignore[call-arg]
            _env_file=None,
            database_url=GOOD_URL,
            supabase_url="https://test-project.supabase.co",
            valkey_url="valkey://localhost:6379/0",
        )
    for name in ("storage_bucket", "storage_access_key_id", "storage_secret_access_key"):
        assert name in str(caught.value)


def test_the_storage_keys_never_appear_in_errors_or_reprs() -> None:
    with pytest.raises(ValidationError) as caught:
        make(
            database_url=GOOD_URL,
            storage_access_key_id="key-id-12345",
            storage_endpoint="ftp://secret-host/x",
        )
    assert "key-id-12345" not in str(caught.value) and "secret-host" not in str(caught.value)
    assert "secret-access-key" not in repr(make(database_url=GOOD_URL))


@pytest.mark.parametrize(
    ("value", "expected"),
    [
        ("https://acct.r2.cloudflarestorage.com/", "https://acct.r2.cloudflarestorage.com"),
        ("http://localhost:8333", "http://localhost:8333"),
        ("http://storage:8333", "http://storage:8333"),  # a service name inside Docker
        ("", None),
    ],
)
def test_a_storage_address_is_tidied_or_refused(value: str, expected: str | None) -> None:
    assert make(database_url=GOOD_URL, storage_endpoint=value).storage_endpoint == expected


@pytest.mark.parametrize(
    "value",
    [
        "http://files.example.com",  # plain http over the internet
        "ftp://x",
        "https://files.example.com/bucket",
        "https://user:pw@files.example.com",
        "files.example.com",
        "http://[fe80::1]:8333",
    ],
)
def test_an_unsafe_storage_address_is_refused(value: str) -> None:
    with pytest.raises(ValidationError):
        make(database_url=GOOD_URL, storage_public_endpoint=value)


@pytest.mark.parametrize(
    "changes",
    [
        {"storage_bucket": "ab"},
        {"max_file_bytes": 0},
        {"storage_quota_bytes": 0},
        {"upload_url_seconds": 10},
        {"upload_url_seconds": 100_000},
    ],
)
def test_limits_must_be_sensible(changes: dict[str, object]) -> None:
    with pytest.raises(ValidationError):
        make(database_url=GOOD_URL, **changes)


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


def test_the_conversion_limit_must_be_shorter_than_the_job_limit() -> None:
    with pytest.raises(ValueError, match="CONVERT_TIMEOUT"):
        make_settings(convert_timeout_seconds=300, job_timeout_seconds=300)
    assert make_settings(convert_timeout_seconds=100, job_timeout_seconds=300)


def test_the_embedding_provider_must_be_chosen_and_gemini_needs_a_key() -> None:
    with pytest.raises(ValidationError, match="embedding_provider"):
        Settings(  # type: ignore[call-arg]
            _env_file=None,
            **{
                "supabase_url": "https://test-project.supabase.co",
                "valkey_url": "valkey://localhost:6379/0",
                "storage_bucket": "kb-files",
                "answer_provider": "fake",
                "storage_access_key_id": "access-key-id",
                "storage_secret_access_key": "secret-access-key",
                "database_url": "postgresql://u:p@localhost/db",
            },
        )
    with pytest.raises(ValidationError, match="KB_GEMINI_API_KEY"):
        make(database_url="postgresql://u:p@localhost/db", embedding_provider="gemini")
    ok = make(
        database_url="postgresql://u:p@localhost/db",
        embedding_provider="gemini",
        gemini_api_key="not-a-real-key-1234",
    )
    assert "not-a-real-key" not in repr(ok) and "not-a-real-key" not in str(ok)


def test_a_blank_gemini_key_counts_as_missing() -> None:
    with pytest.raises(ValidationError, match="KB_GEMINI_API_KEY"):
        make(
            database_url="postgresql://u:p@localhost/db",
            embedding_provider="gemini",
            gemini_api_key="  ",
        )


def test_one_embedding_answer_must_fit_in_the_job_time() -> None:
    with pytest.raises(ValidationError, match="EMBEDDING_TIMEOUT"):
        make(
            database_url="postgresql://u:p@localhost/db",
            embedding_timeout_seconds=100,
            job_timeout_seconds=120,
        )


def test_the_answer_provider_must_be_chosen_and_gemini_needs_a_key() -> None:
    base = {
        "supabase_url": "https://test-project.supabase.co",
        "valkey_url": "valkey://localhost:6379/0",
        "storage_bucket": "kb-files",
        "storage_access_key_id": "access-key-id",
        "storage_secret_access_key": "secret-access-key",
        "database_url": "postgresql://u:p@localhost/db",
        "embedding_provider": "fake",
    }
    with pytest.raises(ValidationError, match="answer_provider"):
        Settings(_env_file=None, **base)  # type: ignore[arg-type]
    with pytest.raises(ValidationError, match="KB_GEMINI_API_KEY"):
        Settings(_env_file=None, **base, answer_provider="gemini")  # type: ignore[arg-type]
    ok = Settings(  # type: ignore[arg-type]
        _env_file=None, **base, answer_provider="gemini", gemini_api_key="not-a-real-key-1234"
    )
    assert ok.retrieval_passages == 10 and ok.retrieval_candidates == 30


@pytest.mark.parametrize("name", ["a/../b", "m?x=1", "m#frag", "M", "-m", "a b", ""])
def test_model_names_cannot_change_the_address_they_are_put_into(name: str) -> None:
    with pytest.raises(ValidationError):
        make(
            database_url="postgresql://u:p@localhost/db", answer_provider="fake", answer_model=name
        )
    with pytest.raises(ValidationError):
        make(database_url="postgresql://u:p@localhost/db", embedding_model=name)
