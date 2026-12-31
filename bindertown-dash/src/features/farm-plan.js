const HUB = require('../core/hub');
const NAMES = require('../game-names');
const { MOBS } = require('../mob-table');

// ---------- the farm plan and the Mini Boss queue, per account and character ----------
// Plan = where it farms (map + one monster) and which mini bosses it goes for. Walking, the farm spot and the way back are
// the same mechanism as the player's own buttons (farm-trip.js). Spawn times come from the game's fieldBosses board only; a
// boss counts as dead only when the game says so (a kill of it, or its new respawn timer after it was up), never by the clock.
// The plan switches AUTO on only while it is running: stopping it (or any AUTO-off order) takes that right away at once.
const MIN = 60000;
HUB.farmPlanTiming = { lead: 3 * MIN, fresh: 3 * MIN, unknown: 10 * MIN, fighting: 30 * MIN, sameRound: 5 * MIN, retry: 20 * MIN };
const T = HUB.farmPlanTiming;
const who = (g) => String(g.data.stats.name || '');
const roleOf = (mob) => MOBS[mob]?.[0];
const isBoss = (mob) => ['boss', 'mini-boss'].includes(roleOf(mob));
const mobName = (mob) => NAMES.mobs[mob] || HUB.pretty(mob);
const routeTo = (map) => { const m = HUB.mapInfo(map); return !!m && m.kind !== 'special'; };

// monsters the plan may target on a map: the current patch's home list, plus what the game shows there right now
function mobsOn(map, g) {
  const out = new Map();
  for (const [mob, lo, hi] of NAMES.homes[map] || []) if (!isBoss(mob)) out.set(mob, { id: mob, name: mobName(mob), lo, hi });
  if (g?.adapter?.mobs && HUB.mapOf(g) === map) for (const m of g.adapter.mobs.values()) if (m.type && !isBoss(m.type) && !out.has(m.type)) out.set(m.type, { id: m.type, name: mobName(m.type), lo: m.level, hi: m.level });
  return [...out.values()];
}
const planMaps = (g) => HUB.maps().filter((m) => m.kind === 'field' && mobsOn(m.id, g).length);

const EMPTY = { map: '', mob: '', bosses: [], hunt: false };
function planOf(id, g) {
  const p = HUB.account(id)?.farmPlans?.[who(g)];
  return p ? { map: p.map || '', mob: p.mob || '', bosses: [...(p.bosses || [])], hunt: !!p.hunt } : { ...EMPTY, bosses: [] };
}
const active = (g) => !!g?.plan?.on;
// a boss round under way whose switch has been turned off: it may not go on, and may not switch AUTO on
const huntRevoked = (id, g, run) => !!run.round && !planOf(id, g).hunt;
const away = (g) => ['going', 'spawn', 'returning'].includes(g?.plan?.phase);

// the freshest board row of a boss (a roaming one may leave old rows on other maps)
function boardRow(mob, map) {
  let best = null;
  for (const row of HUB.bosses?.field.values() || []) if (row.mobType === mob && (!map || row.map === map) && (!best || row.seenAt > best.seenAt)) best = row;
  return best;
}
// what the queue can say about one boss right now. state: up | soon | later | waiting (no usable game data) | closed | done
function bossInfo(mob, run, now = Date.now()) {
  const row = boardRow(mob);
  const base = { mob, name: mobName(mob), map: row?.map || '', mapName: row?.map ? HUB.mapName(row.map) : '', until: 0 };
  const wait = (why) => ({ ...base, state: 'waiting', why });
  if (!row) return wait('รอข้อมูลเกม');
  if (now - row.seenAt > T.fresh) return wait('รอข้อมูลเกม · ตารางเก่า');
  if (row.closed) return { ...base, state: 'closed' };
  if (!row.map || !routeTo(row.map)) return wait('รอข้อมูลเกม · ไม่รู้ปลายทาง');
  const roam = HUB.roam?.get(mob);
  if (roam && now - roam.at <= T.fresh && roam.map !== row.map) return wait('รอข้อมูลเกม · ตำแหน่งไม่ตรงกัน');
  if (row.until && row.until < now - 2 * MIN) return wait('รอข้อมูลเกม · เวลาหมดอายุ');
  const done = run?.done.get(`${mob}@${row.map}`);
  if (done) {
    if ((row.until && row.until > done.spawnAt + T.sameRound) || now - done.at > T.retry) run.done.delete(`${mob}@${row.map}`);
    else return { ...base, until: row.until, state: 'done' };
  }
  const state = !row.until || row.until <= now ? 'up' : row.until - now <= T.lead ? 'soon' : 'later';
  return { ...base, until: row.until, killer: row.killer, state };
}
// the next boss to leave for: the one that spawns first; at the same time, the player's order
function dueBoss(run, list, now = Date.now()) {
  return list.map((mob, order) => ({ ...bossInfo(mob, run, now), order })).filter((b) => b.state === 'up' || b.state === 'soon')
    .sort((a, b) => (a.until || now) - (b.until || now) || a.order - b.order)[0] || null;
}

