"""The first schema: tables, indexes, row-level security and the application role's rights.

Revision ID: 0001
Revises:
"""

import re

from alembic import context, op

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None

# Tables with their own user_id column: a person sees and changes only rows that carry their id.
OWNED = (
    "shelves",
    "documents",
    "document_chunks",
    "highlights",
    "bookmarks",
    "notes",
    "reading_states",
    "chats",
    "usage_events",
)
ALL_TABLES = (
    "profiles",
    *OWNED,
    "ingestion_jobs",
    "messages",
    "message_mentions",
)
# Dropped in this order: children before parents.
DROP_ORDER = (
    "message_mentions",
    "messages",
    "chats",
    "reading_states",
    "notes",
    "bookmarks",
    "highlights",
    "document_chunks",
    "ingestion_jobs",
    "documents",
    "shelves",
    "usage_events",
    "profiles",
)
ENUMS = {
    "document_status": ("uploading", "processing", "ready", "failed"),
    "job_status": ("queued", "running", "succeeded", "failed"),
    "message_role": ("user", "assistant"),
    "zoom_mode": ("fit_width", "custom"),
    "usage_kind": ("chat", "embed", "upload"),
}

TABLES = """
CREATE TABLE profiles (
  id uuid PRIMARY KEY,
  display_name text,
  storage_used_bytes bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_storage_not_negative CHECK (storage_used_bytes >= 0)
);

CREATE TABLE shelves (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  name text NOT NULL,
  color text NOT NULL,
  icon text NOT NULL,
  position integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT shelves_id_user_key UNIQUE (id, user_id),
  CONSTRAINT shelves_name_length CHECK (char_length(name) BETWEEN 1 AND 80),
  CONSTRAINT shelves_position_not_negative CHECK (position >= 0)
);
CREATE UNIQUE INDEX shelves_user_name_key ON shelves (user_id, lower(name));
CREATE INDEX shelves_user_position_idx ON shelves (user_id, position);

CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  shelf_id uuid NOT NULL,
  name text NOT NULL,
  original_filename text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL,
  storage_key text NOT NULL,
  pdf_storage_key text,
  page_count integer,
  status document_status NOT NULL DEFAULT 'uploading',
  error_message text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT documents_id_user_key UNIQUE (id, user_id),
  CONSTRAINT documents_shelf_owner_fkey FOREIGN KEY (shelf_id, user_id)
    REFERENCES shelves (id, user_id) ON DELETE CASCADE,
  CONSTRAINT documents_name_length CHECK (char_length(name) BETWEEN 1 AND 200),
  CONSTRAINT documents_size_positive CHECK (size_bytes > 0),
  CONSTRAINT documents_pages_positive CHECK (page_count IS NULL OR page_count > 0)
);
CREATE INDEX documents_shelf_idx ON documents (shelf_id, created_at DESC);
CREATE INDEX documents_user_created_idx ON documents (user_id, created_at DESC);

CREATE TABLE ingestion_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  status job_status NOT NULL DEFAULT 'queued',
  attempts smallint NOT NULL DEFAULT 0,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  CONSTRAINT jobs_attempts_range CHECK (attempts BETWEEN 0 AND 3)
);
CREATE INDEX jobs_document_idx ON ingestion_jobs (document_id);

CREATE TABLE document_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  chunk_index integer NOT NULL,
  content text NOT NULL,
  page_start integer NOT NULL,
  page_end integer NOT NULL,
  section_title text,
  embedding vector(768) NOT NULL,
  embedding_model text NOT NULL,
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED NOT NULL,
  CONSTRAINT chunks_document_owner_fkey FOREIGN KEY (document_id, user_id)
    REFERENCES documents (id, user_id) ON DELETE CASCADE,
  CONSTRAINT chunks_document_order_key UNIQUE (document_id, chunk_index),
  CONSTRAINT chunks_pages_valid CHECK (page_start >= 1 AND page_end >= page_start)
);
CREATE INDEX chunks_user_idx ON document_chunks (user_id);
CREATE INDEX chunks_embedding_hnsw ON document_chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX chunks_tsv_gin ON document_chunks USING gin (tsv);

CREATE TABLE highlights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  page integer NOT NULL,
  rects jsonb NOT NULL,
  color text NOT NULL,
  text_excerpt text,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT highlights_document_owner_fkey FOREIGN KEY (document_id, user_id)
    REFERENCES documents (id, user_id) ON DELETE CASCADE,
  CONSTRAINT highlights_page_positive CHECK (page >= 1),
  CONSTRAINT highlights_rects_not_empty
    CHECK (jsonb_typeof(rects) = 'array' AND jsonb_array_length(rects) >= 1)
);
CREATE INDEX highlights_document_page_idx ON highlights (document_id, page);

CREATE TABLE bookmarks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  page integer NOT NULL,
  label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bookmarks_document_owner_fkey FOREIGN KEY (document_id, user_id)
    REFERENCES documents (id, user_id) ON DELETE CASCADE,
  CONSTRAINT bookmarks_document_page_key UNIQUE (document_id, page),
  CONSTRAINT bookmarks_page_positive CHECK (page >= 1)
);

CREATE TABLE notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  document_id uuid,
  title text,
  content text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT notes_document_owner_fkey FOREIGN KEY (document_id, user_id)
    REFERENCES documents (id, user_id) ON DELETE CASCADE,
  CONSTRAINT notes_content_length CHECK (char_length(content) BETWEEN 1 AND 20000)
);
CREATE INDEX notes_user_created_idx ON notes (user_id, created_at DESC);
CREATE INDEX notes_document_idx ON notes (document_id);

CREATE TABLE reading_states (
  document_id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  last_page integer NOT NULL,
  zoom double precision NOT NULL,
  zoom_mode zoom_mode NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT reading_states_document_owner_fkey FOREIGN KEY (document_id, user_id)
    REFERENCES documents (id, user_id) ON DELETE CASCADE,
  CONSTRAINT reading_states_page_positive CHECK (last_page >= 1),
  CONSTRAINT reading_states_zoom_range CHECK (zoom BETWEEN 0.25 AND 5)
);

CREATE TABLE chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  title text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chats_title_length CHECK (char_length(title) BETWEEN 1 AND 120)
);
CREATE INDEX chats_user_updated_idx ON chats (user_id, updated_at DESC);

CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id uuid NOT NULL REFERENCES chats (id) ON DELETE CASCADE,
  role message_role NOT NULL,
  content text NOT NULL,
  citations jsonb,
  incomplete boolean NOT NULL DEFAULT false,
  tokens_in integer,
  tokens_out integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT messages_citations_array CHECK (citations IS NULL OR jsonb_typeof(citations) = 'array')
);
CREATE INDEX messages_chat_idx ON messages (chat_id, created_at);

CREATE TABLE message_mentions (
  message_id uuid NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  PRIMARY KEY (message_id, document_id)
);

CREATE TABLE usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES profiles (id) ON DELETE CASCADE,
  kind usage_kind NOT NULL,
  tokens_in integer,
  tokens_out integer,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX usage_user_day_idx ON usage_events (user_id, created_at);
"""

