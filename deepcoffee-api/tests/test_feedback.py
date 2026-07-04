from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import create_app


def test_feedback_submit_and_admin_review_flow() -> None:
    client = TestClient(create_app())
    headers = {"Authorization": "Bearer dev:user-1:user@example.com"}

    created = client.post(
        "/v1/feedback",
        headers=headers,
        json={
            "type": "bug",
            "content": "冲煮记录页面加载失败",
            "page_path": "/app/records",
            "trace_id": "trace_abc",
        },
    )
    assert created.status_code == 200
    feedback_id = created.json()["feedback_id"]
    assert created.json()["status"] == "open"

    listed = client.get("/v1/admin/feedback", headers=headers)
    assert listed.status_code == 200
    items = listed.json()
    assert any(item["id"] == feedback_id for item in items)
    item = next(item for item in items if item["id"] == feedback_id)
    assert item["type"] == "bug"
    assert item["context"]["page_path"] == "/app/records"
    assert item["context"]["trace_id"] == "trace_abc"

    filtered = client.get("/v1/admin/feedback", headers=headers, params={"status": "open", "type": "bug"})
    assert filtered.status_code == 200
    assert any(item["id"] == feedback_id for item in filtered.json())

    resolved = client.post(
        f"/v1/admin/feedback/{feedback_id}/resolve",
        headers=headers,
        json={"admin_note": "已修复"},
    )
    assert resolved.status_code == 200
    assert resolved.json()["status"] == "resolved"
    assert resolved.json()["admin_note"] == "已修复"


def test_feedback_general_type_without_screenshot() -> None:
    client = TestClient(create_app())
    headers = {"Authorization": "Bearer dev:user-2:user2@example.com"}

    created = client.post(
        "/v1/feedback",
        headers=headers,
        json={"type": "general", "content": "希望增加深色模式"},
    )
    assert created.status_code == 200
    feedback_id = created.json()["feedback_id"]

    fetched = client.get(f"/v1/admin/feedback/{feedback_id}", headers=headers)
    assert fetched.status_code == 200
    assert fetched.json()["screenshot_url"] is None
    assert fetched.json()["type"] == "general"

    ignored = client.post(
        f"/v1/admin/feedback/{feedback_id}/ignore",
        headers=headers,
        json={},
    )
    assert ignored.status_code == 200
    assert ignored.json()["status"] == "ignored"
