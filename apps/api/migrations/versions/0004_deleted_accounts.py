"""A short memory of deleted accounts (BE-9).

A person's sign-in token stays valid for a while after they delete their account. Without this, the
next request with that token would quietly make a new, empty profile. For an hour after the
deletion such requests are refused instead.

Revision ID: 0004
Revises: 0003
"""

from alembic import op

revision = "0004"
down_revision = "0003"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute(
        """
        CREATE TABLE deleted_accounts (
          user_id uuid PRIMARY KEY,
          deleted_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    op.execute("ALTER TABLE deleted_accounts ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE deleted_accounts FORCE ROW LEVEL SECURITY")
    op.execute(
        "CREATE POLICY deleted_accounts_owner ON deleted_accounts "
        "USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id())"
    )


def downgrade() -> None:
    op.execute("DROP TABLE deleted_accounts")
