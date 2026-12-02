"""HTTP API + static dashboard."""
import base64
import os
import secrets
from datetime import date, timedelta
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import actions, ai, db

STATIC = Path(__file__).parent / "static"
PASSWORD = os.environ.get("APP_PASSWORD")

app = FastAPI(title="Action Tracker")


@app.middleware("http")
async def basic_auth(request: Request, call_next):
    """If APP_PASSWORD is set, require it (any username) via HTTP Basic auth."""
    if PASSWORD and request.url.path != "/healthz":
        ok = False
        header = request.headers.get("authorization", "")
        if header.startswith("Basic "):
            try:
                _, _, pw = base64.b64decode(header[6:]).decode().partition(":")
                ok = secrets.compare_digest(pw, PASSWORD)
            except Exception:
                ok = False
        if not ok:
            return Response(status_code=401, headers={"WWW-Authenticate": 'Basic realm="tracker"'})
    return await call_next(request)


def get_conn():
    conn = db.connect()
    try:
        yield conn
    finally:
        conn.close()


class Capture(BaseModel):
    text: str


class ItemIn(BaseModel):
    kind: str | None = None
    title: str | None = None
    body: str | None = None
    status: str | None = None
    priority: int | None = None
    due: str | None = None
    start: str | None = None
    end: str | None = None
    horizon: str | None = None
    list_name: str | None = None
    parent_id: int | None = None
    tags: str | None = None
    recurrence: str | None = None


@app.get("/healthz")
def healthz():
    return {"ok": True}


@app.get("/api/status")
def status():
    return {"ai": ai.ai_enabled(), "model": ai.MODEL if ai.ai_enabled() else None}


@app.post("/api/capture")
def capture(body: Capture, conn=Depends(get_conn)):
    text = body.text.strip()
    if not text:
        raise HTTPException(400, "empty message")
    open_items = db.list_items(conn, status="open")
    result = ai.interpret(text, open_items, db.recent_messages(conn, 6))
    changes = actions.apply(conn, result["actions"])
    reply = result["reply"]
    errors = [c["error"] for c in changes if c["op"] == "error"]
    if errors:
        reply += "\n(" + "; ".join(errors) + ")"
    db.log_message(conn, text, reply)
    return {"reply": reply, "changes": changes}


@app.get("/api/messages")
def messages(conn=Depends(get_conn)):
    return db.recent_messages(conn, 100)


@app.get("/api/items")
def items(kind: str | None = None, status: str | None = None, list_name: str | None = None,
          frm: str | None = None, to: str | None = None, conn=Depends(get_conn)):
    return db.list_items(conn, kind, status, list_name, frm, to)


@app.post("/api/items")
def create(item: ItemIn, conn=Depends(get_conn)):
    try:
        return db.create_item(conn, item.model_dump(exclude_none=True))
    except ValueError as e:
        raise HTTPException(400, str(e))


@app.patch("/api/items/{item_id}")
def update(item_id: int, item: ItemIn, conn=Depends(get_conn)):
    if not db.get_item(conn, item_id):
        raise HTTPException(404)
    data = item.model_dump(exclude_unset=True)
    if data.get("status") == "done" and len(data) == 1:
        return actions.complete(conn, item_id)[0]  # handles recurrence
    return db.update_item(conn, item_id, data)


@app.delete("/api/items/{item_id}")
def delete(item_id: int, conn=Depends(get_conn)):
    if not db.delete_item(conn, item_id):
        raise HTTPException(404)
    return {"ok": True}


@app.get("/api/today")
def today(conn=Depends(get_conn)):
    t = date.today()
    week = (t + timedelta(days=7)).isoformat()
    open_ = db.list_items(conn, status="open")
    ts = t.isoformat()

    def day(it):
        return (it["start"] or "")[:10] or it["due"] or ""

    return {
        "date": ts,
        "overdue": [i for i in open_ if i["kind"] == "task" and i["due"] and i["due"] < ts],
        "today": [i for i in open_ if i["kind"] in ("task", "event") and day(i) == ts],
        "upcoming": [i for i in open_ if i["kind"] in ("task", "event") and ts < day(i) <= week],
        "no_date": [i for i in open_ if i["kind"] == "task" and not i["due"]][:30],
        "done_today": [i for i in db.list_items(conn, status="done")
                       if (i["done_at"] or "").startswith(ts)],
    }


@app.get("/")
def index():
    return FileResponse(STATIC / "index.html")


app.mount("/static", StaticFiles(directory=STATIC), name="static")
