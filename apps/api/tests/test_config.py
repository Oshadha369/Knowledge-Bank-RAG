import pytest
from pydantic import ValidationError

from kb_api.config import Settings

GOOD_URL = "postgresql://user:secret-pass@localhost:5432/test"


def make(**values: object) -> Settings:
    return Settings(_env_file=None, **values)  # type: ignore[arg-type]


def test_start_fails_when_the_database_is_not_configured(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("KB_DATABASE_URL", raising=False)
    with pytest.raises(ValidationError, match="database_url"):
        make()


def test_start_fails_when_the_database_address_is_not_postgres() -> None:
    with pytest.raises(ValidationError) as caught:
        make(database_url="mysql://user:secret-pass@localhost/db")
    assert "secret-pass" not in str(caught.value)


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
