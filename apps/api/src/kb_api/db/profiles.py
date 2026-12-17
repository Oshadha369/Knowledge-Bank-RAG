"""Makes sure a person has a profile row, which every other table points at."""

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from kb_api.auth.tokens import Principal


async def ensure_profile(session: AsyncSession, who: Principal) -> None:
    """Creates the profile on a person's first request. Does nothing if it already exists.

    Runs inside the person's own transaction, so the policy lets it write only their own row.
    """
    await session.execute(
        text(
            "INSERT INTO profiles (id, display_name) VALUES (:id, :name) "
            "ON CONFLICT (id) DO NOTHING"
        ),
        {"id": who.user_id, "name": who.display_name},
    )
