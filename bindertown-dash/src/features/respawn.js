const HUB = require('../core/hub');
require('./auto-window');

// ---------- respawn in place when dead while hidden (Premium) ----------
// The game has its own "Auto Respawn" option (AUTO settings, Premium): dying in a field map with AUTO on
// = up again on the spot for a Gold fee. BinderDash ticks that option for every account (through the
// game's own checkbox, so the game saves it and tells the server), and as a backup presses the game's
// respawn button when a hidden character still lies dead (other maps, AUTO off).
const OLD_AUTO_RESPAWN_JS = (premium) => `(() => { const c = document.getElementById('au-respawn'); if (!c) return { ok: false, why: 'none' };
  if (c.checked) return { ok: true, on: true };
  let unlocked = false; if (c.disabled) { if (!${premium ? 'true' : 'false'}) return { ok: false, why: 'premium' }; c.disabled = false; unlocked = true; }
  c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); return { ok: true, on: c.checked, changed: true, unlocked }; })()`;
// five-page layout: ฟื้นฟู › [data-awsw="autoRespawn"]. The saved setting is read first, so the window opens only when it is
// off, and never under the player's hands.
const AUTO_RESPAWN_JS = (premium, mayOpen) => `(() => {
  if (!document.getElementById('autowin')) return ${OLD_AUTO_RESPAWN_JS(premium)};
  try { const saved = Object.keys(localStorage).filter((k) => /\\.pref\\.autoCfg$/.test(k)).map((k) => JSON.parse(localStorage.getItem(k) || '{}'));
    if (saved.length && saved.every((c) => c.autoRespawn === true)) return { ok: true, on: true }; } catch { /* read it from the window */ }
  if (!${mayOpen ? 'true' : 'false'}) return { ok: false, why: 'busy' };
  return ${HUB.autoWindowJS('heal', `
    const sw = () => win.querySelector('.awpane [data-awsw="autoRespawn"]'); const b = sw();
    if (!b) return { ok: false, why: 'none' };
    if (b.getAttribute('aria-checked') === 'true') return { ok: true, on: true, opened: true };
    if (b.disabled) return { ok: false, why: 'premium', opened: true };
    await click('.awpane [data-awsw="autoRespawn"]');
    const on = !!sw() && sw().getAttribute('aria-checked') === 'true';
    return { ok: on, on, changed: on, opened: true, why: on ? '' : 'unconfirmed' };`)};
})()`;
// death loop: up on the spot, killed again, again (seen: 8 deaths in a minute, 5,000 G each).
// 4 deaths within 2 minutes = turn the game's "respawn in place" off for this account for 10 minutes,
// so the next death goes back to town like normal, and say so
HUB.deathLoopCheck = function deathLoopCheck() { /* removed in 1.5.1 at the player's request: always respawn at once */ };
async function ensureAutoRespawn(id) {
  const g = HUB.games.get(id);
  if (!g || !g.inGame || g.demo || !g.win || g.win.isDestroyed()) return;
  if (g.respawnPausedUntil && Date.now() < g.respawnPausedUntil) return; // death loop pause
  if (g.autoRespawnAt && Date.now() - g.autoRespawnAt < (g.autoRespawn?.opened ? 30 * 60000 : 60000)) return;
  g.autoRespawnAt = Date.now();
  const premium = HUB.isPremium(id, g);
  let r; try { r = await g.win.webContents.executeJavaScript(AUTO_RESPAWN_JS(premium, !g.win.isFocused?.()), true); } catch { return; }
  if (!r || r.why === 'busy') return;
  const before = g.autoRespawn && g.autoRespawn.on;
  g.autoRespawn = r;
  if (r.changed) { HUB.log.info(`acc ${id}: turned on the game's Auto Respawn (respawn in place)${r.unlocked ? ' · its box was greyed out by the game (drawn before Premium was known)' : ''}`); g.data.log('other', '↺ เปิด "เกิดที่เดิมอัตโนมัติ" ของเกมคืนให้แล้ว'); }
  if (!r.ok && r.why === 'premium' && !g.autoRespawnWarned) { g.autoRespawnWarned = true; HUB.log.info(`acc ${id}: Auto Respawn needs Premium`); }
  if (before !== r.on) HUB.pushState();
}
// Press the death screen's "respawn here" button as soon as it shows. The game's own Auto Respawn waits about
// 3 s and only works in field maps with AUTO on; boss maps never get up by themselves. The button is read and pressed by
// the one presser in commands.js: nothing is sent past a screen the game has not drawn or a button it has turned off.
HUB.backupRespawn = function backupRespawn(id, delay = 150) {
  if (HUB.store.data.settings.autoRespawnHere === false) return;
  const g = HUB.games.get(id); if (!g || g.demo || g.respawnPending || HUB.pvpOwnsDeath?.(id, g)) return;
  g.respawnPending = true;
  setTimeout(async () => {
    g.respawnPending = false;
    if (!g.win || g.win.isDestroyed() || HUB.pvpOwnsDeath?.(id, g)) return;
    if (g.respawnPausedUntil && Date.now() < g.respawnPausedUntil) return; // death loop pause: let it go to town
    const r = await HUB.respawnScreen(g, { choice: 'here', allowPaid: HUB.respawnAllowsPaid() });
    if (!r) { g.respawnTries = (g.respawnTries || 0) + 1; if (g.respawnTries < 40) HUB.backupRespawn(id, 300); return; } // page busy: look again, do not give up
    if (r.stale) { HUB.log.info(`acc ${id}: death screen left over while alive -> closed it`); HUB.selftest.count(id, 'staleDeathScreen'); if (g.autoAtDeath && !g.pvp?.hold) setTimeout(async () => { await HUB.setAuto(id, true); }, 800); }
    // the server said "died" and no "respawned" yet, but the page does not show it (its death screen comes ~2 s after the death): keep
    // looking. A log (3 Dec) said "up again after 0.3 s" here, then "dead … pressed the respawn-here button after 2.8 s" for the same death
    if (!r.dead && g.deadSince && Date.now() - g.deadSince < 6000) { g.respawnTries = (g.respawnTries || 0) + 1; HUB.backupRespawn(id, 300); return; }
    if (!r.dead) { if (g.respawnTries) HUB.log.info(`acc ${id}: up again after ${((Date.now() - (g.deadSince || g.lastDeathAt || Date.now())) / 1000).toFixed(1)} s`); g.respawnTries = 0; return; } // up already
    const since = ((Date.now() - (g.deadSince || g.lastDeathAt || Date.now())) / 1000).toFixed(1);
    const free = r.here && r.here.cost === 0;
    if (r.clicked && free) g.freeRespawnAt = Date.now();
    if (r.clicked && !g.respawnClicked) { g.respawnClicked = true; HUB.selftest.count(id, 'respawnPress'); HUB.log.info(`acc ${id}: dead on ${HUB.mapOf(g) || '?'} -> pressed the respawn-here button${free ? ' (free)' : ''} after ${since} s`); }
    g.respawnTries = (g.respawnTries || 0) + 1;
    if (g.respawnTries < 40) HUB.backupRespawn(id, 300); // up to ~12 s, then the 15 s check takes over
    else { g.respawnTries = 0; if (!r.clicked && !g.respawnWhy) { g.respawnWhy = true; HUB.log.info(`acc ${id}: respawn here not pressed: ${r.why || 'waiting for the button'}`); } }
  }, delay);
};
async function liveDead(id) {
  const g = HUB.games.get(id);
  // a death screen over a living character counts too: backupRespawn closes it
  try { return await g.win.webContents.executeJavaScript(`(() => { try { const o = document.getElementById('deathoverlay'); if (o && getComputedStyle(o).display !== 'none') return true; const m = window.__game && window.__game.me(); return !!(m && (m.state === 'dead' || m.hp <= 0)); } catch { return false; } })()`, true); } catch { return false; }
}
HUB.autoRespawnTick = function autoRespawnTick() {
  if (HUB.store.data.settings.autoRespawnHere === false) return;
  for (const [id, g] of HUB.games) {
    if (!g.inGame || g.demo) continue;
    ensureAutoRespawn(id);
    // a death the event stream missed: look at the screen too
    liveDead(id).then((dead) => { if (dead) HUB.backupRespawn(id, 0); else if (!g.respawnPending) g.respawnTries = 0; });
  }
};
