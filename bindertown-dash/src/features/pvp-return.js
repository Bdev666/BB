const HUB = require('../core/hub');
const NAMES = require('../game-names');

// ---------- died on the CH10 PvP channel: town respawn, walk back, CH10, then AUTO (opt-in per account) ----------
// The game gets a character up only in town on the PvP channel. One round per death: the town button is pressed once, the way
// back is the game's own travel (free warp, else walk; same cooldowns), and AUTO goes on only after CH10, map and spot are all
// confirmed. The player's stop / hands, another character, a disconnect or a question from the game ends the round; from then
// on (g.pvp.hold) nothing puts AUTO back on by itself until the player orders something.
// g.pvp = { active, hold, declined, revived, phase, note, char, origin, farming, done }
const CH = 10;
HUB.pvpTiming = { poll: 1000, channelReads: 4, revive: 120, travelTries: 5, travelWait: 5000, channelTries: 24, channelWait: 5000 };
const T = HUB.pvpTiming;
const who = (g) => String(g.data.stats.name || '');
const enabled = (id) => !!HUB.account(id)?.pvpReturn;

// ---------- the game's own channel chip and menu (#chbtn "CH 10 ⚔", #chmenu rows) ----------
const READ_JS = `(() => { const b = document.getElementById('chbtn'); if (!b || b.hidden) return null; const m = /\\bCH\\s*(\\d+)/.exec(b.textContent || ''); return m ? Number(m[1]) : null; })()`;
const OPEN_JS = `(() => { const b = document.getElementById('chbtn'); const m = document.getElementById('chmenu'); if (!b || !m) return false; if (m.style.display !== 'block') b.click(); return m.style.display === 'block'; })()`;
const CLOSE_JS = `(() => { const b = document.getElementById('chbtn'); const m = document.getElementById('chmenu'); if (b && m && m.style.display === 'block') b.click(); return true; })()`;
// a row that leaves the menu open was only queued behind the game's cooldown: closing the menu drops it (the game would
// otherwise switch later by itself, after the player may have said stop)
const PICK_JS = (ch) => `(() => { const m = document.getElementById('chmenu'); if (!m) return 'missing';
  const row = [...m.querySelectorAll('button.chrow')].find((r) => !r.classList.contains('chquiet') && /^\\s*CH\\s*${Number(ch)}(?!\\d)/.test(r.textContent || ''));
  if (!row) return 'missing'; if (row.disabled) return row.classList.contains('cur') ? 'current' : 'locked';
  row.click(); return m.style.display === 'block' ? 'queued' : 'sent'; })()`;
HUB.readChannel = async (g) => { const n = await HUB.pageRun(g, READ_JS, 'pvp channel'); return Number.isInteger(n) && n > 0 ? n : null; };
// throws when CH cannot be reached; check() throws when the round must stop
HUB.switchChannel = async function switchChannel(id, g, ch, check) {
  let why = 'อ่านเมนู CH ไม่ได้';
  try {
    for (let i = 0; i < T.channelTries; i++) {
      check();
      if (await HUB.readChannel(g) === ch) return true;
      if (await HUB.pageRun(g, OPEN_JS, 'pvp channel menu')) {
        await HUB.sleep(T.poll); // the game asks the server for the channel list and draws the rows again
        check();
        const r = await HUB.pageRun(g, PICK_JS(ch), 'pvp channel pick');
        if (r === 'locked') throw Error(`เกมยังไม่ให้เข้า CH${ch}`);
        if (r === 'sent') {
          for (let n = 0; n < 10; n++) { await HUB.sleep(T.poll); check(); if (await HUB.readChannel(g) === ch) return true; }
          why = `เกมยังไม่ยืนยันว่าอยู่ CH${ch}`;
        } else if (r === 'queued') why = `รอคูลดาวน์ย้าย CH${ch} นานเกินไป`;
        await HUB.pageRun(g, CLOSE_JS, 'pvp channel menu close');
      }
      await HUB.sleep(T.channelWait);
    }
    throw Error(why);
  } finally { await HUB.pageRun(g, CLOSE_JS, 'pvp channel menu close'); }
};

