// Run: node src/game-adapter.test.js
const assert = require('assert');
const { pack } = require('msgpackr');
const { decodeFrame, BinderTownAdapter, pretty } = require('./game-adapter');
const { AccountData, ExpTracker } = require('./session-data');

// Build a Colyseus ROOM_DATA frame the way the server does: 13, schema string type, msgpack payload
function frame(type, message) {
  const t = Buffer.from(type, 'utf8');
  return Buffer.concat([Buffer.from([13, 0xa0 | t.length]), t, pack(message)]);
}

assert.deepStrictEqual(decodeFrame(frame('server', { type: 'pong', t: 5, online: 7228 })), { type: 'server', message: { type: 'pong', t: 5, online: 7228 } });
assert.strictEqual(decodeFrame(Buffer.from([14, 1, 2])), null, 'state patches are not ROOM_DATA');
assert.strictEqual(pretty('frost_fang'), 'Frost Fang');
assert.strictEqual(pretty('potion~2'), 'โพชั่น');

const ad = new BinderTownAdapter();
// page snapshot gives the session id, the character and the mobs around
let ev = ad.snapshot({
  ready: true, sessionId: 'me1',
  self: { name: '666', job: 'mage', level: 116, jobLevel: 70, hp: 6207, maxHp: 6561, mp: 166, maxMp: 182, xp: 5000, silver: 353200, str: 99, x: 10, y: 12, state: 'idle' },
  mobs: { m1: ['frost_fang', 115, 11, 12, 'idle', ''], pet: ['wolf', 1, 10, 12, 'idle', 'me1'] },
  players: [[3, 4, 'Other']], mapId: 'frostpeak_slopes', xpText: 'Lv 116  ·  EXP 97.30%', jobText: 'JOB 70 · 100.00%', mini: 'data:image/png;base64,AAAA',
});
const self = ev.find((e) => e.type === 'self');
assert.strictEqual(self.expPct, 97.3);
assert.strictEqual(self.sp, 166);
assert.strictEqual(self.maxSp, 182);
assert.strictEqual(self.job, 'Mage');
assert.strictEqual(self.dead, false);
const world = ev.find((e) => e.type === 'world');
assert.strictEqual(world.monsters.length, 1, 'own pet is not a monster');
assert.ok(ev.find((e) => e.type === 'minimap'));

// packed hit from me, my pet's hit, a mob hitting me, a miss, a crit
ev = ad.incoming(frame('server', [[1, 'm1', 19025, 'crit', 'me1', 'bolt'], [1, 'm1', 500, '', 'pet'], [1, 'me1', 300, '', 'm1'], [1, 'm1', 0, 'miss', 'me1']]));
assert.deepStrictEqual(ev.map((e) => e.type), ['hit', 'hit', 'hurt', 'miss']);
assert.strictEqual(ev[0].target, 'Frost Fang');
assert.strictEqual(ev[0].crit, true);
assert.strictEqual(ev[0].skill, 'Spirit Bolt');
assert.strictEqual(ev[2].from, 'Frost Fang');

// the mob dies, then the kill reward
ev = ad.incoming(frame('server', [{ type: 'died', id: 'm1' }, { type: 'killGain', xp: [100, 18550], job: [0, 0], gold: [0, 120] }]));
assert.deepStrictEqual(ev, [{ type: 'kill', target: 'Frost Fang', exp: 18550, job: 0, silver: 120, t: ev[0].t }], '[base, total]: the total is what the character got');
// since the 10 Dec patch: no Gold from the kill, the number is the junk's value (a real frame from Southvale Field)
ev = ad.incoming(frame('server', [{ type: 'died', id: 'm1' }, { type: 'killGain', xp: [280, 2520], job: [0, 0], gold: [1.77, 2.3925], junk: true }]));
assert.deepStrictEqual([ev[0].exp, ev[0].silver, ev[0].junk], [2520, 0, 2.3925]);

