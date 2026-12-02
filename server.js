const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const DEMO = process.env.GEZELLIG_DEMO === '1';
// Where config.json and state.json live. In Docker this is the mounted /data volume.
const DATA = process.env.GEZELLIG_DATA || ROOT;
const CONFIG_FILE = process.env.GEZELLIG_CONFIG || path.join(DATA, 'config.json');
const STATE_FILE = path.join(path.dirname(CONFIG_FILE), 'state.json');

function loadConfig() {
  if (fs.existsSync(CONFIG_FILE)) return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  if (DEMO) return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));
  console.log(`Nog geen instellingen (${CONFIG_FILE}). Open de app en ga naar Instellingen.`);
  return { port: 8080, title: 'Gezellig', sonos: { enabled: false }, hue: { enabled: false }, fireplace: { enabled: false } };
}
let config = loadConfig();

// Tiny persistent key/value store for things devices can't report themselves.
const store = (() => {
  let data = {};
  try { data = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch {}
  return {
    get: (k) => data[k],
    set: (k, v) => { data[k] = v; try { fs.writeFileSync(STATE_FILE, JSON.stringify(data)); } catch {} },
  };
})();

function demoDevice(label) {
  let on = false;
  const wait = () => new Promise((r) => setTimeout(r, 300 + Math.random() * 500));
  return { label, on: async () => { await wait(); on = true; }, off: async () => { await wait(); on = false; }, status: async () => on };
}

const order = ['music', 'lights', 'fireplace'];
const cfgKey = { music: 'sonos', fireplace: 'fireplace', lights: 'hue' };
const makers = {
  music: (c) => require('./lib/sonos').create(c),
  fireplace: (c) => require('./lib/fireplace').create(c, store),
  lights: (c) => require('./lib/hue').create(c),
};
let devices = {};
function buildDevices() {
  devices = {};
  for (const id of order) {
    const c = config[cfgKey[id]];
    if (!c || c.enabled === false) continue;
    devices[id] = DEMO ? demoDevice(makers[id](c).label) : makers[id](c);
  }
}
buildDevices();

async function deviceStatus(id) {
  try { return { id, label: devices[id].label, on: await devices[id].status() }; }
  catch (e) { return { id, label: devices[id].label, on: null, error: e.message }; }
}

async function status() {
  const list = await Promise.all(Object.keys(devices).map(deviceStatus));
  return {
    title: config.title || 'Gezellig',
    demo: DEMO,
    settings: true,
    devices: list,
    allOn: list.length > 0 && list.every((d) => d.on),
  };
}

async function setDevice(id, on) {
  try {
    await devices[id][on ? 'on' : 'off']();
    return { id, ok: true };
  } catch (e) {
    console.error(`[${id}] ${e.message}`);
    return { id, ok: false, error: e.message };
  }
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req) { body += chunk; if (body.length > 1e5) throw new Error('te groot'); }
  return body ? JSON.parse(body) : {};
}

// ---- Settings (used by public/instellingen.html) ----
const setup = {
  async get() {
    return { config, demo: DEMO };
  },
  async discover() {
    const discover = require('./lib/discover');
    const [speakers, bridge] = await Promise.all([discover.sonosSpeakers(), discover.hueBridge()]);
    return { speakers, bridge };
  },
  async sonosFavorites(q) {
    const favs = await require('./lib/sonos').favorites(q.get('host'));
    return { favorites: favs.map((f) => f.title) };
  },
  async huePair(body) {
    try {
      return { username: await require('./lib/hue').pair(body.bridge) };
    } catch (e) {
      if (/link button/i.test(e.message)) return { error: 'Druk eerst op de ronde knop op de Hue Bridge en probeer het binnen 30 seconden opnieuw.' };
      throw e;
    }
  },
  async hueRooms(q) {
    const call = require('./lib/hue').call;
    const cfg = { bridge: q.get('bridge'), username: q.get('username') };
    const [groups, scenes] = await Promise.all([call(cfg, '/groups'), call(cfg, '/scenes')]);
    const rooms = Object.entries(groups)
      .filter(([, g]) => ['Room', 'Zone'].includes(g.type))
      .map(([id, g]) => ({ id, name: g.name, scenes: [...new Set(Object.values(scenes).filter((s) => String(s.group) === id).map((s) => s.name))].sort() }));
    return { rooms };
  },
  async save(body) {
    const next = {
      ...config,
      title: String(body.title || config.title || 'Gezellig').slice(0, 40),
      sonos: body.sonos || config.sonos,
      hue: body.hue || config.hue,
      fireplace: config.fireplace || { enabled: false },
    };
    if (!DEMO) {
      fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true });
      fs.writeFileSync(CONFIG_FILE, JSON.stringify(next, null, 2));
    }
    config = next;
    buildDevices();
    return { ok: true };
  },
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  try {
    if (p === '/api/status' && req.method === 'GET') return send(res, 200, await status());

    if (p === '/api/all' && req.method === 'POST') {
      const { on } = await readJson(req);
      const results = await Promise.all(Object.keys(devices).map((id) => setDevice(id, !!on)));
      return send(res, 200, { results, ...(await status()) });
    }

    const m = p.match(/^\/api\/device\/(\w+)$/);
    if (m && req.method === 'POST') {
      if (!devices[m[1]]) return send(res, 404, { error: 'Onbekend apparaat' });
      const { on } = await readJson(req);
      const result = await setDevice(m[1], !!on);
      return send(res, 200, { results: [result], ...(await status()) });
    }

    if (p === '/api/setup' && req.method === 'GET') return send(res, 200, await setup.get());
    if (p === '/api/setup' && req.method === 'POST') return send(res, 200, await setup.save(await readJson(req)));
    if (p === '/api/setup/discover' && req.method === 'GET') return send(res, 200, await setup.discover());
    if (p === '/api/setup/sonos/favorites' && req.method === 'GET') return send(res, 200, await setup.sonosFavorites(url.searchParams));
    if (p === '/api/setup/hue/pair' && req.method === 'POST') return send(res, 200, await setup.huePair(await readJson(req)));
    if (p === '/api/setup/hue/rooms' && req.method === 'GET') return send(res, 200, await setup.hueRooms(url.searchParams));

    if (req.method === 'GET') {
      let rel = p === '/' ? 'index.html' : p.slice(1);
      if (rel === 'instellingen') rel = 'instellingen.html';
      const file = path.join(ROOT, 'public', path.normalize(rel));
      if (file.startsWith(path.join(ROOT, 'public')) && fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        return fs.createReadStream(file).pipe(res);
      }
    }
    send(res, 404, { error: 'Niet gevonden' });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
});

const port = process.env.PORT || config.port || 8080;
server.listen(port, () => {
  console.log(`Gezellig draait op http://localhost:${port}${DEMO ? '  (DEMO-modus, er wordt niets echt geschakeld)' : ''}`);
  console.log(`Apparaten: ${Object.values(devices).map((d) => d.label).join(', ') || '(nog geen, open Instellingen)'}`);
});
