const HUB = require('./core/hub');
// BinderDash: fan-made multi-account launcher + dashboard for Binder Town.
// Unofficial. Read-only: it watches the game, it never plays for you.
const {
  app, BrowserWindow, Tray, Menu, Notification, ipcMain, nativeImage,
  powerSaveBlocker, shell, dialog, session, powerMonitor,
} = require('electron');
HUB.fs = require('fs');
HUB.path = require('path');
const { Store } = require('./store');
HUB.telegram = require('./telegram');
const icons = require('./icons');
const __m1 = require('./game-adapter'); const BinderTownAdapter = __m1.BinderTownAdapter; const SNAPSHOT_JS = __m1.SNAPSHOT_JS; HUB.encodeInput = __m1.encodeInput; HUB.itemLabel = __m1.pretty; HUB.POTIONS = __m1.POTIONS; const KNOWN_BUILDS = __m1.KNOWN_BUILDS; HUB.MARKET_FILTER = __m1.MARKET_FILTER; HUB.rarityOf = __m1.rarityOf; HUB.baseOf = __m1.baseOf; HUB.pretty = __m1.pretty;
const { AccountData } = require('./session-data');
const { DemoFeed } = require('./demo');
const APP_ICON = HUB.path.join(__dirname, 'assets', 'icon.png');
const updater = require('./updater');
HUB.log = require('./logger');
if (process.env.BD_DEBUG) { globalThis.__HUB = HUB; globalThis.__ADAPTER = __m1; } // tests drive the main process through this (never set for players)

const DEFAULT_GAME_URL = 'https://play.bindertowngame.com/';
let gameUrl = DEFAULT_GAME_URL; // read from settings once at startup
HUB.gameUrl = () => gameUrl;
const GAME_HOSTS = ['bindertowngame.com'];
const MAX_ACCOUNTS = 10;

if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId('com.fanmade.binderdash');
// Keep hidden/minimized game windows running at full speed
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// GPU: use the graphics card fully (Settings: "เร่งกราฟิก", on by default; takes effect at the next start). The game draws with
// WebGL: a driver on Chromium's block list falls back to slow software drawing, rasterizing on the GPU keeps the CPU for the
// game, and a laptop with two GPUs is asked for the fast one.
const EARLY = (() => { try { return JSON.parse(HUB_FS().readFileSync(require('path').join(app.getPath('userData'), 'config.json'), 'utf8')).settings || {}; } catch { return {}; } })();
function HUB_FS() { return require('fs'); }
if (EARLY.gpuBoost !== false) {
  for (const sw of ['ignore-gpu-blocklist', 'enable-gpu-rasterization', 'enable-zero-copy', 'force_high_performance_gpu']) app.commandLine.appendSwitch(sw);
}

HUB.store = undefined;
HUB.dashboard = null;
let settingsWin = null;
let tray = null;
let quitting = false;
let sleepBlocker = null;
HUB.games = new Map(); // accountId -> runtime state
HUB.labMeRef = null;
HUB.selftest = require('./selftest').create({
  games: HUB.games, log: HUB.log, store: () => HUB.store, version: () => app.getVersion(),
  salvageable: (...a) => HUB.salvageable(...a), tradableGear: (...a) => HUB.tradableGear(...a), priceGear: (...a) => HUB.priceGear(...a),
  salvageVerdict: (...a) => HUB.salvageVerdict(...a), sendInput: (...a) => HUB.sendInput(...a),
  runCommand: (...a) => HUB.runCommand(...a), MARKET_FILTER: HUB.MARKET_FILTER, labMe: (id) => (HUB.labMeRef ? HUB.labMeRef(id) : null),
  labPredict: (p) => HUB.labCall(`window.__bdLab.predict(${JSON.stringify(p)})`),
  // per character: real hit / formula hit (median over skills), eased in over time
  // kept apart for world bosses and everything else (the world boss takes damage differently from what the formula says)
  saveCalib: (id, c) => {
    const all = HUB.store.data.calib || (HUB.store.data.calib = {}); const key = `${id}:${c.kind || 'field'}`; const old = all[key];
    if (c.k < 0.2 || c.k > 8) { HUB.log.info(`calib acc ${id} ${c.kind}: x${c.k} ignored (out of range)`); return; }
    const ease = (a, b) => (a && b ? +(a * 0.6 + b * 0.4).toFixed(3) : b || a || null);
    if (c.d != null && (c.d < 0.2 || c.d > 20)) c.d = null; // whole-DPS ratio: real / formula (hits per second, focus, splash included)
    const relOf = (a, b) => { const out = { ...(a || {}) }; for (const [sid, x] of Object.entries(b || {})) out[sid] = out[sid] ? +(out[sid] * 0.6 + x * 0.4).toFixed(3) : x; return out; };
    if (c.pack != null && !(c.pack >= 1 && c.pack <= 8)) c.pack = null; // monsters really hit at once (from real DPS over the pack curve)
    // v3: class-2 traits are in the lab now; numbers learned without them start over
    all[key] = old && old.job === c.job && old.v === c.v ? { ...c, k: ease(old.k, c.k), d: ease(old.d, c.d), pack: ease(old.pack, c.pack), rel: relOf(old.rel, c.rel), runs: (old.runs || 1) + 1 } : { ...c, runs: 1 };
    // field monsters differ a lot (weak ones die in one hit, and overkill is not reported): also per monster
    if (c.kind !== 'world' && c.mob) { const mk = `${id}:mob:${c.mob}`; const om = all[mk]; all[mk] = om && om.job === c.job && om.v === c.v ? { ...c, k: ease(om.k, c.k), d: ease(om.d, c.d), pack: ease(om.pack, c.pack), rel: relOf(om.rel, c.rel), runs: (om.runs || 1) + 1 } : { ...c, runs: 1 }; }
    HUB.store.save();
  },
  onProgress: (st) => { for (const w of [HUB.dashboard, settingsWin]) if (w && !w.isDestroyed()) w.webContents.send('dash:selftest-step', st); },
});

// ---------- runtime state ----------
function blankRuntime() {
  return {
    win: null,
    status: 'closed', // closed | loading | online | disconnected | maintenance | crashed | offline
    sockets: new Set(),
    closedSince: null,
    lastMsgAt: null,
    data: new AccountData(),
    adapter: new BinderTownAdapter(),
    valuableWait: new Map(), // item name -> { qty } waiting for a market price
    pending: [], // central-market listings sent, waiting to show up (the market takes ~5 min)
    myListings: null, // last 'mine' list from the market board
    demo: null,
    alerts: new Set(), // active problems, e.g. 'disconnect', 'idle'
    loadedAt: null,
  };
}
HUB.rt = function rt(id) {
  if (!HUB.games.has(id)) HUB.games.set(id, { ...blankRuntime(), accId: id });
  return HUB.games.get(id);
};;
HUB.account = function account(id) { return HUB.store.data.accounts.find((a) => a.id === id); };
require('./features/premium');

function publicState() {
  const now = Date.now();
  return {
    settings: { ...HUB.store.data.settings, telegram: { connected: !!(HUB.store.data.settings.telegram.token && HUB.store.data.settings.telegram.chatId), notSaved: !Store.secretCodec || !!HUB.store.tokenNotSaved, lost: !!HUB.store.tokenLost } },
    maxAccounts: MAX_ACCOUNTS,
    appHealth: HUB.appHealth ? HUB.appHealth() : null,
    update: { ...updater.state(), current: app.getVersion() },
    bosses: HUB.bossView(),
    events: HUB.eventsView(),
    accounts: HUB.store.data.accounts.map((a) => {
      const g = HUB.rt(a.id);
      return {
        id: a.id,
        name: a.name,
        status: g.demo ? 'demo' : g.status,
        hidden: !!(g.win && !g.win.isVisible()),
        summary: g.data.summary(now),
        memoryMB: g.memoryMB || null,
        compat: g.inGame && !g.demo ? g.adapter.health() : null,
        bounty: HUB.bountyStatus(g),
        spam: { ...HUB.spamCfg(a.id), state: g.spamState || '' },
        turbo: HUB.refineView(g),
        advice: g.advice || [],
        health: (() => { try { return HUB.sysHealth(a.id, g); } catch { return []; } })(),
        screen: (() => { try { return g.inGame && !g.demo && HUB.watchScreen ? HUB.watchScreen(a.id, g) : []; } catch { return []; } })(), // what the watcher sees
        premium: HUB.isPremium(a.id, g), premiumMode: a.premium || 'auto', premiumGame: g.data && g.data.stats ? g.data.stats.premium : undefined,
        driver: (() => { const d = HUB.driverOf(g); return d ? HUB.DRIVE_TH[d] : ''; })(),
        deaths: HUB.deathCost(a.id, g),
        autoRespawn: g.autoRespawn ? { on: !!g.autoRespawn.on, why: g.autoRespawn.why || '', count: g.autoRespawns || 0 } : null,
        alerts: [...g.alerts],
        alertTexts: Object.fromEntries(g.alertTexts || []), // what each alert says, in Thai with the item's real name
      };
    }),
  };
}

HUB.visible = (w) => !!w && !w.isDestroyed() && w.isVisible() && !w.isMinimized();
let pushTimer = null;
let sleepMode = false; let sleepShown = [];
// The dashboard gets the whole state; it is built and sent only when someone can see it, at most 4 times a second while the window
// has focus, once a second when it is just visible behind something, and never when what would be sent is what it already has.
let lastSent = '';
HUB.pushState = function pushState() {
  if (pushTimer) return;
  const focused = !!(HUB.dashboard && !HUB.dashboard.isDestroyed() && HUB.dashboard.isFocused());
  pushTimer = setTimeout(() => {
    pushTimer = null;
    updateTray();
    logChanges();
    const targets = [HUB.dashboard, settingsWin].filter(HUB.visible);
    if (!targets.length) { lastSent = ''; return; }
    const st = publicState(); const json = JSON.stringify(st);
    if (json === lastSent) return;
    lastSent = json;
    for (const w of targets) w.webContents.send('dash:state', st);
  }, focused ? 250 : 1000);
};

// ---------- notifications ----------
HUB.notify = function notify(id, kind, text) {
  const s = HUB.store.data.settings;
  if (HUB.botSay && !/^(🛡|🔎|🏷|🙋 ผู้เฝ้าจอ|👁)/.test(String(text))) HUB.botSay('game', text, id); // the watcher's timeline sees what the game said
  const group = kind.startsWith('item:') ? 'itemLow' : kind.startsWith('potion:') ? 'potion' : kind === 'weightFull' ? 'weight' : kind;
  if (s.notify[group] === false) return;
  // id null = about the game world (bosses), not one account
  const g = id == null ? null : HUB.rt(id);
  if (g && g.demo) return; // demo data never notifies
  // don't interrupt the account you're looking at right now
  if (g && g.win && !g.win.isDestroyed() && g.win.isVisible() && g.win.isFocused()) return;
  HUB.log.info(`notify ${id == null ? 'world' : 'acc ' + id} ${kind}`);
  const a = id == null ? null : HUB.account(id);
  const title = a ? (g.data.stats.name ? `${a.name} · ${g.data.stats.name}` : a.name) : 'BinderDash';
  if (Notification.isSupported()) {
    const n = new Notification({ title, body: text, silent: !s.notify.sound, icon: nativeImage.createFromDataURL(icons.alert) });
    n.on('click', () => (id == null ? createDashboard() : showGame(id)));
    n.show();
  }
  if (HUB.tgMuteUntil && Date.now() < HUB.tgMuteUntil) return; // /mute from the phone: Windows notices only for a while
  HUB.telegram.send(s.telegram.token, s.telegram.chatId, `${title}: ${text}`).catch(() => {});
};

HUB.setAlert = function setAlert(id, key, on, text, quiet = false) {
  const g = HUB.rt(id);
  g.alertTexts = g.alertTexts || new Map();
  if (on && text) g.alertTexts.set(key, text); else if (!on) g.alertTexts.delete(key);
  if (on && !g.alerts.has(key)) {
    g.alerts.add(key);
    if (key !== 'death') HUB.log.info(`acc ${id}: alert on ${key.replace(/:.*/, ':…')}`); // deaths: the respawn lines say them
    g.alertSaid = g.alertSaid || new Map();
    const said = g.alertSaid.get(key);
    // quiet: shown on the dashboard, no notification (a low potion that auto-buy refills at once: the buy line says it; a log had
    // two notifications per refill, every ~1.5 h per account)
    if (!quiet && !(said && Date.now() - said < 15 * 60000 && /^(weight|weightFull|idle|potion|item)/.test(key))) { g.alertSaid.set(key, Date.now()); HUB.notify(id, key, text); }
  } else if (!on && g.alerts.has(key)) {
    g.alerts.delete(key);
    if (key !== 'death') HUB.log.info(`acc ${id}: alert off ${key.replace(/:.*/, ':…')}`);
  }
  HUB.pushState();
};

// ---------- game windows ----------
const VIS_JS = (hidden) => `(() => { try { const h = ${hidden ? 'true' : 'false'};
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
  document.dispatchEvent(new Event('visibilitychange')); return true; } catch (e) { return false; } })()`;
HUB.syncVisibility = function syncVisibility(g) {
  if (!g || !g.win || g.win.isDestroyed()) return;
  const hidden = HUB.store.data.settings.lowFpsHidden !== false && (!g.win.isVisible() || g.win.isMinimized()) && !g.screenOn; // shown in 📺: full rate
  if (g.pageHidden === hidden) return;
  g.pageHidden = hidden;
  g.win.webContents.executeJavaScript(VIS_JS(hidden), true).catch(() => { g.pageHidden = undefined; });
};
function windowTitle(id) {
  const a = HUB.account(id);
  const n = HUB.rt(id).data.stats.name;
  return `${n ? `${a.name} · ${n}` : a.name} — Binder Town`;
}

// Put a game window over the middle of the Dashboard (unless the user has moved it themselves)
function placeOverDashboard(win) {
  if (!HUB.dashboard || HUB.dashboard.isDestroyed() || !HUB.dashboard.isVisible() || HUB.dashboard.isMinimized()) return;
  const d = HUB.dashboard.getBounds();
  const width = Math.min(1280, Math.round(d.width * 0.85));
  const height = Math.min(800, Math.round(d.height * 0.85));
  win.setBounds({ x: d.x + Math.round((d.width - width) / 2), y: d.y + Math.round((d.height - height) / 2), width, height });
}

function chromeUA(ua) {
  return ua.replace(/\sElectron\/\S+/, '').replace(/\s(bindertown-dash|BinderDash)\/\S+/i, '');
}

function isGameUrl(url) {
  try {
    const h = new URL(url).hostname;
    return GAME_HOSTS.some((g) => h === g || h.endsWith('.' + g));
  } catch { return false; }
}

