// Minimal Sonos control over the local UPnP/SOAP API (port 1400). No dependencies.

const AVT = { path: '/MediaRenderer/AVTransport/Control', ns: 'urn:schemas-upnp-org:service:AVTransport:1' };
const RC = { path: '/MediaRenderer/RenderingControl/Control', ns: 'urn:schemas-upnp-org:service:RenderingControl:1' };
const CD = { path: '/MediaServer/ContentDirectory/Control', ns: 'urn:schemas-upnp-org:service:ContentDirectory:1' };

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const unesc = (s) => String(s ?? '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<(?:[\\w-]+:)?${name}[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`));
  return m ? m[1] : '';
};

async function soap(host, svc, action, args = {}) {
  const body = Object.entries(args).map(([k, v]) => `<${k}>${esc(v)}</${k}>`).join('');
  const envelope = '<?xml version="1.0" encoding="utf-8"?>' +
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
    `<s:Body><u:${action} xmlns:u="${svc.ns}">${body}</u:${action}></s:Body></s:Envelope>`;
  const res = await fetch(`http://${host}:1400${svc.path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"${svc.ns}#${action}"` },
    body: envelope,
    signal: AbortSignal.timeout(6000),
  });
  const text = await res.text();
  if (!res.ok) {
    const code = tag(text, 'errorCode');
    throw new Error(`Sonos ${action} mislukt (HTTP ${res.status}${code ? `, UPnP ${code}` : ''})`);
  }
  return text;
}

async function deviceInfo(host) {
  const res = await fetch(`http://${host}:1400/xml/device_description.xml`, { signal: AbortSignal.timeout(4000) });
  const xml = await res.text();
  return {
    uuid: tag(xml, 'UDN').replace('uuid:', ''),
    room: tag(xml, 'roomName'),
    model: tag(xml, 'modelName'),
  };
}

async function favorites(host) {
  const xml = await soap(host, CD, 'Browse', {
    ObjectID: 'FV:2', BrowseFlag: 'BrowseDirectChildren', Filter: '*',
    StartingIndex: 0, RequestedCount: 200, SortCriteria: '',
  });
  const didl = unesc(tag(xml, 'Result'));
  const items = didl.match(/<item[\s\S]*?<\/item>/g) || [];
  return items.map((item) => ({
    title: unesc(tag(item, 'title')),
    uri: unesc(tag(item, 'res')),
    meta: unesc(tag(item, 'resMD')),
  }));
}

async function playFavorite(host, name) {
  const favs = await favorites(host);
  const want = String(name).trim().toLowerCase();
  const fav = favs.find((f) => f.title.toLowerCase() === want)
    || favs.find((f) => f.title.toLowerCase().includes(want));
  if (!fav) {
    throw new Error(`Sonos-favoriet "${name}" niet gevonden. Beschikbaar: ${favs.map((f) => f.title).join(', ') || '(geen)'}`);
  }
  // Playlists/albums go via the queue; radio/streams are set directly.
  if (/^x-rincon-cpcontainer:|^file:|^x-file-cifs:/.test(fav.uri) || /object\.container/.test(fav.meta)) {
    const { uuid } = await deviceInfo(host);
    await soap(host, AVT, 'RemoveAllTracksFromQueue', { InstanceID: 0 });
    await soap(host, AVT, 'AddURIToQueue', {
      InstanceID: 0, EnqueuedURI: fav.uri, EnqueuedURIMetaData: fav.meta,
      DesiredFirstTrackNumberEnqueued: 0, EnqueueAsNext: 0,
    });
    await soap(host, AVT, 'SetAVTransportURI', { InstanceID: 0, CurrentURI: `x-rincon-queue:${uuid}#0`, CurrentURIMetaData: '' });
  } else {
    await soap(host, AVT, 'SetAVTransportURI', { InstanceID: 0, CurrentURI: fav.uri, CurrentURIMetaData: fav.meta });
  }
  await soap(host, AVT, 'Play', { InstanceID: 0, Speed: 1 });
  return fav.title;
}

async function setVolume(host, volume) {
  await soap(host, RC, 'SetVolume', { InstanceID: 0, Channel: 'Master', DesiredVolume: Math.max(0, Math.min(100, volume)) });
}

async function isPlaying(host) {
  const xml = await soap(host, AVT, 'GetTransportInfo', { InstanceID: 0 });
  return tag(xml, 'CurrentTransportState') === 'PLAYING';
}

function create(cfg) {
  return {
    label: 'Muziek',
    async on() {
      if (cfg.volume != null) await setVolume(cfg.host, cfg.volume);
      if (cfg.favorite) return playFavorite(cfg.host, cfg.favorite);
      await soap(cfg.host, AVT, 'Play', { InstanceID: 0, Speed: 1 });
    },
    async off() {
      try {
        await soap(cfg.host, AVT, 'Pause', { InstanceID: 0 });
      } catch (e) {
        // Some streams (radio) can't pause; stop instead.
        await soap(cfg.host, AVT, 'Stop', { InstanceID: 0 });
      }
    },
    status: () => isPlaying(cfg.host),
  };
}

module.exports = { create, favorites, deviceInfo };
