'use strict';
const HUB = require('../core/hub');
const { baseOf, rarityOf, pretty } = require('../game-adapter');
const equipment = require('../item-equip');
const grades = ['normal', 'magic', 'rare', 'epic'];
const catalog = Object.keys(equipment).map(base => ({ base, label: pretty(base) }));

function parseWish(text) {
  let query = text.trim().toLowerCase().replace(/^เก็บ\s*/, '').replace(/ขวาน\s*(?:มือเดียว|1\s*มือ)/g, 'axe_t');
  const grade = /(?:ระดับ\s*)?(normal|magic|rare|epic|ธรรมดา|เมจิก|แรร์|อีปิก|เอปิก)\s*(?:ขึ้นไป|\+)?$/.exec(query);
  const aliases = { ธรรมดา: 'normal', เมจิก: 'magic', แรร์: 'rare', อีปิก: 'epic', เอปิก: 'epic' };
  const min = grade ? aliases[grade[1]] || grade[1] : 'normal';
  if (grade) query = query.slice(0, grade.index).trim();
  if (!query) return { error: 'พิมพ์ชื่ออุปกรณ์ก่อนกด Enter' };
  const words = query.split(/\s+/);
  const exact = catalog.filter(r => r.base === query || r.label.toLowerCase() === query);
  const matches = exact.length ? exact : catalog.filter(r => {
    const key = (r.label + ' ' + r.base).toLowerCase();
    return words.every(w => w === 'axe_t' ? r.base.startsWith('axe_t') : key.includes(w));
  });
  if (!matches.length) return { error: 'ไม่พบอุปกรณ์ ลองใช้ชื่อในเกมหรือรหัสไอเทม' };
  if (matches.length > 1) return { choices: matches, min };
  return { base: matches[0].base, min };
}

const sound = list => (Array.isArray(list) ? list : []).filter(r => r && typeof r.base === 'string' && grades.includes(r.min));
HUB.wantedGear = id => {
  const rules = sound(HUB.store.data.settings.gearWishlist);
  if (!rules.length) return false;
  const base = baseOf(id);
  return rules.some(r => r.base === base && grades.includes(r.min) &&
    grades.indexOf(rarityOf(id)) >= grades.indexOf(r.min));
};

HUB.gearWishlist = change => {
  const s = HUB.store.data.settings;
  const old = sound(s.gearWishlist);
  if (change) {
    if (typeof change === 'string') {
      change = parseWish(change);
      if (change.error || change.choices) return change;
    }
    const { base, min } = change;
    if (!Object.hasOwn(equipment, base) || (min !== null && !grades.includes(min)))
      return { error: 'กรุณาเลือกอุปกรณ์และระดับอีกครั้ง' };
    const next = old.filter(r => r.base !== base);
    if (min !== null) next.push({ base, min });
    s.gearWishlist = next;
    if (HUB.store.save() === false) {
      s.gearWishlist = old;
      return { error: 'บันทึกไม่ได้ ยังใช้กฎเดิม' };
    }
  }
  const counts = new Map();
  let online = 0;
  for (const g of HUB.games.values()) {
    if (g.demo || !g.adapter?.inv) continue;
    online++;
    for (const [id, qty] of g.adapter.inv) {
      if (qty > 0 && HUB.wantedGear(id)) {
        const key = baseOf(id);
        counts.set(key, (counts.get(key) || 0) + qty);
      }
    }
  }
  return { online, rules: sound(s.gearWishlist).map(r => ({
    ...r, label: pretty(r.base), count: counts.get(r.base) || 0
  })) };
};
