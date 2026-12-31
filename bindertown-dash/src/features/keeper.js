const HUB = require('../core/hub');

// ---------- the character keeper: learns how each character normally farms, and steps in when it goes wrong ----------
// 16 Dec, the player: "a bot that learns the character and its play, and takes over when something goes wrong while it farms".
// LEARNS, per character and map, from the farm ledger (farm.js: every clean farming minute, 10 days): kills per minute (median of the
// minutes, so one slow or lucky minute does not move it) and the usual farm map. A map needs 30 farming minutes before it is trusted.
// WATCHES once a minute what the character does now (kills of the last 10 minutes, deaths of the last 30, dead, online, AUTO).
// STEPS IN, one rung at a time, and writes down why (the program reviewer reads it):
//   · dead for over a minute and nothing got it up          -> the game's respawn button: on the spot when allowed (Gold) or free, else back to town
//   · kills under 35% of what it normally does here, 10 min -> AUTO off / on (the game's own button)
//   · still low 15 minutes after that                        -> tells the player what it sees (deaths? potions? weight? crowd?)
//   · dying far more than it normally does here              -> tells the player (respawning stays on)
// What it never does: walk the character anywhere (16 Dec: the player chose where it farms), reload the page for a slow farm (reload is
// only for a stuck page or a lost connection - farm.js stuckCheck / reconnect.js), spend anything, or act while the player is at the
// game window, while another system drives (Raid, bounty, refine) or on a town / boss / arena map.

const LOW_SHARE = 0.35;       // under this share of the learned kill rate = low
const LOW_MIN = 10;           // ... for this many minutes
const MIN_LEARNED = 30;       // farming minutes on a map before its rate is trusted
const DEAD_MS = 60000;
const median = (a) => { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; };

// what this character normally does: { map -> { kpm, minutes } } and its usual map (most farming minutes in the last 3 days)
HUB.keeperLearned = function keeperLearned(accId) {
  const out = {}; let home = null; let best = 0; const since = Math.floor(Date.now() / 60000) - 3 * 1440;
  for (const [key, rows] of Object.entries(HUB.store.data.farm || {})) {
    const i = key.indexOf(':'); if (Number(key.slice(0, i)) !== Number(accId)) continue;
    const map = key.slice(i + 1); if (!rows.length) continue;
    out[map] = { kpm: +median(rows.map((r) => r[4] || 0)).toFixed(1), minutes: rows.length };
    const recent = rows.filter((r) => r[0] >= since).length;
    if (recent > best) { best = recent; home = map; }
  }
  return { maps: out, home };
};

const K = (g) => g.keeper || (g.keeper = { state: 'ok', note: '', fixes: [], lowSince: 0, kickedAt: 0, toldAt: 0, deathToldAt: 0 });
function fix(id, g, what, text) {
  const k = K(g); const now = Date.now();
  k.fixes = k.fixes.filter((f) => now - f.at < 6 * 3600000).concat({ at: now, what, text }).slice(-50);
  HUB.log.info(`acc ${id}: KEEPER ${what}: ${text}`);
  g.data.log('other', `🛡 ผู้คุมตัวละคร: ${text}`);
  if (HUB.botSay) HUB.botSay('keeper', `${g.data.stats.name || id}: ${text}`, id);
}
// the other fixers (AUTO stuck, AUTO back on, page reload) write here too: one journal per character
HUB.keeperNote = (id, g, what, text) => { try { fix(id, g, what, text); } catch { /* never in the way of the fix itself */ } };
const atWindow = HUB.atWindow;

