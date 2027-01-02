const HUB = require('../core/hub');
const NAMES = require('../game-names');

// ---------- World Boss round trip, per account (opt-in): remind, travel in free, the player fights, travel back to the same spot ----------
// Checked against the game's public web client (30 Dec 2026, assets main-C10sOLMG / uilook-BtwveVzN / index-DoQqFvVV; 31 Dec build 20261231-093355: same request):
//   join  = the World Boss window's "เข้าร่วม (ฟรี)": { type: 'worldBossWarp', enter: true, kind }
//   leave = the same window's "ออกจากสนาม" (also the arena's "Portal กลับ"): { type: 'worldBossWarp', enter: false, kind }
//   end   = the event's state goes from live to dead / fled; rewards come by mail
// Boss combat is NOT automated (client 20261231): the game's AUTO skips any role:"boss" mob that is not in its bossesOn list
// (only the ll_* gauntlet is exempt), and the only way to add one is a chip built from the map's mobSpawns, which neither arena
// has. In the arena BinderDash switches AUTO to its hunt mode (the window's own #autowin [data-mode] button) and on, for the
// potions / buffs / dodge it still does there; the player hits the boss.
// WHEN: the game's own HUD decides (client 20261231): #wbalert shows only while a round is open to this character and it is
// not inside yet (the arena opens 10 minutes before the boss), #evchip carries "wb" while a round is open and "wbsoon" in the
// hour before. #wbalert's own span counts "มาใน m:ss" (boss not here yet) or "เหลือ m:ss" (fighting). Joining presses #wbalert
// and then the window's own "เข้าร่วม (ฟรี)". The event messages are the fallback.
// TOWN FIRST (the player's rule): every trip stages in the region's town; the join is pressed only from a town. The saved origin
// is always the place and activity from before the town leg.
// WARP ONLY (the player's rule, every account has Premium): between maps the one thing pressed is the world map's free warp that
// lands on the destination itself. No walking, no "warp then walk on", nothing paid. Client 20270102 (uilook-BNHKvk-w): warp
// points are in towns only, so a field origin has no way back: after the fight the character waits in town, AUTO off, the spot
// kept. Once it is on that map again, "กลับจุดเดิม" puts it on the exact point and restores the activity.
// LOCKS: the client names only PvP combat, 10 s (portals, party goto, channel). The player reports that mob damage stops a warp
// too, so a warp needs 9 s since the latest hit, cast or warp: no timeout ever replaces it. Never clear: nothing is sent.
HUB.worldBossTiming = { poll: 1000, lead: 3 * 60000, answer: 30, grace: 3 * 60000, quiet: 10000, gone: 30000, soon: 10 * 60000, hands: 20000,
  prep: 9000, pvpLock: 10000, patience: 30000, again: 30000, warpLeg: 30000,
  sameRound: 30 * 60000, exitWait: 5 * 60000, selfUp: 5000, upWait: 30000 };
