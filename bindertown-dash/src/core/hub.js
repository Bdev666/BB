// One shared object for what the main process and its feature modules use across files.
module.exports = {};

// one way to wait, for every feature
module.exports.sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Run a script in a game page. A failure is normal while the page loads, so it returns null instead of throwing, but the
// reason is logged (once per script per 10 minutes): a page script that always fails used to fail in silence
// (the bounty's "AUTO only on" said nothing but "could not set" for a day because of a mistake in the script itself).
const said = new Map();
module.exports.pageRun = async (g, js, what = 'page script') => {
  try {
    if (!g || !g.win || g.win.isDestroyed()) return null;
    return await g.win.webContents.executeJavaScript(js, true);
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (!/destroyed|navigat|reload|frame was disposed|context/i.test(msg)) {
      const key = what + '|' + msg.slice(0, 80);
      if (!said.has(key) || Date.now() - said.get(key) > 10 * 60000) { said.set(key, Date.now()); if (module.exports.log) module.exports.log.warn(`acc ${g.accId}: ${what} failed: ${msg.slice(0, 200)}`); }
    }
    return null;
  }
};

// ---------- small shared checks (one place instead of a copy in every bot) ----------
const H = module.exports;
// the player is at this game window right now: the window has focus AND a real hand touched it (key, mouse, wheel) in the last 3 minutes.
// Focus alone is not a person: a PC left on keeps the last clicked game window focused all night, and the bots then stood still.
H.HANDS_MS = 3 * 60000;
// Playing from the Dashboard's game screens (screens.js) counts the same.
H.atWindow = (g, now = Date.now()) => !!(g && ((g.embedHandsAt && now - g.embedHandsAt < H.HANDS_MS)
  || (g.win && !g.win.isDestroyed() && g.win.isFocused() && g.handsAt && now - g.handsAt < H.HANDS_MS)));
// the character's name as the player knows it
H.charName = (id, g) => (g && g.data && g.data.stats && g.data.stats.name) || ((H.account && H.account(id)) || {}).name || String(id);
// at a world boss arena or in a raid: no market or bag work there
H.inEvent = (g) => !!((H.WORLD_ARENAS && H.mapOf && H.WORLD_ARENAS.has(H.mapOf(g))) || (H.inRaid && H.inRaid(g)));
// in the game, online, not a demo: what every bot round starts from
H.playing = (g) => !!(g && g.inGame && !g.demo && g.status === 'online');
