'use strict';
const assert = require('node:assert/strict');
const H = require('../src/core/hub');
const adapter = require('../src/game-adapter');
for (const f of ['boss-loot', 'guard', 'bag', 'market-listings', 'auditor', 'material-bank', 'by-name']) require('../src/features/' + f);
const gear = 'axe_t1|normal#unique';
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
H.trackBossLoot(g, [loot(part)], now+1500);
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
assert(H.bossHeld(game(1),'axe_t1+3|normal#unique'));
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
H.trackBossLoot(g,[loot(part),loot(gear)]);
assert(H.bossHeld(g,part) && H.bossHeld(g,gear));
H.trackBossLoot(other,[loot(gear),{type:'kill',mob:'frost_fang'}],now-5000);
assert(!H.bossHeld(other,gear));
other.data.stats.map = 'rootfall_barrow';
H.trackBossLoot(other,[loot(gear)]);
assert(H.bossHeld(other,gear));
console.log('Boss loot protection passed');
