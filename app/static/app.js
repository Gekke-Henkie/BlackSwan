// Action Tracker front end: plain JS, no build step.
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const todayISO = () => new Date().toLocaleDateString("sv"); // YYYY-MM-DD in local time

async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return res.json();
}

let current = "inbox";
let calMonth = new Date(); calMonth.setDate(1);
const ITEMS = new Map(); // id -> item, for the editor

// ---------------------------------------------------------------- tabs
document.querySelectorAll("#tabs button").forEach((b) =>
  b.addEventListener("click", () => show(b.dataset.view)));

function show(view) {
  current = view;
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${view}`));
  try { localStorage.setItem("tab", view); } catch {}
  refresh();
}

function refresh() {
  ({ inbox: renderInbox, today: renderToday, goals: renderGoals, calendar: renderCalendar,
     lists: renderLists, notes: renderNotes })[current]().catch((e) => console.error(e));
}

// ---------------------------------------------------------------- item rows
function fmtWhen(it) {
  if (it.start) {
    const [d, t] = it.start.split("T");
    return (d === todayISO() ? "" : d.slice(5) + " ") + (t && t !== "00:00" ? t : "");
  }
  if (it.due) return it.due === todayISO() ? "today" : it.due.slice(5);
  if (it.horizon) return it.horizon;
  return "";
}

function itemRow(it, { showKind = false } = {}) {
  ITEMS.set(it.id, it);
  const done = it.status === "done";
  const overdue = !done && it.due && it.due < todayISO();
  const meta = [fmtWhen(it), it.recurrence ? "↻ " + it.recurrence : "", it.tags || ""].filter(Boolean).join(" · ");
  const check = it.kind === "note" ? "" : `<input type="checkbox" ${done ? "checked" : ""} data-id="${it.id}">`;
  return `<div class="item ${done ? "done" : ""}" data-id="${it.id}">
    ${check}
    ${showKind ? `<span class="kind">${esc(it.kind.replace("_", " "))}</span>` : ""}
    <span class="title ${it.priority === 1 ? "p1" : ""}">${esc(it.title)}</span>
    <span class="meta ${overdue ? "overdue" : ""}">${esc(meta)}</span>
  </div>`;
}

function card(items, empty = "Nothing here.", opts) {
  return `<div class="card">${items.length ? items.map((i) => itemRow(i, opts)).join("") : `<div class="empty">${empty}</div>`}</div>`;
}

// Delegated clicks: checkbox toggles, row opens editor.
document.addEventListener("click", async (e) => {
  const cb = e.target.closest(".item input[type=checkbox]");
  if (cb) {
    e.stopPropagation();
    await api(`/api/items/${cb.dataset.id}`, { method: "PATCH", body: { status: cb.checked ? "done" : "open" } });
    return refresh();
  }
  const row = e.target.closest("[data-id]");
  if (row && !e.target.closest("#chat")) openEditor(+row.dataset.id);
});

// ---------------------------------------------------------------- inbox
async function renderInbox() {
  const msgs = await api("/api/messages");
  const chat = $("#chat");
  if (!msgs.length) {
    chat.innerHTML = `<div class="hint">Send anything below. Examples:<br>
      “Buy oat milk, eggs and coffee”<br>
      “2027 goal: run a half marathon”<br>
      “Dentist next Tuesday at 14:30”<br>
      “Call mum every Sunday”<br>
      “Idea: newsletter about supply-chain risk”<br>
      “What’s on this week?”</div>`;
    return;
  }
  chat.innerHTML = msgs.map((m) =>
    `<div class="msg me">${esc(m.text)}</div><div class="msg bot">${esc(m.reply)}</div>`).join("");
  $("main").scrollTop = $("main").scrollHeight;
}

const input = $("#capture-text");
input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = input.scrollHeight + "px"; });
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("#capture").requestSubmit(); }
});

$("#capture").addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  const btn = $("#capture button");
  btn.disabled = true;
  if (current !== "inbox") show("inbox");
  const chat = $("#chat");
  if (chat.querySelector(".hint")) chat.innerHTML = "";
  chat.insertAdjacentHTML("beforeend", `<div class="msg me">${esc(text)}</div><div class="msg bot" id="pending">…</div>`);
  input.value = ""; input.style.height = "auto";
  $("main").scrollTop = $("main").scrollHeight;
  try {
    const res = await api("/api/capture", { method: "POST", body: { text } });
    const chips = res.changes.filter((c) => c.item).map((c) =>
      `<span class="chip">${esc(c.op)} ${esc(c.item.kind.replace("_", " "))}: ${esc(c.item.title)}</span>`).join("");
    $("#pending").outerHTML = `<div class="msg bot">${esc(res.reply)}${chips ? `<div class="chips">${chips}</div>` : ""}</div>`;
  } catch (err) {
    $("#pending").outerHTML = `<div class="msg bot danger">Error: ${esc(err.message)}</div>`;
  } finally {
    btn.disabled = false;
    $("main").scrollTop = $("main").scrollHeight;
  }
});

// ---------------------------------------------------------------- today
async function renderToday() {
  const d = await api("/api/today");
  let html = "";
  if (d.overdue.length) html += `<h2>Overdue</h2>${card(d.overdue)}`;
  html += `<h2>Today · ${d.date}</h2>${card(d.today, "Nothing scheduled today.", { showKind: true })}`;
  html += `<h2>Next 7 days</h2>${card(d.upcoming, "Nothing coming up.", { showKind: true })}`;
  html += `<h2>Tasks without a date</h2>${card(d.no_date, "All tasks have a date.")}`;
  if (d.done_today.length) html += `<h2>Done today</h2>${card(d.done_today)}`;
  $("#view-today").innerHTML = html;
}

// ---------------------------------------------------------------- goals tree
async function renderGoals() {
  const all = await api("/api/items");
  const tree = all.filter((i) => ["goal", "project", "task"].includes(i.kind));
  const kids = new Map();
  tree.forEach((i) => { if (i.parent_id) (kids.get(i.parent_id) || kids.set(i.parent_id, []).get(i.parent_id)).push(i); });

  const progress = (id) => {
    let total = 0, done = 0;
    const walk = (pid) => (kids.get(pid) || []).forEach((c) => {
      if (c.kind === "task") { total++; if (c.status === "done") done++; }
      walk(c.id);
    });
    walk(id);
    return total ? `<div class="progress" title="${done}/${total} tasks"><div style="width:${(100 * done) / total}%"></div></div>` : "";
  };
  const node = (i) => {
    const children = (kids.get(i.id) || []).filter((c) => c.status === "open" || c.kind !== "task");
    return `<div>${itemRow(i, { showKind: i.kind !== "goal" })}${i.kind !== "task" ? progress(i.id) : ""}
      ${children.length ? `<div class="children">${children.map(node).join("")}</div>` : ""}</div>`;
  };

  const goals = tree.filter((i) => i.kind === "goal");
  const byHorizon = {};
  goals.forEach((g) => (byHorizon[g.horizon || "No horizon"] ||= []).push(g));
  const ids = new Set(tree.map((i) => i.id));
  const loose = tree.filter((i) => i.kind === "project" && (!i.parent_id || !ids.has(i.parent_id)));

  let html = "";
  for (const h of Object.keys(byHorizon).sort()) {
    html += `<h2>${esc(h)}</h2><div class="card tree goal-head">${byHorizon[h].map(node).join("")}</div>`;
  }
  if (loose.length) html += `<h2>Projects without a goal</h2><div class="card tree">${loose.map(node).join("")}</div>`;
  if (!html) html = `<div class="hint">No goals yet. Try “Goal for 2027: launch my consultancy” in the Inbox.</div>`;
  $("#view-goals").innerHTML = html;
}

// ---------------------------------------------------------------- calendar
async function renderCalendar() {
  const y = calMonth.getFullYear(), m = calMonth.getMonth();
  const first = new Date(y, m, 1);
  const startOffset = (first.getDay() + 6) % 7; // Monday first
  const gridStart = new Date(y, m, 1 - startOffset);
  const days = [...Array(42)].map((_, i) => new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i));
  const iso = (d) => d.toLocaleDateString("sv");
  const items = await api(`/api/items?frm=${iso(days[0])}&to=${iso(days[41])}`);
  const goals = (await api("/api/items?kind=goal&status=open")).filter((g) => /^\d{4}-\d{2}$/.test(g.horizon || ""));
  const byDay = {};
  items.forEach((i) => { ITEMS.set(i.id, i); (byDay[(i.start || "").slice(0, 10) || i.due] ||= []).push(i); });
  goals.forEach((g) => ITEMS.set(g.id, g));
  const monthKey = `${y}-${String(m + 1).padStart(2, "0")}`;

  let html = `<div class="cal-nav"><button data-cal="-1">‹</button><button data-cal="0">Today</button><button data-cal="1">›</button>
    <strong>${first.toLocaleDateString(undefined, { month: "long", year: "numeric" })}</strong></div>`;
  const monthGoals = goals.filter((g) => g.horizon === monthKey);
  if (monthGoals.length) html += `<div class="card">${monthGoals.map((g) => itemRow(g)).join("")}</div>`;
  html += `<div class="cal">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<div class="dow">${d}</div>`).join("")}`;
  for (const d of days) {
    const k = iso(d);
    const evs = (byDay[k] || []).map((i) => {
      const t = i.start && !i.start.endsWith("T00:00") ? i.start.slice(11, 16) + " " : "";
      return `<span class="ev ${i.kind}" data-id="${i.id}" style="${i.status === "done" ? "text-decoration:line-through;opacity:.6" : ""}">${esc(t + i.title)}</span>`;
    }).join("");
    html += `<div class="day ${d.getMonth() !== m ? "other" : ""} ${k === todayISO() ? "today" : ""}"><span class="num">${d.getDate()}</span>${evs}</div>`;
  }
  $("#view-calendar").innerHTML = html + "</div>";
}

