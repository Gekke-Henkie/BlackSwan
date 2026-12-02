# Action Tracker

A personal inbox for tasks and thoughts. Type anything into one chat box, such as
“buy oat milk”, “dentist next Tuesday 14:30”, “2027 goal: launch my consultancy”
or “idea: offsite in Lisbon”. Claude files each message in the right place:

| Kind        | What it's for                                   | Where you see it       |
|-------------|-------------------------------------------------|------------------------|
| `goal`      | Outcomes for a year / quarter / month (`horizon`) | Goals, Calendar (month goals) |
| `project`   | Multi-step work, usually under a goal            | Goals tree             |
| `task`      | Single action, optional due date / priority / repeat | Today, Goals, Calendar |
| `event`     | Something at a time                              | Today, Calendar        |
| `note`      | Thoughts, ideas, references                      | Notes                  |
| `list_item` | Shopping, books, gifts, packing…                 | Lists                  |

Goals → projects → tasks are linked, so the Goals view shows progress bars from
completed tasks. You can also ask questions in the inbox (“what's on this week?”,
“how am I doing on my 2027 goals?”). Click any item to edit it. Completing a
repeating task creates the next one.

## Run it

```bash
pip install -r requirements.txt
cp .env.example .env              # add your ANTHROPIC_API_KEY
export $(grep -v '^#' .env | xargs)
uvicorn app.main:app --reload     # http://localhost:8000
```

Or with Docker (data is stored in `./data/tracker.db`):

```bash
cp .env.example .env   # fill in
docker compose up -d --build
```

### Settings (environment variables)

- `ANTHROPIC_API_KEY`: turns on AI sorting. Without it the app runs in **prefix mode** (see below).
- `APP_PASSWORD`: set this before you put the app on the internet. The browser then asks for it (any username).
- `TRACKER_MODEL`: default `claude-opus-5-5`.
- `TRACKER_EFFORT`: default `low` (fast and cheap for filing). Use `medium`/`high` for more careful planning answers.
- `TRACKER_DB`: SQLite path, default `data/tracker.db`.

### Prefix mode (no API key)

```
goal: Run a half marathon #2027-Q2
project: Website
task: Buy domain !2026-12-10
event: Dentist @2026-12-08 14:30
note: Offsite idea
shop: milk, eggs, coffee
list books: Antifragile
done 12      delete 12
```

Anything without a prefix becomes a task.

## How the AI part works

`app/ai.py` sends Claude your message, today's date, the last few messages, and a
compact list of your open items (ids, titles, dates). Claude answers with
structured JSON: a short reply plus a list of `create / update / complete / reopen /
delete` actions. `app/actions.py` then applies those actions to SQLite. The
response format is enforced with a JSON schema. If the model declines a
message, server-side fallbacks retry it on another model.

## Development

```bash
pip install -r requirements-dev.txt
pytest
```

Layout: `app/main.py` (FastAPI routes), `app/db.py` (SQLite), `app/ai.py`
(Claude + prefix parser), `app/actions.py` (apply actions, recurrence),
`app/static/` (dashboard, plain HTML/CSS/JS with no build step).

## Ideas for next steps

- More channels: a Telegram bot or email-in address that posts to `/api/capture`
- Weekly review: a scheduled summary of what got done and what slipped toward each goal
- Calendar sync (ICS export / Google Calendar)
- Voice notes via speech-to-text
