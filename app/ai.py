"""Turn a free-text message into structured actions.

With ANTHROPIC_API_KEY set, Claude reads the message (plus a compact view of
your open items) and returns a reply and a list of actions. Without a key, a
small prefix parser handles the basics so the app still works.
"""
import json
import logging
import os
import re
from datetime import date, datetime

log = logging.getLogger(__name__)

MODEL = os.environ.get("TRACKER_MODEL", "claude-opus-5-5")
EFFORT = os.environ.get("TRACKER_EFFORT", "low")  # low is plenty for sorting; raise for planning help
MAX_CONTEXT_ITEMS = 400

SYSTEM_PROMPT = """You are the organiser behind a personal action tracker. The user sends you \
quick messages (tasks, thoughts, appointments, shopping, goals, questions) and you file them.

Item kinds, from strategic to everyday:
- goal: an outcome for a horizon. Set `horizon` to a year ("2027"), quarter ("2027-Q1") or month ("2027-03").
- project: a multi-step piece of work, usually under a goal (parent_id).
- task: a single actionable step. Use `due` (YYYY-MM-DD) when a date is given or clearly implied. Link to a project or goal via parent_id when it obviously belongs.
- event: something at a time (meeting, appointment, birthday). Use `start`/`end` as YYYY-MM-DDTHH:MM, or start date only at T00:00 for all-day.
- note: a thought, idea, reference or reflection worth keeping. Put the full text in `body` and a short `title`.
- list_item: an entry on a named list. `list_name` is a short lowercase name: "shopping", "books", "movies", "gifts", "packing"... Reuse existing list names.

Rules:
- One message can contain several things; emit one action per thing.
- Actions: create, update (change fields of an existing id), complete, reopen, delete. Only reference ids that appear in the context.
- When creating something that should link to an item created earlier in the same reply, set parent_ref to the 0-based index of that earlier action instead of parent_id.
- Resolve relative dates ("tomorrow", "next Friday", "end of Q2") against today's date given below.
- recurrence: daily, weekly, monthly or yearly when the user says it repeats; otherwise null.
- priority: 1 (high), 2, 3 (low), or null if not indicated.
- tags: comma-separated lowercase words when useful (e.g. "work,health"), else null.
- Questions ("what's on today?", "show my shopping list", "how am I doing on my 2027 goals?") need no actions: answer in `reply` using the context.
- Keep `reply` short and friendly: confirm what you filed, in the user's language. Use plain text, line breaks allowed.
- Set every field you don't need to null."""


def _nullable(t):
    return {"anyOf": [{"type": t}, {"type": "null"}]}


ACTION_SCHEMA = {
    "type": "object",
    "properties": {
        "op": {"type": "string", "enum": ["create", "update", "complete", "reopen", "delete"]},
        "id": _nullable("integer"),
        "kind": {"anyOf": [{"type": "string", "enum": ["goal", "project", "task", "event", "note", "list_item"]},
                           {"type": "null"}]},
        "title": _nullable("string"),
        "body": _nullable("string"),
        "due": _nullable("string"),
        "start": _nullable("string"),
        "end": _nullable("string"),
        "horizon": _nullable("string"),
        "list_name": _nullable("string"),
        "parent_id": _nullable("integer"),
        "parent_ref": _nullable("integer"),
        "priority": _nullable("integer"),
        "tags": _nullable("string"),
        "recurrence": {"anyOf": [{"type": "string", "enum": ["daily", "weekly", "monthly", "yearly"]},
                                 {"type": "null"}]},
    },
    "required": ["op", "id", "kind", "title", "body", "due", "start", "end", "horizon",
                 "list_name", "parent_id", "parent_ref", "priority", "tags", "recurrence"],
    "additionalProperties": False,
}

OUTPUT_SCHEMA = {
    "type": "object",
    "properties": {
        "reply": {"type": "string"},
        "actions": {"type": "array", "items": ACTION_SCHEMA},
    },
    "required": ["reply", "actions"],
    "additionalProperties": False,
}