document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-cal]");
  if (!b) return;
  const step = +b.dataset.cal;
  if (step === 0) { calMonth = new Date(); calMonth.setDate(1); } else calMonth.setMonth(calMonth.getMonth() + step);
  renderCalendar();
});

// ---------------------------------------------------------------- lists
async function renderLists() {
  const items = await api("/api/items?kind=list_item");
  const lists = {};
  items.forEach((i) => (lists[i.list_name || "misc"] ||= []).push(i));
  const names = Object.keys(lists).sort((a, b) => (a === "shopping" ? -1 : b === "shopping" ? 1 : a.localeCompare(b)));
  $("#view-lists").innerHTML = names.length
    ? `<div class="lists">${names.map((n) => {
        const hasDone = lists[n].some((i) => i.status === "done");
        return `<div class="card"><h3>${esc(n)}${hasDone ? `<button data-clear="${esc(n)}">clear done</button>` : ""}</h3>
          ${lists[n].map((i) => itemRow(i)).join("")}</div>`;
      }).join("")}</div>`
    : `<div class="hint">No lists yet. Try “add milk and bread to shopping” or “book to read: Antifragile”.</div>`;
}

document.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-clear]");
  if (!b) return;
  e.stopPropagation();
  const done = await api(`/api/items?kind=list_item&status=done&list_name=${encodeURIComponent(b.dataset.clear)}`);
  await Promise.all(done.map((i) => api(`/api/items/${i.id}`, { method: "DELETE" })));
  renderLists();
}, true);