HUB.keeperCheck = async function keeperCheck(id, g) {
  const k = K(g); const now = Date.now(); const st = g.data.stats;
  if (!g.inGame || g.demo) return;
  const set = HUB.store.data.settings;
  if (set.keeper === false) { k.state = 'off'; k.note = 'ปิดอยู่ (เปิดได้ที่หน้า 🤖 บอท)'; return; }
  if (g.status !== 'online') { k.state = 'wait'; k.note = 'รอเชื่อมต่อ (ระบบต่อใหม่ดูแลอยู่)'; return; }
  g.killTimes = (g.killTimes || []).filter((t) => now - t < 30 * 60000);
  if (HUB.pvpOwnsDeath?.(id, g)) { k.state = 'fix'; k.note = g.pvp.note; k.deadSince = 0; return; } // the CH10 return presses town itself
  // 1) dead and not up: the respawn button (the game's own Auto Respawn and respawn.js normally do it within seconds)
  if (st.dead) {
    if (!k.deadSince) k.deadSince = now;
    if (set.keeperRespawn !== false && now - k.deadSince > DEAD_MS && (!k.respawnAt || now - k.respawnAt > DEAD_MS)) {
      k.respawnAt = now; fix(id, g, 'respawn', `ตายค้างเกิน 1 นาที · กดเกิดให้`);
      const r = await HUB.runCommand(id, 'respawn', {}).catch(() => null);
      if (r && !r.ok) fix(id, g, 'tell', `กดเกิดยังไม่สำเร็จ: ${r.error}`);
    }
    k.state = 'fix'; k.note = 'ตายอยู่ รอเกิด'; return;
  }
  k.deadSince = 0;
  const map = HUB.mapOf(g); const L = HUB.keeperLearned(id); const here = L.maps[map];
  const field = HUB.isFieldMap && HUB.isFieldMap(map) && !(HUB.WORLD_ARENAS && HUB.WORLD_ARENAS.has(map));
  const driver = HUB.driverOf(g);
  if (!field || driver || g.humanCheck || g.pvp?.hold || HUB.depositHeld?.(g)) { k.state = 'ok'; k.note = driver ? `ระบบอื่นคุมอยู่ (${HUB.DRIVE_TH[driver] || driver})` : 'ไม่ได้อยู่แมพฟาร์ม'; k.lowSince = 0; return; }
  if (!here || here.minutes < MIN_LEARNED) { k.state = 'learn'; k.note = `กำลังเรียนรู้แมพนี้ (${here ? here.minutes : 0}/${MIN_LEARNED} นาที)`; k.lowSince = 0; return; }
  // nothing done at all for 3 minutes is the AUTO-stuck fix's (farm.js stuckCheck: off/on, then a reload): not done twice
  if (now - HUB.lastAction(g) > 3 * 60000 || (g.kickAt && now - g.kickAt < 10 * 60000 && !(k.kickedAt && g.kickAt === k.kickedAt))) { k.state = 'fix'; k.note = 'ระบบแก้ AUTO ค้างกำลังดูแล'; return; }
  // 2) farming slower than it normally does here
  const kills10 = g.killTimes.filter((t) => now - t < LOW_MIN * 60000).length; const want = here.kpm * LOW_MIN;
  if (k.map !== map) { k.map = map; k.mapSince = now; k.lowSince = 0; }
  const since = Math.max(g.inGameAt || 0, k.mapSince || 0); // a fresh map / login gets its first 10 minutes
  const deaths30 = (g.deathLog || []).filter((t) => now - t < 30 * 60000).length;
  if (now - since > LOW_MIN * 60000 && want >= 10 && kills10 < want * LOW_SHARE) {
    if (!k.lowSince) k.lowSince = now;
    if (atWindow(g)) { k.state = 'watch'; k.note = 'ฆ่าช้ากว่าปกติ แต่มีคนอยู่หน้าเกม: ไม่แตะ'; return; }
    // fishing / gathering on a farm map kills nothing on purpose (the game's AUTO modes): not a slow farm
    const ui0 = await HUB.liveUi(id);
    if (ui0.mode === 'fish' || ui0.mode === 'gather') { k.state = 'ok'; k.note = ui0.mode === 'fish' ? 'กำลังตกปลา (AUTO)' : 'กำลังเก็บของ (AUTO)'; k.lowSince = 0; return; }
    if (ui0.sleeping) { k.state = 'ok'; k.note = 'หน้าจอพักอยู่'; return; }
    if (set.keeperKick !== false && (!k.kickedAt || now - k.kickedAt > 30 * 60000)) {
      k.kickedAt = now; g.kickAt = now; // the stuck fix waits too
      fix(id, g, 'autoKick', `ฆ่า ${kills10} ตัวใน ${LOW_MIN} นาที (ปกติที่นี่ ~${Math.round(want)}) · ปิด/เปิด AUTO ใหม่`);
      if (ui0.auto) { await HUB.gameCommand(id, 'auto', {}); await HUB.sleep(1500); }
      await HUB.setAuto(id, true);
      k.state = 'fix'; k.note = 'ฆ่าช้ากว่าปกติ · เพิ่งปิด/เปิด AUTO ใหม่'; return;
    }
    if (set.keeperTell !== false && now - (k.kickedAt || since) > 15 * 60000 && (!k.toldAt || now - k.toldAt > 2 * 3600000)) {
      k.toldAt = now;
      const w = Number(st.weightPct); const hints = [];
      if (deaths30 >= 3) hints.push(`ตาย ${deaths30} ครั้งใน 30 นาที`);
      if (g.alerts.has('potion') || g.potionStopped) hints.push('ยาใกล้หมด/หมด');
      if (Number.isFinite(w) && w >= 90) hints.push(`กระเป๋า ${Math.round(w)}%`);
      if (!hints.length) hints.push('อาจมีคนแย่งมอน หรือมอนเกิดช้า');
      fix(id, g, 'tell', `ยังฆ่าช้า ${kills10}/${Math.round(want)} ตัวใน ${LOW_MIN} นาที หลังรีเซ็ต AUTO แล้ว · ${hints.join(' · ')}`);
      HUB.notify(id, 'idle', `🛡 ${st.name || id}: ฟาร์มที่ ${HUB.mapName(map)} ช้ากว่าปกติมาก (${kills10} ตัว/${LOW_MIN} นาที จากปกติ ~${Math.round(want)}) · ${hints.join(' · ')}`);
    }
    k.state = 'watch'; k.note = `ฆ่าช้ากว่าปกติ (${kills10}/${Math.round(want)} ใน ${LOW_MIN} นาที)`; return;
  }
  k.lowSince = 0;
  // 3) dying much more than it normally does here (respawning stays on: the player's rule)
  if (set.keeperTell !== false && deaths30 >= 6 && (!k.deathToldAt || now - k.deathToldAt > 2 * 3600000)) {
    k.deathToldAt = now;
    fix(id, g, 'tell', `ตาย ${deaths30} ครั้งใน 30 นาทีที่ ${HUB.mapName(map)}`);
    HUB.notify(id, 'deathRate', `🛡 ${st.name || id}: ตาย ${deaths30} ครั้งใน 30 นาทีที่ ${HUB.mapName(map)} (ค่าเกิด ~${(deaths30 * 5000).toLocaleString('en-US')} G) · เกิดที่เดิมยังเปิดอยู่ ลองดูของ/แมพ`);
  }
  k.state = 'ok';
  k.note = `ปกติ · ${Math.round(kills10 / LOW_MIN * 10) / 10} ตัว/นาที (เรียนรู้: ~${here.kpm} จาก ${here.minutes} นาที)${L.home && L.home !== map ? ` · แมพประจำ ${HUB.mapName(L.home)}` : ''}`;
};