// lead: be in the arena about this long before the boss · prep: quiet before a warp · patience: how long the way out waits for
// that quiet · warpLeg: how much earlier than lead a trip from a field starts, for the town warp · exitWait: the way back's wait
const T = HUB.worldBossTiming;
HUB.WORLD_FIGHT_NOTE = 'ในสนามเปิด AUTO ล่ามอนให้ (ยา/บัฟ) แต่ AUTO ของเกมไม่เลือกตี World Boss · คุณตีบอสเอง · เดินทางด้วยวาร์ปเท่านั้น: ฟาร์มนอกเมือง ตีจบแล้วรอในเมือง (AUTO ปิด)';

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
  const count = shown ? String(a.querySelector?.('span')?.textContent || '').trim() : '';
  const m = /^(มาใน|เหลือ)\s*(\d+):([0-5]\d)/.exec(count);
  return { join: shown && !a.disabled, open, soon, text: open || soon ? String(c.textContent || '').trim().slice(0, 60) : '',
    live: m?.[1] === 'เหลือ', comesIn: m?.[1] === 'มาใน' ? (Number(m[2]) * 60 + Number(m[3])) * 1000 : null };
}
// the mode the AUTO window holds, also while AUTO is off ("autosync" makes the window repaint its pressed button)
function modePage() {
  const w = document.getElementById('autowin');
  if (!w) return '';
  w.dispatchEvent(new Event('autosync'));
  return w.querySelector('.awmode [data-mode][aria-pressed="true"]')?.dataset.mode || '';
}
// press the window's own mode button; true = the window now says that mode
function setModePage(mode) {
  const w = document.getElementById('autowin');
  const b = w?.querySelector(`.awmode [data-mode="${mode}"]`);
  if (!b) return false;
  b.click();
  w.dispatchEvent(new Event('autosync'));
  return b.getAttribute('aria-pressed') === 'true';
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
  if (!/ฟรี|free/i.test(String(yes.textContent))) return close('paid');
  yes.click();
  return { ok: true };
}
HUB.worldBossHud = (g) => HUB.pageRun(g, `(${hudPage})()`, 'world boss HUD');
HUB.autoMode = async (g) => await HUB.pageRun(g, `(${modePage})()`, 'AUTO mode') || '';
HUB.setAutoMode = async (g, mode) => await HUB.pageRun(g, `(${setModePage})(${JSON.stringify(mode)})`, 'AUTO mode set') === true;
const JOIN_WHY = {
  nohud: 'ไม่พบปุ่ม World Boss ของเกม', closed: 'ปุ่มเข้าร่วมของเกมปิดแล้ว', asking: 'มีกล่องยืนยันของเกมค้างอยู่ · ตอบก่อน',
  dialog: 'หน้าต่าง World Boss ของเกมไม่ตรงที่ตรวจไว้ · ไม่กด', boss: 'เกมเปิดคนละบอสกับรอบนี้ · ไม่กด', disabled: 'เกมยังปิดปุ่ม "เข้าร่วม (ฟรี)"',
  paid: 'ปุ่มเข้าร่วมไม่ได้บอกว่าฟรี · ไม่กด',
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
  if (run.ended || now > run.until) return true;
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
// a wait before something has been sent: the player's stop, and the end of the round's real availability, end it
async function stillWanted(g, run) {
  const ended = await over(g, run);
  run.check(); // read after that wait: nothing awaits between these checks and the caller
  if (userStopped(g, run)) throw Object.assign(Error('คุณสั่งหยุดระหว่างรอ · ไม่วาร์ป'), { stopped: true });
  if (run.back && !run.sentAt) throw Object.assign(Error('กลับตามที่คุณสั่ง · ไม่เข้าสนาม'), { final: true });
  if (ended || Date.now() >= run.end) throw Object.assign(Error('รอบบอสหมดเวลาก่อนมีช่วงปลอดการต่อสู้ · ข้ามรอบนี้'), { later: true });
}
// AUTO is paused: true once 9 s have passed since the pause, the latest cast, hit taken and warp, and no PvP lock is left. The
// shared pacing (HUB.warpGap) comes first each time and everything is read again after it. false = no clear moment within
// `patience`: never permission to warp
async function clearToWarp(g, run, since, outbound, patience = 0) {
  for (let started = 0; ;) {
    if (outbound) await stillWanted(g, run); else run.check();
    const before = Date.now();
    await HUB.warpGap(g);
    if (!started || Date.now() - before >= 1000) started = Date.now(); // patience is for repeated hits, not the shared wait
    if (outbound) await stillWanted(g, run); else run.check(); // a stop or the round's end may have come during it
    const quiet = Math.max(since, g.lastCastAt || 0, g.lastHurtAt || 0, g.lastWarpAt || 0) + T.prep;
    const need = Math.max(quiet, (g.lastPvpHurtAt || 0) + T.pvpLock) - Date.now();
    if (need <= 0) return true;
    if (patience && Date.now() - started >= patience) return false;
    await HUB.sleep(Math.min(500, need));
  }
}
// the latest real combat, cast or warp still holds the warp
const locked = (g) => Date.now() < Math.max(Math.max(g.lastCastAt || 0, g.lastHurtAt || 0, g.lastWarpAt || 0) + T.prep, (g.lastPvpHurtAt || 0) + T.pvpLock);
// one leg between maps: the game's free warp that lands on that map, pressed only while the button is enabled and nothing holds
// it. Returns when the character is there; else throws the exact reason (noWarp: the game has no such warp at all)
async function warpLeg(id, g, run, map, outbound) {
  const name = HUB.mapName(map);
  const fail = (why, more) => { throw Object.assign(Error(why), more); };
  const gate = async () => { if (outbound) await stillWanted(g, run); else run.check(); };
  const stop = () => run.cancelled || (outbound && (run.back || userStopped(g, run))) || locked(g);
  const limit = outbound ? T.patience : T.exitWait;
  const started = Date.now();
  for (let refused = 0; ;) {
    await gate();
    if (HUB.mapOf(g) === map) return;
    const way = await HUB.travelOptions(g, map);
    await gate();
    if (!way?.ok) fail(`อ่านแผนที่โลกไม่ได้ (${way?.error || '?'}) · ไม่ส่งคำขอ`, { later: true });
    const w = way.warp;
    if (!w || w.cost !== 0 || !w.direct) fail(`เกมไม่มีวาร์ปฟรีตรงไป ${name}`, { noWarp: true });
    const clear = !w.disabled && await clearToWarp(g, run, 0, outbound, T.patience);
    if (!clear || locked(g)) {
      const why = w.disabled ? `ปุ่มวาร์ปไป ${name} ของเกมยังปิดอยู่` : `ยังติดคอมแบทหรือคูลดาวน์ · ไม่วาร์ปไป ${name}`;
      if (Date.now() - started >= limit) fail(why, { later: true });
      say(g, outbound ? 'staging' : 'returning', `${why} · รอ`);
      await HUB.sleep(T.poll);
      continue;
    }
    say(g, outbound ? 'staging' : 'returning', `วาร์ปฟรีไป ${name}`);
    const sentAt = Date.now();
    const went = await HUB.travelTo(id, g, map, stop, { mode: 'freeWarp', direct: true });
    await gate();
    if (!went.ok) { // nothing was pressed
      if (Date.now() - started >= limit) fail(went.error, { later: true });
      await HUB.sleep(T.poll);
      continue;
    }
    try { await until(run, () => HUB.mapOf(g) === map || !!refusal(g, sentAt), T.answer); } finally { g.travelling = null; }
    if (HUB.mapOf(g) === map) return;
    const no = refusal(g, sentAt); // only a named refusal may be sent again, after its wait
    if (!no) fail(`เกมไม่ยืนยันการวาร์ปไป ${name} · ไม่ส่งซ้ำ`, { unconfirmed: true, final: true });
    if (++refused >= 3) fail(`เกมยังไม่ให้วาร์ป: ${no.text}`, { later: true, waitMs: no.waitMs });
    say(g, outbound ? 'staging' : 'returning', `เกมยังไม่ให้วาร์ป: ${no.text} · รอ`);
    const ready = Date.now() + no.waitMs;
    while (Date.now() < ready) { await gate(); await HUB.sleep(T.poll); }
  }
}
// stage in the region's town (already in a town counts). Throws why not
async function stageInTown(id, g, run) {
  const from = HUB.mapOf(g);
  if (HUB.isTown(from)) return;
  const town = HUB.isFieldMap(from) ? HUB.bankTown?.(from) : '';
  if (!town) throw Object.assign(Error('ไม่รู้จักเมืองของภูมิภาคนี้ · ไม่ส่งคำขอ'), { final: true });
  try { await warpLeg(id, g, run, town, true); } catch (e) {
    if (e.unconfirmed) run.detoured = true; // it may still land: keep the spot and go through the return
    throw Object.assign(e, e.noWarp ? { final: true } : {});
  } finally { if (HUB.mapOf(g) !== from) run.detoured = true; } // from here a round that does not get in goes back
}
// early: wait in town until T.lead before the boss; then give the HUD a few looks to show its join button again
async function waitInTown(g, run) {
  for (let hidden = 0; ;) {
    await stillWanted(g, run);
    const now = Date.now();
    const hud = run.hud ? await HUB.worldBossHud(g) : null;
    const w = HUB.bosses.world.get(run.kind);
    const { left } = untilBoss(hud, w && openByEvent(w, now) ? w : null, run.timed, now);
    run.check();
    if (left <= T.lead && (!run.hud || hud?.join || ++hidden > 10)) return; // still hidden: the join itself says "closed"
    if (left > T.lead) say(g, 'staged', `รอในเมือง ${HUB.mapName(HUB.mapOf(g))} · ${BOSS[run.kind].name} อีก ${mmss(left)}`);
    await HUB.sleep(T.poll);
  }
}
// the server said no, and for how long: the one case where the same request may go out again
function refusal(g, since) {
  const n = g.lastNotice;
  if (!n || n.at < since) return null;
  const s = /(\d+)\s*(?:วินาที|วิ|s\b)/.exec(n.text);
  if (!/คูลดาวน์|คอมแบท|cooldown|combat/i.test(n.text) && !(s && /วาร์ป|warp/i.test(n.text))) return null;
  return { text: n.text, waitMs: s ? (Number(s[1]) + 1) * 1000 : T.pvpLock };
}
// the arena's exit is the same window, its button "ออกจากสนาม": press that; anything else, close it and press nothing
function exitPage(NAME) {
  const a = document.getElementById('wbalert'), box = document.getElementById('buyconfirm');
  if (!a || !box || !box.hidden) return { ok: false };
  a.click(); // hidden inside the arena, but its click still opens the game's window
  if (box.hidden) return { ok: false };
  const title = document.getElementById('bctitle'), yes = document.getElementById('bcyes');
  if (!box.querySelector('.wbd') || !title || !yes || yes.disabled || String(yes.textContent).trim() !== 'ออกจากสนาม' || !String(title.textContent).includes(NAME)) {
    const no = document.getElementById('bcno'); if (no) no.click(); return { ok: false };
  }
  yes.click();
  return { ok: true };
}
// true = the exit went out, once: the game's button, or its request when the button certainly was not pressed
async function sendLeave(id, g, run) {
  await HUB.warpGap(g);
  run.check();
  const audit = HUB.auditCheck?.(id, { type: 'worldBossWarp', enter: false, kind: run.kind });
  if (audit && !audit.ok) return false;
  const r = await HUB.pageRun(g, `(${exitPage})(${JSON.stringify(BOSS[run.kind].name)})`, 'world boss exit');
  if (r && r.ok === false) return ask(id, g, run, false);
  HUB.markWarp?.(g);
  return true; // no answer from the page = it may have been pressed: watched, never sent twice
}
// the game's word that THIS round is over, as this account's own session hears it: the event dead / fled / no HP, or a kill
// board whose kill time falls in the round (an old board, e.g. from opening the rankings, is hours earlier)
HUB.worldBossSignal = function worldBossSignal(id, ev) {
  const run = HUB.games.get(id)?.wb;
  if (!run || run.ended || ev.kind !== run.kind) return;
  const near = (t) => !!t && Math.abs(t - (run.round?.startAt || run.bossAt)) <= T.sameRound;
  if (ev.type === 'worldBossLast') {
    const from = run.round?.startAt || run.bossAt - T.sameRound;
    if (ev.killedAt >= from && ev.killedAt <= Date.now() + 60000 && ev.killedAt - from <= 45 * 60000 + T.sameRound) run.ended = 'บอสถูกปราบแล้ว';
    return;
  }
  const other = !!(run.round?.id && ev.id && ev.id !== run.round.id);
  const same = !other && ((!!ev.id && ev.id === run.round?.id) || near(ev.startAt));
  if (!same) return;
  if (ev.state === 'live' || ev.state === 'idle') run.round = { id: ev.id || run.round?.id || '', startAt: ev.startAt || run.round?.startAt || 0 };
  if (ev.state === 'dead') run.ended = 'บอสถูกปราบแล้ว';
  else if (ev.state === 'fled') run.ended = 'บอสจากไปแล้ว';
  else if (ev.state === 'live' && ev.hpFrac === 0) run.ended = 'HP บอสหมดแล้ว';
};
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
  if (!run.origin.auto || run.cancelled || run.userAutoOff || run.userMode || userStopped(g, run)) return false;
  run.check();
  if (!await HUB.setAuto(id, true, { unlessSleeping: !run.origin.sleeping })) throw Error('เปิด AUTO คืนไม่ได้');
  // the game names its mode only while AUTO runs: look right after, and take it back if it is another one
  const mode = (await HUB.liveUi(id)).mode;
  if (run.origin.mode && mode !== run.origin.mode) { await HUB.setAuto(id, false); throw Error('โหมด AUTO ไม่ตรงกับก่อนออกเดินทาง · ปิด AUTO ไว้'); }
  if (run.cancelled || userStopped(g, run)) { await HUB.setAuto(id, false); return false; } // ordered while the click was on its way
  return true;
}

