const HUB = require('../core/hub');

// ---------- 📺 the game screens inside the Dashboard (no pop-out window) ----------
// 17 Dec, the player: "the screens open inside the program, no pop-out: a place to see the characters that are online, 3 at once",
// then "make it realtime". Each watched game pushes every frame it paints (webContents.beginFrameSubscription: no polling, also
// while its window is hidden), and the newest one goes to the Dashboard as a JPEG at up to 30 a second for one screen,
// 20 each for two, 15 each for three (measured: ~10 ms to encode a 960 px frame on the main process, so the total stays near 40 a
// second and adapts down when the PC is slower). A click, the wheel or a key on a screen goes back into that game as real input;
// that counts as the player's hands on the game (HUB.atWindow). For a boss or a dungeon the ⧉ window is the game itself (GPU).
const MAX = 3;
const watched = new Map(); // id -> { wc, at, frames, encMs }

function dashboardShown() {
  const d = HUB.dashboard; return !!(d && !d.isDestroyed() && d.isVisible() && !d.isMinimized());
}
function budget() { const n = watched.size; return { every: n <= 1 ? 33 : n === 2 ? 50 : 66, width: n <= 1 ? 1280 : 960 }; }
function start(id) {
  const g = HUB.games.get(id); if (!g || !g.win || g.win.isDestroyed()) return false;
  const wc = g.win.webContents; const w = { wc, at: 0, frames: 0, encMs: 8, capturing: false };
  // a still page paints nothing new (the game's sleep screen): one plain capture after a second without a frame, so the screen never stays black
  w.poll = setInterval(async () => {
    if (w.capturing || watched.get(id) !== w || !dashboardShown() || wc.isDestroyed() || Date.now() - w.at < 1000) return;
    w.at = Date.now();
    w.capturing = true;
    const framesAtRequest = w.frames;
    try {
      const img = await wc.capturePage();
      if (watched.get(id) !== w || w.frames !== framesAtRequest || !dashboardShown() || img.isEmpty()) return;
      const { width } = budget(); const sz = img.getSize(); const small = sz.width > width ? img.resize({ width, quality: 'good' }) : img; const s2 = small.getSize();
      HUB.dashboard.webContents.send('dash:frame', { id, jpg: small.toJPEG(68), w: s2.width, h: s2.height });
      w.frames++;
    } catch { /* window closing or capture unavailable */ }
    finally { w.capturing = false; }
  }, 1000);
  g.screenOn = true; if (HUB.syncVisibility) HUB.syncVisibility(g); // the game draws at its full rate while it is watched
  watched.set(id, w);
  try {
    wc.beginFrameSubscription(false, (img) => {
      if (watched.get(id) !== w || !dashboardShown()) return;
      const { every, width } = budget(); const now = Date.now();
      if (now - w.at < Math.max(every, w.encMs * watched.size * 2.5)) return; // never more than ~40% of the main process
      w.at = now;
      try {
        const sz = img.getSize(); if (!sz.width) return;
        const small = sz.width > width ? img.resize({ width, quality: 'good' }) : img;
        const jpg = small.toJPEG(68); const s2 = small.getSize();
        w.encMs = w.encMs * 0.9 + (Date.now() - now) * 0.1;
        HUB.dashboard.webContents.send('dash:frame', { id, jpg, w: s2.width, h: s2.height });
        w.frames++;
      } catch { /* window closing */ }
    });
  } catch (e) { HUB.log.warn(`acc ${id}: screen: ${e.message}`); }
  return true;
}
function stop(id) {
  const w = watched.get(id); watched.delete(id);
  if (w && w.poll) clearInterval(w.poll);
  if (w && w.wc && !w.wc.isDestroyed()) { try { w.wc.endFrameSubscription(); } catch { /* */ } }
  const g = HUB.games.get(id); if (!g) return;
  g.screenOn = false;
  if (HUB.syncVisibility) HUB.syncVisibility(g);
}

// the Dashboard says which accounts it shows (an empty list = none: the screens view is closed)
let requested = [];
let paused = false;
HUB.pauseScreenPreviews = () => {
  paused = true;
  for (const id of [...watched.keys()]) stop(id);
};
// the caller says whether a game window still has the focus: only when none has, the previews come back
HUB.resumeScreenPreviewsIfIdle = (gameFocused) => { if (paused && !gameFocused()) HUB.resumeScreenPreviews(); };
HUB.resumeScreenPreviews = () => {
  paused = false;
  HUB.screensWatch(requested);
};
HUB.screensWatch = function screensWatch(ids) {
  const want = [...new Set((ids || []).map(Number).filter((x) => Number.isFinite(x)))].slice(0, MAX);
  requested = want;
  if (paused) return [];
  for (const id of [...watched.keys()]) if (!want.includes(id)) stop(id);
  for (const id of want) if (!watched.has(id)) start(id);
  for (const [id, w] of watched) { const g = HUB.games.get(id); if (!g || !g.win || g.win.isDestroyed() || w.wc.isDestroyed()) stop(id); }
  return [...watched.keys()];
};

// input from a screen in the Dashboard -> the game, at the same spot. x / y are 0..1 of the picture.
const MOUSE = new Set(['mouseDown', 'mouseUp', 'mouseMove']);
HUB.screenInput = function screenInput(id, ev) {
  const g = HUB.games.get(Number(id)); if (!g || !g.win || g.win.isDestroyed() || !ev) return false;
  const wc = g.win.webContents; const [cw, ch] = g.win.getContentSize();
  const at = (v, max) => Math.max(0, Math.min(max - 1, Math.round(Number(v) * max)));
  const now = Date.now();
  if (ev.type !== 'mouseMove') { g.handsAt = now; g.embedHandsAt = now; } // a person playing from the Dashboard
  try {
    if (MOUSE.has(ev.type)) {
      wc.sendInputEvent({ type: ev.type, x: at(ev.x, cw), y: at(ev.y, ch), button: ['left', 'middle', 'right'][ev.button] || 'left', clickCount: 1 });
    } else if (ev.type === 'mouseWheel') {
      wc.sendInputEvent({ type: 'mouseWheel', x: at(ev.x, cw), y: at(ev.y, ch), deltaX: -Number(ev.dx || 0), deltaY: -Number(ev.dy || 0), canScroll: true });
    } else if (ev.type === 'keyDown' || ev.type === 'keyUp') {
      const keyCode = String(ev.key || '').slice(0, 20); if (!keyCode) return false;
      const modifiers = ['shift', 'control', 'alt', 'meta'].filter((m) => ev[m]);
      wc.sendInputEvent({ type: ev.type, keyCode, modifiers });
      if (ev.type === 'keyDown' && keyCode.length === 1 && !ev.control && !ev.meta) wc.sendInputEvent({ type: 'char', keyCode, modifiers });
    } else return false;
  } catch { return false; }
  return true;
};

HUB.screensInfo = () => ({ max: MAX, watched: [...watched].map(([id, w]) => ({ id, frames: w.frames, encMs: Math.round(w.encMs * 10) / 10 })) });
