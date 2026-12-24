'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const HUB = require('../src/core/hub');
const { baseOf, rarityOf } = require('../src/game-adapter');
require('../src/features/commands');
require('../src/features/guard');
require('../src/features/market-listings');
require('../src/features/bag');

test('stale last-sale evidence protects valuable gear without a full sales guide', () => {
  const itemId = 'axe_t12|rare#valuable';
  const worthlessId = 'axe_t12|rare#worthless';
  const now = Date.now();
  const expiredWait = { since: now - 25 * 3600000, seen: now };
  Object.assign(HUB, {
    baseOf,
    rarityOf,
    store: {
      data: {
        settings: { listMin: 1000000, waitMaxHours: 24 },
        waitSince: { ['1:' + itemId]: { ...expiredWait }, ['1:' + worthlessId]: { ...expiredWait } },
      },
      save() {},
    },
  });
  const game = {
    accId: 1,
    data: {
      stats: { weightPct: 91 },
      itemPrices: new Map([[itemId, { basis: 'last', price: 5000000, at: now - 31 * 60000 }]]),
    },
  };
  assert.equal(HUB.guardRules(game, worthlessId).action, 'salvage');
  assert.equal(HUB.guardRules(game, itemId).action, 'wait');
});

test('salvage checks the continuation guard before sending the next item', async () => {
  const first = 'ring_t1#a';
  const second = 'ring_t1#b';
  const sent = [];
  const game = {
    inGame: true,
    win: { isDestroyed: () => false },
    adapter: { inv: new Map([[first, 1], [second, 1]]), bound: new Set(), locks: new Set() },
    humanCheck: false,
  };
  Object.assign(HUB, {
    rt: () => game,
    sendInput: async (_, message) => {
      sent.push(message.itemId);
      return true;
    },
    sleep: async () => { game.humanCheck = true; },
  });
  const result = await HUB.runCommand(1, 'salvage', { itemIds: [first, second] }, () => !game.humanCheck);
  assert.deepEqual(sent, [first]);
  assert.deepEqual(result.sent, [first]);
});

test('a ready listing frees space while a different market quote is delayed', async () => {
  const ready = 'axe_t12|rare#ready';
  const waiting = 'robe_t12|epic#waiting';
  const inv = new Map([[ready, 1], [waiting, 1]]);
  const game = {
    accId: 1,
    inGame: true,
    status: 'online',
    adapter: { inv, bound: new Set(), locks: new Set() },
    myListings: { list: [] },
    data: {
      stats: { weightPct: 91 },
      itemPrices: new Map([[ready, {
        at: Date.now(),
        q: { src: 'sales', fair: 5000000, ask: 4950000, sold14: 6, sure: true },
      }]]),
      log() {},
    },
  };
  let finishQuote;
  const delayedQuote = new Promise(resolve => { finishQuote = resolve; });
  const marketCommands = [];
  Object.assign(HUB, {
    games: new Map([[1, game]]),
    store: { data: { settings: {}, accounts: [] }, save() {} },
    account: () => null,
    baseOf,
    rarityOf,
    pretty: id => id,
    isPremium: () => true,
    log: { info() {} },
    pushState() {},
    sleep: async () => {},
    priceGear: async (_, ids) => { if (ids.includes(waiting)) await delayedQuote; },
    gameCommand: async (_, command, { itemId }) => {
      marketCommands.push([command, itemId]);
      inv.delete(itemId);
      return { ok: true };
    },
  });
  const run = HUB.bagRun(1);
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(marketCommands.slice(), [['marketList', ready]]);
    assert.ok(inv.has(waiting));
  } finally {
    finishQuote();
    await run;
  }
});
