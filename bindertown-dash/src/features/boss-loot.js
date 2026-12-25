'use strict';
const HUB = require('../core/hub');
const { MOBS } = require('../mob-table');
const { randomUUID } = require('node:crypto');
const { isBossMob: special, rarityOf, WORLD_TYPES } = require('../game-adapter');
const WORLD_MOBS = new Set(Object.values(WORLD_TYPES));
const worldMob = mob => mob === 'world boss' || WORLD_MOBS.has(mob);
const keyOf = id => id.includes('#') ? id.slice(id.lastIndexOf('#')) : 'stack:' + id;
function source(id) {
  const mob = /^(?:drop_|spirit_card(?:\+\d+)?\|)([a-z0-9_]+)/.exec(id)?.[1];
  return special(mob) ? mob : '';
}
function originOf(g, id) {
  const key = keyOf(id);
  return HUB.account(g.accId)?.bossLoot?.[key] || (!g.bossReleased?.has(key) && source(id));
}
function marketGear(id, origin) {
  if (!id.includes('#')) return false;
  const role = MOBS[origin]?.[0];
  if (role !== 'mini-boss' && role !== 'elite') return false;
  return ['normal', 'magic'].includes(rarityOf(id));
}
// A World Boss drop is never listed through BinderDash. The evidence (account.worldLoot) is kept apart from the hold, so the
// player releasing the piece (to use or salvage it) does not open the market for it.
HUB.WORLD_LOOT_WHY = 'ของ World Boss · ลงตลาดผ่าน BinderDash ไม่ได้';
HUB.worldBossItem = (g, id) => {
  if (!g || !id) return false;
  const account = HUB.account?.(g.accId); const key = keyOf(id);
  return !!(account?.worldLoot?.[key] || worldMob(account?.bossLoot?.[key]) || worldMob(source(id)));
};
const markWorld = (account, key) => {
  if (!account || account.worldLoot?.[key]) return false;
  (account.worldLoot ||= {})[key] = true;
  return true;
};
HUB.bossMarketGear = (g, id) => !!(g && id && marketGear(id, originOf(g, id)));
function held(g, id) {
  const origin = originOf(g, id);
  return origin && !marketGear(id, origin) ? origin : '';
}
HUB.bossHeld = (g, id) => !!(g && id && (held(g, id) || g.recentLoot?.get(id) > Date.now()));

// Inventory deltas have no drop owner. Process the entire frame before any bag
// action, including deltas shortly before death. Never infer from price/rarity.
HUB.trackBossLoot = (g, events, now = Date.now()) => {
  if (g.demo || !events.length) return;
  const recent = g.recentLoot ||= new Map();
  for (const [id, until] of recent) if (until <= now) recent.delete(id);
  let mob = '';
  let worldChanged = false;
  for (const e of events) {
    if ((e.type === 'mobDeath' || e.type === 'kill') && special(e.mob)) mob = e.mob;
    if ((e.type !== 'loot' && e.type !== 'inventoryGain') || !e.id || !(e.qty > 0)) continue;
    const origin = source(e.id);
    const key = keyOf(e.id);
    // A new gain invalidates a previous review even outside the death window.
    g.bossTokens?.delete(key);
    g.bossReleased?.delete(key);
    const commonPart = !origin && MOBS[/^drop_([a-z0-9_]+)/.exec(e.id)?.[1]];
    if ((worldMob(origin) || (!commonPart && HUB.WORLD_ARENAS?.has(HUB.mapOf(g)))) && markWorld(HUB.account(g.accId), key)) worldChanged = true;
    // A known part protects itself via source(). A trade or transfer is not a kill.
    if (origin) continue;
    // An ordinary identified monster part cannot be from the nearby boss.
    if (MOBS[/^drop_([a-z0-9_]+)/.exec(e.id)?.[1]]) continue;
    recent.set(e.id, now + 3000);
    if (!mob && HUB.WORLD_ARENAS?.has(HUB.mapOf(g))) mob = 'world boss';
    if (!mob && HUB.inRaid?.(g)) mob = 'raid';
  }
  if (worldChanged) HUB.store.save();
  if (mob) g.bossWindow = { mob, until: now + 8000 };
  if (!recent.size || !(g.bossWindow?.until > now)) return;
  const account = HUB.account(g.accId);
  if (!account) return;
  const holds = account.bossLoot ||= {};
  let changed = false;
  for (const id of recent.keys()) {
    const key = keyOf(id);
    if (!holds[key]) {
      holds[key] = source(id) || g.bossWindow.mob;
      if (worldMob(holds[key])) markWorld(account, key);
      changed = true;
    }
    g.bossTokens?.delete(key);
  }
  recent.clear();
  if (changed && HUB.store.save() === false) {
    HUB.log.warn('Boss loot protection saved in memory only for account ' + g.accId);
    g.data.log('other', 'บันทึกของบอสไม่ได้ ป้องกันได้เฉพาะรอบนี้ กรุณาล็อกในเกม');
  }
};

HUB.bossReview = (id, release) => {
  const g = HUB.games.get(id), a = HUB.account(id);
  if (!g?.adapter?.inv || !a || g.demo) return { error: 'เปิดเกมเพื่ออ่านกระเป๋าก่อน' };
  const tokens = g.bossTokens ||= new Map();
  if (release !== undefined) {
    const item = release?.item;
    if (typeof item !== 'string' || !held(g, item) || !release.token ||
        tokens.get(keyOf(item)) !== release.token || !release.qty || g.adapter.inv.get(item) !== release.qty ||
        g.recentLoot?.get(item) > Date.now()) return { error: 'ของเปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุด' };
    const key = keyOf(item), old = a.bossLoot?.[key];
    if (old) {
      if (worldMob(old)) markWorld(a, key);
      delete a.bossLoot[key];
      if (HUB.store.save() === false) {
        a.bossLoot[key] = old;
        return { error: 'บันทึกไม่ได้ ยังเก็บของไว้' };
      }
    }
    tokens.delete(key);
    // Recognisable boss parts default back to safe on reconnect or new loot.
    if (source(item)) (g.bossReleased ||= new Set()).add(key);
  }
  const rows = [];
  for (const [item, qty] of g.adapter.inv) {
    const mob = held(g, item);
    if (!mob || qty <= 0) continue;
    const key = keyOf(item);
    if (!tokens.has(key)) tokens.set(key, randomUUID());
    rows.push({ item, qty, token: tokens.get(key), label: HUB.pretty(item), mob, role: MOBS[mob]?.[0] || '' });
  }
  return { rows };
};
