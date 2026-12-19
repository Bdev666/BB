'use strict';
const assert = require('node:assert/strict');
const H = require('../src/core/hub');
const { Store } = require('../src/store');
const { baseOf, rarityOf, pretty } = require('../src/game-adapter');
for (const f of ['gear-wishlist','guard','by-name','market-listings','auditor']) require('../src/features/' + f);
const base = 'axe_t10_tide';
const rare = base + '|a:1,b:2,c:3#1', epic = base + '+2|a:1,b:2,c:3,d:4#2';
const magic = base + '|a:1#3';
const g = { adapter: { inv: new Map([[rare,1],[epic,1],[magic,1]]), locks: new Set() } };
Object.assign(H, { store: new Store(__filename), games: new Map([[1,g]]), baseOf, rarityOf, pretty });
H.store.save = () => true;
assert(H.gearWishlist('ขวาน').choices.length > 1);
assert(H.gearWishlist('rare+').error);
assert(H.gearWishlist('ขวาน tidebound legendary').error);
assert.equal(H.gearWishlist().rules.length, 0);
assert.equal(H.gearWishlist('เก็บ ขวานมือเดียว tidebound ระดับ Rare ขึ้นไป').rules[0].count, 2);
assert.equal(H.gearWishlist('ขวาน Tidebound rare+').rules.length, 1);
assert(H.isKept(rare) && H.isKept(epic));
assert(!H.isKept(magic) && !H.isKept(base + '#4'));
assert(!H.isKept(rare.replace(base,'axe_t10')));
assert(!H.isKept(rare.replace('axe','sword')));
assert.equal(H.guardScan(g).lock, 2);
for (const type of ['sell','salvage','marketList'])
  assert.match(H.auditCheck(1,{type,itemId:rare}).why,/รายการเก็บ/);
assert(H.gearWishlist({base,min:'wrong'}).error);
assert.equal(H.gearWishlist({base,min:'epic'}).rules[0].count, 1);
H.store.save = () => false;
assert(H.gearWishlist({base,min:null}).error);
assert(H.isKept(epic));
H.store.save = () => true;
assert.equal(H.gearWishlist({base,min:null}).rules.length, 0);
assert(!H.isKept(epic));
assert.equal(H.gearWishlist('axe_t10_tide').rules[0].count, 3);
// one piece held by BOTH systems (a boss drop that also matches the written rule): each protection is released on its own, in either order
require('../src/features/boss-loot');
const acc = { id: 1 };
Object.assign(H, { account: id => id === 1 ? acc : undefined, log: { warn() {} }, mapOf: () => '', WORLD_ARENAS: new Set() });
Object.assign(g, { accId: 1, demo: false });
H.gearWishlist({ base, min: null });
H.gearWishlist('เก็บ ขวานมือเดียว tidebound ระดับ Rare ขึ้นไป');
acc.bossLoot = { '#1': 'boss_x' };
const blocked = (why) => { for (const type of ['sell', 'salvage', 'marketList']) assert.match(H.auditCheck(1, { type, itemId: rare }).why, why, type); };
assert(H.bossHeld(g, rare) && H.isKept(rare)); blocked(/บอส/);
// 1) delete the written rule: the boss hold alone still protects it, and the guard waits
H.gearWishlist({ base, min: null });
assert(H.bossHeld(g, rare) && !H.isKept(rare)); blocked(/บอส/);
assert.equal(H.guardRules(g, rare).action, 'wait');
// 2) put the rule back, then release the boss hold: the written rule keeps working (and asks the guard to lock it)
H.gearWishlist('เก็บ ขวานมือเดียว tidebound ระดับ Rare ขึ้นไป');
const row = H.bossReview(1).rows.find(r => r.item === rare);
assert(row, 'listed under the boss items kept for review');
assert(H.bossReview(1, { item: rare, qty: 1, token: 'stale' }).error, 'a wrong token is refused');
assert(!H.bossReview(1, { item: rare, qty: 1, token: row.token }).error);
assert(!H.bossHeld(g, rare) && H.isKept(rare)); blocked(/รายการเก็บ/);
assert.equal(H.guardRules(g, rare).action, 'lock');
// 3) both gone: nothing in either system holds it any more, and the other copies of the rule are untouched
H.gearWishlist({ base, min: null });
assert(!H.bossHeld(g, rare) && !H.isKept(rare));
// 4) the other order: release first (rule present), then delete the rule, with a fresh boss hold in between
acc.bossLoot = { '#1': 'boss_x' };
H.gearWishlist('เก็บ ขวานมือเดียว tidebound ระดับ Rare ขึ้นไป');
H.gearWishlist({ base, min: null });
assert(H.bossHeld(g, rare), 'removing the rule must not release a boss hold');
// a damaged rule in the config (null, no base, unknown grade, wrong type) is ignored; it must not break isKept, the guard or the panel
H.store.data.settings.gearWishlist = [null, { base }, { base, min: 'bogus' }, 'x', 7, { base, min: 'rare' }];
assert.doesNotThrow(() => H.isKept(rare));
assert(H.isKept(rare) && H.isKept(epic) && !H.isKept(magic));
assert.equal(H.gearWishlist().rules.length, 1);
assert.equal(H.gearWishlist({ base, min: 'epic' }).rules.length, 1, 'a change over a damaged list keeps only sound rules');
H.store.data.settings.gearWishlist = [];
console.log('Gear wishlist passed');