// the free join, from a town only: through the game's own HUD button and window; the window's message only when there is no HUD
async function sendJoin(id, g, run) {
  try {
    await stageInTown(id, g, run);
    await waitInTown(g, run);
    // the cooldown left over from the latest real hit, cast or warp: nothing extra when it has passed
    if (!await clearToWarp(g, run, 0, true, T.patience)) throw Object.assign(Error('อยู่ในเมืองแล้วยังไม่มีช่วงปลอดการต่อสู้ · ไม่วาร์ป'), { later: true });
    if (!HUB.isTown(HUB.mapOf(g))) throw Error('ไม่ได้อยู่ในเมืองแล้ว · ไม่ส่งคำขอเข้าร่วม');
  } catch (e) { throw Object.assign(e, { notSent: !e.stopped, unsent: true }); }
  run.sentAt = Date.now();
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
  for (let tries = 0; ; tries++) {
    const sent = await sendJoin(id, g, run);
    if (!sent.ok) throw Object.assign(Error(sent.why), { notSent: true });
    await until(run, () => inArena(g, run) || !!refusal(g, run.sentAt), T.answer);
    if (inArena(g, run)) return true;
    const no = refusal(g, run.sentAt);
    if (!no) break;
    const refused = Object.assign(Error(`เกมยังไม่ให้วาร์ป: ${no.text}`), { notSent: true, waitMs: no.waitMs });
    if (!run.detoured || tries >= 2) throw refused;
    // already in town: wait out the cooldown the game named here, not another trip home and back
    say(g, 'staged', `รอคูลดาวน์ในเมือง · ${no.text}`);
    run.sentAt = 0;
    const ready = Date.now() + no.waitMs;
    try { while (Date.now() < ready) { await stillWanted(g, run); await HUB.sleep(T.poll); } } catch (e) { throw Object.assign(e, { notSent: !e.stopped, unsent: true }); }
  }
  // not confirmed: farm on at the same spot, and keep watching in case the game moves the character late
  if (HUB.mapOf(g) === run.origin.map) await resumeAuto(id, g, run);
  const heard = g.lastNotice?.at >= run.sentAt ? ` · เกมแจ้ง: ${g.lastNotice.text}` : '';
  say(g, 'unconfirmed', `เกมยังไม่ยืนยันการเข้า · ไม่ส่งซ้ำ${heard}`);
  while (!run.back && !await over(g, run)) {
    run.check();
    if (inArena(g, run)) return true;
    if (run.detoured && Date.now() - run.sentAt >= 2 * T.answer * T.poll) break; // no late move: do not idle in town all round
    await HUB.sleep(T.poll);
  }
  run.check();
  return inArena(g, run);
}
// AUTO in the arena, in hunt mode. '' = on; else why not (the player fights by hand either way)
async function huntInArena(id, g, run) {
  const o = run.origin;
  if (userStopped(g, run)) return 'คุณสั่งหยุด AUTO แล้ว';
  if (!o.mode) return 'อ่านโหมด AUTO เดิมไม่ได้ จึงไม่เปลี่ยน';
  run.switched = o.mode !== 'hunt';
  if (!await HUB.setAutoMode(g, 'hunt')) return 'สลับ AUTO เป็นล่ามอนไม่ได้';
  run.check();
  if (!await HUB.setAuto(id, true, { unlessSleeping: !o.sleeping })) return 'เปิด AUTO ไม่ได้';
  run.arenaAt = Date.now();
  if (run.cancelled || userStopped(g, run)) { await HUB.setAuto(id, false); return 'คุณสั่งหยุด AUTO แล้ว'; }
  return '';
}
// the mode from before the trip, only while it is still the one set here: a mode the player chose since stays
async function restoreMode(g, run) {
  if (!run.switched || run.cancelled) return;
  run.switched = false;
  const now = await HUB.autoMode(g);
  if (now && now !== 'hunt') run.userMode = now !== run.origin.mode;
  else if (!await HUB.setAutoMode(g, run.origin.mode)) HUB.log.warn(`world boss: AUTO mode not put back to ${run.origin.mode}`);
}
// the player fights. Stay until the event's verified end, the "back now" button, the switch going off, or the character is out
async function stay(id, g, run) {
  const why = await huntInArena(id, g, run);
  say(g, 'arena', `ถึงสนาม ${BOSS[run.kind].name} แล้ว · ${why || 'เปิด AUTO ล่ามอน (ยา/บัฟ) แต่เกมไม่ให้ AUTO เลือกตีบอสนี้'} · ตีบอสเอง`);
  while (inArena(g, run) && !run.back) {
    run.check();
    // AUTO switched off under the player's hands is their choice: not switched on again at home
    if (run.arenaAt && !run.userAutoOff && !g.data.stats.dead && HUB.actedSince(g, run.arenaAt) && !(await HUB.liveUi(id)).auto && inArena(g, run)) run.userAutoOff = true;
    // the game's own word for this round, or its window long passed: leave whatever is pressed and even if dead
    if (run.ended || Date.now() > run.until) { run.ended = run.ended || 'หมดเวลารอบ'; break; }
    // only the HUD going quiet: do not pull the character out from under the player's hands
    if (await over(g, run) && !g.data.stats.dead && !HUB.actedSince(g, Date.now() - T.quiet)) { run.ended = 'เกมปิดรอบแล้ว'; break; }
    await HUB.sleep(T.poll);
  }
  g.wbFightEnd = Date.now();
  // the player walked out before any end: theirs to lead, the saved spot is offered instead
  run.manual = !run.ended && !run.back && !inArena(g, run) && HUB.actedSince(g, Date.now() - T.quiet);
  // after an end or "back now" the fight's clicks do not stop the way back; the switch and "stop" still do
  run.owner.at = run.ended || run.back ? Infinity : g.wbFightEnd;
  if (run.ended) say(g, 'leaving', `${run.ended} · กำลังออกจากสนามและกลับจุดเดิม`);
}
// dead after the round ended: only a free way up (the game charges nothing in town; "here" only when it says free), pressed once
async function recover(id, g, run) {
  const up = () => !g.data.stats.dead;
  if (up()) return;
  if (!run.ended) throw Error('ตัวละครตายอยู่ · เกิดก่อน แล้วกด "กลับจุดเดิม"');
  say(g, 'leaving', `${run.ended} · ตัวละครตาย รอเกิดแบบฟรี`);
  if (await until(run, up, Math.ceil(T.selfUp / T.poll))) return;
  await HUB.respawnScreen?.(g, { choice: 'auto', allowPaid: false });
  if (!await until(run, up, Math.ceil(T.upWait / T.poll))) throw Error('ตัวละครยังตายอยู่ · ปุ่มเกิดฟรีไม่ตอบ กดเกิดในเกมเอง แล้วกด "กลับจุดเดิม"');
}
async function leave(id, g, run) {
  if (!inArena(g, run)) return;
  say(g, 'leaving', 'กำลังออกจากสนาม');
  if (!await HUB.setAuto(id, false)) throw Error('พัก AUTO ไม่สำเร็จ');
  const pausedAt = Date.now();
  for (let tries = 0; inArena(g, run); tries++) {
    while (!await clearToWarp(g, run, pausedAt, false, T.patience)) {
      if (Date.now() - pausedAt > T.exitWait) throw Error('ยังมีการโจมตีหรือสกิลต่อเนื่อง จึงยังออกไม่ได้ · กด "กลับจุดเดิม" เมื่อพ้นคอมแบท');
      say(g, 'leaving', 'ยังออกไม่ได้: เพิ่งโดนตีหรือใช้สกิล · รอพ้นคอมแบท');
    }
    if (!inArena(g, run)) return;
    const sentAt = Date.now();
    if (!await sendLeave(id, g, run)) throw Error('ส่งคำขอออกไม่ได้');
    await until(run, () => !inArena(g, run) || !!refusal(g, sentAt), T.answer);
    if (!inArena(g, run)) return;
    const no = refusal(g, sentAt);
    if (!no || tries >= 2) throw Error('เกมยังไม่ยืนยันการออกจากสนาม · กด "Portal กลับ" ในเกม');
    await until(run, () => !inArena(g, run), Math.ceil(no.waitMs / T.poll)); // ask again only after the named wait
  }
}
// no warp to the origin: warp to its region town (if not in a town already), say so and stop there. Always throws
async function waitInTownInstead(id, g, run, why) {
  const o = run.origin; const name = HUB.mapName(o.map);
  let where = '';
  if (!HUB.isTown(HUB.mapOf(g))) {
    const town = HUB.isTown(o.map) ? o.map : HUB.bankTown?.(o.map);
    try { if (!town) throw Error('ไม่รู้จักเมืองของภูมิภาคนี้'); await warpLeg(id, g, run, town, false); } catch (e) { run.check(); where = ` · ไปรอในเมืองไม่ได้: ${e.message}`; }
  }
  where = where || ` · รอในเมือง ${HUB.mapName(HUB.mapOf(g))}`;
  throw Error(`${why}${where} · AUTO ปิด จุดเดิมยังเก็บไว้ · พาตัวละครไป ${name} เอง แล้วกด "กลับจุดเดิม"`);
}
// back to the saved map, channel and spot; AUTO only with all of it confirmed
async function goBack(id, g, run) {
  const o = run.origin; const name = HUB.mapName(o.map);
  say(g, 'returning', `กำลังกลับ ${name}`);
  if (HUB.mapOf(g) !== o.map || (o.ch && await HUB.readChannel(g) !== o.ch)) {
    if (!await HUB.setAuto(id, false)) throw Error('พัก AUTO ไม่สำเร็จ'); // not fighting while it travels
    if (HUB.mapOf(g) !== o.map) {
      try { await warpLeg(id, g, run, o.map, false); } catch (e) { if (!e.noWarp) throw e; await waitInTownInstead(id, g, run, e.message); }
    }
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
  const run = g.wb = { ...found, startedAt, owner: { at: startedAt }, char: who(g), account: HUB.account(id), win: g.win, cancelled: false, back: false, ended: '', origin: null };
  run.check = guard(id, g, run);
  g.wbDrive = true;
  let left = false; // a join request went out
  try {
    const ui = await HUB.liveUi(id);
    const map = HUB.mapOf(g); const p = await HUB.gamePosition(g);
    const ch = await HUB.readChannel(g);
    const mode = ui.mode || await HUB.autoMode(g); // read before anything is changed
    run.check();
    if (!p || p.map !== map) throw Error('อ่านแมพหรือพิกัดไม่ได้ · ยังไม่ออกเดินทาง');
    const plan = run.account.farmPlans?.[run.char];
    const hunting = !mode || mode === 'hunt';
    run.origin = { map, x: p.x, y: p.y, ch: ch || 0, auto: !!ui.auto, mode, sleeping: !!ui.sleeping,
      target: hunting && plan?.mob && plan.map === map ? (NAMES.mobs[plan.mob] || HUB.pretty(plan.mob)) : '' };
    // still in a town with an unfinished trip's spot: that spot and activity stay the origin, the town never replaces them
    const held = savedSpot(id, g);
    if (held && HUB.isTown(map) && held.map !== map) {
      run.origin = { map: held.map, x: held.x, y: held.y, ch: held.ch || 0, auto: !!held.auto, mode: held.mode || '', sleeping: !!ui.sleeping, target: held.target || '' };
      run.detoured = true;
    }
    if (run.origin.auto && !await HUB.setAuto(id, false)) throw Error('พัก AUTO ไม่สำเร็จ');
    run.pausedAt = Date.now();
    if (run.back || await over(g, run)) { if (!run.detoured) await resumeAuto(id, g, run); say(g, 'wait', 'รอบบอสจบหรือถูกยกเลิกก่อนออกเดินทาง'); return; }
    run.check();
    const before = { worldBoss: run.account.worldBoss, farmSpot: run.account.farmSpot };
    // one departure per event, kept across a restart
    run.account.worldBoss = { ...run.account.worldBoss, done: [...(run.account.worldBoss?.done || []), run.key].slice(-8) };
    // the way back is on disk before leaving: after a restart or a failure "กลับไปฟาร์มจุดเดิม" still knows it
    const o = run.origin;
    run.account.farmSpot = { char: run.char, map: o.map, x: o.x, y: o.y, ch: o.ch, auto: o.auto, mode: o.mode, target: o.target, pending: true, wb: run.key, kind: run.kind };
    if (!HUB.store.save()) { Object.assign(run.account, before); throw Error('บันทึกจุดกลับไม่สำเร็จ · ยังไม่ออกเดินทาง'); }
    left = true;
    if (!await join(id, g, run)) {
      if (run.detoured && !userStopped(g, run)) await returnFromDetour(id, g, run);
      else if (HUB.mapOf(g) === run.origin.map) await resumeAuto(id, g, run);
      say(g, 'blocked', 'เข้าร่วมไม่สำเร็จ · ฟาร์มต่อ');
      return;
    }
    await stay(id, g, run);
    if (!run.manual) run.check(); // walked out by hand: said as that below, nothing more is led
    if (run.userAutoOff) revoke(run.account);
    await restoreMode(g, run);
    if (run.manual) {
      if (run.arenaAt && !run.origin.auto) await HUB.setAuto(id, false);
      say(g, 'blocked', 'คุณออกจากสนามเอง · ไม่พากลับเอง กด "กลับจุดเดิม" เมื่อต้องการ');
      return;
    }
    await recover(id, g, run);
    await leave(id, g, run);
    if (run.arenaAt && !run.origin.auto && !run.userAutoOff) await HUB.setAuto(id, false); // it was off before the trip
    const back = await goBack(id, g, run);
    const spot = run.account.farmSpot;
    if (spot?.wb === run.key) { spot.pending = false; delete spot.wb; } // back: the spot is an ordinary one again
    HUB.store.save();
    say(g, 'done', back);
  } catch (e) {
    HUB.log.warn(`acc ${id}: world boss round: ${e.message}`);
    // AUTO was paused and is not coming back by itself: nothing else may switch it on meanwhile (HUB.depositHeld)
    const hold = () => { if (run.origin?.auto) g.depositHold = Date.now(); };
    if (run.origin && HUB.games.get(id) === g && who(g) === run.char) await restoreMode(g, run).catch(() => {});
    if (run.cancelled) {
      hold(); revoke(run.account);
      say(g, 'wait', run.switched ? `${STOPPED} · โหมด AUTO ในเกมยังเป็นล่ามอน` : STOPPED);
    } else if (e.stopped && e.unsent) { // the player's stop before anything was sent: this round is skipped
      revoke(run.account); // stopped on the way to safety: the spot stays open for "กลับไปฟาร์มจุดเดิม", AUTO off
      if (!run.detoured && run.account.farmSpot?.wb === run.key) { run.account.farmSpot.pending = false; delete run.account.farmSpot.wb; }
      HUB.store.save();
      say(g, 'blocked', e.message);
    } else if (e.notSent) { // nothing got in: this round may be tried again (a few times; waiting out a fight is not counted)
      const misses = e.later ? 0 : g.wbMiss?.key === run.key ? g.wbMiss.n + 1 : 1;
      if (!e.later) g.wbMiss = { key: run.key, n: misses };
      const final = !!(e.final || run.detoured); // left for town (or no way there): back to the old activity, no second trip
      const again = !final && misses < 5;
      if (again) {
        const wb = run.account.worldBoss;
        run.account.worldBoss = { ...wb, done: (wb?.done || []).filter((x) => x !== run.key) };
      }
      g.wbRetryAt = Date.now() + (e.waitMs || (e.later ? T.again : 15000 * misses));
      let stranded = '';
      if (run.detoured && !userStopped(g, run)) {
        try { await returnFromDetour(id, g, run); } catch (back) { stranded = ` · กลับจุดเดิมไม่สำเร็จ: ${back.message}`; hold(); }
      } else {
        if (run.account.farmSpot?.wb === run.key) { run.account.farmSpot.pending = false; delete run.account.farmSpot.wb; }
        if (run.origin.auto && !userStopped(g, run)) await HUB.setAuto(id, true, { unlessSleeping: !run.origin.sleeping });
      }
      HUB.store.save();
      const text = `${e.message}${again ? '' : misses >= 5 ? ` · ลองครบ ${misses} ครั้งแล้ว ข้ามรอบนี้` : ' · ข้ามรอบนี้'}${stranded}`;
      say(g, e.later || !again || stranded ? 'blocked' : 'wait', text);
      if (!again || stranded) HUB.notify(id, 'worldBoss', `🌋 World Boss: ${text}`);
    } else if (!left) { // nothing went to the game: it farms on and looks again shortly
      g.wbRetryAt = Date.now() + 30000;
      if (run.origin?.auto && !run.detoured && !userStopped(g, run)) await HUB.setAuto(id, true, { unlessSleeping: !run.origin.sleeping });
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

// how long until the boss, as the game says it: its HUD countdown, else the server's event; the published time only when
// neither can be read
function untilBoss(hud, event, timed, now) {
  if (hud?.live || event?.state === 'live') return { left: 0 };
  if (hud?.comesIn != null) return { left: hud.comesIn, from: 'ตัวนับของเกม' };
  if (event?.startAt) return { left: event.startAt - now, from: 'เซิร์ฟเวอร์แจ้ง' };
  return { left: timed ? timed.start - now : 0, from: 'ตามเวลาประกาศ ยังอ่านตัวนับของเกมไม่ได้' };
}
const mmss = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
// a detour that did not end in the arena: back to the saved map, channel and spot, not left standing in town
async function returnFromDetour(id, g, run) {
  const back = await goBack(id, g, run);
  const spot = run.account.farmSpot;
  if (spot?.wb === run.key) { spot.pending = false; delete spot.wb; }
  HUB.store.save();
  run.detoured = false;
  return back;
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
  const boss = untilBoss(hud, event, timed, now);
  const leg = HUB.isFieldMap(HUB.mapOf(g)) ? T.warpLeg : 0;
  if (boss.left > T.lead + T.prep + leg) { say(g, 'wait', `${BOSS[kind].name} อีก ${mmss(boss.left)} (${boss.from}) · ทำต่อไปก่อน ออกเมื่อเหลือ ${mmss(T.lead + leg)}`); return; }
  const why = busy(id, g, kind);
  if (why) { say(g, 'wait', `${BOSS[kind].name} เปิดแล้ว · ${why}`); return; }
  const end = timed ? timed.start + timed.open * 60000 : event.endsAt || now + 35 * 60000;
  await round(id, g, { kind, key, end, timed, until: end + T.grace, hud: !!hud, bossAt: timed?.start || event?.startAt || now,
    round: event ? { id: event.id || '', startAt: event.startAt || 0 } : null });
}
HUB.worldBossTripTick = function worldBossTripTick() {
  return Promise.all(HUB.openGames().filter(([id]) => prefs(id).on).map(([id, g]) => step(id, g)));
};

// the spot a round left open (left by hand, an error, a reconnect, a restart): same account and character only
const savedSpot = (id, g) => { const s = HUB.account(id)?.farmSpot; return s?.wb && s.pending && g && s.char === who(g) ? s : null; };
// which boss that round was: the arena it stands in, else what was saved, else (a 2.1.17 spot: no kind, key "12:30@day") the
// published round named by the key. '' = cannot be told
function spotKind(g, spot) {
  const here = Object.keys(BOSS).find((k) => BOSS[k].arena === HUB.mapOf(g));
  const round = /^(\d\d:\d\d)@\d+$/.exec(spot.wb)?.[1];
  return here || (BOSS[spot.kind] ? spot.kind : ROUNDS.find((r) => r.id === moved([round])[0])?.kind || '');
}
async function savedReturn(id, g, spot, kind) {
  const startedAt = Date.now();
  const run = g.wb = { kind, key: spot.wb, startedAt, owner: { at: Infinity }, char: who(g), account: HUB.account(id), win: g.win,
    cancelled: false, back: true, ended: '', end: Infinity, until: Infinity,
    origin: { map: spot.map, x: spot.x, y: spot.y, ch: spot.ch || 0, auto: !!spot.auto, mode: spot.mode || '', target: spot.target || '', sleeping: false } };
  run.check = guard(id, g, run);
  g.wbDrive = true;
  try {
    say(g, 'returning', 'กำลังกลับจุดเดิมตามที่สั่ง');
    run.switched = !!spot.mode && spot.mode !== 'hunt' && await HUB.autoMode(g) === 'hunt'; // still the mode the round set
    await restoreMode(g, run);
    await leave(id, g, run);
    const back = await goBack(id, g, run);
    spot.pending = false; delete spot.wb; HUB.store.save();
    say(g, 'done', back);
  } catch (e) {
    HUB.log.warn(`acc ${id}: world boss saved return: ${e.message}`);
    say(g, 'blocked', e.message);
  } finally { g.wbDrive = false; g.wb = null; HUB.pushState(); }
}
// "back now": the return the player asks for, AUTO as it was. Switching it off: nothing more is done (the spot stays saved)
HUB.worldBossReturn = (id) => {
  const g = HUB.games.get(id); const run = g?.wb;
  if (run) { run.back = true; return { ok: true }; }
  const spot = savedSpot(id, g);
  if (!spot) return { ok: false, error: 'ไม่มีรอบ World Boss หรือจุดกลับของตัวละครนี้' };
  if (!HUB.playing(g) || !g.win || g.win.isDestroyed()) return { ok: false, error: 'บัญชีนี้ยังไม่ได้เข้าเกม' };
  const kind = spotKind(g, spot);
  if (!kind) return { ok: false, error: `จุดกลับที่ค้างระบุชนิดบอสไม่ได้ (คีย์รอบ "${spot.wb}") และตัวละครไม่ได้อยู่ในสนามบอส · กลับแมพ ${HUB.mapName(spot.map)} เองในเกม` };
  if (g.data.stats.dead) return { ok: false, error: 'ตัวละครตายอยู่ กดเกิดก่อน' };
  const busy = HUB.driverOf(g) || (g.bagBusy || g.depositBusy ? 'material' : null) || (HUB.travellingNow(g) ? 'manual' : null);
  if (busy) return { ok: false, error: `รอ: กำลัง${HUB.DRIVE_TH[busy]}` };
  return { ok: true, done: savedReturn(id, g, spot, kind) };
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
    active: !!g?.wb, saved: !g?.wb && !!savedSpot(id, g), phase: g?.wbPhase || 'wait', note: g?.wbNote || '',
    fight: HUB.WORLD_FIGHT_NOTE,
    // what the game itself announces, in Bangkok time
    live: Object.keys(BOSS).map((kind) => { const t = serverStart(kind); const w = HUB.bosses.world.get(kind); return w?.state === 'live' ? `${BOSS[kind].name} กำลังสู้` : t > now ? `${BOSS[kind].name} ${clock(t)} น.` : ''; }).filter(Boolean),
  };
};