// inventory: full, then a delta with a pickup and a used potion
ev = ad.incoming(frame('server', { type: 'inv', items: [{ id: 'potion', qty: 10 }, { id: 'hi_potion', qty: 2 }] }));
const strip = (items) => items.map(({ name, qty }) => ({ name, qty }));
assert.deepStrictEqual(strip(ev[0].items), [{ name: 'โพชั่น', qty: 10 }, { name: 'ไฮโพชั่น', qty: 2 }]);
assert.deepStrictEqual(ev[0].items[0].ids, [{ id: 'potion', qty: 10, gear: false, locked: false, bound: false }]);
// gear instances and locks
{
  const a2 = new BinderTownAdapter();
  const e2 = a2.incoming(frame('server', { type: 'inv', items: [{ id: 'chipped_blade#u1', qty: 1 }, { id: 'buckler#u2', qty: 1 }], locks: ['buckler#u2'] }));
  assert.deepStrictEqual(e2[0].items.map((i) => [i.name, i.ids[0].gear, i.ids[0].locked]), [['ดาบบิ่น', true, false], ['โล่จิ๋ว', true, true]]);
}
// grades as the game computes them, from real market ids
{
  const { rarityOf, baseOf, isSupply } = require('./game-adapter');
  assert.strictEqual(rarityOf('sword_t11|crit:7:6,int:8:12#78c8'), 'magic');
  assert.strictEqual(rarityOf('amulet_t12|hit:8:34,str:7:11,manatide:4:76#5c19'), 'rare');
  assert.strictEqual(rarityOf('ring_t10|int:8:13,crit:6:5,cdr:8:8,luk:6:9#ef36'), 'epic');
  assert.strictEqual(rarityOf('chipped_blade#u1'), 'normal');
  assert.strictEqual(rarityOf('dagger_t3|sharp:1:2#u'), 'magic', 'one classic affix');
  assert.strictEqual(rarityOf('dagger_t3|sharp:1:2,of_the_fox:1:2#u'), 'rare', 'two classic affixes');
  assert.strictEqual(baseOf('belt_t10*@58596069+10|hppct:6:20#58ba'), 'belt_t10');
  assert.strictEqual(baseOf('robe_t10^ins_shatterwall|p_bulwark:7:45#2abe'), 'robe_t10');
  assert.ok(isSupply('potion') && isSupply('high_ether') && isSupply('iron_arrow') && !isSupply('staff_t10|a:1:1#x') && !isSupply('drop_sprout'));
  // market item view -> price for that kind + grade (cheapest now, like the market board)
  const a6 = new BinderTownAdapter();
  const ev6 = a6.incoming(frame('server', { type: 'marketItem', view: { key: 'robe_t10|epic', itemId: 'robe_t10|p_gust:4:21,bossres:8:8,dex:7:13,magicres:3:5#e316', low: 10000, last: 450000, vol7: 61, stock: 56 } }));
  assert.deepStrictEqual([ev6[0].item, ev6[0].price, ev6[0].basis, ev6[0].low, ev6[0].key], ['เสื้อคลุมผู้คุมหุบเขา (Epic)', 450000, 'last', 10000, 'robe_t10|epic'], 'the last sale, not the cheapest listing');
  // auto-sold gear is 'sold', not 'used': no "runs out" clock for gear
  const a7 = new BinderTownAdapter();
  const d7 = new AccountData(); d7.startedAt = 1;
  for (const x of a7.incoming(frame('server', { type: 'inv', items: [{ id: 'staff_t10|a:1:1,b:1:1#s1', qty: 1 }, { id: 'potion', qty: 50 }] }), 2)) d7.ingest(x);
  for (const x of a7.incoming(frame('server', [{ type: 'autoSold', itemId: 'staff_t10|a:1:1,b:1:1#s1', qty: 1 }, { type: 'inv', d: 1, items: [{ id: 'potion', qty: 20 }], gone: ['staff_t10|a:1:1,b:1:1#s1'] }]), 3600 * 1000)) d7.ingest(x);
  const rows = d7.bagRows(1);
  assert.deepStrictEqual(rows.map((r) => [r.name, r.minutesLeft != null]), [['โพชั่น', true]], 'only the potion gets a clock; sold staff is gone');
}
ev = ad.incoming(frame('server', { type: 'inv', d: 1, items: [{ id: 'potion', qty: 9 }, { id: 'stone_maul', qty: 1 }], gone: ['hi_potion'] }));
assert.deepStrictEqual(ev.map((e) => e.type), ['loot', 'bag']);
assert.strictEqual(ev[0].item, 'ค้อนหิน');
assert.deepStrictEqual(strip(ev[1].items), [{ name: 'โพชั่น', qty: 9 }, { name: 'ค้อนหิน', qty: 1 }]);
assert.strictEqual(ev[0].worthChecking, true, 'non-drop, non-supply loot gets a market check');

