"""把用户反馈的截图上传到 Supabase Storage 公开桶，返回公开 URL。

与 image_storage.py 的聊天图片同一套直传逻辑，独立成桶（feedback-images）避免和聊天图混在一起。
未配 Supabase / 上传失败 → 返回 None，不阻断反馈提交。
"""

from __future__ import annotations

import base64
import logging
import re
from uuid import uuid4

import httpx

from app.core.config import Settings

logger = logging.getLogger(__name__)

BUCKET = "feedback-images"
_EXT = {"image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif"}
_DATA_URL_RE = re.compile(r"^data:([^;]+);base64,(.+)$", re.DOTALL)


def _decode(data_url: str) -> tuple[bytes, str] | None:
    m = _DATA_URL_RE.match(data_url)
    if not m:
        return None
    mime = m.group(1).lower()
    try:
        return base64.b64decode(m.group(2)), mime
    except (ValueError, TypeError):
        return None


async def upload_feedback_screenshot(
    data_url: str | None, *, user_id: str, settings: Settings
) -> str | None:
    if not data_url:
        return None
    base = (settings.supabase_url or "").rstrip("/")
    key = settings.supabase_secret_key
    if not base or not key:
        return None
    decoded = _decode(data_url)
    if decoded is None:
        return None
    raw, mime = decoded
    path = f"{user_id}/{uuid4().hex}.{_EXT.get(mime, 'jpg')}"
    try:
        async with httpx.AsyncClient(timeout=20, trust_env=False) as client:
            resp = await client.post(
                f"{base}/storage/v1/object/{BUCKET}/{path}",
                content=raw,
                headers={
                    "apikey": key,
                    "Authorization": f"Bearer {key}",
                    "Content-Type": mime,
                    "x-upsert": "true",
                },
            )
        if resp.status_code >= 400:
            logger.warning("feedback screenshot upload failed (%s): %s", resp.status_code, resp.text[:200])
            return None
    except Exception as exc:  # noqa: BLE001 — 图床不可用不阻断反馈提交
        logger.warning("feedback screenshot upload error: %s", exc)
        return None
    return f"{base}/storage/v1/object/public/{BUCKET}/{path}"
