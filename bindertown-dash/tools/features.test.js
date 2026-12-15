// Tests for the automation decisions that need no game: they run with a plain shared object (HUB) and fake accounts.
const assert = require('assert');
const path = require('path');
const HUB = require(path.join(__dirname, '..', 'src', 'core', 'hub'));
HUB.store = { data: { settings: {} }, save() {} };
HUB.log = { info() {}, warn() {}, error() {} };
HUB.pushState = () => {};
require(path.join(__dirname, '..', 'src', 'features', 'combat')); // WORLD_ARENAS
require(path.join(__dirname, '..', 'src', 'features', 'spam'));
require(path.join(__dirname, '..', 'src', 'features', 'potions'));
require(path.join(__dirname, '..', 'src', 'features', 'market-listings')); // before the tests stub parts of it
require(path.join(__dirname, '..', 'src', 'features', 'guard'));
require(path.join(__dirname, '..', 'src', 'features', 'health'));
require(path.join(__dirname, '..', 'src', 'features', 'advisor'));
require(path.join(__dirname, '..', 'src', 'features', 'worldboss'));
require(path.join(__dirname, '..', 'src', 'features', 'motion'));
require(path.join(__dirname, '..', 'src', 'features', 'reconnect'));
require(path.join(__dirname, '..', 'src', 'features', 'refine'));
require(path.join(__dirname, '..', 'src', 'features', 'bank'));
let n = 0;
let chain = Promise.resolve(); const pending = []; const t = (name, fn) => { n++; chain = chain.then(() => fn()); pending.length = 0; pending.push(chain); }; // one after the other (some share HUB)

// ---- skill spam: presses only while AUTO fights ----
const acc = (over = {}) => ({ inGame: true, status: 'online', win: { isDestroyed: () => false }, data: { stats: { auto: true, dead: false, sleeping: false } }, ...over });
HUB.driverOf = (g) => g.driver || null;
t('spam presses while AUTO farms', () => assert.strictEqual(HUB.spamPause(acc()), ''));
t('spam waits when AUTO is off', () => assert.strictEqual(HUB.spamPause(acc({ data: { stats: { auto: false } } })), 'AUTO ปิด'));
t('spam waits when dead', () => assert.strictEqual(HUB.spamPause(acc({ data: { stats: { auto: true, dead: true } } })), 'ตายอยู่'));
t('spam waits while travelling', () => assert.strictEqual(HUB.spamPause(acc({ travelling: { to: 'x' } })), 'กำลังเดินทาง'));
t('spam waits on the way back after a boss', () => assert.strictEqual(HUB.spamPause(acc({ driver: 'bossReturn' })), 'กำลังทำ bossReturn'));
t('spam runs at a world boss and on a bounty', () => { assert.strictEqual(HUB.spamPause(acc({ driver: 'boss' })), ''); assert.strictEqual(HUB.spamPause(acc({ driver: 'bounty' })), ''); });
t('spam waits when the game is not online', () => assert.strictEqual(HUB.spamPause(acc({ status: 'disconnected' })), 'เกมไม่ออนไลน์'));
t('spam settings are cleaned', () => { const c = HUB.spamSet(1, { on: true, slots: [4, 2, 2, 12, 0, '9'], everyMs: 10 }); assert.deepStrictEqual(c, { on: true, slots: [2, 4, 9], everyMs: 150 }); assert.deepStrictEqual(HUB.spamCfg(1).slots, [2, 4, 9]); });

