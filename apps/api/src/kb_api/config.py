"""Settings, read once at startup from KB_ environment variables."""

from functools import lru_cache
from typing import Annotated, Literal
from urllib.parse import urlsplit

from pydantic import Field, PostgresDsn, SecretStr, ValidationError, field_validator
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
    # Where the request counters live (Valkey).
    valkey_url: SecretStr
    # Requests one person (or one address, before sign-in) may make in a minute.
    rate_limit_per_minute: int = Field(default=60, ge=1, le=10_000)
    # The role the server signs in as. The migrations give it its rights.
    app_role: str = Field(default="kb_app", pattern=r"^[a-z_][a-z0-9_]{0,62}$")
    cors_origins: Annotated[list[str], NoDecode] = Field(
        default_factory=lambda: ["http://localhost:3000"]
    )
    log_level: Literal["debug", "info", "warning", "error"] = "info"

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
