'use strict';
const HUB = require('../core/hub');

// ---------- เก็บทรัพยากรอัตโนมัติ: collect (the game's own AUTO gather / fish), deposit one round when the bag is heavy, back to the spot ----------
// The game has ONE AUTO switch and a mode (document.body.dataset.automode: 'gather' | 'fish' | the farm). BinderDash cannot choose the mode or
// the target for the player (no confirmed command for it), so the player sets the game up once, stands where it collects and presses "จำจุดนี้":
// the account, character, map, position and the mode seen at that moment are kept. From then on this module only
//   · watches that the game is collecting there (AUTO on, the same mode, the same map),
//   · when the bag reaches the weight set for the bank (weightFullPct) starts ONE round of HUB.materialBank (remote bank when the account may,
//     otherwise the walk to the keeper, which pauses AUTO, deposits, walks back to the exact spot and turns AUTO on again),
//   · checks the way back (map, spot, AUTO, mode) and says what it found; it never loops: a round that did not move anything rests 15 minutes.
// Never here: salvage, sale, listing or cancelling a listing, buying a vault, paying for a trip, depositing gear or boss drops (the bank rules decide
// what is moved). Off, a stop pressed by the player, a character change or a hand on the game ends the round and AUTO is not turned on again.
const ACTIVITY = {
  logging: { label: 'ตัดไม้', mode: 'gather' },
  fishing: { label: 'ตกปลา', mode: 'fish' },
  harvest: { label: 'เก็บเกี่ยว', mode: 'gather' },
  spirit: { label: 'เก็บวิญญาณ', mode: '', why: 'ยังยืนยันคำสั่งเก็บวิญญาณของเกมไม่ได้ จึงไม่เดาและไม่ส่งคำสั่งทดลองกับบัญชีจริง' },
};
HUB.GATHER_ACTIVITY = ACTIVITY;
const MODE_TH = { gather: 'เก็บของ', fish: 'ตกปลา' };
const who = (g) => String(g.data.stats.name || '');
const REST_EMPTY = 15 * 60000; // a round that moved nothing: not again for 15 minutes
const REST_DONE = 5 * 60000;
const ensure = (id) => { const a = HUB.account(id); if (!a) return null; return a.gather || (a.gather = { on: false, activity: '', spot: null }); };
const spotOf = (id, g) => { const s = HUB.account(id)?.gather?.spot; return s && g && s.char && s.char === who(g) ? s : null; };
const run = (g) => g.gather || (g.gather = { phase: 'off', note: '', at: 0, bankAt: 0 });
const say = (g, phase, note) => { const r = run(g); if (r.phase !== phase || r.note !== note) { r.phase = phase; r.note = note; r.at = Date.now(); HUB.pushState?.(); } };
const near = (p, s) => !!p && p.map === s.map && Math.hypot(p.x - s.x, p.y - s.y) <= 3;

// what the dashboard shows (plain data)
HUB.gatherState = function gatherState(id) {
  const c = HUB.account(id)?.gather; const g = HUB.games.get(id);
  const r = g ? run(g) : { phase: 'off', note: '' };
  const spot = g && c ? spotOf(id, g) : null;
  return { on: !!c?.on, activity: c?.activity || '', phase: c?.on ? r.phase : 'off', note: c?.on ? r.note : '',
    spot: spot ? { map: spot.map, name: HUB.mapName(spot.map), x: Math.round(spot.x), y: Math.round(spot.y), mode: spot.mode } : null,
    activities: Object.entries(ACTIVITY).map(([k, v]) => ({ id: k, label: v.label, ok: !v.why, why: v.why || '' })) };
};

