const HUB = require('../core/hub');

// ---------- 📺 the game screens inside the Dashboard (no pop-out window) ----------
// 17 Dec, the player: "the screens open inside the program, no pop-out: a place to see the characters that are online, 3 at once".
// Up to 3 accounts are watched at a time. Each one's page is captured a few times a second (also while its window is hidden: the
// page counts as visible while it is being captured) and the picture goes to the Dashboard. A click, the wheel or a key on a screen
// goes back into that game as real input, so it can be played from there; that counts as the player's hands on the game
// (HUB.atWindow), so the bots step aside exactly as they do for the real window.
const MAX = 3;
const watched = new Map(); // id -> { busy, at, frames }
let timer = null;

function dashboardShown() {
  const d = HUB.dashboard; return !!(d && !d.isDestroyed() && d.isVisible() && !d.isMinimized());
}
function start(id) {
  const g = HUB.games.get(id); if (!g || !g.win || g.win.isDestroyed()) return false;
  const wc = g.win.webContents;
  try { wc.incrementCapturerCount(undefined, true, true); } catch { /* old Electron: captures only while shown */ }
  g.screenOn = true; if (g.setBackground) g.setBackground(false);
  watched.set(id, { busy: false, at: 0, frames: 0, wc });
  return true;
}
function stop(id) {
  const w = watched.get(id); watched.delete(id);
  const g = HUB.games.get(id); if (!g) return;
  g.screenOn = false;
  if (w && w.wc && !w.wc.isDestroyed()) { try { w.wc.decrementCapturerCount(true, true); } catch { /* */ } }
  if (g.win && !g.win.isDestroyed() && g.setBackground) g.setBackground();
}

// the Dashboard says which accounts it shows (an empty list = none: the screens view is closed)
HUB.screensWatch = function screensWatch(ids) {
  const want = [...new Set((ids || []).map(Number).filter((x) => Number.isFinite(x)))].slice(0, MAX);
  for (const id of [...watched.keys()]) if (!want.includes(id)) stop(id);
  for (const id of want) if (!watched.has(id)) start(id);
  if (watched.size && !timer) timer = setInterval(tick, 100);
  if (!watched.size && timer) { clearInterval(timer); timer = null; }
  return [...watched.keys()];
};

function tick() {
  if (!dashboardShown()) return;
  const n = watched.size; const every = n <= 1 ? 120 : n === 2 ? 180 : 240; // ~8 / 5.5 / 4 pictures a second each
  const width = n <= 1 ? 1280 : 960;
  const now = Date.now();
  for (const [id, w] of watched) {
    const g = HUB.games.get(id);
    if (!g || !g.win || g.win.isDestroyed()) { stop(id); continue; }
    if (w.busy || now - w.at < every) continue;
    w.busy = true; w.at = now;
    g.win.webContents.capturePage().then((img) => {
      if (!watched.has(id) || img.isEmpty()) return;
      const sz = img.getSize(); const small = sz.width > width ? img.resize({ width }) : img;
      const jpg = small.toJPEG(70); const s2 = small.getSize();
      if (dashboardShown()) HUB.dashboard.webContents.send('dash:frame', { id, jpg, w: s2.width, h: s2.height });
      w.frames++;
    }).catch(() => {}).finally(() => { w.busy = false; });
  }
}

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

HUB.screensInfo = () => ({ max: MAX, watched: [...watched].map(([id, w]) => ({ id, frames: w.frames })) });