// ---- world boss: where to come back to ----
t('boss origin: where it stands', () => assert.deepStrictEqual(HUB.bossOrigin({}, 'bellglass_cathedral', { x: 5, y: 6 }), { from: 'bellglass_cathedral', x: 5, y: 6 }));
t('boss origin: two bosses back to back keep the farm spot, not the map passed through', () => {
  const g = { loopBack: { why: 'boss', map: 'bellglass_cathedral', x: 38, y: 93, arrived: false } };
  assert.deepStrictEqual(HUB.bossOrigin(g, 'crown_of_tides', { x: 15, y: 35 }), { from: 'bellglass_cathedral', x: 38, y: 93 });
});
t('boss origin: a way back that arrived is old news', () => {
  const g = { loopBack: { why: 'boss', map: 'bellglass_cathedral', x: 38, y: 93, arrived: true } };
  assert.deepStrictEqual(HUB.bossOrigin(g, 'drowned_forum', { x: 1, y: 2 }), { from: 'drowned_forum', x: 1, y: 2 });
});
t('boss origin: already in the arena keeps the trip start', () => {
  const g = { bossTrip: { from: 'drowned_forum', x: 30, y: 26 } };
  assert.deepStrictEqual(HUB.bossOrigin(g, 'rootfall_barrow', { x: 0, y: 0 }), { from: 'drowned_forum', x: 30, y: 26 });
});
// ---- world boss: the town to warp to first ----
t('town before a world boss: the region town, or the one the game used last time', () => {
  assert.strictEqual(HUB.townFor('bellglass_cathedral'), 'tidehaven');
  assert.strictEqual(HUB.townFor('duskgate_pass'), 'ashford');
  HUB.store.data.bossTowns = { bellglass_cathedral: 'crown_of_tides' };
  assert.strictEqual(HUB.townFor('bellglass_cathedral'), 'crown_of_tides');
  assert.strictEqual(HUB.townFor('valebrook'), 'valebrook');
  assert.ok(HUB.isTown('tidehaven') && !HUB.isTown('drowned_forum'));
});
// ---- Premium: the player's tick wins, else what the game says, unknown = Premium ----
require(path.join(__dirname, '..', 'src', 'features', 'premium'));
t('premium: auto follows the game, unknown counts as Premium, the tick overrides', () => {
  const accs = [{ id: 1 }, { id: 2, premium: 'no' }, { id: 3, premium: 'yes' }];
  HUB.account = (id) => accs.find((a) => a.id === id);
  const g = (p) => ({ data: { stats: { premium: p }, premiumUntil: null } });
  assert.strictEqual(HUB.isPremium(1, g(undefined)), true);
  assert.strictEqual(HUB.isPremium(1, g(false)), false);
  assert.strictEqual(HUB.isPremium(1, g(true)), true);
  assert.strictEqual(HUB.isPremium(2, g(true)), false);
  assert.strictEqual(HUB.isPremium(3, g(false)), true);
});
// ---- farm ledger: a minute of spending is not farming ----
t('farm ledger leaves out a minute where Silver fell by 41M', () => {
  require(path.join(__dirname, '..', 'src', 'features', 'farm'));
  HUB.store.data.farm = {}; HUB.WORLD_ARENAS = HUB.WORLD_ARENAS || new Set();
  const g = { accId: 2, inGame: true, demo: false, data: { stats: { level: 111, silver: 1000000000, map: 'gullrock_rookery' } } };
  HUB.mapOf = (x) => x.data.stats.map;
  HUB.farmEvent(2, g, { type: 'kill', silver: 100 }); HUB.farmBalance(g);
  g.data.stats.silver -= 41000000; HUB.farmBalance(g); // a refine / market buy in the same minute
  g.ledger.m -= 1; HUB.farmBalance(g); // next minute closes this one
  assert.strictEqual((HUB.store.data.farm['2:gullrock_rookery'] || []).length, 0);
});
// ---- warps are paced together ----
t('warp gap: waits until the last warp is old enough, a named cooldown stretches it', async () => {
  require(path.join(__dirname, '..', 'src', 'features', 'commands'));
  HUB.sleep = HUB.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const g = { lastWarpAt: Date.now() - 3500 };
  const t0 = Date.now(); await HUB.warpGap(g, 4000); assert.ok(Date.now() - t0 >= 400 && Date.now() - t0 < 1500);
  const g2 = { lastWarpAt: Date.now() - 10000 }; const t1 = Date.now(); await HUB.warpGap(g2, 4000); assert.ok(Date.now() - t1 < 100);
});
// ---- turbo refine: next strike right after each result, stops at the target / a refusal / a drop ----
require(path.join(__dirname, '..', 'src', 'features', 'refine'));
const turbo = async (replies, opts) => {
  const g = { inGame: true, demo: false, status: 'online', win: { isDestroyed: () => false }, data: { stats: { silver: 1e9 } } };
  HUB.games = new Map([[7, g]]); HUB.notify = () => {}; HUB.pushState = () => {};
  HUB.pageRun = async () => ({ id: 'blacksmith', x: 1, y: 1, me: [1, 1] }); HUB.liveUi = async () => ({ auto: false }); HUB.gameCommand = async () => true; // already next to the smith
  const sent = []; let i = 0;
  HUB.sendInput = async (id, o) => { sent.push(o); const r = replies[i++]; if (r) setTimeout(() => HUB.refineResult(g, r), 5); return true; };
  const t0 = Date.now(); await HUB.refineStart(7, opts);
  for (let k = 0; k < 400 && g.turbo.running; k++) await new Promise((r) => setTimeout(r, 10));
  return { g, sent, ms: Date.now() - t0 };
};
t('turbo refine: strikes until the target, each right after the last result', async () => {
  const rs = [3, 4, 5].map((l) => ({ ok: true, itemId: `robe_t10+${l}#u`, level: l, reason: '' }));
  const { g, sent, ms } = await turbo(rs, { itemId: 'robe_t10+2#u', target: 5 });
  assert.strictEqual(g.turbo.level, 5, JSON.stringify(g.turbo)); assert.strictEqual(sent.length, 3); assert.strictEqual(sent[1].itemId, 'robe_t10+3#u'); assert.ok(ms < 1500, 'fast: ' + ms);
  assert.strictEqual(g.turbo.why, 'ถึง +5 แล้ว');
});
t('turbo refine: stops on a refusal and on a drop', async () => {
  let r = await turbo([{ ok: true, itemId: 'a+3#u', level: 3 }, { ok: false, itemId: 'a+3#u', level: 3, reason: 'Gold ไม่พอ' }], { itemId: 'a+2#u', target: 9 });
  assert.strictEqual(r.g.turbo.why, 'Gold ไม่พอ'); assert.strictEqual(r.g.turbo.n, 2);
  r = await turbo([{ ok: false, itemId: 'a+4#u', level: 4, reason: '' }], { itemId: 'a+5#u', target: 9, stopOnDrop: true });
  assert.ok(/ตก/.test(r.g.turbo.why)); assert.strictEqual(r.g.turbo.drop, 1);
});
// ---- world boss watchdog: the end message was missed, the account is stuck as "boss" ----
t('watchdog: an account that was in the arena and is out gets its way back', async () => {
  HUB.WORLD_ARENAS = new Set(['rootfall_barrow', 'nacre_lagoon']);
  const g = { inGame: true, demo: false, bossTrip: { kind: 'nacreon', entered: true, at: Date.now() - 10 * 60000, from: 'bellglass_cathedral', x: 43, y: 98 } };
  HUB.bosses = { world: new Map([['nacreon', { state: 'live', seenAt: Date.now() }]]) };
  HUB.openGames = () => [[1, g]]; HUB.mapOf = () => 'crown_of_tides'; HUB.warpGap = async () => {}; HUB.sendInput = async () => true; HUB.liveUi = async () => ({ auto: true }); HUB.gameCommand = async () => true;
  await HUB.bossWatchdog();
  assert.strictEqual(g.bossTrip, null); assert.deepStrictEqual([g.loopBack.map, g.loopBack.why, g.loopBack.done], ['bellglass_cathedral', 'boss', false]);
});
t('watchdog: leaves an account still fighting a live boss alone', async () => {
  const g = { inGame: true, demo: false, bossTrip: { kind: 'nacreon', entered: true, at: Date.now() - 3 * 60000, from: 'x' } };
  HUB.openGames = () => [[1, g]]; HUB.mapOf = () => 'nacre_lagoon';
  await HUB.bossWatchdog(); assert.ok(g.bossTrip);
});
t('watchdog: an event the game stopped reporting past its end time is over', async () => {
  const g = { inGame: true, demo: false, bossTrip: { kind: 'nacreon', entered: true, at: Date.now() - 20 * 60000, from: 'x', x: 1, y: 2 } };
  HUB.bosses = { world: new Map([['nacreon', { state: 'live', endsAt: Date.now() - 6 * 60000, seenAt: Date.now() - 5 * 60000 }]]) };
  HUB.openGames = () => [[1, g]]; HUB.mapOf = () => 'nacre_lagoon';
  await HUB.bossWatchdog(); assert.strictEqual(g.bossTrip, null);
  // still reporting (fresh message) -> a clock that is off must not pull the account out
  const g2 = { inGame: true, demo: false, bossTrip: { kind: 'nacreon', entered: true, at: Date.now() - 20 * 60000, from: 'x' } };
  HUB.bosses = { world: new Map([['nacreon', { state: 'live', endsAt: Date.now() - 6 * 60000, seenAt: Date.now() - 5000 }]]) };
  HUB.openGames = () => [[2, g2]];
  await HUB.bossWatchdog(); assert.ok(g2.bossTrip);
});
// ---- Raid rooms: the game's auto queue moved the account there, nothing may pull it out or "fix" it ----
t('raid room: it is the driver, a world boss does not take the account out', async () => {
  const g = { inGame: true, demo: false, status: 'online', data: { stats: { map: 'raid_eclipse' } } };
  HUB.mapOf = (x) => x.data.stats.map; HUB.openGames = () => [[1, g]]; HUB.games = new Map([[1, g]]);
  assert.strictEqual(HUB.driverOf(g), 'raid'); assert.strictEqual(HUB.mayAct(g, 'boss'), false);
  g.data.stats.map = 'valebrook'; assert.strictEqual(HUB.driverOf(g), null);
});
// ---- the log bundle stays under the chat's 30 MB upload limit, newest data kept, and comes packed too ----
t('log bundle: big combat and stats files are trimmed to fit, a .gz is written', () => {
  const fs = require('fs'); const os = require('os'); const zlib = require('zlib');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-bundle-'));
  const logDir = path.join(d, 'logs'); fs.mkdirSync(path.join(logDir, 'combat'), { recursive: true }); fs.mkdirSync(path.join(logDir, 'stats'), { recursive: true });
  const rec = (i) => JSON.stringify({ t: new Date(Date.now() - (60000 - i) * 1000).toISOString(), acc: 1, i, pad: 'x'.repeat(2000) });
  fs.writeFileSync(path.join(logDir, 'combat', 'combat-2026-12.jsonl'), Array.from({ length: 30000 }, (_, i) => rec(i)).join('\n') + '\n'); // ~60 MB
  fs.writeFileSync(path.join(logDir, 'stats', 'stats-2026-12.jsonl'), Array.from({ length: 5000 }, (_, i) => rec(i)).join('\n') + '\n'); // ~10 MB
  const log = { dir: () => logDir, info: () => {}, warn: () => {} };
  const st = require(path.join(__dirname, '..', 'src', 'selftest.js')).create({ games: new Map(), log, version: () => 'test', store: () => ({ data: { accounts: [], settings: {} } }) });
  const r = st.bundle(d);
  const size = fs.statSync(r.file).size;
  assert.ok(size < 20 * 1024 * 1024, 'txt ' + size); assert.ok(r.trimmed.length >= 2, JSON.stringify(r.trimmed));
  const txt = zlib.gunzipSync(fs.readFileSync(r.gz)).toString(); assert.ok(txt.length === fs.readFileSync(r.file, 'utf8').length || txt.length > 1e6);
  assert.ok(txt.includes('"i":29999'), 'newest record kept'); assert.ok(!txt.includes('"i":0,'), 'oldest dropped');
  fs.rmSync(d, { recursive: true, force: true });
});
// ---- auto-buy blocked by a full bag: sell the monster parts, then buy again ----
t('auto-buy: a bag full of monster parts is emptied to the NPC, then the potions are bought', async () => {
  const calls = []; const keep = { store: HUB.store, isPremium: HUB.isPremium, notify: HUB.notify, setAlert: HUB.setAlert, sleep: HUB.sleep, selftest: HUB.selftest, runCommand: HUB.runCommand };
  const g = { inGame: true, demo: false, adapter: { inv: new Map([['drop_bell_wisp', 900], ['sovereign_elixir', 3]]) }, data: { stats: { level: 112 } } };
  HUB.store = { data: { settings: { autoBuy: { on: true, rounds: 3, keepSilver: 5000 } } } };
  HUB.isPremium = () => true; HUB.notify = () => {}; HUB.setAlert = () => {}; HUB.sleep = async () => {};
  HUB.selftest = { count: () => {} }; HUB.log = { info: () => {}, warn: () => {} };
  HUB.runCommand = async (id, cmd, arg) => { calls.push(cmd); if (cmd === 'buy') return calls.filter((c) => c === 'buy').length === 1 ? { ok: false, error: 'กระเป๋าหนัก 100%' } : { ok: true, bought: 297 }; return { ok: true }; };
  await HUB.autoBuyPotion(1, g, { id: 'sovereign_elixir', name: 'x', lv: 95 });
  Object.assign(HUB, keep);
  assert.deepStrictEqual(calls, ['buy', 'sellEtc', 'buy']);
});
// ---- sent to town by the game (after a death / reload): back to the farm map ----
t('town watch: remembers the farm spot, sends the account back after a death took it to town', () => {
  require(path.join(__dirname, '..', 'src', 'features', 'farm'));
  const keep = { mapOf: HUB.mapOf, driverOf: HUB.driverOf, isTown: HUB.isTown, isFieldMap: HUB.isFieldMap };
  HUB.mapOf = (g) => g.data.stats.map; HUB.driverOf = (x) => (x.bossTrip ? 'boss' : null); // the real one: a boss trip drives it HUB.isTown = (m) => m === 'crown_of_tides'; HUB.isFieldMap = (m) => m === 'bellglass_cathedral';
  HUB.mapName = (m) => m; const logs = [];
  const g = { status: 'online', win: { isDestroyed: () => false, isFocused: () => false }, lastKillAt: Date.now(), data: { stats: { map: 'bellglass_cathedral', auto: true }, world: { self: { x: 40.4, y: 60.6 } }, log: (...a) => logs.push(a) } };
  HUB.townWatch(1, g); assert.deepStrictEqual([g.farmSpot.map, g.farmSpot.x, g.farmSpot.y], ['bellglass_cathedral', 40, 61]);
  g.data.stats.map = 'crown_of_tides'; g.lastDeathAt = Date.now() - 30000; g.townSince = Date.now() - 25000; g.lastKillAt = Date.now() - 40000;
  g.win.isFocused = () => true; HUB.townWatch(1, g); assert.ok(!g.loopBack, 'the player is at the window: not sent');
  g.win.isFocused = () => false; g.bossTrip = {}; HUB.townWatch(1, g); assert.ok(!g.loopBack, 'a boss trip drives it: not sent'); g.bossTrip = null;
  HUB.townWatch(1, g); assert.deepStrictEqual([g.loopBack.map, g.loopBack.x, g.loopBack.why, g.loopBack.done], ['bellglass_cathedral', 40, 'town', false]);
  // standing in town for no known reason, a short time: leave it alone
  const h = { status: 'online', win: { isDestroyed: () => false, isFocused: () => false }, farmSpot: { map: 'bellglass_cathedral', x: 1, y: 2, at: Date.now() }, townSince: Date.now() - 60000, data: { stats: { map: 'crown_of_tides' }, world: {}, log: () => {} } };
  HUB.townWatch(2, h); assert.ok(!h.loopBack);
  h.townSince = Date.now() - 16 * 60000; HUB.townWatch(2, h); assert.ok(h.loopBack && h.loopBack.why === 'town', 'idle 16 min');
  Object.assign(HUB, keep);
});
// ---- game data from the wiki: checked before use, applied in place ----
t('wiki game data: a wrong-shaped answer is refused, a good one renames / adds in place', () => {
  const names = require(path.join(__dirname, '..', 'src', 'game-names')); const { MOBS } = require(path.join(__dirname, '..', 'src', 'mob-table'));
  require(path.join(__dirname, '..', 'src', 'features', 'gamedata'));
  assert.strictEqual(HUB.gameData.valid({ jobs: [], skills: [] }), false); assert.strictEqual(HUB.gameData.valid(null), false);
  const d = {
    jobs: Object.entries(names.jobs).map(([id, name]) => ({ id, name })), skills: Object.entries(names.skills).map(([id, name]) => ({ id, name })),
    items: Object.entries(names.items).map(([id, name]) => ({ id, name })), maps: Object.entries(names.maps).map(([id, name]) => ({ id, name })),
    mobs: Object.keys(names.mobs).map((id) => ({ id, name: names.mobs[id], role: (MOBS[id] || ['trash'])[0], levels: [MOBS[id] && MOBS[id][1] || 1, MOBS[id] && MOBS[id][1] || 1], homes: [] })),
  };
  assert.ok(HUB.gameData.valid(d));
  const saved = { item: names.items.potion, role: MOBS.sprout[0], lv: MOBS.brute[1] };
  d.items.find((i) => i.id === 'potion').name = 'โพชั่นทดสอบ'; d.items.push({ id: 'zz_new_item', name: 'ของใหม่' });
  d.mobs.find((m) => m.id === 'sprout').role = 'elite'; d.mobs.find((m) => m.id === 'brute').levels = [40, 40]; d.mobs.push({ id: 'zz_new_mob', name: 'New Mob', role: 'boss', levels: [130, 130], homes: [{ map: 'valebrook' }] });
  const got = HUB.gameData.apply(d);
  assert.strictEqual(names.items.potion, 'โพชั่นทดสอบ'); assert.strictEqual(names.items.zz_new_item, 'ของใหม่'); assert.strictEqual(MOBS.sprout[0], 'elite');
  assert.strictEqual(MOBS.brute[1], 40); assert.deepStrictEqual(MOBS.zz_new_mob, ['boss', 130, '']); assert.ok(got.items >= 1 && got.mobs === 1);
  names.items.potion = saved.item; MOBS.sprout[0] = saved.role; MOBS.brute[1] = saved.lv; delete names.items.zz_new_item; delete MOBS.zz_new_mob; delete names.mobs.zz_new_mob;
});
// ---- salvage: Tidebound is kept, each account can have its own set ----
t('salvage: Tidebound pieces are never salvaged unless allowed; an account\'s own set wins', () => {
  const keep = { store: HUB.store, account: HUB.account, rarityOf: HUB.rarityOf, baseOf: HUB.baseOf };
  HUB.baseOf = (id) => String(id).split(/[|#+]/)[0]; HUB.rarityOf = (id) => (/\|rare/.test(id) ? 'rare' : 'normal');
  HUB.store = { data: { settings: {} }, save() {} };
  const g = { adapter: { inv: new Map([['sword_t10_tide#a', 1], ['sword_t10#b', 1], ['robe_t9|rare#c', 1]]), locks: new Set() } };
  assert.deepStrictEqual(HUB.salvageable(g, ['normal', 'rare']).sort(), ['robe_t9|rare#c', 'sword_t10#b']);
  assert.deepStrictEqual(HUB.salvageable(g, ['normal'], { keepTide: false }).sort(), ['sword_t10#b', 'sword_t10_tide#a']);
  assert.deepStrictEqual(HUB.salvageable(g, []), []);
  const accounts = { 1: {}, 2: { salvage: { rarities: ['rare'], maxPrice: 5, keepTide: false } } }; HUB.account = (id) => accounts[id];
  const common = HUB.salvageSet(1, ['normal'], { maxPrice: 100 }); const own = HUB.salvageSet(2, ['normal'], { maxPrice: 100 });
  assert.deepStrictEqual([common.own, common.rarities, common.opt.maxPrice, common.opt.keepTide], [false, ['normal'], 100, true]);
  assert.deepStrictEqual([own.own, own.rarities, own.opt.maxPrice, own.opt.keepTide], [true, ['rare'], 5, false]);
  Object.assign(HUB, keep);
});
// ---- the Telegram token is written encrypted when the OS has a store for it ----
t('store: the Telegram token is encrypted on disk, plain in memory, migrated from an old plain file', () => {
  const fs = require('fs'); const os = require('os');
  const { Store } = require(path.join(__dirname, '..', 'src', 'store'));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-tok-'));
  fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ accounts: [{ id: 1, name: 'a' }], settings: { telegram: { token: '123:SECRET', chatId: '9' } } }));
  Store.secretCodec = { enc: (x) => Buffer.from([...x].reverse().join('')).toString('base64'), dec: (b) => [...Buffer.from(b, 'base64').toString()].reverse().join('') };
  try {
    let st = new Store(d); assert.strictEqual(st.data.settings.telegram.token, '123:SECRET'); st.save();
    const disk = fs.readFileSync(path.join(d, 'config.json'), 'utf8'); assert.ok(!disk.includes('SECRET'), 'no plain token on disk'); assert.ok(disk.includes('tokenEnc'));
    st = new Store(d); assert.strictEqual(st.data.settings.telegram.token, '123:SECRET'); assert.strictEqual(st.data.settings.telegram.tokenEnc, undefined); assert.strictEqual(st.data.settings.telegram.chatId, '9');
    Store.secretCodec = { enc: () => null, dec: () => { throw new Error('other user'); } }; // another PC: cannot be read
    st = new Store(d); assert.strictEqual(st.data.settings.telegram.token, ''); assert.strictEqual(st.tokenLost, true);
  } finally { Store.secretCodec = null; fs.rmSync(d, { recursive: true, force: true }); }
});
// ---- item guard: one verdict per piece from real market numbers (the old rules "would lock" 118 of 145 and salvage 0) ----
t('guard: lock the special pieces, list the dear, sell the proven cheap, bank the rest, salvage only unpriced low junk', () => {
  const keep = { store: HUB.store, baseOf: HUB.baseOf, rarityOf: HUB.rarityOf, mwList: HUB.mwList, pretty: HUB.pretty };
  HUB.baseOf = (id) => String(id).replace(/^cash:/, '').split(/[|#+^*~@$&!%]/)[0];
  HUB.rarityOf = (id) => (/\|epic/.test(id) ? 'epic' : /\|rare/.test(id) ? 'rare' : /\|magic|\|a:/.test(id) ? 'magic' : 'normal');
  HUB.mwList = () => [{ itemId: 'ring_t6#w' }]; HUB.pretty = (x) => x;
  HUB.store = { data: { settings: {} } };
  const prices = new Map([
    ['boots_t10|epic#cheap', { price: 22275, basis: 'last', last: 22275, low: 30000 }], // an Epic that really sells for 22k
    ['axe_t12|rare#dear', { price: 9900000, basis: 'last', last: 9900000, low: 12000000 }],
    ['bow_t12|epic#troll', { price: 1000000000, basis: 'listed', low: 1000000000 }], // only a troll ask: listed at that, never sold
    ['bell_t10|rare#mid', { price: 400000, basis: 'last', last: 400000 }],
    ['belt_t10|rare#askonly', { price: 50000, basis: 'listed', low: 50000 }], // a cheap ask, never sold: not proof -> bank
    ['amulet_t10|rare#undercut', { price: 45000, basis: 'last', last: 45000, low: 900000 }], // sold cheap once, listed far higher: not sure
  ]);
  const g = { data: { itemPrices: prices } };
  const A = (id) => HUB.guardRules(g, id).action;
  assert.strictEqual(A('boots_t10|epic#cheap'), 'sell'); assert.strictEqual(A('axe_t12|rare#dear'), 'list');
  assert.strictEqual(HUB.guardRules(g, 'axe_t12|rare#dear').price, 12000000, 'the cheapest listing (within 2x the last sale)');
  assert.strictEqual(A('bow_t12|epic#troll'), 'bank', 'an ask alone is not listed'); assert.strictEqual(A('bell_t10|rare#mid'), 'bank'); assert.strictEqual(A('belt_t10|rare#askonly'), 'bank');
  assert.strictEqual(A('amulet_t10|rare#undercut'), 'bank');
  assert.strictEqual(A('robe_t10|a:1:1#x'), 'bank', 'Tier 10 alone is no reason to lock any more');
  assert.strictEqual(A('robe_t12|epic#new'), 'bank', 'Epic with no price: banked, not locked'); assert.strictEqual(A('sword_t10_tide|rare#a'), 'bank', 'Tidebound Rare, no price: banked, not locked');
  assert.strictEqual(A('boots_t12!set_tinker~1|rare#rs'), 'bank', 'a Region Set / Fine drop is not locked'); assert.strictEqual(A('boots_t10!set_tinker~2#rs2'), 'bank', 'a marked white drop is never salvaged');
  assert.strictEqual(A('sword_t4+3#r3'), 'bank', 'a small refine is no reason to lock'); assert.strictEqual(A('boots_t12$&20!set_tinker^ins_fault_line+15|agi:8:14#inv'), 'lock', 'sealed + starred + refined');
  assert.strictEqual(A('ring_t8&5#s'), 'lock', 'Soul Seal'); assert.strictEqual(A('ring_t8$#st'), 'lock', 'Binder Star'); assert.strictEqual(A('ring_t8*#mw'), 'lock', 'Masterwork'); assert.strictEqual(A('ring_t8%#pa'), 'lock', 'Pact'); assert.strictEqual(A('ring_t8&0#s0'), 'bank', 'a seal at level 0 is nothing yet');
  assert.ok(HUB.guardRules(g, 'sword_t12+17#d').why.some((w) => /II/.test(w)), 'refine 17 is named II'); assert.strictEqual(A('sword_t10_tide#a'), 'bank', 'a white Tide piece goes by its price (the game sells it since 10 Dec), unpriced = bank');
  assert.strictEqual(A('sword_t4+7#ref'), 'lock', 'refined'); assert.strictEqual(A('robe_t6^ins_x|rare#i'), 'bank', 'inscribed Rare, no price: banked'); assert.strictEqual(A('robe_t6^ins_x#w2'), 'bank', 'inscribed Normal, no price: banked, never salvaged'); assert.strictEqual(A('ring_t6#w'), 'lock', 'watch list');
  assert.strictEqual(A('chipped_blade#new'), 'salvage', 'Normal, low Tier, no price'); assert.strictEqual(A('staff_t9|a:1:2#m'), 'bank', 'Magic Tier 9, no price: bank');
  HUB.store.data.settings = { autoSell: false, autoList: false };
  assert.strictEqual(A('boots_t10|epic#cheap'), 'bank'); assert.strictEqual(A('axe_t12|rare#dear'), 'bank', 'with those off, it is banked');
  HUB.store.data.settings = {};
  const scan = HUB.guardScan({ data: { itemPrices: prices }, adapter: { inv: new Map([['boots_t10|epic#cheap', 1], ['axe_t12|rare#dear', 1], ['potion', 50], ['axe_t4#locked', 1], ['robe_t12|epic#new', 1]]), locks: new Set(['axe_t4#locked']) } });
  assert.deepStrictEqual([scan.gear, scan.locked, scan.lock, scan.list, scan.sell, scan.bank, scan.salvage], [4, 1, 0, 1, 1, 1, 0]);
  assert.deepStrictEqual(scan.unlockable.map((x) => x.id), ['axe_t4#locked'], 'a locked piece that is not worth locking is offered for unlocking');
  Object.assign(HUB, keep);
});
// ---- item guard acting: lock mode locks only, full mode salvages proven junk when heavy, nothing with the player at the window ----
t('guard modes: observe does nothing, lock locks the special pieces, full also salvages unpriced junk when the bag is heavy', async () => {
  const keep = { store: HUB.store, baseOf: HUB.baseOf, rarityOf: HUB.rarityOf, mwList: HUB.mwList, pretty: HUB.pretty, openGames: HUB.openGames, sendInput: HUB.sendInput, gameCommand: HUB.gameCommand, sleep: HUB.sleep, driverOf: HUB.driverOf, priceGear: HUB.priceGear, tradableGear: HUB.tradableGear, account: HUB.account, log: HUB.log };
  HUB.baseOf = (id) => String(id).split(/[|#+^*~@$&!%]/)[0]; HUB.rarityOf = (id) => (/\|epic/.test(id) ? 'epic' : 'normal'); HUB.isTidebound = () => false;
  HUB.mwList = () => []; HUB.pretty = (x) => x; HUB.sleep = async () => {}; HUB.driverOf = () => null; HUB.priceGear = async () => 0; HUB.tradableGear = () => []; HUB.account = () => ({}); HUB.log = { info() {}, warn() {} };
  const sent = []; const salv = [];
  HUB.sendInput = async (id, m) => { sent.push(m); g.adapter.locks.add(m.itemId); return true; };
  HUB.gameCommand = async (id, c, a) => { salv.push(...a.itemIds); for (const x of a.itemIds) g.adapter.inv.delete(x); g.data.stats.weightPct = 70; return { ok: true }; };
  const g = { inGame: true, demo: false, status: 'online', win: { isDestroyed: () => false, isFocused: () => false }, adapter: { inv: new Map([['robe_t10+8|epic#v', 1], ['sword_t3#j', 1], ['bow_t2#k', 1]]), locks: new Set() }, data: { stats: { name: 'A', weightPct: 95 }, itemPrices: new Map([['amulet_t9#p', { price: 40, basis: 'last', last: 40, at: Date.now() }]]) } };
  HUB.openGames = () => [[1, g]];
  const settings = { guardMode: 'observe', valuableMinGold: 1e6, salvageMaxPrice: 1e6, salvageKeepVol: 3 };
  HUB.store = { data: { settings } };
  await HUB.guardRun(false, true); assert.deepStrictEqual([sent.length, salv.length], [0, 0], 'observe: nothing');
  settings.guardMode = 'lock'; await HUB.guardRun(false, true);
  assert.deepStrictEqual(sent.map((m) => [m.type, m.itemId, m.locked]), [['lockItem', 'robe_t10+8|epic#v', true]]); assert.strictEqual(salv.length, 0, 'lock mode does not salvage');
  settings.guardMode = 'full'; g.win.isFocused = () => true; await HUB.guardRun(false, true); assert.strictEqual(salv.length, 0, 'player at the window: nothing');
  g.win.isFocused = () => false; await HUB.guardRun(false, true);
  assert.deepStrictEqual(salv, ['sword_t3#j', 'bow_t2#k'], 'only the unpriced low Tier (a priced cheap piece goes to the shop instead)'); assert.ok(g.adapter.inv.has('robe_t10+8|epic#v'), 'the valuable stays');
  const rows = HUB.sysHealth ? true : false; assert.ok(rows);
  Object.assign(HUB, keep);
});
// ---- unlocking: only the locked pieces the rules would not keep; a refined +8 stays locked ----
t('guard unlock: unlocks the worthless locked pieces, keeps the invested ones, and remembers what it did', async () => {
  const keep = { store: HUB.store, baseOf: HUB.baseOf, rarityOf: HUB.rarityOf, mwList: HUB.mwList, pretty: HUB.pretty, games: HUB.games, sendInput: HUB.sendInput, sleep: HUB.sleep, account: HUB.account, log: HUB.log, isTidebound: HUB.isTidebound };
  HUB.baseOf = (id) => String(id).split(/[|#+^*~@$&!%]/)[0]; HUB.rarityOf = (id) => (/\|rare/.test(id) ? 'rare' : 'normal'); HUB.isTidebound = () => false;
  HUB.mwList = () => []; HUB.pretty = (x) => x; HUB.sleep = async () => {}; HUB.log = { info() {}, warn() {} };
  const acc = {}; HUB.account = () => acc;
  HUB.store = { data: { settings: {} }, save() {} };
  const inv = new Map([['boots_t12!set_tinker~1|rare#a', 1], ['sword_t3#b', 1], ['robe_t10+8#c', 1], ['ring_t8&3#d', 1]]);
  const g = { inGame: true, demo: false, status: 'online', adapter: { inv, locks: new Set(inv.keys()) }, data: { stats: {}, itemPrices: new Map() } };
  HUB.games = new Map([[1, g]]); const sent = [];
  HUB.sendInput = async (id, m) => { sent.push(m); if (m.locked === false) g.adapter.locks.delete(m.itemId); return true; };
  assert.deepStrictEqual(HUB.guardScan(g).unlockable.map((x) => x.id).sort(), ['boots_t12!set_tinker~1|rare#a', 'sword_t3#b']);
  const r = await HUB.guardUnlock(1);
  assert.deepStrictEqual([r.ok, r.n], [true, 2]); assert.ok(g.adapter.locks.has('robe_t10+8#c') && g.adapter.locks.has('ring_t8&3#d'), 'invested pieces stay locked');
  assert.ok(sent.every((m) => m.type === 'lockItem' && m.locked === false));
  Object.assign(HUB, keep);
});
// ---- advice: facts only, with the game's own wear levels ----
t('advice: unspent points, rewards, wear levels as the game computes them (plain T10 at 80, Tidebound at 85, T11+ class 2 only)', () => {
  const keep = { store: HUB.store, account: HUB.account, baseOf: HUB.baseOf, pretty: HUB.pretty, POTIONS: HUB.POTIONS, mapOf: HUB.mapOf, mapInfo: HUB.mapInfo };
  HUB.baseOf = (id) => String(id).split(/[|#+^*~@$&!%]/)[0]; HUB.pretty = (x) => x; HUB.account = () => ({}); HUB.mapOf = () => ''; HUB.mapInfo = () => null;
  HUB.POTIONS = [{ id: 'potion', name: 'P1', kind: 'hp', lv: 1 }, { id: 'mega_potion', name: 'P3', kind: 'hp', lv: 30 }, { id: 'tide_elixir', name: 'T', kind: 'hp', lv: 105, shop: false }];
  HUB.store = { data: { settings: { weightFullPct: 90, highValueGold: 5e6 } } };
  assert.strictEqual(HUB.wearLevel('robe_t10'), 80); assert.strictEqual(HUB.wearLevel('sword_t10_tide'), 85); assert.strictEqual(HUB.wearLevel('robe_t11'), 108); assert.strictEqual(HUB.wearLevel('robe_t9'), 72);
  const mk = (level, c2) => ({ inGame: true, demo: false, belt: ['potion'], adapter: { loadout: { equip: {} }, inv: new Map(), bound: new Set(), locks: new Set() },
    adviseMe: { level, job: 'mage', statPoints: 4, skillPoints: 0, c2info: { path: c2, points: c2 ? 3 : 0 }, loadout: { equip: { armor: 'robe_t9|int:1:2#a' } } },
    data: { stats: { level, weightPct: 50 }, itemPrices: new Map(), premiumUntil: 0, rewardsWaiting: () => ({ pass: 1, mail: 0, total: 1 }) } });
  const keys = (g) => HUB.adviseFor(1, g).map((x) => x.key);
  let k = keys(mk(79, '')); assert.ok(k.includes('statPoints') && k.includes('rewards') && k.includes('potion:hp')); assert.ok(!k.some((x) => x.startsWith('gear:')), 'Lv 79: plain T10 not wearable yet');
  k = keys(mk(80, '')); assert.ok(k.includes('gear:armor:robe_t10'), 'Lv 80: plain T10 wearable');
  k = keys(mk(115, '')); assert.ok(k.includes('gear:armor:robe_t10'), 'no class 2: T10 is the top');
  k = keys(mk(115, 'scribe')); assert.ok(k.includes('gear:armor:robe_t12') && k.includes('c2Points'), 'class 2: T12 at 115');
  Object.assign(HUB, keep);
});
// ---- AUTO not acting: judged on casts and kills, not on tiny own hits; AUTO off with nobody around comes back on; 4 kicks -> reload ----
t('stuck AUTO: casts/kills are activity (reflect hits are not), resume when nobody is at the game, reload after 4 tries', async () => {
  require(path.join(__dirname, '..', 'src', 'features', 'farm'));
  const keep = { store: HUB.store, driverOf: HUB.driverOf, mapOf: HUB.mapOf, isFieldMap: HUB.isFieldMap, liveUi: HUB.liveUi, gameCommand: HUB.gameCommand, sleep: HUB.sleep, selftest: HUB.selftest, notify: HUB.notify, games: HUB.games };
  HUB.store = { data: { settings: { stuckFix: true } } }; HUB.driverOf = () => null; HUB.mapOf = () => 'gullrock_rookery'; HUB.isFieldMap = () => true; HUB.sleep = async () => {};
  HUB.selftest = { count() {} }; HUB.notify = () => {}; const cmds = []; let auto = true; let reloaded = 0;
  HUB.gameCommand = async (id, c) => { cmds.push(c); auto = !auto; return { ok: true }; }; HUB.liveUi = async () => ({ auto, sleeping: false });
  const now = Date.now();
  const g = { inGame: true, demo: false, status: 'online', alerts: new Set(), data: { stats: {}, log() {}, world: {} }, lastHitAt: now, lastCastAt: now - 10 * 60000, lastKillAt: now - 10 * 60000, inGameAt: now - 3600000,
    win: { isDestroyed: () => false, isFocused: () => false, webContents: { reload: () => { reloaded++; } } }, focusAt: now - 3600000 };
  HUB.games = new Map([[1, g]]);
  await HUB.farmTick(); await new Promise((r) => setTimeout(r, 20));
  assert.ok(cmds.length >= 1, 'fresh reflect hits do not hide 10 min without a cast'); assert.strictEqual(auto, true, 'AUTO back on after off/on');
  // AUTO found off, nobody at the window for an hour: put back on
  cmds.length = 0; auto = false; g.kickAt = 0; g.kicks = []; await HUB.farmTick(); await new Promise((r) => setTimeout(r, 20)); assert.deepStrictEqual(cmds, ['auto']); assert.strictEqual(auto, true);
  // somebody at the game: AUTO off is their choice
  cmds.length = 0; auto = false; g.kickAt = 0; g.autoSeenOffAt = 0; g.win.isFocused = () => true; await HUB.farmTick(); await new Promise((r) => setTimeout(r, 20)); assert.strictEqual(cmds.length, 0);
  // four kicks this hour already: reload the page
  g.win.isFocused = () => false; auto = true; g.kickAt = 0; g.autoSeenOffAt = 0; g.kicks = [now - 1e6, now - 9e5, now - 8e5, now - 7e5]; await HUB.farmTick(); await new Promise((r) => setTimeout(r, 20)); assert.strictEqual(reloaded, 1);
  Object.assign(HUB, keep);
});
// ---- settings and learned data are saved apart (config.json small, stats.json the rest); an old config hands them over ----
t('store: stats move out of config.json and come back on load', () => {
  const fs = require('fs'); const os = require('os');
  const { Store } = require(path.join(__dirname, '..', 'src', 'store'));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-store-'));
  fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ accounts: [{ id: 1, name: 'a' }], settings: {}, fights: [{ mob: 'x' }], calib: { k: 1 } }));
  let st = new Store(d); st.save();
  const cfg = JSON.parse(fs.readFileSync(path.join(d, 'config.json'), 'utf8'));
  assert.strictEqual(cfg.fights, undefined); assert.strictEqual(cfg.calib, undefined); assert.strictEqual(cfg.accounts.length, 1);
  st = new Store(d);
  assert.deepStrictEqual(st.data.fights, [{ mob: 'x' }]); assert.deepStrictEqual(st.data.calib, { k: 1 });
  fs.rmSync(d, { recursive: true, force: true });
});
// ---- bag full -> bank: what goes in (gear worth keeping, never the guard's junk / potions), the trip and the deposits ----
t('bank: candidates are unworn gear the guard keeps, highest Tier first; junk, potions and bound pieces stay', async () => {
  require(path.join(__dirname, '..', 'src', 'features', 'bank'));
  const keep = { guardRules: HUB.guardRules, baseOf: HUB.baseOf, pretty: HUB.pretty };
  HUB.baseOf = (x) => String(x).split('#')[0]; HUB.pretty = (x) => x;
  HUB.guardRules = (g, id) => (id.startsWith('junk') ? { action: 'salvage', tier: 3 } : { action: 'lock', tier: id.startsWith('t12') ? 12 : 10, price: 0 });
  const inv = new Map([['potion', 50], ['junk_t3#1', 1], ['t10_sword#2', 1], ['t12_robe#3', 1], ['t10_bound#4', 1], ['junk_locked#5', 1]]);
  const g = { adapter: { inv, locks: new Set(['junk_locked#5']), bound: new Set(['t10_bound#4']) } };
  assert.deepStrictEqual(HUB.bankCandidates(g).map((x) => x.id), ['t12_robe#3', 't10_sword#2', 'junk_locked#5']);
  Object.assign(HUB, keep);
});
t('bank: next to the keeper it deposits piece by piece until the target weight, then sets the way back', async () => {
  HUB.baseOf = (x) => String(x).split('#')[0]; HUB.pretty = (x) => x;
  const keep = { guardRules: HUB.guardRules, sendInput: HUB.sendInput, pageRun: HUB.pageRun, liveUi: HUB.liveUi, gameCommand: HUB.gameCommand, sleep: HUB.sleep, isFieldMap: HUB.isFieldMap, mapOf: HUB.mapOf, notify: HUB.notify, inRaid: HUB.inRaid, WORLD_ARENAS: HUB.WORLD_ARENAS, games: HUB.games };
  HUB.guardRules = () => ({ action: 'lock', tier: 10 }); HUB.sleep = () => Promise.resolve(); HUB.notify = () => {}; HUB.inRaid = () => false; HUB.WORLD_ARENAS = new Set();
  HUB.isFieldMap = () => true; HUB.mapOf = () => 'gullrock_rookery'; HUB.liveUi = async () => ({ auto: false }); HUB.gameCommand = async () => ({ ok: true });
  HUB.rarityOf = () => 'magic'; HUB.isPremium = () => true; HUB.mwList = () => [];
  HUB.store.data.settings = { bankTo: 70 };
  const inv = new Map([['a#1', 1], ['b#2', 1], ['c#3', 1]]);
  const g = { inGame: true, status: 'online', win: { isDestroyed: () => false }, data: { stats: { weightPct: 100 }, world: { self: { x: 10, y: 20 } }, log() {} }, adapter: { inv, locks: new Set(), bound: new Set(), remoteBankUntil: 0 } };
  HUB.games = new Map([[1, g]]);
  HUB.pageRun = async () => ({ id: 'spirit_broker', x: 5, y: 5, me: [5, 6] }); // already next to the keeper
  const sent = [];
  HUB.sendInput = async (id, m) => { sent.push(m); if (m.type === 'bankQuery') g.adapter.bank = { vaults: [new Array(98).fill({}), []], at: Date.now() };
    if (m.type === 'bankItem') { inv.delete(m.itemId); g.data.stats.weightPct -= 15; } return true; };
  const r = await HUB.bankTrip(1, 'test');
  assert.strictEqual(r.ok, true); assert.strictEqual(r.deposited, 2, 'stops once the bag is at the target weight (100 -> 85 -> 70)');
  assert.deepStrictEqual(sent.filter((m) => m.type === 'bankItem').map((m) => [m.vault, m.action]), [[0, 'deposit'], [0, 'deposit']]);
  assert.strictEqual(g.loopBack, undefined, 'no way back when it never left the spot'); assert.strictEqual(g.bankBusy, null);
  // a full bank with vault buying off: nothing to do
  HUB.store.data.settings.bankBuyVault = false; inv.set('d#4', 1); g.data.stats.weightPct = 100;
  g.adapter.bank = null; HUB.sendInput = async (id, m) => { if (m.type === 'bankQuery') g.adapter.bank = { vaults: [new Array(100).fill({})], at: Date.now() }; return true; };
  const r2 = await HUB.bankTrip(1, 'test'); assert.strictEqual(r2.full, true);
  // a full bank, vault buying on: vault 2 for 30k Gold, then the deposit goes there
  HUB.store.data.settings.bankBuyVault = true; g.adapter.bank = null; let vaults = [new Array(100).fill({})];
  const gold = { v: 600000 }; const sent2 = [];
  HUB.pageRun = async (gg, js, what) => (what === 'gold' ? gold.v : { id: 'spirit_broker', x: 5, y: 5, me: [5, 6] });
  HUB.sendInput = async (id, m) => { sent2.push(m.type);
    if (m.type === 'bankBuyVault') { vaults = [...vaults, []]; gold.v -= 30000; }
    if (m.type === 'bankQuery') g.adapter.bank = { vaults, at: Date.now() };
    if (m.type === 'bankItem') { inv.delete(m.itemId); g.data.stats.weightPct -= 40; } return true; };
  const r3 = await HUB.bankTrip(1, 'test');
  assert.strictEqual(r3.ok, true); assert.ok(sent2.includes('bankBuyVault')); assert.strictEqual(vaults.length, 2); assert.strictEqual(r3.deposited, 1);
  // not enough Gold over the reserve (500k): no purchase
  g.adapter.bank = null; vaults = [new Array(100).fill({})]; gold.v = 400000; sent2.length = 0; inv.set('e#5', 1); g.data.stats.weightPct = 100;
  const r4 = await HUB.bankTrip(1, 'test');
  assert.ok(!sent2.includes('bankBuyVault')); assert.strictEqual(r4.full, true);
  assert.strictEqual(HUB.vaultPrice(1), 30000); assert.strictEqual(HUB.vaultPrice(4), 60000); assert.strictEqual(HUB.vaultPrice(5), null);
  Object.assign(HUB, keep);
});
t('bag: cheap gear goes to the NPC shop (at the merchant without Premium), dear gear to the market, special pieces never', async () => {
  const keep = { guardRules: HUB.guardRules, sendInput: HUB.sendInput, pageRun: HUB.pageRun, liveUi: HUB.liveUi, gameCommand: HUB.gameCommand, sleep: HUB.sleep, isFieldMap: HUB.isFieldMap, mapOf: HUB.mapOf, notify: HUB.notify, inRaid: HUB.inRaid, WORLD_ARENAS: HUB.WORLD_ARENAS, games: HUB.games, goToNpc: HUB.goToNpc, isPremium: HUB.isPremium };
  HUB.baseOf = (x) => String(x).split('#')[0]; HUB.pretty = (x) => x; HUB.rarityOf = (x) => (x.startsWith('ep') ? 'epic' : 'magic'); HUB.mwList = () => [];
  HUB.isTidebound = (x) => /_tide#/.test(x);
  HUB.sleep = () => Promise.resolve(); HUB.notify = () => {}; HUB.inRaid = () => false; HUB.WORLD_ARENAS = new Set();
  HUB.isFieldMap = () => true; HUB.mapOf = () => 'gullrock_rookery'; HUB.liveUi = async () => ({ auto: true });
  HUB.store.data.settings = { bankTo: 70 };
  const P = (n) => ({ price: n, basis: 'last', last: n });
  const prices = new Map([['cheap#1', P(5000)], ['cheap+2#2', P(5000)], ['ep_cheap#3', P(5000)], ['x_tide#4', P(5000)], ['mid#5', P(300000)], ['dear#6', P(4000000)], ['cheap2#7', P(90000)]]);
  const inv = new Map([...prices.keys()].map((k) => [k, 1])); inv.set('noprice#8', 1); inv.set('potion', 20);
  const g = { inGame: true, status: 'online', win: { isDestroyed: () => false }, data: { stats: { weightPct: 100 }, world: { self: { x: 1, y: 2 } }, itemPrices: prices, log() {} }, adapter: { inv, locks: new Set(), bound: new Set() } };
  HUB.games = new Map([[1, g]]);
  assert.deepStrictEqual(HUB.sellCandidates(g).map((x) => x.id), ['cheap#1', 'ep_cheap#3', 'x_tide#4', 'cheap2#7'], 'an Epic that really sells for 5k is sold too; a Magic Tide piece too (the game sells those since 10 Dec); refined never');
  assert.deepStrictEqual(HUB.listCandidates(g).map((x) => x.id), ['dear#6']);
  // no Premium: the first sale is refused from the field -> walk to the merchant, sell there
  let atShop = false; const went = [];
  HUB.isPremium = () => false; HUB.goToNpc = async (id, gg, o) => { went.push(o.act); atShop = true; return { ok: true }; };
  HUB.sendInput = async (id, m) => { if (m.type === 'sell') { if (!atShop) { g.lastNotice = { text: 'ซื้อ/ขายผ่าน HUD ได้เฉพาะ Premium — ไปคุยกับร้านค้า (NPC) ในเมือง', at: Date.now() }; return true; } inv.delete(m.itemId); g.data.stats.weightPct -= 20; } return true; };
  const r = await HUB.bankTrip(1, 'test');
  assert.strictEqual(r.ok, true); assert.strictEqual(r.sold, 2); assert.deepStrictEqual(went, ['sell']);
  assert.ok(!inv.has('cheap#1') && !inv.has('ep_cheap#3') && inv.has('cheap2#7') && inv.has('cheap+2#2') && inv.has('x_tide#4'), 'cheapest first, stops at the target weight');
  assert.strictEqual(g.loopBack.why, 'bank', 'back to the farm spot after the shop');
  Object.assign(HUB, keep);
});
t('adapter: the bank list and the remote bank bag are read', () => {
  const { BinderTownAdapter } = require(path.join(__dirname, '..', 'src', 'game-adapter'));
  const a = new BinderTownAdapter(); const out = [];
  a.server({ type: 'bank', vaults: [[{ id: 'potion', qty: 1 }], []], gold: 5 }, Date.now(), out);
  assert.strictEqual(a.bank.vaults.length, 2); assert.deepStrictEqual(a.bank.vaults[0][0], { id: 'potion', qty: 1 }); assert.strictEqual(a.bank.gold, 5);
  a.server({ type: 'pass', state: {}, remoteBankUntil: 123, bought: [], firstTopup: [] }, Date.now(), out);
  assert.strictEqual(a.remoteBankUntil, 123);
});
// ---- a long outage (25 Nov: 4+ hours, the old code stopped after 5 tries an hour) ----
t('reconnect: past the 5 fast tries it keeps trying every 10 minutes, and at once when the server answers', async () => {
  const keep = { rt: HUB.rt, openGames: HUB.openGames, setAlert: HUB.setAlert, notify: HUB.notify, fetchVersion: HUB.fetchVersion };
  const now = Date.now(); const alerts = []; const notes = []; let reloads = 0;
  const g = { inGame: true, status: 'offline', alerts: new Set(), win: { isDestroyed: () => false, webContents: { reload: () => { reloads++; } } },
    rcAttempts: [now - 50 * 60000, now - 40 * 60000, now - 30 * 60000, now - 20 * 60000, now - 9 * 60000] };
  HUB.store.data.settings = { autoReconnect: true, reconnectMinutes: 3 };
  HUB.rt = () => g; HUB.openGames = () => [[1, g]];
  HUB.setAlert = (id, k, on) => { alerts.push([k, on]); if (on) g.alerts.add(k); };
  HUB.notify = (id, k, text) => notes.push(text);
  HUB.scheduleReload(1, 'test', 30000);
  assert.ok(g.rc && g.rc.pending && g.rc.slow, 'a 6th try is still planned');
  assert.ok(Math.abs(g.rc.at - Date.now() - 10 * 60000) < 2000, 'ten minutes later');
  assert.deepStrictEqual(alerts, [['reconnectLimit', true]]);
  // three minutes on, the game's server answers: the try moves to now
  g.rc.made -= 3 * 60000; HUB.serverLook.at = 0;
  HUB.fetchVersion = async () => ({ ok: true, json: async () => ({ build: '20261205-000000' }) });
  HUB.reconnectTick(); await HUB.sleep(20);
  assert.ok(g.rc.at <= Date.now(), 'reconnects now');
  HUB.reconnectTick(); assert.strictEqual(reloads, 1); assert.strictEqual(g.status, 'reconnecting');
  // out of the game for 16 minutes: said once
  g.status = 'offline'; g.downSince = Date.now() - 16 * 60000; g.rc = { pending: true, at: Date.now() + 60000, slow: false, made: Date.now() };
  HUB.reconnectTick(); HUB.reconnectTick(); await HUB.sleep(20);
  assert.strictEqual(notes.length, 1); assert.ok(/หลุดจากเกมมา 16 นาที/.test(notes[0]), notes[0]);
  Object.assign(HUB, keep);
});
t('adapter: the server restart notices (drain = a new build, maintenance = short downtime)', () => {
  const { BinderTownAdapter } = require(path.join(__dirname, '..', 'src', 'game-adapter'));
  const a = new BinderTownAdapter(); const out = [];
  a.server({ type: 'drain', inMs: 120000, version: { build: '20261206-010101', kind: 'patch' } }, Date.now(), out);
  a.server({ type: 'maintenance', inMs: 0 }, Date.now(), out);
  const p = out.filter((x) => x.type === 'patch');
  assert.deepStrictEqual(p.map((x) => [x.kind, x.inMs, x.build]), [['drain', 120000, '20261206-010101'], ['maintenance', 0, '']]);
});
t('telegram commands: help, switches, one account, alerts, map move needs the list first', async () => {
  HUB.telegram = require(path.join(__dirname, '..', 'src', 'telegram'));
  require(path.join(__dirname, '..', 'src', 'features', 'telegram-remote'));
  const keep = { rt: HUB.rt, account: HUB.account, games: HUB.games, pushState: HUB.pushState, openGames: HUB.openGames };
  HUB.store.data.accounts = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
  HUB.store.data.settings = { autoSell: true, worldBossAuto: false };
  const g1 = { win: null, alerts: new Set(['potion:hi_potion', 'login']), data: { stats: { name: 'Mage1' } } };
  const g2 = { win: null, alerts: new Set(), data: { stats: {} } };
  HUB.rt = (id) => (id === 1 ? g1 : g2); HUB.account = (id) => HUB.store.data.accounts.find((a) => a.id === id); HUB.games = new Map([[1, g1], [2, g2]]);
  const help = (await HUB.remoteCommand('/help')).text;
  for (const c of ['/acc', '/money', '/shot', '/bank', '/maps', '/go', '/set', '/update', '/claim', '/reload']) assert.ok(help.includes(c), c);
  assert.ok(/ปิดอยู่/.test(await HUB.remoteCommand('/acc 1')));
  const al = await HUB.remoteCommand('/alerts');
  assert.ok(/ยาใกล้หมด hi_potion/.test(al) && /ต้องล็อกอินใหม่/.test(al), al);
  assert.ok(/✅ ขาย/.test(await HUB.remoteCommand('/set')) && /⬜ บอสโลก/.test(await HUB.remoteCommand('/set')));
  assert.ok(/ปิด/.test(await HUB.remoteCommand('/set ขาย off'))); assert.strictEqual(HUB.store.data.settings.autoSell, false);
  await HUB.remoteCommand('/set worldBossAuto on'); assert.strictEqual(HUB.store.data.settings.worldBossAuto, true);
  assert.ok(/\/maps/.test(await HUB.remoteCommand('/go 1')));
  assert.ok(/ไม่รู้จัก/.test(await HUB.remoteCommand('/nope')));
  Object.assign(HUB, keep);
});
t('telegram commands: every system (numbers, notices, mute, market watch, spam, buy, premium, restart guard)', async () => {
  HUB.telegram = require(path.join(__dirname, '..', 'src', 'telegram'));
  require(path.join(__dirname, '..', 'src', 'features', 'telegram-remote'));
  const keep = { rt: HUB.rt, account: HUB.account, games: HUB.games, pushState: HUB.pushState, spamSet: HUB.spamSet, gameCommand: HUB.gameCommand, POTIONS: HUB.POTIONS, mwSearch: HUB.mwSearch, mwAdd: HUB.mwAdd, mwList: HUB.mwList, mwSet: HUB.mwSet, mwRemove: HUB.mwRemove, marketLive: HUB.marketLive, isPremium: HUB.isPremium, restartApp: HUB.restartApp, applySettings: HUB.applySettings, tgMuteUntil: HUB.tgMuteUntil };
  delete HUB.applySettings;
  HUB.store.data.accounts = [{ id: 1, name: 'A' }, { id: 2, name: 'B', premium: 'no' }];
  HUB.store.data.settings = { sellBelow: 100000, goldKeep: 500000, autoBuy: { on: false, below: 50 }, notify: { death: true, levelUp: false } };
  const g1 = { win: {}, inGame: true, alerts: new Set(), data: { stats: { name: 'Mage1', dead: false } } };
  HUB.rt = () => g1; HUB.account = (id) => HUB.store.data.accounts.find((a) => a.id === id); HUB.games = new Map([[1, g1]]); HUB.pushState = () => {};
  const help = (await HUB.remoteCommand('/help')).text;
  for (const c of ['/wb', '/bounty', '/finder', '/spam', '/refine', '/buy', '/respawn', '/guard', '/watch', '/listings', '/premium', '/advice', '/report', '/notify', '/mute', '/say', '/restart', '/windows']) assert.ok(help.includes(c), c);
  // numbers: 150k is read as 150,000; switches with a nested value
  assert.ok(/ขายต่ำกว่า = 100.0K/.test(await HUB.remoteCommand('/set')));
  await HUB.remoteCommand('/set ขายต่ำกว่า 150k'); assert.strictEqual(HUB.store.data.settings.sellBelow, 150000);
  await HUB.remoteCommand('/set goldKeep 1.5m'); assert.strictEqual(HUB.store.data.settings.goldKeep, 1500000);
  await HUB.remoteCommand('/set ซื้อยา on'); assert.deepStrictEqual(HUB.store.data.settings.autoBuy, { on: true, below: 50 });
  assert.ok(/ใช้แบบนี้/.test(await HUB.remoteCommand('/set ขายต่ำกว่า abc')));
  // notices by kind, mute for a while
  assert.ok(/✅ death/.test(await HUB.remoteCommand('/notify')) && /⬜ levelUp/.test(await HUB.remoteCommand('/notify')));
  await HUB.remoteCommand('/notify ตาย off'); assert.strictEqual(HUB.store.data.settings.notify.death, false);
  await HUB.remoteCommand('/mute 30m'); assert.ok(HUB.tgMuteUntil > Date.now() + 29 * 60000 && HUB.tgMuteUntil < Date.now() + 31 * 60000);
  await HUB.remoteCommand('/mute off'); assert.strictEqual(HUB.tgMuteUntil, 0);
  // skill spam keeps keys when only switched
  let spam = null; HUB.store.data.spam = { 1: { on: false, slots: [2, 4], everyMs: 400 } }; HUB.spamSet = (id, c) => (spam = c);
  await HUB.remoteCommand('/spam 1 on'); assert.deepStrictEqual(spam, { on: true, slots: [2, 4], everyMs: 400 });
  // potions by list number, game chat with a channel
  const sent = []; HUB.gameCommand = async (id, cmd, a) => { sent.push([id, cmd, a]); return { ok: true }; };
  HUB.POTIONS = [{ id: 'potion', name: 'Potion', price: 12, lv: 1 }, { id: 'hi_potion', name: 'Hi', price: 32, lv: 15 }];
  assert.ok(/2\) Hi/.test(await HUB.remoteCommand('/buy')));
  await HUB.remoteCommand('/buy 1 2 50'); assert.deepStrictEqual(sent.pop(), [1, 'buy', { itemId: 'hi_potion', qty: 50, keepSilver: 5000 }]);
  await HUB.remoteCommand('/say 1 party hello all'); assert.deepStrictEqual(sent.pop(), [1, 'chat', { channel: 'party', text: 'hello all' }]);
  await HUB.remoteCommand('/say 1 hi'); assert.deepStrictEqual(sent.pop(), [1, 'chat', { channel: 'map', text: 'hi' }]);
  assert.ok(/ไม่มีบัญชีที่ตาย/.test(await HUB.remoteCommand('/respawn all')));
  // market watch: find -> add by number with a grade -> alert price
  const watch = []; HUB.mwList = () => watch; HUB.marketLive = new Map();
  HUB.mwSearch = () => [{ id: 'ember_blade', name: 'Ember Blade' }, { id: 'iron_ore', name: 'Iron Ore' }];
  HUB.mwAdd = (o) => { watch.push({ itemId: o.id + (o.gear ? '|' + o.grade : ''), name: o.name, below: 0, above: 0 }); return { ok: true }; };
  HUB.mwSet = (itemId, p) => Object.assign(watch.find((x) => x.itemId === itemId), p);
  HUB.mwRemove = (itemId) => watch.splice(watch.findIndex((x) => x.itemId === itemId), 1);
  assert.ok(/1\) Iron Ore\n2\) Ember Blade/.test(await HUB.remoteCommand('/watch find iron'))); // names that start with the search first
  await HUB.remoteCommand('/watch add 2 rare'); await HUB.remoteCommand('/watch add 1');
  assert.deepStrictEqual(watch.map((x) => x.itemId), ['ember_blade|rare', 'iron_ore']);
  await HUB.remoteCommand('/watch below 1 2.5m'); assert.strictEqual(watch[0].below, 2500000);
  assert.ok(/รอข้อมูล/.test(await HUB.remoteCommand('/watch')));
  await HUB.remoteCommand('/watch del 2'); assert.strictEqual(watch.length, 1);
  // Premium per account
  HUB.isPremium = (id) => HUB.account(id).premium !== 'no';
  assert.ok(/2\. Mage1: ไม่มี/.test(await HUB.remoteCommand('/premium')));
  await HUB.remoteCommand('/premium 2 yes'); assert.strictEqual(HUB.account(2).premium, 'yes');
  // restart asks first
  let restarted = 0; HUB.restartApp = () => restarted++;
  assert.ok(/ยืนยัน/.test(await HUB.remoteCommand('/restart'))); await HUB.sleep(10); assert.strictEqual(restarted, 0);
  Object.assign(HUB, keep);
});
t('telegram: plain Thai messages without "/" (accounts by "ทุกจอ" / "จอ 2" / character name, confirm before salvage)', async () => {
  HUB.telegram = require(path.join(__dirname, '..', 'src', 'telegram'));
  require(path.join(__dirname, '..', 'src', 'features', 'telegram-remote'));
  const keep = { rt: HUB.rt, account: HUB.account, guardScan: HUB.guardScan, guardRules: HUB.guardRules, gameCommand: HUB.gameCommand, driverOf: HUB.driverOf, guardDoneToday: HUB.guardDoneToday };
  HUB.store.data.accounts = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }];
  const names = { 1: 'Mage1', 2: 'Knightx', 3: '' };
  HUB.rt = (id) => ({ data: { stats: { name: names[id] } } }); HUB.account = (id) => HUB.store.data.accounts.find((a) => a.id === id);
  const c = (x) => HUB.naturalToCommands(x);
  assert.deepStrictEqual(c('ตีมอนทุกจอ'), ['/auto on all']);
  assert.deepStrictEqual(c('ตั้งตีมอนจอ 2'), ['/auto on 2']);
  assert.deepStrictEqual(c('เปิดออโต้ จอ 1 3'), ['/auto on 1 3']);
  assert.deepStrictEqual(c('หยุดทั้งหมด'), ['/auto off all']);
  assert.deepStrictEqual(c('เปิดเกมทุกจอ'), ['/open all']); assert.deepStrictEqual(c('ปิดเกมจอ 3'), ['/close 3']);
  assert.deepStrictEqual(c('ปิดออโต้จอ 2'), ['/auto off 2']);
  assert.deepStrictEqual(c('หยุด knightx'), ['/auto off 2']);
  assert.deepStrictEqual(c('ย่อยของทุกจอ'), ['/salvage all']);
  assert.deepStrictEqual(c('ย่อยของ'), ['/salvage all']);
  assert.deepStrictEqual(c('ภาพจอ 2'), ['/shot 2']);
  assert.deepStrictEqual(c('ขอดูจอทุกจอ'), ['/shot 1', '/shot 2', '/shot 3']);
  assert.deepStrictEqual(c('สถานะ'), ['/status']);
  assert.deepStrictEqual(c('สถานะจอ 2'), ['/acc 2']);
  assert.deepStrictEqual(c('เกิดใหม่ทุกจอ'), ['/respawn all']);
  assert.deepStrictEqual(c('ฝากของจอ 1'), ['/bank 1']);
  assert.deepStrictEqual(c('ขายขยะทุกจอ'), ['/junk all']); assert.deepStrictEqual(c('ปลดล็อกของจอ 2'), ['/unlock 2']); assert.deepStrictEqual(c('ปลดล็อค'), ['/unlock all']); assert.deepStrictEqual(c('ขายขยะจอ 2'), ['/junk 2']);
  assert.deepStrictEqual(c('ปิดค่าหัวจอ 3'), ['/bounty off 3']);
  assert.deepStrictEqual(c('หยุดตีบวกจอ 1'), ['/refine 1 stop']);
  assert.deepStrictEqual(c('ไปแมพ 4 จอ 2'), ['/go 2 4']);
  assert.deepStrictEqual(c('เงียบ 30 นาที'), ['/mute 30m']);
  assert.deepStrictEqual(c('เงียบ 2 ชม.'), ['/mute 2h']);
  assert.deepStrictEqual(c('ซ่อนจอ'), ['/windows hide']); assert.deepStrictEqual(c('ปิดจอทั้งหมด'), ['/windows hide']); assert.deepStrictEqual(c('เปิดจอ'), ['/windows show']);
  assert.deepStrictEqual(c('บอสโลก'), ['/wb']);
  assert.deepStrictEqual(c('ราคา ยามานา'), ['/watch find ยามานา']);
  assert.ok(c('รีโหลด').text && c('ปิดเกม').text, 'reload / close ask which screen');
  assert.strictEqual(c('อะไรนะ'), null);
  assert.ok((await HUB.remoteCommand('เมนู')).markup.keyboard.length >= 3, 'the menu brings the buttons');
  // salvage: shown first, done on "ยืนยัน", only junk the guard calls salvage
  const inv = new Map([['a#1', 1], ['b#2', 1]]); const sent = [];
  const g = { inGame: true, status: 'online', adapter: { inv, locks: new Set() }, data: { stats: { name: 'Mage1', weightPct: 80 }, itemPrices: new Map([['x', { at: Date.now() }]]) } };
  HUB.rt = () => g; HUB.driverOf = () => null; HUB.guardDoneToday = () => ({ salvaged: [] });
  HUB.guardScan = () => ({ items: [{ id: 'a#1', label: 'Junk', action: 'salvage', why: ['Normal'] }, { id: 'b#2', label: 'Good', action: 'bank', why: [] }] });
  HUB.guardRules = (gg, id) => ({ action: id === 'a#1' ? 'salvage' : 'bank' });
  HUB.gameCommand = async (id, cmd, a) => { sent.push([cmd, a.itemIds]); return { ok: true }; };
  const ask = await HUB.remoteCommand('ย่อยของจอ 1');
  assert.ok(/ย่อยได้ 1 ชิ้น \(Junk\)/.test(ask) && /ยืนยัน/.test(ask), ask); assert.strictEqual(sent.length, 0);
  const done = await HUB.remoteCommand('ยืนยัน');
  assert.ok(/ย่อยแล้ว 1 ชิ้น/.test(done), done); assert.deepStrictEqual(sent, [['salvage', ['a#1']]]);
  assert.ok(/ไม่มีอะไรรอยืนยัน/.test(await HUB.remoteCommand('ยืนยัน')));
  Object.assign(HUB, keep);
});
// ---- patch 12 Dec: refine +16..+20 are "I".."V", Tier 10+ only ----
t('refine names the deep steps I..V like the game', () => { assert.deepStrictEqual([15, 16, 18, 20].map(HUB.refineName), ['+15', 'I', 'III', 'V']); });
t('refine top: Tier 10+ to V, lower tiers stop at +15, no tier in the id = the game decides', () => {
  assert.strictEqual(HUB.refineTop('sword_t10+15#a'), 20); assert.strictEqual(HUB.refineTop('robe_t9+12#b'), 15); assert.strictEqual(HUB.refineTop('ring_ruby+3#c'), 20);
});
t('refine refuses a deep target on a low tier piece', async () => {
  const keep = { games: HUB.games }; HUB.games = new Map([[1, { inGame: true, status: 'online', data: { stats: {} } }]]);
  const r = await HUB.refineStart(1, { itemId: 'robe_t9+15#b', target: 17 });
  assert.ok(!r.ok && /สูงสุด \+15/.test(r.error), JSON.stringify(r)); Object.assign(HUB, keep);
});
// ---- the game's own AUTO sell and Rare / Epic Inscription pieces (patch 10 Dec) ----
t('game AUTO sell risk only when on, Rare/Epic ticked and "has Inscription" not kept', () => {
  assert.strictEqual(HUB.gameSellRisk({ on: true, equip: ['normal', 'rare'], keep: null }), true, 'default keep has no ins');
  assert.strictEqual(HUB.gameSellRisk({ on: true, equip: ['epic'], keep: ['edition', 'ins'] }), false);
  assert.strictEqual(HUB.gameSellRisk({ on: true, equip: ['normal', 'magic'], keep: null }), false);
  assert.strictEqual(HUB.gameSellRisk({ on: false, equip: ['rare'], keep: null }), false);
  assert.strictEqual(HUB.gameSellRisk({ saved: false }), false); assert.strictEqual(HUB.gameSellRisk(null), false);
});
// ---- monster junk to the NPC (since 10 Dec the Gold of the kills): Premium sells where it stands, gear untouched ----
const junkAcc = (over = {}) => ({ inGame: true, status: 'online', win: { isDestroyed: () => false }, data: { stats: { weightPct: 72, level: 50 } },
  adapter: { inv: new Map([['drop_sprout', 40], ['drop_storm_petrel', 3], ['sword_t10#a', 1], ['deep_stone', 2]]), locks: new Set() }, ...over });
