// In-app updates from GitHub Releases (Bdev666/BB). Checks on start and every 30 minutes and only SHOWS that a new version is out
// (the ⬆ button). Nothing downloads or installs by itself (the player, 17 Dec: "no automatic updates, just let me jump versions"):
// one click downloads the NEWEST release straight over whatever is installed (1.9.0 -> 2.0.1 in one go) and restarts with the
// accounts that were open opened again.
const { app } = require('electron');

let autoUpdater = null;
try { ({ autoUpdater } = require('electron-updater')); } catch { /* dev without the module */ }

const state = { manualOnly: process.platform === 'darwin', status: 'idle', version: null, notes: '', percent: 0, error: '', checkedAt: null };
let onChange = () => {};
// One click = the newest release, installed. Releases come close together: a version downloaded an hour ago may be old by the time
// the player clicks, and the old flow installed it anyway (then the next one, and the next). Now every install looks once more first:
// a newer one is downloaded in its place and installed when it is in. wantInstall = the player clicked "update".
let readyVersion = null; let wantInstall = false;
const newer = (a, b) => { const x = String(a || '0').split('.').map(Number); const y = String(b || '0').split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
let beforeInstall = () => {};

const log = require('./logger');
function set(patch) {
  const quiet = patch.status === 'checking' || (patch.status === 'latest' && state.status === 'checking') || (patch.status === 'available' && patch.version === state.saidVersion);
  if (patch.status === 'available') state.saidVersion = patch.version;
  if (patch.status && patch.status !== state.status && patch.status !== 'downloading' && !quiet) {
    log.info(`update: ${patch.status}${patch.version ? ' ' + patch.version : ''}${patch.error ? ' ' + patch.error : ''}`);
  }
  Object.assign(state, patch);
  onChange({ ...state });
}

function notesText(info) {
  const n = info && info.releaseNotes;
  if (!n) return '';
  const text = Array.isArray(n) ? n.map((x) => x.note || '').join('\n') : String(n);
  return text.replace(/<[^>]+>/g, '').trim().slice(0, 1200);
}

// a new version: the dashboard shows its own update card (version, what's new, progress)
let onAvailable = () => {};
function askToDownload() { onAvailable({ ...state }); }

// macOS: the app is not signed with an Apple Developer ID, and macOS only lets a signed app replace
// itself; there the update card opens the release page to download the new .dmg instead
const manualOnly = process.platform === 'darwin';
function download() {
  if (manualOnly) { require('electron').shell.openExternal('https://github.com/Bdev666/BB/releases/latest'); set({ status: 'manual' }); return; }
  if (!autoUpdater || state.status === 'downloading') return;
  if (state.status === 'ready' && !newer(state.version, readyVersion)) return; // that one is in already
  set({ status: 'downloading', percent: 0 });
  autoUpdater.downloadUpdate().catch((err) => set({ status: 'error', error: String(err.message || err) }));
}

function install() {
  if (!autoUpdater || state.status !== 'ready') return;
  wantInstall = false;
  set({ status: 'installing' });
  beforeInstall();
  setTimeout(() => autoUpdater.quitAndInstall(true, true), 800); // silent install, run after
}

function check(manual = false) {
  if (!autoUpdater) { set({ status: 'error', error: 'ตัวอัปเดตใช้ได้เฉพาะโปรแกรมที่ติดตั้งแล้ว' }); return; }
  if (!app.isPackaged) { set({ status: 'dev', checkedAt: Date.now() }); return; }
  if (state.status === 'downloading' || state.status === 'installing') return;
  if (state.status !== 'ready') set({ status: 'checking', error: '' }); // a downloaded one stays shown while it looks for a newer
  autoUpdater.checkForUpdates()
    .then((r) => { if ((!r || !r.updateInfo) && state.status !== 'ready') set({ status: 'latest', checkedAt: Date.now() }); })
    .catch((err) => { if (state.status === 'ready') { if (wantInstall) install(); return; } set({ status: 'error', error: String(err.message || err), checkedAt: Date.now() }); });
  state.manual = manual;
}

function init(opts) {
  onChange = opts.onChange || onChange;
  beforeInstall = opts.beforeInstall || beforeInstall;
  onAvailable = opts.onAvailable || onAvailable;
  if (!autoUpdater) return;
  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = false; // closing the app installs nothing
  autoUpdater.on('update-available', (info) => {
    // the one already downloaded is still the newest: install it if the player asked, else keep waiting
    if (readyVersion && state.status === 'ready' && !newer(info.version, readyVersion)) { set({ checkedAt: Date.now() }); if (wantInstall) install(); return; }
    const fresh = info.version !== state.shownVersion;
    set({ status: 'available', version: info.version, notes: notesText(info), checkedAt: Date.now() });
    // the card once per version (it used to open the Dashboard on top of the game every 30 minutes for the same version)
    if (fresh) { state.shownVersion = info.version; askToDownload(); }
    // a click already waiting (the player pressed update): go on to the newest
    if (wantInstall && !manualOnly) download();
  });
  autoUpdater.on('update-not-available', () => { if (state.status === 'ready') { if (wantInstall) install(); return; } set({ status: 'latest', checkedAt: Date.now() }); });
  autoUpdater.on('download-progress', (p) => set({ status: 'downloading', percent: Math.round(p.percent || 0) }));
  // downloaded: wait for the player (a restart takes the games away for about a minute); closing the app installs it too
  autoUpdater.on('update-downloaded', (info) => {
    readyVersion = (info && info.version) || state.version;
    set({ status: 'ready', percent: 100, version: readyVersion });
    check(false); // a newer release may have come out while this one downloaded: look once more (installs after, if asked)
  });
  autoUpdater.on('error', (err) => set({ status: 'error', error: String((err && err.message) || err), checkedAt: Date.now() }));
  setTimeout(() => check(false), 10 * 1000);
  setInterval(() => check(false), 30 * 60 * 1000);
}

// the update button: whatever the state, end on the newest version installed
function updateNow() {
  if (manualOnly) { download(); return; }
  wantInstall = true;
  if (state.status === 'available') download(); // -> downloaded -> one more look -> install
  else if (state.status !== 'downloading') check(true); // ready: look for a newer first; idle: find it, download, install
}

module.exports = { init, check, download, install, updateNow, newer, ask: askToDownload, state: () => ({ ...state }) };
