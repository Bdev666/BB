'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const HUB = require('../src/core/hub');
const { baseOf, rarityOf } = require('../src/game-adapter');
require('../src/features/commands');
require('../src/features/guard');
require('../src/features/market-listings');
require('../src/features/bag');
require('../src/features/market-bot');

const second = 1000;
const minute = 60 * second;
const settle = () => new Promise(resolve => setImmediate(resolve));
const board = size => Array.from({ length: size }, (_, id) => ({ id }));
const quote = () => ({
  at: Date.now(),
  q: { src: 'sales', fair: 5000000, ask: 4950000, sold14: 12, sure: true },
});

function setup(t) {
  let now = 1700000000000;
  const timers = [];
  t.mock.method(Date, 'now', () => now);
  t.mock.method(global, 'setTimeout', (fn, ms) => {
    const timer = { fn, due: now + ms };
    timers.push(timer);
    return timer;
  });
  async function advance(ms) {
    now += ms;
    const due = timers.filter(timer => timer.due <= now);
    for (const timer of due) {
      timers.splice(timers.indexOf(timer), 1);
      timer.fn();
      await settle();
    }
    await settle();
  }
  const commands = [];
  const notices = [];
  const warnings = [];
  const games = new Map();
  const accounts = [];
  const settings = {};
  const saved = { ...HUB };
  t.after(() => Object.assign(HUB, saved));
  Object.assign(HUB, {
    games,
    openGames: () => [...games],
    rt: id => games.get(id),
    account: id => accounts.find(account => account.id === id),
    store: { data: { settings, accounts }, save() {} },
    baseOf,
    rarityOf,
    pretty: id => id,
    isPremium: () => true,
    sleep: async () => {},
    priceGear: async () => {},
    setAuto: async (id, enabled) => { commands.push({ id, type: 'auto', enabled, at: now }); },
    guardDoneToday: () => ({ salvaged: [] }),
    pushState() {},
    log: { info() {}, warn(message) { warnings.push(message); } },
    notify: (id, kind, message) => notices.push({ id, kind, message, at: now }),
    bossHeld: (g, id) => g.protectedLoot.has(id),
    sendInput: async (id, { type, itemId }) => {
      commands.push({ id, type, itemId, at: now });
      remove(games.get(id), itemId);
      return true;
    },
    gameCommand: async (id, type, { itemId }) => {
      commands.push({ id, type, itemId, at: now });
      const g = games.get(id);
      if (g.myListings.list.length >= 40 || !g.adapter.inv.has(itemId)) return { ok: false };
      g.myListings.list.push({ itemId });
      remove(g, itemId);
      return { ok: true };
    },
  });
  function game(id, weight) {
    accounts.push({ id });
    const g = {
      accId: id, status: 'online', inGame: true, pending: [],
      win: { isDestroyed: () => false, isFocused: () => false },
      adapter: { inv: new Map(), locks: new Set(), bound: new Set() },
      data: { stats: { name: 'Farmer ' + id, weightPct: weight }, itemPrices: new Map(), log() {} },
      myListings: { list: [] }, protectedLoot: new Set(), weights: new Map(), peak: weight,
    };
    games.set(id, g);
    return g;
  }
  function remove(g, id) {
    g.data.stats.weightPct -= g.weights.get(id) || 0;
    g.adapter.inv.delete(id);
    g.weights.delete(id);
  }
  function drop(g, id, weight, count = 1) {
    const previous = g.data.stats.weightPct;
    g.adapter.inv.set(id, (g.adapter.inv.get(id) || 0) + count);
    g.weights.set(id, (g.weights.get(id) || 0) + weight);
    g.data.stats.weightPct += weight;
    g.peak = Math.max(g.peak, g.data.stats.weightPct);
    return HUB.bagOnWeight(g.accId, g, previous);
  }
  return { game, drop, advance, commands, notices, warnings, settings };
}