function say(g, run, phase, note) {
  run.phase = phase; run.note = note;
  if (g.pvp === run) HUB.pushState();
}
// the round ends without AUTO: nothing may switch it on behind the player's back
function end(id, g, run, phase, note) {
  run.active = false; run.hold = true; g.pvpDrive = false;
  say(g, run, phase, note);
  HUB.log.info(`acc ${id}: pvp return ${phase}: ${note}`);
}

HUB.pvpOwnsDeath = (id, g) => !!g?.pvp?.active;
HUB.pvpState = (id) => {
  const run = HUB.games.get(id)?.pvp;
  return { on: enabled(id), active: !!run?.active, phase: run?.phase || 'off', note: run?.note || '' };
};
// The player's word (stop, AUTO, travel, respawn, plan) is above the round. release = the player leads the character now, so
// the hold goes too. Resolves when the round has really let go of the character.
HUB.pvpCancel = function pvpCancel(id, why = 'สั่งหยุดแล้ว', { release = false } = {}) {
  const g = HUB.games.get(id); const run = g?.pvp;
  if (!run) return Promise.resolve();
  if (run.active) end(id, g, run, 'off', why);
  if (release) { run.hold = false; HUB.pushState(); }
  return run.done || Promise.resolve();
};
HUB.pvpReturnSet = function pvpReturnSet(id, on) {
  const account = HUB.account(id);
  if (!account) return { ok: false, error: 'ไม่พบบัญชี' };
  account.pvpReturn = !!on; HUB.store.save();
  if (!on) HUB.pvpCancel(id, 'ปิดการกลับหลังตายแล้ว', { release: true });
  HUB.pushState();
  return { ok: true };
};

// where to go back to: the saved farm spot of that map, else the last confirmed farming sample of it. A boss trip goes back
// to the farm, whatever map it died on. A town or boss position is never used.
function originOf(id, g, map) {
  const spot = HUB.farmSpot(id, g);
  const sample = g.pvpSample?.char === who(g) ? g.pvpSample : null;
  const away = ['going', 'spawn', 'returning'].includes(g.plan?.phase) && g.plan.on;
  const from = away ? spot : spot?.map === map ? spot : sample?.map === map ? sample : null;
  return from ? { map: from.map, x: from.x, y: from.y } : null;
}

// true = this death belongs to the CH10 flow (a second report of the same death stays true and starts nothing)
HUB.pvpOnDeath = function pvpOnDeath(id, g, { fresh = false } = {}) {
  const old = g.pvp;
  if (old?.active && !old.revived) return true;
  if (!old?.active && !fresh && old?.declined) return false;
  const account = HUB.account(id); const map = HUB.mapOf(g);
  const drive = HUB.driverOf(g);
  const eligible = enabled(id) && g.inGame && !g.demo && g.status === 'online' && !!who(g) &&
    (old?.active || (!g.humanCheck && !HUB.atWindow(g) && HUB.isFieldMap(map) && !HUB.WORLD_ARENAS?.has(map) && !['raid', 'manual', 'bounty', 'refine'].includes(drive)));
  if (!eligible) return false;
  const again = old?.active ? old : null; // killed on the way back: a new round to the same place
  const sample = g.pvpSample?.char === who(g) ? g.pvpSample : null;
  const stopped = !!g.userStopAt && (!sample || g.userStopAt >= sample.at);
  const run = g.pvp = {
    active: true, hold: false, declined: false, revived: false, phase: 'town', note: 'ตรวจช่องที่ตาย', char: who(g), account,
    channel: again ? CH : sample?.channel ?? null,
    origin: again ? again.origin : originOf(id, g, map),
    farming: again ? again.farming : !stopped && !g.potionStopped && !!(sample?.auto || g.autoAtDeath),
  };
  if (again) { again.active = false; }
  g.pvpDrive = true;
  run.done = (async () => {
    try {
      await again?.done;
      await work(id, g, run);
    } catch (e) {
      if (g.pvp !== run || !run.active) return; // stopped, or the next round took over
      end(id, g, run, 'blocked', e.message);
      HUB.farmPlanStop?.(id, `กลับหลังตายไม่สำเร็จ: ${e.message}`);
    }
  })();
  return true;
};

