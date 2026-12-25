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
require(path.join(__dirname, '..', 'src', 'features', 'bag'));
require(path.join(__dirname, '..', 'src', 'features', 'market-watch'));
require(path.join(__dirname, '..', 'src', 'features', 'market-bot'));
require(path.join(__dirname, '..', 'src', 'features', 'auditor'));
require(path.join(__dirname, '..', 'src', 'features', 'keeper'));
require(path.join(__dirname, '..', 'src', 'features', 'listing-check'));
require(path.join(__dirname, '..', 'src', 'features', 'watcher'));
require(path.join(__dirname, '..', 'src', 'features', 'by-name'));
require(path.join(__dirname, '..', 'src', 'features', 'assistant'));
require(path.join(__dirname, '..', 'src', 'features', 'bounty'));
let n = 0;
let chain = Promise.resolve(); const pending = []; const t = (name, fn) => { n++; chain = chain.then(() => fn()); pending.length = 0; pending.push(chain); }; // one after the other (some share HUB)

// ---- skill spam: presses only while AUTO fights ----
const acc = (over = {}) => ({ inGame: true, status: 'online', win: { isDestroyed: () => false }, data: { stats: { auto: true, dead: false, sleeping: false } }, ...over });
HUB.driverOf = (g) => g.driver || null;
t('spam presses while AUTO farms', () => assert.strictEqual(HUB.spamPause(acc()), ''));
t('spam waits when AUTO is off', () => assert.strictEqual(HUB.spamPause(acc({ data: { stats: { auto: false } } })), 'AUTO ปิด'));
t('spam waits when dead', () => assert.strictEqual(HUB.spamPause(acc({ data: { stats: { auto: true, dead: true } } })), 'ตายอยู่'));
t('spam waits while travelling', () => assert.strictEqual(HUB.spamPause(acc({ travelling: { to: 'x' } })), 'กำลังเดินทาง'));
t('spam runs at a world boss and on a bounty', () => { assert.strictEqual(HUB.spamPause(acc({ driver: 'boss' })), ''); assert.strictEqual(HUB.spamPause(acc({ driver: 'bounty' })), ''); });
t('spam waits when the game is not online', () => assert.strictEqual(HUB.spamPause(acc({ status: 'disconnected' })), 'เกมไม่ออนไลน์'));
t('spam settings are cleaned', () => { const c = HUB.spamSet(1, { on: true, slots: [4, 2, 2, 12, 0, '9'], everyMs: 10 }); assert.deepStrictEqual(c, { on: true, slots: [2, 4, 9], everyMs: 150 }); assert.deepStrictEqual(HUB.spamCfg(1).slots, [2, 4, 9]); });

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
// ---- salvage: one rule everywhere - plain unlocked pieces of the chosen grades, then the guard's verdict ----
t('salvage: only plain unlocked pieces of the chosen grades; the verdict is the guard\'s', () => {
  const keep = { store: HUB.store, rarityOf: HUB.rarityOf, baseOf: HUB.baseOf, guardRules: HUB.guardRules };
  HUB.baseOf = (id) => String(id).split(/[|#+^*~@$&!%]/)[0]; HUB.rarityOf = (id) => (/\|rare/.test(id) ? 'rare' : 'normal');
  HUB.store = { data: { settings: {} }, save() {} };
  const g = { adapter: { inv: new Map([['sword_t10_tide#a', 1], ['sword_t10#b', 1], ['robe_t9|rare#c', 1], ['bow_t9^ins_x#d', 1], ['axe_t9+15#e', 1], ['mace_t9#f', 1]]), locks: new Set(['mace_t9#f']) } };
  assert.deepStrictEqual(HUB.salvageable(g, ['normal', 'rare']).sort(), ['robe_t9|rare#c', 'sword_t10#b']);
  assert.deepStrictEqual(HUB.salvageable(g, ['normal']), ['sword_t10#b']);
  assert.deepStrictEqual(HUB.salvageable(g, []), []);
  HUB.guardRules = (gg, id) => (id === 'sword_t10#b' ? { action: 'salvage', why: ['x'] } : { action: 'list', why: ['y'], price: 5 });
  assert.strictEqual(HUB.salvageVerdict(g, 'sword_t10#b').salvage, true);
  assert.deepStrictEqual([HUB.salvageVerdict(g, 'robe_t9|rare#c').salvage, HUB.salvageVerdict(g, 'robe_t9|rare#c').action], [false, 'list']);
  assert.strictEqual(HUB.salvageVerdict(g, 'mace_t9#f').salvage, false);
  assert.strictEqual(HUB.salvageVerdict(g, 'bow_t9^ins_x#d').salvage, false);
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
const HUB_Q = (x) => require('../src/game-adapter').marketQuote(x);
const Q = (fair, ask) => ({ fair, ask, src: 'sales', sellable: true, why: '', sure: true, sureWhy: '', perDay: 2, days: 0.5, sold14: 14, sold7: 14, lowest: 0, outliers: 0 });
// ---- item guard: one verdict per piece from real market numbers (the old rules "would lock" 118 of 145 and salvage 0) ----
t('guard: lock what the player invested in, list a proven dear sale, salvage the rest, ask the market first for Rare / Epic / marked', () => {
  const keep = { store: HUB.store, baseOf: HUB.baseOf, rarityOf: HUB.rarityOf, mwList: HUB.mwList, pretty: HUB.pretty };
  HUB.baseOf = (id) => String(id).replace(/^cash:/, '').split(/[|#+^*~@$&!%]/)[0];
  HUB.rarityOf = (id) => (/\|epic/.test(id) ? 'epic' : /\|rare/.test(id) ? 'rare' : /\|magic|\|a:/.test(id) ? 'magic' : 'normal');
  HUB.mwList = () => [{ itemId: 'ring_t6|epic', base: 'ring_t6' }, { itemId: 'boots_t12|epic', base: 'boots_t12' }]; HUB.pretty = (x) => x;
  HUB.store = { data: { settings: {} } };
  const prices = new Map([
    ['boots_t10|epic#cheap', { price: 22275, basis: 'last', last: 22275, low: 30000, q: { ...Q(22275, 22275), sure: false } }],
    ['axe_t12|rare#dear', { price: 9900000, basis: 'last', last: 9900000, low: 12000000, q: Q(9900000, 9900000) }],
    ['bow_t12|epic#troll', { price: 1000000000, basis: 'listed', low: 1000000000, q: HUB_Q({ sales: [], listed: [1e9] }) }], // only a troll ask: never sold
    ['bell_t10|rare#mid', { price: 400000, basis: 'last', last: 400000, q: Q(400000, 400000) }],
    ['belt_t10|rare#askonly', { price: 50000, basis: 'listed', low: 50000, q: HUB_Q({ sales: [], listed: [50000] }) }],
    ['amulet_t10|rare#undercut', { price: 45000, basis: 'last', last: 45000, low: 900000, q: { ...Q(45000, 45000), sure: false } }],
    ['cape_t12|epic#thin', { price: 18600000, basis: 'last', last: 18600000, q: HUB_Q({ sales: [{ t: Date.now() - 864e5, unit: 18600000 }], listed: [] }) }], // one sale only
    ['helm_t12|rare#old', { price: 3000000, basis: 'last', last: 3000000 }], // an old answer without the sales behind it
    ['robe_t12|epic#asked', { price: 0, basis: '', last: 0, low: 0, q: HUB_Q({ sales: [], listed: [] }) }], // asked: the market has nothing
  ]);
  for (const p of prices.values()) p.at = Date.now();
  const g = { accId: 1, data: { itemPrices: prices } };
  const A = (id) => HUB.guardRules(g, id).action;
  assert(HUB.cheapForSalvage(g,'boots_t10|epic#cheap'));
  assert(!HUB.cheapForSalvage(g,'axe_t12|rare#dear'));
  assert(!HUB.cheapForSalvage(g,'missing'));
  assert.strictEqual(A('boots_t10|epic#cheap'), 'salvage', 'a real sale of 22k: salvaged'); assert.strictEqual(A('axe_t12|rare#dear'), 'list');
  assert.strictEqual(HUB.guardRules(g, 'axe_t12|rare#dear').price, 9900000, 'what it really sells for (the cheaper listing is not undercut upward)');
  { const ks = HUB.store; HUB.store = { data: { settings: {}, accounts: [{ id: 1, bdOnce: ['dear'] }] } };
    assert.strictEqual(A('axe_t12|rare#dear'), 'list', 'listing history alone does not prove the sale failed');
    HUB.store.data.accounts[0].bdUnsold = ['axe_t12|rare#dear'];
    assert.strictEqual(A('axe_t12|rare#dear'), 'wait', 'a confirmed unsold return that is worth something is kept, not listed again and not salvaged (2.1.9)'); HUB.store = ks; }
  assert.strictEqual(A('cape_t12|epic#thin'), 'wait', 'one sale is no market: kept, not listed at 18.6M (1.8.3) and not salvaged');
  assert.strictEqual(A('helm_t12|rare#old'), 'wait', 'no sales history yet: asked again, not listed');
  {
    const item = 'axe_t12|rare#dear';
    const price = prices.get(item);
    price.at -= 31 * 60000;
    g.data.stats = { weightPct: 96 };
    HUB.store.data.waitSince = { [`1:${item}`]: { since: Date.now() - 25 * 3600000, seen: Date.now() } };
    assert.strictEqual(A(item), 'wait', 'expired quotes never make known valuable gear a blind salvage candidate');
    price.at = Date.now();
  }
  assert.strictEqual(A('bell_t10|rare#mid'), 'list', 'steady sales qualify below one million');
  assert(!HUB.cheapForSalvage(g, 'bell_t10|rare#mid'), 'instant salvage cannot bypass the steady-sale rule');
  assert.strictEqual(A('bow_t12|epic#troll'), 'salvage', 'an ask alone is no proof'); assert.strictEqual(A('belt_t10|rare#askonly'), 'salvage'); assert.strictEqual(A('amulet_t10|rare#undercut'), 'salvage');
  assert(HUB.noMarketValue(g,'robe_t12|epic#asked'));
  assert(!HUB.noMarketValue(g,'missing'));
  assert(!HUB.noMarketValue(g,'belt_t10|rare#askonly'));
  const expired = { data:{itemPrices:new Map([['x',{...prices.get('robe_t12|epic#asked'),qAt:Date.now()-31*60000}]])} };
  assert(!HUB.noMarketValue(expired,'x'));
  { // a sale 20 days ago is still a price: a 14-day quote of zero is not "no market"
    const day = 864e5, t0 = Date.now();
    const old20 = { price: 0, basis: '', last: 0, low: 0, q: HUB_Q({ sales: [{ t: t0 - 20 * day, unit: 30000000 }], listed: [] }), at: t0 };
    const gOld = { accId: 1, data: { itemPrices: new Map([['robe_t12|epic#old20', old20]]) } };
    assert.strictEqual(old20.q.sold14, 0); assert.strictEqual(old20.q.soldAny, 1);
    assert(!HUB.noMarketValue(gOld, 'robe_t12|epic#old20'), 'an older sale means there is a market: ask, do not destroy');
    // a quote cached before soldAny existed proves nothing either
    const legacy = { ...prices.get('robe_t12|epic#asked') }; delete legacy.q.soldAny;
    assert(!HUB.noMarketValue({ data: { itemPrices: new Map([['x', legacy]]) } }, 'x'));
    // 1,000,000 G listing rule: the same demand rule as every listing (sure), not just "sellable"
    const slow = HUB_Q({ sales: [{ t: t0 - 6 * day, unit: 2500000 }, { t: t0 - 10 * day, unit: 2500000 }], listed: [] });
    assert(slow.sellable && !slow.sure, 'two sales in 14 days, the last 6 days ago: sellable but not sure');
    const gSlow = { accId: 1, data: { itemPrices: new Map([['ring_t12|epic#slow', { price: 2500000, basis: 'last', last: 2500000, q: slow, at: t0 }]]) } };
    assert.strictEqual(HUB.guardRules(gSlow, 'ring_t12|epic#slow').action, 'list', 'reliable sales above one million qualify even when slower');
    const busy = HUB_Q({ sales: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ t: t0 - i * day / 2, unit: 2500000 })), listed: [] });
    const gBusy = { accId: 1, data: { itemPrices: new Map([['ring_t12|epic#busy', { price: 2500000, basis: 'last', last: 2500000, q: busy, at: t0 }]]) } };
    assert.strictEqual(HUB.guardRules(gBusy, 'ring_t12|epic#busy').action, 'list', 'a busy 2.5M piece is');
  }
  assert.strictEqual(A('robe_t12|epic#asked'), 'salvage', 'asked, nothing on the market');
  assert.strictEqual(A('robe_t12|epic#new'), 'wait', 'Epic never asked: the market first'); assert.strictEqual(A('robe_t10|a:1:1#x'), 'wait', 'Magic Tier 10, never asked');
  assert.strictEqual(A('sword_t10_tide|rare#a'), 'wait'); assert.strictEqual(A('boots_t12!set_tinker~1|rare#rs'), 'wait', 'a Region Set / Fine drop is not locked');
  assert.strictEqual(A('boots_t10!set_tinker~2#rs2'), 'wait', 'a marked white drop is asked first'); assert.strictEqual(A('robe_t6^ins_x#w2'), 'wait');
  assert.strictEqual(A('sword_t4+3#r3'), 'wait', 'a small refine is no reason to lock'); assert.strictEqual(A('boots_t12$&20!set_tinker^ins_fault_line+15|agi:8:14#inv'), 'lock', 'sealed + starred + refined');
  assert.strictEqual(A('ring_t8&5#s'), 'lock', 'Soul Seal'); assert.strictEqual(A('ring_t8$#st'), 'lock', 'Binder Star'); assert.strictEqual(A('ring_t8*#mw'), 'lock', 'Masterwork'); assert.strictEqual(A('ring_t8%#pa'), 'lock', 'Pact'); assert.strictEqual(A('ring_t8&0#s0'), 'wait', 'a seal at level 0 is nothing yet');
  assert.ok(HUB.guardRules(g, 'sword_t12+17#d').why.some((w) => /II/.test(w)), 'refine 17 is named II');
  assert.strictEqual(A('sword_t4+7#ref'), 'lock', 'refined'); assert.notStrictEqual(A('ring_t6#w'), 'lock', 'a watched price is no reason to lock'); assert.strictEqual(A('boots_t12#white'), 'wait', 'a white piece of a watched Epic base is not locked (16 Dec bug)');
  assert.strictEqual(A('chipped_blade#new'), 'salvage', 'Normal, low Tier: no need to ask'); assert.strictEqual(A('staff_t3|a:1:2#m'), 'salvage', 'Magic Tier 3');
  HUB.store.data.settings = { autoList: false };
  assert.strictEqual(A('axe_t12|rare#dear'), 'list', 'listing off: a dear piece is kept (never turned into a salvage)');
  HUB.store.data.settings = {};
  for (const act of ['sell', 'bank']) assert.ok(!['boots_t10|epic#cheap', 'robe_t12|epic#new', 'chipped_blade#new'].some((x) => A(x) === act), 'no NPC sale and no bank any more');
  const scan = HUB.guardScan({ data: { itemPrices: prices }, adapter: { inv: new Map([['boots_t10|epic#cheap', 1], ['axe_t12|rare#dear', 1], ['potion', 50], ['axe_t4#locked', 1], ['robe_t12|epic#new', 1]]), locks: new Set(['axe_t4#locked']) } });
  assert.deepStrictEqual([scan.gear, scan.locked, scan.lock, scan.list, scan.salvage, scan.wait], [4, 1, 0, 1, 1, 1]);
  Object.assign(HUB, keep);
});
// ---- item guard acting: observe does nothing, lock locks; it never salvages (the bag pipeline does), nothing with the player at the window ----
t('guard modes: observe does nothing, lock locks the invested pieces only, the player at the window stops it', async () => {
  const keep = { store: HUB.store, baseOf: HUB.baseOf, rarityOf: HUB.rarityOf, mwList: HUB.mwList, pretty: HUB.pretty, openGames: HUB.openGames, sendInput: HUB.sendInput, gameCommand: HUB.gameCommand, sleep: HUB.sleep, driverOf: HUB.driverOf, priceGear: HUB.priceGear, tradableGear: HUB.tradableGear, account: HUB.account, log: HUB.log };
  HUB.baseOf = (id) => String(id).split(/[|#+^*~@$&!%]/)[0]; HUB.rarityOf = (id) => (/\|epic/.test(id) ? 'epic' : 'normal'); HUB.isTidebound = () => false;
  HUB.mwList = () => []; HUB.pretty = (x) => x; HUB.sleep = async () => {}; HUB.driverOf = () => null; HUB.priceGear = async () => 0; HUB.tradableGear = () => []; HUB.account = () => ({}); HUB.log = { info() {}, warn() {} };
  const sent = []; const salv = [];
  HUB.sendInput = async (id, m) => { sent.push(m); g.adapter.locks.add(m.itemId); return true; };
  HUB.gameCommand = async (id, c, a) => { salv.push(...(a.itemIds || [])); return { ok: true }; };
  const g = { inGame: true, demo: false, status: 'online', win: { isDestroyed: () => false, isFocused: () => false }, adapter: { inv: new Map([['robe_t10+8|epic#v', 1], ['sword_t3#j', 1]]), locks: new Set() }, data: { stats: { name: 'A', weightPct: 95 }, itemPrices: new Map() } };
  HUB.openGames = () => [[1, g]];
  const settings = { guardMode: 'observe' };
  HUB.store = { data: { settings }, save() {} };
  await HUB.guardRun(false, true); assert.deepStrictEqual([sent.length, salv.length], [0, 0], 'observe: nothing');
  g.win.isFocused = () => true; g.handsAt = Date.now(); settings.guardMode = 'lock'; await HUB.guardRun(false, true); assert.strictEqual(sent.length, 0, 'player at the window: nothing');
  g.win.isFocused = () => false; await HUB.guardRun(false, true);
  assert.deepStrictEqual(sent.map((m) => [m.type, m.itemId, m.locked]), [['lockItem', 'robe_t10+8|epic#v', true]]); assert.strictEqual(salv.length, 0, 'the guard never salvages');
  Object.assign(HUB, keep);
});
// ---- the bag, where it stands: junk to the NPC (Premium), worthless gear salvaged, a proven dear piece listed; nothing walks ----
t('bag: junk sold, worthless gear salvaged, dear gear listed, locked / bound / materials / unpriced Epic untouched, no walking', async () => {
  const keep = { store: HUB.store, baseOf: HUB.baseOf, rarityOf: HUB.rarityOf, mwList: HUB.mwList, pretty: HUB.pretty, games: HUB.games, openGames: HUB.openGames, sendInput: HUB.sendInput, gameCommand: HUB.gameCommand, runCommand: HUB.runCommand, sleep: HUB.sleep, isPremium: HUB.isPremium, guardDoneToday: HUB.guardDoneToday, farmDirty: HUB.farmDirty, mapOf: HUB.mapOf, inRaid: HUB.inRaid, isTidebound: HUB.isTidebound };
  HUB.baseOf = (id) => String(id).split(/[|#+^*~@$&!%]/)[0]; HUB.rarityOf = (id) => (/\|epic/.test(id) ? 'epic' : 'normal'); HUB.isTidebound = () => false;
  HUB.mwList = () => []; HUB.pretty = (x) => x; HUB.sleep = async () => {}; HUB.farmDirty = () => {}; HUB.mapOf = () => 'valebrook'; HUB.inRaid = () => false; keep.priceGear = HUB.priceGear; HUB.priceGear = async () => 0;
  const inv = new Map([['drop_fang', 120], ['drop_hide', 30], ['sword_t3#a', 1], ['bow_t2#b', 1], ['axe_t12|epic#dear', 1], ['robe_t12|epic#new', 1], ['ring_t8&3#s', 1], ['iron_ore', 400], ['potion', 50], ['helm_t2#bound', 1], ['shield_t10_tide#tb', 1], ['staff_t4^ins_x#in', 1]]);
  const prices = new Map([['axe_t12|epic#dear', { price: 5000000, basis: 'last', last: 5000000, low: 6000000, q: { fair: 5000000, ask: 5000000, src: 'sales', sellable: true, sure: true, perDay: 2, days: 0.5, sold14: 14, sold7: 14, lowest: 6000000 }, at: Date.now() }]]);
  const g = { inGame: true, demo: false, status: 'online', win: { isDestroyed: () => false, isFocused: () => false }, adapter: { inv, locks: new Set(['ring_t8&3#s']), bound: new Set(['helm_t2#bound']) }, data: { stats: { weightPct: 75, dead: false }, itemPrices: prices, log: () => {} } };
  HUB.games = new Map([[1, g]]); HUB.openGames = () => [[1, g]]; HUB.isPremium = () => true; HUB.isTidebound = (x) => /_tide#/.test(x);
  const sold = []; const salv = []; const listed = []; const walked = [];
  HUB.sendInput = async (id, m) => { if (m.type === 'sell') { sold.push([m.itemId, m.qty]); inv.delete(m.itemId); } else walked.push(m.type); return true; };
  HUB.runCommand = async (id, c, a) => { salv.push(...a.itemIds); for (const x of a.itemIds) inv.delete(x); return { ok: true }; };
  HUB.gameCommand = async (id, c, a) => { if (c === 'marketList') { listed.push([a.itemId, a.unitPrice]); inv.delete(a.itemId); } else walked.push(c); return { ok: true }; };
  // salvage and listing switched off -> only the monster junk goes
  HUB.store = { data: { settings: { bagAt: 60, autoSalvage: false, autoList: false } }, save() {} };
  await HUB.bagTick();
  assert.deepStrictEqual(sold, [['drop_fang', 120], ['drop_hide', 30]]);
  assert.deepStrictEqual([salv, listed], [[], []], 'salvage / listing switched off by the player: only junk');
  // 1.8.8 (simple): junk -> NPC, what really sells -> the market, the rest salvaged, by the timer too
  HUB.store.data.settings.autoSalvage = true; HUB.store.data.settings.autoList = true; g.bagNextAt = 0;
  await HUB.bagTick();
  assert.deepStrictEqual(salv.sort(), ['bow_t2#b', 'sword_t3#a'], 'Tidebound / Inscription never salvaged; the unpriced Epic is not');
  assert.deepStrictEqual(listed, [['axe_t12|epic#dear', 5000000]], 'at what it sells for, not the 6M ask');
  assert.ok(inv.has('shield_t10_tide#tb') && inv.has('staff_t4^ins_x#in'));
  sold.length = 2;
  assert.ok(inv.has('robe_t12|epic#new') && inv.has('ring_t8&3#s') && inv.has('iron_ore') && inv.has('potion') && inv.has('helm_t2#bound'), 'unpriced Epic, locked, materials, potions, bound stay');
  assert.deepStrictEqual(walked, [], 'no moveTo / warp / bank / NPC talk');
  assert.ok(g.sysBag && g.sysBag.ok);
  // Under bagAt nothing runs; an ordinary repeat waits three minutes.
  inv.set('drop_x', 5); await HUB.bagTick(); assert.strictEqual(sold.length, 2, 'no immediate repeat');
  g.bagNextAt = 0; g.data.stats.weightPct = 30; await HUB.bagTick(); assert.strictEqual(sold.length, 2, 'under bagAt: nothing');
  // Weight can jump during the normal cooldown. Exercise the timer without sleeping.
  g.bagNextAt = Date.now() + 8 * 60000;
  g.bagUrgentAt = Date.now() - 1;
  g.data.stats.weightPct = 90;
  HUB.inRaid = () => true; await HUB.bagTick(); assert.ok(inv.has('drop_x'));
  HUB.inRaid = () => false;
  await HUB.bagTick(); assert.ok(!inv.has('drop_x'), 'near full: clear before the normal cooldown ends');
  inv.set('drop_x', 5); await HUB.bagTick(); assert.ok(inv.has('drop_x'), 'no immediate repeat');
  g.bagUrgentAt = Date.now() - 1;
  HUB.isPremium = () => false;
  await HUB.bagTick();
  assert.ok(inv.has('drop_x'));
  assert.ok(g.bagUrgentAt > Date.now() + 2 * 60000, 'back off when nothing can be cleared');
  assert.match(g.sysBag.why, /ร้านในเมือง/);
  // without Premium: no HUD sale and no listing, salvage still runs
  g.data.stats.weightPct = 90; HUB.isPremium = () => false; inv.set('dagger_t1#c', 1);
  const r = await HUB.bagRun(1, 'telegram');
  assert.ok(r.ok && r.salvaged === 1 && r.junk === 0, JSON.stringify(r)); assert.ok(inv.has('drop_x'));
  HUB.store.data.settings.bagAuto = false; g.bagNextAt = 0; inv.set('sword_t1#d', 1); await HUB.bagTick(); assert.ok(inv.has('sword_t1#d'), 'switched off');
  HUB.store.data.settings.bagAuto = true;
  g.bagNextAt = Date.now() + 3 * 60000;
  g.bagUrgentAt = 0;
  g.data.stats.weightPct = 81;
  g._job_bagwork = Date.now();
  await HUB.bagOnWeight(1, g, 79);
  assert.equal(g.bagUrgentAt, 0, 'a blocked account does not spend its cooldown');
  delete g._job_bagwork;
  let clearedBeforePricing = false;
  HUB.priceGear = async () => { clearedBeforePricing = !inv.has('sword_t1#d'); };
  await HUB.bagOnWeight(1, g, 79);
  assert(clearedBeforePricing, 'crossing 80% salvages eligible gear before waiting for market prices');
  assert(inv.has('robe_t12|epic#new') && inv.has('ring_t8&3#s'), 'the urgent round still keeps protected gear');
  assert(g.bagUrgentAt > Date.now() && g.bagUrgentAt <= Date.now() + 60000);
  const notify = HUB.notify;
  const notices = [];
  HUB.notify = (id, kind, message) => notices.push([id, kind, message]);
  try {
    g.data.stats.weightPct = 96;
    g.bagUrgentAt = 0;
    await HUB.bagOnWeight(1, g, 79);
    g.bagUrgentAt = 0;
    await HUB.bagTick();
    assert.equal(notices.length, 1, 'the blocked bag alerts once rather than on every retry');
    assert.match(notices[0][2], /Premium/);
    assert.equal(notices[0][1], 'bagBlocked');

    const materialBank = HUB.materialBank;
    let finishBank;
    const depositing = new Promise((resolve) => { finishBank = resolve; });
    HUB.materialBank = async () => { await depositing; g.data.stats.weightPct = 58; };
    HUB.store.data.settings.materialBank = true;
    g.bagBlockedNoticeAt = 0;
    g.bagUrgentAt = 0;
    try {
      const run = HUB.bagTick();
      await new Promise(setImmediate);
      assert.equal(notices.length, 1, 'the enabled deposit has not finished');
      finishBank();
      await run;
      assert.equal(notices.length, 1, 'a successful deposit removed the critical weight');
    } finally {
      finishBank();
      HUB.materialBank = materialBank;
      HUB.store.data.settings.materialBank = false;
    }

    const unpriced = 'robe_t12|epic#new';
    const priced = { at: Date.now(), q: { src: 'sales', fair: 0, ask: 0, sold14: 0, soldAny: 0 } };
    g.data.stats.weightPct = 85;
    g.bagUrgentAt = 0;
    HUB.priceGear = async () => { g.data.itemPrices.set(unpriced, priced); g.humanCheck = true; };
    await HUB.bagTick();
    assert(inv.has(unpriced), 'a game verification that arrives while pricing stops the pending salvage');
    g.humanCheck = false;
  } finally { HUB.notify = notify; }
  Object.assign(HUB, keep);
});
// ---- 17 Dec, the player: never touch what is locked (the guard, the bag run and Telegram never unlock anything) ----
t('locks: nothing is ever unlocked, locked pieces are never sold / salvaged / listed, a refined lock still counts after the refine', async () => {
  const keep = { store: HUB.store, baseOf: HUB.baseOf, rarityOf: HUB.rarityOf, mwList: HUB.mwList, pretty: HUB.pretty, openGames: HUB.openGames, games: HUB.games, sendInput: HUB.sendInput, sleep: HUB.sleep, driverOf: HUB.driverOf, tradableGear: HUB.tradableGear, account: HUB.account, log: HUB.log, notify: HUB.notify, isTidebound: HUB.isTidebound, runCommand: HUB.runCommand, isPremium: HUB.isPremium, guardDoneToday: HUB.guardDoneToday, farmDirty: HUB.farmDirty };
  const { ItemKeySet } = require(path.join(__dirname, '..', 'src', 'game-adapter'));
  HUB.baseOf = (id) => String(id).split(/[|#+^*~@$&!%]/)[0]; HUB.rarityOf = (id) => (/\|epic/.test(id) ? 'epic' : /\|rare/.test(id) ? 'rare' : 'normal'); HUB.isTidebound = (x) => /_tide/.test(x);
  HUB.mwList = () => []; HUB.pretty = (x) => x; HUB.sleep = async () => {}; HUB.driverOf = () => null; HUB.tradableGear = () => []; HUB.log = { info() {}, warn() {} }; HUB.notify = () => {}; HUB.account = () => ({}); HUB.farmDirty = () => {};
  // worthless pieces locked by hand / by old rules, and a +12 lock that has been refined to +15 since
  const inv = new Map([['sword_t10_tide|rare#a', 1], ['axe_t3#d', 1], ['chipped_blade#e', 1], ['robe_t10+15#f', 1]]);
  const g = { inGame: true, demo: false, status: 'online', win: { isDestroyed: () => false, isFocused: () => false }, adapter: { inv, locks: new ItemKeySet(['sword_t10_tide|rare#a', 'axe_t3#d', 'chipped_blade#e', 'robe_t10+12#f']), bound: new Set() }, data: { stats: { name: 'A', weightPct: 90 }, itemPrices: new Map(), log() {} } };
  HUB.openGames = () => [[1, g]]; HUB.games = new Map([[1, g]]); HUB.store = { data: { settings: { guardMode: 'lock' }, bagLedger: {} }, save() {} };
  const sent = []; HUB.sendInput = async (id, m) => { sent.push(m); return true; }; HUB.runCommand = async (id, c, a) => { sent.push({ type: c, ...a }); return { ok: true }; };
  HUB.isPremium = () => true; HUB.guardDoneToday = () => ({ locked: [], salvaged: [] });
  await HUB.guardRun(false, true); await HUB.bagRun(1, 'telegram');
  assert.ok(!sent.some((m) => m.locked === false), 'never an unlock: ' + JSON.stringify(sent));
  assert.ok(!sent.some((m) => ['salvage', 'sell', 'marketList'].includes(m.type)), 'no locked piece sold / salvaged / listed: ' + JSON.stringify(sent));
  assert.strictEqual(HUB.guardUnlock, undefined, 'no unlock function left');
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
  cmds.length = 0; auto = false; g.kickAt = 0; g.autoSeenOffAt = 0; g.win.isFocused = () => true; g.handsAt = Date.now(); await HUB.farmTick(); await new Promise((r) => setTimeout(r, 20)); assert.strictEqual(cmds.length, 0);
  // four kicks this hour already: reload the page
  g.win.isFocused = () => false; auto = true; g.kickAt = 0; g.autoSeenOffAt = 0; g.kicks = [now - 1e6, now - 9e5, now - 8e5, now - 7e5]; await HUB.farmTick(); await new Promise((r) => setTimeout(r, 20)); assert.strictEqual(reloaded, 1);
  Object.assign(HUB, keep);
});
// ---- settings and learned data are saved apart (config.json small, stats.json the rest); an old config hands them over ----
t('store: the walking settings of before 16 Dec go, the junk threshold becomes the bag threshold, once', () => {
  const fs = require('fs'); const os = require('os');
  const { Store } = require(path.join(__dirname, '..', 'src', 'store'));
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-store-'));
  try {
    fs.writeFileSync(path.join(d, 'config.json'), JSON.stringify({ accounts: [{ id: 1, name: 'a' }], bossTowns: { a: 'b' }, settings: { bankTrip: true, bankAt: 95, junkSellAt: 70, autoSell: true, sellBelow: 1, bankBuyVault: true, goldKeep: 5, deathAutoMove: true, crowdSwitch: true, worldBossAuto: true, worldBossReturn: true, farmTrialMinutes: 10, listMin: 1000000, guardMode: 'full', guardSalvageAt: 90 } }));
    const st = new Store(d); const x = st.data.settings;
    for (const k of ['bankTrip', 'bankAt', 'junkSellAt', 'autoSell', 'sellBelow', 'bankBuyVault', 'goldKeep', 'deathAutoMove', 'crowdSwitch', 'worldBossAuto', 'worldBossReturn', 'farmTrialMinutes', 'guardSalvageAt']) assert.strictEqual(x[k], undefined, k);
    assert.deepStrictEqual([x.bagAt, x.listMin, x.guardMode, x.bagAuto, x.autoSalvage, x.autoList, x.lootGearOff, x.simpleBag1, st.data.bossTowns], [70, 1000000, 'lock', true, true, true, false, true, undefined]);
    st.save(); x.listMin = 2000000; st.save(); assert.strictEqual(new Store(d).data.settings.listMin, 2000000, 'once: the player\'s own value later stays');
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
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
  require(path.join(__dirname, '..', 'src', 'features', 'telegram-remote')); require(path.join(__dirname, '..', 'src', 'features', 'approvals'));
  const keep = { rt: HUB.rt, account: HUB.account, games: HUB.games, pushState: HUB.pushState, openGames: HUB.openGames };
  HUB.store.data.accounts = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }];
  HUB.store.data.settings = { autoSell: true, worldBossAuto: false };
  const g1 = { win: null, alerts: new Set(['potion:hi_potion', 'login']), data: { stats: { name: 'Mage1' } } };
  const g2 = { win: null, alerts: new Set(), data: { stats: {} } };
  HUB.rt = (id) => (id === 1 ? g1 : g2); HUB.account = (id) => HUB.store.data.accounts.find((a) => a.id === id); HUB.games = new Map([[1, g1], [2, g2]]);
  const help = (await HUB.remoteCommand('/help')).text;
  for (const c of ['/acc', '/money', '/shot', '/clean', '/maps', '/set', '/update', '/claim', '/reload']) assert.ok(help.includes(c), c);
  assert.ok(/ปิดอยู่/.test(await HUB.remoteCommand('/acc 1')));
  const al = await HUB.remoteCommand('/alerts');
  assert.ok(/ยาใกล้หมด hi_potion/.test(al) && /ต้องล็อกอินใหม่/.test(al), al);
  assert.ok(/✅ แยกชิ้น/.test(await HUB.remoteCommand('/set')) && !/บอสโลก|ฝาก|ย้าย/.test(await HUB.remoteCommand('/set')));
  assert.ok(/ปิด/.test(await HUB.remoteCommand('/set แยกชิ้น off'))); assert.strictEqual(HUB.store.data.settings.autoSalvage, false);
  await HUB.remoteCommand('/set bagAuto off'); assert.strictEqual(HUB.store.data.settings.bagAuto, false);
  assert.ok(/ไม่รู้จัก/.test(await HUB.remoteCommand('/go 1 2')) && /ไม่รู้จัก/.test(await HUB.remoteCommand('/wb')) && /ไม่รู้จัก/.test(await HUB.remoteCommand('/finder on 1')), 'the walking commands are gone');
  assert.ok(/ไม่รู้จัก/.test(await HUB.remoteCommand('/nope')));
  Object.assign(HUB, keep);
});
t('telegram commands: every system (numbers, notices, mute, market watch, spam, buy, premium, restart guard)', async () => {
  HUB.telegram = require(path.join(__dirname, '..', 'src', 'telegram'));
  require(path.join(__dirname, '..', 'src', 'features', 'telegram-remote')); require(path.join(__dirname, '..', 'src', 'features', 'approvals'));
  const keep = { rt: HUB.rt, account: HUB.account, games: HUB.games, pushState: HUB.pushState, spamSet: HUB.spamSet, gameCommand: HUB.gameCommand, POTIONS: HUB.POTIONS, mwSearch: HUB.mwSearch, mwAdd: HUB.mwAdd, mwList: HUB.mwList, mwSet: HUB.mwSet, mwRemove: HUB.mwRemove, marketLive: HUB.marketLive, isPremium: HUB.isPremium, restartApp: HUB.restartApp, applySettings: HUB.applySettings, tgMuteUntil: HUB.tgMuteUntil };
  delete HUB.applySettings;
  HUB.store.data.accounts = [{ id: 1, name: 'A' }, { id: 2, name: 'B', premium: 'no' }];
  HUB.store.data.settings = { listMin: 100000, bagAt: 60, autoBuy: { on: false, below: 50 }, notify: { death: true, levelUp: false } };
  const g1 = { win: {}, inGame: true, alerts: new Set(), data: { stats: { name: 'Mage1', dead: false } } };
  HUB.rt = () => g1; HUB.account = (id) => HUB.store.data.accounts.find((a) => a.id === id); HUB.games = new Map([[1, g1]]); HUB.pushState = () => {};
  const help = (await HUB.remoteCommand('/help')).text;
  for (const c of ['/bounty', '/spam', '/refine', '/buy', '/respawn', '/guard', '/watch', '/listings', '/premium', '/advice', '/report', '/notify', '/mute', '/say', '/restart', '/windows']) assert.ok(help.includes(c), c);
  // numbers: 150k is read as 150,000; switches with a nested value
  assert.ok(/ลงตลาดตั้งแต่ = 100.0K/.test(await HUB.remoteCommand('/set')));
  await HUB.remoteCommand('/set ลงตลาดตั้งแต่ 150k'); assert.strictEqual(HUB.store.data.settings.listMin, 150000);
  await HUB.remoteCommand('/set listMin 1.5m'); assert.strictEqual(HUB.store.data.settings.listMin, 1500000);
  await HUB.remoteCommand('/set จัดกระเป๋าที่ 70'); assert.strictEqual(HUB.store.data.settings.bagAt, 70);
  await HUB.remoteCommand('/set ซื้อยา on'); assert.deepStrictEqual(HUB.store.data.settings.autoBuy, { on: true, below: 50 });
  assert.ok(/ใช้แบบนี้/.test(await HUB.remoteCommand('/set ลงตลาดตั้งแต่ abc')));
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
  assert.ok(/ยืนยัน \d{4}/.test((await HUB.remoteCommand('/restart', { channel: 'telegram' })).text)); await HUB.sleep(10); assert.strictEqual(restarted, 0); HUB.approvalReset();
  Object.assign(HUB, keep);
});
t('telegram: plain Thai messages without "/" (accounts by "ทุกจอ" / "จอ 2" / character name, confirm before salvage)', async () => {
  HUB.telegram = require(path.join(__dirname, '..', 'src', 'telegram'));
  require(path.join(__dirname, '..', 'src', 'features', 'telegram-remote')); require(path.join(__dirname, '..', 'src', 'features', 'approvals'));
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
  assert.deepStrictEqual(c('ย่อยของ'), ['/salvage'], 'no account named: never every account by default');
  // by the item's name (17 Dec): salvage / keep what the player names, on every character or the ones named
  assert.deepStrictEqual(c('ย่อยแหวนเหล็กทุกตัว'), ['/scrap all | แหวนเหล็ก']);
  assert.deepStrictEqual(c('ย่อย ring_t3 จอ 2'), ['/scrap 2 | ring_t3']);
  assert.deepStrictEqual(c('ย่อยของแหวนเหล็ก knightx'), ['/scrap 2 | แหวนเหล็ก']);
  assert.deepStrictEqual(c('เก็บ แหวนผู้คุม'), ['/keep add แหวนผู้คุม']); assert.deepStrictEqual(c('ห้ามขายรองเท้าผู้คุมหุบเขา'), ['/keep add รองเท้าผู้คุมหุบเขา']);
  assert.deepStrictEqual(c('เลิกเก็บ แหวนผู้คุม'), ['/keep del แหวนผู้คุม']); assert.deepStrictEqual(c('รายการเก็บ'), ['/keep']);
  assert.deepStrictEqual(c('เฝ้าจอ'), ['/eyes']); assert.deepStrictEqual(c('ตัวละครเป็นไง'), ['/eyes']); assert.ok(/shot/.test(String(c('ดูจอ 1'))), 'ดูจอ stays the screenshot');
  assert.deepStrictEqual(c('ภาพจอ 2'), ['/shot 2']);
  assert.deepStrictEqual(c('ขอดูจอทุกจอ'), ['/shot 1', '/shot 2', '/shot 3']);
  assert.deepStrictEqual(c('สถานะ'), ['/status']);
  assert.deepStrictEqual(c('สถานะจอ 2'), ['/acc 2']);
  assert.deepStrictEqual(c('เกิดใหม่ทุกจอ'), ['/respawn all']);
  assert.deepStrictEqual(c('จัดกระเป๋าจอ 1'), ['/clean 1']); assert.deepStrictEqual(c('เคลียร์กระเป๋าทุกจอ'), ['/clean all']);
  assert.deepStrictEqual(c('ขายขยะทุกจอ'), ['/junk all']); assert.deepStrictEqual(c('ปลดล็อกของจอ 2'), ['/unlock']); assert.deepStrictEqual(c('ปลดล็อค'), ['/unlock']); assert.deepStrictEqual(c('ขายขยะจอ 2'), ['/junk 2']);
  assert.deepStrictEqual(c('ปิดค่าหัวจอ 3'), ['/bounty off 3']);
  assert.deepStrictEqual(c('หยุดตีบวกจอ 1'), ['/refine 1 stop']);
  assert.deepStrictEqual(c('เงียบ 30 นาที'), ['/mute 30m']);
  assert.deepStrictEqual(c('เงียบ 2 ชม.'), ['/mute 2h']);
  assert.deepStrictEqual(c('ซ่อนจอ'), ['/windows hide']); assert.deepStrictEqual(c('ปิดจอทั้งหมด'), ['/windows hide']); assert.deepStrictEqual(c('เปิดจอ'), ['/windows show']);
  assert.deepStrictEqual(c('บอสโลก'), ['/bosses'], 'only the board: nothing goes to the boss');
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
  HUB.gameCommand = async (id, cmd, a) => { sent.push([cmd, a.itemIds]); for (const k of a.itemIds) inv.delete(k); return { ok: true }; };
  const keepG = HUB.games; HUB.games = new Map([[1, g]]); HUB.safeToSalvage = HUB.safeToSalvage || (() => true);
  const ctx = { channel: 'telegram' };
  const ask = await HUB.remoteCommand('ย่อยของจอ 1', ctx);
  const code = /ยืนยัน (\d{4})/.exec(ask.text)[1];
  assert.ok(/Junk/.test(ask.text) && !/Good/.test(ask.text), ask.text); assert.strictEqual(sent.length, 0);
  assert.ok(/ยืนยัน \d{4}/.test(await HUB.remoteCommand('ยืนยัน', ctx)) && sent.length === 0, 'a bare "ยืนยัน" asks for the code');
  const done = await HUB.remoteCommand(`ยืนยัน ${code}`, ctx);
  assert.ok(/ย่อยแล้ว 1\/1 ชิ้น/.test(done), done); assert.deepStrictEqual(sent, [['salvage', ['a#1']]]);
  assert.ok(/ไม่มีอะไรรอยืนยัน/.test(await HUB.remoteCommand('ยืนยัน', ctx)));
  HUB.games = keepG; HUB.approvalReset();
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
t('16 Dec log: party task needs 150 (not 40), a refused claim is not resent every 20 s', async () => {
  assert.deepStrictEqual(['2026-12-16#pt:together', '2026-12-16#pt:elite', '2026-12-16#pt:mini', '2026-12-16#g:logging', '2026-12-16#g:fishing', 'b_kelp_lurker'].map(HUB.bountyNeed), [150, 5, 1, 60, 30, 40]);
  const keep = { games: HUB.games, sendInput: HUB.sendInput, sleep: HUB.sleep, farmDirty: HUB.farmDirty, store: HUB.store };
  const sent = []; const g = { inGame: true, demo: false, hunt: { at: 1, prog: { '2026-12-16#pt:together': 40, '2026-12-16#g:logging': 60 }, claimed: [] }, data: { stats: {} } };
  Object.assign(HUB, { games: new Map([[1, g]]), sendInput: async (id, m) => { sent.push(m); return true; }, sleep: async () => {}, farmDirty: () => {} });
  try {
    for (let i = 0; i < 3; i++) { g.hunt.at = Date.now() + i; HUB.bountyTick(); await new Promise((r) => setTimeout(r, 5)); }
    const claims = sent.filter((m) => m.type === 'bountyClaim').map((m) => m.id);
    assert.deepStrictEqual(claims, ['2026-12-16#g:logging'], 'the party task at 40/150 is not claimed; the done one once in three ticks');
  } finally { Object.assign(HUB, keep); }
});
t('price checker: every part of a real market id read (Inscription, Set, Star, refine, affix rows by the game\'s names)', () => {
  require('../src/features/price-check');
  const d = HUB.describeItem('boots_t12$!set_tinker^ins_breakthrough+15|perfectdodge:7:6#dcb4b09e-2704-4d75-8920-2ed66f148582');
  assert.deepStrictEqual([d.base, d.insName, d.setName, d.star, d.refine, d.invested, d.rows[0].name, d.rows[0].tier], ['boots_t12', 'Breakthrough', 'Tinker', true, 15, true, 'Lucky Step', 7]);
  const m = HUB.describeItem('moth_mask_r11$^ins_breakthrough+15|aspd:8:19,cdr:8:9,critdmg:8:55,luk:8:17#820f8d1e');
  assert.deepStrictEqual([m.grade, m.rows.length, m.insName, m.setName], ['epic', 4, 'Breakthrough', '']);
  const p = HUB.describeItem('necklace_t10|crit:7:6#aaaa');
  assert.deepStrictEqual([p.ins, p.set, p.invested, p.refine, p.kind], ['', '', false, 0, 'necklace_t10|magic']);
  assert.ok(HUB.describeText(d).some((l) => /Breakthrough/.test(l)) && HUB.describeText(d).some((l) => /Tinker/.test(l)));
});
t('price checker: an untagged market answer of another query is not taken (16 Dec: "Last Word" missed its 100 cheapest)', async () => {
  require('../src/features/price-check');
  const keep = { games: HUB.games, sendInput: HUB.sendInput, sleep: HUB.sleep, MARKET_FILTER: HUB.MARKET_FILTER };
  const ad = { marketAnswers: [] }; const g = { inGame: true, demo: false, status: 'online', adapter: ad, data: { itemPrices: new Map() } };
  const lw = (n, from) => Array.from({ length: n }, (_, i) => ({ itemId: `ring_t10^ins_last_word|atk:8:31#u${from + i}`, price: from + i, qty: 1 }));
  let asked = 0;
  Object.assign(HUB, { games: new Map([[1, g]]), MARKET_FILTER: {}, sleep: async () => {},
    sendInput: async (id, m) => { asked++; const at = Date.now() + 1;
      if (asked === 1) ad.marketAnswers.push({ off: 0, total: 9279, at, listings: [...lw(2, 900000), ...Array.from({ length: 98 }, (_, i) => ({ itemId: `belt_t10#x${i}`, price: 5, qty: 1 }))] }); // someone else's page first
      ad.marketAnswers.push({ off: m.off, total: 150, at: at + 1, listings: m.off === 0 ? lw(100, 5555) : lw(50, 900000) }); return true; } });
  try {
    const r = await HUB.priceMark('last word');
    assert.strictEqual(r.all.n, 150); assert.strictEqual(r.all.low, 5555, 'the real cheapest page is read');
  } finally { Object.assign(HUB, keep); }
});
t('16 Dec live market: realistic asks from real sales, troll sales / listings cut, thin markets not listed', () => {
  const { marketQuote } = require('../src/game-adapter');
  const now = 1797408363536; const D = 864e5;
  // boots_t10 Epic/Rare as the market showed it 16 Dec: 17 sales from 20,375 to 300,000,000, listed only at 38M-300M (1.8.3 asked 40M)
  const units = [195000, 195000, 300000000, 109688, 195000, 70000, 195000, 70000, 160000000, 52500, 300000000, 24375999, 24375, 24375, 20375, 90000000, 70000000];
  const boots = marketQuote({ sales: units.map((u, i) => ({ t: now - (13 - i * 0.75) * D, unit: u })), listed: [38e6, 40e6, 40e6, 40e6, 40e6, 40e6, 3e8] }, now);
  assert.ok(boots.ask < 1000000 && boots.ask > 20000, `boots ask ${boots.ask}: never the 38M-300M troll prices`);
  assert.strictEqual(boots.sellable, false, 'and 10 of 17 sales 3x away from the median: no price there, not listed at all');
  assert.strictEqual(boots.lowest, 0, 'listings 3x over the real price are ignored');
  // a necklace that sells at 150k while one is listed at 217k and the rest at 2.17M
  const neck = marketQuote({ sales: [1, 2, 3, 4, 5].map((i) => ({ t: now - i * D, unit: 150000 })), listed: [217537, 2170000, 2170000] }, now);
  assert.deepStrictEqual([neck.fair, neck.ask, neck.sellable], [150000, 150000, true]);
  // sells at 400k, one listed at 380k: 1% under it so it sells first
  const under = marketQuote({ sales: [1, 2, 3].map((i) => ({ t: now - i * D, unit: 400000 })), listed: [380000] }, now);
  assert.strictEqual(under.ask, 376200);
  // leather_t12 Magic: "sold" at 100M x3 while listed at 471,912 -> the sales were not the market: not listed
  const leather = marketQuote({ sales: [35e6, 1e8, 1e8, 1e8, 2270000, 1970000].map((u, i) => ({ t: now - (i + 1) * D, unit: u })), listed: [471912, 28e6] }, now);
  assert.strictEqual(leather.sellable, false, leather.why);
  // ring_t10 Rare live: 40 sales in 7 days at 200k, one listed at 100k - a busy market takes that one first, then ours: 1% under it
  const ring = marketQuote({ sales: Array.from({ length: 40 }, (_, i) => ({ t: now - (i % 6 + 0.5) * D, unit: 200000 })), listed: [100000, 9e5] }, now);
  assert.deepStrictEqual([ring.sellable, ring.ask], [true, 99000]);
  // a herd charm nobody ever bought (1.8.3 listed it at 18.6M) / one lone sale / nothing for 7 days
  assert.strictEqual(marketQuote({ sales: [], listed: [] }, now).sellable, false);
  assert.strictEqual(marketQuote({ sales: [{ t: now - D, unit: 18600000 }], listed: [] }, now).sellable, false);
  assert.strictEqual(marketQuote({ sales: [{ t: now - 9 * D, unit: 500000 }, { t: now - 10 * D, unit: 500000 }], listed: [] }, now).sellable, false);
  // the board's 7-day series alone (before the guide answers): one 90M day does not move a 20k-195k market
  const ser = marketQuote({ series: [{ t: now - D, avg: 24375, min: 24375, max: 24375, vol: 1 }, { t: now - 2 * D, avg: 90000000, min: 90000000, max: 90000000, vol: 1 }, { t: now - 3 * D, avg: 60000, min: 20000, max: 100000, vol: 3 }], listed: [38e6] }, now);
  assert.ok(ser.fair < 200000 && ser.ask === ser.fair, `series fair ${ser.fair}: one 90M day out of five is cut`);
  // the real board answer of 16 Dec (6 sales in 7 days: 24M, 24k, 24k, 20k, 90M, 70M) is never a 37M listing
  const board = marketQuote({ series: [24375999, 24375, 24375, 20375, 90000000, 70000000].map((u, i) => ({ t: now - (6 - i) * D, avg: u, min: u, max: u, vol: 1 })), listed: [38e6, 40e6] }, now);
  assert.strictEqual(board.sellable, false);
  const g2 = { data: { itemPrices: new Map([['boots_t10|epic#b', { price: 70000000, basis: 'last', last: 70000000, low: 38000000, q: { ...board, sellable: true } }]]) } };
  const keepG = { baseOf: HUB.baseOf, rarityOf: HUB.rarityOf, isTidebound: HUB.isTidebound, store: HUB.store };
  Object.assign(HUB, { baseOf: (x) => String(x).split(/[|#]/)[0], rarityOf: () => 'epic', isTidebound: () => false, store: { data: { settings: {} } } });
  try { assert.notStrictEqual(HUB.guardRules(g2, 'boots_t10|epic#b').action, 'list', 'a board-only quote never lists (the sales guide must answer)'); } finally { Object.assign(HUB, keepG); }
  // no quote: never a single high sale
  assert.strictEqual(HUB.listPrice({ last: 40000000, low: 2000000 }), 2000000);
  assert.strictEqual(HUB.listPrice({ last: 45000, low: 900000 }), 45000);
  assert.strictEqual(HUB.listPrice({ last: 40000000, low: 2000000, q: { ask: 150000, fair: 150000 } }), 150000);
});
t('16 Dec log: AUTO Gathering counts as activity (no AUTO off/on, no page reload)', async () => {
  const keep = { liveUi: HUB.liveUi, gameCommand: HUB.gameCommand, isFieldMap: HUB.isFieldMap, mapOf: HUB.mapOf, driverOf: HUB.driverOf };
  const g = { inGame: true, demo: false, status: 'online', alerts: new Set(), data: { stats: {}, log() {} }, lastCastAt: Date.now() - 20 * 60000, lastGatherAt: Date.now() - 30000, inGameAt: 1 };
  assert.ok(Date.now() - HUB.lastAction(g) < 60000, 'gathering a minute ago = active');
  const cmds = []; Object.assign(HUB, { liveUi: async () => ({ auto: true, mode: 'fish' }), gameCommand: async (id, c) => { cmds.push(c); return { ok: true }; }, isFieldMap: () => true, mapOf: () => 'howling_steppes', driverOf: () => null });
  try {
    g.lastGatherAt = Date.now() - 20 * 60000; // a long wait for a bite on Fishing
    await HUB.stuckCheck(1, g);
    assert.deepStrictEqual(cmds, [], 'Fishing waiting for a bite is left alone');
  } finally { Object.assign(HUB, keep); }
});
t('loot filter: Normal / Magic gear switched off in the game, only when one is still picked up', () => {
  assert.strictEqual(HUB.lootNeedsOff({ saved: true, off: [['normal', 'magic']] }), false);
  assert.strictEqual(HUB.lootNeedsOff({ saved: true, off: [['magic']] }), true, 'Normal still picked up');
  assert.strictEqual(HUB.lootNeedsOff({ saved: false }), true, "the game's defaults pick up everything");
  assert.strictEqual(HUB.lootNeedsOff(null), false, 'page not readable: do nothing');
  assert.strictEqual(HUB.lootNeedsOn({ saved: true, off: [['normal', 'magic', 'mat']] }), true, '1.8.3 switched them off: back on');
  assert.strictEqual(HUB.lootNeedsOn({ saved: true, off: [['mat']] }), false, 'only Normal / Magic are ever touched');
  assert.strictEqual(HUB.lootNeedsOn({ saved: false }), false, "the game's defaults pick up everything");
});
t('market upkeep: sale Gold collected, an own listing unsold after 24 h taken down, the player\'s own listings never touched', async () => {
  const keep = { isPremium: HUB.isPremium, sendInput: HUB.sendInput, sleep: HUB.sleep, priceGear: HUB.priceGear, account: HUB.account, farmDirty: HUB.farmDirty, log: HUB.log, store: HUB.store };
  const acct = { bdListed: ['mine1', 'mine2'] }; const sent = [];
  const now = Date.now(); const day = 25 * 3600000;
  const g = { adapter: { inv: new Map() }, bagBusy: false, data: { stats: { silver: 1000 }, log() {}, itemPrices: new Map([['axe_t12|epic#mine1', { low: 4000000, last: 5000000, at: now }], ['bow_t12|epic#mine2', { low: 9000000, at: now }], ['ring_t10|rare#player', { low: 1, at: now }]]) } };
  const board = { list: [{ id: 1, itemId: 'axe_t12|epic#mine1', qty: 1, price: 6000000, at: now - day }, { id: 2, itemId: 'bow_t12|epic#mine2', qty: 1, price: 9000000, at: now - day }, { id: 3, itemId: 'ring_t10|rare#player', qty: 1, price: 900000, at: now - day }], pending: 250000, soldToday: 1 };
  keep.baseOf = HUB.baseOf; keep.pretty = HUB.pretty; keep.rarityOf = HUB.rarityOf;
  Object.assign(HUB, { baseOf: (x) => String(x).split(/[|#]/)[0], rarityOf: (x) => (/\|epic/.test(x) ? 'epic' : 'rare'), pretty: (x) => x, isPremium: () => true, sleep: async () => {}, priceGear: async () => 0, account: () => acct, farmDirty: () => {}, log: { info() {}, warn() {} }, store: { data: { settings: { autoList: true }, bagLedger: {} }, save() {} },
    sendInput: async (id, m) => { sent.push(m); if (m.type === 'marketQuery') g.myListings = { ...board, at: Date.now() }; if (m.type === 'marketCancel') g.adapter.inv.set(board.list.find(x=>x.id===m.id).itemId,1); if (m.type === 'marketCollect') { g.data.stats.silver += 250000; board.pending = 0; } return true; } });
  try {
    const r = await HUB.marketUpkeep(1, g);
    assert.strictEqual(r.collected, 250000);
    assert.deepStrictEqual(sent.filter((m) => m.type === 'marketCancel').map((m) => m.id), [1, 2], 'every own listing unsold for 24 h comes back; the ring is the player\'s own: never touched');
    const L = HUB.bagLedger(1); assert.strictEqual(L.soldGold, 250000); assert.strictEqual(L.relisted, 2);
    assert.deepStrictEqual(Object.keys(HUB.store.data.marketMiss).sort(), ['axe_t12|epic', 'bow_t12|epic'], 'kinds that came back unsold are remembered');
  } finally { Object.assign(HUB, keep); }
});
t('bag ledger: salvage Gold / Essences / kits measured from the bag, listing fee 1% (min 100)', async () => {
  const keep = { store: HUB.store, runCommand: HUB.runCommand, sleep: HUB.sleep, guardRules: HUB.guardRules, salvageCandidates: HUB.salvageCandidates, guardDoneToday: HUB.guardDoneToday, farmDirty: HUB.farmDirty };
  assert.deepStrictEqual([HUB.listingFee(5000), HUB.listingFee(2000000)], [100, 20000]);
  const inv = new Map([['boots_t4#a', 1], ['essence_luk', 1]]);
  const g = { inGame:true, status:'online', adapter: { inv, locks: new Set(), bound: new Set() }, data: { stats: { silver: 100 } } };
  Object.assign(HUB, { store: { data: { settings: {}, bagLedger: {} }, save() {} }, sleep: async () => {}, farmDirty: () => {}, guardDoneToday: () => ({ salvaged: [] }), guardRules: () => ({ action: 'salvage', why: ['x'] }),
    salvageCandidates: () => [{ id: 'boots_t4#a', qty: 1, label: 'boots', why: ['x'] }],
    runCommand: async () => { inv.delete('boots_t4#a'); inv.set('essence_luk', 2); inv.set('repair_kit', 1); g.data.stats.silver += 57; return { ok: true }; } });
  try {
    await HUB.bagRun.__salvage(1, g, 40);
    const L = HUB.bagLedger(1);
    assert.deepStrictEqual([L.salvN, L.salvGold, L.ess, L.kits], [1, 57, { essence_luk: 1 }, 1]);
    assert.ok(/แยกชิ้น 1 ชิ้น ได้ 57 G \+ Essence 1/.test(HUB.ledgerText(L)), HUB.ledgerText(L));
  } finally { Object.assign(HUB, keep); }
});
t('gold trust: salvage Gold only when nothing else paid at the same time; else "not confirmed", never salvage income', async () => {
  const keep = { store: HUB.store, runCommand: HUB.runCommand, sleep: HUB.sleep, guardRules: HUB.guardRules, salvageCandidates: HUB.salvageCandidates, guardDoneToday: HUB.guardDoneToday, farmDirty: HUB.farmDirty, earn: HUB.earn };
  const inv = new Map([['boots_t4#a', 1]]);
  const g = { inGame:true, status:'online', adapter: { inv, locks: new Set(), bound: new Set() }, data: { stats: { silver: 100 } } };
  const got = []; HUB.earn = (gg, src, n) => { got.push([src, n]); if (src === 'kill' || src === 'npc') gg.earnSeq = (gg.earnSeq || 0) + 1; };
  Object.assign(HUB, { store: { data: { settings: {}, bagLedger: {} }, save() {} }, sleep: async () => {}, farmDirty: () => {}, guardDoneToday: () => ({ salvaged: [] }), guardRules: () => ({ action: 'salvage', why: ['x'] }),
    salvageCandidates: () => [...inv.keys()].map((id) => ({ id, qty: 1, label: id, why: ['x'] })),
    runCommand: async () => { inv.clear(); g.data.stats.silver += 57; HUB.earn(g, 'kill', 900); g.data.stats.silver += 900; return { ok: true }; } }); // a kill paid while salvaging
  try {
    await HUB.bagRun.__salvage(7, g, 40);
    assert.strictEqual(HUB.bagLedger(7).salvGold, 0, 'the mixed change is not salvage income');
    assert.deepStrictEqual(got, [['kill', 900], ['unconfirmed', 957]]);
  } finally { Object.assign(HUB, keep); }
});
t('gold trust: market Gold counts only when the market itself shows it collected; pending alone is not income; a retry is not counted twice', async () => {
  const keep = { sendInput: HUB.sendInput, sleep: HUB.sleep, MARKET_FILTER: HUB.MARKET_FILTER };
  const g = { data: { stats: { silver: 0 } } }; let pending = 250000; let answer = true; let collectWorks = true;
  Object.assign(HUB, { sleep: async () => {}, MARKET_FILTER: {},
    sendInput: async (id, m) => { if (m.type === 'marketCollect' && collectWorks) { g.data.stats.silver += pending; pending = 0; } if (m.type === 'marketQuery' && answer) g.myListings = { list: [], pending, at: Date.now() }; return true; } });
  try {
    assert.deepStrictEqual(await HUB.marketCollectConfirmed(1, g), { confirmed: 250000, unconfirmed: 0 });
    assert.deepStrictEqual(await HUB.marketCollectConfirmed(1, g), { confirmed: 0, unconfirmed: 0 }, 'retry: already collected, nothing counted again');
    pending = 80000; collectWorks = false;
    assert.deepStrictEqual(await HUB.marketCollectConfirmed(1, g), { confirmed: 0, unconfirmed: 80000 }, 'the market still holds it: pending is not income');
    collectWorks = true; let n = 0; HUB.sendInput = async (id, m) => { if (m.type === 'marketCollect') pending = 0; if (m.type === 'marketQuery' && n++ === 0) g.myListings = { list: [], pending, at: Date.now() }; return true; };
    assert.deepStrictEqual(await HUB.marketCollectConfirmed(1, g), { confirmed: 0, unconfirmed: 80000 }, 'no answer after the collect: not confirmed');
  } finally { Object.assign(HUB, keep); }
});
t('recall: every listing back to the bag, only after "yes"; salvage gate refuses Tidebound / Inscription / Rare', async () => {
  const keep = { isPremium: HUB.isPremium, sendInput: HUB.sendInput, sleep: HUB.sleep, log: HUB.log, pretty: HUB.pretty, baseOf: HUB.baseOf };
  const sent = []; const g = { data: { stats: {} } };
  Object.assign(HUB, { isPremium: () => true, sleep: async () => {}, log: { info() {}, warn() {} }, pretty: (x) => x, baseOf: (x) => String(x).split('#')[0],
    sendInput: async (id, m) => { sent.push(m); if (m.type === 'marketQuery') g.myListings = { at: Date.now(), list: [{ id: 5, itemId: 'boots_t10!set_a#u', qty: 1, price: 40000000 }, { id: 6, itemId: 'bow_t10_tide^ins_b#v', qty: 1, price: 200000 }] }; return true; } });
  try {
    const look = await HUB.marketRecall(1, g, false); assert.strictEqual(look.n, 2); assert.ok(!sent.some((m) => m.type === 'marketCancel'), 'a look only');
    const r = await HUB.marketRecall(1, g, true); assert.deepStrictEqual(sent.filter((m) => m.type === 'marketCancel').map((m) => m.id), [5, 6]); assert.strictEqual(r.n, 2);
  } finally { Object.assign(HUB, keep); }
  assert.deepStrictEqual(['sword_t3#a', 'staff_t3|a:1:2#m', 'shield_t10_tide#t', 'bow_t10^ins_x#i', 'boots_t10!set_a#s', 'axe_t12|atk:1,str:1,dex:1,vit:1#e', 'robe_t4~1#q', 'sword_t4+3#r'].map(HUB.safeToSalvage), [true, true, false, false, false, true, false, false]);
});
t('market watch: "below" fires on the cheapest listing, "above" on what really sells (the quote), never on one troll sale', () => {
  const keep = { store: HUB.store, notify: HUB.notify, pushState: HUB.pushState };
  const sent = []; HUB.notify = (a, k, m) => sent.push(m); HUB.pushState = () => {};
  HUB.store = { data: { settings: {}, marketWatch: [{ itemId: 'gem#x', key: 'gem|epic', name: 'Gem', below: 900, above: 5000 }] }, save() {} };
  try {
    HUB.marketWatchSeen({ type: 'market', id: 'gem#x', key: 'gem|epic', low: 1000, last: 90000, stock: 3, vol7: 4, q: { fair: 1200, ask: 1100, sellable: true } });
    assert.strictEqual(sent.length, 0, 'one 90,000 sale against a 1,200 median: no "above" alert');
    const v = HUB.marketLive.get('gem|epic'); assert.deepStrictEqual([v.fair, v.ask, v.sellable], [1200, 1100, true]);
    HUB.marketWatchSeen({ type: 'market', id: 'gem#x', key: 'gem|epic', low: 850, last: 1000, q: { fair: 6000, ask: 5900, sellable: true } });
    assert.strictEqual(sent.length, 2); assert.ok(/ถูกสุด 850/.test(sent[0])); assert.ok(/ขายได้จริง 6,000/.test(sent[1]));
    assert.strictEqual(HUB.marketLive.get('gem|epic').stock, 3, 'an answer without stock keeps the last known stock');
  } finally { Object.assign(HUB, keep); HUB.marketLive.delete('gem|epic'); }
});
t('market bot: one sell-guide answer prices every piece of that kind + grade in every bag; a fresh kind is not asked again', () => {
  const keep = { games: HUB.games, baseOf: HUB.baseOf, rarityOf: HUB.rarityOf };
  HUB.baseOf = (id) => String(id).split(/[|#+^*~@$&!%]/)[0]; HUB.rarityOf = (id) => ['normal', 'magic', 'magic', 'rare', 'epic'][Math.min(4, ((/\|([^#]*)/.exec(id) || [])[1] || '').split(',').filter(Boolean).length)];
  const mk = (ids) => { const got = new Map(); return { adapter: { inv: new Map(ids.map((x) => [x, 1])) }, data: { ingest: (ev) => got.set(ev.id, ev), got } }; };
  const epic = 'ring_t10|a:1:1,b:1:1,c:1:1,d:1:1'; const g1 = mk([`${epic}#1`, 'ring_t10|a:1:1#2']); const g2 = mk([`${epic.replace('a:1:1', 'z:9:9')}#3`]);
  HUB.games = new Map([[1, g1], [2, g2]]);
  try {
    const ev = { type: 'market', id: `${epic}#1`, q: { src: 'sales', fair: 250000, ask: 245000, sellable: true }, t: Date.now() };
    assert.strictEqual(HUB.marketShare(ev), 1, 'the other Epic ring (another account, other affixes) gets it');
    assert.ok(g2.data.got.has(`${epic.replace('a:1:1', 'z:9:9')}#3`)); assert.ok(!g1.data.got.has('ring_t10|a:1:1#2'), 'a Magic ring is another price');
    assert.strictEqual(HUB.marketShare({ ...ev, q: { src: 'board', fair: 1 } }), 0, 'a board answer (grade not certain) is not shared');
    assert.strictEqual(HUB.marketServe(`${epic}#9`), true, 'fresh answer for this kind + grade: no new ask');
    assert.strictEqual(HUB.marketServe('ring_t10|a:1:1#2'), false, 'Magic never asked: ask');
    assert.strictEqual(HUB.marketServe('ring_t10|a:1:1#7'), true, 'the Magic ask is on its way: not sent twice');
    assert.strictEqual(HUB.marketServe('potion'), false, 'non-gear: asked as before');
  } finally { Object.assign(HUB, keep); }
});
t('program reviewer: the player\'s rules are checked on every outgoing message, whatever module sent it', () => {
  const keep = { games: HUB.games, baseOf: HUB.baseOf, notify: HUB.notify, log: HUB.log };
  HUB.baseOf = (id) => String(id).split(/[|#+^*~@$&!%]/)[0]; HUB.notify = () => {}; HUB.log = { ...HUB.log, warn() {}, info() {}, dir: () => require('os').tmpdir() };
  const g = { adapter: { locks: new Set(['bow_t9#L']), inv: new Map([['bow_t9#L', 1], ['sword_t9#a', 1], ['ring_t9^ins_x#i', 1]]) }, data: { itemPrices: new Map([['sword_t9#a', { q: { src: 'sales', fair: 100000 } }]]), stats: {} } };
  HUB.games = new Map([[7, g]]);
  try {
    const no = (o) => assert.strictEqual(HUB.auditCheck(7, o).ok, false, JSON.stringify(o)); const yes = (o) => assert.strictEqual(HUB.auditCheck(7, o).ok, true, JSON.stringify(o));
    for (const type of ['gemexTrade', 'bmBuy', 'petBuy', 'passBuyTier', 'marketBuy', 'candyBuy', 'winterBuy']) no({ type }); // diamond spenders (game code)
    no({ type: 'lockItem', itemId: 'bow_t9#L', locked: false }); yes({ type: 'lockItem', itemId: 'sword_t9#a', locked: true });
    no({ type: 'salvage', itemId: 'bow_t9#L' }); no({ type: 'sell', itemId: 'bow_t9#L', qty: 1 }); no({ type: 'marketList', itemId: 'bow_t9#L', qty: 1, price: 999 });
    no({ type: 'salvage', itemId: 'ring_t9^ins_x#i' }); no({ type: 'marketList', itemId: 'ring_t9^ins_x#i', qty: 1, price: 1e9 });
    no({ type: 'marketList', itemId: 'sword_t9#a', qty: 1, price: 40000 }); yes({ type: 'marketList', itemId: 'sword_t9#a', qty: 1, price: 95000 });
    yes({ type: 'salvage', itemId: 'sword_t9#a' }); yes({ type: 'marketItem', itemId: 'x' }); yes({ type: 'sell', itemId: 'drop_x', qty: 5 });
    assert.strictEqual(HUB.auditGate(7, { type: 'gemexTrade' }), false);
    for (let n = 0; n < 40; n++) assert.strictEqual(HUB.auditGate(7, { type: 'marketList', itemId: 'sword_t9#a', qty: 1, price: 95000 }), true);
    assert.strictEqual(HUB.auditGate(7, { type: 'marketList', itemId: 'sword_t9#a', qty: 1, price: 95000 }), false, 'a runaway listing loop is stopped');
    const a = HUB.auditToday(); assert.ok(a.blocked.length >= 2); assert.strictEqual(a.done.marketList, 40); assert.ok(/กันไว้/.test(HUB.auditText()));
  } finally { Object.assign(HUB, keep); }
});
t('market bot switched off in the 🤖 panel: no ask, no listing', async () => {
  const keep = { store: HUB.store, openGames: HUB.openGames, requestPrice: HUB.requestPrice, listNow: HUB.listNow };
  let calls = 0; HUB.store = { data: { settings: { marketBot: false } } }; HUB.openGames = () => { calls++; return []; };
  HUB.requestPrice = async () => { calls++; }; HUB.listNow = async () => { calls++; };
  try { await HUB.marketBotTick(); assert.strictEqual(calls, 0); } finally { Object.assign(HUB, keep); }
});
t('listings check: each listing judged on its kind\'s real sales; what will not sell is listed again at the market price', async () => {
  const D = 864e5; const now = Date.now(); const S = (n, unit, every = D / 2) => Array.from({ length: n }, (_, i) => ({ t: now - 3600000 - i * every, unit }));
  const ring = { sales: S(28, 250000), listed: [247394, 249000, 260000, 2473940], cap: 0, at: now }; // ~2 a day, ours is 249000
  const v = (l, gd, own = true) => HUB.listingVerdict({ id: 1, qty: 1, at: now - 3600000, ...l }, gd, own, now);
  const a = v({ price: 249000 }, ring); assert.strictEqual(a.verdict, 'sell', a.why); assert.strictEqual(a.ahead, 1, 'ours is not counted in the queue');
  const dear = v({ price: 600000, itemId: 'x' }, { ...ring, listed: [...ring.listed, 600000] }); assert.strictEqual(dear.verdict, 'no'); assert.ok(/แพงกว่า/.test(dear.why), dear.why);
  const dead = v({ price: 200000 }, { sales: S(4, 200000, D).map((x) => ({ ...x, t: x.t - 8 * D })), listed: [200000] }); assert.strictEqual(dead.verdict, 'no'); assert.ok(/7 วัน/.test(dead.why), dead.why);
  const boots = v({ price: 200000 }, { sales: [{ t: now - D, unit: 500000000 }], listed: [200000, 632550, 1925220] }); assert.strictEqual(boots.verdict, 'no', 'one odd sale is no market');
  const queue = v({ price: 250000 }, { sales: S(7, 250000, D), listed: [240000, 241000, 242000, 243000, 244000, 250000] }); assert.strictEqual(queue.verdict, 'no', '5 ahead at 1 a day: longer than the 24 h our listing has'); assert.ok(/ประกาศเหลือ/.test(queue.why));
  const queueP = v({ price: 250000, at: now }, { sales: S(14, 250000, D / 2), listed: [240000, 241000, 242000, 250000] }, false); assert.strictEqual(queueP.verdict, 'slow', `${queueP.why}: the player's own lives 3 days`);
  // the run: what will not sell is taken down and listed again at the market's price, the player's own too; no real market: taken down
  const keep = { games: HUB.games, sendInput: HUB.sendInput, sleep: HUB.sleep, isOwnListing: HUB.isOwnListing, isPremium: HUB.isPremium, store: HUB.store, pretty: HUB.pretty, baseOf: HUB.baseOf, rarityOf: HUB.rarityOf, marketMiss: HUB.marketMiss, notify: HUB.notify, gameCommand: HUB.gameCommand, isKept: HUB.isKept, bagLedger: HUB.bagLedger, atWindow: HUB.atWindow };
  const sent = []; const missed = []; const listed = [];
  const RID = 'ring_t10|a:1:1,b:1:1,c:1:1,d:1:1';
  const DEAD = 'boots_t10|a:1:1'; const MARK = 'ring_t10+15|a:1:1';
  const inv = new Map();
  const g = { adapter: { marketGuides: new Map(), inv }, data: { stats: { name: 'T' }, log() {} },
    myListings: { at: now, list: [{ id: 1, itemId: `${RID}#own1`, qty: 1, price: 2490000, at: now - 3600000 }, { id: 2, itemId: `${RID}#own2`, qty: 1, price: 9000000, at: now - 3600000 },
      { id: 3, itemId: `${RID}#me3`, qty: 1, price: 9000000, at: now - 3600000 }, { id: 4, itemId: `${RID}#own4`, qty: 1, price: 9000000, at: now - 60000 },
      { id: 5, itemId: `${DEAD}#me5`, qty: 1, price: 40000000, at: now - 3600000 }, { id: 6, itemId: `${DEAD}#own6`, qty: 1, price: 40000000, at: now - 3600000 },
      { id: 7, itemId: `${MARK}#me7`, qty: 1, price: 90000000, at: now - 3600000 }] } };
  const guideFor = (x) => (String(x).startsWith('boots') ? { sales: [], listed: [40000000, 40000000, 1000000], at: Date.now() } : {
    ...ring, sales: S(28, 2500000), listed: [...ring.listed.map((price) => price * 10), 9000000, 9000000, 9000000, 90000000], at: Date.now()
  });
  Object.assign(HUB, { games: new Map([[1, g]]), sleep: async () => {}, isPremium: () => true, isOwnListing: (i, x) => /#own/.test(x), store: { data: { settings: {} }, save() {} },
    pretty: (x) => x, baseOf: (x) => String(x).split(/[|#+]/)[0], rarityOf: () => 'epic', marketMiss: (x) => missed.push(x), notify: () => {}, isKept: () => false, atWindow: () => false,
    bagLedger: () => ({ fees: 0 }), gameCommand: async (i, cmd, arg) => { listed.push({ cmd, ...arg }); inv.delete(arg.itemId); return { ok: true }; },
    sendInput: async (i, m) => {
      sent.push(m);
      if (m.type === 'marketGuide') g.adapter.marketGuides.set(m.itemId, guideFor(m.itemId));
      if (m.type === 'marketCancel') { const l = g.myListings.list.find((x) => x.id === m.id); if (l) inv.set(l.itemId, l.qty); }
      return true;
    } });
  try {
    const c = await HUB.listingCheck(1, g);
    assert.strictEqual(sent.filter((m) => m.type === 'marketGuide').length, 2, 'one ask per kind + grade, not one per listing');
    assert.deepStrictEqual(sent.filter((m) => m.type === 'marketCancel').map((m) => m.id).sort(), [2, 6], 'BinderDash\'s own, over 30 minutes old, will not sell, no mark (the player\'s own are never touched, 2.1.9)');
    assert.deepStrictEqual(listed.map((x) => x.itemId).sort(), [`${RID}#own2`], 'a real market: listed again at once');
    for (const x of listed) { assert.strictEqual(x.cmd, 'marketList'); assert.ok(x.unitPrice >= 1750000 && x.unitPrice < 2500000, `expected the current market price, got ${x.unitPrice}`); }
    assert.deepStrictEqual(missed, [`${DEAD}#own6`], 'BinderDash\'s own with no market: down, the kind rests');
    assert.ok(!sent.some((m) => m.type === 'marketCancel' && m.id === 7), 'a +15 piece is never touched');
    assert.strictEqual(c.repriced, 1); assert.strictEqual(c.taken, 1); assert.strictEqual(c.sell, 1);
    assert.ok(!sent.some((m) => m.type === 'marketCancel' && [3, 5].includes(m.id)), 'the player\'s own listings are never taken down or repriced');
    assert.ok(/ตั้งราคาใหม่ 1/.test(HUB.listingLine(g)));
    // the same pieces are not repriced again within 6 h
    sent.length = 0; listed.length = 0; await HUB.listingCheck(1, g);
    assert.strictEqual(listed.length, 0, 'not twice in 6 h');
    // switched off: the player's own are only reported
    g.repricedAt.clear(); sent.length = 0; HUB.store.data.settings.autoReprice = false; await HUB.listingCheck(1, g);
    assert.deepStrictEqual(sent.filter((m) => m.type === 'marketCancel').map((m) => m.id).sort(), [2, 6], 'reprice off: BinderDash\'s own only');
    g.repricedAt.clear(); sent.length = 0; HUB.store.data.settings.autoList = false; await HUB.listingCheck(1, g); assert.strictEqual(sent.filter((m) => m.type === 'marketCancel').length, 0, 'listing off: judged only');
  } finally { Object.assign(HUB, keep); }
});
t('watcher: looks at the market every 5 minutes, says a sale and an undercut; the player talks to the program in plain words', async () => {
  const keep = { store: HUB.store, openGames: HUB.openGames, isPremium: HUB.isPremium, listingCheckNow: HUB.listingCheckNow, sleep: HUB.sleep, remoteCommand: HUB.remoteCommand, account: HUB.account, mapOf: HUB.mapOf, listCandidates: HUB.listCandidates };
  const now = Date.now(); const row = (id, verdict, extra = {}) => ({ id, label: `L${id}`, rarity: 'epic', unit: 1000, qty: 1, verdict, why: 'w', own: true, ...extra });
  const g = { inGame: true, status: 'online', data: { stats: { name: 'W' } }, myListings: { soldToday: 3, list: [] }, listingCheck: { at: now - 6 * 60000, rows: [row(1, 'sell'), row(2, 'sell'), row(3, 'sell')] } };
  let looks = 0;
  Object.assign(HUB, { store: { data: { settings: {} } }, openGames: () => [[1, g]], isPremium: () => true, sleep: async () => {}, account: () => ({}), mapOf: () => 'f', listCandidates: () => [],
    listingCheckNow: async () => { looks++; g.myListings = { soldToday: 4, list: [] }; g.listingCheck = { at: Date.now(), used: 2, max: 40, rows: [row(2, 'no'), row(3, 'sell')] }; return { ok: true, check: g.listingCheck }; } });
  try {
    await HUB.watcherTick(); assert.strictEqual(looks, 1);
    const said = HUB.botTimeline(10).map((x) => x.text).join('\n');
    assert.ok(/L1 .*ขายได้แล้ว/.test(said), said); assert.ok(/L2 .*เปลี่ยนจาก "ขายออก" เป็น "ไม่ออก"/.test(said), said); assert.ok(!/L3/.test(said), 'unchanged: quiet');
    await HUB.watcherTick(); assert.strictEqual(looks, 1, 'looked at a moment ago: not again for 5 minutes');
    g.listingCheck.at = 0; HUB.store.data.settings.watcher = false; await HUB.watcherTick(); assert.strictEqual(looks, 1, 'switched off');
    HUB.store.data.settings.watcher = true; g.win = { isDestroyed: () => false, isFocused: () => true }; g.handsAt = Date.now(); await HUB.watcherTick(); assert.strictEqual(looks, 2, 'the board is a query over the wire: looked at even with the player at the game'); delete g.win;
    let asked = ''; HUB.remoteCommand = async (t) => { asked = t; return { text: 'ราคา: 1,000 G' }; };
    assert.strictEqual(await HUB.botAsk('ราคา แหวน'), 'ราคา: 1,000 G'); assert.strictEqual(asked, 'ราคา แหวน');
    const tl = HUB.botTimeline(2); assert.strictEqual(tl[0].who, 'app'); assert.strictEqual(tl[1].who, 'you');
  } finally { Object.assign(HUB, keep); }
});
t('watcher watches the game like a person: says trouble once, says when it is fixed, notifies only what needs a person and stays', () => {
  const keep = { mapOf: HUB.mapOf, isFieldMap: HUB.isFieldMap, driverOf: HUB.driverOf, mapName: HUB.mapName, notify: HUB.notify, account: HUB.account, inRaid: HUB.inRaid };
  const told = []; let map = 'field_a';
  Object.assign(HUB, { mapOf: () => map, isFieldMap: (m) => m.startsWith('field'), driverOf: () => null, mapName: (m) => m, notify: (i, k, t) => told.push(t), account: () => ({}), inRaid: () => false });
  const g = { inGame: true, status: 'online', alerts: new Set(), alertTexts: new Map(), data: { stats: { name: 'E', auto: true, weightPct: 40 } } };
  try {
    const t0 = Date.now(); const said = () => HUB.botTimeline(20).filter((x) => x.acc === 9).map((x) => x.text);
    HUB.watchLook(9, g, t0); assert.strictEqual(said().length, 0, 'all fine: quiet');
    g.data.stats.auto = false; HUB.watchLook(9, g, t0 + 60000); assert.ok(/AUTO ปิดอยู่/.test(said()[0]), said()[0]);
    HUB.watchLook(9, g, t0 + 120000); assert.strictEqual(said().length, 1, 'still off: not said again');
    g.data.stats.auto = true; HUB.watchLook(9, g, t0 + 180000); assert.ok(/กลับมาปกติ/.test(said()[0]), said()[0]);
    // the human check: a person only; notified at once
    g.humanCheck = true; HUB.watchLook(9, g, t0 + 240000); assert.ok(/ต้องให้คนตอบเอง/.test(said()[0])); assert.strictEqual(told.length, 1); assert.ok(/ต้องการคนดู/.test(told[0]));
    HUB.watchLook(9, g, t0 + 240000 + 6 * 60000); assert.strictEqual(told.length, 1);
    HUB.watchLook(9, g, t0 + 240000 + 8 * 60000); assert.strictEqual(told.length, 1, 'not every minute');
    g.humanCheck = false;
    // off the farm map: the program never walks - over 10 minutes is a person's
    map = 'town'; HUB.watchLook(9, g, t0 + 20 * 60000); const sc = HUB.watchScreen(9, g, t0 + 31 * 60000);
    assert.strictEqual(sc.find((x) => x.key === 'place').level, 'need'); assert.ok(/ไม่เดินให้/.test(sc.find((x) => x.key === 'place').text));
    g.status = 'disconnected'; assert.strictEqual(HUB.watchScreen(9, g).find((x) => x.key === 'conn').level, 'warn');
    assert.ok(/ผู้เฝ้าจอ/.test(HUB.watcherScreenText ? 'ผู้เฝ้าจอ' : ''));
  } finally { Object.assign(HUB, keep); }
});
t('character keeper: learns the usual kill rate per map, kicks AUTO only when far under it, never while still learning', async () => {
  const keep = { store: HUB.store, mapOf: HUB.mapOf, isFieldMap: HUB.isFieldMap, driverOf: HUB.driverOf, liveUi: HUB.liveUi, gameCommand: HUB.gameCommand, setAuto: HUB.setAuto, sleep: HUB.sleep, notify: HUB.notify, lastAction: HUB.lastAction, mapName: HUB.mapName, log: HUB.log };
  const m = Math.floor(Date.now() / 60000);
  HUB.store = { data: { farm: { '3:field_a': Array.from({ length: 40 }, (_, i) => [m - i, 50, 1000, 900, 8]), '3:field_b': Array.from({ length: 5 }, (_, i) => [m - i, 50, 1, 1, 3]) }, settings: {} } };
  const sent = []; Object.assign(HUB, { isFieldMap: () => true, driverOf: () => null, liveUi: async () => ({ auto: true }), gameCommand: async (i, c) => sent.push(c), setAuto: async () => sent.push('on'), sleep: async () => {}, notify: () => {}, lastAction: () => Date.now(), mapName: (x) => x, log: { ...HUB.log, info() {}, warn() {} } });
  try {
    const L = HUB.keeperLearned(3); assert.deepStrictEqual(L.maps.field_a, { kpm: 8, minutes: 40 }); assert.strictEqual(L.home, 'field_a');
    let map = 'field_a'; HUB.mapOf = () => map;
    const g = { inGame: true, status: 'online', inGameAt: Date.now() - 3600000, alerts: new Set(), data: { stats: { name: 'T' }, log() {} }, killTimes: [] };
    for (let i = 0; i < 70; i++) g.killTimes.push(Date.now() - i * 8000); // ~7.5 a minute: normal
    await HUB.keeperCheck(3, g); assert.strictEqual(g.keeper.state, 'ok'); assert.strictEqual(sent.length, 0);
    g.keeper.mapSince = Date.now() - 3600000; g.killTimes = [Date.now() - 1000, Date.now() - 2000]; // 2 in 10 minutes
    await HUB.keeperCheck(3, g); assert.deepStrictEqual(sent, ['auto', 'on'], 'AUTO off / on'); assert.strictEqual(g.keeper.fixes.length, 1);
    await HUB.keeperCheck(3, g); assert.strictEqual(sent.length, 2, 'not kicked again within 30 minutes');
    { const lu = HUB.liveUi; HUB.liveUi = async () => ({ auto: true, mode: 'fish' }); g.keeper.kickedAt = 0; g.kickAt = 0; sent.length = 0;
      await HUB.keeperCheck(3, g); HUB.liveUi = lu; assert.strictEqual(sent.length, 0, 'fishing on a farm map: no kill is normal'); assert.ok(/ตกปลา/.test(g.keeper.note)); sent.push('x', 'y'); }
    map = 'field_b'; sent.length = 0; await HUB.keeperCheck(3, g); assert.strictEqual(g.keeper.state, 'learn'); assert.strictEqual(sent.length, 0, 'a map it has not learned yet: hands off');
    g.data.stats.dead = true; g.keeper.deadSince = Date.now() - 120000; let resp = 0; const rc = HUB.runCommand; HUB.runCommand = async (i, c) => { if (c === 'respawn') resp++; return { ok: true }; };
    await HUB.keeperCheck(3, g); HUB.runCommand = rc; assert.strictEqual(resp, 1, 'dead over a minute: respawn');
    // the 🤖 panel switches: respawn off -> no respawn; the whole keeper off -> hands off, said so
    HUB.runCommand = async (i, c) => { if (c === 'respawn') resp++; return { ok: true }; }; g.keeper.respawnAt = 0;
    HUB.store.data.settings.keeperRespawn = false; await HUB.keeperCheck(3, g); assert.strictEqual(resp, 1, 'respawn switched off');
    HUB.store.data.settings.keeper = false; g.data.stats.dead = false; await HUB.keeperCheck(3, g); HUB.runCommand = rc;
    assert.strictEqual(g.keeper.state, 'off'); assert.strictEqual(resp, 1);
    const kp = { openGames: HUB.openGames, account: HUB.account, mapName: HUB.mapName, isPremium: HUB.isPremium, marketBotStats: HUB.marketBotStats };
    Object.assign(HUB, { openGames: () => [[3, g]], account: () => ({ name: 'A' }), mapName: (x) => `M:${x}`, isPremium: () => true });
    try {
      const info = HUB.botsInfo();
      assert.strictEqual(info.switches.keeper, false); assert.strictEqual(info.switches.marketBot, true); assert.strictEqual(info.switches.keeperRespawn, false);
      assert.strictEqual(info.chars[0].name, 'T'); assert.strictEqual(info.chars[0].state, 'off'); assert.ok(info.chars[0].fixes.some((f) => f.what === 'respawn'));
      assert.ok(info.market && typeof info.market.asked === 'number' && Array.isArray(info.market.events)); assert.ok(info.audit && Array.isArray(info.audit.findings));
    } finally { Object.assign(HUB, kp); }
  } finally { Object.assign(HUB, keep); }
});
t('sure to sell: listed only when it goes within a day; a kind that came back unsold rests 7 days', () => {
  const D = 864e5; const now = Date.now(); const S = (n, unit, every = D / 2) => Array.from({ length: n }, (_, i) => ({ t: now - 3600000 - i * every, unit }));
  const live = HUB_Q({ sales: S(28, 250000), listed: [247394, 260000, 2473940] }); // ring_t10 Epic, 16 Dec: ~2 a day
  assert.strictEqual(live.sure, true, live.sureWhy); assert.strictEqual(live.ask, 244920); assert.strictEqual(live.ahead, 0);
  const slow = HUB_Q({ sales: S(2, 500000, 2 * D), listed: [] }); assert.strictEqual(slow.sure, false); assert.ok(/7 วันขายแค่ 2/.test(slow.sureWhy), slow.sureWhy);
  const stale = HUB_Q({ sales: S(5, 500000, 0.3 * D).map((x) => ({ ...x, t: x.t - 3 * D })), listed: [] }); assert.strictEqual(stale.sure, false); assert.ok(/ไม่มีคนซื้อมา/.test(stale.sureWhy), stale.sureWhy);
  const dump = HUB_Q({ sales: S(28, 250000), listed: [150000] }); assert.strictEqual(dump.sure, false, 'someone sells far cheaper: the price is falling');
  const crowd = HUB_Q({ sales: S(4, 250000, 1.5 * D), listed: [240000, 241000, 242000, 243000] }); assert.strictEqual(crowd.sure, false); assert.ok(/วันกว่าจะขายออก/.test(crowd.sureWhy) || /ขายช้า/.test(crowd.sureWhy), crowd.sureWhy);
  const keep = { store: HUB.store, baseOf: HUB.baseOf, rarityOf: HUB.rarityOf, pretty: HUB.pretty };
  HUB.baseOf = (id) => String(id).split(/[|#]/)[0]; HUB.rarityOf = () => 'epic'; HUB.pretty = (x) => x; HUB.store = { data: { settings: {} }, save() {} };
  try {
    const popular = HUB_Q({ sales: S(28, 2500000), listed: [2473940, 2600000, 24739400] });
    const slowHigh = HUB_Q({ sales: S(2, 5000000, 2 * D), listed: [] });
    const g = { data: { itemPrices: new Map([
      ['ring_t10|e#1', { price: 2500000, basis: 'last', last: 2500000, low: 2473940, q: popular }],
      ['ring_t10|e#2', { price: 2500000, basis: 'last', last: 2500000, q: popular }],
      ['neck_t10|e#3', { price: 5000000, basis: 'last', last: 5000000, q: slowHigh }]
    ]) } };
    for (const p of g.data.itemPrices.values()) p.at = Date.now();
    assert.strictEqual(HUB.guardRules(g, 'ring_t10|e#1').action, 'list');
    assert.strictEqual(HUB.guardRules(g, 'neck_t10|e#3').action, 'list', 'verified high price qualifies on its own');
    HUB.marketMiss('ring_t10|e#1'); assert.strictEqual(HUB.guardRules(g, 'ring_t10|e#2').action, 'wait', 'the same kind just came back unsold');
    const kind = Object.keys(HUB.store.data.marketMiss)[0];
    HUB.store.data.marketMiss[kind] = Date.now() - 7 * D - 1;
    assert.strictEqual(HUB.guardRules(g, 'ring_t10|e#2').action, 'list', 'listing becomes eligible after seven days');
  } finally { Object.assign(HUB, keep); }
});
t('16 Dec live: a Normal boot "sold" once at 500M is worth its cheapest listing; 400M listings are stopped and an own one taken down', () => {
  const q = HUB_Q({ sales: [{ t: Date.now() - 864e5, unit: 5e8 }], listed: [200000, 632550, 1925220] });
  assert.deepStrictEqual([q.fair, q.ask, q.thin, q.sure], [200000, 198000, true, false]);
  { const k0 = { store: HUB.store, baseOf: HUB.baseOf, rarityOf: HUB.rarityOf }; Object.assign(HUB, { store: { data: { settings: {} } }, baseOf: (x) => String(x).split(/[|#]/)[0], rarityOf: () => 'normal' });
    const v = HUB.guardRules({ data: { itemPrices: new Map([['boots_t10#n', { at: Date.now(), price: 5e8, basis: 'last', last: 5e8, low: 200000, q }]]) } }, 'boots_t10#n');
    Object.assign(HUB, k0); assert.strictEqual(v.action, 'salvage', 'one contradicted sale: no market, salvaged (not kept forever)'); assert.ok(/500,000,000/.test(v.why[0]), v.why[0]); }
  const keep = { games: HUB.games, baseOf: HUB.baseOf, notify: HUB.notify, log: HUB.log, isOwnListing: HUB.isOwnListing, sendInput: HUB.sendInput, openGames: HUB.openGames, account: HUB.account };
  const sent = [];
  const g = { inGame: true, adapter: { locks: new Set(), inv: new Map([['boots_t10#n', 1]]) }, data: { stats: { name: 'T' }, itemPrices: new Map([['boots_t10#n', { low: 200000, q }], ['boots_t10#own', { low: 200000, q }], ['boots_t10#his', { low: 200000, q }]]) },
    myListings: { list: [{ id: 11, itemId: 'boots_t10#own', qty: 1, price: 4e8 }, { id: 12, itemId: 'boots_t10#his', qty: 1, price: 4e8 }] } };
  Object.assign(HUB, { games: new Map([[5, g]]), openGames: () => [[5, g]], baseOf: (x) => String(x).split(/[|#]/)[0], notify() {}, log: { ...HUB.log, warn() {}, info() {}, dir: () => require('os').tmpdir() }, isOwnListing: (id, x) => /#own/.test(x), sendInput: async (id, m) => sent.push(m), account: () => ({}) });
  try {
    const r = HUB.auditCheck(5, { type: 'marketList', itemId: 'boots_t10#n', qty: 1, price: 4e8 }); assert.strictEqual(r.ok, false); assert.ok(/สูงเกิน 3 เท่า/.test(r.why), r.why);
    assert.strictEqual(HUB.auditCheck(5, { type: 'marketList', itemId: 'boots_t10#n', qty: 1, price: 198000 }).ok, true);
    HUB.auditReviewTick();
    assert.deepStrictEqual(sent.filter((m) => m.type === 'marketCancel').map((m) => m.id), [11], 'only the listing BinderDash made comes down; the player\'s own is only reported');
    assert.ok(HUB.auditToday().findings.some((f) => /โปรแกรมลงไว้เอง/.test(f.text)) && HUB.auditToday().findings.some((f) => /ไม่แตะ/.test(f.text)));
  } finally { Object.assign(HUB, keep); }
});
t('by name: salvage only what was named and is plain, never locked / marked / kept; the keep list stops sale and salvage', async () => {
  const keep = { store: HUB.store, games: HUB.games, gameCommand: HUB.gameCommand, sleep: HUB.sleep, driverOf: HUB.driverOf, guardDoneToday: HUB.guardDoneToday, log: HUB.log };
  const inv = new Map([['ring_t3#a', 1], ['ring_t3|rare#b', 1], ['ring_t3^ins_x#c', 1], ['ring_t3#d', 1], ['boots_t3#e', 1], ['drop_slime_gel', 5]]);
  const g = { inGame: true, demo: false, status: 'online', adapter: { inv, locks: new Set(['ring_t3#d']) }, data: { stats: {} } };
  const sent = [];
  Object.assign(HUB, { store: { data: { settings: {} }, save() {} }, games: new Map([[1, g]]), gameCommand: async (i, c, a) => { sent.push(a.itemIds); for (const x of a.itemIds) inv.delete(x); return { ok: true }; }, sleep: async () => {}, driverOf: () => null, guardDoneToday: () => ({ salvaged: [] }), log: { ...HUB.log, info() {} } });
  try {
    const f = HUB.findByName(g, 'แหวนเหล็ก');
    assert.deepStrictEqual(f.ok.map((x) => x.id).sort(), ['ring_t3#a', 'ring_t3|rare#b']);
    assert.deepStrictEqual(f.no.map((x) => x.id).sort(), ['ring_t3#d', 'ring_t3^ins_x#c'], 'locked and Inscription: never');
    HUB.keepAdd('ring_t3|rare'); assert.ok(HUB.isKept('ring_t3|rare#b')); assert.ok(!HUB.isKept('ring_t3#a'));
    const r = await HUB.salvageByName(1, 'แหวนเหล็ก'); assert.strictEqual(r.done, 1); assert.deepStrictEqual(sent, [['ring_t3#a']]);
    assert.ok(inv.has('boots_t3#e'), 'other names untouched');
    HUB.keepAdd('slime'); assert.deepStrictEqual(HUB.junkStacks(g), [], 'a kept drop is not sold');
    assert.ok(HUB.keepDel('slime')); assert.strictEqual(HUB.junkStacks(g).length, 1);
  } finally { Object.assign(HUB, keep); }
});
t('assistant (in the program, no AI service): polite requests, questions from live data, small talk, "A แล้ว B", did-you-mean', async () => {
  // polite words out, the order stays
  const P = HUB.politeStrip;
  assert.strictEqual(P('ช่วยเปิดออโต้ทุกจอหน่อยได้ไหมครับ'), 'เปิดออโต้ทุกจอ');
  assert.strictEqual(P('รบกวนรับของให้หน่อยนะคะ'), 'รับของ');
  assert.strictEqual(P('เงียบ 30 นาที'), 'เงียบ 30 นาที', 'words ending in ที stay');
  assert.strictEqual(P('ช่วยเหลือ'), 'ช่วยเหลือ');
  // questions from the live data
  const keep = { store: HUB.store, rt: HUB.rt, mapName: HUB.mapName, mapOf: HUB.mapOf, accountsIn: HUB.accountsIn };
  const mk = (name, hr, extra = {}) => ({ inGame: true, data: { stats: { name, level: 50, auto: true, silver: 1000, weightPct: 40, ...extra }, rates: () => ({ incomePerHour: hr, expPerHour: hr * 2 }) } });
  const games = { 1: mk('Aa', 50000), 2: mk('Bb', 90000, { dead: true }), 3: mk('Cc', 10000, { auto: false, weightPct: 95 }) };
  Object.assign(HUB, { store: { data: { accounts: [{ id: 1, name: 'a' }, { id: 2, name: 'b' }, { id: 3, name: 'c' }], settings: {} } }, rt: (id) => games[id], mapName: () => 'ทุ่ง', mapOf: () => 'm', accountsIn: () => '' });
  try {
    const R = HUB.assistantReply;
    assert.ok(/ได้เยอะสุด: Bb/.test(R('ตัวไหนได้เงินเยอะสุด')), R('ตัวไหนได้เงินเยอะสุด'));
    assert.ok(/ได้น้อยสุด: Cc/.test(R('ตัวไหนได้เงินน้อยสุด')));
    assert.ok(/ตายอยู่ 1 ตัว: Bb/.test(R('ตัวไหนตาย')));
    assert.ok(/AUTO ปิดอยู่ 1 ตัว: Cc/.test(R('ตัวไหนปิดออโต้')));
    assert.ok(/เกือบเต็ม 1/.test(R('กระเป๋าเต็มไหม')));
    assert.ok(/รวม 3\.0k/.test(R('เงินเหลือเท่าไหร่')));
    assert.ok(/ออน 3 ตัว/.test(R('ออนอยู่กี่ตัว')));
    assert.ok(/ตอนนี้/.test(R('กี่โมงแล้ว')));
    // small talk
    assert.ok(/ออน 3 ตัว/.test(R('สวัสดีครับ')));
    assert.ok(R('ขอบคุณ')); assert.ok(R('เล่ามุก')); assert.ok(/ฝันดี/.test(R('ไปนอนแล้ว')));
    assert.ok(/ผู้ช่วยของ BinderDash/.test(R('นายเป็นใคร')));
    // orders are not swallowed by the small talk / questions
    assert.strictEqual(R('เปิดออโต้ทุกจอ'), null); assert.strictEqual(R('ย่อยแหวนเหล็กทุกตัว'), null);
  } finally { Object.assign(HUB, keep); }
  // "A แล้ว B" and did-you-mean
  assert.deepStrictEqual(HUB.assistantSplit('เปิดออโต้ทุกจอ แล้วรับของ'), ['เปิดออโต้ทุกจอ', 'รับของ']);
  assert.strictEqual(HUB.assistantSplit('จอ 1 และ 3'), null, 'และ between account numbers is not two orders');
  assert.strictEqual(HUB.assistantGuess('เกิดใหมทุกจ'), 'เกิดใหม่ทุกจอ');
  assert.strictEqual(HUB.assistantGuess('ฟหกดเ'), null);
});
Promise.all(pending).then(() => console.log(`feature tests passed (${n})`)).catch((e) => { console.error(e); process.exit(1); });
