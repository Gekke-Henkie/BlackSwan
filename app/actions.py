"""Apply the structured actions produced by the AI (or the fallback parser)."""
import calendar
from datetime import date, datetime, timedelta

from . import db

ITEM_KEYS = ("kind", "title", "body", "priority", "due", "start", "end",
             "horizon", "list_name", "parent_id", "tags", "recurrence")


def _shift(value: str | None, recurrence: str) -> str | None:
    """Move a YYYY-MM-DD or YYYY-MM-DDTHH:MM value forward one recurrence step."""
    if not value:
        return None
    has_time = "T" in value
    d = datetime.fromisoformat(value) if has_time else datetime.combine(date.fromisoformat(value), datetime.min.time())
    if recurrence == "daily":
        d += timedelta(days=1)
    elif recurrence == "weekly":
        d += timedelta(weeks=1)
    elif recurrence in ("monthly", "yearly"):
        y, m = (d.year, d.month + 1) if recurrence == "monthly" else (d.year + 1, d.month)
        if m > 12:
            y, m = y + 1, 1
        d = d.replace(year=y, month=m, day=min(d.day, calendar.monthrange(y, m)[1]))
    else:
        return value
    return d.strftime("%Y-%m-%dT%H:%M") if has_time else d.date().isoformat()


def complete(conn, item_id: int) -> list[dict]:
    """Mark done; if recurring, spawn the next occurrence. Returns changed items."""
    item = db.get_item(conn, item_id)
    if not item:
        return []
    changed = [db.update_item(conn, item_id, {"status": "done"})]
    rec = item.get("recurrence")
    if rec in ("daily", "weekly", "monthly", "yearly"):
        nxt = {k: item[k] for k in ITEM_KEYS}
        nxt["due"] = _shift(item["due"], rec) or (
            None if item["start"] else _shift(date.today().isoformat(), rec))
        nxt["start"] = _shift(item["start"], rec)
        nxt["end"] = _shift(item["end"], rec)
        changed.append(db.create_item(conn, nxt))
    return changed


def apply(conn, actions: list[dict]) -> list[dict]:
    """Run create/update/complete/delete actions. Returns a log of what happened."""
    log: list[dict] = []
    created_ids: list[int | None] = []  # index -> id, for parent_ref links
    for a in actions:
        op = a.get("op")
        fields = {k: a.get(k) for k in ITEM_KEYS if a.get(k) is not None}
        ref = a.get("parent_ref")
        if ref is not None and 0 <= ref < len(created_ids) and created_ids[ref]:
            fields["parent_id"] = created_ids[ref]
        try:
            if op == "create":
                item = db.create_item(conn, fields)
                created_ids.append(item["id"])
                log.append({"op": "created", "item": item})
                continue
            created_ids.append(None)
            item_id = a.get("id")
            if not item_id or not db.get_item(conn, item_id):
                log.append({"op": "error", "error": f"item {item_id} not found"})
            elif op == "update":
                log.append({"op": "updated", "item": db.update_item(conn, item_id, fields)})
            elif op == "complete":
                for i, it in enumerate(complete(conn, item_id)):
                    log.append({"op": "completed" if i == 0 else "created", "item": it})
            elif op == "reopen":
                log.append({"op": "updated", "item": db.update_item(conn, item_id, {"status": "open"})})
            elif op == "delete":
                item = db.get_item(conn, item_id)
                db.delete_item(conn, item_id)
                log.append({"op": "deleted", "item": item})
            else:
                log.append({"op": "error", "error": f"unknown op {op}"})
        except ValueError as e:
            if op == "create":
                created_ids.append(None)
            log.append({"op": "error", "error": str(e)})
    return log
