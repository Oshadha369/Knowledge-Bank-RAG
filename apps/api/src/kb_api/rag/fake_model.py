"""A stand-in answering model that needs no account. It answers by copying the sentence that
shares the most words with the question out of the best passage and citing it, and says "not
found" when almost nothing is shared. It knows no meanings: it exists so the whole pipeline can be
tested, and so evaluation can run, without Google."""

import re
from collections.abc import AsyncIterator

from kb_api.rag.prompt import NOT_FOUND
from kb_api.rag.words import STOP, WORDS

PASSAGE = re.compile(r'<passage number="(\d+)">\n(.*?)\n</passage>', re.DOTALL)
MIN_SHARED = 2


def _content_words(text: str) -> set[str]:
    return {w for w in WORDS.findall(text.lower()) if w not in STOP and len(w) > 2}


class FakeAnswerModel:
    name = "fake-extractive"

    async def stream(self, system: str, prompt: str) -> AsyncIterator[str]:
        for word in self._answer(prompt).split(" "):
            yield word + " "

    async def complete(self, system: str, prompt: str) -> str:
        # The rewrite prompt ends with the last question: keep it as it is.
        return prompt.rsplit("Last question:", 1)[-1].strip()

    def _answer(self, prompt: str) -> str:
        question = prompt.rsplit("Question:", 1)[-1]
        wanted = _content_words(question)
        best: tuple[int, str, str] = (0, "", "")
        for number, text in PASSAGE.findall(prompt):
            for sentence in re.split(r"(?<=[.!?])\s+|\n+", text):
                shared = len(wanted & _content_words(sentence))
                if shared > best[0]:
                    best = (shared, number, sentence.strip())
        if not wanted or best[0] < min(MIN_SHARED, len(wanted)):
            return NOT_FOUND
        return f"{best[2]} [{best[1]}]"