HUB.keeperTick = async function keeperTick() {
  // every account on its own: one waiting on a respawn press or a reload never holds the others up
  await Promise.all(HUB.openGames().map(([id, g]) => HUB.perAccount('keeper', id, g, () => HUB.keeperCheck(id, g))));
};
HUB.keeperText = function keeperText() {
  const TH = { ok: '✅', learn: '📚', watch: '👀', fix: '🔧', wait: '⏳', off: '⏸' };
  const rows = HUB.openGames().filter(([, g]) => g.inGame && !g.demo).map(([id, g]) => {
    const k = K(g); const n = k.fixes.filter((f) => Date.now() - f.at < 3600000).length;
    return `${TH[k.state] || '•'} ${g.data.stats.name || id}: ${k.note || 'รอรอบแรก'}${n ? ` · แก้ไป ${n} ครั้งใน 1 ชม.` : ''}`;
  });
  return ['🛡 ผู้คุมตัวละคร', ...(rows.length ? rows : ['ไม่มีบัญชีที่อยู่ในเกม'])].join('\n');
};

// everything the 🤖 bots panel shows: switches, what each bot did, per character
HUB.botsInfo = function botsInfo() {
  const s = HUB.store.data.settings; const now = Date.now();
  const sw = {}; for (const k of ['watcher', 'watcherHourly', 'marketBot', 'keeper', 'keeperRespawn', 'keeperKick', 'keeperTell', 'auditReview']) sw[k] = s[k] !== false;
  const chars = HUB.openGames().filter(([, g]) => g.inGame && !g.demo).map(([id, g]) => {
    const k = K(g); const L = HUB.keeperLearned(id); const map = HUB.mapOf(g); const here = L.maps[map];
    return {
      id, name: HUB.charName(id, g), state: k.state || 'ok', note: k.note || 'รอรอบแรก',
      map: HUB.mapName(map), learned: here || null, home: L.home && L.home !== map ? HUB.mapName(L.home) : '',
      premium: !!HUB.isPremium(id, g), screen: HUB.watchScreen ? HUB.watchScreen(id, g) : [], listings: g.listingCheck ? { ...g.listingCheck, rows: g.listingCheck.rows.slice(0, 60) } : null, fixes: (k.fixes || []).filter((f) => now - f.at < 6 * 3600000).slice(-10).reverse(),
    };
  });
  const W = HUB.watcherState || {};
  return { switches: sw, listMin: s.listMin, watcher: { rounds: W.rounds || 0, looks: W.looks || 0, lastAt: W.lastAt || 0, since: W.since || 0 }, timeline: HUB.botTimeline ? HUB.botTimeline(80) : [], market: HUB.marketBotStats(), chars, audit: HUB.auditToday() };
};
