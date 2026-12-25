'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const HUB = require('../src/core/hub');
const { baseOf, rarityOf } = require('../src/game-adapter');
const { MOBS } = require('../src/mob-table');
for (const name of ['commands', 'guard', 'market-listings', 'bag', 'boss-loot']) {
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
    account: () => account, games: new Map([[1, game]]), rt: () => game,
    baseOf, rarityOf, pretty: id => id, isPremium: () => true,
    sleep: async () => {}, priceGear: async () => {}, pushState() {}, log: { info() {} },
    guardDoneToday: () => ({ salvaged: [] }),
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
  return sent;
}

test('cheap Mini Boss and expensive Elite or World Boss drops remain untouched', async t => {
  const findRole = role => Object.keys(MOBS).find(id => MOBS[id][0] === role);
  const mini = 'axe_t12#mini';
  const elite = 'axe_t12#elite';
  const world = 'axe_t12#world';
  const sent = simulate(t, new Map([
    [mini, freshQuote(50000)],
    [elite, freshQuote(2000000)],
    [world, freshQuote(2000000)],
  ]), {
    '#mini': findRole('mini-boss'), '#elite': findRole('elite'), '#world': 'world boss',
  });
  await HUB.bagRun(1, 'auto');
  assert.deepEqual(sent, []);
});

test('automatic sale requires both the real value and the listing price to exceed 1M', async t => {
  const sent = simulate(t, new Map([
    ['axe_t12#boundary', freshQuote(1000000)],
    ['axe_t12#below', freshQuote(1200000, 999999)],
    ['axe_t12#above', freshQuote(1000001)],
  ]));
  await HUB.bagRun(1, 'auto');
  assert.deepEqual(sent.filter(message => message.type === 'marketList').map(message => message.itemId), ['axe_t12#above']);
});