HUB.gatherSet = function gatherSet(id, patch = {}) {
  const c = ensure(id); const g = HUB.games.get(id);
  if (!c) return { ok: false, error: 'ไม่พบบัญชี' };
  if (patch.activity != null) {
    const a = ACTIVITY[patch.activity];
    if (!a) return { ok: false, error: 'ไม่รู้จักกิจกรรมนี้' };
    if (a.why) return { ok: false, error: `${a.label}: ${a.why}` };
    if (c.on) return { ok: false, error: 'ปิดการเก็บก่อนเปลี่ยนกิจกรรม' };
    if (c.activity !== patch.activity) { c.activity = patch.activity; if (c.spot && c.spot.mode !== a.mode) c.spot = null; } // a spot of another mode is no spot
  }
  if (patch.on === true) {
    if (!c.activity) return { ok: false, error: 'เลือกกิจกรรมก่อน' };
    if (!g || !spotOf(id, g)) return { ok: false, error: 'กด "จำจุดนี้" ระหว่างที่เกมกำลังเก็บอยู่ก่อน' };
    c.on = true; g.gatherOffAt = 0; run(g).bankAt = 0; say(g, 'wait', 'เปิดแล้ว · รอตรวจว่าเกมกำลังเก็บอยู่ที่จุดนี้');
  }
  if (patch.on === false) {
    c.on = false;
    if (g) { g.gatherOffAt = Date.now(); say(g, 'off', ''); } // a round on its way ends at its next check and does not turn AUTO on again
  }
  HUB.store.save(); HUB.pushState?.();
  return { ok: true, text: c.on ? 'เปิดเก็บทรัพยากรแล้ว' : 'ปิดแล้ว' };
};

// "จำจุดนี้": only while the game is really collecting in the mode of the chosen activity, on a field map, with a readable position
HUB.gatherMark = async function gatherMark(id) {
  const c = ensure(id); const { g, error } = HUB.tripReady(id);
  if (error) return { ok: false, error };
  if (!c?.activity) return { ok: false, error: 'เลือกกิจกรรมก่อน' };
  const want = ACTIVITY[c.activity].mode;
  if (!HUB.isFieldMap(HUB.mapOf(g))) return { ok: false, error: 'จำจุดได้เฉพาะแมพนอกเมืองที่กำลังเก็บอยู่' };
  const ui = await HUB.liveUi(id);
  if (!ui.auto || ui.mode !== want) return { ok: false, error: `ในเกมต้องเปิด AUTO โหมด${MODE_TH[want]}และเลือกเป้าหมายไว้ก่อน (ตอนนี้ ${ui.auto ? `โหมด ${ui.mode || 'อ่านไม่ได้'}` : 'AUTO ปิดอยู่'})` };
  const p = await HUB.gamePosition(g);
  if (!p || p.map !== HUB.mapOf(g)) return { ok: false, error: 'อ่านพิกัดไม่ได้' };
  c.spot = { char: who(g), map: p.map, x: p.x, y: p.y, mode: want, at: Date.now() };
  HUB.store.save(); HUB.pushState?.();
  return { ok: true, text: `จำจุดเก็บแล้ว · ${HUB.mapName(p.map)} ${Math.round(p.x)}, ${Math.round(p.y)}` };
};

// the player's own button: back to the spot, AUTO on only if the game then shows the saved mode (otherwise it is turned off again)
HUB.gatherReturn = async function gatherReturn(id) {
  const { g, error } = HUB.tripReady(id);
  if (error) return { ok: false, error };
  const spot = spotOf(id, g);
  if (!spot) return { ok: false, error: 'ยังไม่มีจุดเก็บที่บันทึกไว้' };
  if (g.gatherRound) return { ok: false, error: 'กำลังฝากวัตถุดิบอยู่' };
  const name = HUB.mapName(spot.map);
  const { done, ...r } = HUB.tripRun(id, g, `กำลังกลับ ${name}`, async (_say, check) => {
    await HUB.goToMap(id, g, spot.map, check);
    g.materialTrip = true; g.bagBusy = true;
    try { await HUB.walkToSpot(id, g, spot.map, spot, true, check); } finally { g.materialTrip = false; g.bagBusy = false; }
    check();
    g.userStopAt = 0;
    if (!await HUB.setAuto(id, true, { unlessSleeping: true })) throw Error(`ถึง ${name} แล้ว แต่เปิด AUTO ไม่ได้`);
    await HUB.sleep(600);
    const ui = await HUB.liveUi(id);
    if (!ui.auto || ui.mode !== spot.mode) { await HUB.setAuto(id, false); throw Error(`ถึง ${name} แล้ว แต่โหมดในเกมคือ ${ui.mode || 'อ่านไม่ได้'} ไม่ใช่${MODE_TH[spot.mode]} · ปิด AUTO แล้ว ตั้งโหมดและเป้าหมายในเกมเอง`); }
    return `กลับถึง ${name} จุดเก็บแล้ว · AUTO ${MODE_TH[spot.mode]}`;
  });
  return r;
};

