const HUB = require('../core/hub');

// ---------- the player's own buttons, one step per press: back to town · deposit materials · back to the farm spot ----------
// Walking and depositing are the same mechanism as the automatic round (material-bank.js, travelTo). The farm spot (map,
// position, AUTO) is kept per account and only used for the character it was taken from. No market or salvage here.
const who = (g) => String(g.data.stats.name || '');
HUB.farmSpot = (id, g) => {
  const spot = HUB.account(id)?.farmSpot;
  return spot && g && spot.char && spot.char === who(g) ? spot : null;
};
// remember where it farms before leaving. A spot it has not gone back to yet is kept, unless it is plainly farming elsewhere now
async function saveSpot(id, g) {
  const map = HUB.mapOf(g); const account = HUB.account(id);
  if (!account || !who(g) || !HUB.isFieldMap(map)) return true;
  const ui = await HUB.liveUi(id); const old = HUB.farmSpot(id, g);
  if (old?.pending && !ui.auto) return true;
  const p = await HUB.gamePosition(g);
  if (!p || p.map !== map) return false;
  account.farmSpot = { char: who(g), map, x: p.x, y: p.y, auto: !!ui.auto, pending: true };
  HUB.store.save();
  return true;
}
// the spot it stands on now becomes the farm spot ("จำจุดนี้"); null = not a field map, or the position cannot be read
HUB.takeFarmSpot = async function takeFarmSpot(id, g) {
  const map = HUB.mapOf(g); const account = HUB.account(id);
  if (!account || !who(g) || !HUB.isFieldMap(map)) return null;
  const ui = await HUB.liveUi(id); const p = await HUB.gamePosition(g);
  if (!p || p.map !== map) return null;
  account.farmSpot = { char: who(g), map, x: p.x, y: p.y, auto: !!ui.auto, pending: false };
  HUB.store.save();
  return account.farmSpot;
};
// the player's latest AUTO order wins over what was on before the trip
HUB.farmSpotAuto = (id, on) => {
  if (!on) HUB.farmPlanStop?.(id, 'สั่งหยุด AUTO แล้ว');
  HUB.pvpCancel?.(id, on ? 'ผู้เล่นสั่ง AUTO เอง' : 'สั่งหยุด AUTO แล้ว', { release: on });
  const g = HUB.games.get(id); if (g) g.userStopAt = on ? 0 : Date.now();
  const spot = g && HUB.farmSpot(id, g);
  if (spot?.pending && spot.auto !== on) { spot.auto = on; HUB.store.save(); }
};
function ready(id) {
  const g = HUB.games.get(id);
  if (!g || !g.inGame || g.demo || g.status !== 'online' || !g.win || g.win.isDestroyed()) return { error: 'บัญชีนี้ยังไม่ได้เข้าเกม' };
  if (g.data.stats.dead) return { error: 'ตัวละครตายอยู่ กดเกิดก่อน' };
  if (g.humanCheck) return { error: 'เกมขอยืนยันว่าเป็นคน ตอบในหน้าเกมก่อน' };
  const busy = HUB.driverOf(g) || (g.bagBusy ? 'material' : null) || (g.travelling ? 'manual' : null);
  if (busy) return { error: `รอ: กำลัง${HUB.DRIVE_TH[busy]}` };
  return { g };
}
// a trip runs on its own (the button answers at once); one per account at a time, its progress in g.trip
function run(id, g, first, job) {
  HUB.farmPlanStop?.(id, 'ผู้เล่นสั่งเดินทางเอง');
  const account = HUB.account(id); const name = who(g);
  const say = (text, busy = true, ok = true) => { g.trip = { text, busy, ok, at: Date.now() }; HUB.pushState(); };
  const check = () => {
    if (HUB.games.get(id) !== g || HUB.account(id) !== account || !g.inGame || g.status !== 'online' || who(g) !== name) throw Error('บัญชีหรือตัวละครเปลี่ยน');
    if (g.data.stats.dead) throw Error('ตัวละครตายระหว่างทาง');
    if (g.humanCheck) throw Error('เกมขอยืนยันว่าเป็นคน');
    if (HUB.atWindow(g)) throw Error('หยุดเพราะผู้เล่นอยู่หน้าเกม');
  };
  g.manualTrip = true; say(first);
  const done = (async () => {
    try { say(await job(say, check), false); }
    catch (e) { say(e.message, false, false); }
    finally { g.manualTrip = false; HUB.pushState(); }
  })();
  return { ok: true, done };
}
async function goTo(id, g, map, check) {
  check();
  if (HUB.mapOf(g) === map) return;
  const r = await HUB.travelTo(id, g, map, () => { try { check(); return false; } catch { return true; } });
  if (!r.ok) throw Error(r.error);
  try {
    for (let i = 0; i < 360; i++) {
      check();
      if (HUB.mapOf(g) === map) return;
      await HUB.sleep(1000);
    }
    throw Error(`ยังยืนยันไม่ได้ว่าถึง ${HUB.mapName(map)}`);
  } finally { g.travelling = null; }
}

