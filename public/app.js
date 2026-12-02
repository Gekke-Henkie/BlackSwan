const ICONS = {
  music: '<svg viewBox="0 0 24 24"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>',
  fireplace: '<svg viewBox="0 0 24 24"><path d="M12 2c2 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-4.5 3-6.5.5 2 1.5 3 3 3.5-.8-3-.2-5.5 0-8z"/></svg>',
  lights: '<svg viewBox="0 0 24 24"><path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z"/></svg>',
};

const $ = (id) => document.getElementById(id);
const mainBtn = $('main');
const OFFLINE = 'Kan de thuisserver niet bereiken. Zit je op de wifi van thuis?';
let state = null;
let busy = false;

function greeting() {
  const h = new Date().getHours();
  return h < 6 ? 'Goedenacht' : h < 12 ? 'Goedemorgen' : h < 18 ? 'Goedemiddag' : 'Goedenavond';
}

function render() {
  if (!state) return;
  document.title = state.title;
  $('title').textContent = state.title;
  $('demo').hidden = !state.demo;

  const anyOn = state.devices.some((d) => d.on);
  // Big button shows "on" as soon as anything is on, so one tap always turns everything off.
  mainBtn.setAttribute('aria-pressed', String(anyOn));
  $('mainLabel').textContent = anyOn ? 'Alles uit' : 'Alles aan';
  $('subtitle').textContent = anyOn ? (state.allOn ? 'Lekker gezellig' : 'Gedeeltelijk aan') : greeting();
  document.body.classList.toggle('cozy', anyOn);
  mainBtn.disabled = busy;
  mainBtn.classList.toggle('busy', busy);

  const wrap = $('devices');
  for (const d of state.devices) {
    let el = wrap.querySelector(`[data-id="${d.id}"]`);
    if (!el) {
      el = document.createElement('button');
      el.className = 'dev';
      el.dataset.id = d.id;
      el.innerHTML = `${ICONS[d.id] || ''}<span class="name"></span><span class="state"></span>`;
      el.addEventListener('click', () => toggleDevice(d.id));
      wrap.appendChild(el);
    }
    el.querySelector('.name').textContent = d.label;
    el.querySelector('.state').textContent = d.error ? 'Niet bereikbaar' : d.on ? 'Aan' : 'Uit';
    el.setAttribute('aria-pressed', String(!!d.on));
    el.setAttribute('aria-label', `${d.label}: ${d.on ? 'aan' : 'uit'}`);
    el.classList.toggle('err', !!d.error);
    el.disabled = busy;
  }
}

function showErrors(results = []) {
  const failed = results.filter((r) => !r.ok);
  const names = Object.fromEntries((state?.devices || []).map((d) => [d.id, d.label]));
  $('message').textContent = failed.length
    ? `Lukte niet: ${failed.map((r) => names[r.id] || r.id).join(', ')}. Probeer het nog eens.`
    : '';
  if (failed.length) console.warn(failed);
}

async function api(path, body) {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  if (!res.ok) throw new Error(`Server gaf ${res.status}`);
  return res.json();
}

async function refresh() {
  if (busy) return;
  try {
    state = await api('/api/status');
    if ($('message').textContent === OFFLINE) $('message').textContent = '';
    render();
  } catch {
    $('message').textContent = OFFLINE;
  }
}

async function run(fn) {
  if (busy) return;
  busy = true; render();
  try {
    const r = await fn();
    state = r; showErrors(r.results);
  } catch {
    $('message').textContent = OFFLINE;
  } finally {
    busy = false; render();
  }
}

mainBtn.addEventListener('click', () => {
  const turnOn = !state.devices.some((d) => d.on);
  if (navigator.vibrate) navigator.vibrate(15);
  run(() => api('/api/all', { on: turnOn }));
});

function toggleDevice(id) {
  const d = state.devices.find((x) => x.id === id);
  run(() => api(`/api/device/${id}`, { on: !d.on }));
}

refresh();
setInterval(refresh, 10000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