// one deposit round, then what was found at the spot
async function bankRound(id, g, spot) {
  const r0 = run(g); const account = HUB.account(id);
  g.gatherRound = true; say(g, 'banking', 'กระเป๋าถึงเกณฑ์ · กำลังฝากวัตถุดิบ');
  let r;
  try { r = await HUB.materialBank(id, g); } catch (e) { r = { ok: false, moved: 0, reason: e.message }; } finally { g.gatherRound = false; }
  if (!account?.gather?.on || HUB.account(id) !== account || HUB.games.get(id) !== g) return; // switched off or changed meanwhile: AUTO was not turned on again
  if (!r) { r0.bankAt = Date.now() + 10 * 60000; say(g, 'collecting', 'เก็บต่อ · ตอนนี้ฝากไม่ได้ (ปิดฝากวัตถุดิบในตั้งค่า เกมไม่พร้อม หรือมีงานอื่นอยู่)'); return; }
  const moved = r.moved || 0;
  r0.bankAt = Date.now() + (moved ? REST_DONE : REST_EMPTY);
  const told = moved ? `ฝากแล้ว ${moved} ชิ้น (${r.kinds} ชนิด)` : `ไม่ได้ฝาก${r.reason ? ': ' + r.reason : ''}`;
  const p = await HUB.gamePosition(g).catch(() => null); const ui = await HUB.liveUi(id).catch(() => ({}));
  if (g.gatherOffAt > Date.now() - 1000 || !account.gather.on) return;
  if (near(p, spot) && ui.auto && ui.mode === spot.mode) { say(g, 'collecting', `${told} · กลับจุดเดิมแล้ว เก็บต่อ`); return; }
  if (near(p, spot) && ui.auto) { await HUB.setAuto(id, false); say(g, 'blocked', `${told} · กลับจุดเดิมแล้ว แต่โหมดในเกมคือ ${ui.mode || 'อ่านไม่ได้'} ไม่ใช่${MODE_TH[spot.mode]} · ปิด AUTO แล้ว`); return; }
  if (near(p, spot)) { say(g, 'blocked', `${told} · กลับจุดเดิมแล้วแต่ AUTO ยังปิด กด "กลับจุดเก็บ" หรือเปิดเองในเกม`); return; }
  say(g, 'blocked', `${told} · กลับจุดเดิมไม่สำเร็จ${p ? ` (อยู่ ${HUB.mapName(p.map)})` : ''} · เก็บจุดเดิมไว้ กด "กลับจุดเก็บ" เพื่อลองใหม่`);
}