function guard(id, g, run) {
  return () => {
    if (g.pvp !== run || !run.active) throw Error('หยุดการกลับแล้ว');
    if (HUB.games.get(id) !== g || HUB.account(id) !== run.account || !g.inGame || g.status !== 'online') throw Error('หลุดหรือบัญชีเปลี่ยน');
    if (who(g) !== run.char) throw Error('ตัวละครเปลี่ยน');
    if (!enabled(id)) throw Error('ปิดการกลับหลังตายแล้ว');
    if (g.humanCheck) throw Error('เกมขอยืนยันว่าเป็นคน');
    if (HUB.atWindow(g)) throw Error('ผู้เล่นเข้าควบคุมหน้าเกม');
    if (run.revived && g.data.stats.dead) throw Error('ตัวละครตายระหว่างทาง');
  };
}

async function townRespawn(g, run, check) {
  let pressed = false;
  for (let i = 0; i < T.revive; i++) {
    check();
    const r = await HUB.respawnScreen(g, pressed ? {} : { choice: 'town' });
    check();
    if (r?.clicked) pressed = true;
    else if (r && !r.dead && !g.data.stats.dead) {
      // up without our button (someone revived it where it lay) counts too; after the town button only the town does
      if (!pressed || HUB.isTown(HUB.mapOf(g))) return;
    }
    say(g, run, 'town', pressed ? 'เกิดในเมือง · รอเกมยืนยันว่าฟื้น' : 'เกิดในเมือง · รอปุ่มของเกม');
    await HUB.sleep(T.poll);
  }
  throw Error(pressed ? 'เกมยังไม่ยืนยันว่าตัวละครฟื้นในเมือง' : 'กดเกิดในเมืองไม่ได้');
}

