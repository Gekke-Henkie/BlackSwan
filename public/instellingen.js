const $ = (id) => document.getElementById(id);
let cfg = {};
let hueUser = '';
let rooms = [];

async function api(path, body) {
  const res = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new Error(data.error || `Fout ${res.status}`);
  return data;
}
const msg = (t, ok) => { $('msg').textContent = t; $('msg').style.color = ok ? 'var(--muted)' : ''; };
const option = (value, label, selected) => {
  const o = document.createElement('option');
  o.value = value; o.textContent = label; o.selected = !!selected;
  return o;
};

function showSections() {
  $('sonosBody').hidden = !$('sonosOn').checked;
  $('hueBody').hidden = !$('hueOn').checked;
}

async function loadFavorites() {
  const host = $('speaker').value;
  const sel = $('favorite');
  sel.replaceChildren(option('', host ? 'Laden…' : 'Kies eerst een speaker'));
  if (!host) return;
  try {
    const { favorites } = await api(`/api/setup/sonos/favorites?host=${encodeURIComponent(host)}`);
    sel.replaceChildren(option('', '— Gewoon verder spelen waar hij was —'));
    favorites.forEach((f) => sel.appendChild(option(f, f, f === cfg.sonos?.favorite)));
    if (!favorites.length) msg('Geen Sonos-favorieten gevonden. Voeg in de Sonos-app een Spotify-playlist toe aan je favorieten en open deze pagina opnieuw.');
  } catch (e) {
    sel.replaceChildren(option('', 'Kon favorieten niet ophalen'));
    msg(e.message);
  }
}

function renderScenes() {
  const picked = rooms.filter((r) => $(`room-${r.id}`)?.checked);
  const names = [...new Set(picked.flatMap((r) => r.scenes))].sort();
  const sel = $('scene');
  sel.replaceChildren(option('', '— Gewoon aan (laatste stand) —'));
  names.forEach((n) => sel.appendChild(option(n, n, n === cfg.hue?.scene)));
  $('sceneBox').hidden = !picked.length;
}

async function loadRooms() {
  try {
    ({ rooms } = await api(`/api/setup/hue/rooms?bridge=${encodeURIComponent($('bridge').value.trim())}&username=${encodeURIComponent(hueUser)}`));
  } catch (e) {
    hueUser = '';
    $('pairBox').hidden = false; $('paired').hidden = true; $('roomsBox').hidden = true;
    return msg(e.message);
  }
  $('pairBox').hidden = true; $('paired').hidden = false; $('roomsBox').hidden = false;
  const chosen = (cfg.hue?.groups || []).map((g) => String(g).toLowerCase());
  const box = $('rooms');
  box.replaceChildren();
  rooms.forEach((r) => {
    const l = document.createElement('label');
    const c = document.createElement('input');
    c.type = 'checkbox'; c.id = `room-${r.id}`; c.value = r.name;
    c.checked = chosen.includes(r.name.toLowerCase()) || chosen.includes(r.id);
    c.addEventListener('change', renderScenes);
    l.append(c, document.createTextNode(r.name));
    box.appendChild(l);
  });
  renderScenes();
}

async function init() {
  ({ config: cfg } = await api('/api/setup'));
  $('title').value = cfg.title || 'Gezellig';
  $('sonosOn').checked = cfg.sonos?.enabled !== false && !!cfg.sonos?.host;
  $('hueOn').checked = cfg.hue?.enabled !== false && !!cfg.hue?.bridge;
  if (!cfg.sonos?.host && !cfg.hue?.bridge) { $('sonosOn').checked = true; $('hueOn').checked = true; }
  $('volume').value = cfg.sonos?.volume ?? 20; $('volVal').textContent = $('volume').value;
  $('bridge').value = cfg.hue?.bridge || '';
  hueUser = cfg.hue?.username || '';
  showSections();
  if (hueUser && $('bridge').value) loadRooms();

  msg('Sonos en Hue zoeken in het netwerk…', true);
  let found = { speakers: [], bridge: '' };
  try { found = await api('/api/setup/discover'); } catch {}
  msg('');
  const sel = $('speaker');
  sel.replaceChildren(option('', found.speakers.length ? 'Kies een speaker' : 'Geen speakers gevonden'));
  found.speakers.forEach((s) => sel.appendChild(option(s.ip, `${s.room} (${s.model})`, s.ip === cfg.sonos?.host)));
  if (cfg.sonos?.host && !found.speakers.some((s) => s.ip === cfg.sonos.host)) sel.appendChild(option(cfg.sonos.host, cfg.sonos.host, true));
  if (sel.value) loadFavorites();
  if (!$('bridge').value && found.bridge) $('bridge').value = found.bridge;
}

$('sonosOn').addEventListener('change', showSections);
$('hueOn').addEventListener('change', showSections);
$('speaker').addEventListener('change', loadFavorites);
$('volume').addEventListener('input', () => { $('volVal').textContent = $('volume').value; });
$('bridge').addEventListener('change', () => { hueUser = ''; $('pairBox').hidden = false; $('paired').hidden = true; $('roomsBox').hidden = true; $('sceneBox').hidden = true; });

$('pair').addEventListener('click', async () => {
  const bridge = $('bridge').value.trim();
  if (!bridge) return msg('Vul eerst het IP-adres van de Hue Bridge in.');
  msg('Koppelen…', true);
  try {
    ({ username: hueUser } = await api('/api/setup/hue/pair', { bridge }));
    msg('');
    loadRooms();
  } catch (e) { msg(e.message); }
});

$('save').addEventListener('click', async () => {
  const body = { title: $('title').value.trim() || 'Gezellig' };
  if ($('sonosOn').checked) {
    if (!$('speaker').value) return msg('Kies een Sonos-speaker, of zet Muziek uit.');
    body.sonos = { enabled: true, host: $('speaker').value, favorite: $('favorite').value, volume: Number($('volume').value) };
  } else body.sonos = { ...(cfg.sonos || {}), enabled: false };
  if ($('hueOn').checked) {
    const groups = rooms.filter((r) => $(`room-${r.id}`)?.checked).map((r) => r.name);
    if (!hueUser) return msg('Koppel eerst de Hue Bridge, of zet Lampen uit.');
    if (!groups.length) return msg('Kies minstens één ruimte voor de lampen.');
    body.hue = { enabled: true, bridge: $('bridge').value.trim(), username: hueUser, groups, scene: $('scene').value };
  } else body.hue = { ...(cfg.hue || {}), enabled: false };
  try {
    await api('/api/setup', body);
    location.href = '/';
  } catch (e) { msg(e.message); }
});

init().catch((e) => msg(e.message));
