"""Passages are saved when a book is read (BE-5), before they get their meaning vector (BE-6).

So the vector and the model that made it may be empty, but only together: a passage either has
both or neither.

Revision ID: 0002
Revises: 0001
"""

from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE document_chunks ALTER COLUMN embedding DROP NOT NULL")
    op.execute("ALTER TABLE document_chunks ALTER COLUMN embedding_model DROP NOT NULL")
    op.execute(
        "ALTER TABLE document_chunks ADD CONSTRAINT chunks_embedding_pair "
        "CHECK ((embedding IS NULL) = (embedding_model IS NULL))"
    )


def downgrade() -> None:
    # Passages that were never embedded cannot exist in the old shape. Their books must not stay
    # "ready" with no text: they become failed, and "Try again" reads them again.
    op.execute(
        "UPDATE documents SET status = 'failed', "
        "error_message = 'This book needs to be read again. Please press Try again.' "
        "WHERE status = 'ready' AND id IN "
        "(SELECT document_id FROM document_chunks WHERE embedding IS NULL)"
    )
    op.execute("DELETE FROM document_chunks WHERE embedding IS NULL")
    op.execute("ALTER TABLE document_chunks DROP CONSTRAINT chunks_embedding_pair")
    op.execute("ALTER TABLE document_chunks ALTER COLUMN embedding SET NOT NULL")
    op.execute("ALTER TABLE document_chunks ALTER COLUMN embedding_model SET NOT NULL")
