"""One short question to each model: does it answer, and how fast."""

import asyncio
import time

import gemini

MODELS = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite"]


async def main() -> None:
    api = gemini.client()
    for model in MODELS:
        gemini.ANSWER_MODEL = model
        started = time.perf_counter()
        try:
            first = None
            async for part in gemini.answer(api, "How long is a card valid?", ["A card is valid for three years."]):
                if part.text and first is None:
                    first = time.perf_counter() - started
            print(model, "first word", round(first or -1, 1), "s, total", round(time.perf_counter() - started, 1), "s", flush=True)
        except Exception as error:
            print(model, "failed after", round(time.perf_counter() - started, 1), "s:", type(error).__name__, str(error)[:120], flush=True)


asyncio.run(main())
