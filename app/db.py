"""SQLite storage. One `items` table holds every kind of thing you track."""
import os
import sqlite3
from datetime import datetime

DB_PATH = os.environ.get("TRACKER_DB", "data/tracker.db")

KINDS = ("goal", "project", "task", "event", "note", "list_item")
FIELDS = ("kind", "title", "body", "status", "priority", "due", "start", "end",
          "horizon", "list_name", "parent_id", "tags", "recurrence")

SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    kind       TEXT NOT NULL,
    title      TEXT NOT NULL,
    body       TEXT,
    status     TEXT NOT NULL DEFAULT 'open',   -- open | done
    priority   INTEGER,                        -- 1 high .. 3 low
    due        TEXT,                           -- YYYY-MM-DD
    start      TEXT,                           -- YYYY-MM-DDTHH:MM (events)
    "end"      TEXT,
    horizon    TEXT,                           -- goals: 2027, 2027-Q1, 2027-03
    list_name  TEXT,                           -- list items: shopping, books ...
    parent_id  INTEGER REFERENCES items(id) ON DELETE SET NULL,
    tags       TEXT,
    recurrence TEXT,                           -- daily | weekly | monthly | yearly
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    done_at    TEXT
);
CREATE INDEX IF NOT EXISTS idx_items_kind ON items(kind, status);
CREATE TABLE IF NOT EXISTS messages (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    text       TEXT NOT NULL,
    reply      TEXT,
    created_at TEXT NOT NULL
);
"""


def now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def connect() -> sqlite3.Connection:
    d = os.path.dirname(DB_PATH)
    if d:
        os.makedirs(d, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.executescript(SCHEMA)
    return conn


def row(r):
    return dict(r) if r else None


def get_item(conn, item_id):
    return row(conn.execute("SELECT * FROM items WHERE id = ?", (item_id,)).fetchone())


def create_item(conn, data: dict) -> dict:
    vals = {k: data.get(k) for k in FIELDS if data.get(k) is not None}
    vals.setdefault("status", "open")
    if vals.get("kind") not in KINDS:
        vals["kind"] = "task"
    if not vals.get("title"):
        raise ValueError("title is required")
    vals["created_at"] = vals["updated_at"] = now()
    cols = ", ".join(f'"{k}"' for k in vals)
    q = ", ".join("?" for _ in vals)
    cur = conn.execute(f"INSERT INTO items ({cols}) VALUES ({q})", list(vals.values()))
    conn.commit()
    return get_item(conn, cur.lastrowid)


def update_item(conn, item_id, data: dict) -> dict | None:
    vals = {k: data[k] for k in FIELDS if k in data}
    if "status" in vals:
        vals["done_at"] = now() if vals["status"] == "done" else None
    if not vals:
        return get_item(conn, item_id)
    vals["updated_at"] = now()
    sets = ", ".join(f'"{k}" = ?' for k in vals)
    conn.execute(f"UPDATE items SET {sets} WHERE id = ?", [*vals.values(), item_id])
    conn.commit()
    return get_item(conn, item_id)


def delete_item(conn, item_id) -> bool:
    cur = conn.execute("DELETE FROM items WHERE id = ?", (item_id,))
    conn.commit()
    return cur.rowcount > 0


def list_items(conn, kind=None, status=None, list_name=None, frm=None, to=None):
    q, args = "SELECT * FROM items WHERE 1=1", []
    if kind:
        q += " AND kind = ?"; args.append(kind)
    if status:
        q += " AND status = ?"; args.append(status)
    if list_name:
        q += " AND list_name = ?"; args.append(list_name)
    if frm:
        q += " AND COALESCE(substr(start,1,10), due) >= ?"; args.append(frm)
    if to:
        q += " AND COALESCE(substr(start,1,10), due) <= ?"; args.append(to)
    q += " ORDER BY status, COALESCE(start, due, '9999'), priority IS NULL, priority, id"
    return [dict(r) for r in conn.execute(q, args).fetchall()]


def log_message(conn, text, reply):
    conn.execute("INSERT INTO messages (text, reply, created_at) VALUES (?, ?, ?)",
                 (text, reply, now()))
    conn.commit()


def recent_messages(conn, limit=50):
    rows = conn.execute("SELECT * FROM messages ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    return [dict(r) for r in reversed(rows)]