function openGame(id, opts = {}) {
  const a = HUB.account(id);
  if (!a) return;
  const g = HUB.rt(id);
  if (g.win && !g.win.isDestroyed()) return showGame(id);
  g.demo = null;
  g.data.reset();
  g.adapter.reset();

  const win = new BrowserWindow({
    icon: APP_ICON,
    width: 1280,
    height: 800,
    show: false,
    title: windowTitle(id),
    autoHideMenuBar: true,
    backgroundColor: '#0b1220', // the game's own background: no white flash while loading
    webPreferences: {
      partition: `persist:acc-${id}`, // separate login/cookies per account
      preload: HUB.path.join(__dirname, 'preload-game.js'),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
      spellcheck: false,
      v8CacheOptions: 'bypassHeatCheck', // keep compiled game code: faster later opens
    },
  });
  g.win = win;
  g.userPlaced = false;
  placeOverDashboard(win);
  // "open hidden" (Settings): the game loads and plays without ever taking the screen
  const startHidden = !!(HUB.store.data.settings.openHidden || opts.hidden);
  if (!startHidden) {
    win.once('ready-to-show', () => { if (!win.isDestroyed()) win.show(); });
    setTimeout(() => { if (!win.isDestroyed() && !win.isVisible() && !g.hiddenOnPurpose) win.show(); }, 3000);
  }
  g.hiddenOnPurpose = startHidden;
  win.on('moved', () => { g.userPlaced = true; });
  g.status = 'loading';
  g.alerts.clear();
  g.loadedAt = Date.now();
  updateSleepBlocker();

  win.on('page-title-updated', (e) => { e.preventDefault(); win.setTitle(windowTitle(id)); });
  // A hidden game still drew at full speed (its timers must keep running, and that also kept the page "visible"): with 3 games
  // open, two drew for nobody and took the GPU from the one on screen. The page is told it is hidden while its window is
  // hidden or minimized: the game itself drops to 4 frames a second then (its own rule for a background tab), AUTO goes on.
  const sync = () => HUB.syncVisibility(g);
  for (const ev of ['show', 'hide', 'minimize', 'restore']) win.on(ev, sync);
  win.webContents.on('did-finish-load', () => { g.pageHidden = undefined; setTimeout(sync, 1500); setTimeout(sync, 8000); });
  win.on('close', (e) => {
    if (quitting) return;
    // X on a game window = leave the game (account stays in the list)
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['ปิดเกม', 'ซ่อนเกม', 'ยกเลิก'], defaultId: 1, cancelId: 2,
      message: `ปิดเกมของ ${a.name}?`, detail: 'ปิดเกม = ตัวละครออกจากเกม · ซ่อนเกม = เกมเล่นต่อ แค่ซ่อนหน้าต่าง',
    });
    if (choice === 1) { e.preventDefault(); win.hide(); HUB.pushState(); }
    else if (choice === 2) e.preventDefault();
  });
  // A frozen game page never answers a page script: every caller used to wait for ever (and the one-by-one page read stopped
  // for all accounts behind it). Every script now gives up after 60 s (the page read after 10 s; scripts that walk or wait inside the page can take a while); callers already
  // treat a failed script as "no answer".
  { const wc = win.webContents; const run = wc.executeJavaScript.bind(wc);
    wc.executeJavaScript = (code, gesture, limitMs = 60000) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const n = (win.__jsTimeouts = (win.__jsTimeouts || 0) + 1); win.__jsTimeoutAt = Date.now();
        if (n <= 3 || n % 50 === 0) HUB.log.warn(`acc ${id}: a page script got no answer in ${Math.round(limitMs / 1000)} s (${n}x) - the game page is busy or frozen`);
        reject(new Error('page script timed out'));
      }, limitMs);
      run(code, gesture).then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
    }); }
  win.on('focus', () => { const r = HUB.rt(id); r.focusAt = r.handsAt = Date.now(); });
  win.on('blur', () => { HUB.rt(id).focusAt = Date.now(); });
  win.on('closed', () => {
    HUB.games.set(id, { ...blankRuntime(), accId: id }); // accId too: without it a boss fight was logged for "acc undefined"
    updateSleepBlocker();
    HUB.pushState();
  });
  // hidden/minimized: tell the page it's in the background (Page Visibility), so the game
  // drops to its own background frame rate — the same thing it does in a hidden browser
  // tab. AUTO keeps going; timers stay unthrottled by the app's switches.
  const background = (on) => {
    on = on && !HUB.rt(id).screenOn; // shown in the Dashboard's game screens: the game draws at its full rate
    win.webContents.executeJavaScript(`(() => {
      if (!window.__bdVis) {
        window.__bdVis = { h: false };
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => window.__bdVis.h });
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (window.__bdVis.h ? 'hidden' : 'visible') });
      }
      if (window.__bdVis.h !== ${on}) { window.__bdVis.h = ${on}; document.dispatchEvent(new Event('visibilitychange')); }
    })()`, true).catch(() => {});
    HUB.pushState();
  };
  win.webContents.on('did-finish-load', () => { if (!win.isVisible() || win.isMinimized()) background(true); });
  win.on('show', () => background(false));
  win.on('restore', () => background(false));
  win.on('hide', () => background(true));
  win.on('minimize', () => background(true));
  if (startHidden) background(true);
  HUB.rt(id).setBackground = (on) => background(on === undefined ? !win.isVisible() || win.isMinimized() : on);

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (isGameUrl(url) || /accounts\.google\.com|facebook\.com|discord\.com\/oauth2/.test(url)) {
      return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true } }; // login popups share the account's session
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });
  // a real hand on the game (not the program's own key presses): what HUB.atWindow counts as "the player is here"
  wc.on('input-event', () => { const r = HUB.rt(id); if (Date.now() - (r.synthAt || 0) > 500) r.handsAt = Date.now(); });
  wc.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if ((input.control || input.meta) && input.shift && input.key.toLowerCase() === 'd') { toggleDashboard(); e.preventDefault(); }
    else if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    else if (((input.control || input.meta) && input.key.toLowerCase() === 'r') || input.key === 'F5') { wc.reload(); e.preventDefault(); }
  });
  wc.on('did-navigate', (_e, _url, code) => {
    if (code === 503) {
      g.status = 'maintenance';
      HUB.setAlert(id, 'maintenance', true, 'เกมปิดปรับปรุง (maintenance)');
    } else {
      HUB.setAlert(id, 'maintenance', false);
    }
    HUB.pushState();
  });
  wc.on('did-fail-load', (_e, code, desc, _url, isMain) => {
    if (isMain && code !== -3) { g.status = 'offline'; HUB.pushState(); }
  });
  wc.on('render-process-gone', (_e, details) => {
    if (g.ramKill && Date.now() - g.ramKill < 15000) { g.ramKill = 0; HUB.log.info(`acc ${id}: game page restarted on purpose (a new renderer gives the memory back)`); return; }
    HUB.log.error(`acc ${id}: game page gone: ${details.reason} (exit ${details.exitCode})`);
    g.status = 'crashed';
    HUB.setAlert(id, 'crash', true, `หน้าเกมหยุดทำงาน (${details.reason})`);
    if (details.reason !== 'clean-exit') scheduleReload(id, 'หน้าเกมหยุดทำงาน', 5000);
  });
  wc.on('unresponsive', () => {
    HUB.setAlert(id, 'crash', true, 'หน้าเกมค้าง ไม่ตอบสนอง');
    g.hangSince = Date.now();
  });
  wc.on('responsive', () => { g.hangSince = 0; HUB.setAlert(id, 'crash', false); });
  wc.on('did-start-loading', () => { g.sockets.clear(); g.loadedAt = Date.now(); });

  attachWatcher(id, wc);
  win.loadURL(gameUrl);
  HUB.pushState();
}

// Watch the game's WebSocket traffic through the DevTools protocol (read-only).
function attachWatcher(id, wc) {
  const g = HUB.rt(id);
  const dbg = wc.debugger;
  // attach (if not attached) and switch Network on. Done again after every page load: a page that came back from a crash or
  // a new renderer process has lost it, and the account then read nothing from the game (no data for hours, a log showed it)
  const enable = () => {
    try { if (!dbg.isAttached()) dbg.attach('1.3'); } catch (err) { HUB.log.error(`acc ${id}: debugger attach failed`, err); return false; }
    // small buffers: we only need WebSocket frames, not response bodies kept in memory
    dbg.sendCommand('Network.enable', { maxTotalBufferSize: 1024 * 1024, maxResourceBufferSize: 64 * 1024 }).catch(() => {});
    return true;
  };
  if (!enable()) return;
  wc.on('did-finish-load', () => { if (enable()) HUB.log.info(`acc ${id}: page loaded: game data watcher on`); });
  dbg.on('message', (_e, method, params) => {
    if (method === 'Network.webSocketCreated') {
      g.sockets.add(params.requestId);
      g.closedSince = null;
    } else if (method === 'Network.webSocketClosed') {
      g.sockets.delete(params.requestId);
      if (g.sockets.size === 0) g.closedSince = Date.now();
    } else if (method === 'Network.webSocketFrameReceived') {
      onFrame(id, params.response);
    } else if (method === 'Network.webSocketFrameSent') {
      // only used to time the game's own pings (read-only)
      if (params.response.opcode === 2) { const o = HUB.rt(id).adapter.outgoing(Buffer.from(params.response.payloadData, 'base64')); if (o && o.cast) { HUB.rt(id).lastCastAt = Date.now(); HUB.selftest.combatCast(id, o.cast); } if (o && o.gather) HUB.rt(id).lastGatherAt = Date.now(); }
    }
  });
  dbg.on('detach', (_e, reason) => {
    HUB.log.warn(`acc ${id}: debugger detached: ${reason}`);
    setTimeout(() => { try { if (!wc.isDestroyed() && enable()) HUB.log.info(`acc ${id}: debugger attached again`); } catch { /* window closing */ } }, 1500);
  });
}

function onFrame(id, frame) {
  const g = HUB.rt(id);
  g.lastMsgAt = Date.now();
  if (g.status !== 'online') { g.status = 'online'; }
  if (g.alerts.has('disconnect')) HUB.setAlert(id, 'disconnect', false);

  if (HUB.store.data.settings.debugCapture) capture(id, frame);
  // the game talks Colyseus over binary frames (opcode 2, base64 from the DevTools protocol)
  if (frame.opcode !== 2) return HUB.pushState();
  try {
    handleEvents(id, g.adapter.incoming(Buffer.from(frame.payloadData, 'base64')));
  } catch (err) {
    HUB.log.once(`decode:${id}`, 60000, 'error', `acc ${id}: frame decode failed`, err);
  }
  HUB.pushState();
}

// Read the game's own state (window.__game) once a second: character, mobs, minimap. Read-only.
let watchedId = null; // account the dashboard is showing (gets the minimap)
async function pollSnapshots() {
  if (process.env.BD_NO_SNAPSHOT) return; // diagnostics only: measure a game page with nothing read from it
  const looking = HUB.visible(HUB.dashboard);
  const now = Date.now();
  // all accounts at once: one slow page no longer holds up the others (each read has its own 10 s limit)
  await Promise.all(HUB.openGames().map(async ([id, g]) => {
    if (g.snapshotBusy || g.status === 'maintenance' || g.status === 'crashed') return;
    // dashboard closed: every 3 s is plenty for alerts
    // every second only for the account open in the Dashboard; the others (and all when nobody looks) every 3 s:
    // each read runs inside the game page, so fewer reads = smoother games
    if ((!looking || sleepMode || id !== watchedId) && g.lastSnapAt && now - g.lastSnapAt < 3000) return;
    g.lastSnapAt = now;
    g.snapshotBusy = true;
    try {
      const wantMini = looking && id === watchedId;
      const snap = await g.win.webContents.executeJavaScript(`window.__bdWantMini=${wantMini};` + SNAPSHOT_JS, true, 10000);
      if (!g.win || g.win.isDestroyed()) return;
      const prevName = g.data.stats.name;
      handleEvents(id, g.adapter.snapshot(snap));
      if (g.inGame && !g.demo) HUB.farmBalance(g);
      if (snap && snap.fps && g.win.isVisible() && !g.win.isMinimized()) {
        const P = g.perf || (g.perf = { n: 0, sum: 0, min: 999, worst: 0 });
        P.n++; P.sum += snap.fps.fps; P.min = Math.min(P.min, snap.fps.fps); P.worst = Math.max(P.worst, snap.fps.worstMs);
        if (snap.fps.worstMs >= 2000 && (!g.freezeLogAt || Date.now() - g.freezeLogAt > 60000)) { g.freezeLogAt = Date.now(); HUB.log.info(`acc ${id}: game window froze ${(snap.fps.worstMs / 1000).toFixed(1)} s (${snap.fps.fps} fps this second, ${g.memoryMB || '?'} MB)`); }
      }
      if (g.inGame && !g.demo && Number.isFinite(Number(g.data.stats.silver))) {
        const m = Math.floor(Date.now() / 60000); const B = g.balHist || (g.balHist = []);
        if (!B.length || B[B.length - 1][0] !== m) { B.push([m, Number(g.data.stats.silver)]); while (B.length > 61) B.shift(); }
      }
      if (snap && snap.ready) { if (!g.inGame) { g.inGameAt = Date.now(); setTimeout(() => HUB.uiCheck(id, g).catch(() => {}), 25000); } g.inGame = true; }
      else if (g.status === 'loading' && Date.now() - g.loadedAt > 5000) { g.status = 'lobby'; HUB.pushState(); }
      watchScreen(id, snap);
      if (g.data.stats.name !== prevName) g.win.setTitle(windowTitle(id));
    } catch { /* page reloading */ } finally {
      g.snapshotBusy = false;
    }
  }));
  HUB.pushState();
}

const captureStreams = new Map();
function capture(id, frame) {
  let s = captureStreams.get(id);
  if (!s) {
    const dir = HUB.path.join(app.getPath('userData'), 'captures');
    HUB.fs.mkdirSync(dir, { recursive: true });
    s = HUB.fs.createWriteStream(HUB.path.join(dir, `acc-${id}.jsonl`), { flags: 'a' });
    captureStreams.set(id, s);
  }
  const data = frame.payloadData || '';
  s.write(JSON.stringify({ t: Date.now(), op: frame.opcode, data: data.slice(0, 4000) }) + '\n');
}

function showGame(id) {
  const g = HUB.rt(id);
  if (!g.win || g.win.isDestroyed()) return openGame(id);
  if (g.win.isMinimized()) g.win.restore();
  if (!g.win.isVisible() && !g.userPlaced) placeOverDashboard(g.win);
  g.hiddenOnPurpose = false;
  g.win.show();
  g.win.focus();
}
function hideGame(id) {
  const g = HUB.rt(id);
  if (g.win && !g.win.isDestroyed()) g.win.hide();
}
function closeGame(id) {
  const g = HUB.rt(id);
  if (g.win && !g.win.isDestroyed()) g.win.destroy();
}
HUB.restartApp = () => { HUB.store.data.reopenAfterUpdate = HUB.openGames().map(([id]) => id); HUB.store.save(); quitting = true; app.relaunch(); app.exit(0); }; // /restart: the open accounts come back
HUB.openGameWin = (id, opts) => openGame(id, opts); HUB.closeGameWin = (id) => closeGame(id); HUB.updater = updater; // for the Telegram remote
HUB.openGames = function openGames() {
  return [...HUB.games.entries()].filter(([, g]) => g.win && !g.win.isDestroyed());
};

// While a game is open, don't let Windows suspend the app when idle
function updateSleepBlocker() {
  const any = HUB.openGames().length > 0;
  if (any && sleepBlocker === null) sleepBlocker = powerSaveBlocker.start('prevent-app-suspension');
  if (!any && sleepBlocker !== null) { powerSaveBlocker.stop(sleepBlocker); sleepBlocker = null; }
}

