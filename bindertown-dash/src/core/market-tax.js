'use strict';
// Market Ledger: the Gold a market sale really brings in after the market tax, kept apart so it can be checked on its own.
// Read-only maths: nothing here talks to the game. Every rule names where it was checked; what the sources do not settle is in
// UNCONFIRMED and the page shows it as "ประมาณการ".

const TAX_META = {
  build: '20261216-130855',
  checked: '2026-12-18',
  sources: [
    { what: 'ภาษีตลาด (ไม่ใช่ Premium) คิดจากยอดขายสะสมของวัน: 5M แรก 5% · ส่วน 5M–50M 8% · ส่วนเกิน 50M 12% · Premium 1% ทุกยอด · ค่าลงขาย 1% (ขั้นต่ำ 100 G) · เริ่มนับใหม่เที่ยงคืนเวลาไทย · Premium ล็อกตอนลงประกาศ ขั้นของวันคิดตอนขายได้', url: 'https://wiki.bindertowngame.com/systems/social' },
    { what: 'Premium: ภาษีตลาด 1% ทุกยอด', url: 'https://wiki.bindertowngame.com/systems/premium' },
    { what: 'สูตรในโค้ดเกม: ภาษีพื้นฐาน 5% (Premium 1% ไม่มีขั้น) + 0 / +3% / +7% ตามช่วง 5M / 50M · แบ่งยอดขายตามช่วง แต่ละช่วงคิดอัตราของตัวเอง · ปัดเงินสุทธิลงครั้งเดียวตอนท้าย · ค่าลงขาย max(100, ceil(1%))', url: 'https://play.bindertowngame.com (client index bundle)', build: '20261216-130855' },
  ],
};

const UNCONFIRMED = [
  { key: 'server-side', text: 'สูตรนี้มาจากหน้าลงขายในเกม (ฝั่ง client) · เงินที่ได้จริงคิดที่เซิร์ฟเวอร์ ซึ่งเรามองไม่เห็น' },
  { key: 'sold-before', text: 'ยอดที่ขายไปแล้วในวันนั้นไม่มีในข้อมูลที่แอปเห็น (เกมส่งมาแค่จำนวนชิ้นที่ขายออก) · ถ้าไม่กรอกเอง จะคิดว่าเริ่มจาก 0 และแสดงเป็น "ประมาณการ"' },
];

const BASE_RATE = 0.05;
const PREMIUM_RATE = 0.01;
const BANDS = [{ upTo: 5e6, add: 0 }, { upTo: 5e7, add: 0.03 }, { upTo: Infinity, add: 0.07 }];

// the game's own function (client build 20261216-130855), same steps and rounding:
// soldBefore = Gold already sold today (before this sale), gross = this sale's price x qty, premium = Premium when it was LISTED
function saleTax(soldBefore, gross, premium) {
  const bands = [{ upTo: 5e6, add: 0 }, { upTo: 5e7, add: 0.03 }, { upTo: Infinity, add: 0.07 }];
  const rate = premium ? 0.01 : 0.05;
  const a = Math.max(0, Math.floor(gross));
  if (rate <= 0.01 + 1e-9) { const net = Math.floor(a * (1 - rate)); return { tax: a - net, net, parts: a > 0 ? [{ gross: a, rate }] : [] }; }
  let n = Math.max(0, Math.floor(soldBefore || 0)); let left = a; let sum = 0; const parts = [];
  for (const b of bands) {
    if (left <= 0) break;
    const room = b.upTo - n; if (room <= 0) continue;
    const take = Math.min(left, room); const r = Math.min(1, Math.max(0, rate + b.add));
    parts.push({ gross: take, rate: r }); sum += take * (1 - r); left -= take; n += take;
  }
  const net = Math.floor(sum);
  return { tax: a - net, net, parts };
}

// listing fee, paid when the item is listed (sold or not): 1%, at least 100 G (same as HUB.listingFee in features/bag.js)
function listingFee(total) { return Math.max(100, Math.ceil(Math.max(0, total) * 0.01)); }

// the market's day: it starts again at midnight Thai time (UTC+7)
function thaiDay(t) { const d = new Date((t == null ? Date.now() : t) + 7 * 3600000); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`; }

// one account's day, sales in the order they sold: [{ unit, qty, premium, fee? }]. startBefore = Gold sold today before the first row
// (null = not known: counted from 0 and marked estimate). fee: true when the listing fee belongs to this day too.
function dayLedger(sales, startBefore) {
  const known = startBefore != null && String(startBefore).trim() !== '' && Number.isFinite(+startBefore) && +startBefore >= 0; // a blank box is "not known", not 0
  let before = known ? Math.floor(+startBefore) : 0;
  let gross = 0; let tax = 0; let net = 0; let fees = 0;
  const rows = (sales || []).map((s) => {
    const g = Math.max(0, Math.floor(s.unit || 0)) * Math.max(1, Math.floor(s.qty || 1));
    const r = saleTax(before, g, !!s.premium);
    const fee = s.fee ? listingFee(g) : 0;
    const row = { gross: g, before, tax: r.tax, net: r.net, parts: r.parts, fee, keep: r.net - fee, premium: !!s.premium };
    before += g; gross += g; tax += r.tax; net += r.net; fees += fee;
    return row;
  });
  // a tier crossed when the day's start is unknown: the tax could be higher than shown
  const estimate = !known && rows.some((r) => !r.premium);
  return { rows, gross, tax, net, fees, keep: net - fees, soldAfter: before, estimate, known };
}

// the source of the functions above, for a page that cannot require() (same idea as card-rules.js)
const INLINE = [saleTax, listingFee, thaiDay, dayLedger].map(String).join('\n');

module.exports = { TAX_META, UNCONFIRMED, BASE_RATE, PREMIUM_RATE, BANDS, saleTax, listingFee, thaiDay, dayLedger, INLINE };
