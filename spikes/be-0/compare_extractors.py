"""How fast each library is, and how much text it gets, on the documents in data/."""

import json
import pathlib
import time

from chunking import chunk_pages, clean
from pdf_text import EXTRACTORS

report = []
for path in sorted(pathlib.Path("data").glob("*.pdf")):
    for name, extract in EXTRACTORS.items():
        started = time.perf_counter()
        pages = [clean(page) for page in extract(str(path))]
        seconds = time.perf_counter() - started
        text = "".join(pages)
        report.append(
            {
                "file": path.name,
                "library": name,
                "seconds": round(seconds, 2),
                "pages": len(pages),
                "pages_without_text": sum(len(p) < 20 for p in pages),
                "characters": len(text),
                "words": len(text.split()),
                "longest_word": max((len(w) for w in text.split()), default=0),
                "chunks": len(chunk_pages(pages)),
            }
        )
        pathlib.Path("results", f"{path.stem}.{name}.txt").write_text(
            "\n\f\n".join(pages), encoding="utf-8"
        )
        print(json.dumps(report[-1]))
pathlib.Path("results", "extractors.json").write_text(json.dumps(report, indent=2))