// ---------------------------------------------------------------- notes
async function renderNotes() {
  const notes = (await api("/api/items?kind=note")).sort((a, b) => b.created_at.localeCompare(a.created_at));
  notes.forEach((n) => ITEMS.set(n.id, n));
  $("#view-notes").innerHTML = notes.length
    ? `<div class="card">${notes.map((n) => `<div class="note" data-id="${n.id}">
        <div><strong>${esc(n.title)}</strong> <span class="meta">${n.created_at.slice(0, 10)}${n.tags ? " · " + esc(n.tags) : ""}</span></div>
        ${n.body && n.body !== n.title ? `<div class="body">${esc(n.body)}</div>` : ""}</div>`).join("")}</div>`
    : `<div class="hint">No notes yet. Send a thought, e.g. “Idea: quarterly offsite in Lisbon”.</div>`;
}

// ---------------------------------------------------------------- editor
const dlg = $("#editor"), form = $("#edit-form");
let editing = null;

async function openEditor(id) {
  const it = ITEMS.get(id);
  if (!it) return;
  editing = it;
  const parents = await api("/api/items?status=open");
  form.parent_id.innerHTML = `<option value="">none</option>` + parents
    .filter((p) => ["goal", "project"].includes(p.kind) && p.id !== id)
    .map((p) => `<option value="${p.id}">${esc(p.kind)}: ${esc(p.title)}</option>`).join("");
  for (const k of ["kind", "title", "body", "due", "start", "end", "horizon", "list_name", "parent_id", "recurrence", "tags", "priority"]) {
    form[k].value = it[k] ?? "";
  }
  dlg.showModal();
}

dlg.addEventListener("close", async () => {
  if (dlg.returnValue !== "save" || !editing) return;
  const body = {};
  for (const k of ["kind", "title", "body", "due", "start", "end", "horizon", "list_name", "recurrence", "tags"]) {
    body[k] = form[k].value.trim() || null;
  }
  body.priority = form.priority.value ? +form.priority.value : null;
  body.parent_id = form.parent_id.value ? +form.parent_id.value : null;
  await api(`/api/items/${editing.id}`, { method: "PATCH", body });
  refresh();
});

$("#edit-delete").addEventListener("click", async () => {
  if (!editing || !confirm(`Delete “${editing.title}”?`)) return;
  await api(`/api/items/${editing.id}`, { method: "DELETE" });
  dlg.close("deleted");
  refresh();
});

// ---------------------------------------------------------------- boot
api("/api/status").then((s) => {
  $("#ai-status").textContent = s.ai ? `AI sorting on · ${s.model}` : "AI off · prefix mode";
});
let saved = "inbox";
try { saved = localStorage.getItem("tab") || "inbox"; } catch {}
show(saved);
