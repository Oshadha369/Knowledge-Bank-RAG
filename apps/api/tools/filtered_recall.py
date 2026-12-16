"""Q-16: does a search limited to one person still find the right passages?

HNSW finds the nearest vectors of the whole table first and filters afterwards, so a person who owns
a small share of the rows can get fewer results, or worse ones, than exist. This measures it:
recall@10 against an exact scan, and time per search, for several settings.

    uv run python tools/filtered_recall.py [people] [chunks_per_person]

Needs the database from `docker compose up -d db`. Makes a database of its own and drops it.
"""

import asyncio
import math
import os
import random
import secrets
import statistics
import sys
import time
from pathlib import Path

import asyncpg
from pgvector.asyncpg import register_vector

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT), str(ROOT / "src")]  # the test helpers and the server code
ADMIN = os.environ.get(
    "KB_TEST_ADMIN_URL", "postgresql://postgres:local-only@127.0.0.1:15432/postgres"
)
PEOPLE = int(sys.argv[1]) if len(sys.argv) > 1 else 100
PER_PERSON = int(sys.argv[2]) if len(sys.argv) > 2 else 1000
QUERIES_PER_PERSON = 5
K = 10
SETTINGS = {
    "default (ef_search 40)": {},
    "ef_search 100": {"hnsw.ef_search": "100"},
    "ef_search 200": {"hnsw.ef_search": "200"},
    "iterative relaxed_order": {"hnsw.iterative_scan": "relaxed_order"},
    "iterative relaxed_order, ef_search 100": {
        "hnsw.iterative_scan": "relaxed_order",
        "hnsw.ef_search": "100",
    },
}
SEARCH = "SELECT id FROM document_chunks WHERE user_id = $1 ORDER BY embedding <=> $2 LIMIT $3"


Vector = list[float]


def unit(values: Vector) -> Vector:
    length = math.sqrt(sum(v * v for v in values))
    return [v / length for v in values]


def noisy(base: Vector, scale: float, rng: random.Random) -> Vector:
    return unit([v + rng.gauss(0, scale) for v in base])


async def build(db: asyncpg.Connection, rng: random.Random) -> list[tuple[object, list[Vector]]]:
    """People with clustered text: each person's chunks sit around a few topics, like real books."""
    people = []
    for _ in range(PEOPLE):
        person = await db.fetchval(
            "INSERT INTO profiles (id) VALUES (gen_random_uuid()) RETURNING id"
        )
        shelf = await db.fetchval(
            "INSERT INTO shelves (user_id, name, color, icon, position) VALUES ($1,'s','red','book',0) RETURNING id",
            person,
        )
        doc = await db.fetchval(
            "INSERT INTO documents (user_id, shelf_id, name, original_filename, mime_type, size_bytes, storage_key, status) "
            "VALUES ($1,$2,'d','d.pdf','application/pdf',1,$3,'ready') RETURNING id",
            person,
            shelf,
            secrets.token_hex(8),
        )
        topics = [[rng.gauss(0, 1) for _ in range(768)] for _ in range(8)]
        vectors = [noisy(rng.choice(topics), 0.7, rng) for _ in range(PER_PERSON)]
        await db.copy_records_to_table(
            "document_chunks",
            columns=[
                "user_id",
                "document_id",
                "chunk_index",
                "content",
                "page_start",
                "page_end",
                "embedding",
                "embedding_model",
            ],
            records=[
                (person, doc, i, f"chunk {i}", 1, 1, vectors[i], "synthetic")
                for i in range(PER_PERSON)
            ],
        )
        people.append((person, vectors))
    return people


async def main() -> None:
    name = f"kb_recall_{secrets.token_hex(3)}"
    role = f"kb_app_{name[-6:]}"
    admin = await asyncpg.connect(ADMIN)
    await admin.execute(f"CREATE DATABASE {name}")
    await admin.close()
    url = ADMIN.rsplit("/", 1)[0] + "/" + name
    try:
        from tests.db.conftest import Database, migrate  # the same migrations the server uses

        owner = await asyncpg.connect(ADMIN)
        await owner.execute(f"CREATE ROLE {role} NOLOGIN")
        await owner.close()
        await asyncio.to_thread(migrate, Database(name, role, url, url), "head")
        db = await asyncpg.connect(url)
        await register_vector(db)
        rng = random.Random(7)
        started = time.perf_counter()
        # Load first, index after: building the index once is much faster than row by row.
        await db.execute("DROP INDEX chunks_embedding_hnsw")
        people = await build(db, rng)
        print(
            f"loaded {PEOPLE * PER_PERSON:,} chunks for {PEOPLE} people in {time.perf_counter() - started:.0f}s"
        )
        started = time.perf_counter()
        await db.execute(
            "CREATE INDEX chunks_embedding_hnsw ON document_chunks USING hnsw (embedding vector_cosine_ops)"
        )
        print(f"built the HNSW index in {time.perf_counter() - started:.0f}s")
        await db.execute("ANALYZE document_chunks")

        queries = []
        for person, vectors in people:
            for _ in range(QUERIES_PER_PERSON):
                queries.append((person, noisy(rng.choice(vectors), 0.3, rng)))

        exact = {}
        await db.execute("SET enable_indexscan = off; SET enable_bitmapscan = off")
        for index, (person, query) in enumerate(queries):
            exact[index] = {row["id"] for row in await db.fetch(SEARCH, person, query, K)}
        await db.execute("RESET enable_indexscan; RESET enable_bitmapscan")

        async def table(title: str) -> None:
            print(f"\n{title}")
            print(f"{'setting':44} {'recall@10':>9} {'full 10':>8} {'median ms':>10}")
            for label, values in SETTINGS.items():
                await db.execute("RESET ALL")
                for key, value in values.items():
                    await db.execute(f"SET {key} = '{value}'")
                hits, full, times = 0, 0, []
                for index, (person, query) in enumerate(queries):
                    begin = time.perf_counter()
                    rows = await db.fetch(SEARCH, person, query, K)
                    times.append((time.perf_counter() - begin) * 1000)
                    found = {row["id"] for row in rows}
                    hits += len(found & exact[index])
                    full += len(found) == K
                total = len(queries) * K
                print(
                    f"{label:44} {hits / total:>9.1%} {full / len(queries):>8.1%} {statistics.median(times):>10.1f}"
                )

        await table("With the planner free to choose (the index on user_id exists)")
        await db.execute("DROP INDEX chunks_user_idx")
        await db.execute("ANALYZE document_chunks")
        await table("With only the vector index to use (no index on user_id)")
        await db.close()
    finally:
        admin = await asyncpg.connect(ADMIN)
        await admin.execute(f"DROP DATABASE IF EXISTS {name} WITH (FORCE)")
        await admin.execute(f"DROP ROLE IF EXISTS {role}")
        await admin.close()


asyncio.run(main())