// chat, whisper, party invite, death, ping
ev = ad.incoming(frame('server', [
  { type: 'chat', id: 'x', name: 'Pooh', channel: 'world', guild: '420power', text: 'hi [[0]]', items: ['fly_wing'] },
  { type: 'chat', id: 'x', name: 'Mika', channel: 'whisper', text: 'psst' },
  { type: 'socialInvite', kind: 'party', from: 'Six', partyName: 'GODZONE' },
  { type: 'youDied', cause: { kind: 'mob', mobType: 'frost_wisp' } },
]));
assert.strictEqual(ev[0].text, 'hi [Fly Wing]');
assert.strictEqual(ev[0].guild, '420power');
assert.strictEqual(ev[1].channel, 'whisper');
assert.strictEqual(ev[2].type, 'party');
assert.deepStrictEqual([ev[3].type, ev[3].by], ['death', 'Frost Wisp']);
ad.outgoing(frame('input', { type: 'ping', t: 1234.5 }), 1000);
// the player's own casts: a skill per id, a basic attack as 'basic', a ping is no cast
assert.deepStrictEqual(ad.outgoing(frame('input', { type: 'skill', skillId: 'ice_lance', x: 1, y: 2 })), { cast: 'ice_lance' });
assert.deepStrictEqual(ad.outgoing(frame('input', { type: 'attack', x: 1, y: 2 })), { cast: 'basic' });
assert.deepStrictEqual(ad.outgoing(frame('input', { type: 'gather', nodeId: 7 })), { gather: 'gather' }, 'AUTO Gathering is activity');
assert.deepStrictEqual(ad.outgoing(frame('input', { type: 'fish', x: 1, y: 2 })), { gather: 'fish' }, 'AUTO Fishing is activity');
assert.strictEqual(ad.outgoing(frame('input', { type: 'ping', t: 99 })), null);
ev = ad.incoming(frame('server', { type: 'pong', t: 1234.5, online: 7219 }), 1070);
assert.deepStrictEqual([ev[0].ping, ev[0].online], [70, 7219]);

// refine results: ok / level / refusal reason
ev = ad.incoming(frame('server', { type: 'refineResult', ok: true, itemId: 'robe_t10+4#u', level: 4 }), 2000);
assert.deepStrictEqual([ev[0].type, ev[0].ok, ev[0].level, ev[0].itemId, ev[0].reason], ['refineResult', true, 4, 'robe_t10+4#u', '']);
ev = ad.incoming(frame('server', { type: 'refineResult', ok: false, itemId: 'x', reason: 'Gold ไม่พอ' }), 2000);
assert.deepStrictEqual([ev[0].ok, ev[0].level, ev[0].reason], [false, null, 'Gold ไม่พอ']);

