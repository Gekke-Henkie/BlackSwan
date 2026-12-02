// Find Sonos speakers and the Hue bridge on the local network (SSDP + Hue's discovery service).
const dgram = require('dgram');
const sonos = require('./sonos');

function ssdp(st, ms = 3000) {
  return new Promise((resolve) => {
    const found = new Map();
    const sock = dgram.createSocket('udp4');
    const msg = Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`);
    sock.on('message', (buf, rinfo) => found.set(rinfo.address, buf.toString()));
    sock.on('error', () => resolve([]));
    sock.bind(() => {
      try {
        sock.send(msg, 1900, '239.255.255.250');
        setTimeout(() => sock.send(msg, 1900, '239.255.255.250'), 500);
      } catch {}
    });
    setTimeout(() => { try { sock.close(); } catch {} resolve([...found.entries()]); }, ms);
  });
}

async function sonosSpeakers() {
  const hits = await ssdp('urn:schemas-upnp-org:device:ZonePlayer:1');
  const list = await Promise.all(hits.map(async ([ip]) => {
    try { return { ip, ...(await sonos.deviceInfo(ip)) }; } catch { return null; }
  }));
  return list.filter(Boolean).sort((a, b) => a.room.localeCompare(b.room));
}

async function hueBridge() {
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

module.exports = { ssdp, sonosSpeakers, hueBridge };
