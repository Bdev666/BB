// 01 ภาพรวมฟาร์ม: the window buttons follow the real window state, and nothing captures or streams a game any more.
const assert = require('assert');
const fs = require('fs');
const path = require('path');

// screens.js runs in the page; load only its pure parts
const src = fs.readFileSync(path.join(__dirname, '../src/dashboard/screens.js'), 'utf8');
const m = { exports: {} };
new Function('module', 'state', 'el', '$', 'dash', 'num', 'pct', `${src}`)(m, null, null, null, null, null, null);
const { winState, winAction, winGroup } = m.exports;

assert.deepStrictEqual(winAction('visible'), { cmd: 'hide', label: 'ซ่อนหน้าต่างเกม' });
assert.deepStrictEqual(winAction('hidden'), { cmd: 'show', label: 'แสดงหน้าต่างเกม' });
assert.deepStrictEqual(winAction('minimized'), { cmd: 'show', label: 'แสดงหน้าต่างเกม' });
assert.deepStrictEqual(winAction('closed'), { cmd: 'open', label: 'เปิดเกม' });
assert.strictEqual(winState({ windowState: 'minimized', hidden: true }), 'minimized', 'the main process state wins');
assert.strictEqual(winState({ status: 'closed' }), 'closed');
assert.strictEqual(winState({ status: 'demo' }), 'closed');
assert.strictEqual(winState({ status: 'online', hidden: true }), 'hidden', 'older state: from `hidden`');
assert.strictEqual(winState({ status: 'online', hidden: false }), 'visible');

const A = (windowState) => ({ windowState });
assert.deepStrictEqual(winGroup([]), { showAll: false, hideAll: false }, '0 accounts: both off');
assert.deepStrictEqual(winGroup([A('closed')]), { showAll: false, hideAll: false }, 'closed windows are not touched');
assert.deepStrictEqual(winGroup([A('visible')]), { showAll: false, hideAll: true });
assert.deepStrictEqual(winGroup([A('visible'), A('hidden'), A('minimized')]), { showAll: true, hideAll: true });
assert.deepStrictEqual(winGroup([A('hidden'), A('closed'), A('minimized')]), { showAll: true, hideAll: false });

// main process: windowState and the group commands
const HUB = require('../src/core/hub');
const mainSrc = fs.readFileSync(path.join(__dirname, '../src/main.js'), 'utf8');
assert.ok(/HUB\.windowState = function windowState/.test(mainSrc) && /windowState: HUB\.windowState\(g\)/.test(mainSrc), 'publicState sends windowState');
assert.ok(/handle\('show-all'/.test(mainSrc) && /handle\('hide-all'/.test(mainSrc), 'explicit group commands');
assert.ok(!/handle\('hide-all'[^\n]*(destroy|reload|closeGame)/.test(mainSrc), 'hiding never destroys or reloads');
void HUB;

// no live-picture path left anywhere in the app
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.name === 'node_modules' ? [] : e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk(path.join(__dirname, '../src')).filter((f) => /\.(js|html|css)$/.test(f));
for (const f of files) {
  const t = fs.readFileSync(f, 'utf8');
  const onDemand = /telegram-remote\.js$/.test(f); // a screenshot the player asks for in Telegram: one picture, not a stream
  for (const bad of ['beginFrameSubscription', ...(onDemand ? [] : ['capturePage']), 'dash:frame', 'screen-input', 'screensWatch', 'onFrame(cb', '__bdLab', 'persist:lab', "'measure-start'", "'measure-get'", "'lab-run'", "'lab-predict'", "'lab-me'"]) {
    assert.ok(!t.includes(bad), `${path.relative(path.join(__dirname, '..'), f)} still has ${bad}`);
  }
}
assert.ok(!fs.existsSync(path.join(__dirname, '../src/dashboard/lab.js')) && !fs.existsSync(path.join(__dirname, '../src/build-lab.js')), 'Build Lab files are gone');
// Exercise the real main-process startup callbacks and hide handler against a fake window.
{
  const vm = require('node:vm');
  const startup = mainSrc.slice(mainSrc.indexOf('  const startHidden ='), mainSrc.indexOf("  win.on('moved'"));
  const hide = mainSrc.slice(mainSrc.indexOf('function hideGame('), mainSrc.indexOf('function closeGame('));
  let ready;
  let fallback;
  let visible = false;
  const win = {
    isDestroyed: () => false,
    isVisible: () => visible,
    isMinimized: () => false,
    once: (event, callback) => { assert.strictEqual(event, 'ready-to-show'); ready = callback; },
    show: () => { visible = true; },
    hide: () => { visible = false; },
  };
  const game = { win };
  vm.runInNewContext(startup + '\n' + hide + '\nhideGame(1);', {
    win, g: game, opts: {}, HUB: { rt: () => game, store: { data: { settings: {} } } },
    setTimeout: (callback) => { fallback = callback; },
  });
  ready();
  fallback();
  assert.strictEqual(visible, false, 'startup callbacks respect an explicit hide');
}

// The main process may acknowledge a window action before the new state reaches the page.
async function testWindowButtons() {
  const vm = require('node:vm');
  const calls = [];
  const banners = [];
  let complete;
  const context = vm.createContext({
    dash: { invoke: (...args) => {
      calls.push(args);
      return new Promise((resolve, reject) => { complete = { resolve, reject }; });
    } },
    state: { accounts: [{ id: 2, windowState: 'visible', status: 'online' }] },
    setTimeout() {},
    clearTimeout() {},
    showBanner: (message) => banners.push(message),
  });
  vm.runInContext(src + '\nrenderOverview = () => {};', context);
  const click = (expression) => vm.runInContext(expression, context);
  const hide = click("ovRun(2, 'hide')");
  await click("ovRun(2, 'hide')");
  assert.deepStrictEqual(calls, [['hide', 2]], 'coalesce duplicate clicks while IPC is pending');
  complete.resolve();
  await hide;
  await click("ovRun(2, 'hide')");
  await click("ovRun(null, 'hide-all')");
  assert.deepStrictEqual(calls, [['hide', 2]], 'an acknowledgment alone does not unlock stale buttons');
  context.state.accounts[0].windowState = 'hidden';
  click('ovSettle()');
  const show = click("ovRun(2, 'show')");
  assert.deepStrictEqual(calls, [['hide', 2], ['show', 2]], 'the new window state unlocks the opposite action');
  complete.reject(new Error('mock IPC failure'));
  await show;
  assert.strictEqual(banners.length, 1, 'failed IPC is visible');
  const retry = click("ovRun(2, 'show')");
  assert.deepStrictEqual(calls.at(-1), ['show', 2], 'failed actions can be retried');
  complete.resolve();
  await retry;
}

testWindowButtons().then(() => console.log('overview ok'), (error) => {
  console.error(error);
  process.exitCode = 1;
});
