'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const HUB = require('../src/core/hub');
const { baseOf, rarityOf } = require('../src/game-adapter');
const { MOBS } = require('../src/mob-table');
for (const name of ['commands', 'guard', 'market-listings', 'bag', 'boss-loot', 'market-bot', 'auditor']) {
  require('../src/features/' + name);
}

const freshQuote = (fair, ask = fair) => ({
  at: Date.now(), last: fair,
  q: { src: 'sales', fair, ask, sure: true, sold14: 20, sold7: 12 },
});

function simulate(t, prices, bossLoot = {}) {
  const account = { id: 1, bossLoot };
  const inv = new Map([...prices.keys()].map(id => [id, 1]));
  const game = {
    accId: 1, inGame: true, status: 'online',
    win: { isDestroyed: () => false, isFocused: () => false },
    adapter: { inv, locks: new Set(), bound: new Set() },
    data: { stats: { weightPct: 92 }, itemPrices: prices, log() {} },
    myListings: { list: [] },
  };
  const sent = [];
  const overrides = {
    store: { data: { accounts: [account], settings: { autoSalvage: true, autoList: true } }, save() {} },
    account: () => account, games: new Map([[1, game]]), rt: () => game, openGames: () => [[1, game]],
    baseOf, rarityOf, pretty: id => id, isPremium: () => true,
    sleep: async () => {}, priceGear: async () => {}, pushState() {}, log: { info() {} },
    guardDoneToday: () => ({ salvaged: [] }), notify() {},
    sendInput: async (_, message) => { sent.push(message); return true; },
    gameCommand: async (_, type, { itemId }) => {
      sent.push({ type, itemId });
      inv.delete(itemId);
      return { ok: true };
    },
  };
  const original = Object.fromEntries(Object.keys(overrides).map(key => [key, HUB[key]]));
  Object.assign(HUB, overrides);
  t.after(() => Object.assign(HUB, original));
  return { game, sent };
}

test('cheap Mini Boss and expensive Elite or World Boss drops remain untouched', async t => {
  const findRole = role => Object.keys(MOBS).find(id => MOBS[id][0] === role);
  const mini = 'axe_t12#mini';
  const elite = 'axe_t12#elite';
  const world = 'axe_t12#world';
  const { sent } = simulate(t, new Map([
    [mini, freshQuote(50000)],
    [elite, freshQuote(2000000)],
    [world, freshQuote(2000000)],
  ]), {
    '#mini': findRole('mini-boss'), '#elite': findRole('elite'), '#world': 'world boss',
  });
  await HUB.bagRun(1, 'auto');
  assert.deepEqual(sent, []);
});

test('the bag never lists or salvages gear with both legacy switches enabled', async t => {
  const cheap = freshQuote(50000);
  cheap.q.sure = false;
  const { sent } = simulate(t, new Map([
    ['axe_t12#cheap', cheap],
    ['axe_t12#valuable', freshQuote(2500000)],
  ]));
  await HUB.bagRun(1, 'auto');
  assert.deepEqual(sent.filter(message => ['marketList', 'salvage'].includes(message.type)), []);
});

test('the market bot never lists valuable gear on its own', async t => {
  const { sent } = simulate(t, new Map([['axe_t12#valuable', freshQuote(2500000)]]));
  await HUB.marketBotTick();
  assert.deepEqual(sent.filter(message => message.type === 'marketList'), []);
});

test('reviewing a held World Boss item cannot remove its market protection', t => {
  const item = 'axe_t12#world';
  simulate(t, new Map([[item, freshQuote(2500000)]]), { '#world': 'world boss' });
  const command = { type: 'marketList', itemId: item, qty: 1, unitPrice: 2500000 };
  const row = HUB.bossReview(1).rows.find(entry => entry.item === item);
  assert.ok(row);
  assert.equal(HUB.auditCheck(1, command).ok, false);
  HUB.bossReview(1, { item, qty: 1, token: row.token });
  assert.equal(HUB.auditCheck(1, command).ok, false);
});

test('manual salvage can send selected ordinary Normal and Magic without a market quote', async t => {
  const normal = 'axe_t12#normal';
  const magic = 'axe_t12|agi:8:14#magic';
  const { sent } = simulate(t, new Map([[normal, undefined], [magic, undefined]]));
  const result = await HUB.runCommand(1, 'salvage', { itemIds: [normal, magic] });
  assert.equal(result.ok, true);
  assert.deepEqual(sent.map(message => [message.type, message.itemId]), [['salvage', normal], ['salvage', magic]]);
});