# A table that has no user_id of its own is checked through its parent. The parent's own policy
# applies inside the check, so a row can only be reached through a parent the person can see.
CHECKED_THROUGH_PARENT = {
    "ingestion_jobs": "EXISTS (SELECT 1 FROM documents d WHERE d.id = ingestion_jobs.document_id)",
    "messages": "EXISTS (SELECT 1 FROM chats c WHERE c.id = messages.chat_id)",
    "message_mentions": (
        "EXISTS (SELECT 1 FROM messages m WHERE m.id = message_mentions.message_id) "
        "AND EXISTS (SELECT 1 FROM documents d WHERE d.id = message_mentions.document_id)"
    ),
}


def _role() -> str:
    """The application role's name. Checked, because it goes into SQL as an identifier."""
    role = str(context.config.attributes["app_role"])
    if not re.fullmatch(r"[a-z_][a-z0-9_]{0,62}", role):
        raise ValueError("app_role must be a plain lower-case name")
    return role


def upgrade() -> None:
    role = _role()
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    for name, values in ENUMS.items():
        labels = ", ".join(f"'{value}'" for value in values)
        op.execute(f"CREATE TYPE {name} AS ENUM ({labels})")
    # Who is asking. The server sets app.user_id at the start of every transaction (see db/engine.py).
    # When it is not set, or empty, the result is NULL and every policy below matches nothing.
    op.execute(
        """
        CREATE FUNCTION app_user_id() RETURNS uuid LANGUAGE sql STABLE AS
        $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$
        """
    )
    # One statement at a time: the driver does not run several in one call. TABLES has no ";" inside text.
    for statement in (part.strip() for part in TABLES.split(";")):
        if statement:
            op.execute(statement)

    for table in ALL_TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        # FORCE: even the owner of the tables obeys the policies, so a migration or a script run as
        # the owner cannot read people's data by accident.
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
    op.execute(
        "CREATE POLICY profiles_owner ON profiles "
        "USING (id = app_user_id()) WITH CHECK (id = app_user_id())"
    )
    for table in OWNED:
        op.execute(
            f"CREATE POLICY {table}_owner ON {table} "
            "USING (user_id = app_user_id()) WITH CHECK (user_id = app_user_id())"
        )
    for table, rule in CHECKED_THROUGH_PARENT.items():
        op.execute(f"CREATE POLICY {table}_owner ON {table} USING ({rule}) WITH CHECK ({rule})")

    # The application role: it can read and write rows, and nothing else. Not a superuser, and it
    # does not bypass row-level security. A deployment may have created it already, with a login.
    op.execute(
        f"""
        DO $$ BEGIN
          IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '{role}') THEN
            CREATE ROLE {role} NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
          END IF;
        END $$
        """
    )
    op.execute(f"GRANT USAGE ON SCHEMA public TO {role}")
    op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {role}")
    # Tables added by later migrations get the same rights without repeating this.
    op.execute(
        f"ALTER DEFAULT PRIVILEGES IN SCHEMA public "
        f"GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO {role}"
    )


def downgrade() -> None:
    role = _role()
    op.execute(
        f"ALTER DEFAULT PRIVILEGES IN SCHEMA public "
        f"REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM {role}"
    )
    for table in DROP_ORDER:
        op.execute(f"DROP TABLE {table}")
    op.execute("DROP FUNCTION app_user_id()")
    for name in ENUMS:
        op.execute(f"DROP TYPE {name}")
    # The vector extension and the role stay: other databases and sessions may use them.