// put back the target switches and the AUTO range this plan changed. A later change of the player's stays
const RANGE_BACK_JS = (v) => `(() => { const box = document.getElementById('au-farm'); if (!box) return false; const on = box.querySelector('[data-farm].on'); if (!on || Number(on.dataset.farm) !== 0) return false;
  const b = box.querySelector('[data-farm="' + ${JSON.stringify(String(v))} + '"]'); if (b) b.click(); return !!b; })()`;
async function restoreRange(g, run) {
  if (run.prevRange == null) return;
  const v = run.prevRange; run.prevRange = null;
  await HUB.pageRun(g, HUB.farmRangeJS ? HUB.farmRangeJS(v, 0) : RANGE_BACK_JS(v), 'plan range back');
  await HUB.pageRun(g, RANGE_BACK_JS(v), 'plan range back (earlier layout)');
}
async function restoreAll(id, g, run) {
  await restoreRange(g, run);
  await HUB.mobFilterRestore(id, g);
}

function say(g, run, phase, note) {
  if (run.phase === phase && run.note === note) return;
  run.phase = phase; run.note = note; HUB.pushState();
}
function stop(id, g, run, why = '', { tidy = false, ordered = false } = {}) {
  if (!run.on) return;
  // a walk already sent to the game cannot be confirmed as stopped
  if (ordered && ['start', 'going', 'returning'].includes(run.phase)) why = 'ปิดแผนแล้ว · คำสั่งเดินที่ส่งไปแล้วอาจยังเดินต่อ';
  run.on = false; run.round = null; g.planDrive = false;
  say(g, run, why && !ordered ? 'blocked' : 'off', why || 'หยุดแผนแล้ว');
  HUB.log.info(`acc ${id}: farm plan stopped${why ? ` (${why})` : ''}`);
  if (tidy && g.win && !g.win.isDestroyed() && g.inGame) restoreAll(id, g, run).catch(() => {});
}
HUB.farmPlanStop = function farmPlanStop(id, why = '') {
  const g = HUB.games.get(id);
  if (g?.plan?.on) stop(id, g, g.plan, why, { tidy: true, ordered: true }); // the player's own order
  return { ok: true };
};

