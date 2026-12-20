"""Builds the answering model and the whole pipeline from the settings."""

import logging

from kb_api.config import Settings
from kb_api.embeddings import EmbeddingProvider
from kb_api.modelusage.recorder import UsageRecorder
from kb_api.rag.fake_model import FakeAnswerModel
from kb_api.rag.gemini_model import GeminiAnswerModel
from kb_api.rag.model import AnswerModel
from kb_api.rag.service import RagLimits, RagService

log = logging.getLogger("kb_api.rag")


def make_answer_model(settings: Settings, usage: UsageRecorder | None = None) -> AnswerModel:
    if settings.answer_provider == "fake":
        log.warning("answers use the FAKE model: they only copy sentences out of passages")
        return FakeAnswerModel()
    if settings.gemini_api_key is None:  # the settings refuse to start without it
        raise ValueError("KB_GEMINI_API_KEY is not set")
    return GeminiAnswerModel(
        settings.gemini_api_key.get_secret_value(),
        settings.answer_model,
        timeout=settings.answer_timeout_seconds,
        usage=usage,
    )


def make_rag_service(
    settings: Settings, embedder: EmbeddingProvider, usage: UsageRecorder | None = None
) -> RagService:
    return RagService(
        embedder,
        make_answer_model(settings, usage),
        RagLimits(
            candidates=settings.retrieval_candidates,
            passages=settings.retrieval_passages,
        ),
    )
