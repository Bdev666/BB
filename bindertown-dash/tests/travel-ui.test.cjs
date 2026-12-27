'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const vm = require('node:vm');
const HUB = require('../src/core/hub');
require('../src/features/commands');
require('../src/features/bounty');

function gamePage(t, elements, me = () => ({ hp: 0, state: 'dead' })) {
  const execute = code => vm.runInNewContext(code, {
    document: { getElementById: id => elements[id] || null },
    getComputedStyle: el => ({ display: el.hidden ? 'none' : 'block', visibility: 'visible' }),
    window: { __game: { me } },
  });
  const game = {
    inGame: true,
    win: { isDestroyed: () => false, webContents: { executeJavaScript: async code => execute(code) } },
    data: { stats: { dead: true } },
  };
  const changed = { rt: () => game, pageRun: async (_, code) => execute(code), mapName: id => id, sleep: async () => {}, log: { info() {} } };
  const previous = Object.fromEntries(Object.keys(changed).map(key => [key, HUB[key]]));
  Object.assign(HUB, changed);
  t.after(() => Object.assign(HUB, previous));
  return game;
}

test('a missing named respawn action cannot fall through to an unrelated first button', async t => {
  const clicks = [];
  const unrelated = { id: 'details', textContent: 'ดูรายละเอียด', click: () => clicks.push('details') };
  const town = { id: 'town', textContent: 'เกิดในเมือง', click: () => clicks.push('town') };
  gamePage(t, { deathoverlay: { querySelectorAll: () => [unrelated, town] } });
  await HUB.runCommand(1, 'respawn', { hereOnly: true });
  await HUB.runCommand(1, 'respawn', {});
  assert.ok(!clicks.includes('details'));
});

test('a paid warp dialog is not confirmed merely because its text contains the word free', async t => {
  const clicks = [];
  const game = gamePage(t, {
    buyconfirm: { style: {}, offsetParent: {}, innerText: 'วาร์ป ไม่ฟรี · 5,000 Gold' },
    bctitle: { textContent: 'วาร์ปไป Southvale Field?' },
    bcbody: { textContent: 'ค่าวาร์ป 5,000 Gold · ไม่ฟรี' },
    bcyes: { textContent: 'วาร์ป', click: () => clicks.push('paid warp') },
    bcno: { textContent: 'เดินไปเอง', click: () => clicks.push('walk') },
  });
  game.travelling = { map: 'Southvale Field' };
  await HUB.answerWarpBox(1, game);
  assert.deepEqual(clicks, ['walk']);
});

test('the selected free respawn is successful only after the character stands up', async t => {
  let alive = false;
  let presses = 0;
  gamePage(t, {
    deathoverlay: {},
    drespawnhere: { textContent: 'ฟรี', click: () => { presses++; alive = true; } },
  }, () => alive ? { hp: 100, state: 'idle' } : { hp: 0, state: 'dead' });
  const result = await HUB.runCommand(1, 'respawn', { choice: 'here' });
  assert.equal(result.ok, true);
  assert.equal(presses, 1);
});

test('a free warp is only accepted if the game dialog matches the active destination', async t => {
  const clicks = [];
  const title = { textContent: 'วาร์ปไป Westvale?' };
  const game = gamePage(t, {
    buyconfirm: { style: {}, offsetParent: {}, innerText: 'วาร์ปฟรี' },
    bctitle: title,
    bcbody: { textContent: 'ค่าวาร์ป ฟรี · Premium' },
    bcyes: { textContent: 'วาร์ป', click: () => clicks.push('warp') },
    bcno: { textContent: 'เดินไปเอง', click: () => clicks.push('walk') },
  });
  game.travelling = { map: 'Southvale Field' };
  await HUB.answerWarpBox(1, game);
  assert.deepEqual(clicks, []);
  title.textContent = 'วาร์ปไป Southvale Field?';
  await HUB.answerWarpBox(1, game);
  assert.deepEqual(clicks, ['warp']);
});