// throws as soon as the plan may no longer act: stopped, another account / character, dead, a question from the game, the player's hands
function guard(id, g, run) {
  return () => {
    if (g.plan !== run || !run.on) throw Error('หยุดแผนแล้ว');
    if (HUB.games.get(id) !== g || HUB.account(id) !== run.account || !g.inGame || g.status !== 'online' || who(g) !== run.char) throw Error('บัญชีหรือตัวละครเปลี่ยน');
    if (g.data.stats.dead) throw Error('ตัวละครตาย');
    if (huntRevoked(id, g, run)) throw Error('ปิดการล่า Mini Boss แล้ว');
    if (g.humanCheck) throw Error('เกมขอยืนยันว่าเป็นคน');
    if (HUB.atWindow(g) && (!g.wbFightEnd || HUB.handsSince(g, g.wbFightEnd))) throw Error('ผู้เล่นเข้าควบคุมหน้าเกม'); // hands of a World Boss fight do not count
  };
}
// switch AUTO on for the plan; an order to stop that lands while the click is on its way wins
async function autoOn(id, run, check) {
  check();
  if (!await HUB.setAuto(id, true, { unlessSleeping: true })) throw Error('เปิด AUTO ไม่ได้');
  if (!run.on || (HUB.games.get(id) && huntRevoked(id, HUB.games.get(id), run))) { await HUB.setAuto(id, false); throw Error('หยุดแผนแล้ว'); }
}
// only the plan's monster on; not confirmed in AUTO Settings = AUTO stays off
async function targetOnly(id, g, plan) {
  const r = await HUB.mobFilterOnly(id, g, plan.map, mobName(plan.mob));
  if (!r?.ok || !r.found) throw Error(`ยังยืนยันเป้าหมาย ${mobName(plan.mob)} ใน AUTO Settings ไม่ได้ · ไม่เปิด AUTO`);
}

// the walk to an exact spot, flagged as the other ways back are: without the flags the reviewer (auditor.js) refuses moveTo
async function walk(id, g, map, spot, check) {
  g.materialTrip = true; g.bagBusy = true;
  try { await HUB.walkToSpot(id, g, map, spot, true, check); } finally { g.materialTrip = false; g.bagBusy = false; }
}
// go to the remembered spot, set the target, then AUTO as it was saved
async function toFarm(id, g, run, check) {
  const spot = HUB.farmSpot(id, g);
  if (!spot) throw Error('ไม่มีจุดกลับที่ยืนยัน');
  const plan = planOf(id, g);
  await HUB.goToMap(id, g, spot.map, check);
  await walk(id, g, spot.map, spot, check);
  check();
  if (plan.mob && spot.map === plan.map) await targetOnly(id, g, plan);
  if (spot.auto) await autoOn(id, run, check);
  spot.pending = false; HUB.store.save();
}
// "start": to the plan's map, remember the spot, confirm the target, AUTO
async function startFarm(id, g, run, check) {
  const plan = planOf(id, g);
  if (plan.map) {
    say(g, run, 'going', `กำลังไป ${HUB.mapName(plan.map)}`);
    let spot = HUB.farmSpot(id, g);
    await HUB.goToMap(id, g, plan.map, check);
    if (spot?.map === plan.map) await walk(id, g, plan.map, spot, check);
    else spot = await HUB.takeFarmSpot(id, g);
    check();
    if (!spot) throw Error('อ่านพิกัดจุดฟาร์มไม่ได้');
    await targetOnly(id, g, plan);
    await autoOn(id, run, check);
    spot.auto = true; spot.pending = false; HUB.store.save();
  }
  say(g, run, plan.map ? 'farm' : 'wait', '');
}

// one boss: leave (the farm spot stays), walk, AUTO on and wait for the game's word
async function goBoss(id, g, run, boss, check) {
  const spot = HUB.farmSpot(id, g);
  const fromFarm = run.phase === 'farm' || run.phase === 'wait';
  const round = run.round = { mob: boss.mob, map: boss.map, name: boss.name, spawnAt: boss.until || Date.now(), departedAt: Date.now(), wasUp: !boss.until, killer: boss.killer || '', dead: false };
  say(g, run, 'going', `ไป ${boss.name} · ${boss.mapName}`);
  if (fromFarm) {
    const ui = await HUB.liveUi(id); check();
    spot.auto = !!ui.auto; spot.pending = true; HUB.store.save();
    await HUB.mobFilterRestore(id, g);
  }
  await HUB.goToMap(id, g, boss.map, check);
  check();
  const prev = await HUB.setFarmRange(g, 0);
  if (prev != null && prev !== 0 && run.prevRange == null) run.prevRange = prev;
  await autoOn(id, run, check);
  round.arrivedAt = Date.now();
  say(g, run, 'spawn', `รอ ${boss.name} · ${boss.mapName}`);
}
// '' = keep waiting · dead · closed · moved (the schedule changed) · unknown
function judge(round, now = Date.now()) {
  if (round.dead) return 'dead';
  const row = boardRow(round.mob, round.map);
  if (row && row.seenAt >= round.departedAt) {
    if (row.closed) return 'closed';
    if (!row.until) round.wasUp = true;
    else if (round.wasUp && row.until > now + MIN) return 'dead';
    else if (row.until > round.spawnAt + T.sameRound) {
      if (now >= round.spawnAt && row.killer && row.killer !== round.killer) return 'dead';
      if (row.until - now > T.lead) return 'moved';
    }
  }
  return now - Math.max(round.spawnAt, round.arrivedAt || 0) > (round.wasUp ? T.fighting : T.unknown) ? 'unknown' : '';
}
const RESULT = { dead: 'บอสตายแล้ว', closed: 'เกมปิดบอสรอบนี้', moved: 'ตารางบอสเลื่อน', unknown: 'ยืนยันผลบอสไม่ได้' };
function finishRound(run, result) {
  const r = run.round; if (!r) return;
  if (result !== 'moved') run.done.set(`${r.mob}@${r.map}`, { spawnAt: r.spawnAt, at: Date.now() });
  run.last = `${r.name}: ${RESULT[result] || result}`;
  run.round = null;
}

