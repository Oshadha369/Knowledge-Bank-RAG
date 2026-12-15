from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel

router = APIRouter(tags=["Account"])


class Health(BaseModel):
    status: Literal["ok"]


@router.get("/health", operation_id="getHealth", summary="Public health check")
async def get_health() -> Health:
    return Health(status="ok")
