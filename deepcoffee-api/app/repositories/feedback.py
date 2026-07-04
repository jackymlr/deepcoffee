from __future__ import annotations

from typing import Any
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.tables import Feedback as FeedbackORM
from app.schemas.feedback import Feedback


class FeedbackRepository:
    async def _load(self, session: AsyncSession, feedback_id: str) -> FeedbackORM | None:
        result = await session.execute(select(FeedbackORM).where(FeedbackORM.id == feedback_id))
        return result.scalar_one_or_none()

    async def create(
        self,
        session: AsyncSession,
        *,
        user_id: str,
        type: str,
        content: str,
        screenshot_url: str | None,
        context: dict[str, Any],
    ) -> Feedback:
        feedback_id = f"fb_{uuid4().hex[:12]}"
        feedback = FeedbackORM(
            id=feedback_id,
            user_id=user_id,
            type=type,
            content=content,
            screenshot_url=screenshot_url,
            context=context,
            status="open",
        )
        session.add(feedback)
        await session.flush()
        loaded = await self._load(session, feedback_id)
        return Feedback.model_validate(loaded)

    async def list(
        self, session: AsyncSession, *, status: str | None = None, type: str | None = None
    ) -> list[Feedback]:
        conditions = []
        if status:
            conditions.append(FeedbackORM.status == status)
        if type:
            conditions.append(FeedbackORM.type == type)
        result = await session.execute(
            select(FeedbackORM).where(*conditions).order_by(FeedbackORM.created_at.desc())
        )
        return [Feedback.model_validate(row) for row in result.scalars().all()]

    async def get(self, session: AsyncSession, feedback_id: str) -> Feedback | None:
        row = await self._load(session, feedback_id)
        return Feedback.model_validate(row) if row else None

    async def update_status(
        self, session: AsyncSession, feedback_id: str, *, status: str, admin_note: str | None = None
    ) -> Feedback | None:
        row = await self._load(session, feedback_id)
        if row is None:
            return None
        row.status = status
        if admin_note is not None:
            row.admin_note = admin_note
        await session.flush()
        refreshed = await self._load(session, feedback_id)
        return Feedback.model_validate(refreshed)


feedback_repository = FeedbackRepository()