// session data turns events into the dashboard's numbers
const d = new AccountData();
d.ingest({ type: 'self', silver: 100, xp: 0, level: 1, expPct: 10 });
d.ingest({ type: 'hit', target: 'Sprout', dmg: 50, crit: true });
d.ingest({ type: 'kill', target: 'Sprout', exp: 10, job: 1, silver: 5 });
d.ingest({ type: 'loot', item: 'โพชั่น', qty: 2 });
d.ingest({ type: 'bag', items: [{ name: 'โพชั่น', qty: 2, ids: [{ id: 'potion', qty: 2 }] }] });
d.ingest({ type: 'chat', channel: 'world', from: 'A', text: 'hi' });
d.ingest({ type: 'net', ping: 69.6, online: 7211 });
const det = d.detail();
assert.strictEqual(det.events.length, 3);
assert.strictEqual(det.events[0].text, 'ตี Sprout 50 (คริ)');
assert.strictEqual(det.bag[0].name, 'โพชั่น');
// several hits of one skill on one target close together = one line with the total (like the game's numbers)
const d7 = new AccountData();
for (let i = 0; i < 3; i++) d7.ingest({ type: 'hit', target: 'Bell Wisp', dmg: 100, crit: i === 0, skill: 'Hundred Cuts', t: 1000 + i * 100 });
d7.ingest({ type: 'hit', target: 'Bell Wisp', dmg: 50, skill: 'Leap Slam', t: 1400 });
const ev7 = d7.detail().events.filter((e) => e.kind === 'hit');
assert.strictEqual(ev7.length, 2);
assert.ok(/300 \(คริ 1\) · Hundred Cuts ×3/.test(ev7.map((e) => e.text).join('|')), ev7.map((e) => e.text).join('|'));
// potion clock: 60 used in an hour with 30 left -> 30 minutes
const d4 = new AccountData(); d4.startedAt = 1;
d4.ingest({ type: 'bag', items: [{ name: 'โพชั่น', qty: 90, supply: true }], t: 2 });
d4.ingest({ type: 'bag', items: [{ name: 'โพชั่น', qty: 30, supply: true }], t: 3600 * 1000 });
d4.ingest({ type: 'market', item: 'โพชั่น', price: 7, t: 3 });
const pot = d4.bagRows(1)[0];
assert.strictEqual(Math.round(pot.minutesLeft), 30);
assert.strictEqual(pot.market, 7);
// selling is not use, whichever comes first (the sale notice or the smaller bag)
const d5 = new AccountData(); d5.startedAt = 1;
d5.ingest({ type: 'bag', items: [{ name: 'โพชั่น', qty: 218, supply: true }], t: 2 });
d5.ingest({ type: 'sold', item: 'โพชั่น', qty: 188, silver: 376, t: 3 });
d5.ingest({ type: 'bag', items: [{ name: 'โพชั่น', qty: 30, supply: true }], t: 4 });
assert.strictEqual(d5.bagRows(1)[0].usedPerHour, 0);
d5.ingest({ type: 'bag', items: [{ name: 'โพชั่น', qty: 20, supply: true }], t: 5 });
d5.ingest({ type: 'sold', item: 'โพชั่น', qty: 10, silver: 20, t: 6 });
assert.strictEqual(d5.bagRows(1)[0].usedPerHour, 0);
// hotbar potions: every quality grade of one potion is one stock; buying plain ones adds to it
const d6 = new AccountData(); d6.startedAt = 1;
const bagOf = (a, b) => ({ type: 'bag', items: [{ name: 'ไฮโพชั่น (ดี)', qty: a, supply: true, ids: [{ id: 'hi_potion~2', qty: a }] }, ...(b ? [{ name: 'ไฮโพชั่น', qty: b, supply: true, ids: [{ id: 'hi_potion', qty: b }] }] : [])] });
d6.ingest({ ...bagOf(100), t: 2 });
d6.ingest({ ...bagOf(40), t: 3600 * 1000 }); // 60 used in an hour
assert.strictEqual(Math.round(d6.supplyClock('hi_potion', 3600 * 1000).minutesLeft), 40);
d6.ingest({ ...bagOf(40, 99), t: 3600 * 1000 + 5 }); // bought 99 plain: same stock, more minutes
assert.strictEqual(d6.supplyClock('hi_potion', 3600 * 1000 + 5).qty, 139);
assert.strictEqual(Math.round(d6.supplyClock('hi_potion', 3600 * 1000 + 5).minutesLeft), 139);
d6.ingest({ ...bagOf(40, 89), t: 3600 * 1000 + 6 });
d6.ingest({ type: 'sold', id: 'hi_potion', item: 'ไฮโพชั่น', qty: 10, t: 3600 * 1000 + 7 }); // selling is not use
assert.strictEqual(Math.round(d6.supplyClock('hi_potion', 3600 * 1000 + 7).perHour), 60);
// buying 99 more does not hide the use: still 60/h, now 129 left -> ~129 minutes
d4.ingest({ type: 'bag', items: [{ name: 'โพชั่น', qty: 129, supply: true }], t: 3600 * 1000 + 1 });
assert.strictEqual(Math.round(d4.bagRows(1)[0].minutesLeft), 129);
assert.deepStrictEqual(det.net, { ping: 70, online: 7211 });
assert.strictEqual(d.kills, 1);
// level ETA from EXP % growth: 10% -> 20% in 1h, at 20% => 8h left
const d2 = new AccountData();
d2.ingest({ type: 'self', level: 5, xp: 1000, expPct: 10, t: 1 });
d2.ingest({ type: 'self', level: 5, xp: 2000, expPct: 20, t: 3600 * 1000 + 1 });
const eta = d2.levelEta();
assert.strictEqual(Math.round(eta.levelEtaMs / 3600000), 8);
assert.strictEqual(Math.round(eta.expLeft), 8000);

