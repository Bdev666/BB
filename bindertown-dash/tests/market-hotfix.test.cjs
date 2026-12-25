'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const HUB = require('../src/core/hub');
const { baseOf, rarityOf } = require('../src/game-adapter');
for (const name of ['commands', 'guard', 'bag', 'market-listings', 'market-bot', 'listing-check', 'auditor']) {
  require('../src/features/' + name);
}

const itemId = 'axe_t12|rare#manual';
const listingId = 123;

function fixture(t, { legacy = false, returned = false } = {}) {
  const now = Date.now();
  const account = legacy ? { id: 1, bdListed: ['manual'], bdUnsold: [itemId] } : { id: 1 };
  const settings = legacy ? { autoList: true, autoReprice: true, autoSalvage: true, auditReview: true } : {};
  const game = {
    accId: 1, inGame: true, status: 'online',
    win: { isDestroyed: () => false, isFocused: () => false },
    adapter: {
      inv: new Map(returned ? [[itemId, 1]] : []),
      locks: new Set(), bound: new Set(),
      marketGuides: new Map([[itemId, { at: now, sales: [], listed: [1000000000] }]]),
    },
    data: {
      stats: { name: 'Test farmer', weightPct: 96 },
      itemPrices: new Map([[itemId, { at: now, q: { src: 'sales', fair: 1000000 } }]]),
      log() {},
    },
    myListings: {
      list: returned ? [] : [{ id: listingId, itemId, price: 1000000000, qty: 1, at: now - 25 * 3600000 }],
      at: now, pending: 0,
    },
  };
  const sent = [];
  const simulated = {
    games: new Map([[1, game]]),
    openGames: () => [[1, game]], account: () => account, rt: () => game,
    store: { data: { settings, accounts: [account] }, save() {} },
    baseOf, rarityOf, pretty: id => id,
    isPremium: () => true, sleep: async () => {}, priceGear: async () => {}, pushState() {}, notify() {},
    log: { info() {}, warn() {} }, guardDoneToday: () => ({ salvaged: [] }),
    sendInput: async (_id, message) => {
      sent.push(message);
      if (message.type === 'marketQuery') game.myListings.at = Date.now();
      return true;
    },
  };
  const previous = Object.fromEntries(Object.keys(simulated).map(key => [key, HUB[key]]));
  Object.assign(HUB, simulated);
  t.after(() => Object.assign(HUB, previous));
  return { game, sent };
}

test('listing check leaves a player listing untouched on default settings', async t => {
  const { game, sent } = fixture(t);
  await HUB.listingCheck(1, game, { ask: false });
  assert.equal(sent.filter(message => message.type === 'marketCancel').length, 0);
});

test('market upkeep leaves a manually relisted piece untouched with legacy history', async t => {
  const { game, sent } = fixture(t, { legacy: true });
  await HUB.marketUpkeep(1, game);
  assert.equal(sent.filter(message => message.type === 'marketCancel').length, 0);
});

test('program reviewer never cancels a high-priced player listing with legacy history', t => {
  const { sent } = fixture(t, { legacy: true });
  HUB.auditReviewTick();
  assert.equal(sent.filter(message => message.type === 'marketCancel').length, 0);
});

test('automatic bag work never salvages returned gear with an old unsold flag', async t => {
  const { game, sent } = fixture(t, { legacy: true, returned: true });
  await HUB.bagRun(1, 'auto');
  assert.equal(sent.filter(message => message.type === 'salvage').length, 0);
  assert.ok(game.adapter.inv.has(itemId));
});