async function step(id, g, run) {
  if (run.busy || !run.on) return;
  if (g.wbDrive) return; // a World Boss round: the plan waits; the player's hands and deaths in that arena are not its concern
  // a CH10 death: the plan waits while the return leads the character, then goes on from the farm
  if (HUB.pvpOwnsDeath?.(id, g) || (g.data.stats.dead && HUB.pvpOnDeath?.(id, g))) { await suspend(g, run); return; }
  run.busy = true;
  const check = guard(id, g, run);
  try {
    check();
    run.diedAway = false;
    if (run.phase === 'start') { g.planDrive = true; await startFarm(id, g, run, check); g.planDrive = false; }
    const plan = planOf(id, g);
    if (run.phase === 'farm' || run.phase === 'wait') {
      const due = dueBoss(run, plan.hunt ? plan.bosses : []);
      const lock = HUB.driverOf(g) || (g.bagBusy || HUB.depositHeld?.(g) ? 'material' : null) || (g.travelling ? 'manual' : null);
      if (!due) say(g, run, run.phase, run.last || '');
      else if (lock) say(g, run, run.phase, `${due.name} ใกล้เกิด · รอ: กำลัง${HUB.DRIVE_TH[lock]}`);
      else if (!HUB.farmSpot(id, g)) say(g, run, run.phase, 'ยังไม่มีจุดกลับ · กด "จำจุดนี้" ก่อนจึงออกล่า');
      else {
        g.planDrive = true;
        await goBoss(id, g, run, due, check);
      }
    } else if (run.phase === 'spawn') {
      const result = judge(run.round);
      if (!result) return;
      finishRound(run, result);
      const next = dueBoss(run, plan.hunt ? plan.bosses : []);
      if (next) { run.phase = 'spawn'; await goBoss(id, g, run, next, check); } else await back(id, g, run, check);
    }
  } catch (e) {
    await failed(id, g, run, check, e);
  } finally { run.busy = false; }
}
async function back(id, g, run, check) {
  say(g, run, 'returning', `${run.last ? `${run.last} · ` : ''}กำลังกลับจุดฟาร์ม`);
  await restoreRange(g, run);
  // AUTO would fight on the way home
  if (!await HUB.setAuto(id, false)) throw Error('พัก AUTO ไม่สำเร็จ');
  await toFarm(id, g, run, check);
  g.planDrive = false;
  say(g, run, planOf(id, g).map ? 'farm' : 'wait', run.last || '');
}
async function suspend(g, run) {
  if (run.phase === 'farm' || run.phase === 'wait') return;
  run.diedAway = true; // pvp-return.js stops the plan if this turns out to be another channel
  finishRound(run, 'ตายระหว่างทาง');
  run.phase = run.account.farmPlans?.[run.char]?.map ? 'farm' : 'wait'; g.planDrive = false;
  await restoreRange(g, run);
}
// a boss trip that could not be made goes home once; anything else (or a failed way home) stops the plan with the reason
async function failed(id, g, run, check, error) {
  if (!run.on || g.plan !== run) return;
  if (HUB.pvpOwnsDeath?.(id, g) || (g.data.stats.dead && HUB.pvpOnDeath?.(id, g))) { await suspend(g, run); return; }
  if (huntRevoked(id, g, run)) { // the switch, not a fault: drop the round (the boss is not marked done) and go back to the farm
    run.round = null; run.last = 'ปิดการล่า Mini Boss แล้ว';
    try { check(); await back(id, g, run, check); return; } catch (e) { error = e; }
    if (!run.on) return;
  }
  try { check(); } catch (e) { stop(id, g, run, e.message); return; }
  if (run.phase === 'going' && run.round) {
    HUB.log.warn(`acc ${id}: farm plan: ${run.round.name}: ${error.message}`);
    finishRound(run, `ไปไม่ได้ (${error.message})`);
    try { await back(id, g, run, check); return; } catch (e) { error = e; }
    if (!run.on) return;
  }
  stop(id, g, run, error.message, { tidy: true });
}

