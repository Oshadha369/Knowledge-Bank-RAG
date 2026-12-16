"""Settings, read once at startup from KB_ environment variables."""

from functools import lru_cache
from typing import Annotated, Literal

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
