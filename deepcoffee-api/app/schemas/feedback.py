from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

FeedbackType = Literal["general", "bug"]
FeedbackStatus = Literal["open", "resolved", "ignored"]


class FeedbackCreateRequest(BaseModel):
    type: FeedbackType
    content: str = Field(min_length=1, max_length=2000)
    # data URL base64，约 8MB 上限（对应 ~6MB 原图），避免无界大请求体拖垮进程/图床。
    screenshot: str | None = Field(default=None, max_length=8_000_000)
    page_path: str | None = Field(default=None, max_length=200)
    trace_id: str | None = Field(default=None, max_length=120)


class FeedbackUpdateRequest(BaseModel):
    admin_note: str | None = Field(default=None, max_length=1000)


class Feedback(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    user_id: str
    type: FeedbackType
    content: str
    screenshot_url: str | None = None
    context: dict[str, Any]
    status: FeedbackStatus
    admin_note: str | None = None
    created_at: datetime
    updated_at: datetime


class FeedbackCreateResponse(BaseModel):
    feedback_id: str
    status: FeedbackStatus
