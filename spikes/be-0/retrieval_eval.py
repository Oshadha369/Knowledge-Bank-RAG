"""Strict retrieval check: a hit means a retrieved passage contains the words that answer the question.

Query embeddings come from the local cache, so this costs no quota after run.py has run once.
"""

import asyncio
import json
import pathlib

import gemini
from db import connect
from run import ask


def has(rows, needle: str) -> bool:
    return any(needle in " ".join(r["text"].split()) for r in rows)


async def main() -> None:
    db, api = await connect(), gemini.client()
    cases = [c for c in json.loads(pathlib.Path("questions.json").read_text()) if c["needle"]]
    table = {}
    for top in (3, 6, 10):
        row = {"keyword": 0, "vector": 0, "fused": 0}
        missed = []
        for case in cases:
            got = await ask(db, api, case["q"], generate=False, top=top)
            for how in row:
                row[how] += has(got[how], case["needle"])
            if not has(got["fused"], case["needle"]):
                missed.append(case["needle"])
        table[top] = {**row, "of": len(cases), "fused_missed": missed}
        print(top, table[top], flush=True)
    pathlib.Path("results", "retrieval-strict.json").write_text(json.dumps(table, indent=2))


asyncio.run(main())
