'use strict';
const assert = require('node:assert/strict');
const H = require('../src/core/hub');
const adapter = require('../src/game-adapter');
for (const f of ['boss-loot', 'guard', 'bag', 'market-listings', 'auditor', 'material-bank', 'by-name']) require('../src/features/' + f);
const gear = 'axe_t1|a:1,b:1,c:1#unique';
const junk = 'drop_frost_fang';
const part = 'drop_abyss_angler';
const material = 'old_relic';
const card = 'spirit_card+2|ammonite_crawler';
const loot = id => ({ type: 'loot', id, qty: 1 });
function game(accId) {
  const a = new adapter.BinderTownAdapter();
  a.inv = new Map([[gear, 1], [junk, 2], [part, 3], [card, 1], [material, 5]]);
  a.bank = { vaults: [[{ id: material, qty: 4 }]] };
  return { accId, adapter: a, data: { stats: {}, log(){} } };
}
Object.assign(H, { store: { data: { accounts: [{id:1},{id:2}], settings:{} }, save: () => true },
  account: id => H.store.data.accounts.find(a => a.id === id),
  games: new Map([[1,game(1)],[2,game(2)]]), log:{warn(){}}, baseOf:adapter.baseOf, pretty:adapter.pretty,
  rarityOf:adapter.rarityOf, WORLD_ARENAS:new Set(['rootfall_barrow']), mapOf:g => g.data.stats.map });
