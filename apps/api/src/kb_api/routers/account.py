from fastapi import APIRouter, Request, Response

from kb_api.account import service
from kb_api.account.schemas import AccountDelete, DataExport, Profile, ProfileUpdate
from kb_api.account.supabase_admin import AuthAdmin
from kb_api.auth.dependencies import CurrentUser, UserDb
from kb_api.library.dependencies import AppSettings, Storage

router = APIRouter(tags=["Account"])


DELETES_PER_MINUTE = 3
EXPORTS_PER_MINUTE = 3
NO_STORE = {"Cache-Control": "no-store"}  # a person's own data is never kept by a cache


@router.get("/me", operation_id="getMe", summary="Current profile and usage")
async def get_me(
    db: UserDb, who: CurrentUser, settings: AppSettings, response: Response
) -> Profile:
    response.headers.update(NO_STORE)
    return await service.get_profile(db, who, settings)


@router.patch("/me", operation_id="updateMe", summary="Update the display name")
async def update_me(
    db: UserDb, who: CurrentUser, settings: AppSettings, body: ProfileUpdate
) -> Profile:
    return await service.update_profile(db, who, settings, body)


@router.delete(
    "/me",
    operation_id="deleteMe",
    summary="Delete the account and all data",
    status_code=204,
    response_class=Response,
)
async def delete_me(
    request: Request, who: CurrentUser, store: Storage, body: AccountDelete
) -> Response:
    del body  # only its shape matters: the person had to type DELETE
    # Each try makes a call to Supabase: a few a minute is plenty.
    await request.app.state.auth.limiter.hit(f"delete-account:{who.user_id}", DELETES_PER_MINUTE)
    admin: AuthAdmin = request.app.state.auth_admin
    await service.delete_account(request.app.state.database, who, store, admin)
    return Response(status_code=204)


@router.get(
    "/me/export", operation_id="exportMyData", summary="Download all of the user's data (NFR-004)"
)
async def export_my_data(
    request: Request, db: UserDb, who: CurrentUser, settings: AppSettings, response: Response
) -> DataExport:
    # A whole library in one answer: a few a minute is plenty, and it keeps one person from
    # holding many database connections at once.
    await request.app.state.auth.limiter.hit(f"export:{who.user_id}", EXPORTS_PER_MINUTE)
    response.headers.update(NO_STORE)
    return await service.export_data(db, who, settings)
