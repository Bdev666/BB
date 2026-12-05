const HUB = require('../core/hub');

// ---------- a game page that lost the server: reload it, for as long as an outage lasts ----------
const RECONNECT_MAX_PER_HOUR = 5;
// Is the game's server up? Its own /version.json (the page reads it to know a new build is out): one look a minute for all
// accounts. A log (25 Nov): the server (or the internet) was gone for 4+ hours; every reload ended on an error page.
const serverLook = { at: 0, ok: null, build: '', busy: false };
HUB.serverLook = serverLook;
HUB.lookServer = async function lookServer(force = false) {
  if (serverLook.busy || (!force && Date.now() - serverLook.at < 60000)) return serverLook;
  serverLook.busy = true;
  try {
    const r = await Promise.race([HUB.fetchVersion(), HUB.sleep(8000).then(() => null)]);
    const j = r && r.ok ? await r.json().catch(() => null) : null;
    serverLook.ok = !!(j && j.build); serverLook.build = (j && j.build) || '';
  } catch { serverLook.ok = false; } finally { serverLook.at = Date.now(); serverLook.busy = false; }
  return serverLook;
};
const lookServer = (f) => HUB.lookServer(f);
// the game page's own version file (main.js knows the game's address)
HUB.fetchVersion = HUB.fetchVersion || (() => require('electron').net.fetch(new URL(`/version.json?t=${Date.now()}`, HUB.gameUrl()).href, { cache: 'no-store' }));

// The fast tries (30 s, 1, 2, 4, 8 min: ~15 minutes) used to be the end: "5 tries this hour, stop", then nothing until the first
// try was an hour old (25 Nov: no try from 21:09 to 21:47 while the server was down). Now an outage never ends the trying:
// after the fast ones, one every 10 minutes for as long as it takes, and at once when the game's server answers again.
const OUTAGE_RETRY_MS = 10 * 60000;
HUB.scheduleReload = function scheduleReload(id, reason, baseDelayMs) {
  const s = HUB.store.data.settings;
  const g = HUB.rt(id);
  if (!s.autoReconnect || !g.win || g.win.isDestroyed()) return;
  if (g.rc && g.rc.pending) return; // one at a time
  const now = Date.now();
  g.rcAttempts = (g.rcAttempts || []).filter((t) => now - t < 3600 * 1000);
  const slow = g.rcAttempts.length >= RECONNECT_MAX_PER_HOUR;
  if (slow && !g.alerts.has('reconnectLimit')) {
    HUB.setAlert(id, 'reconnectLimit', true, `ต่อใหม่แล้ว ${RECONNECT_MAX_PER_HOUR} ครั้งยังไม่กลับ (${reason}) · เซิร์ฟเวอร์เกมปิดหรือเน็ตหลุด · โปรแกรมลองต่อเองทุก 10 นาทีไม่หยุด และต่อทันทีที่เซิร์ฟเวอร์กลับมา`);
  }
  // back off: each extra try this hour waits twice as long (at most 15 minutes); past the fast ones: every 10 minutes
  const delay = slow ? OUTAGE_RETRY_MS : Math.min(15 * 60000, baseDelayMs * 2 ** g.rcAttempts.length);
  g.rc = { pending: true, at: now + delay, reason, slow, made: now };
  HUB.log.info(`acc ${id}: reconnect in ${Math.round(delay / 1000)} s (${reason}, ${slow ? 'outage: steady tries' : `try ${g.rcAttempts.length + 1}/${RECONNECT_MAX_PER_HOUR} this hour`})`);
  HUB.pushState();
};
const scheduleReload = (...a) => HUB.scheduleReload(...a);

HUB.outageText = (ms) => (ms >= 3600000 ? `${Math.floor(ms / 3600000)} ชม. ${Math.round((ms % 3600000) / 60000)} นาที` : `${Math.round(ms / 60000)} นาที`);
HUB.reconnectTick = function reconnectTick() {
  const now = Date.now();
  const s = HUB.store.data.settings;
  for (const [id, g] of HUB.openGames()) {
    if (g.demo) continue;
    // stuck page (not answering) for 30 s
    if (g.hangSince && now - g.hangSince > 30000) { g.hangSince = 0; scheduleReload(id, 'หน้าเกมค้าง', 1000); }
    // disconnected (or the game's own reconnect still spinning) for too long
    const lost = g.status === 'disconnected' || g.status === 'offline' || g.veil === 'dropping';
    if (lost) g.lostSince = g.lostSince || now; else g.lostSince = 0;
    // the whole time out of the game (reloads included), for the messages: from the first loss to the game screen again
    if ((lost || g.status === 'maintenance') && g.inGame) g.downSince = g.downSince || now;
    if (g.downSince) {
      const out = now - g.downSince;
      for (const [at, key] of [[15 * 60000, 'd15'], [60 * 60000, 'd60'], [6 * 3600000, 'd360']]) {
        if (out < at || (g.downSaid || {})[key]) continue;
        g.downSaid = { ...(g.downSaid || {}), [key]: true };
        lookServer().then((sv) => {
          const why = g.status === 'maintenance' ? 'เกมปิดปรับปรุง' : sv.ok ? 'เซิร์ฟเวอร์เกมตอบแล้ว กำลังพาเข้าเกม' : 'เซิร์ฟเวอร์เกมไม่ตอบ (ปิดปรับปรุง/ล่ม หรือเน็ตเครื่องนี้หลุด)';
          HUB.log.info(`acc ${id}: out of the game for ${Math.round(out / 60000)} min (server ${sv.ok ? 'up, build ' + sv.build : 'not answering'})`);
          HUB.notify(id, 'disconnect', `📡 หลุดจากเกมมา ${HUB.outageText(out)} · ${why} · โปรแกรมลองต่อเองไม่หยุด ไม่ต้องทำอะไร`);
        });
      }
    }
    // tries 30 s, 1, 2, 4, 8 min apart (~15 minutes), then every 10 minutes for as long as the outage lasts
    if (g.lostSince && now - g.lostSince > s.reconnectMinutes * 60000) scheduleReload(id, 'หลุดนานเกินไป', 30000);
    // waiting the 10 minutes of an outage: the server is back -> now (at most every 2 minutes, so a page that fails anyway does not spin)
    if (g.rc && g.rc.pending && g.rc.slow && now < g.rc.at && now - g.rc.made > 2 * 60000) {
      lookServer().then((sv) => { if (sv.ok && g.rc && g.rc.pending && g.rc.slow) { HUB.log.info(`acc ${id}: the game's server answers again (build ${sv.build}) -> reconnect now`); g.rc.at = Date.now(); } });
    }
    if (g.rc && g.rc.pending && now >= g.rc.at) {
      const reason = g.rc.reason;
      g.rc = null;
      g.rcAttempts = [...(g.rcAttempts || []), now];
      g.lostSince = 0;
      g.status = 'reconnecting';
      g.loadedAt = now;
      HUB.log.info(`acc ${id}: reconnecting (reload page) — ${reason}`);
      try { g.win.webContents.reload(); } catch (err) { HUB.log.error(`acc ${id}: reload failed`, err); }
      HUB.pushState();
    }
  }
};
