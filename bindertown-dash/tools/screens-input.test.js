// Watch page input routing: viewing never sends anything to the game; keys reach it only from inside the armed screen
const assert = require('assert');
const { scrKeyRoute } = require('../src/dashboard/screens.js');
let pass = 0; const test = (n, f) => { try { f(); pass++; } catch (e) { console.error(`✗ ${n}\n`, e); process.exit(1); } };
const k = (o) => scrKeyRoute({ armed: true, key: 'a', reviewOpen: false, modalOpen: false, field: false, inArmed: true, ...o });
test('not armed (just watching): nothing goes anywhere', () => { for (const key of ['a', 'Tab', 'Escape', ' ']) assert.strictEqual(k({ armed: false, key }), 'none'); });
test('armed and focus in the screen: a letter goes to the game', () => assert.strictEqual(k({}), 'game'));
test('armed but focus left the screen (switched page/account, clicked elsewhere): the app keeps the key', () => assert.strictEqual(k({ inArmed: false }), 'ui'));
test('Tab always moves through the app, never to the game', () => assert.strictEqual(k({ key: 'Tab' }), 'ui'));
test('typing in a field stays in the field', () => assert.strictEqual(k({ field: true }), 'ui'));
test('Esc with no dialog: stops control, never sent', () => { assert.strictEqual(k({ key: 'Escape' }), 'disarm'); assert.strictEqual(k({ key: 'Escape', inArmed: false }), 'disarm'); });
test('Esc with the review dialog open: the dialog cancels first, control stays as it was', () => { assert.strictEqual(k({ key: 'Escape', reviewOpen: true }), 'review'); assert.strictEqual(k({ key: 'a', reviewOpen: true }), 'review'); assert.strictEqual(k({ key: 'Escape', modalOpen: true }), 'review'); });
console.log(`screens input tests passed (${pass})`);

test('account status opens without video and capture stops on leaving the watch page', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const path = require('node:path');
  const requests = [];
  const script = fs.readFileSync(path.join(__dirname, '../src/dashboard/screens.js'), 'utf8');
  vm.runInNewContext(script + `
    renderScreens = () => {};
    screensShown(true);
    toggleScreenPreviews();
    screensShown(false);
    screensShown(true);
    openScreens([1]);
  `, {
    selected: 1, detail: null, state: { accounts: [{ id: 1, status: 'online' }] },
    document: { hidden: false },
    dash: { invoke: (command, ids) => { if (command === 'screens') requests.push(Array.from(ids)); } }
  });
  assert.deepStrictEqual(requests, [[], [1], [], [], [1]]);
});

// A real game popup owns the foreground. Stop native capture, including polls,
// and restore only the most recent selection when the dashboard takes focus.
{
  const H = require('../src/core/hub');
  require('../src/features/screens');
  const calls = [];
  const game = id => ({win:{isDestroyed:()=>false,webContents:{
    beginFrameSubscription:()=>calls.push('start'+id),endFrameSubscription:()=>calls.push('stop'+id),
    isDestroyed:()=>false
  }}});
  H.games = new Map([[1,game(1)],[2,game(2)]]);
  try {
    H.screensWatch([1,2]);
    H.pauseScreenPreviews();
    H.screensWatch([2]);
    assert.deepStrictEqual(calls,['start1','start2','stop1','stop2']);
    H.resumeScreenPreviews();
    H.resumeScreenPreviews();
    assert.deepStrictEqual(calls,['start1','start2','stop1','stop2','start2']);
    assert.strictEqual(H.games.get(1).screenOn,false);
    assert.strictEqual(H.games.get(2).screenOn,true);
  } finally { H.screensWatch([]); }
}

// A hidden / minimized / closed popup must not leave the previews paused while no game window has the focus.
{
  const H = require('../src/core/hub');
  const calls = [];
  const game = id => ({win:{isDestroyed:()=>false,webContents:{
    beginFrameSubscription:()=>calls.push('start'+id),endFrameSubscription:()=>calls.push('stop'+id),isDestroyed:()=>false }}});
  H.games = new Map([[1,game(1)],[2,game(2)]]);
  try {
    H.screensWatch([1,2]); H.pauseScreenPreviews();
    calls.length = 0;
    H.resumeScreenPreviewsIfIdle(() => true);                    // game A blurred, game B has the focus: stay paused
    assert.deepStrictEqual(calls, []);
    H.resumeScreenPreviewsIfIdle(() => false);                   // nobody plays: back, once
    H.resumeScreenPreviewsIfIdle(() => false);
    assert.deepStrictEqual(calls, ['start1','start2']);
    assert.strictEqual(H.games.get(1).screenOn, true);
  } finally { H.screensWatch([]); }
  // the Dashboard hears about every show / hide / minimize / restore of a game window
  const src = require('fs').readFileSync(require('path').join(__dirname,'..','src','main.js'),'utf8');
  assert.ok(/\['show', 'hide', 'minimize', 'restore'\]\) win\.on\(ev, \(\) => \{ sync\(\); HUB\.pushState\(\); \}\)/.test(src));
  assert.ok(/\['blur', 'hide', 'minimize', 'closed'\]\) win\.on\(ev, resumeIdle\)/.test(src));
  console.log('screens popup resume tests passed');
}

// A slow fallback capture must not stack up or replace a newer live frame.
async function testCaptureFallback() {
  const H = require('../src/core/hub');
  const sent = [];
  let poll, onFrame, finishCapture, captures = 0;
  let now = 1000;
  let visible = true;
  const image = (name) => ({
    isEmpty: () => false,
    getSize: () => ({ width: 100, height: 100 }),
    toJPEG: () => name
  });
  H.dashboard = {
    isDestroyed: () => false,
    isVisible: () => visible,
    isMinimized: () => false,
    webContents: { send: (_channel, frame) => sent.push(frame.jpg) }
  };
  H.games = new Map([[1, { win: { isDestroyed: () => false, webContents: {
    isDestroyed: () => false,
    beginFrameSubscription: (_onlyDirty, callback) => { onFrame = callback; },
    endFrameSubscription: () => {},
    capturePage: () => { captures++; return new Promise((resolve) => { finishCapture = resolve; }); }
  } } }]]);
  const setIntervalActual = global.setInterval;
  const dateNowActual = Date.now;
  try {
    global.setInterval = (callback) => { poll = callback; return null; };
    H.screensWatch([1]);
    global.setInterval = setIntervalActual;
    Date.now = () => now;
    const slow = poll();
    now += 1000;
    poll();
    assert.strictEqual(captures, 1);
    onFrame(image('live'));
    finishCapture(image('stale fallback'));
    await slow;
    assert.deepStrictEqual(sent, ['live']);

    now += 1000;
    const hidden = poll();
    visible = false;
    finishCapture(image('hidden fallback'));
    await hidden;
    assert.deepStrictEqual(sent, ['live']);

    visible = true;
    now += 1000;
    const still = poll();
    finishCapture(image('still image'));
    await still;
    assert.deepStrictEqual(sent, ['live', 'still image']);
    console.log('screens fallback tests passed');
  } finally {
    global.setInterval = setIntervalActual;
    Date.now = dateNowActual;
    H.screensWatch([]);
  }
}
testCaptureFallback().catch((error) => { console.error(error); process.exitCode = 1; });