const tr = new ExpTracker();
tr.add(1000, 5, 0);
assert.strictEqual(tr.perHour(), null);
tr.add(1500, 5, 30 * 60 * 1000);
assert.strictEqual(Math.round(tr.perHour()), 1000);
tr.add(10, 6, 31 * 60 * 1000);
assert.strictEqual(tr.perHour(), null, 'resets on level up');

// drop prices follow the game's formula; cards are counted
const { dropPrice } = require('./game-adapter');
assert.strictEqual(dropPrice('sprout'), 7, 'the game\'s list since 10 Dec (was 4: the Gold of a kill moved into the junk); seen live: Sprout · 7 Silver');
assert.strictEqual(dropPrice('storm_petrel'), 499, 'Lv 124 trash: 46 -> 499');
assert.strictEqual(dropPrice('elder_sprout'), 48, 'elite Lv 5');
{ const p = dropPrice('unknown_mob', 124); assert.ok(p > 300 && p < 800, `a monster not in the list: the nearest-level trash monster (${p})`); }
assert.strictEqual(dropPrice('sprout', 2, 1.4714772602586597), 6, 'shop pays price / sqrt(econ index) (54 Sprout drops sold for 162 at index 1.47 before the patch)');
ev = ad.incoming(frame('server', { type: 'inv', d: 1, items: [{ id: 'drop_sprout', qty: 3 }] }));
assert.deepStrictEqual([ev[0].item, ev[0].qty, ev[0].value], ['Sprout · เยลลี่ต้นอ่อน', 3, 21]); // 3 x 7 G
assert.strictEqual(ev[0].value, 21);
ev = ad.incoming(frame('server', { type: 'cardFound', mob: 'sprout', level: 2 }));
assert.deepStrictEqual([ev[0].type, ev[0].mob], ['card', 'Sprout']);
const d3 = new AccountData();
d3.startedAt = 1;
d3.ingest({ type: 'self', silver: 100, t: 1 });
d3.ingest({ type: 'loot', item: 'X', qty: 3, value: 12, t: 2 });
d3.ingest({ type: 'card', mob: 'Sprout', level: 2, t: 3 });
d3.ingest({ type: 'kill', target: 'Sprout', exp: 1, silver: 60, t: 4 });
d3.ingest({ type: 'self', silver: 20, t: 3600 * 1000 + 1 }); // spent on potions: income stays what the kills paid
const r3 = d3.rates(3600 * 1000 + 1);
assert.strictEqual(r3.silverToday, 60, 'silver from kills only');
assert.strictEqual(r3.silverNet, -80, 'net change still known');
assert.strictEqual(Math.round(r3.dropValuePerHour), 12);
assert.strictEqual(r3.cards, 1);
assert.strictEqual(Math.round(r3.incomePerHour), 72, '60 silver + 12 drop value in an hour');

// commands are encoded exactly like the client's room.send("input", ...)
const { encodeInput, marketPrice } = require('./game-adapter');
const real = Buffer.from('0da5696e707574d4724092a474797065a174a470696e67cb40f0b37666666666', 'hex'); // recorded ping
assert.ok(encodeInput({ type: 'ping', t: decodeFrame(real).message.t }).equals(real));
// market: cheapest listing wins, else median of recent sales
assert.deepStrictEqual(marketPrice({ listed: [120, 90], sales: [] }), { price: 90, basis: 'listed', listed: 2, low: 90 }, 'no sale at all: the cheapest listing');
{ const now = Date.now(); const m = marketPrice({ listed: [90], sales: [{ t: now - 5000, unit: 50 }, { t: now - 1000, unit: 100 }, { t: now - 9000, unit: 70 }] }, now);
  assert.deepStrictEqual([m.price, m.basis, m.low, m.sales], [100, 'last', 90, 3], 'the most recent sale wins over the listing and the older sales'); }
