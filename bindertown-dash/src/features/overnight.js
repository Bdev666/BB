const fs = require('fs');
const path = require('path');
const HUB = require('../core/hub');

// ---------- "สรุปเมื่อคืน": what each account did over the night, read only ----------
// The app writes one line a minute ("beat") to userData/journal/YYYY-MM-DD.jsonl (local date, kept 14 days):
//   { t, a: { <accountId>: { s: status, u?: 1 (the player reloaded / restarted it), g?: { kill, npc, salvage, market }, fee?, uv? } } }
// g = Gold that actually came in during that minute, counted where it happens (a kill's Gold, the NPC shop's answer, the Gold
// measured around a salvage, the market's "collect") - never the Gold balance. uv = what the junk still in the bag would fetch
// at the NPC shop (not money yet, shown in its own column). Time the app was closed has no beats: it is shown as "ไม่มีข้อมูล", never 0.
const GAP = 3 * 60000; // two beats further apart than this: the app was not running in between
const BEAT = 60000;
const KEEP_DAYS = 14;
const SOURCES = ['kill', 'npc', 'salvage', 'market'];
const CAUSE = {
  disconnected: 'หลุดจากเซิร์ฟเวอร์เกม',
  offline: 'เน็ตหลุด หรือเซิร์ฟเวอร์ไม่ตอบ',
  maintenance: 'เกมปิดปรับปรุง',
  crashed: 'หน้าเกมค้าง/ล่ม',
  closed: 'หน้าเกมถูกปิด',
};

