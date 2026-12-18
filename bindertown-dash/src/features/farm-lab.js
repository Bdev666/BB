const HUB = require('../core/hub');
const F = require('../core/farm-compare');

// ---------- Farm Lab: farm A against farm B (another map, another account, or the same map before / after a change) ----------
// Read-only: the minutes the farm ledger measured (features/farm.js, store.farm, 10 days), nothing sent to a game, nothing saved.

const split = (key) => { const i = key.indexOf(':'); return [Number(key.slice(0, i)), key.slice(i + 1)]; };
const mapName = (m) => { try { return (HUB.mapName && HUB.mapName(m)) || m; } catch { return m; } };

HUB.farmLabOptions = function farmLabOptions() {
  const farm = HUB.store.data.farm || {};
  return (HUB.store.data.accounts || []).map((a) => ({
    id: a.id, name: a.name || `บัญชี ${a.id}`,
    maps: Object.entries(farm).filter(([k, rows]) => split(k)[0] === a.id && rows && rows.length)
      .map(([k, rows]) => ({ map: split(k)[1], name: mapName(split(k)[1]), minutes: rows.length, from: rows[0][0] * 60000, to: rows[rows.length - 1][0] * 60000 }))
      .sort((p, q) => q.minutes - p.minutes),
  }));
};

// side = { acc, map, from?, to? } (from / to: ms, inclusive; empty = no limit)
const toMin = (t) => (t == null || t === '' || !Number.isFinite(+t) ? null : Math.floor(+t / 60000));
const side = (s) => {
  const x = s || {}; const rows = (HUB.store.data.farm || {})[`${Number(x.acc)}:${String(x.map || '')}`] || [];
  const r = F.farmSide(rows, { from: toMin(x.from), to: toMin(x.to) });
  return { ...r, acc: Number(x.acc), map: String(x.map || ''), name: mapName(String(x.map || '')), from: r.from == null ? null : r.from * 60000, to: r.to == null ? null : r.to * 60000 };
};

HUB.farmLabRun = function farmLabRun(p) {
  const a = side(p && p.a); const b = side(p && p.b);
  const c = F.farmCompare(a, b);
  const notes = [];
  if (a.lvMin && b.lvMin && Math.abs((a.lvMin + a.lvMax) / 2 - (b.lvMin + b.lvMax) / 2) > 5) notes.push(`เลเวลตอนวัดต่างกันเกิน 5 (A Lv ${a.lvMin}–${a.lvMax} · B Lv ${b.lvMin}–${b.lvMax}) ผลอาจมาจากเลเวล ไม่ใช่ที่ฟาร์ม`);
  if (a.acc === b.acc && a.map === b.map && a.minutes && b.minutes && a.from <= b.to && b.from <= a.to) notes.push('A กับ B ใช้นาทีที่ซ้อนกัน (บัญชีและแมพเดียวกัน ช่วงเวลาทับกัน)');
  return { a, b, ...c, notes, block: F.BLOCK };
};

module.exports = {};