assert.strictEqual(marketPrice({ listed: [], sales: [{ t: 0, unit: 10 }] }), null, 'sales older than 30 days ignored');
ev = ad.incoming(frame('server', [{ type: 'sold', itemId: 'drop_sprout', qty: 5, silver: 20 }, { type: 'marketGuide', itemId: 'mana_potion', listed: [300], sales: [] }, { type: 'pass', premiumUntil: 123 }]));
assert.deepStrictEqual(ev.map((e) => e.type), ['sold', 'market', 'premium']);
assert.strictEqual(ev[1].price, 300);

// game version / read health
{
  const a3 = new BinderTownAdapter();
  assert.strictEqual(a3.health().ok, true);
  a3.incoming(frame('server', { type: 'pong', t: 1, build: '20991231-000000' }));
  assert.deepStrictEqual([a3.health().build, a3.health().knownBuild, a3.health().ok], ['20991231-000000', false, true], 'new build that reads fine: info only');
  a3.snapshot({ ready: true, sessionId: 's', self: { name: 'x', level: 1 }, mobs: {}, players: [], xpText: '' });
  const h = a3.health();
  assert.strictEqual(h.ok, false);
  assert.ok(h.problems[0].includes('hp') && h.problems[0].includes('EXP%'), 'missing fields are named');
  for (let i = 0; i < 5; i++) a3.incoming(frame('server', [[99, 'x']]));
  assert.ok(a3.health().problems.some((p) => p.includes('รูปแบบข้อความใหม่')), 'unknown packed codes counted');
}
// bosses
{
  const a4 = new BinderTownAdapter();
  const e4 = a4.incoming(frame('server', [
    { type: 'worldBossTop', kind: 'nacreon', boss: 'Pearlheart Titan', top: [] },
    { type: 'fieldBosses', now: 1000, list: [{ pin: 'ember_hollow', type: 'cinder_plume_roc', until: 61000, killer: 'A' }, { pin: 'riverside', type: 'bloom_crowned_stag', until: 0 }] },
    { type: 'worldBoss', view: { kind: 'nacreon', state: 'live', frac: 0.2, fighters: 355, startAt: 5, endsAt: 9, nextAt: 0 } },
  ]), 2000);
  assert.deepStrictEqual(e4[0].list.map((b) => [b.name, b.map, b.until]), [['Cinder Plume Roc', 'ember_hollow', 62000], ['Bloom Crowned Stag', 'riverside', 0]], 'server time shifted to ours');
  assert.deepStrictEqual([e4[1].name, e4[1].state, e4[1].fighters], ['Pearlheart Titan', 'live', 355]);
}

// Raid auto-queue: a found group (30 s to press ready) and a queue lock become events
{
  const a6 = new BinderTownAdapter();
  const e6 = a6.incoming(frame('server', [
    { type: 'raidFinder', view: { found: { id: 'g1', boss: 'drowned_magistrate', status: 'ready', readyBy: 31000, okMe: false, members: [{ name: 'a', role: 'tank', ok: true }, { name: 'b', role: 'dps', ok: false }] }, lockUntil: 0 } },
    { type: 'raidFinder', view: { lockUntil: 150000 } },
  ]), 1000);
  assert.deepStrictEqual([e6[0].type, e6[0].id, e6[0].boss, e6[0].status, e6[0].members, e6[0].okMe], ['raidFound', 'g1', 'Drowned Magistrate', 'ready', 2, false]);
  assert.deepStrictEqual([e6[1].type, e6[1].until], ['raidLock', 150000]);
}

// roaming mini-bosses: monster + map per row, rows without both are left out
{
  const a7 = new BinderTownAdapter();
  const e7 = a7.incoming(frame('server', { type: 'roamMinis', now: 1, list: [{ type: 'abyss_angler', pin: 'tidepool_terraces', lv: 122, until: 5 }, { foo: 1 }] }), 1000);
  const r7 = e7.find((x) => x.type === 'roamMinis');
  assert.deepStrictEqual(r7.list, [{ mob: 'abyss_angler', name: 'Abyss Angler', map: 'tidepool_terraces', lv: 122 }]);
}

