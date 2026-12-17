"""The one thing the pipeline knows about the answering model."""

from collections.abc import AsyncIterator
from typing import Protocol


class AnswerModel(Protocol):
    name: str

    def stream(self, system: str, prompt: str) -> AsyncIterator[str]:
        """The answer, a piece at a time. Raises ProviderBusy or ProviderRejected."""
        ...

    async def complete(self, system: str, prompt: str) -> str:
        """A short answer in one piece (used to rewrite a question)."""
