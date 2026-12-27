const HUB = require('../core/hub');

// ---------- world bosses and field bosses: what the game says about them, as notifications and the Dashboard's board ----------
// 16 Dec: no more trips to the world boss (warp in, walk to the boss, walk back to the farm spot): the characters stay where they farm.
HUB.mapOf = (g) => (g.data && g.data.stats && g.data.stats.map) || '';

HUB.onWorldBoss = function onWorldBoss(v) {
  // the event's real length (start -> end)
  if (v.state === 'live' && v.startAt && v.endsAt && v.endsAt > v.startAt && HUB.WORLD_TYPES[v.kind]) {
    const wl = HUB.store.data.worldLen || (HUB.store.data.worldLen = {});
    const sec = Math.round((v.endsAt - v.startAt) / 1000);
    if (wl[HUB.WORLD_TYPES[v.kind]] !== sec) { wl[HUB.WORLD_TYPES[v.kind]] = sec; HUB.store.save(); }
  }
  const before = HUB.bosses.world.get(v.kind);
  HUB.bosses.world.set(v.kind, { ...v, seenAt: Date.now() });
  if (!before || before.state !== v.state) HUB.log.info(`world boss ${v.kind}: ${before ? before.state : 'first seen'} -> ${v.state}${v.hpFrac != null ? ` (HP ${Math.round(v.hpFrac * 100)}%)` : ''}${v.endsAt ? `, ends ${new Date(v.endsAt).toISOString().slice(11, 19)}Z` : ''}`); // the state changes are in the log, so a missed end can be told from a missing message
  if (before && before.state !== 'live' && v.state === 'live') {
    HUB.notify(null, 'worldBoss', `🌋 World Boss ${v.name} เริ่มแล้ว · เข้าร่วม ${v.fighters} คน`);
  }
  HUB.pushState();
};

HUB.bossUp = function bossUp(b) {
  // one heads-up per boss and map per 20 minutes: the game re-estimates the spawn time every minute,
  // so a key with the time in it said the same boss again every minute (seen 6 times in a row in a log)
  const key = `${b.mobType}@${b.map}`;
  HUB.bosses.lastUp = HUB.bosses.lastUp || new Map();
  if (HUB.bosses.lastUp.has(key) && Date.now() - HUB.bosses.lastUp.get(key) < 20 * 60 * 1000) return;
  HUB.bosses.lastUp.set(key, Date.now());
  HUB.notify(null, 'fieldBoss', `♛ บอสสนาม ${b.name} เกิดแล้ว · ${HUB.mapName(b.map)}`);
};

// map id -> name, from the same map table the Dashboard uses (one JSON object per line)
const MAPS = (() => {
  try {
    const fs = require('fs'); const path = require('path');
    return fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'maps.js'), 'utf8').split('\n')
      .filter((l) => l.trim().startsWith('{')).map((l) => JSON.parse(l.trim().replace(/,$/, '')));
  } catch { return []; }
})();
const MAP_NAMES = Object.fromEntries(MAPS.map((m) => [m.id, m.name]));
HUB.bankTown = map => {
  const here = HUB.mapInfo(map);
  if (!here) return null;
  return here.kind === 'town' ? map : MAPS.find(m => m.kind === 'town' && m.region === here.region)?.id;
};
HUB.maps = () => MAPS;
HUB.isTown = (map) => !!MAPS.find((x) => x.id === map && x.kind === 'town');
HUB.mapInfo = (map) => MAPS.find((x) => x.id === map) || null; // { id, name, region, kind, min, max } (wiki /maps)
HUB.isFieldMap = (map) => !!MAPS.find((x) => x.id === map && x.kind === 'field'); // a farm map (not a town, boss room or special map)
HUB.mapName = function mapName(id) { return MAP_NAMES[id] || String(id || '?').split('_').map((w) => w && w[0].toUpperCase() + w.slice(1)).join(' '); };

// timers: "about to spawn" heads-up, and spawns we can tell from the clock alone
HUB.bossTick = function bossTick() {
  const s = HUB.store.data.settings;
  const now = Date.now();
  const lead = s.bossLeadMinutes * 60000;
  for (const b of HUB.bosses.field.values()) {
    if (b.closed || !b.until) continue;
    const left = b.until - now;
    const soon = `${b.mobType}@${b.map}`; // not the time: the game re-estimates it every minute
    HUB.bosses.lastSoon = HUB.bosses.lastSoon || new Map();
    if (left > 0 && left <= lead && !(HUB.bosses.lastSoon.has(soon) && now - HUB.bosses.lastSoon.get(soon) < 20 * 60 * 1000)) {
      HUB.bosses.lastSoon.set(soon, now);
      HUB.notify(null, 'fieldBoss', `♛ บอสสนาม ${b.name} จะเกิดในอีก ~${Math.max(1, Math.round(left / 60000))} นาที · ${HUB.mapName(b.map)}`);
    }
    if (left <= 0 && left > -60000) HUB.bossUp(b);
  }
  for (const w of HUB.bosses.world.values()) {
    const start = w.state === 'live' ? 0 : w.nextAt || w.startAt;
    const left = start - now;
    const soon = `wsoon:${w.kind}:${start}`;
    if (start && left > 0 && left <= lead && !HUB.bosses.sent.has(soon)) {
      HUB.bosses.sent.add(soon);
      HUB.notify(null, 'worldBoss', `🌋 World Boss ${w.name} จะเริ่มในอีก ~${Math.max(1, Math.round(left / 60000))} นาที`);
    }
  }
  if (HUB.bosses.sent.size > 500) HUB.bosses.sent.clear();
  // ask the game for the field-boss board (what its atlas map asks), from one account, once a minute
  if (now - HUB.bosses.queriedAt > 60000 && (s.notify.fieldBoss || HUB.visible(HUB.dashboard) || HUB.farmPlanWantsBosses?.())) {
    const first = HUB.openGames().find(([, g]) => g.inGame && g.status === 'online' && !g.demo);
    if (first) { HUB.bosses.queriedAt = now; HUB.sendInput(first[0], { type: 'fieldBossQuery' }); }
  }
};

const r5 = (ms) => Math.round(ms / 5000) * 5000; // countdowns in 5 s steps: the state only changes when the display would
HUB.bossView = function bossView() {
  const now = Date.now();
  return {
    field: [...HUB.bosses.field.values()]
      .filter((b) => !b.closed)
      .map((b) => ({ name: b.name, map: b.map, up: !b.until || b.until <= now, inMs: b.until ? r5(Math.max(0, b.until - now)) : 0, killer: b.killer }))
      .sort((a, b) => (a.up === b.up ? a.inMs - b.inMs : a.up ? -1 : 1)),
    world: [...HUB.bosses.world.values()].map((w) => ({
      name: w.name, kind: w.kind, state: w.state, fighters: w.fighters, hpFrac: w.hpFrac,
      inMs: w.state === 'live' ? 0 : r5(Math.max(0, (w.nextAt || w.startAt) - now)), endsInMs: w.endsAt ? r5(Math.max(0, w.endsAt - now)) : 0,
    })),
  };
};
