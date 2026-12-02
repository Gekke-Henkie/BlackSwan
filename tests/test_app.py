import importlib
from datetime import date, timedelta

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("TRACKER_DB", str(tmp_path / "t.db"))
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("ANTHROPIC_AUTH_TOKEN", raising=False)
    monkeypatch.delenv("APP_PASSWORD", raising=False)
    from app import db, main
    importlib.reload(db)
    importlib.reload(main)
    return TestClient(main.app)


def capture(c, text):
    r = c.post("/api/capture", json={"text": text})
    assert r.status_code == 200, r.text
    return r.json()


def test_fallback_shopping_and_tasks(client):
    capture(client, "shop: milk, eggs")
    capture(client, "Call the bank")
    shop = client.get("/api/items?kind=list_item&list_name=shopping").json()
    assert [i["title"] for i in shop] == ["milk", "eggs"]
    assert client.get("/api/items?kind=task").json()[0]["title"] == "Call the bank"
    assert len(client.get("/api/messages").json()) == 2


def test_fallback_event_goal_note(client):
    capture(client, "event: Dentist @2026-12-05 14:30")
    capture(client, "goal: Run a half marathon #2027-Q2")
    capture(client, "note: Offsite idea\nLisbon in May")
    ev = client.get("/api/items?kind=event").json()[0]
    assert ev["start"] == "2026-12-05T14:30" and ev["title"] == "Dentist"
    g = client.get("/api/items?kind=goal").json()[0]
    assert g["horizon"] == "2027-Q2"
    n = client.get("/api/items?kind=note").json()[0]
    assert n["title"] == "Offsite idea" and "Lisbon" in n["body"]


def test_apply_ai_actions_with_parent_ref(client):
    from app import actions, db
    conn = db.connect()
    log = actions.apply(conn, [
        {"op": "create", "kind": "goal", "title": "Launch consultancy", "horizon": "2027"},
        {"op": "create", "kind": "project", "title": "Website", "parent_ref": 0},
        {"op": "create", "kind": "task", "title": "Buy domain", "parent_ref": 1, "due": "2026-12-10"},
        {"op": "complete", "id": 999},
    ])
    goal, proj, task = (e["item"] for e in log[:3])
    assert proj["parent_id"] == goal["id"] and task["parent_id"] == proj["id"]
    assert log[3]["op"] == "error"


def test_recurring_completion_spawns_next(client):
    r = client.post("/api/items", json={"kind": "task", "title": "Call mum",
                                        "due": "2026-12-06", "recurrence": "weekly"}).json()
    client.patch(f"/api/items/{r['id']}", json={"status": "done"})
    open_ = client.get("/api/items?kind=task&status=open").json()
    assert [i["due"] for i in open_] == ["2026-12-13"]


def test_monthly_shift_clamps_day():
    from app.actions import _shift
    assert _shift("2027-01-31", "monthly") == "2027-02-28"
    assert _shift("2026-12-15T09:00", "monthly") == "2027-01-15T09:00"


def test_today_view(client):
    t = date.today()
    client.post("/api/items", json={"kind": "task", "title": "late", "due": (t - timedelta(days=2)).isoformat()})
    client.post("/api/items", json={"kind": "event", "title": "now", "start": f"{t.isoformat()}T10:00"})
    d = client.get("/api/today").json()
    assert [i["title"] for i in d["overdue"]] == ["late"]
    assert [i["title"] for i in d["today"]] == ["now"]


def test_done_and_delete_commands(client):
    capture(client, "Write report")
    item_id = client.get("/api/items").json()[0]["id"]
    capture(client, f"done {item_id}")
    assert client.get("/api/items?status=done").json()[0]["id"] == item_id
    capture(client, f"delete {item_id}")
    assert client.get("/api/items").json() == []


def test_password(tmp_path, monkeypatch):
    monkeypatch.setenv("TRACKER_DB", str(tmp_path / "t.db"))
    monkeypatch.setenv("APP_PASSWORD", "s3cret")
    from app import main
    importlib.reload(main)
    c = TestClient(main.app)
    assert c.get("/api/items").status_code == 401
    assert c.get("/api/items", auth=("me", "s3cret")).status_code == 200
    assert c.get("/healthz").status_code == 200
    monkeypatch.delenv("APP_PASSWORD")
    importlib.reload(main)


def test_ai_schema_is_strict():
    from app.ai import OUTPUT_SCHEMA
    a = OUTPUT_SCHEMA["properties"]["actions"]["items"]
    assert set(a["required"]) == set(a["properties"]) and a["additionalProperties"] is False


def test_ai_path_with_mocked_api(client, monkeypatch):
    """Exercise the Claude code path end to end against a fake HTTP transport."""
    import json as _json

    import anthropic
    import httpx2 as httpx

    seen = {}

    def handler(request):
        seen["body"] = _json.loads(request.content)
        seen["beta"] = request.headers.get("anthropic-beta")
        out = {"reply": "Added 2 to shopping.", "actions": [
            dict({k: None for k in ("id", "body", "due", "start", "end", "horizon", "parent_id",
                                     "parent_ref", "priority", "tags", "recurrence")},
                 op="create", kind="list_item", title=t, list_name="shopping")
            for t in ("oat milk", "coffee")]}
        return httpx.Response(200, json={
            "id": "msg_1", "type": "message", "role": "assistant", "model": "claude-opus-5-5",
            "content": [{"type": "text", "text": _json.dumps(out)}],
            "stop_reason": "end_turn", "stop_sequence": None,
            "usage": {"input_tokens": 1, "output_tokens": 1}})

    real = anthropic.Anthropic
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test")
    monkeypatch.setattr(anthropic, "Anthropic",
                        lambda: real(http_client=httpx.Client(transport=httpx.MockTransport(handler))))
    res = capture(client, "need oat milk and coffee")
    assert res["reply"] == "Added 2 to shopping."
    assert [c["item"]["title"] for c in res["changes"]] == ["oat milk", "coffee"]
    assert seen["body"]["model"] == "claude-opus-5-5"
    assert seen["body"]["output_config"]["format"]["type"] == "json_schema"
    assert seen["body"]["fallbacks"] == "default"
    assert "server-side-fallback-2026-07-01" in seen["beta"]
    assert "Message:\nneed oat milk and coffee" in seen["body"]["messages"][-1]["content"]