// ---------- game events -> data + notifications ----------
function handleEvents(id, events) {
  const g = HUB.rt(id);
  const s = HUB.store.data.settings;
  HUB.trackBossLoot(g, events);
  HUB.trackWishes(g, events);
  for (const ev of events) {
    g.data.ingest(ev);
    HUB.farmEvent(id, g, ev);
    // "สรุปเมื่อคืน": Gold that really came in (a kill's own Gold, the NPC shop's answer, the game's auto-sell), never the balance
    if ((ev.type === 'kill' || ev.type === 'sold') && HUB.earn) HUB.earn(g, ev.type === 'kill' ? 'kill' : 'npc', ev.silver);
    switch (ev.type) {
      case 'hit':
      case 'kill':
        g.lastHitAt = Date.now(); if (ev.type === 'kill') { g.lastKillAt = Date.now(); (g.killTimes || (g.killTimes = [])).push(g.lastKillAt); if (g.killTimes.length > 3000) g.killTimes.splice(0, 1000); } // killTimes: the keeper
        // a real-DPS measurement is running: keep this character's own hits
        if (ev.type === 'refineResult') HUB.refineResult(g, ev);
        if (ev.type === 'hit') { HUB.fightHit(g, ev); HUB.selftest.combatHit(id, ev); HUB.abHit(g, ev); }
        if (ev.type === 'kill' && g.ab && g.ab.phase) HUB.abBucket(g).kills++;
        if (ev.type === 'kill' && g.fight && ev.target === HUB.pretty(g.fight.mob)) HUB.fightEnd(g, true);
        if (ev.type === 'hit' && g.measure && Date.now() < g.measure.until) { const m = g.measure; if (!m.first) m.first = Date.now(); m.last = Date.now(); m.hits.push({ dmg: ev.dmg, sid: ev.sid, mob: ev.mob, pet: ev.pet, crit: ev.crit }); }
        if (g.alerts.has('idle')) HUB.setAlert(id, 'idle', false);
        break;
      case 'humanCheck':
        g.humanCheck = true;
        HUB.setAlert(id, 'human', true, '🧩 เกมขอให้ยืนยันว่าเป็นคน · เปิดหน้าเกมแล้วทำให้เสร็จ (BinderDash ไม่ทำแทน)');
        break;
      case 'humanResult':
        if (ev.ok) { g.humanCheck = false; HUB.setAlert(id, 'human', false); }
        break;
      case 'self':
        if (typeof ev.weightPct === 'number') {
          // two steps: nearly full (default 90%) and full (default 95%: AUTO stops picking up loot)
          const w = ev.weightPct;
          if (w >= s.weightCriticalPct && !g.alerts.has('weightFull')) {
            HUB.setAlert(id, 'weightFull', true, `🎒 กระเป๋าเต็ม ${Math.round(w)}% · เก็บของไม่ได้แล้ว ขาย/ย่อย/ฝากของด่วน`);
          } else if (w >= s.weightFullPct && w < s.weightCriticalPct && !g.alerts.has('weight')) {
            HUB.setAlert(id, 'weight', true, `🎒 กระเป๋าหนัก ${Math.round(w)}% · ใกล้เต็ม`);
          }
          if (w < s.weightCriticalPct - 2 && g.alerts.has('weightFull')) HUB.setAlert(id, 'weightFull', false);
          if (w < s.weightFullPct - 5 && g.alerts.has('weight')) HUB.setAlert(id, 'weight', false);
        }
        if (ev.dead && !g.deadSince) g.deadSince = Date.now(); // a death the event stream missed
        if (ev.dead && !g.alerts.has('death') && Date.now() - g.deadSince > 10000) HUB.setAlert(id, 'death', true, 'ตัวละครตายค้าง (เกิน 10 วิ)');
        else if (ev.dead === false && g.alerts.has('death')) HUB.setAlert(id, 'death', false);
        if (ev.dead === false && g.deadSince && Date.now() - g.deadSince > 15000) g.deadSince = 0; // up (the revive message was missed)
        break;
      case 'death':
        g.autoAtDeath = !!g.data.stats.auto || Date.now() - (g.lastCastAt || 0) < 20000; // casting until the death = it was fighting (the page may show AUTO off already)
        { const n0 = Date.now(); g.deathLog = (g.deathLog || []).filter((t) => n0 - t < 3600000); if (!g.deathLog.length || n0 - g.deathLog[g.deathLog.length - 1] > 1500) g.deathLog.push(n0); }
        if (g.lastDeathAt && Date.now() - g.lastDeathAt < 1500) break; // the same death, second message
        g.lastDeathAt = Date.now(); g.deadSince = g.lastDeathAt;
        HUB.selftest.count(id, 'deaths');
        HUB.deathLoopCheck(id, g);
        // a death that gets up again in a few seconds is not news (it was 940 notifications in a few days):
        // the alert / notification only comes when it is still lying dead after 10 s
        clearTimeout(g.deathAlertTimer);
        { const by = ev.by; const at = g.deadSince;
          g.deathAlertTimer = setTimeout(() => { if (g.deadSince === at) HUB.setAlert(id, 'death', true, by ? `ตัวละครตายค้าง (เกิน 10 วิ) · โดย ${by}` : 'ตัวละครตายค้าง (เกิน 10 วิ)'); }, 10000); }
        g.respawnTries = 0; g.respawnClicked = false; g.respawnWhy = false; g.respawnSends = 0; // a new death: start over (send again)
        HUB.backupRespawn(id);
        break;
      case 'revive':
        if (g.respawnTries) HUB.selftest.count(id, 'respawnOk');
        g.respawnClicked = false; g.respawnWhy = false;
        setTimeout(() => HUB.backupRespawn(id, 0), 2500); // a death screen that shows up after the revive gets closed
        // AUTO was on at the death and is off once up again: back on. A log (3 Dec 22:25): after a respawn the Mage stood still for
        // 14 hours (4 damage/s, reflect only), AUTO was not running any more and nothing put it back
        if (g.autoAtDeath) setTimeout(async () => {
          try {
            if (!g.inGame || g.status !== 'online' || g.data.stats.dead || !HUB.isFieldMap(HUB.mapOf(g)) || HUB.inRaid(g)) return;
            const ui = await HUB.liveUi(id); if (ui.auto || ui.sleeping || g.potionStopped) return;
            HUB.log.info(`acc ${id}: AUTO was on at the death and is off after the respawn -> AUTO on`); HUB.selftest.count(id, 'autoAfterRespawn');
            await HUB.gameCommand(id, 'auto', {}); g.autoSeenOffAt = Date.now();
          } catch { /* the stuck check catches it within minutes */ }
        }, 3000);
        if (g.deadSince) { const ms = Date.now() - g.deadSince; HUB.selftest.count(id, 'revives'); HUB.selftest.count(id, 'deadMs', ms); HUB.log.info(`acc ${id}: up again after ${(ms / 1000).toFixed(1)} s${ev.here ? ' (the game\'s own)' : ''}`); g.deadSince = 0; } // how long it lay dead
        clearTimeout(g.deathAlertTimer);
        if (g.alerts.has('death')) HUB.setAlert(id, 'death', false);
        g.respawnTries = 0;
        if (ev.here) HUB.selftest.count(id, 'autoRespawned');
        if (ev.here) { g.autoRespawns = (g.autoRespawns || 0) + 1; HUB.log.info(`acc ${id}: respawned in place by the game's Auto Respawn (-${ev.fee} G)`); }
        break;
      case 'chat':
        if (ev.channel === 'whisper' && !ev.mine && !ev.backlog) HUB.notify(id, 'whisper', `กระซิบจาก ${ev.from}: ${ev.text}`);
        break;
      case 'party':
        HUB.notify(id, 'party', ev.text || `${ev.from} ชวน/ขอเข้าปาร์ตี้`);
        break;
      case 'card':
        HUB.notify(id, 'card', `🃏 ได้การ์ด ${ev.mob}${ev.level ? ` Lv ${ev.level}` : ''}`);
        break;
      case 'rareDrop':
        HUB.notify(id, 'rareDrop', `✨ ดรอปหายาก: ${ev.item}`);
        break;
      case 'loot':
        // something that isn't a plain monster drop: ask the market what it's worth, notify if it's worth it
        if (ev.worthChecking && ev.id) { g.valuableWait.set(ev.id, { qty: ev.qty, at: Date.now() }); HUB.requestPrice(id, ev.id); }
        break;
      case 'fieldBosses': onFieldBosses(ev.list); break;
      case 'myListings': HUB.onMyListings(id, ev.list, ev); break;
      case 'marketResult': g.lastMarket = { ok: ev.ok, reason: ev.reason, at: Date.now() }; break;
      case 'sold': if (!ev.auto && ev.silver > 0) g.soldSilver = (g.soldSilver || 0) + ev.silver; break; // the NPC shop's answer (Gold earned)
      case 'worldEvent': onWorldEvent(ev); break;
      case 'newType':
        HUB.log.info(`acc ${id}: new server message type from the game: ${ev.name} (fields: ${ev.fields.join(', ') || '-'})`);
        break;
      case 'beacon': HUB.beacon = { stage: ev.stage, goal: ev.goal, total: ev.total, buffUntil: ev.buffUntil, at: Date.now() }; break;
      case 'pass':
      case 'mail': {
        if (ev.type === 'mail') g.mailSeen = { giftIds: ev.giftIds || [], at: Date.now() };
        if (ev.type === 'pass') g.passSeen = { daily: ev.daily || [], weekly: ev.weekly || [], bonus: ev.bonus || 0, at: Date.now() };
        // once a day per account, when there is something new to collect. At midnight several pass / mail
        // messages come in a row (the count goes 1, 2, 3): wait 10 s and say it once with the total
        clearTimeout(g.rewardsTimer);
        g.rewardsTimer = setTimeout(() => {
          const w = g.data.rewardsWaiting();
          const day = new Date().toDateString();
          const [lastDay, lastCount] = (g.rewardsNotified || ':0').split(':');
          if (w.total > 0 && (lastDay !== day || w.total > Number(lastCount))) {
            g.rewardsNotified = `${day}:${w.total}`;
            HUB.notify(id, 'daily', `🎁 มีของรอรับ: ${[w.pass ? `ภารกิจ Pass ${w.pass}` : null, w.mail ? `จดหมาย ${w.mail} ฉบับ` : null].filter(Boolean).join(' · ')}`);
          }
        }, 10000);
        break;
      }
      case 'worldBoss': HUB.onWorldBoss(ev); break;
      case 'roamMinis': { // a Nacreon mini-boss that changes map every respawn: say where it stands now (once per monster + map)
        const seen = HUB.roamSeen || (HUB.roamSeen = new Set());
        for (const m of ev.list) {
          const key = `${m.mob}@${m.map}`; if (seen.has(key)) continue;
          seen.add(key); if (seen.size > 400) seen.clear();
          if (HUB.store.data.settings.notify.fieldBoss !== false && seen.size > ev.list.length) HUB.notify(null, 'fieldBoss', `♛ Mini-boss ${m.name}${m.lv ? ' Lv ' + m.lv : ''} ย้ายมาอยู่ที่ ${HUB.mapName(m.map)}`); // not for what the first message already holds
        }
        break;
      }
      case 'roamSample': HUB.log.info(`acc ${id}: roaming mini-bosses: ${ev.n} in the list, e.g. ${ev.sample}`); break;
      case 'raidFound': // 30 s to press "ready" in the game, or the queue locks: say it once per group
        if (ev.status === 'ready' && !ev.okMe && g.raidSaid !== ev.id) { g.raidSaid = ev.id; const sec = Math.max(0, Math.round((ev.readyBy - Date.now()) / 1000)); HUB.notify(id, 'raid', `🏰 พบกลุ่ม Raid ${ev.boss} (${ev.members} คน) · กด "พร้อม" ในเกมภายใน ${sec || 30} วินาที ไม่งั้นล็อกคิว`); HUB.log.info(`acc ${id}: raid group found: ${ev.boss}, ${ev.members} members, ${sec} s to press ready`); }
        break;
      case 'raidLock': if (g.raidLockAt !== ev.until) { g.raidLockAt = ev.until; HUB.notify(id, 'raid', `🏰 ล็อกคิว Raid อีก ${Math.max(1, Math.round((ev.until - Date.now()) / 1000))} วินาที (ไม่ได้กดพร้อม)`); } break;
      case 'channels': g.channels = { counts: ev.counts, lockMs: ev.lockMs, at: Date.now() }; break;
      case 'hunt': g.hunt = { day: ev.day, prog: ev.progById || {}, claimed: ev.claimedIds || [], at: Date.now() }; break;
      case 'market': {
        let askedId = ev.id;
        if (ev.fromBoard && g.priceAsks && g.priceAsks.length) {
          // answers come back in the order asked: tie this answer to the bag piece that was asked
          const i = g.priceAsks.findIndex((a) => a.id === ev.id);
          const ask = i >= 0 ? g.priceAsks.splice(i, 1)[0] : g.priceAsks.shift();
          if (ask && ask.id !== ev.id && Date.now() - ask.at < 8000) {
            askedId = ask.id; HUB.selftest.count(id, 'priceRemapped');
            const copy = { ...ev, id: ask.id };
            for (const [, o] of HUB.games) o.data.ingest(copy);
          }
        }
        // prices are the same for every account on the server
        for (const [, other] of HUB.games) if (other !== g) other.data.ingest(ev);
        HUB.marketShare(ev); // the market bot: one answer for every piece of this kind + grade in every bag
        HUB.marketWatchSeen(ev);
        const wKey = g.valuableWait.has(ev.id) ? ev.id : askedId;
        const wait = g.valuableWait.get(wKey);
        if (wait) {
          g.valuableWait.delete(wKey);
          // the central market's price for this kind + grade (cheapest listing now, like the board),
          // never NPC prices; only from the threshold up (default 1,000,000 Gold)
          const G = (n) => Math.round(n).toLocaleString('en-US');
          // the same price again is not news (a 4-day log had ~5,000 of these lines): say it when it changes or every 30 min
          HUB.priceSaid = HUB.priceSaid || new Map(); const pk = ev.key || ev.id; const ps = HUB.priceSaid.get(pk);
          if (!ps || ps.price !== ev.price || Date.now() - ps.at > 30 * 60000) { HUB.priceSaid.set(pk, { price: ev.price, at: Date.now() }); HUB.log.info(`acc ${id}: market price ${pk}: ${ev.price ?? '-'} G (${ev.basis || 'no data'})`); }
          // worth = the lower of the last sale and the cheapest listing: 16 Dec log, a Magic leather "~40,000,000" from one odd sale while
          // it was listed at 2,000,000, and an Essence "404,000,000"
          const worth = ev.q ? (ev.q.sellable ? ev.q.ask : 0) : ev.last > 0 && ev.low > 0 ? Math.min(ev.last, ev.low) : ev.price;
          if (worth && worth * wait.qty >= s.valuableMinGold) {
            HUB.notify(id, 'valuable', `💰 ดรอป ${ev.item}${wait.qty > 1 ? ' x' + wait.qty : ''} · ตลาดกลาง ~${G(worth)} G${wait.qty > 1 ? '/ชิ้น' : ''}${ev.q ? ` · ขายจริง ${ev.q.sold14} ครั้งใน 14 วัน` : ev.last ? ` · ขายจริงล่าสุด ${G(ev.last)} G` : ''}${ev.low ? ` · ถูกสุดตอนนี้ ${G(ev.low)} G` : ''}`);
          }
        }
        break;
      }
      case 'info':
        if (/^เลเวลอัป/.test(ev.text)) HUB.notify(id, 'levelUp', `🎉 ${ev.text}`);
        // only the server's notices answer a command (not our own level-up lines etc.)
        if (ev.notice) { g.lastNotice = { text: ev.text, at: Date.now() }; const wm = /(?:วาร์ป|warp)[^0-9]{0,40}(\d+)\s*(?:วินาที|วิ|s\b)/i.exec(ev.text || ''); if (wm) g.warpWaitMs = Math.min(60000, (Number(wm[1]) + 1) * 1000); } // a warp cooldown the game named
        break;
      case 'patch': {
        // the game's server restarts soon (maintenance / a new build): the page refreshes by itself; the reconnect above covers a long
        // one. Said once for all accounts.
        g.patch = ev.inMs > 0 ? { kind: ev.kind, at: Date.now() + ev.inMs, build: ev.build } : null;
        if (!(ev.inMs > 0)) { HUB.log.info(`acc ${id}: the game called off its maintenance`); break; }
        const key = `${ev.kind}:${ev.build || Math.round((Date.now() + ev.inMs) / 300000)}`;
        HUB.patchSaid = HUB.patchSaid || new Set();
        if (HUB.patchSaid.has(key)) break;
        HUB.patchSaid.add(key);
        HUB.log.info(`acc ${id}: the game's server restarts in ${Math.round(ev.inMs / 1000)} s (${ev.kind}${ev.build ? ', build ' + ev.build : ''})`);
        HUB.notify(null, 'maintenance', `⚙ เกมจะ${ev.kind === 'drain' ? 'อัปเดตแพตช์ใหม่' : 'ปิดปรับปรุงสั้นๆ'} ในอีก ${Math.ceil(ev.inMs / 60000)} นาที · หน้าเกมรีเฟรชเอง แล้วโปรแกรมพากลับไปฟาร์มต่อ ถ้าปิดนานก็ลองต่อเองไม่หยุด`);
        break;
      }
      case 'bag':
        for (const it of ev.items || []) {
          const limit = s.itemWatch[it.name];
          const key = 'item:' + it.name;
          if (limit == null) { g.alerts.delete(key); continue; }
          if (it.qty < limit) HUB.setAlert(id, key, true, `${it.name} เหลือ ${it.qty} (ตั้งไว้ต่ำกว่า ${limit})`);
          else if (g.alerts.has(key)) HUB.setAlert(id, key, false);
        }
        break;
      default: break;
    }
  }
}

