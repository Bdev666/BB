const HUB = require('../core/hub');

// ---------- world boss mode: every online account into the arena (the game's own "join (free)") ----------
// joins with the game's worldBossWarp, turns AUTO on in the arena, and when the event ends takes the
// accounts that BinderDash sent back to where they were (the game's "leave") with AUTO on again
HUB.mapOf = (g) => (g.data && g.data.stats && g.data.stats.map) || '';
// where the account goes back to after this boss: the farm spot of a way back still pending, else the last trip's start
// (when not an arena), else where it stands now
HUB.bossOrigin = function bossOrigin(g, before, me) {
  const keep = g.loopBack && g.loopBack.why === 'boss' && !g.loopBack.arrived ? g.loopBack : null;
  const prev = g.bossTrip && g.bossTrip.from && !HUB.WORLD_ARENAS.has(g.bossTrip.from) ? g.bossTrip : null;
  return keep ? { from: keep.map, x: keep.x, y: keep.y } : prev ? { from: prev.from, x: prev.x, y: prev.y } : { from: before, x: me.x, y: me.y };
};
HUB.worldBossGo = async function worldBossGo(kind, reason = 'ปุ่ม') {
  const out = [];
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online') continue;
    if (HUB.inRaid(g)) { HUB.log.info(`acc ${id}: world boss -> not sent: it is in a Raid room`); continue; } // leaving a Raid room costs the whole run
    const name = g.data.stats.name || HUB.account(id).name;
    const before = HUB.mapOf(g);
    const me = (g.data.world && g.data.world.self) || {};
    // the place the account really farms: when this trip comes before the way back from the last one (two bosses back to back in
    // a log), the account stands on a map it only passed through; remember the farm spot, not that
    g.bossTrip = { kind, ...HUB.bossOrigin(g, before, me), at: Date.now() };
    HUB.log.info(`acc ${id}: world boss -> ${HUB.WORLD_ARENAS.has(before) ? 'already in the arena (went in by hand)' : `going in, from ${before}${me.x != null ? ` at ${Math.round(me.x)},${Math.round(me.y)}` : ''}`}`);
    out.push({ id, name, from: before });
  }
  HUB.log.info(`world boss ${kind}: sent ${out.length} account(s) in (${reason})`);
  // once there: walk up to the boss first (AUTO only fights inside 16 tiles of where it was switched on,
  // and the arena's warp-in point is farther than that), then AUTO on; say who did not get in
  // a log showed 2 of 3 accounts still loading the arena at 7 s: they were taken as "did not get in",
  // so nobody walked them to the boss or took them back after (one stood idle 16 minutes in the arena)
  // each account on its own: as soon as it is in the arena, walk it to the boss (3 minutes at most, asking again
  // every 30 s: a warp asked before the start may only go through when the boss starts)
  const missed = [];
  Promise.all(out.map(async (o, n) => {
    const g = HUB.games.get(o.id); if (!g) return;
    await HUB.sleep(n * 400); // a little apart
    if (!HUB.WORLD_ARENAS.has(HUB.mapOf(g))) {
      // the town first, then the arena: the arena warp asked straight from a field map did not always go through (an account
      // waited 3 minutes and never got in, twice); from a town it does. Warping is free with Premium; without it the
      // account asks for the arena from where it stands (no Gold spent by itself)
      const town = HUB.townFor(HUB.mapOf(g));
      if (town && HUB.mapOf(g) !== town && HUB.isPremium(o.id, g)) {
        if ((await HUB.liveUi(o.id)).auto) await HUB.gameCommand(o.id, 'auto', {}); // AUTO off: it would walk off in town
        await HUB.sendInput(o.id, { type: 'warpTo', mapId: town });
        for (let i = 0; i < 25 && HUB.mapOf(g) !== town; i++) await HUB.sleep(1000); // eslint-disable-line no-await-in-loop
        HUB.log.info(`acc ${o.id}: world boss -> ${HUB.mapOf(g) === town ? `warped to ${town} first` : `town warp to ${town} did not show in 25 s, asking for the arena anyway`}`);
      }
    }
    // One ask, then wait for the game's answer (it either moves the account within ~10 s or says why not in a notice). Ask again
    // only after a refusal, once the wait the game named has passed (a cooldown "N s" in its text), or when 12 s brought neither.
    // Before the boss starts there is nothing to ask: wait for it to go live, then ask at once.
    let asked = 0; let saidAt = 0;
    const isLive = () => (HUB.bosses.world.get(kind) || {}).state === 'live';
    const ask = async () => {
      await HUB.warpGap(g); // the arena warp is a warp like the town one: after its cooldown
      const at = Date.now(); asked++;
      await HUB.sendInput(o.id, { type: 'worldBossWarp', enter: true, kind });
      if (asked === 1) HUB.log.info(`acc ${o.id}: world boss -> asked the game to warp in, from ${HUB.mapOf(g)}`);
      for (let k = 0; k < 24; k++) { // up to 12 s for the answer
        await HUB.sleep(500); // eslint-disable-line no-await-in-loop
        if (HUB.WORLD_ARENAS.has(HUB.mapOf(g)) || !g.bossTrip) return 0;
        const nt = g.lastNotice && g.lastNotice.at >= at ? g.lastNotice.text : '';
        if (nt) {
          if (Date.now() - saidAt > 20000) { saidAt = Date.now(); HUB.log.info(`acc ${o.id}: world boss warp (ask ${asked}) -> the game said: ${nt}`); }
          const m = /(\d+)\s*(?:วินาที|วิ|s\b)/i.exec(nt);
          return m ? Math.min(60, Number(m[1]) + 1) : 4; // the wait it named, else a short one
        }
      }
      return 0;
    };
    const until = Date.now() + 4 * 60000; let pause = 0; let wasLive = isLive();
    while (Date.now() < until) {
      if (!g.bossTrip) return; // stopped meanwhile
      if (HUB.WORLD_ARENAS.has(HUB.mapOf(g))) { HUB.log.info(`acc ${o.id}: world boss -> in the arena after ${asked} ask(s)`); await HUB.walkToBossThenAuto(o.id, kind); return; }
      const live = isLive();
      if (live && !wasLive) pause = 0; // it just started: ask at once
      wasLive = live;
      if (!g.data.stats.dead && Date.now() >= pause && (asked === 0 || live)) pause = Date.now() + 1000 * (await ask()) ; // eslint-disable-line no-await-in-loop
      await HUB.sleep(500); // eslint-disable-line no-await-in-loop
    }
    missed.push(o.name); g.bossTrip = null;
    HUB.log.info(`acc ${o.id}: world boss -> not in the arena after 4 min (on ${HUB.mapOf(g) || '?'}, ${g.data.stats.dead ? 'DEAD' : 'alive'}, Lv ${g.data.stats.level || '?'}, status ${g.status}, asked ${asked} times)`);
  })).then(() => { if (missed.length) HUB.notify(null, 'worldBoss', `🌋 เข้า World Boss ไม่ได้: ${missed.join(', ')} (เลเวลไม่ถึง / วาร์ปไม่สำเร็จใน 4 นาที)`); }).catch((e) => HUB.log.warn(`world boss go: ${e.message}`));
  return { ok: true, sent: out.length, accounts: out };
};
// where to stand: next to the world boss; if it is not in sight, the middle of the monsters around
const BOSS_SPOT_JS = (type) => `(() => { try { const g = window.__game; const st = g.state(); const me = g.me(); if (!st || !me) return null;
  const all = []; st.mobs.forEach((m) => all.push(m));
  const kind = (m) => m.mobType || m.type || '';
  const biggest = all.slice().sort((a, b) => (b.maxHp || 0) - (a.maxHp || 0))[0];
  const boss = all.find((m) => kind(m) === ${JSON.stringify(type)}) || all.find((m) => /colossus|titan/i.test(kind(m))) || (biggest && biggest.maxHp > 1e6 ? biggest : null);
  let x, y, how;
  if (boss) { x = boss.x; y = boss.y; how = 'boss'; } else if (all.length) { x = all.reduce((t, m) => t + m.x, 0) / all.length; y = all.reduce((t, m) => t + m.y, 0) / all.length; how = 'mobs'; } else return { me: [me.x, me.y], none: true };
  return { x: Math.round(x), y: Math.round(y), how, d: Math.hypot(x - me.x, y - me.y), me: [Math.round(me.x), Math.round(me.y)] }; } catch (e) { return null; } })()`;
