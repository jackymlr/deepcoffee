from __future__ import annotations

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_member
from app.core.config import Settings, get_settings
from app.core.db import get_session
from app.core.security import AuthenticatedUser, get_current_user
from app.repositories.feedback import feedback_repository
from app.schemas.feedback import FeedbackCreateRequest, FeedbackCreateResponse
from app.services.feedback_storage import upload_feedback_screenshot

router = APIRouter(prefix="/feedback", tags=["feedback"], dependencies=[Depends(require_member)])


@router.post("", response_model=FeedbackCreateResponse)
async def create_feedback(
    payload: FeedbackCreateRequest,
    user: AuthenticatedUser = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
    settings: Settings = Depends(get_settings),
) -> FeedbackCreateResponse:
    screenshot_url = await upload_feedback_screenshot(payload.screenshot, user_id=user.id, settings=settings)
    context = {}
    if payload.page_path:
        context["page_path"] = payload.page_path
    if payload.trace_id:
        context["trace_id"] = payload.trace_id
    feedback = await feedback_repository.create(
        session,
        user_id=user.id,
        type=payload.type,
        content=payload.content,
        screenshot_url=screenshot_url,
        context=context,
    )
    return FeedbackCreateResponse(feedback_id=feedback.id, status=feedback.status)
