"""Makes sure a person has a profile row, which every other table points at."""

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from kb_api.auth.tokens import Principal
from kb_api.errors import ApiError

# How long a token that is still valid is refused after its account was deleted: the length of a
# Supabase access token.
DELETED_FOR_MINUTES = 60

ACCOUNT_DELETED = ApiError(
    401, "account_deleted", "This account was deleted. Please sign in again to start a new one."
)


async def ensure_profile(session: AsyncSession, who: Principal) -> None:
    """Creates the profile on a person's first request. Does nothing if it already exists.

    Runs inside the person's own transaction, so the policy lets it write only their own row.
    Refused (401) for an hour after the person deleted their account: the token they signed in
    with may still be valid, and it must not bring the account back.

    One statement, one round trip: look for a recent deletion; if there is none, forget an old
    one and make the profile if it is missing. When there is a recent deletion nothing is written.
    """
    refused = await session.execute(
        text(
            """
            WITH recent AS (
              SELECT 1 FROM deleted_accounts
              WHERE user_id = :id AND deleted_at > now() - make_interval(mins => :minutes)
            ), cleared AS (
              DELETE FROM deleted_accounts
              WHERE user_id = :id AND NOT EXISTS (SELECT 1 FROM recent)
                AND deleted_at <= now() - make_interval(mins => :minutes)
            ), made AS (
              INSERT INTO profiles (id, display_name)
              SELECT CAST(:id AS uuid), CAST(:name AS text)
              WHERE NOT EXISTS (SELECT 1 FROM recent)
              ON CONFLICT (id) DO NOTHING
            )
            SELECT EXISTS (SELECT 1 FROM recent)
            """
        ),
        {"id": who.user_id, "minutes": DELETED_FOR_MINUTES, "name": who.display_name},
    )
    if refused.scalar_one():
        raise ACCOUNT_DELETED
