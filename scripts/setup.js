#!/usr/bin/env node
// Interactive setup: finds Sonos speakers and the Hue bridge on the network,
// pairs with Hue, and writes config.json.
const dgram = require('dgram');
const fs = require('fs');
const path = require('path');
const readline = require('readline/promises');
const sonos = require('../lib/sonos');
const hue = require('../lib/hue');
const mertik = require('../lib/mertik');
const os = require('os');

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = async (q, def) => {
  const a = (await rl.question(def != null && def !== '' ? `${q} [${def}]: ` : `${q}: `)).trim();
  return a || def || '';
};
const choose = async (q, items, fmt = String) => {
  items.forEach((it, i) => console.log(`  ${i + 1}. ${fmt(it)}`));
  const n = parseInt(await ask(q, '1'), 10);
  return items[Math.max(0, Math.min(items.length - 1, (n || 1) - 1))];
};

function ssdp(st, ms = 3000) {
  return new Promise((resolve) => {
    const found = new Map();
    const sock = dgram.createSocket('udp4');
    const msg = Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`);
    sock.on('message', (buf, rinfo) => found.set(rinfo.address, buf.toString()));
    sock.on('error', () => resolve([]));
    sock.bind(() => {
      sock.send(msg, 1900, '239.255.255.250');
      setTimeout(() => sock.send(msg, 1900, '239.255.255.250'), 500);
    });
    setTimeout(() => { sock.close(); resolve([...found.entries()]); }, ms);
  });
}

async function setupSonos(prev = {}) {
  console.log('\n🎵  Sonos zoeken…');
  const hits = await ssdp('urn:schemas-upnp-org:device:ZonePlayer:1');
  const speakers = [];
  for (const [ip] of hits) {
    try { speakers.push({ ip, ...(await sonos.deviceInfo(ip)) }); } catch {}
  }
  let host;
  if (speakers.length) {
    console.log('Gevonden speakers (kies de speaker in de kamer waar de muziek moet spelen):');
    host = (await choose('Welke speaker?', speakers, (s) => `${s.room} (${s.model}, ${s.ip})`)).ip;
  } else {
    console.log('Geen speakers automatisch gevonden.');
    host = await ask('IP-adres van de Sonos-speaker', prev.host);
  }
  const favs = await sonos.favorites(host).catch(() => []);
  let favorite = prev.favorite || '';
  if (favs.length) {
    console.log('\nSonos-favorieten (zet je Spotify-playlist eerst in de Sonos-app bij "Mijn Sonos"/favorieten):');
    favorite = (await choose('Welke moet er spelen?', favs, (f) => f.title)).title;
  } else {
    console.log('Geen Sonos-favorieten gevonden. Voeg in de Sonos-app een Spotify-playlist toe aan je favorieten en draai setup opnieuw.');
    favorite = await ask('Naam van de favoriet (of leeg = gewoon "play")', favorite);
  }
  const volume = parseInt(await ask('Volume bij aanzetten (0-100)', String(prev.volume ?? 20)), 10);
  return { enabled: true, host, favorite, volume: Number.isFinite(volume) ? volume : 20 };
}

async function findHueBridge() {
  const hits = await ssdp('ssdp:all', 3000);
  const viaSsdp = hits.find(([, txt]) => /IpBridge|hue-bridgeid/i.test(txt));
  if (viaSsdp) return viaSsdp[0];
  try {
    const r = await fetch('https://discovery.meethue.com/', { signal: AbortSignal.timeout(5000) });
    const list = await r.json();
    if (list[0]) return list[0].internalipaddress;
  } catch {}
  return '';
}

async function setupHue(prev = {}) {
  console.log('\n💡  Hue Bridge zoeken…');
  const bridge = await ask('IP-adres van de Hue Bridge', prev.bridge || (await findHueBridge()));
  let username = prev.bridge === bridge ? prev.username : '';
  if (username) {
    try { await hue.call({ bridge, username }, '/groups'); } catch { username = ''; }
  }
  while (!username) {
    await ask('Druk op de grote ronde knop op de Hue Bridge en druk dan hier op Enter');
    try { username = await hue.pair(bridge); console.log('✅  Gekoppeld met Hue.'); }
    catch (e) { console.log(`Nog niet gelukt (${e.message}). Probeer opnieuw.`); }
  }
  const cfg = { bridge, username };
  const groups = await hue.call(cfg, '/groups');
  const rooms = Object.entries(groups).filter(([, g]) => ['Room', 'Zone'].includes(g.type));
  console.log('\nRuimtes en zones:');
  rooms.forEach(([, g], i) => console.log(`  ${i + 1}. ${g.name}`));
  const picks = (await ask('Welke moeten aan/uit? (nummers met komma\'s)', '1'))
    .split(',').map((n) => rooms[parseInt(n, 10) - 1]).filter(Boolean).map(([, g]) => g.name);

  const scenes = await hue.call(cfg, '/scenes');
  const ids = rooms.filter(([, g]) => picks.includes(g.name)).map(([id]) => id);
  const sceneNames = [...new Set(Object.values(scenes).filter((s) => ids.includes(String(s.group))).map((s) => s.name))];
  let scene = '';
  if (sceneNames.length) {
    console.log('\nScènes (optioneel, bijvoorbeeld een gedimde sfeer):');
    console.log('  0. Geen scène, gewoon aan');
    sceneNames.forEach((s, i) => console.log(`  ${i + 1}. ${s}`));
    const n = parseInt(await ask('Welke scène?', '0'), 10);
    scene = sceneNames[n - 1] || '';
  }
  return { enabled: true, bridge, username, groups: picks, scene };
}

async function setupFireplace(prev = {}) {
  console.log('\n🔥  Open haard');
  console.log('  1. Mertik Maxitrol wifi-module (Element4, Faber, DRU, …)');
  console.log('  2. Via een URL (Shelly-relais, Homey/IFTTT-webhook, …)');
  console.log('  3. Via Home Assistant');
  console.log('  4. Geen open haard bedienen');
  const t = await ask('Hoe wordt de open haard aangestuurd?', { http: '2', homeassistant: '3' }[prev.type] || '1');
  if (t === '4') return { enabled: false };
  if (t === '1') {
    let found = [];
    const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal);
    if (lan) {
      const prefix = lan.address.split('.').slice(0, 3).join('.');
      console.log(`Mertik-module zoeken in ${prefix}.x …`);
      found = await mertik.scan(prefix);
    }
    let host = prev.host || '';
    if (found.length === 1) host = found[0];
    if (found.length > 1) host = await choose('Meerdere kandidaten gevonden, welke?', found);
    host = await ask('IP-adres van de Mertik-module', host);
    try {
      const st = await mertik.readStatus(host);
      console.log(`✅  Open haard gevonden (nu: ${st.state}).`);
    } catch (e) { console.log(`⚠️  ${e.message}. Controleer het IP-adres; je kunt het later in config.json aanpassen.`); }
    const h = parseInt(await ask('Vlamhoogte na aansteken (1-12, leeg = niet aanpassen)', prev.flameHeight ? String(prev.flameHeight) : ''), 10);
    const keepPilot = /^j/i.test(await ask('Bij "uit" de waakvlam laten branden? (j/n)', prev.offMode === 'standby' ? 'j' : 'n'));
    return { enabled: true, type: 'mertik', host, ...(h >= 1 && h <= 12 ? { flameHeight: h } : {}), offMode: keepPilot ? 'standby' : 'off' };
  }
  if (t === '3') {
    return {
      enabled: true,
      type: 'homeassistant',
      url: await ask('Home Assistant adres', prev.url || 'http://homeassistant.local:8123'),
      token: await ask('Long-lived access token (Profiel → Beveiliging in Home Assistant)', prev.token),
      entity_id: await ask('Entity (bijv. switch.open_haard)', prev.entity_id),
    };
  }
  return {
    enabled: true,
    type: 'http',
    on: { url: await ask('URL om AAN te zetten', prev.on?.url), method: (await ask('Methode', prev.on?.method || 'GET')).toUpperCase() },
    off: { url: await ask('URL om UIT te zetten', prev.off?.url), method: (await ask('Methode', prev.off?.method || 'GET')).toUpperCase() },
  };
}

(async () => {
  const file = path.join(__dirname, '..', 'config.json');
  const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  console.log('Welkom bij Gezellig! Zorg dat deze computer op hetzelfde wifi-netwerk zit als Sonos en Hue.');

  const config = { port: prev.port || 8080, title: await ask('Naam bovenaan de app', prev.title || 'Gezellig') };
  const yes = async (q) => !/^n/i.test(await ask(`${q} (j/n)`, 'j'));
  config.sonos = (await yes('Muziek via Sonos bedienen?')) ? await setupSonos(prev.sonos) : { enabled: false };
  config.hue = (await yes('Hue-verlichting bedienen?')) ? await setupHue(prev.hue) : { enabled: false };
  config.fireplace = await setupFireplace(prev.fireplace);

  fs.writeFileSync(file, JSON.stringify(config, null, 2));
  console.log(`\n✅  Opgeslagen in config.json. Start de app met: npm start`);
  rl.close();
})().catch((e) => { console.error(`\n❌  ${e.message}`); rl.close(); process.exit(1); });