// ---------- pure part (tested in tools/overnight.test.js) ----------
const pad = (n) => String(n).padStart(2, '0');
const dayFile = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.jsonl`; };
function parseClock(s, dflt) {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(String(s || ''));
  if (!m || +m[1] > 23 || +m[2] > 59) return dflt;
  return { h: +m[1], m: +m[2] };
}
// local time, so a night crosses midnight (and DST) right
const clockAt = (base, dayShift, c) => { const d = new Date(base); d.setDate(d.getDate() + dayShift); d.setHours(c.h, c.m, 0, 0); return d.getTime(); };
function nightParts(from, to) {
  const f = parseClock(from, { h: 22, m: 0 }); const e = parseClock(to, { h: 8, m: 0 });
  return { f, e, startOf: (end) => clockAt(end, f.h * 60 + f.m >= e.h * 60 + e.m ? -1 : 0, f) };
}
// "เมื่อคืน": the latest night that has ENDED (end <= now); nightsAgo = 1, 2 ... the ones before it
function nightWindow(now, from = '22:00', to = '08:00', nightsAgo = 0) {
  const { e, startOf } = nightParts(from, to);
  let end = clockAt(now, 0, e);
  if (end > now) end = clockAt(now, -1, e);
  for (let i = 0; i < nightsAgo; i++) end = clockAt(end, -1, e);
  return { from: startOf(end), to: end };
}
// "คืนนี้": the night that has not ended yet - recording (started) or not started yet
function tonightWindow(now, from = '22:00', to = '08:00') {
  const { e, startOf } = nightParts(from, to);
  let end = clockAt(now, 0, e);
  if (end <= now) end = clockAt(now, 1, e);
  const start = startOf(end);
  return { from: start, to: end, state: now < start ? 'notStarted' : 'recording' };
}
function parseLines(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    try { const o = JSON.parse(line); if (o && Number.isFinite(o.t) && o.a && typeof o.a === 'object') out.push(o); } catch { /* a line cut by a crash */ }
  }
  return out;
}
// beats -> per-account summary. accounts: [{ id, name }]. now: anything after it is not "missing", it has not happened yet
function summarize(beats, { from, to, accounts, now = Date.now() }) {
  const end = Math.min(to, now);
  const seen = new Set(); const list = [];
  for (const b of beats) { if (!seen.has(b.t)) { seen.add(b.t); list.push(b); } } // the same line twice (file copied / read twice): once
  list.sort((x, y) => x.t - y.t);
  const span = Math.max(0, end - from);
  const clip = (a, b) => Math.max(0, Math.min(b, end) - Math.max(a, from));
  const res = [];
  for (const acc of accounts) {
    const key = String(acc.id);
    let covered = 0; let online = 0; let fee = 0; let unconfirmed = 0; let anyIncome = false; let uv = null; let uvAt = 0;
    const got = Object.fromEntries(SOURCES.map((s) => [s, 0]));
    const drops = []; let cur = null; let prev = null; // prev: { t, on }
    const segs = []; // the timeline: [from, to, 'on' | 'drop' | 'off'] in the window; what is not in it is not known (the app was closed)
    const seg = (a, b, k) => { a = Math.max(a, from); b = Math.min(b, end); if (b <= a) return; const l = segs[segs.length - 1]; if (l && l[2] === k && l[1] === a) l[1] = b; else segs.push([a, b, k]); };
    for (const b of list) {
      const e = b.a[key];
      const joined = prev && b.t - prev.t <= GAP; // continuous with the last beat this account had
      const lo = joined ? prev.t : b.t - BEAT;
      if (!e) { // the app ran but this account was not in it: nothing known about it
        if (cur && !cur.back) { cur.back = 'unknown'; cur = null; }
        prev = null; continue;
      }
      const on = e.s === 'online';
      covered += clip(lo, b.t);
      if (on) online += clip(lo, b.t);
      if (b.t > from && b.t <= end) {
        if (e.g) for (const s of SOURCES) { const n = Number(e.g[s]) || 0; if (n > 0) { got[s] += n; anyIncome = true; } }
        if (Number(e.fee) > 0) fee += Number(e.fee);
        if (Number(e.uc) > 0) unconfirmed += Number(e.uc); // Gold seen but not tied to a source: apart, never in "received"
        if (Number.isFinite(e.uv) && b.t >= uvAt) { uv = e.uv; uvAt = b.t; }
      }
      if (!joined && cur && !cur.back) { cur.back = 'unknown'; cur = null; } // the app was closed during the drop: how it ended is not known
      if (joined && prev.on && !on && b.t > from && b.t <= end) {
        cur = { at: b.t, cause: CAUSE[e.s] || null, status: e.s, user: !!e.u, back: null, backAt: 0 };
        drops.push(cur);
      } else if (cur && !cur.back && !on) {
        if (!cur.cause && CAUSE[e.s]) { cur.cause = CAUSE[e.s]; cur.status = e.s; }
        if (e.u) cur.user = true;
      } else if (cur && !cur.back && on && joined) {
        cur.back = cur.user || e.u ? 'user' : 'self'; cur.backAt = b.t; cur = null;
      }
      seg(lo, b.t, on ? 'on' : cur && !cur.back ? 'drop' : 'off');
      prev = { t: b.t, on };
    }
    for (const d of drops) {
      if (!d.back) d.back = 'notYet';
      d.outMin = d.backAt ? Math.round((d.backAt - d.at) / 60000) : null;
      if (!d.cause) d.cause = 'ไม่ทราบสาเหตุ';
    }
    const has = covered > 0;
    const sum = SOURCES.reduce((n, s) => n + got[s], 0);
    res.push({
      id: acc.id,
      name: acc.name,
      coveredMin: Math.round(covered / 60000),
      missingMin: Math.round(Math.max(0, span - covered) / 60000),
      onlineMin: has ? Math.round(online / 60000) : null,
      drops: has ? drops : null,
      segments: segs,
      // Gold that came in: null (= "ไม่มีข้อมูล") when nothing of the night is known, else what was seen (partial if missingMin > 0)
      received: has ? { total: sum, ...got, fee, net: sum - fee, any: anyIncome } : null,
      unconfirmed: has ? unconfirmed : null, // "ยังยืนยันยอดไม่ได้": not received, not unsold, not the balance
      unsold: uv, // the junk still in the bag at the NPC price (last value seen in the window), null if never seen
    });
  }
  return { from, to, end, spanMin: Math.round(span / 60000), accounts: res };
}

// ---------- the app part ----------
let dir = null; let lastBeat = 0;
function journalDir() {
  const want = path.join(HUB.userDataDir || '.', 'journal');
  if (dir !== want || !fs.existsSync(want)) { dir = want; try { fs.mkdirSync(dir, { recursive: true }); } catch { /* reported when writing */ } }
  return dir;
}
function prune() {
  try {
    const keep = new Set(); for (let i = 0; i <= KEEP_DAYS; i++) keep.add(dayFile(Date.now() - i * 86400000));
    for (const f of fs.readdirSync(journalDir())) if (/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f) && !keep.has(f)) fs.unlinkSync(path.join(journalDir(), f));
  } catch (err) { HUB.log.warn('journal: prune failed', err); }
}
// count Gold that really came in (never the balance). src: kill | npc | salvage | market, or 'fee' for a listing fee paid
HUB.earn = function earn(g, src, n) {
  n = Number(n); if (!g || !(n > 0) || !Number.isFinite(n) || g.demo) return;
  const e = g.earned || (g.earned = { kill: 0, npc: 0, salvage: 0, market: 0, fee: 0, unconfirmed: 0 });
  if (!(src in e)) return;
  e[src] += n;
  if (src === 'kill' || src === 'npc') g.earnSeq = (g.earnSeq || 0) + 1; // something else paid: a balance change cannot be put on one source
};
HUB.userTouched = (g) => { if (g) g.userTouchAt = Date.now(); };
let sellTable = null;
const npcUnit = (k) => { try { sellTable = sellTable || require('../item-sell'); return sellTable[HUB.baseOf ? HUB.baseOf(k) : String(k).split(/[#|]/)[0]] || 0; } catch { return 0; } };
function unsoldValue(g) {
  if (!g.adapter || !g.adapter.inv || !g.inGame) return undefined;
  let v = 0; for (const [k, q] of g.adapter.inv) if (/^drop_/.test(k) && q > 0) v += npcUnit(k) * q;
  return Math.round(v);
}
function beatLine(now, flushed = []) {
  const a = {};
  for (const acc of HUB.store.data.accounts) {
    const g = HUB.games.get(acc.id);
    if (!g || g.demo) { a[acc.id] = { s: 'closed' }; continue; }
    const open = g.win && !(g.win.isDestroyed && g.win.isDestroyed());
    const e = { s: !open ? 'closed' : g.status === 'online' && g.inGame ? 'online' : g.status || 'unknown' };
    if (g.userTouchAt && g.userTouchAt > lastBeat) e.u = 1;
    if (g.earned) {
      // kept in memory until this line is really on disk (journalBeat clears it after the write): a failed write carries it to the next
      const x = g.earned; flushed.push(g);
      const gg = {}; for (const s of SOURCES) if (x[s] > 0) gg[s] = Math.round(x[s]);
      if (Object.keys(gg).length) e.g = gg;
      if (x.fee > 0) e.fee = Math.round(x.fee);
      if (x.unconfirmed > 0) e.uc = Math.round(x.unconfirmed);
    }
    const uv = unsoldValue(g); if (uv !== undefined) e.uv = uv;
    a[acc.id] = e;
  }
  return { t: now, a };
}
let brokenTail = false; let failures = 0;
HUB.journalBeat = function journalBeat() {
  const now = Date.now(); const flushed = [];
  const line = JSON.stringify(beatLine(now, flushed));
  try {
    // after a failed write the file may end in half a line: start on a fresh line (the half one is skipped when read)
    fs.appendFileSync(path.join(journalDir(), dayFile(now)), `${brokenTail ? '\n' : ''}${line}\n`);
    brokenTail = false; lastBeat = now;
    for (const g of flushed) g.earned = null; // on disk: counted once, never again
    if (failures) { HUB.log.info(`journal: writing again after ${failures} failed minute(s); nothing lost`); failures = 0; }
    return true;
  } catch (err) {
    brokenTail = true; failures++;
    if (failures === 1 || failures % 60 === 0) HUB.log.warn(`journal: write failed (${failures}x), the Gold counted is kept for the next minute`, err);
    return false;
  }
};
function readRange(from, to) {
  const out = [];
  for (let t = from - 86400000; t <= to + 86400000; t += 86400000) {
    try { out.push(...parseLines(fs.readFileSync(path.join(journalDir(), dayFile(t)), 'utf8'))); } catch { /* no file that day */ }
  }
  return out;
}
HUB.overnightSummary = function overnightSummary(opts = {}) {
  const s = HUB.store.data.settings;
  const night = s.night || (s.night = { from: '22:00', to: '08:00' });
  if (opts.from && parseClock(opts.from)) night.from = opts.from;
  if (opts.to && parseClock(opts.to)) night.to = opts.to;
  if (opts.from || opts.to) HUB.store.save();
  const now = Date.now(); const which = opts.which === 'tonight' ? 'tonight' : 'last';
  const w = which === 'tonight' ? tonightWindow(now, night.from, night.to) : { ...nightWindow(now, night.from, night.to, Math.max(0, Math.min(KEEP_DAYS - 1, Number(opts.nightsAgo) || 0))), state: 'ended' };
  const accounts = HUB.store.data.accounts.map((x) => ({ id: x.id, name: x.name }));
  return { ...summarize(readRange(w.from, w.to), { from: w.from, to: w.to, accounts, now }), which, state: w.state, night: { ...night }, nightsAgo: which === 'last' ? Number(opts.nightsAgo) || 0 : 0 };
};
HUB.journalStart = function journalStart() {
  prune();
  setInterval(HUB.journalBeat, BEAT);
  setInterval(prune, 6 * 3600000);
};

// a normal quit: one last line so the last minute's Gold is not lost (main.js before-quit)
HUB.journalFlush = () => { try { return HUB.journalBeat(); } catch { return false; } };

module.exports = { summarize, nightWindow, tonightWindow, parseLines, parseClock, dayFile, GAP, CAUSE };
