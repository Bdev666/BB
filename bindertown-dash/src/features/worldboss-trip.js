const HUB = require('../core/hub');
const NAMES = require('../game-names');

// ---------- World Boss round trip, per account (opt-in): remind, travel in free, the player fights, travel back to the same spot ----------
// Checked against the game's public web client (30 Dec 2026, assets main-C10sOLMG / uilook-BtwveVzN / index-DoQqFvVV; 31 Dec build 20261231-093355: same request):
//   join  = the World Boss window's "เข้าร่วม (ฟรี)": { type: 'worldBossWarp', enter: true, kind }
//   leave = the same window's "ออกจากสนาม" (also the arena's "Portal กลับ"): { type: 'worldBossWarp', enter: false, kind }
//   end   = the event's state goes from live to dead / fled; rewards come by mail
// Combat is NOT automated and not confirmed: AUTO skips a boss that is not switched on in its target list, and neither arena
// lists its World Boss. BinderDash only takes the character there and back.
// WHEN: the game's own HUD decides (client 20261231): #wbalert shows only while a round is open to this character and it is
// not inside yet (the arena opens 10 minutes before the boss), #evchip carries "wb" while a round is open and "wbsoon" in the
// hour before. Joining presses #wbalert and then the window's own "เข้าร่วม (ฟรี)". The event messages are the fallback.
HUB.worldBossTiming = { poll: 1000, lead: 3 * 60000, answer: 30, grace: 3 * 60000, quiet: 10000, gone: 30000, soon: 10 * 60000, hands: 20000 };
const T = HUB.worldBossTiming;
HUB.WORLD_FIGHT_NOTE = 'พาไปและพากลับเท่านั้น · คุณตีบอสเองในสนาม (AUTO ตี World Boss ยังไม่ได้รับการยืนยัน)';