HUB.farmPlanStart = async function farmPlanStart(id) {
  const { g, error } = HUB.tripReady(id);
  if (error) return { ok: false, error };
  if (active(g)) return { ok: false, error: 'แผนทำงานอยู่แล้ว' };
  g.depositHold = 0; // the player starts farming again
  await HUB.pvpCancel?.(id, 'ผู้เล่นเริ่มแผนใหม่', { release: true });
  const plan = planOf(id, g);
  if (!plan.map && !plan.bosses.length) return { ok: false, error: 'เลือกแมพและมอน หรือติ๊ก Mini Boss ก่อน' };
  if (plan.map && !(planMaps(g).some((m) => m.id === plan.map) && mobsOn(plan.map, g).some((m) => m.id === plan.mob))) return { ok: false, error: 'แมพหรือมอนในแผนไม่มีในข้อมูลเกมตอนนี้ · เลือกใหม่' };
  if (!plan.map && !HUB.farmSpot(id, g) && !await HUB.takeFarmSpot(id, g)) return { ok: false, error: 'ยืนในแมพฟาร์มแล้วเริ่ม หรือเลือกแมพฟาร์มก่อน (ต้องมีจุดกลับ)' };
  const run = g.plan = { on: true, phase: 'start', note: 'กำลังเริ่มแผน', char: who(g), account: HUB.account(id), done: new Map(), round: null, prevRange: null, last: '', busy: false };
  HUB.log.info(`acc ${id}: farm plan started`);
  HUB.pushState();
  const done = step(id, g, run);
  return { ok: true, done };
};
// "จำจุดนี้": the player moved the farm spot
HUB.farmPlanRemember = async function farmPlanRemember(id) {
  const g = HUB.games.get(id);
  if (!g?.inGame || g.status !== 'online' || g.data.stats.dead) return { ok: false, error: 'บัญชีนี้ยังไม่พร้อม' };
  if (away(g)) return { ok: false, error: 'กำลังออกล่าบอส · จำจุดใหม่หลังกลับ' };
  const spot = await HUB.takeFarmSpot(id, g);
  if (!spot) return { ok: false, error: 'จำจุดได้เฉพาะในแมพฟาร์มที่อ่านพิกัดได้' };
  HUB.pushState();
  return { ok: true, text: `จำจุดที่ ${HUB.mapName(spot.map)} แล้ว` };
};
HUB.farmPlanSave = async function farmPlanSave(id, patch = {}) {
  const g = HUB.games.get(id); const account = HUB.account(id);
  if (!account || !g?.inGame || !who(g)) return { ok: false, error: 'เข้าเกมก่อนจึงตั้งแผนของตัวละครได้' };
  const old = planOf(id, g); const plan = { ...old };
  if (typeof patch.map === 'string') { plan.map = patch.map; if (patch.map !== old.map) plan.mob = ''; }
  if (typeof patch.mob === 'string') plan.mob = patch.mob;
  if (Array.isArray(patch.bosses)) plan.bosses = [...new Set(patch.bosses.filter((m) => roleOf(m) === 'mini-boss'))];
  if (typeof patch.hunt === 'boolean') plan.hunt = patch.hunt;
  if (active(g) && (plan.map !== old.map || plan.mob !== old.mob)) return { ok: false, error: 'หยุดแผนก่อนเปลี่ยนแมพหรือมอน' };
  if (plan.map && !planMaps(g).some((m) => m.id === plan.map)) return { ok: false, error: 'ยังไม่มีเส้นทางหรือรายชื่อมอนของแมพนี้' };
  if (plan.mob && !mobsOn(plan.map, g).some((m) => m.id === plan.mob)) return { ok: false, error: 'ไม่มีมอนนี้ในแมพที่เลือก' };
  account.farmPlans = { ...(account.farmPlans || {}), [who(g)]: plan };
  HUB.store.save();
  // ticking a boss while standing at the farm: that is the way back
  if (plan.bosses.length && !old.bosses.length && !active(g) && !HUB.farmSpot(id, g)) await HUB.takeFarmSpot(id, g);
  HUB.pushState();
  // hunting switched off during a round: its AUTO goes at once, then the plan leads the character home
  const run = g.plan;
  if (active(g) && huntRevoked(id, g, run)) {
    const paused = run.phase !== 'spawn' || await HUB.setAuto(id, false);
    step(id, g, run);
    if (!paused) return { ok: false, error: 'ปิดการล่าแล้ว แต่ยังยืนยันการปิด AUTO ไม่ได้' };
  }
  return { ok: true };
};

