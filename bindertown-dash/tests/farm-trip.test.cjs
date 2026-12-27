'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const HUB = require('../src/core/hub');
require('../src/features/farm-trip');
HUB.telegram = { Remote: class {} };
require('../src/features/telegram-remote');

function farmAccount(t) {
  const calls = [];
  const account = { id: 1 };
  const game = {
    inGame: true, status: 'online', map: 'field',
    data: { stats: { name: 'Farmer' } },
    win: { isDestroyed: () => false },
  };
  const overrides = {
    games: new Map([[1, game]]), account: id => id === 1 ? account : null, rt: () => game,
    mapOf: g => g.map, mapName: id => id, bankTown: () => 'town',
    isFieldMap: map => map === 'field', isTown: map => map === 'town',
    liveUi: async () => ({ auto: true }),
    gamePosition: async () => ({ map: 'field', x: 12, y: 22 }),
    travelTo: async (_id, g, map) => { calls.push(['travel', map]); g.map = map; return { ok: true }; },
    walkToSpot: async (_id, _g, map, spot) => { calls.push(['arrive', map, spot.x, spot.y]); },
    setAuto: async (_id, on) => { calls.push(['auto', on]); return true; },
    materialBank: async () => { calls.push(['deposit']); return { ok: true, moved: 3, kinds: 1 }; },
    driverOf: g => g.manualTrip ? 'manual' : null, DRIVE_TH: { manual: 'เดินทาง' },
    atWindow: () => false, pushState() {}, store: { data: { accounts: [account] }, save() {} },
    log: { info() {} },
  };
  const old = Object.fromEntries(Object.keys(overrides).map(key => [key, HUB[key]]));
  Object.assign(HUB, overrides);
  t.after(() => Object.assign(HUB, old));
  return { calls, game, account };
}

test('town, deposit, and return run independently and resume AUTO after the exact spot', async t => {
  const { account, calls } = farmAccount(t);
  await (await HUB.tripToTown(1)).done;
  await (await HUB.depositRun(1, [{ key: 'iron_ore', qty: 3 }], 'Farmer')).done;
  await (await HUB.tripToFarm(1)).done;
  assert.deepEqual(calls, [
    ['travel', 'town'], ['deposit'], ['travel', 'field'], ['arrive', 'field', 12, 22], ['auto', true],
  ]);
  assert.equal(account.farmSpot.pending, false);
});

test('deposit cannot leave a farm if its return position could not be recorded', async t => {
  const { game, calls } = farmAccount(t);
  HUB.gamePosition = async () => null;
  const result = await HUB.depositRun(1, [{ key: 'iron_ore', qty: 3 }], 'Farmer');
  await result.done;
  assert.deepEqual(calls, []);
  assert.ok(result.ok === false || game.trip.ok === false);
});

test('Telegram AUTO off while already paused prevents AUTO resuming on a farm return', async t => {
  const { calls } = farmAccount(t);
  await (await HUB.tripToTown(1)).done;
  HUB.liveUi = async () => ({ auto: false });
  await HUB.remoteCommand('/auto off 1');
  await (await HUB.tripToFarm(1)).done;
  assert.deepEqual(calls, [['travel', 'town'], ['travel', 'field'], ['arrive', 'field', 12, 22]]);
});