HUB.walkToBossThenAuto = async function walkToBossThenAuto(id, kind, again = false) {
  const g = HUB.games.get(id); if (!g || !g.win || g.win.isDestroyed()) return;
  if (g.bossTrip) g.bossTrip.entered = true; // it got into the arena: from now on "not in the arena" means it was taken out
  const type = HUB.WORLD_TYPES[kind] || '';
  let spot = null;
  if (again) { // got up again: only walk when it woke up out of AUTO's reach (16 tiles) of the boss
    spot = await HUB.pageRun(g, BOSS_SPOT_JS(type), 'BOSS_SPOT_JS');
    if (!spot || spot.how !== 'boss' || spot.d <= 12) { if (!(await HUB.liveUi(id)).auto) await HUB.gameCommand(id, 'auto', {}); return; }
    HUB.log.info(`acc ${id}: world boss -> up again ${Math.round(spot.d)} tiles from the boss, walking back`);
  }
  if ((await HUB.liveUi(id)).auto) await HUB.gameCommand(id, 'auto', {}); // AUTO off while walking (it would stop to fight on the way)
  // in early (before it spawns): wait for the boss to show up, up to ~3 minutes
  for (let i = 0; i < (again ? 3 : 60); i++) {
    spot = await HUB.pageRun(g, BOSS_SPOT_JS(type), 'BOSS_SPOT_JS'); // eslint-disable-line no-await-in-loop
    if (spot && spot.how === 'boss') break;
    if (i === 0) HUB.log.info(`acc ${id}: world boss not in sight yet -> waiting for it`);
    await HUB.sleep(3000); // eslint-disable-line no-await-in-loop
  }
  for (let i = 0; i < 15; i++) { // up to ~30 s
    spot = await HUB.pageRun(g, BOSS_SPOT_JS(type), 'BOSS_SPOT_JS'); // eslint-disable-line no-await-in-loop
    if (!spot || spot.none) { await HUB.sleep(2000); continue; } // eslint-disable-line no-await-in-loop
    if (spot.d <= 5) break;
    await HUB.sendInput(id, { type: 'moveTo', x: spot.x + (spot.how === 'boss' ? 2 : 0), y: spot.y }); // eslint-disable-line no-await-in-loop
    await HUB.sleep(2000); // eslint-disable-line no-await-in-loop
  }
  HUB.log.info(`acc ${id}: world boss -> walked to the ${spot && spot.how ? spot.how : 'arena'}${spot && spot.d != null ? ` (${Math.round(spot.d)} tiles left)` : ''}, AUTO on`);
  if (!(await HUB.liveUi(id)).auto) await HUB.gameCommand(id, 'auto', {});
};
// one account's way out of a world boss: leave the arena (when still in it), remember the farm spot, AUTO on again
async function leaveBoss(id, g, kind, why) {
  const inArena = g.inGame && !g.demo && HUB.WORLD_ARENAS.has(HUB.mapOf(g));
  if (inArena) { await HUB.warpGap(g); await HUB.sendInput(id, { type: 'worldBossWarp', enter: false, kind }); }
  HUB.log.info(`acc ${id}: world boss over (${why}) -> ${inArena ? 'left the arena' : 'already out'} (back toward ${g.bossTrip ? g.bossTrip.from : 'town'})`);
  if (g.bossTrip && g.bossTrip.from && !HUB.WORLD_ARENAS.has(g.bossTrip.from)) g.loopBack = { map: g.bossTrip.from, x: g.bossTrip.x, y: g.bossTrip.y, at: Date.now(), done: false, why: 'boss' };
  g.bossTrip = null;
  setTimeout(async () => { if (!(await HUB.liveUi(id)).auto) HUB.gameCommand(id, 'auto', {}); }, 8000);
}
async function worldBossLeave(kind) {
  for (const [id, g] of HUB.openGames()) {
    const inArena = g.inGame && !g.demo && HUB.WORLD_ARENAS.has(HUB.mapOf(g));
    if (!(g.bossTrip && g.bossTrip.kind === kind) && !inArena) continue;
    await leaveBoss(id, g, kind, 'event ended'); // eslint-disable-line no-await-in-loop
    await HUB.sleep(400); // eslint-disable-line no-await-in-loop
  }
}
// The end of the event is seen from the game's boss message; when that message is missed (a log: a boss ended at 22:37, the
// accounts stood in town 40 minutes with the driver still "world boss", AUTO off and no way back), the accounts' own state
// says it: they were in the arena and are not any more, or the event is not live and has not been for a while, or it is just
// far too long. Checked every 15 s.
HUB.bossWatchdog = async function bossWatchdog() {
  const now = Date.now();
  for (const [id, g] of HUB.openGames()) {
    const trip = g.bossTrip; if (!trip || !g.inGame || g.demo || g.leaving) continue;
    const inArena = HUB.WORLD_ARENAS.has(HUB.mapOf(g));
    const w = HUB.bosses.world.get(trip.kind);
    let why = '';
    if (trip.entered && !inArena && now - trip.at > 60000) why = 'the game took it out of the arena';
    else if (inArena && w && w.state !== 'live' && now - (w.seenAt || now) > 60000 && now - trip.at > 120000) why = 'the event is not live any more';
    else if (inArena && w && w.state === 'live' && w.endsAt && now > w.endsAt + 180000 && now - (w.seenAt || now) > 120000 && now - trip.at > 120000) why = 'the game stopped reporting the event after its end time';
    else if (now - trip.at > 25 * 60000) why = 'too long';
    if (!why) continue;
    g.leaving = true;
    try { await leaveBoss(id, g, trip.kind, why + ' (watchdog)'); } finally { g.leaving = false; } // eslint-disable-line no-await-in-loop
  }
};

