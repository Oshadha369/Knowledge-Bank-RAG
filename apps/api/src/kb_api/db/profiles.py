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
    """
    recent = await session.execute(
        text(
            "SELECT 1 FROM deleted_accounts WHERE user_id = :id "
            "AND deleted_at > now() - make_interval(mins => :minutes)"
        ),
        {"id": who.user_id, "minutes": DELETED_FOR_MINUTES},
    )
    if recent.first() is not None:
        raise ACCOUNT_DELETED
    await session.execute(
        text("DELETE FROM deleted_accounts WHERE user_id = :id"), {"id": who.user_id}
    )
    await session.execute(
        text(
            "INSERT INTO profiles (id, display_name) VALUES (:id, :name) "
            "ON CONFLICT (id) DO NOTHING"
        ),
        {"id": who.user_id, "name": who.display_name},
    )