async function work(id, g, run) {
  const check = guard(id, g, run);
  // the game's own chip says which channel it died on; an unreadable chip falls back to what was seen while farming
  let channel = null;
  for (let i = 0; i < T.channelReads && channel == null; i++) {
    if (i) await HUB.sleep(T.poll / 2);
    check();
    channel = await HUB.readChannel(g);
  }
  check();
  channel = channel ?? run.channel;
  if (channel !== CH) { // another channel: the usual respawn, exactly as without this switch
    run.active = false; run.declined = true; g.pvpDrive = false;
    say(g, run, 'off', channel == null ? 'อ่าน CH ไม่ได้ · ใช้ทางเกิดเดิม' : '');
    if (g.plan?.on && g.plan.diedAway) HUB.farmPlanStop?.(id, 'ตัวละครตายระหว่างทาง'); // as without this switch
    HUB.backupRespawn?.(id);
    return;
  }
  await townRespawn(g, run, check);
  run.revived = true;
  check();
  const origin = run.origin;
  if (!origin) throw Error('ไม่มีจุดกลับที่ยืนยัน · กด "จำจุดนี้" ที่จุดฟาร์ม');
  const name = HUB.mapName(origin.map);
  say(g, run, 'going', `กำลังกลับ ${name}`);
  if ((await HUB.liveUi(id)).auto) await HUB.setAuto(id, false); // it would fight on the way
  for (let i = 1; ; i++) {
    check();
    try { await HUB.goToMap(id, g, origin.map, check); break; } catch (e) {
      check();
      if (i >= T.travelTries || /เกมถาม/.test(e.message)) throw e;
      say(g, run, 'going', `กำลังกลับ ${name} · ${e.message} · ลองใหม่`);
      await HUB.sleep(T.travelWait);
    }
  }
  check();
  if (!await HUB.setAuto(id, false)) throw Error('พัก AUTO ไม่สำเร็จ');
  if (await HUB.readChannel(g) !== CH) {
    say(g, run, 'going', `กำลังย้ายกลับ CH${CH}`);
    await HUB.switchChannel(id, g, CH, check);
  }
  say(g, run, 'going', `กำลังกลับจุดเดิมใน ${name}`);
  check();
  g.materialTrip = true; g.bagBusy = true; // the same walk (and the auditor's same permission) as the player's way back
  try { await HUB.walkToSpot(id, g, origin.map, origin, true, check); } finally { g.materialTrip = false; g.bagBusy = false; }

  // AUTO only with everything confirmed again
  const confirm = async () => {
    const channelNow = await HUB.readChannel(g); const p = await HUB.gamePosition(g);
    check();
    if (channelNow !== CH) throw Error(`ยังยืนยัน CH${CH} ไม่ได้ · ไม่เปิด AUTO`);
    if (HUB.mapOf(g) !== origin.map || !p || p.map !== origin.map || Math.hypot(p.x - origin.x, p.y - origin.y) > 2.5) throw Error('ยังไม่ถึงจุดเดิม · ไม่เปิด AUTO');
  };
  await confirm();
  const plan = run.account.farmPlans?.[run.char];
  if (plan?.mob && plan.map === origin.map) {
    const mob = NAMES.mobs[plan.mob] || HUB.pretty(plan.mob);
    const r = await HUB.mobFilterOnly(id, g, plan.map, mob);
    if (!r?.ok || !r.found) throw Error(`ยังยืนยันเป้าหมาย ${mob} ไม่ได้ · ไม่เปิด AUTO`);
    await confirm();
  }
  const spot = HUB.farmSpot(id, g);
  if (spot?.pending && spot.map === origin.map) { spot.pending = false; HUB.store.save(); }
  if (!run.farming) { end(id, g, run, 'off', `ถึงจุดเดิมใน CH${CH} แล้ว · ก่อนตายไม่ได้ฟาร์ม จึงไม่เปิด AUTO`); return; }
  if (!await HUB.setAuto(id, true, { unlessSleeping: true })) throw Error('ถึงจุดเดิมแล้ว แต่เปิด AUTO คืนไม่ได้');
  if (!run.active) { await HUB.setAuto(id, false); return; } // the stop landed while the click was on its way
  run.active = false; g.pvpDrive = false;
  say(g, run, 'farm', `ฟาร์มต่อใน CH${CH}`);
  HUB.log.info(`acc ${id}: pvp return done: ${origin.map} CH${CH}`);
}

// while it farms: remember channel and spot; a death the event stream missed is picked up here
async function look(id, g) {
  const run = g.pvp;
  if (!g.inGame || g.demo || g.status !== 'online' || !who(g)) return;
  if (g.data.stats.dead) { if (enabled(id)) HUB.pvpOnDeath(id, g); return; }
  if (run && !run.active) {
    run.declined = false;
    if (run.hold && (await HUB.liveUi(id)).auto) { run.hold = false; HUB.pushState(); } // the player switched AUTO on
  }
  if (!enabled(id) || run?.active || run?.hold) return;
  const map = HUB.mapOf(g);
  const away = g.plan?.on && ['going', 'spawn', 'returning'].includes(g.plan.phase);
  if (away || !HUB.isFieldMap(map) || HUB.driverOf(g) || g.travelling || !(await HUB.liveUi(id)).auto) return;
  const channel = await HUB.readChannel(g); const p = await HUB.gamePosition(g);
  if (channel == null || !p || p.map !== map || HUB.mapOf(g) !== map || g.data.stats.dead) return;
  g.pvpSample = { char: who(g), channel, map, x: p.x, y: p.y, auto: true, at: Date.now() };
}
HUB.pvpTick = function pvpTick() {
  return Promise.all([...HUB.games].filter(([id, g]) => enabled(id) || g.pvp).map(([id, g]) => look(id, g).catch((e) => HUB.log.warn(`acc ${id}: pvp return: ${e.message}`))));
};