require('./features/commands');
require('./features/motion');

// ---------- auto reconnect ----------
// The game reconnects ordinary drops by itself. On top of that BinderDash reloads the game
// page (the same as the game's own "reconnect" buttons, which call __hardReload) when:
//   the game says the connection was cut (4008) · it stays disconnected or stuck too long ·
//   the page crashed. The game then signs back in by itself and resumes AUTO.
// It never reconnects when the character is playing elsewhere (4001), was disconnected by
// the game's staff (4005), the game asks for a human check, or the sign-in has expired:
// those are notified for the player to handle.

function classifyVeil(veil) {
  if (!veil) return null;
  if (veil.includes('กำลังเล่นอยู่ที่อื่น')) return 'elsewhere';
  if (veil.includes('ถูกตัดการเชื่อมต่อโดย')) return 'staff';
  if (veil.includes('การเชื่อมต่อถูกตัด')) return 'cut';
  if (veil.includes('การเชื่อมต่อหลุด') || veil.includes('กำลังอัปเดตแพตช์')) return 'dropping';
  return null;
}

require('./features/reconnect');
const scheduleReload = (...a) => HUB.scheduleReload(...a);
const reconnectTick = () => HUB.reconnectTick();
const mins = (ms) => HUB.outageText(ms);

// What the game page shows: disconnect boxes, sign-in screen. Called with every snapshot.
function watchScreen(id, snap) {
  const g = HUB.rt(id);
  const scr = (snap && snap.screen) || {};
  const kind = classifyVeil(scr.veil);
  if (kind !== g.veil) { if (kind || g.veil) HUB.log.info(`acc ${id}: game screen ${g.veil || '-'} -> ${kind || '-'}`); g.veil = kind; }
  HUB.setAlert(id, 'elsewhere', kind === 'elsewhere', 'ตัวละครนี้ถูกเปิดที่อื่น (แท็บ/เครื่องอื่น) · ไม่ต่อใหม่เองเพื่อไม่ให้แย่งกัน');
  HUB.setAlert(id, 'staff', kind === 'staff', 'ถูกตัดการเชื่อมต่อโดยทีมงานเกม · ไม่ต่อใหม่เอง');
  if (kind === 'cut') scheduleReload(id, 'เกมตัดการเชื่อมต่อ', 45000);
  // sign-in screen on an account that was signed in before = the sign-in expired
  const acc = HUB.account(id);
  if (snap && snap.ready && acc && !acc.signedIn) { acc.signedIn = true; HUB.store.save(); }
  HUB.setAlert(id, 'login', !!(scr.login && acc && acc.signedIn), 'ต้องล็อกอินใหม่ (การล็อกอินหมดอายุ) · เปิดหน้าเกมแล้วล็อกอิน');
  if (snap && snap.ready) {
    if (g.status === 'reconnecting') HUB.log.info(`acc ${id}: back in the game after reconnect`);
    if (g.downSince && !g.veil && g.status !== 'disconnected' && g.status !== 'offline') { // the game's own "reconnecting" box is not back yet
      const out = Date.now() - g.downSince;
      HUB.log.info(`acc ${id}: back in the game after ${Math.round(out / 1000)} s out`);
      if (out >= 15 * 60000) HUB.notify(id, 'disconnect', `✅ กลับเข้าเกมแล้ว หลังหลุดไป ${mins(out)} · ระบบพากลับไปฟาร์มต่อเอง`);
      g.downSince = 0; g.downSaid = null; g.rcAttempts = [];
    }
    for (const k of ['crash', 'reconnectLimit']) if (g.alerts.has(k) && g.status !== 'crashed') HUB.setAlert(id, k, false);
  }
}

// one line per online account every 30 minutes: where it is, what drives it, what it earns, how the page is (a log is read
// afterwards by someone who was not there: this is the picture of each account at that time)
function healthTick() {
  const now = Date.now();
  for (const [id, g] of HUB.games) {
    if (!g.inGame || g.demo || g.status !== 'online') continue;
    try {
      const st = g.data.stats; const r = g.data.rates(now);
      const f = HUB.farmSummary(id, st.level || 0, Math.floor(now / 60000) - 60).find((x) => x.map === HUB.mapOf(g));
      HUB.log.info(`acc ${id}: health ${st.job || '?'} Lv${st.level || '?'} on ${HUB.mapOf(g) || '?'} · driver ${HUB.driverOf(g) || 'farm'} · kills ${Math.round(r.killsPerHour || 0)}/h · net ${f ? f.netHr : '-'} G/h · deaths ${(g.deathLog || []).filter((t) => now - t < 3600000).length} in the last hour · dps ${Math.round(r.dpsNow || 0)} · page ${g.memoryMB || '-'} MB · ping ${(g.data.net && g.data.net.ping) || '-'} ms · alerts [${[...g.alerts].join(',')}]`);
    } catch { /* a number missing: skip this account this time */ }
  }
}
// ---------- logging of state changes (status, game build / read health) ----------
function logChanges() {
  for (const [id, g] of HUB.games) {
    if (g.loggedStatus !== g.status) {
      if (g.loggedStatus !== undefined || g.status !== 'closed') HUB.log.info(`acc ${id}: status ${g.loggedStatus || '-'} -> ${g.status}`);
      g.loggedStatus = g.status;
    }
    if (!g.inGame || g.demo || (g.inGameAt && Date.now() - g.inGameAt < 60000)) continue; // the HUD is still drawing just after loading
    const h = g.adapter.health();
    const key = JSON.stringify([h.build, h.ok, h.problems]);
    if (g.loggedHealth !== key && (h.build || !h.ok)) {
      g.loggedHealth = key;
      if (h.build && !h.knownBuild) HUB.buildCheck(id, g, h.build); // a build this version was not checked against: test once, say the result
      if (h.ok) HUB.log.info(`acc ${id}: game build ${h.build || '?'}${h.knownBuild ? '' : ' (not tested yet)'}, data reads fine`);
      else if (!g.healthWarnAt || Date.now() - g.healthWarnAt > 30 * 60000) { g.healthWarnAt = Date.now(); HUB.log.warn(`acc ${id}: game build ${h.build || '?'} data problems: ${h.problems.join(' | ')}`); }
    }
  }
}

// ---------- world events (EXP/drop boosts; the same for every account) ----------
const worldEvents = new Map(); // key -> { active, next }
function onWorldEvent(ev) {
  const before = worldEvents.get(ev.key);
  worldEvents.set(ev.key, { active: ev.active, next: ev.next || null });
  const startedNow = ev.active && (!before || !before.active || before.active.id !== ev.active.id);
  // a start we see live (or the server says it just began), not one already running at login
  if (startedNow && (before || ev.fresh)) {
    const left = ev.active.endsAt ? Math.round((ev.active.endsAt - Date.now()) / 60000) : 0;
    HUB.notify(null, 'event', `🔥 อีเวนต์ ${ev.active.name} เริ่มแล้ว${ev.active.perks.length ? ` · ${ev.active.perks.join(' · ')}` : ''}${left > 0 ? ` · ${left >= 120 ? Math.round(left / 60) + ' ชม.' : left + ' นาที'}` : ''}`);
    HUB.log.info(`world event started: ${ev.key} ${ev.active.id}`);
  }
  HUB.pushState();
}
HUB.eventsView = function eventsView() {
  const now = Date.now(); const r5 = (ms) => Math.round(ms / 5000) * 5000; // 5 s steps: the state only changes when the display would
  return [...worldEvents.values()].flatMap((e) => [
    e.active && (!e.active.endsAt || e.active.endsAt > now) ? { name: e.active.name, perks: e.active.perks, endsInMs: e.active.endsAt ? r5(e.active.endsAt - now) : 0, live: true } : null,
    e.next && e.next.startsAt > now ? { name: e.next.name, perks: [], startsInMs: r5(e.next.startsAt - now), live: false } : null,
  ]).filter(Boolean).concat(HUB.beacon && HUB.beacon.buffUntil > now ? [{ name: 'บัฟ Tidewatch Beacon (ทั้งเซิร์ฟ)', perks: ['EXP / Job EXP +25%', 'ขยะมอน +25%'], endsInMs: r5(HUB.beacon.buffUntil - now), live: true }] : []);
};

// gear that may go on the market: not locked, not bound
require('./features/market-listings');

// ---------- every account at once (only what the player pressed) ----------
async function commandAll(cmd, arg) {
  const results = [];
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo) continue;
    const name = g.data.stats.name || HUB.account(id).name;
    let r;
    if (cmd === 'autoOn' || cmd === 'autoOff') {
      const want = cmd === 'autoOn';
      r = (await HUB.liveUi(id)).auto === want ? { ok: true, skipped: true } : await HUB.gameCommand(id, 'auto', {});
    } else if (cmd === 'sleep') {
      r = (await HUB.liveUi(id)).sleeping ? { ok: true, skipped: true } : await HUB.gameCommand(id, 'sleep', {});
    } else if (cmd === 'buy') {
      r = await HUB.gameCommand(id, cmd, arg);
    } else {
      r = { ok: false, error: 'ไม่รู้จักคำสั่ง' };
    }
    results.push({ id, name, ...r });
    // eslint-disable-next-line no-await-in-loop
    await HUB.sleep(300); // one after another, like a person clicking
  }
  HUB.log.info(`all accounts: ${cmd} -> ${results.map((r) => `${r.id}:${r.ok ? (r.skipped ? 'skip' : 'ok') : 'fail'}`).join(' ') || 'no account in game'}`);
  return results;
}

// Start BinderDash when Windows starts (with "open all accounts on start" = fully hands-off)
function applyStartWithWindows() {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return;
  try { app.setLoginItemSettings({ openAtLogin: !!HUB.store.data.settings.startWithWindows }); } catch (err) { HUB.log.warn('login item:', err.message); }
}

require('./features/telegram-remote');

// ---------- bosses (the same for every account on the server) ----------
HUB.bosses = { field: new Map(), world: new Map(), sent: new Set(), queriedAt: 0 };

function onFieldBosses(list) {
  const now = Date.now();
  for (const b of list) {
    const key = `${b.mobType}@${b.map}`;
    const before = HUB.bosses.field.get(key);
    HUB.bosses.field.set(key, { ...b, seenAt: now });
    // up now, and it wasn't before (first sight doesn't count: no spam on start)
    if (before && before.until > now && !b.until && !b.closed) HUB.bossUp(b);
  }
  HUB.pushState();
}

require('./features/potions');

require('./features/respawn');

require('./features/market-watch');

require('./features/combat');

require('./features/farm');

require('./features/rewards');


require('./features/bounty');

require('./features/worldboss');
require('./features/calibration');
require('./features/spam');
require('./features/refine');
require('./features/gamedata');
require('./features/guard');
require('./features/boss-loot');
require('./features/bag');
require('./features/health');
require('./features/advisor');
require('./features/price-check');
require('./features/market-bot');
require('./features/auditor');
require('./features/keeper');
require('./features/listing-check');
require('./features/watcher');
require('./features/screens');
require('./features/gear-wishlist');
require('./features/by-name');
require('./features/assistant');
require('./features/farm-lab'); // Farm Lab: farm A vs B on the measured minutes (read-only)
require('./features/market-ledger'); // Market Ledger: net Gold after the market tax (maths only, nothing sent to a game)
require('./features/approvals'); // one confirm step: salvage / sell / market take-down / restart (app + Telegram)
require('./features/overnight'); // "สรุปเมื่อคืน": a line a minute per account in userData/journal, summarized read-only

// ---------- problem report ----------
function makeReport() {
  const s = HUB.store.data.settings;
  const os = require('os');
  const lines = [
    `BinderDash ${app.getVersion()} · Electron ${process.versions.electron} · Chrome ${process.versions.chrome}`,
    `Windows/OS: ${os.type()} ${os.release()} ${os.arch()} · RAM ${Math.round(os.totalmem() / 1073741824)} GB · CPU ${os.cpus().length} cores`,
    `เวลา: ${new Date().toString()}`,
    `ทดสอบกับเกม build: ${KNOWN_BUILDS.join(', ')}`,
    `ชนิดข้อความใหม่จากเกม: ${[...new Set([...HUB.games.values()].flatMap((g) => [...g.adapter.newTypes.keys()]))].join(', ') || '-'}`,
    '',
    '== บัญชี ==',
    ...HUB.store.data.accounts.map((a) => {
      const g = HUB.rt(a.id);
      const h = g.inGame ? g.adapter.health() : null;
      return `#${a.id} status=${g.status} alerts=[${[...g.alerts].map((k) => k.replace(/:.*/, ':…')).join(',')}] mem=${g.memoryMB || '-'}MB`
        + (h ? ` build=${h.build || '?'} ok=${h.ok} frames=${h.frames}${h.problems.length ? ` problems=${h.problems.join(' | ')}` : ''}` : '');
    }),
    '',
    '== ตั้งค่า (ไม่มี KEY) ==',
    JSON.stringify({ ...s, telegram: { connected: !!(s.telegram.token && s.telegram.chatId) }, itemWatch: Object.keys(s.itemWatch || {}).length }),
    '',
    '== log ล่าสุด ==',
    HUB.log.tail(400),
  ];
  const file = HUB.path.join(HUB.log.dir(), `report-${new Date().toISOString().replace(/[:.]/g, '-')}.txt`);
  HUB.fs.writeFileSync(file, HUB.log.redactSecrets(lines.join('\n')));
  HUB.log.info('problem report written');
  shell.showItemInFolder(file);
  return file;
}

// ---------- demo mode ----------
function demoTick() {
  const on = HUB.store.data.settings.demo;
  HUB.store.data.accounts.forEach((a, i) => {
    const g = HUB.rt(a.id);
    const open = g.win && !g.win.isDestroyed();
    if (on && !open) {
      if (!g.demo) { g.demo = new DemoFeed(i); g.data.reset(); }
      handleEvents(a.id, g.demo.tick());
    } else if (g.demo) {
      g.demo = null;
      g.data.reset();
    }
  });
  HUB.pushState();
}

