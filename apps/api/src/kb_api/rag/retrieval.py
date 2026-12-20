"""Finding the passages that may answer a question: meaning search (the main signal) and word
search (a second one), fused by rank (DESIGN.md P-11, D-58).

Runs inside the person's own database session, so row-level security already limits every query to
their books; the scope below narrows it further, and the result is checked against it again.
"""

from collections.abc import Hashable, Sequence
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from sqlalchemy import Row, text
from sqlalchemy.ext.asyncio import AsyncSession

from kb_api.rag.types import Passage
from kb_api.rag.words import STOP, WORDS

MAX_QUERY_WORDS = 20
MEANING_WEIGHT = 1.0  # meaning search is the main signal
# Word search is a weak second signal: it missed most natural questions in BE-0, and on real books
# (DESIGN.md D-68) the right page ranked best when its weight was 0.0 to 0.2, worse at 0.5.
WORD_WEIGHT = 0.2
RRF_K = 60

_COLUMNS = (
    "c.id AS chunk_id, c.document_id, d.shelf_id, d.name AS document_name, "
    "c.page_start AS page, "
    "c.content AS text"
)
_FROM = (
    "FROM document_chunks c JOIN documents d ON d.id = c.document_id "
    "WHERE d.status = 'ready' {scope}"
)


@dataclass(frozen=True)
class Scope:
    """Which books may be searched: the mentioned ones, else one shelf, else the whole library."""

    document_ids: tuple[UUID, ...] = ()
    shelf_id: UUID | None = None

    def sql(self) -> tuple[str, dict[str, object]]:
        if self.document_ids:
            return "AND c.document_id = ANY(:documents)", {"documents": list(self.document_ids)}
        if self.shelf_id is not None:
            return "AND d.shelf_id = :shelf", {"shelf": self.shelf_id}
        return "", {}

    def allows(self, document_id: UUID, shelf_id: UUID) -> bool:
        if self.document_ids:
            return document_id in self.document_ids
        return self.shelf_id is None or shelf_id == self.shelf_id


def fuse(rankings: Sequence[tuple[float, Sequence[Hashable]]]) -> list[Hashable]:
    """Weighted reciprocal rank fusion: each list adds weight / (k + position) to its items."""
    scores: dict[Hashable, float] = {}
    for weight, ranking in rankings:
        for position, item in enumerate(ranking, start=1):
            scores[item] = scores.get(item, 0.0) + weight / (RRF_K + position)
    return sorted(scores, key=lambda item: -scores[item])


def or_query(question: str) -> str | None:
    """A text-search query that matches any of the question's words, built only from letters and
    digits so nothing in a question can act as query syntax."""
    words = [w for w in WORDS.findall(question.lower()) if w not in STOP and len(w) > 2]
    unique = list(dict.fromkeys(words))[:MAX_QUERY_WORDS]
    return " | ".join(unique) if unique else None


async def retrieve(
    db: AsyncSession,
    *,
    question: str,
    query_vector: list[float],
    model: str,
    scope: Scope,
    candidates: int,
    limit: int,
) -> list[Passage]:
    """Up to `limit` passages, best first. Only books that are ready, and only passages embedded
    by `model` (vectors of different models do not mix; a re-embed may be half done)."""
    scope_sql, scope_params = scope.sql()
    # D-50: with the vector index in use, an exact-enough search for a person with few rows.
    await db.execute(text("SELECT set_config('hnsw.ef_search', '100', true)"))
    await db.execute(text("SELECT set_config('hnsw.iterative_scan', 'relaxed_order', true)"))
    by_meaning = (
        await db.execute(
            # nosemgrep: avoid-sqlalchemy-text (fixed fragments only; values are bound)
            text(
                f"SELECT {_COLUMNS} " + _FROM.format(scope=scope_sql) + " "
                "AND c.embedding IS NOT NULL AND c.embedding_model = :model "
                "ORDER BY c.embedding <=> CAST(:vector AS vector) LIMIT :n"
            ),
            {
                **scope_params,
                "model": model,
                "vector": "[" + ",".join(repr(float(x)) for x in query_vector) + "]",
                "n": candidates,
            },
        )
    ).all()
    by_words: list[Row[Any]] = []
    tsquery = or_query(question)
    if tsquery is not None:
        by_words = list(
            (
                await db.execute(
                    # nosemgrep: avoid-sqlalchemy-text (fixed fragments only; values are bound)
                    text(
                        f"SELECT {_COLUMNS} " + _FROM.format(scope=scope_sql) + " "
                        "AND c.tsv @@ to_tsquery('english', :tsq) "
                        "ORDER BY ts_rank_cd(c.tsv, to_tsquery('english', :tsq)) DESC LIMIT :n"
                    ),
                    {**scope_params, "tsq": tsquery, "n": candidates},
                )
            ).all()
        )
    rows = {row.chunk_id: row for row in [*by_words, *by_meaning]}
    order = fuse(
        [
            (MEANING_WEIGHT, [row.chunk_id for row in by_meaning]),
            (WORD_WEIGHT, [row.chunk_id for row in by_words]),
        ]
    )
    passages: list[Passage] = []
    for chunk_id in order:
        row = rows[chunk_id]
        if not scope.allows(row.document_id, row.shelf_id):  # never trust the query alone
            continue
        passages.append(
            Passage(row.chunk_id, row.document_id, row.document_name, row.page, row.text)
        )
        if len(passages) == limit:
            break
    return passages
