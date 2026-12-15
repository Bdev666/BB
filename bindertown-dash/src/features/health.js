const HUB = require('../core/hub');

// ---------- the health panel: every system of one account in one look, with why ----------
// A system that breaks used to break in silence (the log showed it days later). Each row: ok / warn / bad / off / idle and one line.
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'เมื่อกี้' : m < 60 ? `${m} นาทีก่อน` : `${Math.round(m / 60)} ชม.ก่อน`; };
HUB.sysHealth = function sysHealth(id, g) {
  if (!g || !g.inGame || g.demo) return [];
  const s = HUB.store.data.settings; const now = Date.now(); const rows = [];
  const add = (name, state, note) => rows.push({ name, state, note });
  // reading the game
  const h = g.adapter.health();
  add('อ่านข้อมูลเกม', !h.ok ? 'bad' : h.knownBuild ? 'ok' : 'warn', !h.ok ? `อ่านไม่ครบ: ${(h.problems || []).join(', ')}` : `build ${h.build || '?'}${h.knownBuild ? '' : ' (ใหม่ ยังไม่ได้ทดสอบ: ตรวจตัวเองแล้วดูผลในแจ้งเตือน)'}`);
  const win = g.win && !g.win.isDestroyed() ? g.win : null;
  const tAt = win && win.__jsTimeoutAt;
  add('หน้าเกมตอบสนอง', tAt && now - tAt < 10 * 60000 ? 'warn' : 'ok', tAt && now - tAt < 10 * 60000 ? `ไม่ตอบคำสั่ง ${win.__jsTimeouts} ครั้ง (ล่าสุด ${ago(tAt)})` : 'ปกติ');
  // potions
  const ab = s.autoBuy || {}; const sb = g.sysAutoBuy;
  if (!ab.on) add('ซื้อยาอัตโนมัติ', 'off', 'ปิดอยู่');
  else if (!sb) add('ซื้อยาอัตโนมัติ', 'idle', 'ยังไม่ต้องซื้อตั้งแต่เปิดแอป');
  else add('ซื้อยาอัตโนมัติ', sb.ok ? 'ok' : now - sb.at < 2 * 3600000 ? 'bad' : 'warn', `${sb.why} (${ago(sb.at)})`);
  // the market
  const sp = g.sysPrice;
  add('ราคาตลาด', !sp ? 'idle' : sp.answered >= sp.asked / 2 ? 'ok' : 'warn', !sp ? 'ยังไม่ได้ถาม' : `ตอบ ${sp.answered}/${sp.asked} ชิ้น (${ago(sp.at)})`);
  // respawn in place
  const ar = g.autoRespawn;
  add('เกิดที่เดิม', ar ? (ar.on ? 'ok' : 'warn') : 'idle', ar ? (ar.on ? `เปิดอยู่ · เกิดแล้ว ${g.autoRespawns || 0} ครั้ง` : ar.why || 'ยังเปิดไม่ได้') : 'ยังไม่ได้ตรวจ');
  // the way back to the farm spot (after a boss / being sent to town)
  const L = g.loopBack; const sr = g.sysReturn;
  if (L && !L.done) add('กลับจุดฟาร์ม', 'ok', `กำลังกลับ ${HUB.mapName ? HUB.mapName(L.map) : L.map}`);
  else if (sr) add('กลับจุดฟาร์ม', sr.ok ? 'ok' : 'warn', `${sr.why} (${ago(sr.at)})`);
  else add('กลับจุดฟาร์ม', 'idle', 'ยังไม่ต้องใช้');
  // the item guard
  const gm = s.guardMode || 'observe';
  add('กันของมีค่า', gm === 'observe' ? 'idle' : 'ok', `${gm === 'observe' ? 'สังเกตการณ์' : gm === 'lock' ? 'ล็อก' : 'เต็ม'}${g.guardNote ? ' · ' + g.guardNote : ''}`);
  // monster junk -> the NPC shop (since 10 Dec the Gold of the kills)
  const jk = g.sysJunk;
  if (s.autoJunk === false) add('ขายขยะมอน', 'off', 'ปิดอยู่');
  else if (g.junkBusy) add('ขายขยะมอน', 'ok', 'กำลังขาย');
  else if (jk) add('ขายขยะมอน', jk.ok ? 'ok' : 'warn', `${jk.why} (${ago(jk.at)})`);
  else add('ขายขยะมอน', 'idle', HUB.isPremium && HUB.isPremium(id, g) ? `Premium: ขายที่จุดยืนเมื่อกระเป๋าถึง ${s.junkSellAt ?? 60}%` : `ไม่มี Premium: ขายที่ร้านค้าตอนกระเป๋าถึง ${s.bankAt ?? 95}%`);
  // bag full -> bank
  const bk = g.sysBank;
  if (s.bankTrip === false) add('ฝากของเข้าคลัง', 'off', 'ปิดอยู่');
  else if (g.bankBusy) add('ฝากของเข้าคลัง', 'ok', 'กำลังฝาก');
  else if (bk) add('ฝากของเข้าคลัง', bk.ok ? 'ok' : 'warn', `${bk.why} (${ago(bk.at)})`);
  else add('ฝากของเข้าคลัง', 'idle', `รอกระเป๋าถึง ${s.bankAt ?? 95}%`);
  // who drives the character now
  const d = HUB.driverOf(g); if (d) add('ระบบที่คุมตัวละคร', 'ok', HUB.DRIVE_TH[d] || d);
  return rows;
};
// app-wide: timers that keep failing
HUB.appHealth = function appHealth() {
  const f = HUB.timerFails || new Map(); const now = Date.now();
  const bad = [...f.entries()].filter(([, v]) => now - v.at < 30 * 60000);
  return bad.length ? { state: 'warn', note: `งานตั้งเวลาผิดพลาด: ${bad.map(([k, v]) => `${k} (${v.n}×: ${v.msg})`).join(' · ')}` } : { state: 'ok', note: 'งานตั้งเวลาทุกตัวปกติ' };
};

// ---------- a new game build: the self-test runs once by itself and says how it went ----------
HUB.buildCheck = function buildCheck(id, g, build) {
  if (!build || g.demo) return;
  const done = HUB.buildChecked || (HUB.buildChecked = new Set());
  if (done.has(build)) return; done.add(build);
  setTimeout(async () => {
    try {
      const r = await HUB.selftest.runSelfTest(id, {});
      const steps = r.steps || []; const ok = steps.filter((x) => x.ok && !x.warn).length; const bad = steps.filter((x) => !x.ok);
      const text = `🧪 เกมอัปเดตเป็น build ${build}: ตรวจตัวเองผ่าน ${ok}/${steps.length}${bad.length ? ` · ไม่ผ่าน: ${bad.map((x) => x.step).join(', ')}` : ''}${steps.some((x) => x.warn) ? ` · เตือน: ${steps.filter((x) => x.warn).map((x) => x.step).join(', ')}` : ''}`;
      HUB.log.info(`build check ${build}: ${ok}/${steps.length} ok${bad.length ? ', failed: ' + bad.map((x) => x.step).join(', ') : ''}`);
      HUB.notify(null, 'event', text);
    } catch (e) { HUB.log.warn(`build check ${build}: ${e.message}`); }
  }, 90 * 1000); // after the page has settled
};