// Memory used by each game window (shown on the account list)
function updateMemory() {
  const byPid = new Map(app.getAppMetrics().map((m) => [m.pid, m]));
  for (const [, g] of HUB.openGames()) {
    const m = byPid.get(g.win.webContents.getOSProcessId());
    g.memoryMB = m && m.memory ? Math.round(m.memory.workingSetSize / 1024) : null;
  }
}

// ---------- periodic checks ----------
function tick() {
  updateMemory();
  const s = HUB.store.data.settings;
  const now = Date.now();
  for (const [id, g] of [...HUB.openGames(), ...[...HUB.games].filter(([, x]) => x.demo)]) {
    // supplies about to run out at the current rate (potions, arrows ...)
    const low = new Set();
    // potions: what is on the game's hotbar (belt), counted over every quality grade
    HUB.readBelt(id, g);
    const potionIds = new Set(HUB.POTIONS.map((p) => p.id));
    const belt = (g.belt || []).filter((b) => potionIds.has(b));
    // the hotbar not read yet (the first seconds after a start): no potion alert at all. A log (3 Dec) had low alerts for every bag
    // potion of every account at each start (cash potions the hotbar never uses), taken back 15 s later when the hotbar was read
    const beltKnown = !!g.belt || g.demo || (g.inGameAt && now - g.inGameAt > 120000); // a hotbar that can not be read: the bag, as before
    const watch = !beltKnown ? [] : belt.length ? belt : [...new Set([...(g.adapter.inv ? g.adapter.inv.keys() : [])].map(HUB.baseOf).filter((b) => potionIds.has(b)))];
    // a fixed count, not a forecast: steady whatever the pace (every quality grade counted, like the hotbar)
    const below = Math.max(1, Number((s.autoBuy || {}).below) || 50);
    for (const pid of watch) {
      let qty = 0; if (g.adapter.inv) for (const [k, q] of g.adapter.inv) if (HUB.baseOf(k) === pid) qty += q || 0;
      const p = HUB.POTIONS.find((x) => x.id === pid);
      const key = 'potion:' + pid;
      if (qty <= below) {
        low.add(key);
        const willBuy = belt.includes(pid) && (s.autoBuy || {}).on && HUB.isPremium(id, g) && p.shop !== false && !(p.lv && Number(g.data.stats.level) < p.lv);
        if (!g.alerts.has(key)) HUB.setAlert(id, key, true, `${p.name}${belt.includes(pid) ? ' (ช่องลัด)' : ''} เหลือ ${qty} ขวด (ตั้งไว้ซื้อเมื่อเหลือ ${below})`, willBuy);
        if (belt.includes(pid)) HUB.autoBuyPotion(id, g, p); // buy only what the hotbar really uses
      }
    }
    for (const row of g.data.detail(now).bag) {
      if ((row.ids || []).some((x) => potionIds.has(HUB.baseOf(x.id)))) continue; // potions: done above
      const key = 'potion:' + row.name;
      if (row.minutesLeft != null && row.minutesLeft < s.potionMinutes) {
        low.add(key);
        if (!g.alerts.has(key)) HUB.setAlert(id, key, true, `${row.name} จะหมดในอีก ~${Math.max(1, Math.round(row.minutesLeft))} นาที (เหลือ ${row.qty})`);
        HUB.autoBuyPotion(id, g, row);
      } else if (g.alerts.has(key)) HUB.setAlert(id, key, false);
    }
    // opt-in: no HP potion left on the hotbar and the character dies again and again (a log: a Mage died every 15 s for 5 hours with the
    // shop blocked by a full bag): AUTO off, so it stops walking into monsters; potions back -> AUTO on again
    if (s.stopNoPotion && g.inGame && !g.demo) {
      const hp = belt.filter((pid) => (HUB.POTIONS.find((x) => x.id === pid) || {}).kind === 'hp');
      let hpQty = 0; if (hp.length && g.adapter.inv) for (const [k, q] of g.adapter.inv) if (hp.includes(HUB.baseOf(k))) hpQty += q || 0;
      const dead5 = (g.deathLog || []).filter((t) => now - t < 5 * 60000).length;
      if (hp.length && hpQty === 0 && dead5 >= 6 && !g.potionStopped) {
        g.potionStopped = true;
        HUB.setAuto(id, false).catch(() => {});
        HUB.log.info(`acc ${id}: no HP potion left and ${dead5} deaths in 5 min -> AUTO off until potions are back`);
        HUB.notify(id, 'potion', '🧪 ยา HP หมดและตายซ้ำ · ปิด AUTO ให้แล้ว จะเปิดใหม่เมื่อมียา');
      } else if (g.potionStopped && hpQty > 0) {
        g.potionStopped = false;
        HUB.setAuto(id, true, { unlessSleeping: true }).catch(() => {});
        HUB.log.info(`acc ${id}: HP potions are back (${hpQty}) -> AUTO on`);
      }
    }
    // an alert for a supply that is no longer in the bag (or renamed) must not stay forever
    for (const key of [...g.alerts]) if (key.startsWith('potion:') && !low.has(key)) HUB.setAlert(id, key, false);
    // Premium running out
    const until = g.data.premiumUntil;
    const left = until ? until - now : 0;
    if (left > 0 && left < 30 * 60 * 1000) { if (!g.alerts.has('premium')) HUB.setAlert(id, 'premium', true, `Premium จะหมดในอีก ${Math.ceil(left / 60000)} นาที`); }
    else if (g.alerts.has('premium')) HUB.setAlert(id, 'premium', false);
  }
  for (const [id, g] of HUB.openGames()) {
    if (g.status === 'maintenance') {
      // retry every 2 minutes so the account comes back by itself after maintenance
      if (now - g.loadedAt > 2 * 60 * 1000) g.win.webContents.reload();
      continue;
    }
    if (g.status === 'crashed') continue;
    const graceOver = g.loadedAt && now - g.loadedAt > 30 * 1000;
    if (graceOver && g.closedSince && now - g.closedSince > s.disconnectSeconds * 1000) {
      g.status = 'disconnected';
      HUB.setAlert(id, 'disconnect', true, `หลุดจากเซิร์ฟเวอร์เกิน ${s.disconnectSeconds} วินาที`);
    }
    // Auto Play probably stopped: no hits for N minutes (only while connected and alive).
    // Until hits can be read from the game, fall back to "no data at all".
    const lastActivity = HUB.lastAction(g) || g.lastMsgAt;
    if (g.status === 'online' && !g.alerts.has('death') && !HUB.inRaid(g) && lastActivity && now - lastActivity > s.idleMinutes * 60 * 1000) { // not in a Raid room: AUTO there hits nothing
      HUB.setAlert(id, 'idle', true, HUB.lastAction(g) ? `ไม่ได้ร่ายสกิลหรือฆ่ามอนเลย ${s.idleMinutes} นาที · Auto Play น่าจะหยุด` : `ไม่มีข้อมูลจากเกม ${s.idleMinutes} นาที · AUTO อาจหยุด`);
    }
    // Give back RAM: a game page grows ~600-700 MB an hour and stutters, then stops, near 5 GB (a 10-hour log).
    // Reload it past the limit (at most every 30 min, one account at a time), not while it travels, is at a boss
    // or lies dead; small warnings (potions, bag weight) do not hold it back. AUTO is switched back on after.
    const minorOnly = [...g.alerts].every((k) => /^(potion|item|weight|weightFull|idle)/.test(k));
    const dr = HUB.driverOf(g);
    const busy = (dr && dr !== 'bounty') || (g.bounty && g.bounty.on && g.bounty.phase === 'travel') || g.data.stats.dead;
    const otherReloading = [...HUB.games.values()].some((o) => o !== g && o.ramReloadAt && now - o.ramReloadAt < 90 * 1000);
    if (s.autoRam && g.memoryMB > s.ramLimitMB && g.status === 'online' && minorOnly && !busy && !otherReloading
        // as seldom as it can be: a fresh renderer takes ~30-40 s out of the farming. Once past the limit it waits 2 hours since the
        // last one; far past the limit (+1500 MB: the page then freezes for seconds) it does not wait
        && (!g.ramReloadAt || now - g.ramReloadAt > 2 * 3600 * 1000 || g.memoryMB > s.ramLimitMB + 1500)) {
      g.ramReloadAt = now;
      const mb = g.memoryMB;
      HUB.log.info(`acc ${id}: game page uses ${mb} MB (limit ${s.ramLimitMB}) -> reload to give the memory back`);
      g.data.log('other', `หน้าเกมใช้ RAM ${mb} MB เกิน ${s.ramLimitMB} MB · โหลดใหม่เพื่อคืน RAM`);
      HUB.liveUi(id).then((ui) => {
        g.autoBeforeReload = !!ui.auto;
        // a reload keeps the same renderer process and its memory (measured: 470 MB stayed 470 MB, and the log of a day showed
        // 2500 MB after every "reload"); a new renderer process is what gives it back (470 MB -> 88 MB)
        g.ramKill = Date.now();
        try { g.win.webContents.forcefullyCrashRenderer(); } catch { /* old Electron: reload below */ }
        setTimeout(() => { try { g.win.webContents.reload(); } catch { /* closed */ } }, 800);
        // safety: the page must talk to the game again within 90 s, else the normal reconnect takes over (status stays
        // "online" through a restart on purpose, so nothing else would notice a page that stayed blank)
        setTimeout(() => { if (!g.lastMsgAt || Date.now() - g.lastMsgAt > 60000) scheduleReload(id, 'หน้าเกมไม่กลับมาหลังคืน RAM', 1000); }, 90000);
        // back in the game: AUTO on again if it was on (the character is where it was: the server kept it there)
        // AUTO back on as soon as the game is up again: look every 4 s from 8 s on, 2 minutes at most
        setTimeout(() => { try { updateMemory(); HUB.log.info(`acc ${id}: page memory after the restart: ${mb} -> ${g.memoryMB || '?'} MB`); } catch { /* closed */ } }, 20000);
        for (let t = 8000; t <= 120000; t += 4000) {
          setTimeout(async () => { try { if (g.autoBeforeReload && g.inGame && !(await HUB.liveUi(id)).auto) { g.autoBeforeReload = false; await HUB.gameCommand(id, 'auto', {}); HUB.log.info(`acc ${id}: after the RAM reload: AUTO on again`); } } catch { /* page still loading: the next look */ } }, t);
        }
      }).catch(() => g.win.webContents.reload());
    }
  }
  HUB.pushState();
}

// ---------- dashboard ----------
// the app's theme (ตามระบบ / สว่าง / มืด): the windows' own background before the page paints (no flash), from the last choice
const THEME_BG = { light: '#f8f4ec', dark: '#171d19' };
function themeBg() {
  const p = (HUB.store && HUB.store.data.settings.uiTheme) || 'system';
  const { nativeTheme } = require('electron');
  return THEME_BG[p === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : p] || THEME_BG.light;
}
function createDashboard() {
  if (HUB.dashboard && !HUB.dashboard.isDestroyed()) { HUB.dashboard.show(); HUB.dashboard.focus(); return; }
  HUB.dashboard = new BrowserWindow({
    icon: APP_ICON,
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    title: 'BinderDash',
    autoHideMenuBar: true,
    backgroundColor: themeBg(),
    webPreferences: {
      preload: HUB.path.join(__dirname, 'preload-dashboard.js'),
      contextIsolation: true,
      sandbox: true,
    },
  });
  HUB.dashboard.loadFile(HUB.path.join(__dirname, 'dashboard', 'index.html'));
  HUB.dashboard.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && (input.control || input.meta) && input.shift && input.key.toLowerCase() === 'd') {
      toggleDashboard(); e.preventDefault();
    }
  });
  HUB.dashboard.on('closed', () => { HUB.dashboard = null; HUB.screensWatch([]); });
  // the game screens stop with the Dashboard out of sight (the page sends its list again when it is seen)
  for (const ev of ['hide', 'minimize']) HUB.dashboard.on(ev, () => HUB.screensWatch([]));
}
function toggleDashboard() {
  if (HUB.dashboard && !HUB.dashboard.isDestroyed() && HUB.dashboard.isVisible() && HUB.dashboard.isFocused()) HUB.dashboard.close();
  else createDashboard();
}

// ---------- settings window ----------
function openSettings(tab) {
  if (settingsWin && !settingsWin.isDestroyed()) {
    settingsWin.show(); settingsWin.focus();
    if (tab) settingsWin.webContents.send('settings:tab', tab);
    return;
  }
  settingsWin = new BrowserWindow({
    icon: APP_ICON,
    width: 860,
    height: 680,
    minWidth: 640,
    minHeight: 480,
    title: 'ตั้งค่า — BinderDash',
    autoHideMenuBar: true,
    backgroundColor: themeBg(),
    webPreferences: { preload: HUB.path.join(__dirname, 'preload-dashboard.js'), contextIsolation: true, sandbox: true },
  });
  settingsWin.loadFile(HUB.path.join(__dirname, 'dashboard', 'settings.html'), { hash: tab || '' });
  settingsWin.on('page-title-updated', (e) => e.preventDefault());
  settingsWin.on('closed', () => { settingsWin = null; });
}

// ---------- tray ----------
function updateTray() {
  if (!tray) return;
  const anyAlert = [...HUB.games.values()].some((g) => g.alerts.size > 0);
  tray.setImage(trayImg(anyAlert ? icons.alert : icons.normal));
  const open = HUB.openGames().length;
  tray.setToolTip(`BinderDash · เปิดอยู่ ${open} บัญชี${anyAlert ? ' · มีเรื่องต้องดู' : ''}`);
}
function toggleAllGames() {
  const open = HUB.openGames();
  const anyVisible = open.some(([, g]) => g.win.isVisible());
  for (const [id] of open) anyVisible ? hideGame(id) : showGame(id);
}
// macOS menu bar wants a small icon (about 18 pt); Windows takes the 32 px one as it is
const trayImg = (url) => { const img = nativeImage.createFromDataURL(url); return process.platform === 'darwin' ? img.resize({ width: 18, height: 18 }) : img; };
function createTray() {
  tray = new Tray(trayImg(icons.normal));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Dashboard', click: createDashboard },
    { label: 'ตั้งค่า', click: () => openSettings() },
    { label: 'ซ่อน/แสดงเกมทั้งหมด', click: toggleAllGames },
    { type: 'separator' },
    { label: 'ออกจากโปรแกรม', click: () => { quitting = true; HUB.store.data.openAtExit = []; HUB.store.save(); app.quit(); } }, // the player's own quit: nothing to bring back
  ]));
  tray.on('click', toggleAllGames);
  updateTray();
}