const BOSS = {
  vale: { name: 'Wraithroot Colossus', arena: 'rootfall_barrow', level: 1 },
  nacreon: { name: 'Pearlheart Titan', arena: 'nacre_lagoon', level: 99 },
};
// Bangkok minutes of the day. at = the game's published time; remind = when the player asked to be told to get ready
const ROUNDS = [
  // open: minutes the round stays open after the published time (the game's openMs)
  { id: '12:30', kind: 'vale', at: 750, remind: 750, open: 20 },
  { id: '16:30', kind: 'nacreon', at: 990, remind: 990, open: 35 }, // 16:00 until the 31 Dec hotfix 20261231-093355
  { id: '19:30', kind: 'vale', at: 1170, remind: 1170, open: 20 },
  { id: '22:00', kind: 'nacreon', at: 1350, remind: 1320, open: 35 }, // the evening Pearlheart is published as 22:30
];
const DAY = 86400000;
const BKK = 7 * 3600000; // Thailand has no daylight saving
const bkkMinute = (t) => Math.floor(((t + BKK) % DAY) / 60000);
const clock = (t) => { const m = bkkMinute(t); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
const nextAtMinute = (minute, now) => { const t = Math.floor((now + BKK) / DAY) * DAY - BKK + minute * 60000; return t > now ? t : t + DAY; };
// the round a live or announced event belongs to: the nearer of that boss's two published times
function roundOf(kind, at) {
  const gap = (r) => { const d = Math.abs(bkkMinute(at) - r.at); return Math.min(d, 1440 - d); };
  return ROUNDS.filter((r) => r.kind === kind).sort((a, b) => gap(a) - gap(b))[0]?.id;
}
const eventKey = (w) => `${w.kind}:${w.startAt || w.endsAt}`;
// the published round whose open window holds this moment, and that round's time today
function roundAt(now) {
  for (const r of ROUNDS) {
    const d = ((bkkMinute(now) - r.at + 2160) % 1440) - 720;
    if (d >= -10 && d <= r.open + 1) return { ...r, start: now - d * 60000 };
  }
  return null;
}
const dayKey = (round, t) => `${round}@${Math.floor((t + BKK) / DAY)}`;
// does the game's event message say a round is open (used only when the HUD cannot be read)
function openByEvent(w, now) {
  if (w.state === 'live') return w.endsAt ? w.endsAt > now : now - (w.seenAt || now) < 40 * 60000;
  return w.state === 'idle' && w.startAt > 0 && now >= w.startAt - T.soon && now < w.startAt + 15000;
}

// ---------- the game's own HUD and window (run inside the game page, sent as text: no outside names) ----------
function hudPage() {
  const a = document.getElementById('wbalert'), c = document.getElementById('evchip');
  if (!a || !c) return null;
  const shown = !a.hidden && getComputedStyle(a).display !== 'none';
  const open = c.classList.contains('wb'), soon = c.classList.contains('wbsoon');
  return { join: shown && !a.disabled, open, soon, text: open || soon ? String(c.textContent || '').trim().slice(0, 60) : '' };
}
// press the HUD alert, check it is the window for this boss, press its free join. Anything else: close it, press nothing
function joinPage(NAME) {
  const a = document.getElementById('wbalert'), box = document.getElementById('buyconfirm');
  if (!a || !box) return { ok: false, why: 'nohud' };
  if (a.hidden || getComputedStyle(a).display === 'none') return { ok: false, why: 'closed' };
  if (!box.hidden) return { ok: false, why: 'asking' };
  a.click();
  if (box.hidden) return { ok: false, why: 'dialog' };
  const close = (why) => { const no = document.getElementById('bcno'); if (no) no.click(); return { ok: false, why }; };
  const title = document.getElementById('bctitle'), yes = document.getElementById('bcyes');
  if (!box.querySelector('.wbd') || !title || !yes) return close('dialog');
  if (!String(title.textContent).includes(NAME)) return close('boss');
  if (yes.disabled) return close('disabled');
  yes.click();
  return { ok: true };
}
HUB.worldBossHud = (g) => HUB.pageRun(g, `(${hudPage})()`, 'world boss HUD');
const JOIN_WHY = {
  nohud: 'ไม่พบปุ่ม World Boss ของเกม', closed: 'ปุ่มเข้าร่วมของเกมปิดแล้ว', asking: 'มีกล่องยืนยันของเกมค้างอยู่ · ตอบก่อน',
  dialog: 'หน้าต่าง World Boss ของเกมไม่ตรงที่ตรวจไว้ · ไม่กด', boss: 'เกมเปิดคนละบอสกับรอบนี้ · ไม่กด', disabled: 'เกมยังปิดปุ่ม "เข้าร่วม (ฟรี)"',
};
const STOPPED = 'ปิดสวิตช์ World Boss แล้ว · หยุดพาเดินทาง ไม่เปิด AUTO เอง';
const who = (g) => String(g.data.stats.name || '');
const prefs = (id) => HUB.account(id)?.worldBoss || {};
// a choice saved as 16:00 is the 16:30 round now
const moved = (list) => list.map((x) => (x === '16:00' ? '16:30' : x));
const picked = (id) => moved(prefs(id).rounds || ROUNDS.map((r) => r.id));
const serverStart = (kind) => { const w = HUB.bosses.world.get(kind); return !w ? 0 : w.state === 'live' ? w.startAt : w.nextAt || w.startAt; };

function say(g, phase, note) {
  if (g.wbPhase === phase && g.wbNote === note) return;
  g.wbPhase = phase; g.wbNote = note; HUB.pushState();
}

// ---------- reminders ----------
function remind(id, g, now) {
  const sent = g.wbReminded || (g.wbReminded = new Set());
  for (const r of ROUNDS.filter((x) => picked(id).includes(x.id))) {
    const known = serverStart(r.kind);
    const actual = known > now && roundOf(r.kind, known) === r.id ? known : 0;
    for (const t of [nextAtMinute(r.remind, now), actual]) {
      const key = `${r.id}@${Math.floor(t / 60000)}`;
      if (!t || t - now > T.lead || sent.has(key)) continue;
      sent.add(key);
      HUB.notify(id, 'worldBoss', `🌋 อีก ${Math.max(1, Math.ceil((t - now) / 60000))} นาที เตรียม ${BOSS[r.kind].name} รอบ ${r.id}${actual ? ` · เกมแจ้งเวลาจริง ${clock(actual)}` : ' · รอเกมยืนยันเวลาจริง'}`);
    }
  }
}

// ---------- the round ----------
const userStopped = (g, run) => (g.userStopAt || 0) >= run.startedAt || (g.gatherOffAt || 0) >= run.startedAt;
const inArena = (g, run) => HUB.mapOf(g) === BOSS[run.kind].arena;
// the round is over: the game's event says dead / fled, its HUD has shown no round for a while, or the published window passed
async function over(g, run) {
  const now = Date.now();
  if (now > run.until) return true;
  const w = HUB.bosses.world.get(run.kind);
  if (w && (w.state === 'dead' || w.state === 'fled') && w.seenAt >= run.startedAt) return true;
  const hud = await HUB.worldBossHud(g);
  if (!hud || hud.open) { run.goneAt = 0; return false; }
  run.goneAt = run.goneAt || now; // a moment between "boss due" and "boss is here" is not the end
  return now - run.goneAt >= T.gone;
}
// throws when BinderDash may no longer command this character. In the arena the player's hands are the fight; outside it,
// a click or key means the player is leading the character (a mouse passing over the window does not)
function guard(id, g, run) {
  return () => {
    if (run.cancelled) throw Error(STOPPED); // switched off: nothing more is sent, walked or switched on
    if (HUB.games.get(id) !== g || HUB.account(id) !== run.account || g.win !== run.win || !g.inGame || g.status !== 'online' || who(g) !== run.char) throw Error('บัญชีหรือตัวละครเปลี่ยน');
    if (g.humanCheck) throw Error('เกมขอยืนยันว่าเป็นคน');
    if (!inArena(g, run) && HUB.actedSince(g, run.owner.at)) throw Error('คุณเข้าควบคุมหน้าเกม · หยุดพาเดินทาง');
    if (g.data.stats.dead && !inArena(g, run)) throw Error('ตัวละครตายระหว่างทาง');
  };
}
// one request, then only watch: a request that was not answered is never sent again
async function ask(id, g, run, enter) {
  await HUB.warpGap(g);
  run.check();
  return HUB.sendInput(id, { type: 'worldBossWarp', enter, kind: run.kind });
}
async function until(run, test, rounds) {
  for (let i = 0; i < rounds; i++) {
    run.check();
    if (await test()) return true;
    await HUB.sleep(T.poll);
  }
  return false;
}
async function resumeAuto(id, g, run) {
  if (!run.origin.auto || run.cancelled || userStopped(g, run)) return false;
  run.check();
  if (!await HUB.setAuto(id, true, { unlessSleeping: !run.origin.sleeping })) throw Error('เปิด AUTO คืนไม่ได้');
  // the game names its mode only while AUTO runs: look right after, and take it back if it is another one
  const mode = (await HUB.liveUi(id)).mode;
  if (run.origin.mode && mode !== run.origin.mode) { await HUB.setAuto(id, false); throw Error('โหมด AUTO ไม่ตรงกับก่อนออกเดินทาง · ปิด AUTO ไว้'); }
  if (run.cancelled || userStopped(g, run)) { await HUB.setAuto(id, false); return false; } // ordered while the click was on its way
  return true;
}

// the free join, once: through the game's own HUD button and window; the window's message only when there is no HUD to read
async function sendJoin(id, g, run) {
  await HUB.warpGap(g);
  run.check();
  const message = { type: 'worldBossWarp', enter: true, kind: run.kind };
  if (!run.hud) return await HUB.sendInput(id, message) ? { ok: true } : { ok: false, why: 'ส่งคำขอเข้าร่วมไม่ได้' };
  const audit = HUB.auditCheck?.(id, message);
  if (audit && !audit.ok) return { ok: false, why: audit.why };
  const r = await HUB.pageRun(g, `(${joinPage})(${JSON.stringify(BOSS[run.kind].name)})`, 'world boss join');
  if (r && !r.ok) return { ok: false, why: JOIN_WHY[r.why] || r.why };
  HUB.markWarp?.(g);
  return { ok: true }; // no answer from the page = it may have been pressed: watched, never pressed again
}
// true = it got into the arena
async function join(id, g, run) {
  say(g, 'joining', `กำลังเข้า ${BOSS[run.kind].name}`);
  const sent = await sendJoin(id, g, run);
  if (!sent.ok) throw Object.assign(Error(sent.why), { notSent: true });
  if (await until(run, () => inArena(g, run), T.answer)) return true;
  // not confirmed: farm on at the same spot, and keep watching in case the game moves the character late
  if (HUB.mapOf(g) === run.origin.map) await resumeAuto(id, g, run);
  say(g, 'unconfirmed', 'เกมยังไม่ยืนยันการเข้า · ไม่ส่งซ้ำ');
  while (!run.back && !await over(g, run)) {
    run.check();
    if (inArena(g, run)) return true;
    await HUB.sleep(T.poll);
  }
  run.check();
  return inArena(g, run);
}
// the player fights. Stay until the event's verified end, the "back now" button, the switch going off, or the character is out
async function stay(id, g, run) {
  say(g, 'arena', `ถึงสนาม ${BOSS[run.kind].name} แล้ว · ตีบอสเองได้เลย`);
  while (inArena(g, run) && !run.back) {
    run.check();
    // at the end, do not pull the character out from under the player's hands
    if (await over(g, run) && !g.data.stats.dead && !HUB.actedSince(g, Date.now() - T.quiet)) break;
    await HUB.sleep(T.poll);
  }
  run.owner.at = g.wbFightEnd = Date.now(); // from here on a hand on the game window stops the way back
}
async function leave(id, g, run) {
  if (!inArena(g, run)) return;
  say(g, 'leaving', 'กำลังออกจากสนาม');
  if (!await HUB.setAuto(id, false)) throw Error('พัก AUTO ไม่สำเร็จ');
  if (!await ask(id, g, run, false)) throw Error('ส่งคำขอออกไม่ได้');
  if (!await until(run, () => !inArena(g, run), T.answer)) throw Error('เกมยังไม่ยืนยันการออกจากสนาม · กด "Portal กลับ" ในเกม');
}
// back to the saved map, channel and spot; AUTO only with all of it confirmed
async function goBack(id, g, run) {
  const o = run.origin; const name = HUB.mapName(o.map);
  say(g, 'returning', `กำลังกลับ ${name}`);
  if (HUB.mapOf(g) !== o.map || (o.ch && await HUB.readChannel(g) !== o.ch)) {
    if (!await HUB.setAuto(id, false)) throw Error('พัก AUTO ไม่สำเร็จ'); // it would fight on the way
    await HUB.goToMap(id, g, o.map, run.check);
    if (o.ch) await HUB.switchChannel(id, g, o.ch, run.check);
  }
  g.materialTrip = true; g.bagBusy = true; // the same walk (and the reviewer's permission) as the way back after a deposit
  try { await HUB.walkToSpot(id, g, o.map, o, true, run.check); } finally { g.materialTrip = false; g.bagBusy = false; }
  run.check();
  const p = await HUB.gamePosition(g);
  if (HUB.mapOf(g) !== o.map || !p || p.map !== o.map || Math.hypot(p.x - o.x, p.y - o.y) > 2.5) throw Error('ยังไม่ถึงจุดเดิม · ไม่เปิด AUTO');
  if (o.ch && await HUB.readChannel(g) !== o.ch) throw Error(`ยังยืนยัน CH${o.ch} ไม่ได้ · ไม่เปิด AUTO`);
  if (o.target && g.plan?.on) {
    const r = await HUB.mobFilterOnly(id, g, o.map, o.target);
    if (!r?.ok || !r.found) throw Error(`ยังยืนยันเป้าหมาย ${o.target} ไม่ได้ · ไม่เปิด AUTO`);
  }
  const on = await resumeAuto(id, g, run);
  return `กลับถึง ${name} จุดเดิมแล้ว${on ? ' · เปิด AUTO' : ' · AUTO ปิดอยู่'}`;
}

async function round(id, g, found) {
  const startedAt = Date.now();
  // owner: since when a hand on the game window counts (also read by the program reviewer for the way back)
  const run = g.wb = { ...found, startedAt, owner: { at: startedAt }, char: who(g), account: HUB.account(id), win: g.win, cancelled: false, back: false, origin: null };
  run.check = guard(id, g, run);
  g.wbDrive = true;
  let left = false; // a join request went out
  try {
    const ui = await HUB.liveUi(id);
    const map = HUB.mapOf(g); const p = await HUB.gamePosition(g);
    const ch = await HUB.readChannel(g);
    run.check();
    if (!p || p.map !== map) throw Error('อ่านแมพหรือพิกัดไม่ได้ · ยังไม่ออกเดินทาง');
    const plan = run.account.farmPlans?.[run.char];
    const hunting = !ui.mode || ui.mode === 'hunt';
    run.origin = { map, x: p.x, y: p.y, ch: ch || 0, auto: !!ui.auto, mode: ui.mode, sleeping: !!ui.sleeping,
      target: hunting && plan?.mob && plan.map === map ? (NAMES.mobs[plan.mob] || HUB.pretty(plan.mob)) : '' };
    if (run.origin.auto && !await HUB.setAuto(id, false)) throw Error('พัก AUTO ไม่สำเร็จ');
    if (run.back || await over(g, run)) { await resumeAuto(id, g, run); say(g, 'wait', 'รอบบอสจบหรือถูกยกเลิกก่อนออกเดินทาง'); return; }
    run.check();
    const before = { worldBoss: run.account.worldBoss, farmSpot: run.account.farmSpot };
    // one departure per event, kept across a restart
    run.account.worldBoss = { ...run.account.worldBoss, done: [...(run.account.worldBoss?.done || []), run.key].slice(-8) };
    // the way back is on disk before leaving: after a restart or a failure "กลับไปฟาร์มจุดเดิม" still knows it
    const o = run.origin;
    run.account.farmSpot = { char: run.char, map: o.map, x: o.x, y: o.y, ch: o.ch, auto: o.auto, mode: o.mode, target: o.target, pending: true, wb: run.key };
    if (!HUB.store.save()) { Object.assign(run.account, before); throw Error('บันทึกจุดกลับไม่สำเร็จ · ยังไม่ออกเดินทาง'); }
    left = true;
    if (!await join(id, g, run)) {
      if (HUB.mapOf(g) === run.origin.map) await resumeAuto(id, g, run);
      say(g, 'blocked', 'เข้าร่วมไม่สำเร็จ · ฟาร์มต่อ');
      return;
    }
    await stay(id, g, run);
    run.check();
    await leave(id, g, run);
    const back = await goBack(id, g, run);
    const spot = run.account.farmSpot;
    if (spot?.wb === run.key) { spot.pending = false; delete spot.wb; } // back: the spot is an ordinary one again
    HUB.store.save();
    say(g, 'done', back);
  } catch (e) {
    HUB.log.warn(`acc ${id}: world boss round: ${e.message}`);
    // AUTO was paused and is not coming back by itself: nothing else may switch it on meanwhile (HUB.depositHeld)
    const hold = () => { if (run.origin?.auto) g.depositHold = Date.now(); };
    if (run.cancelled) {
      hold(); revoke(run.account);
      say(g, 'wait', STOPPED);
    } else if (e.notSent) { // the game's button was not pressed: this round may be tried again, a few times
      const misses = g.wbMiss?.key === run.key ? g.wbMiss.n + 1 : 1;
      g.wbMiss = { key: run.key, n: misses };
      const again = misses < 5;
      if (again) {
        const wb = run.account.worldBoss;
        run.account.worldBoss = { ...wb, done: (wb?.done || []).filter((x) => x !== run.key) };
      }
      if (run.account.farmSpot?.wb === run.key) { run.account.farmSpot.pending = false; delete run.account.farmSpot.wb; }
      HUB.store.save();
      g.wbRetryAt = Date.now() + 15000 * misses;
      if (run.origin.auto && !userStopped(g, run)) await HUB.setAuto(id, true, { unlessSleeping: !run.origin.sleeping });
      say(g, again ? 'wait' : 'blocked', again ? e.message : `${e.message} · ลองครบ ${misses} ครั้งแล้ว ข้ามรอบนี้`);
      if (!again) HUB.notify(id, 'worldBoss', `🌋 World Boss: ${e.message}`);
    } else if (!left) { // nothing went to the game: it farms on and looks again shortly
      g.wbRetryAt = Date.now() + 30000;
      if (run.origin?.auto && !userStopped(g, run)) await HUB.setAuto(id, true, { unlessSleeping: !run.origin.sleeping });
      say(g, 'wait', e.message);
    } else {
      // the spot kept above finishes the way home; a stop order given meanwhile stays
      if (userStopped(g, run)) revoke(run.account);
      hold();
      say(g, 'blocked', e.message);
      HUB.notify(id, 'worldBoss', `🌋 World Boss: ${e.message}`);
    }
  } finally { g.wbDrive = false; g.wb = null; HUB.pushState(); }
}

// '' = free to leave now, else why it farms on. Bounty standing on its map can be paused (its step waits for HUB.mayAct).
function busy(id, g, kind) {
  if (!HUB.playing(g) || !g.win || g.win.isDestroyed()) return 'รอเข้าเกม';
  if (g.data.stats.dead) return 'ตัวละครตายอยู่';
  if (g.humanCheck) return 'เกมขอยืนยันว่าเป็นคน';
  if (HUB.actedSince(g, Date.now() - T.hands)) return 'คุณเพิ่งกดหรือคลิกในหน้าเกม · รอให้ปล่อยมือสักครู่';
  const driver = HUB.driverOf(g);
  if (driver && !(driver === 'bounty' && g.bounty?.phase !== 'travel' && !g.bounty?.busy)) return `รอ: กำลัง${HUB.DRIVE_TH[driver]}`;
  if (g.depositBusy || g.bagBusy) return `รอ: กำลัง${HUB.DRIVE_TH.material}`;
  if (HUB.travellingNow(g)) return `รอ: กำลัง${HUB.DRIVE_TH.manual}`;
  if (g.pvp?.active || g.pvp?.hold) return 'รอการกลับหลังตายใน CH10';
  const map = HUB.mapOf(g);
  if (HUB.WORLD_ARENAS.has(map)) return 'อยู่ในสนามบอสแล้ว';
  if (!HUB.isFieldMap(map) && !HUB.isTown(map)) return 'อยู่แมพกิจกรรมหรือแมพพิเศษ';
  if (!(Number(g.data.stats.level) >= BOSS[kind].level)) return `ต้อง Lv ${BOSS[kind].level} ขึ้นไป`;
  return '';
}
async function step(id, g) {
  if (g.wb || g.wbLooking || !who(g)) return;
  remind(id, g, Date.now());
  if (!HUB.playing(g)) { say(g, 'wait', 'รอเข้าเกม'); return; }
  g.wbLooking = true;
  let hud;
  try { hud = await HUB.worldBossHud(g); } finally { g.wbLooking = false; }
  if (HUB.games.get(id) !== g || !prefs(id).on || g.wb) return;
  const now = Date.now();
  const live = [...HUB.bosses.world.values()].find((x) => BOSS[x.kind] && openByEvent(x, now));
  if (hud ? !hud.join : !live) {
    const idle = hud?.text ? `เกมแจ้ง: ${hud.text}` : 'รอเกมเปิดสนามรอบถัดไป';
    if (!['done', 'blocked'].includes(g.wbPhase)) say(g, 'wait', idle);
    return;
  }
  const timed = roundAt(now);
  const kind = timed?.kind || live?.kind;
  if (!kind) { say(g, 'wait', 'เกมเปิดสนามนอกเวลารอบที่รองรับ · ไม่เข้าเอง'); return; }
  const event = live?.kind === kind ? live : null;
  const roundId = timed?.id || roundOf(kind, event?.startAt || now);
  if (!picked(id).includes(roundId)) { say(g, 'wait', `รอบ ${roundId} ถูกปิดไว้ในรายการรอบ`); return; }
  const key = dayKey(roundId, timed?.start || event?.startAt || now);
  const done = prefs(id).done || [];
  if (done.includes(key) || (event && done.includes(eventKey(event)))) return;
  if (now < (g.wbRetryAt || 0)) return;
  const why = busy(id, g, kind);
  if (why) { say(g, 'wait', `${BOSS[kind].name} เปิดแล้ว · ${why}`); return; }
  const end = timed ? timed.start + timed.open * 60000 : event.endsAt || now + 35 * 60000;
  await round(id, g, { kind, key, until: end + T.grace, hud: !!hud });
}
HUB.worldBossTripTick = function worldBossTripTick() {
  return Promise.all(HUB.openGames().filter(([id]) => prefs(id).on).map(([id, g]) => step(id, g)));
};

// "back now": the return the player asks for, AUTO as it was. Switching it off: nothing more is done (the spot stays saved)
HUB.worldBossReturn = (id) => {
  const run = HUB.games.get(id)?.wb;
  if (!run) return { ok: false, error: 'ไม่มีรอบ World Boss ที่กำลังทำงาน' };
  run.back = true;
  return { ok: true };
};
// a round's way-back spot that is still open loses its right to switch AUTO on, so a later "กลับไปฟาร์มจุดเดิม" cannot either
// (an AUTO-off order does the same through farmSpotAuto)
function revoke(account) {
  const spot = account?.farmSpot;
  if (spot?.wb && spot.pending && spot.auto) { spot.auto = false; HUB.store.save(); }
}
const cancel = (id) => { const run = HUB.games.get(id)?.wb; if (run) run.cancelled = true; revoke(HUB.account(id)); };
HUB.worldBossSet = function worldBossSet(id, patch = {}) {
  const account = HUB.account(id);
  if (!account) return { ok: false, error: 'ไม่พบบัญชี' };
  const old = account.worldBoss || {};
  const next = { ...old, rounds: picked(id) };
  if (typeof patch.on === 'boolean') next.on = patch.on;
  if (Array.isArray(patch.rounds)) next.rounds = ROUNDS.map((r) => r.id).filter((x) => patch.rounds.includes(x));
  account.worldBoss = next; HUB.store.save();
  if (patch.on === true) { const g = HUB.games.get(id); if (g) g.wbRetryAt = 0; }
  if (!next.on) { cancel(id); const g = HUB.games.get(id); if (g && !g.wb) say(g, 'wait', ''); }
  HUB.pushState();
  return { ok: true };
};
HUB.worldBossTripState = function worldBossTripState(id) {
  const g = HUB.games.get(id); const now = Date.now(); const rounds = picked(id);
  return {
    on: !!prefs(id).on, rounds, all: ROUNDS.map((r) => ({ id: r.id, name: BOSS[r.kind].name, level: BOSS[r.kind].level })),
    active: !!g?.wb, phase: g?.wbPhase || 'wait', note: g?.wbNote || '',
    fight: HUB.WORLD_FIGHT_NOTE,
    // what the game itself announces, in Bangkok time
    live: Object.keys(BOSS).map((kind) => { const t = serverStart(kind); const w = HUB.bosses.world.get(kind); return w?.state === 'live' ? `${BOSS[kind].name} กำลังสู้` : t > now ? `${BOSS[kind].name} ${clock(t)} น.` : ''; }).filter(Boolean),
  };
};