test('three accounts keep space for eight virtual hours of drops', async t => {
  const { game, drop, advance, commands, warnings } = setup(t);
  const slow = game(1, 75);
  const full = game(2, 78);
  const normal = game(3, 56);
  const unpriced = 'robe_t12|epic#slow';
  const waiting = 'axe_t12|rare#ready';
  const heldLoot = 'ring_t12|rare#boss';
  normal.protectedLoot.add(heldLoot);
  await drop(normal, heldLoot, 1);
  full.myListings.list = board(40);
  full.data.itemPrices.set(waiting, quote());
  await drop(slow, unpriced, 3);
  let reply;
  const slowReply = new Promise(resolve => { reply = resolve; });
  const sendInput = HUB.sendInput;
  HUB.sendInput = async (id, message) => {
    if (id === 1 && message.type === 'sell') await slowReply;
    return sendInput(id, message);
  };
  const first = drop(slow, 'drop_fang', 3, 3);
  drop(full, waiting, 5);
  for (let elapsed = 0; elapsed < 8 * 60; elapsed++) {
    if (elapsed === 1) {
      assert.ok(slow.bagBusy, 'the slow account is waiting on a junk sale');
      assert.ok(commands.some(c => c.id === 3 && c.type === 'sell'), 'another account frees space while it waits');
      slow.data.itemPrices.set(unpriced, quote());
      reply();
      await first;
      HUB.onMyListings(2, board(39));
    }
    for (const g of [slow, full, normal]) drop(g, 'drop_fang', 3, 3);
    await advance(2 * second);
    await HUB.bagTick();
    await advance(58 * second);
  }
  const peaks = [slow, full, normal].map(g => g.peak);
  t.diagnostic('Maximum weight for accounts 1–3: ' + peaks.join('%, ') + '%');
  assert.ok(peaks.every(peak => peak < 100), 'no account reaches full weight');
  assert.ok(normal.adapter.inv.has(heldLoot), 'protected Boss gear stays in the bag');
  assert.ok(slow.adapter.inv.has(unpriced));
  assert.ok(full.adapter.inv.has(waiting));
  assert.equal(commands.filter(c => ['marketList', 'marketCancel', 'salvage'].includes(c.type)).length, 0);
  assert.deepEqual(warnings, []);
});

test('opening a market slot leaves eligible equipment in the bag', async t => {
  const { game, drop, advance, commands } = setup(t);
  const g = game(1, 79);
  const itemId = 'axe_t12|rare#wake';
  g.myListings.list = board(40);
  g.data.itemPrices.set(itemId, quote());
  await drop(g, itemId, 3);
  assert.ok(g.bagUrgentAt > Date.now() + minute, 'the full board caused a cooldown');
  HUB.onMyListings(1, board(39));
  HUB.bagKickAll();
  HUB.bagKickAll();
  await advance(2 * second);
  assert.equal(commands.filter(c => c.type === 'marketList' && c.itemId === itemId).length, 0);
  assert.ok(g.adapter.inv.has(itemId));
});

test('a new sale guide does not consent to list an item', async t => {
  const { game, drop, advance, commands } = setup(t);
  const g = game(1, 79);
  const itemId = 'axe_t12|rare#new-guide';
  await drop(g, itemId, 3);
  assert.ok(g.bagUrgentAt > Date.now() + minute);
  g.data.itemPrices.set(itemId, quote());
  HUB.bagKickAll();
  await advance(2 * second);
  assert.equal(commands.filter(c => c.type === 'marketList' && c.itemId === itemId).length, 0);
  assert.ok(g.adapter.inv.has(itemId));
});

test('repeated market openings do not send listings during or after the debounce window', async t => {
  const { game, drop, advance, commands } = setup(t);
  const g = game(1, 79);
  g.myListings.list = board(40);
  for (const itemId of ['axe_t12|rare#one', 'axe_t12|rare#two']) {
    g.data.itemPrices.set(itemId, quote());
    await drop(g, itemId, 3);
  }
  HUB.onMyListings(1, board(39));
  await advance(2 * second);
  assert.equal(commands.filter(c => c.type === 'marketList').length, 0);
  HUB.onMyListings(1, board(39));
  await advance(30 * second);
  await advance(2 * second);
  assert.equal(commands.filter(c => c.type === 'marketList').length, 0);
  assert.equal(g.adapter.inv.size, 2);
});

test('steady weight growth qualifies for an early run, but a one-off jump does not', async t => {
  const { game, drop, advance, commands } = setup(t);
  const g = game(1, 70);
  g.bagNextAt = Date.now() + 4 * minute;
  for (let sample = 0; sample < 4; sample++) {
    if (sample) await advance(minute);
    await drop(g, 'drop_fang', 2, 2);
  }
  assert.equal(g.bagRising, true);
  assert.ok(commands.some(command => command.type === 'sell'));
  const previous = g.data.stats.weightPct;
  g.data.stats.weightPct = 96;
  await HUB.bagOnWeight(1, g, previous);
  assert.equal(g.bagRising, false);
});

test('protected loot stays and farming continues when the material vault is full', async t => {
  const { game, drop, advance, commands, notices, settings } = setup(t);
  const g = game(1, 79);
  const loot = 'axe_t12|rare#protected';
  g.protectedLoot.add(loot);
  settings.materialBank = true;
  g.adapter.inv.set('copper_ore', 10);
  HUB.materialBank = async (_id, account) => {
    account.sysBag = { ok: false, why: 'คลังเต็ม' };
  };
  await drop(g, loot, 17);
  await advance(3 * minute);
  await HUB.bagTick();
  assert.deepEqual(commands, [], 'nothing stops farming or moves the protected item');
  assert.ok(g.adapter.inv.has(loot));
  assert.equal(notices.length, 1);
  assert.match(notices[0].message, /Farmer 1.*คลังเต็ม.*ฟาร์มทำต่อ/);
});