HUB.farmPlanState = function farmPlanState(id) {
  const run = HUB.games.get(id)?.plan;
  return run ? { running: run.on, phase: run.phase, note: run.note } : { running: false, phase: 'off', note: '' };
};
// everything the plan page shows for one account
HUB.farmPlanView = function farmPlanView(id) {
  const g = HUB.games.get(id);
  if (!g?.inGame || !who(g)) return { ok: false, error: 'เข้าเกมก่อนจึงตั้งแผนของตัวละครได้' };
  const plan = planOf(id, g); const spot = HUB.farmSpot(id, g); const run = active(g) ? g.plan : null;
  const rank = (mob) => { const i = plan.bosses.indexOf(mob); return i < 0 ? Infinity : i; };
  return {
    ok: true, char: who(g), plan, ...HUB.farmPlanState(id),
    spot: spot ? { map: spot.map, name: HUB.mapName(spot.map), x: Math.round(spot.x), y: Math.round(spot.y) } : null,
    maps: planMaps(g).map((m) => ({ id: m.id, name: m.name })),
    mobs: plan.map ? mobsOn(plan.map, g) : [],
    bosses: Object.keys(MOBS).filter((m) => roleOf(m) === 'mini-boss').map((mob) => ({ ...bossInfo(mob, run), picked: plan.bosses.includes(mob) }))
      .sort((a, b) => rank(a.mob) - rank(b.mob) || (MOBS[a.mob][1] - MOBS[b.mob][1])),
  };
};
// the board is asked for while a queue waits for it (worldboss.js)
HUB.farmPlanWantsBosses = () => [...HUB.games].some(([id, g]) => active(g) && planOf(id, g).hunt && planOf(id, g).bosses.length);
HUB.farmPlanOnKill = function farmPlanOnKill(id, g, event) {
  const run = g.plan;
  if (!run?.on || run.phase !== 'spawn' || !run.round || event.mob !== run.round.mob || HUB.mapOf(g) !== run.round.map || run.round.dead) return;
  if (event.t < run.round.departedAt) return; // a late report of an earlier round
  run.round.dead = true;
  return step(id, g, run);
};
HUB.farmPlanTick = function farmPlanTick() {
  const jobs = [];
  for (const [id, g] of HUB.games) if (active(g)) jobs.push(step(id, g, g.plan));
  return Promise.all(jobs); // each account on its own; a slow one holds back nobody
};
