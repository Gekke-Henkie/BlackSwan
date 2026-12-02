// Philips Hue via the local bridge REST API (v1). No dependencies.

async function call(cfg, path, method = 'GET', body) {
  const res = await fetch(`http://${cfg.bridge}/api/${cfg.username}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(5000),
  });
  const data = await res.json();
  const err = Array.isArray(data) && data.find((r) => r.error);
  if (err) throw new Error(`Hue: ${err.error.description}`);
  return data;
}

// Accept group ids ("1") or room names ("Woonkamer").
async function resolveGroups(cfg) {
  const all = await call(cfg, '/groups');
  return (cfg.groups || []).map((g) => {
    if (all[g]) return { id: String(g), ...all[g] };
    const hit = Object.entries(all).find(([, v]) => v.name.toLowerCase() === String(g).toLowerCase());
    if (!hit) throw new Error(`Hue-ruimte "${g}" niet gevonden. Beschikbaar: ${Object.values(all).map((v) => v.name).join(', ')}`);
    return { id: hit[0], ...hit[1] };
  });
}

async function findScene(cfg, groupId) {
  if (!cfg.scene) return null;
  const scenes = await call(cfg, '/scenes');
  const want = cfg.scene.toLowerCase();
  const hit = Object.entries(scenes).find(([, s]) => s.name.toLowerCase() === want && String(s.group) === groupId);
  return hit ? hit[0] : null;
}

function create(cfg) {
  return {
    label: 'Lampen',
    async on() {
      const groups = await resolveGroups(cfg);
      await Promise.all(groups.map(async (g) => {
        const scene = await findScene(cfg, g.id);
        await call(cfg, `/groups/${g.id}/action`, 'PUT', scene ? { on: true, scene } : { on: true });
      }));
    },
    async off() {
      const groups = await resolveGroups(cfg);
      await Promise.all(groups.map((g) => call(cfg, `/groups/${g.id}/action`, 'PUT', { on: false })));
    },
    async status() {
      const groups = await resolveGroups(cfg);
      return groups.some((g) => g.state && g.state.any_on);
    },
  };
}

async function pair(bridge) {
  const res = await fetch(`http://${bridge}/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ devicetype: 'gezellig#thuis' }),
    signal: AbortSignal.timeout(5000),
  });
  const [r] = await res.json();
  if (r.error) throw new Error(r.error.description);
  return r.success.username;
}

module.exports = { create, pair, call };
