"""A transaction the server forgot about is ended by the database (BE-8).

The chat code opens short transactions on purpose and never holds one while a model writes. If a
bug or a crash ever left one open, it would hold a connection and its locks until the pool ran
dry. Setting the limit on the role covers every connection the server makes, including through a
connection pooler (which a per-connection setting does not).

Revision ID: 0003
Revises: 0002
"""

import re

from alembic import context, op

revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None

LIMIT = "60s"


def _role() -> str:
    role = str(context.config.attributes["app_role"])
    if not re.fullmatch(r"[a-z_][a-z0-9_]{0,62}", role):
        raise ValueError("app_role must be a plain lower-case name")
    return role


def upgrade() -> None:
    op.execute(f"ALTER ROLE {_role()} SET idle_in_transaction_session_timeout = '{LIMIT}'")


def downgrade() -> None:
    op.execute(f"ALTER ROLE {_role()} RESET idle_in_transaction_session_timeout")
