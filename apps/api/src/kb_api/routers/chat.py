from uuid import UUID

from fastapi import APIRouter, Request, Response
from fastapi.responses import StreamingResponse

from kb_api.auth.dependencies import CurrentUser, UserDb
from kb_api.auth.tokens import Principal
from kb_api.chat import asking, chats
from kb_api.chat.generation import MAX_AT_ONCE, Generations, stream_answer
from kb_api.chat.schemas import (
    Chat,
    ChatCreate,
    ChatPage,
    ChatUpdate,
    MessageCreate,
    MessagePage,
)
from kb_api.errors import ApiError
from kb_api.library.dependencies import AppSettings, Cursor, Limit
from kb_api.rag.service import RagService

router = APIRouter(tags=["Chat"])

STREAM_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",  # a proxy must not hold the words back
}
STREAM_RESPONSE: dict[int | str, dict[str, object]] = {
    200: {
        "description": "The answer as Server-Sent Events.",
        "content": {"text/event-stream": {"schema": {"type": "string"}}},
    }
}


TOO_MANY = ApiError(
    429,
    "rate_limited",
    "You're already waiting for a few answers. Please wait for one to finish.",
    headers={"Retry-After": "5"},
)


def _check_busy(request: Request, who: Principal) -> None:
    generations: Generations = request.app.state.generations
    if generations.count(who.user_id) >= MAX_AT_ONCE:
        raise TOO_MANY


def _stream(request: Request, question: asking.Question) -> StreamingResponse:
    state = request.app.state
    rag: RagService = state.rag
    generations: Generations = state.generations
    return StreamingResponse(
        stream_answer(question=question, factory=state.database, rag=rag, generations=generations),
        media_type="text/event-stream",
        headers=STREAM_HEADERS,
    )


@router.get("/chats", operation_id="listChats", summary="List chats, most recent first")
async def list_chats(db: UserDb, limit: Limit = 50, cursor: Cursor = None) -> ChatPage:
    return await chats.list_page(db, limit, cursor)


@router.post("/chats", operation_id="createChat", summary="Start a new chat", status_code=201)
async def create_chat(db: UserDb, body: ChatCreate = ChatCreate()) -> Chat:  # noqa: B008
    return await chats.create(db, body)


@router.patch("/chats/{chat_id}", operation_id="updateChat", summary="Rename a chat")
async def update_chat(db: UserDb, chat_id: UUID, body: ChatUpdate) -> Chat:
    return await chats.rename(db, chat_id, body)


@router.delete(
    "/chats/{chat_id}",
    operation_id="deleteChat",
    summary="Delete a chat and its messages",
    status_code=204,
    response_class=Response,
)
async def delete_chat(db: UserDb, chat_id: UUID) -> Response:
    await chats.delete_chat(db, chat_id)
    return Response(status_code=204)


@router.get(
    "/chats/{chat_id}/messages",
    operation_id="listMessages",
    summary="List the messages of a chat, oldest first",
)
async def list_messages(
    db: UserDb, chat_id: UUID, limit: Limit = 50, cursor: Cursor = None
) -> MessagePage:
    return await chats.messages_page(db, chat_id, limit, cursor)


@router.post(
    "/chats/{chat_id}/messages",
    operation_id="askQuestion",
    summary="Ask a question; the answer streams back",
    response_class=StreamingResponse,
    responses=STREAM_RESPONSE,
)
async def ask_question(
    request: Request,
    who: CurrentUser,
    settings: AppSettings,
    chat_id: UUID,
    body: MessageCreate,
) -> StreamingResponse:
    _check_busy(request, who)
    # Everything that can be refused (no such chat or book, over the daily limit) happens here,
    # before the stream starts, so it is an ordinary error and not an event.
    question = await asking.begin_question(
        request.app.state.database,
        who,
        chat_id,
        body,
        daily_limit=settings.daily_question_limit,
    )
    return _stream(request, question)


@router.post(
    "/chats/{chat_id}/messages/{message_id}/stop",
    operation_id="stopMessage",
    summary="Stop an answer that is being written",
    status_code=204,
    response_class=Response,
)
async def stop_message(
    request: Request, db: UserDb, who: CurrentUser, chat_id: UUID, message_id: UUID
) -> Response:
    await chats.get_row(db, chat_id)  # a chat that is not yours is "not found"
    generations: Generations = request.app.state.generations
    generations.stop(message_id, who.user_id, chat_id)  # nothing running is not an error
    return Response(status_code=204)


@router.post(
    "/chats/{chat_id}/messages/{message_id}/regenerate",
    operation_id="regenerateMessage",
    summary="Write the last answer again",
    response_class=StreamingResponse,
    responses=STREAM_RESPONSE,
)
async def regenerate_message(
    request: Request,
    who: CurrentUser,
    settings: AppSettings,
    chat_id: UUID,
    message_id: UUID,
) -> StreamingResponse:
    _check_busy(request, who)
    question = await asking.begin_regeneration(
        request.app.state.database,
        who,
        chat_id,
        message_id,
        daily_limit=settings.daily_question_limit,
    )
    return _stream(request, question)
