const HUB = require('../core/hub');
const T = require('../core/market-tax');

// ---------- Market Ledger: what today's market sales really leave after the market tax (and the listing fees) ----------
// The player writes the sales in (price, qty, Premium when listed); the app does the maths with the game's own tax steps
// (core/market-tax.js). Read-only: nothing here sends anything to a game. One sheet per account for the market day (midnight Thai
// time); yesterday's is kept once, so a sheet open across midnight is not lost at once.

const MAX_ROWS = 200;
const clean = (sheet) => {
  const s = sheet || {};
  const st = s.start == null || String(s.start).trim() === '' ? '' : Math.max(0, Math.min(1e13, Math.floor(Number(s.start) || 0)));
  const sales = (Array.isArray(s.sales) ? s.sales : []).slice(0, MAX_ROWS).map((x) => ({
    unit: Math.max(0, Math.min(1e12, Math.floor(Number(x && x.unit) || 0))),
    qty: Math.max(1, Math.min(99999, Math.floor(Number(x && x.qty) || 1))),
    premium: !!(x && x.premium), fee: !!(x && x.fee), note: String((x && x.note) || '').slice(0, 60),
  })).filter((x) => x.unit > 0);
  return { start: st, sales };
};

HUB.mlBook = function mlBook() {
  const d = HUB.store.data.marketLedger || (HUB.store.data.marketLedger = {});
  const today = T.thaiDay();
  if (d.day !== today) { if (d.day && d.acc && Object.keys(d.acc).length) d.prev = { day: d.day, acc: d.acc }; d.day = today; d.acc = {}; }
  if (!d.acc) d.acc = {};
  return d;
};

// what Premium the account has now (the player's tick or what the game says): the default for a new row, editable per row
const premiumNow = (id) => { try { const g = HUB.games && HUB.games.get ? HUB.games.get(id) : null; return !!HUB.isPremium(id, g); } catch { return true; } };

HUB.mlCalc = (sheet) => { const s = clean(sheet); return T.dayLedger(s.sales, s.start === '' ? null : s.start); };

HUB.mlGet = function mlGet() {
  const book = HUB.mlBook();
  const accounts = (HUB.store.data.accounts || []).map((a) => {
    const sheet = clean(book.acc[a.id]);
    return { id: a.id, name: a.name || `บัญชี ${a.id}`, premium: premiumNow(a.id), sheet, calc: HUB.mlCalc(sheet) };
  });
  return { maxRows: MAX_ROWS, day: book.day, prevDay: book.prev ? book.prev.day : null, accounts, meta: T.TAX_META, unconfirmed: T.UNCONFIRMED, bands: T.BANDS.map((b) => (Number.isFinite(b.upTo) ? b.upTo : null)) };
};

HUB.mlSave = function mlSave(id, sheet, day) {
  if (!(HUB.store.data.accounts || []).some((a) => a.id === id)) return { ok: false, error: 'ไม่พบบัญชีนี้' };
  const book = HUB.mlBook();
  if (day !== book.day) return { ok: false, error: 'วันตลาดเปลี่ยนแล้ว กรุณาเปิด Market Ledger ใหม่แล้วกรอกอีกครั้ง' };
  if (Array.isArray(sheet?.sales) && sheet.sales.length > MAX_ROWS) return { ok: false, error: `บันทึกได้สูงสุด ${MAX_ROWS} รายการต่อวันต่อบัญชี` };
  const s = clean(sheet);
  const previous = book.acc[id];
  if (!s.sales.length && s.start === '') delete book.acc[id]; else book.acc[id] = s;
  if (HUB.store.save() === false) {
    if (previous === undefined) delete book.acc[id]; else book.acc[id] = previous;
    return { ok: false, error: 'บันทึกไม่สำเร็จ ตรวจพื้นที่ว่างและสิทธิ์เขียนไฟล์แล้วลองอีกครั้ง' };
  }
  return { ok: true, sheet: s, calc: HUB.mlCalc(s) };
};

module.exports = { clean };
