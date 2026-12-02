// The fireplace is controlled through whatever the house already has:
//  - "http": any URL per action (Shelly relay, Homey/IFTTT webhook, Mertik WiFi bridge, ...)
//  - "homeassistant": a Home Assistant entity (switch, climate, script, ...)
//  - "mertik": Mertik Maxitrol WiFi module, spoken to directly (see lib/mertik.js)
// The last commanded state is remembered, because most fireplaces can't report it.

async function request(spec) {
  const res = await fetch(spec.url, {
    method: spec.method || 'GET',
    headers: spec.headers,
    body: spec.body == null ? undefined : (typeof spec.body === 'string' ? spec.body : JSON.stringify(spec.body)),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`Open haard: HTTP ${res.status} van ${new URL(spec.url).host}`);
}

function create(cfg, store) {
  if (cfg.type === 'mertik') return require('./mertik').create(cfg, store);
  let send;
  if (cfg.type === 'homeassistant') {
    const domain = cfg.entity_id.split('.')[0];
    send = (on) => request({
      url: `${cfg.url.replace(/\/$/, '')}/api/services/${domain}/turn_${on ? 'on' : 'off'}`,
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': 'application/json' },
      body: { entity_id: cfg.entity_id },
    });
  } else {
    send = (on) => request(on ? cfg.on : cfg.off);
  }
  return {
    label: 'Open haard',
    async on() { await send(true); store.set('fireplace', true); },
    async off() { await send(false); store.set('fireplace', false); },
    async status() { return store.get('fireplace') === true; },
  };
}

module.exports = { create };