HUB.goToMap = goTo;
HUB.tripRun = run; // the gather module's "back to the spot" button runs through the same one-trip-at-a-time mechanism
HUB.tripReady = ready;
HUB.tripToTown = async function tripToTown(id) {
  await HUB.pvpCancel?.(id, 'ผู้เล่นสั่งเดินทางเอง', { release: true }); // the player's button is above the return
  const { g, error } = ready(id);
  if (error) return { ok: false, error };
  const map = HUB.mapOf(g);
  if (HUB.isTown(map)) return { ok: true, text: `อยู่ในเมือง ${HUB.mapName(map)} แล้ว` };
  const town = HUB.bankTown(map);
  if (!town) return { ok: false, error: 'ยังไม่มีเส้นทางเข้าเมืองที่ยืนยันจากแมพนี้' };
  return run(id, g, `กำลังไป ${HUB.mapName(town)}`, async (say, check) => {
    if (!await saveSpot(id, g)) throw Error('อ่านพิกัดจุดฟาร์มไม่ได้ · ยังไม่ออกเดินทาง');
    await goTo(id, g, town, check);
    return `ถึง ${HUB.mapName(town)} แล้ว`;
  });
};

// what would be deposited, by the account's own rules and reserves. The vault is read when the game allows it from here
HUB.depositPreview = async function depositPreview(id) {
  const { g, error } = ready(id);
  if (error) return { ok: false, error };
  const a = g.adapter;
  if (!a?.inv) return { ok: false, error: 'ยังอ่านกระเป๋าไม่ได้' };
  const prev = a.bank;
  g.materialTrip = true; g.bagBusy = true; g.manualDeposit = { confirmed: new Map() };
  try {
    if (await HUB.sendInput(id, { type: 'bankQuery' })) for (let i = 0; i < 12 && a.bank === prev; i++) await HUB.sleep(250);
  } finally { g.materialTrip = false; g.bagBusy = false; g.manualDeposit = null; }
  const known = a.bank !== prev && !!a.bank?.vaults?.length;
  const rows = HUB.materialRows(id, a, known).slice(0, 20);
  if (!rows.length) return { ok: false, error: known ? 'ไม่มีรายการตามกฎฝาก หรือคลังไม่มีที่ว่าง' : 'ไม่มีวัตถุดิบตามกฎฝากและจำนวนสำรองของบัญชีนี้' };
  return { ok: true, rows, known, char: who(g) };
};
HUB.depositRun = async function depositRun(id, list, char) {
  await HUB.pvpCancel?.(id, 'ผู้เล่นสั่งเดินทางเอง', { release: true }); // the player's button is above the return
  const { g, error } = ready(id);
  if (error) return { ok: false, error };
  if (char !== who(g)) return { ok: false, error: 'ตัวละครเปลี่ยน ดูรายการใหม่' };
  const confirmed = new Map((Array.isArray(list) ? list : []).filter((r) => r && typeof r.key === 'string' && Number.isSafeInteger(r.qty) && r.qty > 0).map((r) => [r.key, r.qty]));
  if (!confirmed.size) return { ok: false, error: 'ไม่มีรายการที่ยืนยัน' };
  return run(id, g, 'กำลังฝากวัตถุดิบ', async () => {
    // the deposit may walk to town: without the way back it does not start
    if (!await saveSpot(id, g)) throw Error('อ่านพิกัดจุดฟาร์มไม่ได้ · ยังไม่ได้ฝาก');
    g.manualDeposit = { confirmed };
    let r;
    try { r = await HUB.materialBank(id, g, g.manualDeposit); } finally { g.manualDeposit = null; g.travelling = null; }
    if (!r || !r.ok) throw Error(`ฝากแล้ว ${r?.moved || 0} ชิ้น · ${r?.reason || 'ยังฝากไม่ได้'}`);
    return `ฝากแล้ว ${r.moved} ชิ้น (${r.kinds} ชนิด)`;
  });
};

HUB.tripToFarm = async function tripToFarm(id) {
  await HUB.pvpCancel?.(id, 'ผู้เล่นสั่งเดินทางเอง', { release: true }); // the player's button is above the return
  const { g, error } = ready(id);
  if (error) return { ok: false, error };
  const spot = HUB.farmSpot(id, g);
  if (!spot) return { ok: false, error: 'ยังไม่มีจุดฟาร์มที่บันทึกไว้' };
  const name = HUB.mapName(spot.map);
  return run(id, g, `กำลังกลับ ${name}`, async (say, check) => {
    await goTo(id, g, spot.map, check);
    if (spot.ch) await HUB.switchChannel(id, g, spot.ch, check); // a spot kept by a deposit round remembers its channel
    g.materialTrip = true; g.bagBusy = true; // the walk to the exact spot: the same walk the deposit round uses
    try { await HUB.walkToSpot(id, g, spot.map, spot, true, check); } finally { g.materialTrip = false; g.bagBusy = false; }
    check();
    if (spot.auto && !await HUB.setAuto(id, true, { unlessSleeping: true })) throw Error(`ถึง ${name} แล้ว แต่เปิด AUTO คืนไม่ได้`);
    spot.pending = false; HUB.store.save();
    return `กลับถึง ${name} จุดเดิมแล้ว${spot.auto ? ' · เปิด AUTO' : ''}`;
  });
};