const g = H.games.get(1), other = H.games.get(2);
assert.deepEqual(H.junkStacks(g), [{ id:junk, qty:2 }]);
assert(H.bossHeld(g, card));
assert(H.canDepositMaterial(1,g.adapter,material,5,0));
g.adapter.server({ type:'fieldBosses', list:[{ type:'new_field_boss' }] }, Date.now(), []);
for (const mob of ['anchorjaw_wreckmaw','abyss_angler','ammonite_crawler','true_new','new_field_boss','pearlheart_titan']) {
  const a = g.adapter, out = [];
  a.sessionId = 'me';
  a.mobs.set('target', {type:mob});
  a.server({type:'hit', actorId:'me', targetId:'target', amount:10}, Date.now(), out);
  a.mobs.clear();
  a.server({type:'died', id:'target'}, Date.now(), out);
  assert(out.some(e => e.type === 'mobDeath' && e.mob === mob));
  const probe = game(2);
  H.trackBossLoot(probe, [loot(gear), ...out]);
  assert.equal(H.account(2).bossLoot['#unique'],mob);
  delete H.account(2).bossLoot;
}
const now = Date.now();
H.trackBossLoot(g, [loot(gear)], now);
assert(H.bossHeld(g,gear));
H.trackBossLoot(g, [loot(part), {type:'mobDeath',mob:'abyss_angler'}], now+1500);
H.trackBossLoot(g, [loot(material),loot(junk)], now+5000);
assert(!H.bossHeld(g,junk));
assert(!H.canDepositMaterial(1,g.adapter,material,5,0));
assert(!H.bossHeld(other,gear));
assert.equal(H.guardRules(g,gear).action,'wait');
assert.deepEqual(H.tradableGear(g),[]);
assert.deepEqual(H.salvageable(g),[]);
assert(!H.salvageVerdict(g,gear).salvage);
for (const type of ['sell','marketList','salvage']) {
  assert.match(H.auditCheck(1,{type,itemId:gear}).why,/บอส/);
}
H.store.data = JSON.parse(JSON.stringify(H.store.data));
assert(H.bossHeld(game(1),'axe_t1+3|a:1,b:1,c:1#unique'));
const row = item => H.bossReview(1).rows.find(r => r.item === item);
const first = row(part);
H.trackBossLoot(g,[loot(part)]);
assert(H.bossReview(1,first).error);
H.store.save = () => false;
assert(H.bossReview(1,row(gear)).error);
assert(H.bossHeld(g,gear));
H.store.save = () => true;
H.bossReview(1,row(gear));
assert(!H.bossHeld(g,gear));
H.bossReview(1,row(part));
assert(!H.bossHeld(g,part));
H.trackBossLoot(g,[loot(part),loot(gear),{type:'mobDeath',mob:'abyss_angler'}]);
assert(H.bossHeld(g,part) && H.bossHeld(g,gear));
H.trackBossLoot(other,[loot(gear),{type:'kill',mob:'frost_fang'}],now-5000);
assert(!H.bossHeld(other,gear));
other.data.stats.map = 'rootfall_barrow';
H.trackBossLoot(other,[loot(gear)]);
assert(H.bossHeld(other,gear));
// A full replacement can arrive instead of incremental loot, including before death.
const sync = game(3);
H.store.data.accounts.push({id:3});
H.games.set(3,sync);
sync.adapter.reset();
function snapshot(items, time = Date.now()) {
  const events = [];
  sync.adapter.inventory({items:items.map(([id,qty]) => ({id,qty}))}, Date.now(), events);
  assert(!events.some(e => e.type === 'loot'), 'resync must not inflate farm income');
  H.trackBossLoot(sync,events,time);
}
snapshot([[part,1],[material,2]]);
assert(!H.bossHeld(sync,material),'initial inventory is a baseline');
H.bossReview(3,H.bossReview(3).rows.find(r=>r.item===part));
assert(!H.bossHeld(sync,part));
H.trackBossLoot(sync,[{type:'mobDeath',mob:'abyss_angler'}]);
snapshot([[gear,1],[part,2],[material,2]]);
assert.equal(H.guardRules(sync,gear).action,'wait');
assert.deepEqual(H.junkStacks(sync),[]);
assert(!H.bossHeld(sync,material),'unchanged items stay free');
const seen = H.bossReview(3).rows.find(r=>r.item===part);
snapshot([[gear,1],[part,1],[material,2]]);
snapshot([[gear,1],[part,2],[material,2]]);
assert(H.bossReview(3,seen).error,'reject stale release even when the quantity matches again');
sync.bossWindow = null;
snapshot([[material,3]]);
H.trackBossLoot(sync,[{type:'mobDeath',mob:'abyss_angler'}]);
assert.equal(H.account(3).bossLoot['stack:'+material],'abyss_angler');
const prior = H.bossReview(3).rows.find(r => r.item === material);
sync.bossWindow = null;
sync.recentLoot.clear();
snapshot([[material,2]],now-6000);
snapshot([[material,3]],now-5000);
assert.equal(sync.adapter.inv.get(material),prior.qty);
assert(sync.recentLoot.get(material) < Date.now(),'temporary hold has expired');
assert(H.bossReview(3,prior).error);
assert(H.bossHeld(sync,material));
const transfer = game(4);
H.store.data.accounts.push({id:4});
H.trackBossLoot(transfer,[{type:'inventoryGain',id:part,qty:1}],now-10000);
H.trackBossLoot(transfer,[loot(gear)],now-5000);
assert(H.bossHeld(transfer,part));
assert(!H.bossHeld(transfer,gear));
// Below Rare, confirmed Mini Boss/Elite gear follows the market rather than the hold.
for (const [offset, mob] of ['abyss_angler', 'ammonite_crawler'].entries()) {
  const id = 5 + offset;
  const low = 'axe_t1|a:1#boss-low';
  const rare = 'axe_t1|a:1,b:1,c:1#boss-rare';
  const acc = game(id);
  H.store.data.accounts.push({ id });
  acc.adapter.inv = new Map([[low, 1], [rare, 1]]);
  acc.data.itemPrices = new Map();
  H.trackBossLoot(acc, [loot(low), loot(rare), { type: 'mobDeath', mob }], now);
  assert.equal(H.bossHeld(acc, low), false);
  assert.equal(H.guardRules(acc, low).action, 'wait', 'no reply is not proof of no price');
  assert.equal(H.bossHeld(acc, rare), true);
  const prices = (sales) => ({ q: adapter.marketQuote({ sales }, now), at: now });
  const occasionalSale = prices([{ t: now, unit: 250000 }]);
  acc.data.itemPrices.set(low, occasionalSale);
  acc.data.itemPrices.set(rare, occasionalSale);
  assert.equal(H.guardRules(acc, low).action, 'list', 'a real price below one million can list boss Magic gear');
  assert.deepEqual(H.listCandidates(acc).map((item) => item.id), [], '2.1.10: Mini Boss / Elite drops of any grade are never listed by the program');
  assert.equal(H.guardRules(acc, rare).action, 'wait');
  assert(!H.salvageVerdict(acc, rare).manual);
  acc.data.itemPrices.set(low, prices([]));
  assert.equal(H.guardRules(acc, low).action, 'salvage');
  assert.deepEqual(H.salvageCandidates(acc).map((item) => item.id), [], '2.1.10: nor salvaged');
}
console.log('Boss loot protection passed');
