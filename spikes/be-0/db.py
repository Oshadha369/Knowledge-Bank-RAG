"""The two searches, over one table. Every query is limited to one user."""

import os
import uuid

import asyncpg
from pgvector.asyncpg import register_vector

DSN = os.environ.get("BE0_DSN", "postgresql://postgres@127.0.0.1:15433/postgres")

SCHEMA = """
CREATE EXTENSION IF NOT EXISTS vector;
DROP TABLE IF EXISTS chunks;
CREATE TABLE chunks (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  document_id uuid NOT NULL,
  document_name text NOT NULL,
  page int NOT NULL,
  text text NOT NULL,
  embedding vector(768),
  embedding_model text,
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', text)) STORED
);
CREATE INDEX ON chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX ON chunks USING gin (tsv);
"""

COLUMNS = "id, document_name, page, text"
SCOPE = "user_id = $1 AND ($2::uuid[] IS NULL OR document_id = ANY($2))"


async def connect() -> asyncpg.Connection:
    connection = await asyncpg.connect(DSN)
    await connection.execute("CREATE EXTENSION IF NOT EXISTS vector")
    await register_vector(connection)
    return connection


async def vector_search(
    db: asyncpg.Connection,
    user: uuid.UUID,
    embedding: list[float],
    documents: list[uuid.UUID] | None = None,
    limit: int = 20,
) -> list[asyncpg.Record]:
    return await db.fetch(
        f"SELECT {COLUMNS} FROM chunks WHERE {SCOPE} AND embedding IS NOT NULL "
        "ORDER BY embedding <=> $3 LIMIT $4",
        user,
        documents,
        embedding,
        limit,
    )


async def keyword_search(
    db: asyncpg.Connection,
    user: uuid.UUID,
    question: str,
    documents: list[uuid.UUID] | None = None,
    limit: int = 20,
    any_word: bool = True,
) -> list[asyncpg.Record]:
    # A whole question rarely matches with every word required, so by default any word counts.
    query = "plainto_tsquery('english', $3)::text"
    if any_word:
        query = f"replace({query}, '&', '|')"
    return await db.fetch(
        f"SELECT {COLUMNS} FROM chunks, (SELECT ({query})::tsquery AS q) AS search "
        f"WHERE {SCOPE} AND tsv @@ q ORDER BY ts_rank_cd(tsv, q) DESC LIMIT $4",
        user,
        documents,
        question,
        limit,
    )
