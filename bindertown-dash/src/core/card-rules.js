'use strict';
// Card album (Spirit Album) rules for the Build Lab, kept apart from the optimiser so they can be checked on their own.
// Every rule names where it was checked. What the sources do not settle is listed in UNCONFIRMED and shown as "ยังไม่ยืนยัน".
// The functions are plain (no closures over outer names) because build-lab.js inlines them into the lab page.

const RULES_META = {
  build: '20261216-130855',
  checked: '2026-12-17',
  sources: [
    { what: 'ช่องการ์ด 12 ช่อง (Lv 12/18/25/32/40/50/60/70/85/99/99/99), Spirit Load ตามเลเวล, Load ตามระดับมอน, ใบซ้ำ 100/50/25/0%, Resonance', url: 'https://wiki.bindertowngame.com/cards' },
    { what: 'สมุดการ์ด 12 ช่อง เริ่มที่แพตช์ 12 ธ.ค. 2569', url: 'https://wiki.bindertowngame.com/patch-notes', build: '20261212-042907' },
    { what: 'สูตร Spirit Load ในโค้ดเกม: Lv < 99 = min(18, 4 + floor((Lv-12)/6)), Lv 99+ = min(30, 24 + floor((Lv-99)/5))', url: 'https://play.bindertowngame.com (client index bundle)', build: '20261216-130855' },
  ],
};

const UNCONFIRMED = [
  { key: 'load-above-99', text: 'Spirit Load หลัง Lv 99: วิกิบอกแค่ Lv 99 = 24 · โค้ดเกมเพิ่ม +1 ทุก 5 เลเวล (สูงสุด 30) · ใช้ค่าตามโค้ดเกม แต่ยังไม่ยืนยันจากหน้าเกม' },
  { key: 'soul-seal-remove', text: 'ถอดผนึก (Soul Seal): หน้าระบบบอก Lv 1–20 เท่านั้น แต่แพตช์ 16 ธ.ค. บอกถอดได้ทุกเลเวล (Lv 21+ ไม่คืนของ ค่าถอด 50%) · สองแหล่งไม่ตรงกัน', urls: ['https://wiki.bindertowngame.com/systems/soul-seal', 'https://wiki.bindertowngame.com/patch-notes'] },
];

const SLOT_LEVELS = [12, 18, 25, 32, 40, 50, 60, 70, 85, 99, 99, 99];
function slotsAt(lv) { return [12, 18, 25, 32, 40, 50, 60, 70, 85, 99, 99, 99].filter((l) => lv >= l).length; }
function loadCap(lv) { return lv < 12 ? 0 : lv >= 99 ? Math.min(30, 24 + Math.floor((lv - 99) / 5)) : Math.min(18, 4 + Math.floor((lv - 12) / 6)); }
function roleLoad(role) { return role === 'boss' ? 5 : role === 'mini-boss' ? 3 : role === 'elite' ? 2 : 1; }
// copies of one monster's card (its "true" form counts as the same monster): 1st 100 %, 2nd 50 %, 3rd 25 %, 4th+ nothing
function echoMult(nth) { return [1, 0.5, 0.25][nth - 1] || 0; }

// cards: [{ id, group?, role, star, sets: [{ kind: 'region'|'kin'|'color', key, name, need? }] }] in album order.
// Returns slot / load use, each card's copy number and effect share, every set with the cards that make it, and the problems.
// It never changes or drops a card: an old build that breaks today's rules is shown with its problems, as it is.
function checkAlbum(level, cards) {
  const slots = slotsAt(level); const cap = loadCap(level);
  const seen = {}; let used = 0;
  const out = cards.map((c, i) => {
    const g = c.group || c.id; seen[g] = (seen[g] || 0) + 1;
    const load = roleLoad(c.role); used += load;
    return { id: c.id, group: g, slot: i + 1, star: c.star || 1, load, nth: seen[g], mult: echoMult(seen[g]), echo: seen[g] > 1, inSlot: i < slots };
  });
  // sets: each monster once (an Echo copy never adds a member); colour needs ★3+; a card counts for every set it is in
  const sets = {};
  out.forEach((o, i) => {
    if (o.echo || !o.inSlot) return;
    for (const s of cards[i].sets || []) {
      if (s.kind === 'color' && o.star < 3) continue;
      const k = s.kind + ':' + s.key;
      const x = sets[k] || (sets[k] = { kind: s.kind, key: s.key, name: s.name || s.key, need: s.kind === 'region' ? [3, 5] : [s.need || (s.kind === 'kin' ? 2 : 3)], members: [] });
      x.members.push(o.id);
    }
  });
  const setList = Object.values(sets).map((x) => ({ ...x, count: x.members.length, tier: x.need.filter((n) => x.members.length >= n).length, on: x.members.length >= x.need[0] }));
  const issues = [];
  if (cards.length > slots) issues.push({ kind: 'slots', text: `ใส่ ${cards.length} ใบ แต่ Lv ${level} เปิด ${slots} ช่อง · ใบที่ ${slots + 1}–${cards.length} ไม่ทำงาน` });
  if (used > cap) issues.push({ kind: 'load', text: `Spirit Load ${used} เกินที่ Lv ${level} รับได้ (${cap})` });
  for (const o of out) if (o.nth >= 4) issues.push({ kind: 'echo', text: `${o.id}: ใบที่ ${o.nth} ของมอนตัวเดิม ไม่ได้ผลอะไร` });
  return { level, slots, cap, used, cards: out, sets: setList, issues, ok: !issues.some((x) => x.kind !== 'echo') };
}

// the source of the functions above, for the lab page (build-lab.js puts it inside LAB_JS)
const INLINE = [slotsAt, loadCap, roleLoad, echoMult, checkAlbum].map(String).join('\n');

module.exports = { RULES_META, UNCONFIRMED, SLOT_LEVELS, slotsAt, loadCap, roleLoad, echoMult, checkAlbum, INLINE };
