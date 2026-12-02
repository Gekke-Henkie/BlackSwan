// Mertik Maxitrol WiFi module (used in Element4, Faber, DRU, ... gas fireplaces).
// Local TCP protocol on port 2000: STX + "3030303080" + command (hex as ASCII) + ETX.
// Protocol details from the community integration github.com/jkfran/mertik-fireplace-wifi-ha.
const net = require('net');

const PORT = 2000;
const STX = '\x02';
const ETX = '\x03';
const HEADER = '3030303080';

const CMD = {
  status: '03',
  ignite: '1A',
  off: '10',       // guard flame off: everything off, pilot included
  standby: '1600', // only the pilot flame stays on
  burner: '16',    // + output byte
};
// Flame height 1..12 -> burner output byte.
const FLAME = [0x80, 0x8B, 0x97, 0xA2, 0xAE, 0xB9, 0xC5, 0xD0, 0xDC, 0xE7, 0xF3, 0xFF];

const BIT = { shuttingDown: 0x0100, pilot: 0x0080, igniting: 0x0010, faulted: 0x0002 };

function frame(cmd) {
  return Buffer.from(STX + HEADER + cmd + ETX, 'ascii');
}

// Send one command on a fresh connection and collect the reply (if any).
function send(host, cmd, { waitReply = true, timeout = 3000 } = {}) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port: PORT });
    let data = '';
    let done = false;
    const finish = (err) => {
      if (done) return;
      done = true;
      sock.destroy();
      err ? reject(err) : resolve(data);
    };
    sock.setTimeout(timeout, () => (data || !waitReply ? finish() : finish(new Error('Open haard reageert niet (Mertik-module)'))));
    sock.on('error', (e) => finish(new Error(`Open haard niet bereikbaar op ${host}:${PORT} (${e.code || e.message})`)));
    sock.on('connect', () => sock.write(frame(cmd), () => { if (!waitReply) setTimeout(() => finish(), 300); }));
    sock.on('data', (buf) => {
      data += buf.toString('latin1');
      // A reply is complete once we have STX ... ETX with a body.
      const s = data.indexOf(STX);
      if (s >= 0 && data.indexOf(ETX, s + 1) > s) finish();
    });
    sock.on('close', () => finish());
  });
}

function parseStatus(raw) {
  const s = raw.indexOf(STX);
  if (s < 0) return null;
  let f = raw.slice(s + 1);
  const e = f.indexOf(ETX);
  if (e >= 0) f = f.slice(0, e);
  if (f.length < 36 || f.slice(10, 12) !== '03') return null;
  const burner = parseInt(f.slice(14, 16), 16);
  const word = parseInt(f.slice(16, 20), 16);
  if (Number.isNaN(burner) || Number.isNaN(word)) return null;
  const st = {
    pilot: !!(word & BIT.pilot),
    igniting: !!(word & BIT.igniting),
    shuttingDown: !!(word & BIT.shuttingDown),
    faulted: !!(word & BIT.faulted),
    burner,
  };
  st.state = st.shuttingDown ? 'shutting_down'
    : st.igniting ? 'igniting'
      : !st.pilot ? 'off'
        : burner > 0x40 ? 'on' : 'standby';
  return st;
}

async function readStatus(host) {
  const st = parseStatus(await send(host, CMD.status));
  if (!st) throw new Error('Onverwacht antwoord van de Mertik-module');
  return st;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function create(cfg, store) {
  const host = cfg.host;
  let flameTimer = null;
  let cache = { at: 0, st: null };
  // Several phones poll at once; the module only needs asking every few seconds.
  const cachedStatus = async () => {
    if (Date.now() - cache.at < 5000 && cache.st) return cache.st;
    const st = await readStatus(host);
    cache = { at: Date.now(), st };
    return st;
  };
  return {
    label: 'Open haard',
    async on() {
      let st = null;
      try { st = await readStatus(host); } catch {}
      if (st && (st.state === 'on' || st.state === 'igniting')) { store.set('fireplace', true); return; }
      if (st) await sleep(1000); // give the module a moment between commands
      cache.at = 0;
      if (st && st.state === 'standby' && cfg.flameHeight) {
        // Pilot already burns: just turn the flame up.
        await send(host, CMD.burner + FLAME[cfg.flameHeight - 1].toString(16).toUpperCase(), { waitReply: false });
      } else {
        await send(host, CMD.ignite, { waitReply: false });
        // Ignition takes about a minute; set the flame height afterwards if configured.
        clearTimeout(flameTimer);
        if (cfg.flameHeight) {
          flameTimer = setTimeout(() => {
            send(host, CMD.burner + FLAME[cfg.flameHeight - 1].toString(16).toUpperCase(), { waitReply: false })
              .catch((e) => console.error(`[fireplace] vlamhoogte: ${e.message}`));
          }, 75000);
        }
      }
      store.set('fireplace', true);
    },
    async off() {
      clearTimeout(flameTimer);
      cache.at = 0;
      await send(host, cfg.offMode === 'standby' ? CMD.standby : CMD.off, { waitReply: false });
      store.set('fireplace', false);
    },
    async status() {
      try {
        const st = await cachedStatus();
        return st.state === 'on' || st.state === 'igniting';
      } catch {
        return store.get('fireplace') === true;
      }
    },
  };
}

// Find Mertik modules: hosts in a /24 that accept a connection on port 2000.
function scan(prefix, timeout = 700) {
  const tryHost = (ip) => new Promise((resolve) => {
    const s = net.createConnection({ host: ip, port: PORT });
    const t = setTimeout(() => { s.destroy(); resolve(null); }, timeout);
    s.on('connect', () => { clearTimeout(t); s.destroy(); resolve(ip); });
    s.on('error', () => { clearTimeout(t); resolve(null); });
  });
  const ips = Array.from({ length: 254 }, (_, i) => `${prefix}.${i + 1}`);
  return Promise.all(ips.map(tryHost)).then((r) => r.filter(Boolean));
}

module.exports = { create, readStatus, scan, parseStatus, frame };