// Full resync: both protections must survive independently through the final bank gate.
const adapter = new (require('../src/game-adapter').BinderTownAdapter)();
g.adapter = adapter;
g.materialTrip = g.bagBusy = true;
Object.assign(H,{atWindow:()=>false, inEvent:()=>false, canDepositMaterial:()=>true});
H.store.data.settings.materialBank = true;
adapter.bank = { vaults:[[]] };
acc.bossLoot = {};
const deposit = () => H.auditCheck(1,{type:'bankItem',action:'deposit',itemId:rare,qty:1,vault:0}).ok;
function sync(items, at) {
  const events = [];
  adapter.inventory({items},at,events);
  H.trackBossLoot(g,events,at);
  return events;
}
const at = Date.now()-20000;
sync([],at);
H.trackBossLoot(g,[{type:'mobDeath',mob:'abyss_angler'}],at);
const gains = sync([{id:rare,qty:1}],at+100);
assert(H.bossHeld(g,rare));
assert(!deposit());
assert.equal(H.gearWishlist('ขวานมือเดียวtideboundระดับRareขึ้นไป').rules[0].min,'rare');
assert(!deposit());
assert(!H.bossReview(1,H.bossReview(1).rows[0]).error);
assert(!deposit());
H.gearWishlist({base,min:null});
assert(deposit(),'test double allows deposit only after both protections end');

const other = {accId:2,adapter:{inv:new Map([[rare,1]]),locks:new Set()}};
H.games.set(2,other);
H.store.data.accounts.push({id:2,name:'Second'});
assert.equal(H.gearWishlist('ขวานtideboundrare+',2,true).preview.count,1);
assert(!H.isKept(rare,other),'preview never saves');
assert(H.gearWishlist('axe_t10_tide',99).error);
H.gearWishlist('axe_t10_tide rare+',2);
assert(H.isKept(rare,other) && !H.isKept(rare,g));
assert.equal(H.guardRules(other,rare).action,'lock');
assert.match(H.auditCheck(2,{type:'sell',itemId:rare}).why,/รายการเก็บ/);
const notices = [];
H.notify = (...args) => notices.push(args);
H.trackWishes(other,gains);
assert.equal(notices.length,0);
H.store.data.settings.notify.wishFound = true;
H.trackWishes(g,gains);
H.trackWishes(other,gains.concat(gains));
assert.equal(notices.length,1);
assert.equal(notices[0][0],2);
H.gearWishlist('axe_t10_tide');
H.gearWishlist({base,min:null},2);
assert(H.isKept(rare,other) && H.isKept(rare,g));
assert.equal(H.gearWishlist().rules[0].count,2);
console.log('Resync, bank gate, scopes, preview and notifications passed');
