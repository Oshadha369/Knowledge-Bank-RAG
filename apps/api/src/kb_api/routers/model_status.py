import asyncio
from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter, Request, Response

from kb_api.auth.dependencies import CurrentUser
from kb_api.library.dependencies import AppSettings
from kb_api.modelusage.recorder import UNREADABLE as NOTHING_READ
from kb_api.modelusage.recorder import UsageRecorder
from kb_api.modelusage.status import ModelStatusReport, build_status

router = APIRouter(tags=["Account"])

# The same for everyone and cheap to read: a short private cache keeps a busy page from asking.
CACHE = {"Cache-Control": "private, max-age=10"}


@router.get(
    "/model-status",
    operation_id="getModelStatus",
    summary="How much of the AI models' allowance the app has used",
)
async def get_model_status(
    request: Request, who: CurrentUser, settings: AppSettings, response: Response
) -> ModelStatusReport:
    del who  # any signed-in person may see it: it holds nothing about anyone
    response.headers.update(CACHE)
    recorder: UsageRecorder | None = getattr(request.app.state, "model_usage", None)
    now = datetime.now(UTC)
    wanted: list[tuple[str, Literal["embeddings", "answers"], str]] = [
        (settings.embedding_model, "embeddings", settings.embedding_provider),
        (settings.answer_model, "answers", settings.answer_provider),
    ]
    models = []
    for name, purpose, provider in wanted:
        kind: Literal["gemini", "fake"] = "gemini" if provider == "gemini" else "fake"
        raw = NOTHING_READ if recorder is None else await asyncio.to_thread(recorder.read, name)
        models.append(build_status(model=name, purpose=purpose, provider=kind, raw=raw, now=now))
    return ModelStatusReport(generated_at=now, models=models)