HUB.onWorldBoss = function onWorldBoss(v) {
  // the event's real length (start -> end) for the Build Lab
  if (v.state === 'live' && v.startAt && v.endsAt && v.endsAt > v.startAt && HUB.WORLD_TYPES[v.kind]) {
    const wl = HUB.store.data.worldLen || (HUB.store.data.worldLen = {});
    const sec = Math.round((v.endsAt - v.startAt) / 1000);
    if (wl[HUB.WORLD_TYPES[v.kind]] !== sec) { wl[HUB.WORLD_TYPES[v.kind]] = sec; HUB.store.save(); }
  }
  const before = HUB.bosses.world.get(v.kind);
  HUB.bosses.world.set(v.kind, { ...v, seenAt: Date.now(), goneFor: before && before.goneFor });
  if (!before || before.state !== v.state) HUB.log.info(`world boss ${v.kind}: ${before ? before.state : 'first seen'} -> ${v.state}${v.hpFrac != null ? ` (HP ${Math.round(v.hpFrac * 100)}%)` : ''}${v.endsAt ? `, ends ${new Date(v.endsAt).toISOString().slice(11, 19)}Z` : ''}`); // the state changes are in the log, so a missed end can be told from a missing message
  if (before && before.state !== 'live' && v.state === 'live') {
    HUB.notify(null, 'worldBoss', `🌋 World Boss ${v.name} เริ่มแล้ว · เข้าร่วม ${v.fighters} คน${HUB.store.data.settings.worldBossAuto ? ' · ส่งทุกบัญชีไปตีแล้ว' : ''}`);
    if (HUB.store.data.settings.worldBossAuto && !(before.goneFor && Math.abs((v.startAt || 0) - before.goneFor) < 5 * 60 * 1000)) HUB.worldBossGo(v.kind, 'เริ่มเอง');
  }
  if (before && before.state === 'live' && v.state !== 'live' && HUB.store.data.settings.worldBossReturn !== false) worldBossLeave(v.kind);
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
// the town to warp to before a world boss: the one the game put this farm map's accounts in after the last boss (learned),
// else the first town of the map's region
HUB.townFor = function townFor(map) {
  const seen = (HUB.store.data.bossTowns || {})[map]; if (seen) return seen;
  const m = MAPS.find((x) => x.id === map); if (!m) return null;
  if (m.kind === 'town') return m.id;
  const t = MAPS.find((x) => x.kind === 'town' && x.region === m.region);
  return t ? t.id : null;
};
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
    // go in 1 minute early: the trip in (back to town first, then the warp) can take a while
    const early = `wgo:${w.kind}:${start}`;
    if (s.worldBossAuto && start && left > 0 && left <= 75000 && !HUB.bosses.sent.has(early)) {
      HUB.bosses.sent.add(early); w.goneFor = start;
      HUB.worldBossGo(w.kind, 'ก่อนเกิด 1 นาที');
    }
  }
  if (HUB.bosses.sent.size > 500) HUB.bosses.sent.clear();
  // ask the game for the field-boss board (what its atlas map asks), from one account, once a minute
  if (now - HUB.bosses.queriedAt > 60000 && (s.notify.fieldBoss || HUB.visible(HUB.dashboard))) {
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