// daily checklist, world events, new message types
{
  const a5 = new BinderTownAdapter();
  const e5 = a5.incoming(frame('server', [
    { type: 'pass', state: { day: '2026-11-21', daily: { login: 1, kills: 40, gathers: 3 }, dailyDone: ['login'], weekly: { wlogin: 2 }, weeklyDone: [] }, premiumUntil: 0 },
    { type: 'mail', list: [{ title: 'gift', items: [{ item: 'x', qty: 1 }], claimed: false, read: false }, { title: 'news', items: [], claimed: false, read: true }, { title: 'old', items: [{ item: 'y', qty: 1 }], claimed: true, read: true }] },
    { type: 'hunt', view: { bounty: { prog: { a: 1 }, claimed: ['b', 'c'] } } },
    { type: 'hotWeek', now: { id: 'h1', name: 'ชดเชย', pct: { xp: 100, drop: 50, gold: 0 }, endInMs: 3600000 }, next: null, fresh: false },
    { type: 'randomEvent', id: 'golden_hour', leftMs: 1500000, fresh: true },
    { type: 'brandNewThing', foo: 1, bar: 2 },
  ]), 1000);
  const byType = (t) => e5.filter((x) => x.type === t);
  const pass = byType('pass')[0];
  assert.deepStrictEqual(pass.daily.map((x) => [x.id, x.prog, x.claimed, x.ready]), [['login', 1, true, false], ['kills', 40, false, true], ['gathers', 3, false, false], ['crafts', 0, false, false]]);
  assert.strictEqual(byType('premium')[0].until, 0, 'premium still read from pass');
  assert.deepStrictEqual([byType('mail')[0].gifts, byType('mail')[0].titles], [1, ['gift']]);
  assert.deepStrictEqual([byType('hunt')[0].claimed, byType('hunt')[0].active], [2, 1]);
  const ev = byType('worldEvent');
  assert.deepStrictEqual(ev[0].active.perks, ['EXP +100%', 'ดรอป +50%']);
  assert.deepStrictEqual([ev[1].active.name, ev[1].active.endsAt, ev[1].fresh], ['Golden Hour', 1501000, true]);
  assert.deepStrictEqual(byType('newType'), [{ type: 'newType', name: 'brandNewThing', fields: ['foo', 'bar'], t: 1000 }]);
  assert.strictEqual(a5.incoming(frame('server', { type: 'brandNewThing', foo: 3 })).filter((x) => x.type === 'newType').length, 0, 'reported once');
  const d5 = new AccountData();
  for (const x of e5) d5.ingest(x);
  assert.deepStrictEqual(d5.rewardsWaiting(), { pass: 1, mail: 1, total: 2 });
}

{
  const lr = new BinderTownAdapter().incoming(frame('server', { type: 'linkRequired', what: 'ลงขายในตลาดโลก' })).find((e) => e.type === 'marketResult');
  assert.ok(lr && lr.ok === false && lr.linkRequired && /ผูกบัญชี/.test(lr.reason), 'guest market listing is refused with a clear reason');
}

{
  const ml = new BinderTownAdapter().incoming(frame('server', { type: 'market', mine: [7], pending: 1234, soldToday: 2, listings: [{ id: 7, itemId: 'robe#a', qty: 1, price: 5, at: 99 }, { id: 8, itemId: 'x', qty: 1, price: 1 }] })).find((e) => e.type === 'myListings');
  assert.deepStrictEqual(ml.list, [{ id: 7, itemId: 'robe#a', qty: 1, price: 5, at: 99 }], 'own listings picked out of the board');
  assert.deepStrictEqual([ml.pending, ml.soldToday], [1234, 2], 'Gold from sales waiting to be collected');
}

