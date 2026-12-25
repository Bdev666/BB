'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const HUB = require('../src/core/hub');
require('../src/features/bag');

test('BinderDash leaves game loot settings alone when its loot filter is off', async t => {
  const mutations = [];
  const game = {
    inGame: true,
    status: 'online',
    win: {
      isDestroyed: () => false,
      isFocused: () => false,
      webContents: {
        executeJavaScript: async () => {
          mutations.push('change loot settings');
          return { ok: true, changed: ['normal', 'magic'] };
        },
      },
    },
    data: { log() {} },
  };
  const mocks = {
    store: { data: { settings: { bagAuto: false, lootGearOff: false } } },
    openGames: () => [[1, game]],
    pageRun: async () => ({ saved: true, off: [['normal', 'magic']] }),
    log: { info() {}, warn() {} },
  };
  const previous = Object.fromEntries(Object.keys(mocks).map(key => [key, HUB[key]]));
  Object.assign(HUB, mocks);
  t.after(() => Object.assign(HUB, previous));
  await HUB.lootTick();
  assert.deepEqual(mutations, []);
});
