"""Settings, read once at startup from KB_ environment variables."""

import re
from functools import lru_cache
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import (
    Field,
    PostgresDsn,
    SecretStr,
    ValidationError,
    field_validator,
    model_validator,
)
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict


class Settings(BaseSettings):
    """Every setting the API needs. A missing or invalid one stops startup."""

    model_config = SettingsConfigDict(
        env_prefix="KB_",
        env_file=".env",
        extra="ignore",
        # An error must name the setting, never repeat its value: a value can be a password.
        hide_input_in_errors=True,
    )

    # A secret type keeps the password out of logs and error messages.
    database_url: SecretStr
    # Migrations run as the owner of the tables. The server itself must not (DESIGN.md section 10).
    migration_database_url: SecretStr | None = None
    # The Supabase project that signs people in, for example https://abcd.supabase.co. Tokens must
    # come from it: the token's issuer and the address of its public keys are worked out from this.
    supabase_url: str
    # Who a token is for. Supabase puts "authenticated" in tokens of signed-in people.
    jwt_audience: str = "authenticated"
    # Optional. The project's service-role key lets account deletion also remove the person's
    # Supabase login. It can do anything to the project's users: keep it in the server's
    # environment only. Without it the login of a deleted account stays.
    supabase_service_role_key: SecretStr | None = None
    # Where the request counters live (Valkey).
    valkey_url: SecretStr
    # Requests one person (or one address, before sign-in) may make in a minute.
    rate_limit_per_minute: int = Field(default=60, ge=1, le=10_000)
    # File storage (any S3-compatible service; Cloudflare R2 in production). Files are kept in one
    # private bucket and are only ever reached through short-lived signed addresses.
    storage_bucket: str = Field(min_length=3, max_length=63)
    storage_access_key_id: SecretStr
    storage_secret_access_key: SecretStr
    # The service address, like https://<account>.r2.cloudflarestorage.com. Empty means Amazon S3.
    storage_endpoint: str | None = None
    # The address people's browsers use, if it differs from the one the server uses (in Docker).
    storage_public_endpoint: str | None = None
    storage_region: str = Field(default="auto", min_length=1, max_length=40)
    # Limits (DESIGN.md D-53).
    max_file_bytes: int = Field(default=50 * 1024 * 1024, ge=1)
    storage_quota_bytes: int = Field(default=1024 * 1024 * 1024, ge=1)
    upload_url_seconds: int = Field(default=600, ge=60, le=3600)
    view_url_seconds: int = Field(default=300, ge=30, le=3600)
    # Reading books (BE-5).
    max_pages: int = Field(default=1000, ge=1, le=10_000)
    max_text_chars: int = Field(default=5_000_000, ge=1_000)
    convert_timeout_seconds: int = Field(default=120, ge=5, le=900)
    job_timeout_seconds: int = Field(default=300, ge=30, le=3600)
    soffice_path: str = Field(default="soffice", min_length=1, max_length=200)
    # Embeddings (BE-6). "fake" needs no account and is for development and tests only: its vectors
    # know no meanings. Real use needs "gemini" and a key (DESIGN.md P-10, P-13).
    embedding_provider: Literal["fake", "gemini"]
    gemini_api_key: SecretStr | None = None
    embedding_model: str = Field(
        default="gemini-embedding-2",
        min_length=1,
        max_length=100,
        pattern=r"^[a-z0-9][a-z0-9.\-]*$",
    )
    embedding_batch_size: int = Field(default=20, ge=1, le=100)
    embedding_concurrency: int = Field(default=4, ge=1, le=16)
    embedding_retries: int = Field(default=4, ge=0, le=10)
    embedding_timeout_seconds: int = Field(default=30, ge=5, le=120)
    # Answers (BE-7). "fake" copies a sentence out of the best passage: development and tests only.
    answer_provider: Literal["fake", "gemini"]
    answer_model: str = Field(
        default="gemini-3.5-flash-lite",
        min_length=1,
        max_length=100,
        pattern=r"^[a-z0-9][a-z0-9.\-]*$",
    )
    answer_timeout_seconds: int = Field(default=60, ge=5, le=300)
    retrieval_candidates: int = Field(default=30, ge=1, le=200)
    retrieval_passages: int = Field(default=10, ge=1, le=20)
    # Chat (BE-8): questions one person may ask in a day (UTC). Writing an answer again counts.
    daily_question_limit: int = Field(default=100, ge=1, le=100_000)
    # The role the server signs in as. The migrations give it its rights.
    app_role: str = Field(default="kb_app", pattern=r"^[a-z_][a-z0-9_]{0,62}$")
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:3000"]
    )
    # The interactive API pages (/docs, /redoc, /openapi.json). Switch them off in production.
    api_docs: bool = True
    log_level: Literal["debug", "info", "warning", "error"] = "info"
    # Error tracking (Sentry). Empty means off: nothing is sent anywhere. The address is a secret
    # of the project (anyone who has it can send events), so it is kept out of logs.
    sentry_dsn: SecretStr | None = None
    sentry_environment: str = "development"
    sentry_release: str | None = None

    @field_validator("database_url", "migration_database_url")
    @classmethod
    def _is_postgres(cls, value: SecretStr | None) -> SecretStr | None:
        if value is None:
            return value
        try:
            PostgresDsn(value.get_secret_value())
        except ValueError:
            # Pydantic's own message would repeat the address, password included.
            raise ValueError("must be a postgresql:// address") from None
        return value

    @field_validator("supabase_service_role_key")
    @classmethod
    def _plain_key(cls, value: SecretStr | None) -> SecretStr | None:
        if value is None or not value.get_secret_value().strip():
            return None
        # A key with a space or a line break in it would end up in an error message.
        if not re.fullmatch(r"[A-Za-z0-9._\-]{1,2000}", value.get_secret_value().strip()):
            raise ValueError("must be the key only, with no spaces or line breaks")
        return SecretStr(value.get_secret_value().strip())

    @field_validator("supabase_url")
    @classmethod
    def _is_project_address(cls, value: str) -> str:
        value = value.rstrip("/")
        parts = urlsplit(value)
        local = parts.hostname in {"localhost", "127.0.0.1"}
        # Keys are fetched from here, so only https (or a local test server) is allowed.
        if parts.scheme != "https" and not (parts.scheme == "http" and local):
            raise ValueError("must be an https:// address")
        if not parts.hostname or parts.path or parts.query or parts.fragment or parts.username:
            raise ValueError("must be the project address only, like https://abcd.supabase.co")
        return value

    @field_validator("valkey_url")
    @classmethod
    def _is_valkey(cls, value: SecretStr) -> SecretStr:
        if urlsplit(value.get_secret_value()).scheme not in {
            "valkey",
            "redis",
            "valkeys",
            "rediss",
        }:
            raise ValueError("must be a valkey:// or redis:// address")
        return value

    @field_validator("storage_endpoint", "storage_public_endpoint")
    @classmethod
    def _is_storage_address(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        value = value.strip().rstrip("/")
        parts = urlsplit(value)
        # Plain http only for this machine or a service name on a private network (no dots).
        host = parts.hostname or ""
        local = host in {"localhost", "127.0.0.1", "::1"} or ("." not in host and ":" not in host)
        if parts.scheme != "https" and not (parts.scheme == "http" and local):
            raise ValueError("must be an https:// address")
        if not host or parts.path or parts.query or parts.fragment or parts.username:
            raise ValueError("must be the service address only, like https://host:port")
        return value

    @property
    def jwt_issuer(self) -> str:
        return f"{self.supabase_url}/auth/v1"

    @property
    def jwks_url(self) -> str:
        return f"{self.jwt_issuer}/.well-known/jwks.json"

    @field_validator("cors_origins", mode="before")
    @classmethod
    def _split_origins(cls, value: object) -> object:
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        return value

    @field_validator("cors_origins")
    @classmethod
    def _no_wildcard(cls, value: list[str]) -> list[str]:
        if "*" in value:
            raise ValueError("list the exact web addresses; '*' is not allowed")
        return value

    @model_validator(mode="after")
    def _gemini_needs_a_key(self) -> "Settings":
        blank = self.gemini_api_key is None or not self.gemini_api_key.get_secret_value().strip()
        if "gemini" in (self.embedding_provider, self.answer_provider) and blank:
            raise ValueError("KB_GEMINI_API_KEY is required when a provider is set to gemini")
        return self

    @model_validator(mode="after")
    def _one_embedding_answer_fits_in_the_job(self) -> "Settings":
        if self.embedding_timeout_seconds + 30 > self.job_timeout_seconds:
            raise ValueError(
                "KB_EMBEDDING_TIMEOUT_SECONDS plus 30 must not exceed KB_JOB_TIMEOUT_SECONDS"
            )
        return self

    @model_validator(mode="after")
    def _conversion_fits_in_the_job(self) -> "Settings":
        if self.convert_timeout_seconds >= self.job_timeout_seconds:
            raise ValueError(
                "KB_CONVERT_TIMEOUT_SECONDS must be shorter than KB_JOB_TIMEOUT_SECONDS, "
                "or a hung conversion is cut off with the whole job and left running"
            )
        return self


class ConfigurationError(SystemExit):
    """Stops the server at startup with a message that names each setting at fault."""


@lru_cache
def get_settings() -> Settings:
    try:
        return Settings()  # the values come from the environment
    except ValidationError as problem:
        lines = [
            f"  KB_{'_'.join(str(part) for part in error['loc']).upper()}: {error['msg']}"
            for error in problem.errors()
        ]
        raise ConfigurationError("Cannot start. Fix these settings:\n" + "\n".join(lines)) from None