const junkEnv = (g, premium, answer) => {
  const keep = { games: HUB.games, openGames: HUB.openGames, isPremium: HUB.isPremium, sendInput: HUB.sendInput, mapOf: HUB.mapOf, inRaid: HUB.inRaid, WORLD_ARENAS: HUB.WORLD_ARENAS, sleep: HUB.sleep, pretty: HUB.pretty, baseOf: HUB.baseOf };
  const sent = [];
  Object.assign(HUB, { games: new Map([[1, g]]), openGames: () => [[1, g]], isPremium: () => premium, mapOf: () => 'southvale_field', inRaid: () => false, WORLD_ARENAS: new Set(), sleep: async () => {}, pretty: (x) => x, baseOf: (x) => String(x).split('#')[0],
    sendInput: async (id, m) => { sent.push(m); answer(m); return true; } });
  return { sent, restore: () => Object.assign(HUB, keep) };
};
t('junk: Premium sells every junk stack where it stands, nothing else', async () => {
  const g = junkAcc(); const e = junkEnv(g, true, (m) => { g.adapter.inv.delete(m.itemId); g.soldSilver = (g.soldSilver || 0) + 100; });
  HUB.store.data.settings = {}; await HUB.junkTick();
  assert.deepStrictEqual(e.sent.map((m) => [m.type, m.itemId, m.qty]), [['sell', 'drop_sprout', 40], ['sell', 'drop_storm_petrel', 3]]);
  assert.ok(g.adapter.inv.has('sword_t10#a') && g.adapter.inv.has('deep_stone')); assert.ok(g.sysJunk.ok && /43 ชิ้น/.test(g.sysJunk.why), g.sysJunk.why);
  e.restore();
});
t('junk: waits under junkSellAt, and leaves non-Premium to the bag-full trip', async () => {
  const g1 = junkAcc({ data: { stats: { weightPct: 40 } } }); let e = junkEnv(g1, true, () => {}); await HUB.junkTick(); assert.strictEqual(e.sent.length, 0); e.restore();
  const g2 = junkAcc(); e = junkEnv(g2, false, () => {}); await HUB.junkTick(); assert.strictEqual(e.sent.length, 0); e.restore();
});
t('junk: a "Premium only" refusal stops remote selling for 6 h', async () => {
  const g = junkAcc(); const e = junkEnv(g, true, () => { g.lastNotice = { at: Date.now(), text: 'ซื้อ/ขายผ่าน HUD ได้เฉพาะ Premium' }; });
  await HUB.junkTick(); assert.strictEqual(e.sent.length, 1); assert.ok(g.junkRemoteNoUntil > Date.now() + 5 * 3600000); assert.ok(!g.sysJunk.ok);
  g.junkNextAt = 0; await HUB.junkTick(); assert.strictEqual(e.sent.length, 1, 'no retry'); e.restore();
});
t('junk: switched off = nothing', async () => {
  const g = junkAcc(); const e = junkEnv(g, true, () => {}); HUB.store.data.settings = { autoJunk: false }; await HUB.junkTick(); assert.strictEqual(e.sent.length, 0); HUB.store.data.settings = {}; e.restore();
});
Promise.all(pending).then(() => console.log(`feature tests passed (${n})`)).catch((e) => { console.error(e); process.exit(1); });