{
  const { ItemKeySet } = require('./game-adapter');
  const L = new ItemKeySet(['sword_t10+12|a,b#u1', '#u2']);
  assert.ok(L.has('sword_t10+15|a,b#u1'), '17 Dec: locked at +12, refined to +15 since: still locked');
  assert.ok(L.has('ring_t8#u2') && !L.has('ring_t8#u3') && !L.has('potion'));
}
{
  // the game lists locks by the item's "#uuid" part: a locked piece must show as locked
  const a = new BinderTownAdapter();
  const ev2 = a.incoming(frame('server', { type: 'inv', items: [{ id: 'cat_ears#abc', qty: 1 }, { id: 'beanie#def', qty: 1 }], locks: ['#abc'], bound: ['#def'] }));
  const bag = ev2.find((e) => e.type === 'bag');
  const ids = bag.items.flatMap((i) => i.ids);
  assert.deepStrictEqual(ids.map((x) => [x.id, x.locked, x.bound]), [['cat_ears#abc', true, false], ['beanie#def', false, true]], 'locks/bound by #uuid');
  assert.ok(a.locks.has('cat_ears#abc') && !a.locks.has('beanie#def'));
}

// the Tidewatch Beacon view: stage, progress and the server-wide buff's end (live 15 Dec: floor 2 at 36,034M of 90,000M)
{
  const b = ad.incoming(frame('server', [{ type: 'beacon', view: { live: true, stage: 2, goal: 9e10, total: 36034e6, mine: 0, top: [], buffUntil: 1796878680429 } }])).find((e) => e.type === 'beacon');
  assert.deepStrictEqual([b.stage, b.goal, b.total, b.buffUntil], [2, 9e10, 36034e6, 1796878680429]);
}
// Season Pass bonus boxes past tier 50 (game code, build 20261212): 50 x 440 XP, minus the boxes already opened
{
  const { passBonusBoxes } = require('./game-adapter');
  assert.strictEqual(passBonusBoxes({ xp: 21999 }), 0); assert.strictEqual(passBonusBoxes({ xp: 22000 + 440 * 3 + 100 }), 3);
  assert.strictEqual(passBonusBoxes({ xp: 22000 + 440 * 3, bonusGot: 2 }), 1); assert.strictEqual(passBonusBoxes({}), 0);
}
// the wiki's junk page: rows link to /item/drop_<monster id>, used before names (new monsters have no "· Monster" label)
{
  const { parseDropPage } = require('./drop-page');
  const html = '<tr><td><a href="/item/drop_thistle_hopper">ขาหลังตั๊กแตนหนาม</a></td><td></td><td class="r"><span class="num">13 G</span></td></tr>'
    + '<tr><td><a href="/item/drop_x">ขน · Sprout</a></td><td></td><td>1,300 G</td></tr>';
  const r = parseDropPage(html, [{ id: 'thistle_hopper', name: 'Thistle Hopper' }, { id: 'sprout', name: 'Sprout' }], {});
  assert.deepStrictEqual(r.prices, { thistle_hopper: 13, sprout: 1300 }); assert.deepStrictEqual(r.lost, []);
}

// A busy board reports aggregate volume, sometimes far beyond V8's argument limit.
{
  const { marketQuote, marketPrice } = require('./game-adapter');
  const now = Date.now();
  const days = [{t:now, vol:5000000, min:10, max:30, avg:20}];
  const board = marketQuote({series:days,listed:[22]},now);
  assert.equal(board.fair,20);
  assert.equal(board.sold14,5000000);
  assert.equal(board.lastSale,now);
  const listed = Array(200000).fill(2100000);
  const sales = Array(150000).fill({unit:2000000,t:now});
  const guide = marketQuote({sales,listed},now);
  assert(guide.sure);
  assert.equal(guide.ask,2000000);
  assert.equal(marketPrice({sales,listed},now).low,2100000);
  // Reconstruct the same small series as real transactions to verify the weighted median.
  const sample = [{t:now,vol:4,min:4,max:12,avg:8},{t:now-4*864e5,vol:3,min:1,max:3,avg:2}];
  const expanded = [4,8,8,12,1,2,3].map((unit,i)=>({unit,t:sample[i<4 ? 0 : 1].t}));
  const a = marketQuote({series:sample},now), b = marketQuote({sales:expanded},now);
  for (const k of ['fair','ask','outliers','sold14','lastSale']) assert.equal(a[k],b[k],k);
}
console.log('game-adapter tests passed');