// ---------- dashboard API ----------
// ---------- Build Lab: the game's own damage calculator, in a hidden window on the game's site ----------
const { LAB_JS } = require('./build-lab');
let labWin = null;
let labReady = null;
HUB.labCall = function labCall(expr) {
  if (!labWin || labWin.isDestroyed()) {
    labWin = new BrowserWindow({ show: false, webPreferences: { partition: 'persist:lab', contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    labWin.on('closed', () => { labWin = null; labReady = null; });
    // any small page on the game's site will do: the lab imports the game's own module from there
    labReady = labWin.loadURL(new URL(gameUrl).origin + '/robots.txt').catch(() => {}).then(() => labWin.webContents.executeJavaScript(LAB_JS));
  }
  return labReady.then(() => labWin.webContents.executeJavaScript(expr, true))
    .catch((e) => { HUB.log.warn('build lab: ' + (e && e.message)); throw new Error('Build Lab: ' + String((e && e.message) || e).replace(/^.*Error: /, '')); });
};
const ME_JS = `(() => { const m = window.__game && window.__game.me(); if (!m) return null;
  const o = (v) => (v instanceof Map ? Object.fromEntries(v) : v && typeof v.toJSON === 'function' ? v.toJSON() : v);
  let traits = o(m.traits); try { if (typeof traits === 'string') traits = JSON.parse(traits); } catch { traits = {}; }
  let c2r = o(m.c2r); try { if (typeof c2r === 'string') c2r = JSON.parse(c2r); } catch { c2r = null; }
  let c2tr = o(m.c2tr); try { if (typeof c2tr === 'string') c2tr = JSON.parse(c2tr); } catch { c2tr = {}; }
  return { job: m.job, level: m.level, jobLevel: m.jobLevel, skillPoints: m.skillPoints, c2: m.c2 || '', c2r,
    stats: { str: m.str, agi: m.agi, vit: m.vit, int: m.int, dex: m.dex, luk: m.luk }, statPoints: m.statPoints,
    skills: o(m.skillLevels) || {}, evo: o(m.skillMods) || {}, traits: traits || {}, c2tr: c2tr || {},
    wRefine: m.wRefine || 0, sRefine: m.sRefine || 0, guildLevel: m.guildLevel || 0 }; })()`;

function handle(cmd, fn) { ipcMain.handle('dash:' + cmd, (_e, ...args) => fn(...args)); }

function registerIpc() {
  handle('state', () => publicState());
  handle('detail', (id) => {
    if (!HUB.account(id)) return null;
    watchedId = id;
    const g = HUB.rt(id);
    return { ...g.data.detail(), pending: g.pending.map((p) => ({ ...p, left: Math.max(0, p.at + HUB.LISTING_DELAY_MS - Date.now()) })) };
  });
  handle('open', (id) => {
    const nonPremiumWarning = HUB.openGames().length === 3;
    openGame(id);
    return { warnFreeLimit: nonPremiumWarning };
  });
  handle('show', (id) => showGame(id));
  handle('screens', (ids) => HUB.screensWatch(ids));
  handle('screen-input', (id, ev) => HUB.screenInput(id, ev));
  handle('reload', (id) => { const g = HUB.rt(id); HUB.userTouched(g); if (g.win && !g.win.isDestroyed()) g.win.webContents.reload(); });
  // the theme the player picked (theme.js): kept for the windows' background; nothing else reads it
  handle('ui-theme', (v) => { if (!['system', 'light', 'dark'].includes(v)) return false; const s = HUB.store.data.settings; if (s.uiTheme !== v) { s.uiTheme = v; HUB.store.save(); } for (const w of [HUB.dashboard, settingsWin]) if (w && !w.isDestroyed()) w.setBackgroundColor(themeBg()); return true; });
  handle('overnight-summary', (opts) => HUB.overnightSummary(opts || {}));
  handle('toggle-all', () => toggleAllGames());
  // the Dashboard's sleep view: hide the game windows that are showing (they keep playing; a hidden window
  // draws nothing, so the PC runs cooler and the other games smoother), show them again on the way out
  handle('sleep-mode', (on) => ipcSleep(on)); HUB.sleepView = (on) => ipcSleep(on); // the Telegram /windows too
  function ipcSleep(on) {
    sleepMode = !!on;
    if (sleepMode) {
      sleepShown = [];
      for (const [id, g] of HUB.openGames()) if (g.win && !g.win.isDestroyed() && g.win.isVisible()) { sleepShown.push(id); g.win.hide(); }
      HUB.log.info(`sleep view on: ${sleepShown.length} game window(s) hidden`);
    } else {
      for (const id of sleepShown) { const g = HUB.games.get(id); if (g && g.win && !g.win.isDestroyed()) g.win.showInactive(); }
      HUB.log.info(`sleep view off: ${sleepShown.length} game window(s) shown again`);
      sleepShown = [];
    }
    HUB.pushState();
    return { ok: true };
  }
  handle('hide', (id) => hideGame(id));
  handle('close', (id) => closeGame(id));
  handle('add', () => {
    if (HUB.store.data.accounts.length >= MAX_ACCOUNTS) return false;
    const id = HUB.store.data.nextId++;
    HUB.store.data.accounts.push({ id, name: `บัญชี ${id}` });
    HUB.store.save();
    HUB.pushState();
    return id;
  });
  handle('account-premium', (id, mode) => {
    const a = HUB.account(id); if (!a) return null;
    a.premium = mode === 'yes' || mode === 'no' ? mode : 'auto'; HUB.store.save();
    HUB.log.info(`acc ${id}: Premium set to ${a.premium} (now ${HUB.isPremium(id, HUB.games.get(id)) ? 'Premium' : 'no Premium'})`);
    HUB.pushState(); return a.premium;
  });
  handle('rename', (id, name) => {
    const a = HUB.account(id);
    if (!a || typeof name !== 'string') return;
    a.name = name.trim().slice(0, 40) || a.name;
    HUB.store.save();
    const g = HUB.rt(id);
    if (g.win && !g.win.isDestroyed()) g.win.setTitle(windowTitle(id));
    HUB.pushState();
  });
  handle('remove', async (id) => {
    closeGame(id);
    HUB.store.data.accounts = HUB.store.data.accounts.filter((a) => a.id !== id);
    HUB.store.save();
    HUB.games.delete(id);
    // forget this account's login
    await session.fromPartition(`persist:acc-${id}`).clearStorageData().catch(() => {});
    HUB.pushState();
  });
  // every settings change goes through here (the settings page, the Telegram /set)
  HUB.applySettings = (patch) => {
    const s = HUB.store.data.settings;
    if (patch.reconnectMinutes !== undefined) s.reconnectMinutes = Math.min(60, Math.max(1, Number(patch.reconnectMinutes) || 3));
    if (patch.startWithWindows !== undefined) { s.startWithWindows = !!patch.startWithWindows; applyStartWithWindows(); }
    for (const k of ['gpuBoost', 'lowFpsHidden', 'openDashboardOnStart', 'openAllOnStart', 'autoRam', 'stopNoPotion', 'autoResume', 'guardDigest', 'openHidden', 'telegramRemote', 'autoReconnect', 'statsLog', 'deathLoopGuard', 'bountyAutoClaim', 'bountyOnlyTarget', 'stuckFix', 'bagAuto', 'materialBank', 'materialWalk', 'lootGearOff', 'autoJunk', 'autoSalvage', 'autoList', 'autoReprice', 'watcher', 'watcherHourly', 'marketBot', 'keeper', 'keeperRespawn', 'keeperKick', 'keeperTell', 'auditReview']) if (patch[k] !== undefined) s[k] = !!patch[k];
    if (patch.lowFpsHidden !== undefined) for (const [, gg] of HUB.games) { gg.pageHidden = undefined; HUB.syncVisibility(gg); } // applies at once
    if (patch.autoBuy !== undefined) s.autoBuy = { on: !!patch.autoBuy.on, below: Math.max(1, Math.min(9999, Number(patch.autoBuy.below ?? (s.autoBuy || {}).below) || 50)), rounds: Math.max(1, Math.min(10, Number(patch.autoBuy.rounds) || 3)), keepSilver: Math.max(0, Number(patch.autoBuy.keepSilver ?? (s.autoBuy || {}).keepSilver ?? 5000) || 0) };
    if (patch.autoRespawnHere !== undefined) s.autoRespawnHere = !!patch.autoRespawnHere;
    if (patch.guardMode !== undefined && ['observe', 'lock'].includes(patch.guardMode)) { s.guardMode = patch.guardMode; HUB.log.info(`settings: item guard -> ${patch.guardMode}`); }
    for (const [k, lo, hi] of [['guardLockCap', 0, 300], ['bagAt', 20, 95], ['bagSalvageCap', 1, 100], ['listMin', 10000, 10000000000]]) if (patch[k] !== undefined && Number.isFinite(Number(patch[k]))) s[k] = Math.max(lo, Math.min(hi, Math.round(Number(patch[k]))));
    if (patch.highValueGold !== undefined) s.highValueGold = Math.max(0, Number(patch.highValueGold) || 0);
    if (patch.valuableMinGold !== undefined) s.valuableMinGold = Math.max(0, Number(patch.valuableMinGold) || 0);
    if (patch.bossLeadMinutes !== undefined) s.bossLeadMinutes = Math.min(60, Math.max(1, Number(patch.bossLeadMinutes) || 5));
    if (patch.potionMinutes !== undefined) s.potionMinutes = Math.min(240, Math.max(1, Number(patch.potionMinutes) || 30));
    if (patch.weightFullPct !== undefined) s.weightFullPct = Math.min(100, Math.max(50, Number(patch.weightFullPct) || 90));
    if (patch.weightCriticalPct !== undefined) s.weightCriticalPct = Math.min(100, Math.max(50, Number(patch.weightCriticalPct) || 95));
    if (patch.ramLimitMB !== undefined) s.ramLimitMB = Math.min(8000, Math.max(500, Number(patch.ramLimitMB) || 1500));
    if (patch.gameUrl !== undefined) {
      const u = String(patch.gameUrl).trim();
      s.gameUrl = /^https:\/\/[^\s]+$/.test(u) && u !== DEFAULT_GAME_URL ? u : '';
    }
    if (patch.idleMinutes !== undefined) s.idleMinutes = Math.min(120, Math.max(1, Number(patch.idleMinutes) || 5));
    if (patch.disconnectSeconds !== undefined) s.disconnectSeconds = Math.min(600, Math.max(15, Number(patch.disconnectSeconds) || 60));
    if (patch.notify) for (const k of Object.keys(s.notify)) if (k in patch.notify) s.notify[k] = !!patch.notify[k];
    if (patch.debugCapture !== undefined) s.debugCapture = !!patch.debugCapture;
    if (patch.demo !== undefined) s.demo = !!patch.demo;
    HUB.store.save();
    HUB.syncRemote();
    HUB.pushState();
  };
  handle('gear-wishlist', (change, scope, preview) => HUB.gearWishlist(change, scope, preview));
  handle('item-history', () => HUB.itemHistory());
  handle('boss-review', (id, release) => HUB.bossReview(id, release));
  handle('material-settings', (id, patch) => HUB.materialSettings(id, patch));
  handle('settings', (patch) => HUB.applySettings(patch));
  // step 1: which bot is this KEY (the settings page then says "send @name a message now")
  handle('telegram-bot', async (token) => {
    token = String(token || '').trim();
    if (!/^\d+:[\w-]{30,}$/.test(token)) return { ok: false, error: 'KEY ไม่ถูกรูปแบบ (ต้องหน้าตาแบบ 123456789:AAH...) · คัดลอกจาก @BotFather ทั้งบรรทัด' };
    try { const b = await HUB.telegram.botInfo(token); return b ? { ok: true, ...b } : { ok: false, error: 'KEY ใช้ไม่ได้' }; } catch (err) { return { ok: false, error: /Unauthorized|404/.test(String(err.message)) ? 'KEY ใช้ไม่ได้ (ผิด หรือถูกเปลี่ยนใน @BotFather แล้ว)' : String(err.message || err) }; }
  });
  // step 2: wait (up to 2 minutes) for a message to the bot from the player's chat
  handle('telegram-connect', async (token) => {
    token = String(token || '').trim();
    if (!/^\d+:[\w-]{30,}$/.test(token)) return { ok: false, error: 'KEY ไม่ถูกรูปแบบ' };
    HUB.stopRemote(); // its own long poll would take the message first (and Telegram refuses two at once)
    try {
      const chatId = await HUB.telegram.findChatId(token, 120000);
      if (!chatId) HUB.syncRemote();
      if (!chatId) return { ok: false, error: 'ไม่มีข้อความเข้าบอทใน 2 นาที · เปิดแชทกับบอทชื่อที่ขึ้นด้านบน พิมพ์อะไรก็ได้ (เช่น hi) แล้วกดเชื่อมต่ออีกครั้ง' };
      HUB.store.data.settings.telegram = { token, chatId };
      HUB.store.save();
      HUB.syncRemote();
      await HUB.telegram.send(token, chatId, 'BinderDash เชื่อมต่อแล้ว 👋');
      HUB.pushState();
      return { ok: true, notSaved: !!HUB.store.tokenNotSaved };
    } catch (err) {
      HUB.syncRemote();
      return { ok: false, error: /Unauthorized|404/.test(String(err.message)) ? 'KEY ใช้ไม่ได้ (ผิด หรือถูกเปลี่ยนใน @BotFather แล้ว)' : String(err.message || err) };
    }
  });
  handle('telegram-disconnect', () => {
    HUB.store.data.settings.telegram = { token: '', chatId: '' };
    HUB.syncRemote();
    HUB.store.save();
    HUB.pushState();
  });
  handle('test-notify', () => {
    const first = HUB.store.data.accounts[0];
    const s = HUB.store.data.settings;
    if (Notification.isSupported()) new Notification({ title: 'BinderDash', body: 'ทดสอบการแจ้งเตือน', silent: !s.notify.sound }).show();
    HUB.telegram.send(s.telegram.token, s.telegram.chatId, 'BinderDash: ทดสอบการแจ้งเตือน').catch(() => {});
    return !!first;
  });
  // the preview as the review dialog shows it: plain data only (names, pieces, quantities, prices, fee), nothing to act on
  const viewOf = (p) => ({ title: p.title, verb: p.verb, kind: p.kind, fee: p.fee || 0, footer: p.footer || '', text: p.text || '',
    accounts: (p.accounts || []).map((a) => ({ id: a.id, name: a.name, no: a.no, note: a.note || '', skip: [...new Set(a.skip || [])], skipN: (a.skip || []).length,
      items: (a.items || []).map((i) => ({ label: i.label, qty: i.qty || 1, price: i.price || 0, act: i.act || '', loose: !!i.loose })) })) });
  // what cannot be undone never runs straight from a button: approval-ask (a preview + code) then approval-confirm (approvals.js)
  const RISKY = new Set(['salvage', 'sell', 'sellNpc', 'sellEtc', 'marketList', 'marketCancel', 'salvageAll']);
  handle('game-cmd', (id, cmd, arg) => (RISKY.has(cmd) ? { ok: false, error: 'ต้องดูรายการและยืนยันก่อน' } : HUB.gameCommand(id, cmd, arg || {})));
  handle('game-cmd-all', (cmd, arg) => (RISKY.has(cmd) ? [] : commandAll(cmd, arg || {})));
  handle('approval-ask', (a) => HUB.approvalAsk('app', a && a.kind, (a && a.args) || {}).then((r) => ({ ok: r.ok, code: r.code, completed:r.completed, text: r.text, empty: r.empty, preview: r.preview ? viewOf(r.preview) : null, ttlMs: r.ttlMs })));
  handle('approval-confirm', async (code) => { const r = await HUB.approvalConfirm('app', code); return { ok: r.ok, status: r.status || (r.ok ? 'ok' : 'failed'), text: r.text, error: r.ok ? '' : r.text, done: r.done || [], notDone: r.notDone || [], results: r.results || [], changed: r.changed, code: r.pending, preview: r.preview ? viewOf(r.preview) : null, ttlMs: r.ttlMs }; });
  handle('approval-cancel', () => HUB.approvalCancel('app'));
  handle('bounty', (id, on) => HUB.bountyStart(id, on !== false));
  handle('spam-set', (id, cfg) => HUB.spamSet(id, cfg || {}));
  handle('refine-start', (id, o) => HUB.refineStart(id, o || {}));
  handle('refine-stop', (id) => HUB.refineStop(id));
  handle('refine-worn', (id) => { const g = HUB.games.get(id); return g && g.adapter ? Object.entries((g.adapter.loadout && g.adapter.loadout.equip) || {}).map(([slot, ref]) => ({ slot, id: ref, name: HUB.itemLabel ? HUB.itemLabel(ref) : HUB.baseOf(ref) })) : []; });
  handle('spam-slots', (id) => HUB.spamSlots(id));
  handle('claim-rewards', (id) => HUB.claimRewards(id));
  handle('bots-info', () => HUB.botsInfo());
  handle('bot-ask', (text) => HUB.botAsk(text));
  handle('listing-check', async (id) => { const ids = id ? [id] : HUB.openGames().map(([i]) => i); const out = []; for (const i of ids) out.push({ id: i, ...(await HUB.listingCheckNow(i).catch((e) => ({ ok: false, error: e.message }))) }); return out; }); // eslint-disable-line no-await-in-loop
  handle('farm-maps', (id) => { const g = HUB.games.get(id); return { rows: HUB.farmSummary(id, (g && g.data.stats.level) || 0), level: (g && g.data.stats.level) || 0, here: g ? HUB.mapOf(g) : '' }; });
  handle('ab-start', (id, phase, minutes, label) => HUB.abStart(id, phase, minutes, label));
  handle('ab-get', (id) => { const g = HUB.games.get(id); return g ? HUB.abResult(g) : null; });
  handle('ab-stop', (id) => { const g = HUB.games.get(id); if (g && g.ab) g.ab.phase = null; return { ok: true }; });
  handle('claim-rewards-all', async () => { const r = []; for (const [id, g] of HUB.openGames()) if (g.inGame && !g.demo) r.push({ id, ...(await HUB.claimRewards(id)) }); return r; }); // eslint-disable-line no-await-in-loop
  handle('bounty-all', async (on) => { const r = []; for (const [id, g] of HUB.openGames()) if (g.inGame && !g.demo) r.push({ id, ...(await HUB.bountyStart(id, on !== false)) }); return r; }); // eslint-disable-line no-await-in-loop
  handle('lab-info', () => HUB.labCall('window.__bdLab.info()'));
  // real DPS: sum this character's own hits for N seconds (count from the first hit)
  handle('measure-start', (id, seconds) => {
    const g = HUB.games.get(id);
    if (!g || !g.inGame) return { ok: false, error: 'ยังไม่ได้เข้าเกม' };
    const sec = Math.max(10, Math.min(300, Number(seconds) || 60));
    g.measure = { sec, armed: Date.now(), until: Date.now() + (sec + 120) * 1000, first: 0, last: 0, hits: [] };
    return { ok: true };
  });
  handle('measure-get', (id) => {
    const g = HUB.games.get(id);
    const m = g && g.measure;
    if (!m) return null;
    if (m.first && Date.now() > m.first + m.sec * 1000) m.until = Math.min(m.until, m.first + m.sec * 1000);
    const now = Math.min(Date.now(), m.until);
    const done = now >= m.until;
    const secs = m.first ? Math.max(1, (now - m.first) / 1000) : 0;
    const mine = m.hits.filter((h) => !h.pet);
    const per = {}; for (const h of mine) per[h.sid || 'basic'] = (per[h.sid || 'basic'] || 0) + h.dmg;
    const mobs = {}; for (const h of m.hits) if (h.mob) mobs[h.mob] = (mobs[h.mob] || 0) + 1;
    const total = mine.reduce((t, h) => t + h.dmg, 0);
    const pet = m.hits.filter((h) => h.pet).reduce((t, h) => t + h.dmg, 0);
    if (done && m.first) g.lastMeasure = { dps: secs ? Math.round(total / secs) : 0, secs, at: Date.now() };
    return { done, started: !!m.first, secs: Math.round(secs * 10) / 10, sec: m.sec, total, pet, dps: secs ? Math.round(total / secs) : 0, hits: mine.length, crits: mine.filter((h) => h.crit).length, perSkill: per, mobs };
  });
  // a character's own learned factors (when the lab is about one account): per-skill for its rankings
  const calibFor = (p) => {
    if (!p || p.acc == null) return null;
    const all = HUB.store.data.calib || {};
    const role = (HUB.MOB_ROLES[p.target || ''] || [])[0];
    const kind = /^(wraithroot_colossus|pearlheart_titan)$/.test(p.target || '') || role === 'boss' || role === 'mini-boss' || p.mode === 'boss' ? 'world' : 'field';
    const c = all[`${p.acc}:mob:${p.target}`] || all[`${p.acc}:${kind}`];
    return c && c.job === p.job && c.v === 4 ? { ...c, kind } : null; // v4: learned after the game's 1 Dec 2026 balance + card-formula patch (older ones measured another game)
  };
  // the character's own numbers: per-skill factors, and (farming) how many monsters it really hits at once
  const withAdj = (p) => {
    const c = calibFor(p); if (!c) return p;
    const out = { ...p };
    if (c.rel && c.runs >= 1) out.skillAdj = c.rel;
    if (c.kind === 'field' && c.pack && !p.packSet) out.pack = Math.max(1, Math.round(c.pack * 10) / 10);
    // farming with no monster chosen: the one this character really farms (its last real-damage log), not a stand-in
    const farming = p.mode !== 'boss' && p.goal !== 'boss';
    if (c.kind === 'field' && farming && !p.target && c.mob) out.target = c.mob;
    return out;
  };
  handle('lab-run', (p) => HUB.labCall(`window.__bdLab.run(${JSON.stringify(withAdj(p))})`));
  handle('lab-predict', async (p) => {
    const r = await HUB.labCall(`window.__bdLab.predict(${JSON.stringify(withAdj(p))})`);
    const kind = /^(wraithroot_colossus|pearlheart_titan)$/.test((p && p.target) || '') ? 'world' : 'field';
    const c = calibFor(p);
    if (r && c && c.job === p.job) { const m = c.d || c.k; r.calib = { k: c.k, d: c.d || null, kind, n: c.n, runs: c.runs || 1, withCombos: Math.round((r.packDps || r.withCombos || r.dps) * m), dps: Math.round(r.dps * m) }; }
    return r;
  });
  handle('fight-times', () => HUB.fightTimes());
  handle('mw-list', () => ({ watch: HUB.mwList(), live: Object.fromEntries(HUB.marketLive), hist: HUB.mwHist(), every: HUB.store.data.settings.marketWatchMin || 2, online: !!HUB.openGames().find(([, g]) => g.inGame && g.status === 'online' && !g.demo) }));
  handle('mw-search', (q) => HUB.mwSearch(q));
  handle('ml-get', () => HUB.mlGet());
  handle('farmlab-options', () => HUB.farmLabOptions());
  handle('farmlab-run', (p) => HUB.farmLabRun(p));
  handle('ml-save', (id, sheet, day) => HUB.mlSave(id, sheet, day));
  handle('ml-calc', (sheet) => HUB.mlCalc(sheet));
  // which accounts hold each watched item (same kind + grade), not locked or bound: those can be listed for sale
  handle('mw-holders', () => {
    const out = {};
    for (const w of HUB.mwList()) {
      const want = w.key || (w.base + (HUB.GRADE_SUFFIX[w.grade] != null && w.itemId.includes('|') ? '|' + w.grade : ''));
      const list = [];
      for (const [id, g] of HUB.openGames()) {
        if (!g.inGame || g.demo || !g.adapter.inv) continue;
        for (const [itemId, qty] of g.adapter.inv) {
          if (!qty || g.adapter.locks.has(itemId) || g.adapter.bound.has(itemId)) continue;
          const key = itemId.includes('#') ? `${HUB.baseOf(itemId)}|${HUB.rarityOf(itemId)}` : HUB.baseOf(itemId);
          if (key === want || (!itemId.includes('#') && HUB.baseOf(itemId) === w.base && !w.itemId.includes('|'))) list.push({ acc: id, name: g.data.stats.name || (HUB.account(id) || {}).name, itemId, qty });
        }
      }
      out[w.itemId] = list;
    }
    return out;
  });
  HUB.mwAdd = (o) => {
    const base = String(o.id || '').split(/[|#]/)[0]; if (!base) return { ok: false };
    const grade = HUB.GRADE_SUFFIX[o.grade] != null ? o.grade : 'normal';
    const itemId = base + (o.gear === false ? '' : HUB.GRADE_SUFFIX[grade]);
    const watch = HUB.mwList();
    if (watch.some((w) => w.itemId === itemId)) return { ok: false, error: 'ติดตามอยู่แล้ว' };
    if (watch.length >= 40) return { ok: false, error: 'ติดตามได้สูงสุด 40 รายการ' };
    watch.push({ itemId, base, grade, name: (o.name || base) + (grade !== 'normal' && o.gear !== false ? ` (${grade[0].toUpperCase() + grade.slice(1)})` : ''), key: '', at: 0, below: 0, above: 0 });
    HUB.store.save(); return { ok: true };
  };
  handle('mw-add', (...a) => HUB.mwAdd(...a));
  HUB.mwRemove = (itemId) => { const w = HUB.mwList(); const i = w.findIndex((x) => x.itemId === itemId); if (i >= 0) { const k = w[i].key; w.splice(i, 1); if (k) { delete HUB.mwHist()[k]; HUB.marketLive.delete(k); } HUB.store.save(); } return true; };
  handle('mw-remove', (...a) => HUB.mwRemove(...a));
  HUB.mwSet = (itemId, patch) => { const w = HUB.mwList().find((x) => x.itemId === itemId); if (w) { if (patch.below !== undefined) { w.below = Math.max(0, Number(patch.below) || 0); w.belowSent = false; } if (patch.above !== undefined) { w.above = Math.max(0, Number(patch.above) || 0); w.aboveSent = false; } HUB.store.save(); } return true; };
  handle('mw-set', (...a) => HUB.mwSet(...a));
  handle('mw-every', (min) => { HUB.store.data.settings.marketWatchMin = Math.max(1, Math.min(60, Number(min) || 2)); HUB.store.save(); return true; });
  handle('mw-now', (itemId) => { const w = HUB.mwList().find((x) => x.itemId === itemId); if (w) w.at = 0; HUB.mwLastAsk = 0; return true; });
  // check one item now (not watched): ask through an online account and wait for the answer
  HUB.mwCheck = async (o) => {
    const acc = HUB.openGames().find(([, g]) => g.inGame && g.status === 'online' && !g.demo);
    if (!acc) return { ok: false, error: 'ต้องมีบัญชีที่ออนไลน์อยู่อย่างน้อย 1 บัญชี' };
    const base = String(o.id || '').split(/[|#]/)[0];
    const itemId = base + (o.gear === false ? '' : (HUB.GRADE_SUFFIX[o.grade] || ''));
    const g = acc[1]; const t0 = Date.now();
    await HUB.requestPrice(acc[0], itemId, true);
    for (let i = 0; i < 30; i++) { await HUB.sleep(150); const p = g.data.itemPrices.get(itemId); if (p && p.at >= t0 - 1000) return { ok: true, itemId, ...p }; } // eslint-disable-line no-await-in-loop
    return { ok: false, error: 'ตลาดไม่ตอบ' };
  };
  handle('mw-check', (...a) => HUB.mwCheck(...a));
  handle('price-bag', () => HUB.priceBag());
  handle('price-check', (itemId, acc) => HUB.priceCheck(itemId, { acc }));
  handle('price-mark', (text) => HUB.priceMark(text));
  handle('price-find-mark', (text) => HUB.findMark(text));
  handle('lab-combos', () => HUB.labCall('window.__bdLab.combos()'));
  handle('lab-full', (p) => HUB.labCall(`window.__bdLab.full(${JSON.stringify(withAdj(p))})`));
  // what a kill is worth beyond its Silver: the monster part the NPC buys (wiki chance x quantity x price) and the valuables it can drop at the
  // market prices this PC has seen (Essence, ore, Spirit Coin ...), per monster, handed to the Lab to rank maps
  const dropValues = () => {
    const DROPS = require('./mob-drops'); const PRICE = require('./drop-prices'); const market = {};
    for (const [, g] of HUB.games) for (const [id, v] of (g.data && g.data.itemPrices) || []) { const w = HUB.worthOf(v); if (w > 0) market[HUB.baseOf(id)] = Math.max(market[HUB.baseOf(id)] || 0, w); }
    const out = {};
    for (const [mob, m] of Object.entries(DROPS)) {
      let part = 0; let val = 0;
      for (const [kind, item, chance, qa, qb] of m.d) {
        const avg = (qa + qb) / 2;
        if (kind === 'p') part += chance / 100 * avg * (PRICE[mob] || 0);
        else if ((kind === 'v' || kind === 'm') && market[item]) val += chance / 100 * avg * market[item];
      }
      out[mob] = { part: Math.round(part * 100) / 100, val: Math.round(val * 100) / 100 };
    }
    return out;
  };
  HUB.dropValues = () => dropValues();
  // each monster's spawn level range per map (wiki homes, from the game code), for the Lab's map ranking
  HUB.mobLevels = () => { const out = {}; for (const [map, rows] of Object.entries(require('./game-names').homes || {})) { out[map] = {}; for (const [mob, a, b] of rows) if (a > 0 && b > 0) out[map][mob] = [a, b]; } return out; };
// Tidewatch Beacon (game code, build 20261212): a finished floor gives every player EXP / Job EXP x1.25 and monster junk x1.25 for 3 days
// (stacks to 7). The game asks for the beacon only while its window is open or when a floor finishes; the advice tick asks every 6 h.
HUB.BEACON_BUFF = { xp: 1.25, junk: 1.25 };
HUB.beaconJunk = () => (HUB.beacon && HUB.beacon.buffUntil > Date.now() ? HUB.BEACON_BUFF.junk : 1);
  handle('lab-maps', (p) => HUB.labCall(`window.__bdLab.maps(${JSON.stringify({ ...withAdj(p), drops: dropValues(), mobLevels: HUB.mobLevels(), junkGold: true, beaconJunk: HUB.beaconJunk() })})`));
  handle('lab-cards', (p) => HUB.labCall(`window.__bdLab.cards(${JSON.stringify(withAdj(p))})`));
  // card build check: level + cards (typed, saved or the character's own), checked against today's rules as they are
  handle('lab-card-check', (p) => HUB.labCall(`window.__bdLab.cardCheck(${JSON.stringify({ level: Math.max(1, Math.min(200, Number(p && p.level) || 1)), cards: ((p && p.cards) || []).slice(0, 24).map((c) => ({ id: String(c.id || ''), star: Math.max(1, Math.min(5, Number(c.star) || 1)) })) })})`));
  handle('lab-card-list', () => HUB.labCall('window.__bdLab.cardList()'));
  const labMe = async (id) => {
    const g = HUB.games.get(id);
    if (!g || !g.win || g.win.isDestroyed() || !g.inGame) return null;
    try {
      const me = await g.win.webContents.executeJavaScript(ME_JS, true);
      if (!me) return null;
      // class 2: the game keeps it as a path name or a small JSON object (path, jobLevel, points)
      let c2 = me.c2; let c2obj = null;
      if (typeof c2 === 'string' && c2.trim().startsWith('{')) { try { c2obj = JSON.parse(c2); } catch { /* keep string */ } }
      else if (typeof c2 === 'string' && c2.includes('|')) { const [path, jl] = c2.split('|'); c2obj = { path, jobLevel: Number(jl) || 0 }; } // "path|jobLevel|jobExp|…" e.g. "scribe|50|0|1"
      else if (c2 && typeof c2 === 'object') c2obj = c2;
      const r = me.c2r && typeof me.c2r === 'object' ? me.c2r : {};
      const c2info = { path: (c2obj && c2obj.path) || (typeof c2 === 'string' && !c2obj ? c2 : '') || r.path || '', jobLevel: (c2obj && c2obj.jobLevel) || r.jobLevel || 0, points: (c2obj && c2obj.points) ?? r.points ?? 0 };
      // cards this character owns: equipped (album) + card items in the bag ("spirit_card+N|monster")
      const owned = {};
      const addCard = (str, n) => { const v = String(str); const bar = v.indexOf('|'); if (bar < 0 || !/^spirit_card/.test(v)) return; const plus = /\+(\d+)/.exec(v.slice(0, bar)); const mob = v.slice(bar + 1).split('#')[0]; const st = (plus ? Number(plus[1]) : 0) + 1; const o = owned[mob] || (owned[mob] = { mob, stars: 0, n: 0 }); o.stars = Math.max(o.stars, st); o.n += n; };
      for (const v of Object.values(g.adapter.loadout.album || {})) addCard(v, 1);
      if (g.adapter.inv) for (const [k, q] of g.adapter.inv) addCard(k, q || 1);
      return { ...me, c2: c2info.path, c2info, loadout: g.adapter.loadout, ownedCards: Object.values(owned), name: (HUB.account(id) || {}).name };
    } catch { return null; }
  };
  handle('lab-me', labMe);
  HUB.labMeRef = labMe;
  handle('selftest', (id, opts) => HUB.selftest.runSelfTest(id, opts || {}));
  handle('stats-summary', (days) => HUB.selftest.statsSummary(days || 7));
  handle('log-bundle', async () => {
    for (const [id, g] of HUB.games) if (g.inGame && !g.demo) await HUB.selftest.combatFlush(id).catch(() => null); // eslint-disable-line no-await-in-loop
    let dir; try { dir = app.getPath('desktop'); HUB.fs.accessSync(dir, HUB.fs.constants.W_OK); } catch { dir = app.getPath('downloads'); try { HUB.fs.mkdirSync(dir, { recursive: true }); } catch { dir = HUB.log.dir(); } }
    try {
      const r = HUB.selftest.bundle(dir, { platform: process.platform, os: require('os').release(), electron: process.versions.electron });
      shell.showItemInFolder(r.file);
      return r;
    } catch (err) { HUB.log.warn('log bundle:', err.message); return { ok: false, error: err.message }; }
  });
  handle('open-selftest', () => { const d = HUB.path.join(HUB.log.dir(), 'selftest'); HUB.fs.mkdirSync(d, { recursive: true }); return shell.openPath(d); });
  // all accounts: how many pieces of the chosen grades the one rule (guard verdict) would salvage, after a fresh price check
  handle('salvage-preview', async (rarities) => {
    const list = HUB.openGames().filter(([, g]) => g.inGame && !g.demo);
    const plans = await Promise.all(list.map(([id]) => HUB.salvagePlan(id, rarities)));
    return list.map(([id, g], i) => ({ id, name: g.data.stats.name || HUB.account(id).name, count: plans[i].ok.length, kept: plans[i].kept }));
  });
  // one account: every unlocked gear piece with its verdict and why (the same rule the bag run uses)
  handle('salvage-verdicts', async (id) => {
    const g = HUB.games.get(id); if (!g || !g.inGame) return null;
    const gear = HUB.tradableGear(g).concat(g.adapter.inv ? [...g.adapter.inv.keys()].filter((x) => x.includes('#') && !g.adapter.locks.has(x) && g.adapter.bound.has(x)) : []);
    await HUB.priceGear(id, gear.filter((x) => HUB.safeToSalvage(x)));
    return { items: gear.map((x) => ({ id: x, ...HUB.salvageVerdict(g, x) })) };
  });
  handle('guard-report', async (refresh) => (refresh || !HUB.guardLast ? HUB.guardRun(false) : HUB.guardLast));
  handle('advice-hide', (id, key) => HUB.adviseHide(id, key));
  handle('advice-now', async () => { await HUB.adviseTick(); return true; });
  handle('item-sell', () => require('./item-sell')); // NPC base sell prices from the wiki data
  handle('potions', () => HUB.POTIONS.filter((p) => p.shop !== false)); // the ones the shop sells
  handle('item-watch', (name, limit) => {
    const w = HUB.store.data.settings.itemWatch;
    const n = Number(limit);
    if (limit === null || limit === '' || !(n > 0)) delete w[name];
    else w[name] = Math.floor(n);
    HUB.store.save();
    HUB.pushState();
  });
  handle('open-settings', (tab) => openSettings(tab));
  handle('update-check', () => updater.check(true));
  handle('update-now', () => updater.updateNow());
  handle('open-release', () => shell.openExternal('https://github.com/Bdev666/BB/releases/latest'));
  handle('open-hidden', (id) => openGame(id, { hidden: true }));
  handle('app-info', () => ({
    name: 'BinderDash',
    version: app.getVersion(),
    author: require('../package.json').author || '',
    userData: app.getPath('userData'),
    defaultGameUrl: DEFAULT_GAME_URL,
    activeGameUrl: gameUrl,
  }));
  handle('open-userdata', () => shell.openPath(app.getPath('userData')));
  handle('clear-cookies', async () => {
    for (const a of HUB.store.data.accounts) {
      await session.fromPartition(`persist:acc-${a.id}`).clearStorageData({ storages: ['cookies', 'localstorage', 'indexdb'] }).catch(() => {});
    }
    for (const [, g] of HUB.openGames()) g.win.webContents.reload();
  });
  handle('clear-cache', async () => {
    for (const a of HUB.store.data.accounts) await session.fromPartition(`persist:acc-${a.id}`).clearCache().catch(() => {});
    for (const [, g] of HUB.openGames()) g.win.webContents.reloadIgnoringCache();
  });
  handle('open-logs', () => shell.openPath(HUB.log.dir()));
  handle('make-report', () => makeReport());
  handle('open-captures', () => {
    const dir = HUB.path.join(app.getPath('userData'), 'captures');
    HUB.fs.mkdirSync(dir, { recursive: true });
    shell.openPath(dir);
  });
}

// ---------- app lifecycle ----------
app.on('second-instance', () => createDashboard());
app.on('window-all-closed', () => { /* stay in the tray */ });
app.on('before-quit', () => { quitting = true; try { HUB.farmSaveTick(); } catch { /* closing */ } if (HUB.journalFlush && HUB.userDataDir) HUB.journalFlush(); });

// Google refuses sign-in in browsers that announce Electron: every window (game pages and
// their sign-in popups) presents itself as plain Chrome
app.userAgentFallback = chromeUA(app.userAgentFallback);

// Log errors instead of showing Electron's crash dialog (which would freeze the app)
process.on('uncaughtException', (err) => HUB.log.error('uncaught', err));
process.on('unhandledRejection', (err) => HUB.log.error('unhandled rejection', err));

app.whenReady().then(() => {
  HUB.log.init(app.getPath('userData'));
  HUB.log.info(`BinderDash ${app.getVersion()} start · Electron ${process.versions.electron} · ${process.platform} ${require('os').release()}`);
  // the Telegram token goes into the config file encrypted with the OS's own store (Windows / macOS), where that exists
  try { const { safeStorage } = require('electron'); if (safeStorage && safeStorage.isEncryptionAvailable()) Store.secretCodec = { enc: (t) => safeStorage.encryptString(t).toString('base64'), dec: (b) => safeStorage.decryptString(Buffer.from(b, 'base64')) }; } catch { /* plain, as before */ }
  HUB.store = new Store(app.getPath('userData'));
  if (HUB.store.tokenLost) HUB.log.warn('settings: the saved Telegram token could not be decrypted (another PC or user?) - type it again in Settings');
  if (HUB.store.needsScrub || HUB.store.data.settings.telegram.token) HUB.store.save(); // an older plain token: encrypted, or off the disk
  if (!Store.secretCodec) HUB.log.warn('settings: this OS cannot encrypt the Telegram KEY - it is kept only while the program runs, never written to disk');
  HUB.userDataDir = app.getPath('userData'); HUB.journalStart(); HUB.loadGameData(); // the wiki's data from the last download (names, monsters) over what ships in the app
  if (HUB.store.data.calib && Object.keys(HUB.store.data.calib).some((k) => !k.includes(':'))) { HUB.store.data.calib = {}; HUB.store.save(); } // 0.37 compared without crits: start over
  if (HUB.store.loadError) HUB.log.warn(`settings: ${HUB.store.loadError}${HUB.store.loadedFrom ? ' -> loaded the backup ' + HUB.path.basename(HUB.store.loadedFrom) : ' -> started with defaults'}`);
  gameUrl = HUB.store.data.settings.gameUrl || DEFAULT_GAME_URL;
  registerIpc();
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: 'BinderDash', submenu: [{ label: 'Dashboard', accelerator: 'Cmd+Shift+D', click: () => toggleDashboard() }, { label: 'ตั้งค่า…', accelerator: 'Cmd+,', click: () => openSettings() }, { type: 'separator' }, { role: 'hide' }, { role: 'hideOthers' }, { type: 'separator' }, { role: 'quit', label: 'ออกจาก BinderDash' }] },
      { role: 'editMenu' },
      { role: 'windowMenu' },
    ]));
    app.on('activate', () => createDashboard()); // click on the Dock icon
  }
  createTray();
  if (HUB.store.data.settings.openDashboardOnStart) createDashboard();
  // accounts open before an update come back by themselves; otherwise "open all on start"
  // ... and so do the ones open when the PC went down (a Windows Update restart, a power cut, a crash): the open list is saved every
  // few minutes and cleared only by the player's own "quit"
  const reopen = HUB.store.data.reopenAfterUpdate;
  const wasOpen = Array.isArray(HUB.store.data.openAtExit) ? HUB.store.data.openAtExit.filter((id) => HUB.account(id)) : [];
  if (!Array.isArray(reopen) && wasOpen.length) HUB.log.info(`start: ${wasOpen.length} account(s) were open when the program last stopped without "quit" -> opening them again`);
  const toOpen = Array.isArray(reopen) ? reopen.filter((id) => HUB.account(id))
    : wasOpen.length ? wasOpen
      : HUB.store.data.settings.openAllOnStart ? HUB.store.data.accounts.map((a) => a.id) : [];
  if (reopen) { delete HUB.store.data.reopenAfterUpdate; HUB.store.save(); }
  toOpen.forEach((id, i) => setTimeout(() => openGame(id, { hidden: !!reopen || wasOpen.length > 0 }), i * 2000)); // staggered: smoother start
  updater.init({
    onChange: () => HUB.pushState(),
    onAvailable: () => HUB.pushState(), // only the ⬆ button on the rail: nothing opens or installs by itself
    beforeInstall: () => {
      HUB.store.data.reopenAfterUpdate = HUB.openGames().map(([id]) => id);
      HUB.store.save();
      quitting = true;
    },
  });
  // ---------- everything that runs on a timer, in one place, most frequent first ----------
  // [what, function, every ms, first run after ms]. Each run is guarded: one failing never stops the others.
  const SCHEDULE = [
    ['read the game pages', pollSnapshots, 1000],
    ['market watch', HUB.marketWatchTick, 1000],
    ['skill spam', HUB.spamTick, 100],
    ['demo data', demoTick, 500],
    ['reconnect lost games', reconnectTick, 5000],
    ['boss fight timer', HUB.fightTick, 5000],
    ['alerts, idle, RAM', tick, 15000],
    ['boss clocks', HUB.bossTick, 15000],
    ['market listings', HUB.marketTick, 15000],
    ['market bot: one ask per kind + grade for all bags, list what really sells', () => HUB.marketBotTick(), 2 * 60000, 90000],
    ['character keeper: learned farm rate, steps in when it goes wrong', () => HUB.keeperTick(), 60000, 120000],
    ['program reviewer: what BinderDash did, checked', HUB.auditReviewTick, 10 * 60000, 5 * 60000],
    ['watcher: the market looked at like a person at the board, every bot\'s word in one timeline', () => HUB.watcherTick(), 60000, 150000],
    ['respawn in place', HUB.autoRespawnTick, 15000],
    ['farm: ledger, stuck AUTO, town / death notes', HUB.farmTick, 15000],
    ['bounties', HUB.bountyTick, 20000],
    ['bag: junk / salvage / market where it stands', HUB.bagTick, 60000, 75000],
    ['loot: AUTO never picks up Normal / Magic gear', HUB.lootTick, 5 * 60000, 90000],
    ['market: collect sale Gold, take down undercut listings', HUB.marketUpkeepTick, 10 * 60000, 120000],
    ['save the farm ledger', HUB.farmSaveTick, 5 * 60000],
    ['remember the open accounts (reopened after a PC restart)', () => { const ids = HUB.openGames().filter(([, g]) => !g.demo).map(([id]) => id); if (JSON.stringify(ids) !== JSON.stringify(HUB.store.data.openAtExit || [])) { HUB.store.data.openAtExit = ids; HUB.store.save(); } }, 60000, 60000],
    ['stats line', () => HUB.selftest.statsTick(), 10 * 60000],
    ['health line per account', healthTick, 30 * 60000, 5 * 60000],
    ['guard: what would be locked / salvaged', () => HUB.guardTick(), 30 * 60000, 3 * 60000],
    ['advice per character', () => HUB.adviseTick(), 5 * 60000, 2 * 60000],
    ['guard: morning summary', () => HUB.guardDigest(), 10 * 60000, 5 * 60000],
    ['delete old reports', () => HUB.selftest.prune(), 6 * 3600000, 120000],
    ['game data from the wiki', () => HUB.gameDataTick(), 6 * 3600000, 60000],
    ['Build Lab calibration from history', HUB.calibFromHistory, 60 * 60000, 8000],
    ['Build Lab calibration from boss fights', HUB.calibFromBossFights, 60 * 60000, 90000],
  ];
  const failed = new Map();
  for (const [name, fn, every, first] of SCHEDULE) {
    let running = 0; // when 0: free; else when the last run started (an async run that is still going is not started again)
    const run = () => {
      if (running && Date.now() - running < 120000) return; // still busy: stacking runs on a slow page was what made things lag
      running = Date.now();
      try { const r = fn(); if (r && typeof r.then === 'function') r.then(() => { running = 0; }, (e) => { running = 0; report(e); }); else running = 0; } catch (e) { running = 0; report(e); }
      function report(e) { const n = (failed.get(name) || 0) + 1; failed.set(name, n); (HUB.timerFails || (HUB.timerFails = new Map())).set(name, { n, at: Date.now(), msg: String((e && e.message) || e).slice(0, 80) }); if (n <= 3 || n % 100 === 0) HUB.log.warn(`timer "${name}" failed (${n}x): ${e && e.message}`); }
    };
    if (first) setTimeout(run, first);
    setInterval(run, every);
  }
  applyStartWithWindows();
  HUB.syncRemote();
  // npm run lab-smoke: the Lab against the live game with fixed characters, compared with tools/lab-baseline.json, then quit
  const smoke = process.argv.find((a) => a.startsWith('--lab-smoke'));
  if (smoke) setTimeout(async () => { let r; try { r = await require('./lab-smoke').run((expr) => HUB.labCall(expr), smoke === '--lab-smoke=write'); } catch (e) { r = { code: 1, text: 'LAB SMOKE: ' + e.message }; } console.log(r.text); app.exit(r.code); }, 4000);
});