// every 5 s: one look per account that has it on. Nothing here presses AUTO; the round it starts is the bank's own
HUB.gatherTick = async function gatherTick() {
  for (const [id, g] of HUB.openGames()) {
    const c = HUB.account(id)?.gather;
    if (!c?.on || g.gatherBusy) continue;
    g.gatherBusy = true;
    try { await look(id, g, c); } catch (e) { HUB.log.warn(`acc ${id}: gather: ${e.message}`); } finally { g.gatherBusy = false; }
  }
};
async function look(id, g, c) {
  if (g.gatherRound) return;
  if (!g.inGame || g.demo || g.status !== 'online') return say(g, 'wait', 'รอเข้าเกม');
  const spot = spotOf(id, g);
  if (!spot) return say(g, 'blocked', 'ตัวละครเปลี่ยนหรือยังไม่มีจุดเก็บ · กด "จำจุดนี้" ใหม่');
  if (g.data.stats.dead) return say(g, 'wait', 'ตัวละครตาย · รอเกิด');
  if (g.humanCheck) return say(g, 'wait', 'เกมขอยืนยันว่าเป็นคน');
  if (HUB.atWindow(g)) return say(g, 'wait', 'ผู้เล่นอยู่หน้าเกม');
  const driver = HUB.driverOf(g);
  if (driver) return say(g, 'wait', `รอ: กำลัง${HUB.DRIVE_TH[driver] || driver}`);
  if (g.travelling) return say(g, 'wait', 'กำลังเดินทาง');
  const ui = await HUB.liveUi(id);
  if (!ui.auto) return say(g, 'blocked', g.userStopAt ? 'คุณสั่งหยุด AUTO แล้ว · ไม่เปิดคืนให้ เปิดเองในเกมหรือกด "กลับจุดเก็บ" เมื่อจะเก็บต่อ' : 'AUTO ปิดอยู่ · ไม่เปิดให้เอง กด "กลับจุดเก็บ" หรือเปิดเองในเกม');
  if (ui.mode !== spot.mode) return say(g, 'blocked', `โหมดในเกมคือ ${ui.mode || 'อ่านไม่ได้'} ไม่ใช่${MODE_TH[spot.mode]} · ไม่ทำอะไร`);
  if (HUB.mapOf(g) !== spot.map) return say(g, 'blocked', `ไม่ได้อยู่ ${HUB.mapName(spot.map)} (อยู่ ${HUB.mapName(HUB.mapOf(g))}) · กด "กลับจุดเก็บ"`);
  const s = HUB.store.data.settings; const at = s.weightFullPct ?? 90; const w = Number(g.data.stats.weightPct ?? NaN); // unread is not 0 %
  const r = run(g);
  // the account's deposit-at-capacity switch owns the deposit then (material-bank.js): never a second round from here
  const owned = HUB.account(id)?.depositAuto === true;
  if (!(w >= at)) return say(g, 'collecting', `กำลัง${ACTIVITY[c.activity]?.label || 'เก็บ'} · กระเป๋า ${Number.isFinite(w) ? Math.round(w) : '?'}% (ฝากเมื่อถึง ${at}%)`);
  if (owned) return say(g, 'collecting', `กระเป๋า ${Math.round(w)}% · ฝากโดยสวิตช์ "ฝากเมื่อกระเป๋าถึงความจุ"`);
  if (HUB.account(id)?.depositAuto === false) return say(g, 'collecting', `กระเป๋า ${Math.round(w)}% ถึงเกณฑ์ แต่ปิดสวิตช์ "ฝากเมื่อกระเป๋าถึงความจุ" ของบัญชีนี้ไว้`);
  if (s.bagAuto === false || s.materialBank !== true) return say(g, 'collecting', `กระเป๋า ${Math.round(w)}% ถึงเกณฑ์ แต่ปิดฝากอยู่ · เปิด "ฝากเมื่อกระเป๋าถึงความจุ" ในแผนฟาร์ม`);
  if (Date.now() < r.bankAt) return say(g, 'collecting', `กระเป๋า ${Math.round(w)}% · รอรอบฝากถัดไป ${Math.max(1, Math.ceil((r.bankAt - Date.now()) / 60000))} นาที`);
  if (g.bagBusy) return say(g, 'wait', 'รอจัดกระเป๋าให้เสร็จ');
  await bankRound(id, g, spot);
}
