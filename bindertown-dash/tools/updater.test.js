// The update button ends on the newest release: a version downloaded earlier is not installed when a newer one is out (it used to be,
// and the player then updated again and again). Runs the real updater.js against a fake electron-updater.
const assert = require('assert');
const path = require('path');
const Module = require('module');
const { EventEmitter } = require('events');
const fake = new EventEmitter(); let latest = '1.7.5'; let installed = null; let downloads = [];
fake.checkForUpdates = async () => { setTimeout(() => (latest !== '1.7.4' ? fake.emit('update-available', { version: latest }) : fake.emit('update-not-available')), 1); return { updateInfo: { version: latest } }; };
fake.downloadUpdate = async () => { const v = latest; downloads.push(v); setTimeout(() => fake.emit('update-downloaded', { version: v }), 5); };
fake.quitAndInstall = () => { installed = downloads[downloads.length - 1]; };
const load = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'electron') return { app: { isPackaged: true }, shell: { openExternal() {} } };
  if (req === 'electron-updater') return { autoUpdater: fake };
  if (req === './logger') return { info() {}, warn() {}, error() {} };
  return load.call(this, req, ...rest);
};
const realTimeout = setTimeout; global.setTimeout = (fn, ms) => realTimeout(fn, ms > 1000 ? 1e9 : ms); // no 10 s / 30 min waits
global.setInterval = () => 0;
// the Windows flow (the players' PCs): on a Mac the updater only opens the download page, so the CI's Mac run tests this one too
Object.defineProperty(process, 'platform', { value: 'win32' });
const u = require(path.join(__dirname, '..', 'src', 'updater'));
const wait = (ms) => new Promise((r) => realTimeout(r, ms));
(async () => {
  assert.strictEqual(u.newer('1.7.10', '1.7.9'), true); assert.strictEqual(u.newer('1.7.5', '1.7.5'), false); assert.strictEqual(u.newer('1.8.0', '1.7.99'), true);
  u.init({});
  assert.strictEqual(fake.autoDownload, false, 'checks by itself, never downloads by itself'); assert.strictEqual(fake.autoInstallOnAppQuit, false, 'closing the app installs nothing');
  u.check(false); await wait(40); // 1.7.5 found: only shown, nothing downloads by itself (17 Dec: no automatic updates)
  assert.strictEqual(u.state().status, 'available'); assert.strictEqual(u.state().version, '1.7.5'); assert.deepStrictEqual(downloads, [], 'nothing fetched without the click'); assert.strictEqual(installed, null);
  latest = '1.7.7'; // two releases later the player clicks: straight to the newest (versions in between skipped)
  u.updateNow(); await wait(1000); // install() restarts 0.8 s after the save
  assert.strictEqual(installed, '1.7.7', 'the click installs the newest'); assert.deepStrictEqual(downloads, ['1.7.7'], 'one download: the newest only');
  console.log('updater tests passed');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
