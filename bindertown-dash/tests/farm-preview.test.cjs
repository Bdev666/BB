'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const HUB = require('../src/core/hub');

const source = file => fs.readFileSync(path.join(__dirname, '../src', file), 'utf8');

test('the dashboard ships account controls without live farm preview controls', () => {
  const html = source('dashboard/index.html');
  assert.match(html, /id="accounts"/);
  assert.match(html, /id="detail"/);
  const previewControls = html.match(/id="(?:v-grid|v-live|v-control)"/g) || [];
  assert.deepEqual(previewControls, []);
});

test('legacy grid preferences cannot start capture or frame subscriptions', t => {
  const main = source('main.js');
  let subscriptions = 0;
  let polling = 0;
  const normalWindow = { isDestroyed: () => false, isVisible: () => true, isMinimized: () => false };
  const watchedWindow = {
    ...normalWindow,
    webContents: {
      isDestroyed: () => false,
      beginFrameSubscription: () => { subscriptions++; },
      endFrameSubscription() {},
    },
  };
  const oldGames = HUB.games;
  const oldDashboard = HUB.dashboard;
  HUB.games = new Map([1, 2, 3].map(id => [id, { win: watchedWindow }]));
  HUB.dashboard = normalWindow;
  t.after(() => {
    HUB.games = oldGames;
    HUB.dashboard = oldDashboard;
  });
  t.mock.method(global, 'setInterval', () => { polling++; return null; });
  if (/require\(['"]\.\/features\/screens['"]\)/.test(main)) require('../src/features/screens');
  HUB.screensWatch?.([1, 2, 3]);
  HUB.screensWatch?.([]);
  assert.deepEqual({ polling, subscriptions }, { polling: 0, subscriptions: 0 });
});