def ai_enabled() -> bool:
    return bool(os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"))


def _context(items: list[dict]) -> str:
    today = date.today()
    lines = [f"Today is {today.strftime('%A')} {today.isoformat()}. Local time {datetime.now():%H:%M}.",
             "", "Open items (id | kind | title | details):"]
    for it in items[:MAX_CONTEXT_ITEMS]:
        extra = [f"{k}={it[k]}" for k in ("due", "start", "horizon", "list_name", "parent_id",
                                          "priority", "recurrence", "tags") if it.get(k)]
        lines.append(f"{it['id']} | {it['kind']} | {it['title']} | {' '.join(extra)}")
    if len(items) > MAX_CONTEXT_ITEMS:
        lines.append(f"... and {len(items) - MAX_CONTEXT_ITEMS} more not shown")
    return "\n".join(lines)


def interpret(text: str, open_items: list[dict], history: list[dict] | None = None) -> dict:
    """Return {"reply": str, "actions": [...]} for one user message."""
    if not ai_enabled():
        return fallback_parse(text)

    import anthropic

    client = anthropic.Anthropic()
    messages = []
    for m in (history or [])[-6:]:  # a little memory so "make that Friday" works
        messages.append({"role": "user", "content": m["text"]})
        messages.append({"role": "assistant", "content": m["reply"] or "OK"})
    messages.append({"role": "user", "content": f"{_context(open_items)}\n\nMessage:\n{text}"})

    try:
        response = client.beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            system=SYSTEM_PROMPT,
            messages=messages,
            output_config={"effort": EFFORT,
                           "format": {"type": "json_schema", "schema": OUTPUT_SCHEMA}},
            # If the model declines a request, the API retries it on a fallback model.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )
    except anthropic.AuthenticationError:
        return {"reply": "Claude API key was rejected. Check ANTHROPIC_API_KEY.", "actions": []}
    except anthropic.RateLimitError:
        return {"reply": "Rate limited by the Claude API. Try again in a minute.", "actions": []}
    except anthropic.APIStatusError as e:
        log.exception("Claude API error")
        return {"reply": f"Claude API error ({e.status_code}). Message saved, nothing filed.", "actions": []}
    except anthropic.APIConnectionError:
        return {"reply": "Couldn't reach the Claude API. Check the network.", "actions": []}

    if response.stop_reason == "refusal":
        return {"reply": "Claude declined to process that message.", "actions": []}
    if response.stop_reason == "max_tokens":
        return {"reply": "That message was too long to process in one go. Try splitting it.", "actions": []}

    text_out = next((b.text for b in response.content if b.type == "text"), "")
    try:
        data = json.loads(text_out)
    except json.JSONDecodeError:
        log.error("Unparseable model output: %r", text_out[:500])
        return {"reply": "Couldn't understand the AI response. Nothing filed.", "actions": []}
    return {"reply": data.get("reply", ""), "actions": data.get("actions", [])}


# ---------------------------------------------------------------- fallback --

_PREFIXES = {
    "goal": "goal", "project": "project", "task": "task", "todo": "task",
    "note": "note", "idea": "note", "event": "event",
    "shop": "list_item", "buy": "list_item",
}


def fallback_parse(text: str) -> dict:
    """Prefix commands for use without an API key.

    goal: Run a marathon #2027   project: ...   task: ... !2026-12-10
    note: ...   event: Dentist @2026-12-05 14:00   shop: milk, eggs
    list books: Dune   done 12   delete 12
    Anything else becomes a task.
    """
    t = text.strip()
    m = re.match(r"^(done|complete|delete)\s+#?(\d+)$", t, re.I)
    if m:
        op = "delete" if m.group(1).lower() == "delete" else "complete"
        return {"reply": f"{op.title()}d #{m.group(2)}.", "actions": [{"op": op, "id": int(m.group(2))}]}

    kind, list_name = "task", None
    m = re.match(r"^list\s+([\w-]+)\s*:\s*(.*)$", t, re.I | re.S)
    if m:
        kind, list_name, t = "list_item", m.group(1).lower(), m.group(2)
    else:
        m = re.match(r"^(\w+)\s*:\s*(.*)$", t, re.S)
        if m and m.group(1).lower() in _PREFIXES:
            kind, t = _PREFIXES[m.group(1).lower()], m.group(2)
            if kind == "list_item":
                list_name = "shopping"

    if kind == "list_item":
        names = [s.strip() for s in re.split(r"[,\n]", t) if s.strip()]
        return {"reply": f"Added {len(names)} to {list_name}.",
                "actions": [{"op": "create", "kind": kind, "title": n, "list_name": list_name} for n in names]}

    a = {"op": "create", "kind": kind}
    if m2 := re.search(r"\s@(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}:\d{2}))?", t):
        a["start"] = f"{m2.group(1)}T{(m2.group(2) or '00:00').zfill(5)}"
        if kind == "task":
            a["kind"] = "event"
        t = t.replace(m2.group(0), "")
    if m2 := re.search(r"\s!(\d{4}-\d{2}-\d{2})", t):
        a["due"] = m2.group(1)
        t = t.replace(m2.group(0), "")
    if m2 := re.search(r"\s#(\d{4}(?:-Q[1-4]|-\d{2})?)\b", t):
        a["horizon"] = m2.group(1)
        t = t.replace(m2.group(0), "")
    t = t.strip()
    if kind == "note":
        a["title"], a["body"] = t.split("\n")[0][:80], t
    else:
        a["title"] = t
    if a["kind"] == "goal" and not a.get("horizon"):
        a["horizon"] = str(date.today().year)
    return {"reply": f"Filed as {a['kind'].replace('_', ' ')}. (AI off: set ANTHROPIC_API_KEY for smart sorting.)",
            "actions": [a]}
