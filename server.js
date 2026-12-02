const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const DEMO = process.env.GEZELLIG_DEMO === '1';

function loadConfig() {
  const file = process.env.GEZELLIG_CONFIG || path.join(ROOT, 'config.json');
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  if (DEMO) return JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));
  console.error('Geen config.json gevonden. Kopieer config.example.json naar config.json of draai: npm run setup');
  process.exit(1);
}
const config = loadConfig();

// Tiny persistent key/value store for things devices can't report themselves.
const stateFile = path.join(ROOT, 'state.json');
const store = (() => {
  let data = {};
  try { data = JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch {}
  return {
    get: (k) => data[k],
    set: (k, v) => { data[k] = v; try { fs.writeFileSync(stateFile, JSON.stringify(data)); } catch {} },
  };
})();

function demoDevice(label) {
  let on = false;
  const wait = () => new Promise((r) => setTimeout(r, 300 + Math.random() * 500));
  return { label, on: async () => { await wait(); on = true; }, off: async () => { await wait(); on = false; }, status: async () => on };
}

const devices = {};
const order = ['music', 'fireplace', 'lights'];
const makers = {
  music: () => require('./lib/sonos').create(config.sonos),
  fireplace: () => require('./lib/fireplace').create(config.fireplace, store),
  lights: () => require('./lib/hue').create(config.hue),
};
const cfgKey = { music: 'sonos', fireplace: 'fireplace', lights: 'hue' };
for (const id of order) {
  const c = config[cfgKey[id]];
  if (!c || c.enabled === false) continue;
  devices[id] = DEMO ? demoDevice(makers[id]().label) : makers[id]();
}

async function deviceStatus(id) {
  try { return { id, label: devices[id].label, on: await devices[id].status() }; }
  catch (e) { return { id, label: devices[id].label, on: null, error: e.message }; }
}

async function status() {
  const list = await Promise.all(Object.keys(devices).map(deviceStatus));
  return { title: config.title || 'Gezellig', demo: DEMO, devices: list, allOn: list.length > 0 && list.every((d) => d.on) };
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
  for await (const chunk of req) { body += chunk; if (body.length > 1e4) throw new Error('te groot'); }
  return body ? JSON.parse(body) : {};
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };

function send(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/status' && req.method === 'GET') return send(res, 200, await status());

    if (url.pathname === '/api/all' && req.method === 'POST') {
      const { on } = await readJson(req);
      const results = await Promise.all(Object.keys(devices).map((id) => setDevice(id, !!on)));
      return send(res, 200, { results, ...(await status()) });
    }

    const m = url.pathname.match(/^\/api\/device\/(\w+)$/);
    if (m && req.method === 'POST') {
      if (!devices[m[1]]) return send(res, 404, { error: 'Onbekend apparaat' });
      const { on } = await readJson(req);
      const result = await setDevice(m[1], !!on);
      return send(res, 200, { results: [result], ...(await status()) });
    }

    if (req.method === 'GET') {
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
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
  console.log(`Apparaten: ${Object.values(devices).map((d) => d.label).join(', ') || '(geen)'}`);
});
