'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const HUB = require('../src/core/hub');
const { MOBS } = require('../src/mob-table');
require('../src/features/farm-plan');

const minute = 60000;
const [first, second] = Object.keys(MOBS).filter(id => MOBS[id][0] === 'mini-boss');

function setup(t) {
  let now = 1798347243000;
  t.mock.method(Date, 'now', () => now);
  const game = { inGame: true, status: 'online', map: 'farm', data: { stats: { name: 'Farmer' } } };
  const spot = { map: 'farm', x: 12, y: 22, auto: true };
  const account = { farmPlans: { Farmer: { bosses: [first, second], hunt: true } } };
  const calls = [];
  const board = new Map();
  const mocks = {
    games: new Map([[1, game]]), bosses: { field: board },
    account: () => account, tripReady: () => ({ g: game }), farmSpot: () => spot,
    mapOf: g => g.map, mapInfo: map => ({ id: map, kind: 'field' }),
    mapName: map => map, pretty: id => id, driverOf: () => null, atWindow: () => false,
    liveUi: async () => ({ auto: true }), mobFilterRestore: async () => {},
    goToMap: async (_, g, map) => { g.map = map; calls.push(['go', map]); },
    walkToSpot: async (_, _g, map, point) => calls.push(['spot', map, point.x, point.y]),
    setFarmRange: async () => 0,
    setAuto: async (_, on) => { calls.push(['auto', on]); return true; },
    pushState() {}, store: { save() {} }, log: { info() {}, warn() {} },
  };
  const old = Object.fromEntries(Object.keys(mocks).map(key => [key, HUB[key]]));
  Object.assign(HUB, mocks);
  t.after(() => Object.assign(HUB, old));
  return {
    game, calls,
    advance: ms => { now += ms; },
    schedule(mob, map, delay, age = 0) {
      board.set(mob + '@' + map, { mobType: mob, map, until: now + delay, seenAt: now - age });
    },
    async start() {
      const result = await HUB.farmPlanStart(1);
      assert.equal(result.ok, true);
      await result.done;
    },
  };
}

test('leaves at the three-minute lead, chains a second selected boss, then restores the exact farm spot', async t => {
  const s = setup(t);
  s.schedule(first, 'first-map', 3 * minute + 1000);
  s.schedule(second, 'second-map', 5 * minute);
  await s.start();
  assert.deepEqual(s.calls, []);
  s.advance(1000);
  await HUB.farmPlanTick();
  assert.deepEqual(s.calls.slice(), [['go', 'first-map'], ['auto', true]]);
  s.advance(3 * minute);
  s.schedule(second, 'second-map', 2 * minute);
  await HUB.farmPlanOnKill(1, s.game, { mob: first, t: Date.now() });
  assert.deepEqual(s.calls.slice(-2), [['go', 'second-map'], ['auto', true]]);
  s.advance(2 * minute);
  await HUB.farmPlanOnKill(1, s.game, { mob: second, t: Date.now() });
  assert.deepEqual(s.calls.slice(-4), [['auto', false], ['go', 'farm'], ['spot', 'farm', 12, 22], ['auto', true]]);
  assert.equal(s.calls.filter(call => call[0] === 'go').length, 3);
});

test('a stale board does not send a farm account away', async t => {
  const s = setup(t);
  s.schedule(first, 'first-map', minute, 4 * minute);
  await s.start();
  assert.deepEqual(s.calls, []);
});

test('a delayed kill from before departure cannot complete the current boss round', async t => {
  const s = setup(t);
  s.schedule(first, 'first-map', 2 * minute);
  await s.start();
  await HUB.farmPlanOnKill(1, s.game, { mob: first, t: Date.now() - minute });
  assert.deepEqual(s.calls, [['go', 'first-map'], ['auto', true]]);
});

test('checking two boss rows quickly keeps both selections', async () => {
  let saved = [];
  const context = vm.createContext({
    selected: 1,
    dash: { invoke: async (_type, _id, _action, patch) => { saved = Array.from(patch.bosses); return { ok: true }; } },
    el: (tag, attrs, ...content) => ({ tag, attrs, content }),
  });
  const script = fs.readFileSync(path.join(__dirname, '../src/dashboard/plan.js'), 'utf8');
  vm.runInContext(script, context);
  vm.runInContext('loadPlan = async () => {}', context);
  const rows = vm.runInContext("planQueue({ plan: { bosses: [] }, bosses: [{mob:'a', state:'up'}, {mob:'b', state:'up'}] })", context);
  const boxes = Array.from(rows).filter(row => row.tag === 'div').map(row => row.content[0].content[0]);
  for (const box of boxes) box.attrs.onchange({ target: { checked: true } });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(saved, ['a', 'b']);
});
