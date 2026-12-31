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

H.atWindow = (g, now = Date.now()) => !!(g && ((g.embedHandsAt && now - g.embedHandsAt < H.HANDS_MS)
  || (g.win && !g.win.isDestroyed() && g.win.isFocused() && g.handsAt && now - g.handsAt < H.HANDS_MS)));
// a real hand on the game window after moment t (a window that is only visible, or focused long ago, is not a hand)
H.handsSince = (g, t) => !!(g && ((g.embedHandsAt || 0) > t || (g.win && !g.win.isDestroyed() && g.win.isFocused() && (g.handsAt || 0) > t)));
// like handsSince, but only a click, key, wheel or touch: a mouse merely resting or passing over the window is not the player playing
H.actedSince = (g, t) => !!(g && ((g.embedHandsAt || 0) > t || (g.win && !g.win.isDestroyed() && g.win.isFocused() && (g.actedAt || 0) > t)));
// after a deposit round that left the farm spot and failed, hunting and AUTO stay paused until AUTO is on again (the player's doing)
H.depositHeld = (g) => {
  if (g?.depositHold && g.data?.stats?.auto === true && Date.now() - g.depositHold > 5000) g.depositHold = 0;
  return !!g?.depositHold;
};
// the character's name as the player knows it
H.charName = (id, g) => (g && g.data && g.data.stats && g.data.stats.name) || ((H.account && H.account(id)) || {}).name || String(id);
// at a world boss arena or in a raid: no market or bag work there
H.inEvent = (g) => !!((H.WORLD_ARENAS && H.mapOf && H.WORLD_ARENAS.has(H.mapOf(g))) || (H.inRaid && H.inRaid(g)));
// in the game, online, not a demo: what every bot round starts from
H.playing = (g) => !!(g && g.inGame && !g.demo && g.status === 'online');

// Each account runs its own sequence. A job for one account (a bag round trip, a respawn press, a market collect) is started on its own
// and never awaited by the loop, so a slow or stuck account cannot hold up the others. One job per name per account at a time.
// Returns a promise that never rejects (errors are logged against the account); a tick collects them with Promise.all so every account
// is already running when it waits. null = this account is still busy with the same job (not stacked).
// group (optional): jobs that share one account's bag / market / window (bag, marketUpkeep, loot) pass the same group so they never start inside
// each other for that account; default = the job's own name. The keeper is its own group: a death rescue must never wait for a bag trip.
H.perAccount = (name, id, g, job, group) => {
  const key = `_job_${group || name}`;
  if (!g || g[key]) return null;
  g[key] = Date.now();
  return Promise.resolve().then(job).catch((e) => { if (H.log) H.log.warn(`acc ${id}: ${name}: ${(e && e.message) || e}`); }).finally(() => { g[key] = 0; });
};
