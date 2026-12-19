'use strict';
const HUB = require('../core/hub');
const { baseOf, rarityOf, pretty } = require('../game-adapter');
const equipment = require('../item-equip');
const grades = ['normal', 'magic', 'rare', 'epic'];
const catalog = Object.keys(equipment).map(base => ({ base, label: pretty(base) }));

function parseWish(text) {
  let query = text.trim().toLowerCase().replace(/^เก็บ\s*/, '').replace(/ขวาน\s*(?:มือเดียว|1\s*มือ)/g, ' axe_t ').replace(/([ก-๙])tidebound/g, '$1 tidebound').trim();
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

// a damaged settings entry (null, no base, unknown grade) is skipped instead of throwing in the protection gate
const sound = list => (Array.isArray(list) ? list : []).filter(r => r && typeof r.base === 'string' && grades.includes(r.min));
const matchesRule = (rule, id, acc) => (rule.account == null || rule.account === acc) &&
  rule.base === baseOf(id) && grades.includes(rule.min) && grades.indexOf(rarityOf(id)) >= grades.indexOf(rule.min);
HUB.wantedGear = (id, g) => sound(HUB.store.data.settings.gearWishlist).some(r => matchesRule(r, id, g?.accId));

HUB.trackWishes = (g, events) => {
  if (g.demo || !events.length) return;
  const found = new Map();
  for (const e of events) {
    if (!['loot', 'inventoryGain'].includes(e.type) || !(e.qty > 0) || !HUB.wantedGear(e.id, g)) continue;
    if (!found.has(e.id)) HUB.recordWish?.(g.accId, e.id, e.qty);
    found.set(e.id, pretty(baseOf(e.id)) + ' (' + rarityOf(e.id) + ')');
  }
  if (found.size && HUB.store.data.settings.notify?.wishFound)
    HUB.notify(g.accId, 'wishFound', 'พบของที่สั่งเก็บ · ' + [...found.values()].slice(0, 4).join(', ') +
      (found.size > 4 ? ' และอีก ' + (found.size - 4) + ' ชิ้น' : ''));
};

function describe(rule, games) {
  const items = [];
  let count = 0;
  for (const [account, g] of games) {
    for (const [id, qty] of g.adapter.inv) {
      if (!(qty > 0) || !matchesRule(rule, id, account)) continue;
      const reasons = ['ตรงกฎ ' + rule.min + '+'];
      if (HUB.bossHeld?.(g, id)) reasons.push('บอสหรือรอตรวจที่มา');
      if (g.adapter.locks?.has(id)) reasons.push('ล็อกในเกม');
      items.push({ account, qty, grade: rarityOf(id), reasons });
      count += qty;
    }
  }
  return { ...rule, label: pretty(rule.base), count, items };
}

HUB.gearWishlist = (change, scope = null, preview = false) => {
  const { settings: s, accounts = [] } = HUB.store.data;
  const old = sound(s.gearWishlist);
  const error = message => ({ error: message });
  if (scope != null && !accounts.some(a => a.id === scope)) return error('ไม่พบบัญชีนี้ กรุณาเปิดหน้าตั้งค่าใหม่');
  const games = [...HUB.games].filter(([id,g]) => !g.demo && g.adapter?.inv && (scope == null || id === scope));
  if (change !== undefined && change !== null) {
    if (typeof change === 'string') {
      change = parseWish(change);
      if (change.error || change.choices) return change;
    }
    const { base, min } = change;
    if (typeof base !== 'string' || !Object.hasOwn(equipment, base) || (min !== null && !grades.includes(min)))
      return error('กรุณาเลือกอุปกรณ์และระดับอีกครั้ง');
    const rule = { base, min, account: scope };
    if (preview) return { preview: describe(rule, games), online: games.length };
    const next = old.filter(r => r.base !== base || (r.account ?? null) !== scope);
    if (min !== null) next.push(rule);
    s.gearWishlist = next;
    if (HUB.store.save() === false) {
      s.gearWishlist = old;
      return error('บันทึกไม่ได้ ยังใช้กฎเดิม');
    }
  }
  return { accounts: accounts.map(({id,name}) => ({id,name})), online: games.length,
    rules: sound(s.gearWishlist).filter(r => scope == null || r.account == null || r.account === scope).map(r => describe(r, games)) };
};
