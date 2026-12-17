// "สรุปเมื่อคืน": mock data for 3 accounts, no game, no real account. Run: node tools/overnight.test.js
process.env.TZ = 'Asia/Bangkok';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const HUB = require('../src/core/hub');

const logs = [];
HUB.log = { info: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')) };
HUB.baseOf = (k) => String(k).split(/[#|]/)[0];
const { summarize, nightWindow, tonightWindow, parseLines, dayFile, GAP } = require('../src/features/overnight');

let pass = 0;
const test = (name, fn) => { try { fn(); pass++; } catch (err) { console.error(`✗ ${name}\n`, err); process.exit(1); } };
const T = (d, h, m = 0) => new Date(2026, 11, d, h, m, 0, 0).getTime(); // December 2026, local time
const MIN = 60000;

// a night 16 Dec 22:00 -> 17 Dec 08:00, beats every minute from 21:30 to 08:30 (the app's own timing)
// acc 1: online the whole time, kills + NPC sales + junk in the bag
// acc 2: online, server drops it 01:10-01:25 (reconnects by itself), then a market collect
// acc 3: online until 23:00, then no data until 06:00 (its app was closed: the journal has nothing for it)
const ACCS = [{ id: 1, name: 'A' }, { id: 2, name: 'B' }, { id: 3, name: 'C' }];
function mockNight() {
  const beats = [];
  for (let t = T(16, 21, 30); t <= T(17, 8, 30); t += MIN) {
    const closed = t > T(16, 23, 0) && t < T(17, 6, 0);
    const a = {};
    a[1] = { s: 'online', g: { kill: 10, npc: t % (10 * MIN) === 0 ? 500 : 0 }, uv: 1000 + Math.round((t - T(16, 21, 30)) / MIN) };
    const down2 = t >= T(17, 1, 10) && t < T(17, 1, 25);
    a[2] = { s: down2 ? (t < T(17, 1, 13) ? 'disconnected' : 'reconnecting') : 'online' };
    if (t === T(17, 3, 0)) a[2].g = { market: 250000 };
    if (t === T(17, 3, 0)) a[2].fee = 100;
    if (!closed) a[3] = { s: t >= T(17, 6, 0) && t < T(17, 6, 3) ? 'loading' : 'online', g: { salvage: 7 } };
    beats.push({ t, a });
  }
  return beats;
}
const W = { from: T(16, 22, 0), to: T(17, 8, 0), accounts: ACCS, now: T(17, 9, 0) };

test('the window crosses midnight: 22:00 -> 08:00 is 10 hours, the night that just ended', () => {
  const w = nightWindow(T(17, 9, 15), '22:00', '08:00');
  assert.strictEqual(w.from, T(16, 22, 0)); assert.strictEqual(w.to, T(17, 8, 0));
  const during = nightWindow(T(17, 2, 0), '22:00', '08:00'); // in the middle of a night: "เมื่อคืน" is the one before, which has ended
  assert.strictEqual(during.from, T(15, 22, 0)); assert.strictEqual(during.to, T(16, 8, 0));
  const before = nightWindow(T(17, 21, 0), '22:00', '08:00'); // the evening before the next night: still last night
  assert.strictEqual(before.from, T(16, 22, 0));
  const prev = nightWindow(T(17, 9, 15), '22:00', '08:00', 1);
  assert.strictEqual(prev.from, T(15, 22, 0)); assert.strictEqual(prev.to, T(16, 8, 0));
  const custom = nightWindow(T(17, 9, 15), '23:30', '07:15');
  assert.strictEqual(custom.from, T(16, 23, 30)); assert.strictEqual(custom.to, T(17, 7, 15));
  const sameDay = nightWindow(T(17, 9, 15), '01:00', '06:00'); // a window after midnight only
  assert.strictEqual(sameDay.from, T(17, 1, 0)); assert.strictEqual(sameDay.to, T(17, 6, 0));
  const bad = nightWindow(T(17, 9, 15), 'xx', '99:00'); // nonsense -> the defaults
  assert.strictEqual(bad.from, T(16, 22, 0)); assert.strictEqual(bad.to, T(17, 8, 0));
});

test('"เมื่อคืน" = the latest ENDED night, "คืนนี้" = the one not ended (recording / not started): 21:59, 22:00, 23:59, 00:00, 08:00', () => {
  const cases = [
    // now,            last night from..to,          tonight from..to,           tonight state
    [T(17, 21, 59), [T(16, 22), T(17, 8)], [T(17, 22), T(18, 8)], 'notStarted'],
    [T(17, 22, 0), [T(16, 22), T(17, 8)], [T(17, 22), T(18, 8)], 'recording'],
    [T(17, 23, 59), [T(16, 22), T(17, 8)], [T(17, 22), T(18, 8)], 'recording'],
    [T(18, 0, 0), [T(16, 22), T(17, 8)], [T(17, 22), T(18, 8)], 'recording'],
    [T(18, 7, 59), [T(16, 22), T(17, 8)], [T(17, 22), T(18, 8)], 'recording'],
    [T(18, 8, 0), [T(17, 22), T(18, 8)], [T(18, 22), T(19, 8)], 'notStarted'],
  ];
  for (const [now, last, tonight, state] of cases) {
    const at = new Date(now).toTimeString().slice(0, 5);
    const l = nightWindow(now, '22:00', '08:00'); const n = tonightWindow(now, '22:00', '08:00');
    assert.deepStrictEqual([l.from, l.to], last, `last @${at}`); assert.ok(l.to <= now, `last ended @${at}`);
    assert.deepStrictEqual([n.from, n.to, n.state], [...tonight, state], `tonight @${at}`);
  }
});

test('"คืนนี้" while recording: only up to now counts, nothing after now is "missing"; before it starts everything is empty', () => {
  const beats = mockNight();
  const n = tonightWindow(T(17, 2, 0), '22:00', '08:00');
  const r = summarize(beats, { from: n.from, to: n.to, accounts: ACCS, now: T(17, 2, 0) });
  assert.strictEqual(r.spanMin, 240); assert.strictEqual(r.accounts[0].onlineMin, 240); assert.strictEqual(r.accounts[0].missingMin, 0);
  const pre = summarize(beats, { ...tonightWindow(T(17, 21, 0), '22:00', '08:00'), accounts: ACCS, now: T(17, 21, 0) });
  assert.strictEqual(pre.spanMin, 0); assert.strictEqual(pre.accounts[0].onlineMin, null);
});

test('DST night (Europe/Berlin, clocks back 25 Oct 2026): 22:00 -> 08:00 is 11 real hours', () => {
  process.env.TZ = 'Europe/Berlin';
  try {
    const w = nightWindow(new Date(2026, 9, 25, 9, 0).getTime(), '22:00', '08:00');
    assert.strictEqual((w.to - w.from) / 3600000, 11);
    assert.strictEqual(new Date(w.from).getHours(), 22); assert.strictEqual(new Date(w.to).getHours(), 8);
  } finally { process.env.TZ = 'Asia/Bangkok'; }
});

const S = summarize(mockNight(), W);
const [A, B, C] = S.accounts;

test('account 1, online all night: 600 minutes, no drops, Gold counted from events', () => {
  assert.strictEqual(S.spanMin, 600);
  assert.strictEqual(A.onlineMin, 600); assert.strictEqual(A.missingMin, 0);
  assert.deepStrictEqual(A.drops, []);
  // beats at 22:01 .. 08:00 inside the window = 600 beats x 10 kill Gold; NPC 500 at every 10th minute (22:10 .. 08:00) = 60
  assert.strictEqual(A.received.kill, 6000); assert.strictEqual(A.received.npc, 30000);
  assert.strictEqual(A.received.total, 36000); assert.strictEqual(A.received.net, 36000);
});

test('unsold junk is its own column and never part of the money received', () => {
  assert.strictEqual(A.unsold, 1000 + 630); // the last beat inside the window (08:00 = 630 minutes after 21:30)
  assert.strictEqual(A.received.total, 36000); // 1630 G of junk is not in it
  assert.ok(!('unsold' in A.received));
});

test('account 2: one drop 01:10, cause known, came back by itself after 15 minutes; market Gold minus the listing fee', () => {
  assert.strictEqual(B.drops.length, 1);
  const d = B.drops[0];
  assert.strictEqual(d.at, T(17, 1, 10)); assert.strictEqual(d.cause, 'หลุดจากเซิร์ฟเวอร์เกม');
  assert.strictEqual(d.back, 'self'); assert.strictEqual(d.outMin, 15);
  assert.strictEqual(B.onlineMin, 600 - 15);
  assert.strictEqual(B.received.market, 250000); assert.strictEqual(B.received.fee, 100); assert.strictEqual(B.received.net, 249900);
  assert.strictEqual(B.unsold, null); // never reported: "ไม่มีข้อมูล", not 0
});

test('account 3 / app closed 23:00-06:00: those 7 hours are missing (not offline, not 0), and it is not a "drop"', () => {
  assert.strictEqual(C.missingMin, 7 * 60 - 1); // the beat at 06:00 is skipped too, so the gap is 23:00 -> 06:01 minus its own minute
  assert.strictEqual(C.onlineMin, 60 + 120 - 2); // 22:00-23:00 and 06:00-08:00, minus 06:01 and 06:02 (loading after the reopen)
  assert.deepStrictEqual(C.drops, []); // coming back after the app was closed is not a disconnect
  assert.strictEqual(C.received.salvage, 7 * (60 + 121)); // beats 22:01-23:00 and 06:00-08:00 // only what was seen; the page says "เฉพาะช่วงที่มีข้อมูล" 
});

test('the closed hours are missing for every account of that app (the app writes for all of them or none)', () => {
  // same closed hours for all three accounts
  const beats = mockNight().map((b) => b);
  const closedAll = summarize(beats.filter((b) => !(b.t > T(16, 23, 0) && b.t < T(17, 6, 0))), W);
  for (const a of closedAll.accounts) assert.ok(a.missingMin >= 7 * 60 - 1, `${a.name}: ${a.missingMin}`);
});

test('a night with no beats at all: everything is "ไม่มีข้อมูล" (null), never 0', () => {
  const none = summarize([], W);
  for (const a of none.accounts) {
    assert.strictEqual(a.onlineMin, null); assert.strictEqual(a.received, null); assert.strictEqual(a.drops, null); assert.strictEqual(a.unsold, null);
    assert.strictEqual(a.missingMin, 600);
  }
});

test('the same lines read twice (app reopened, file copied) give the same summary: no duplicate drops or Gold', () => {
  const beats = mockNight();
  const twice = summarize([...beats, ...beats.map((b) => JSON.parse(JSON.stringify(b)))], W);
  assert.deepStrictEqual(twice, S);
  const viaText = summarize(parseLines(beats.map((b) => JSON.stringify(b)).join('\n') + '\n{"t":1,"a"\n' + beats.map((b) => JSON.stringify(b)).join('\n')), W);
  assert.deepStrictEqual(viaText, S); // and a half-written line from a crash is skipped
});

test('the app closed in the middle of a drop: how it ended is "unknown", not "came back by itself"', () => {
  const beats = [];
  for (let t = T(17, 0, 0); t <= T(17, 2, 0); t += MIN) beats.push({ t, a: { 1: { s: t >= T(17, 0, 30) ? 'disconnected' : 'online' } } });
  for (let t = T(17, 4, 0); t <= T(17, 5, 0); t += MIN) beats.push({ t, a: { 1: { s: 'online' } } });
  const r = summarize(beats, { ...W, accounts: [ACCS[0]] }).accounts[0];
  assert.strictEqual(r.drops.length, 1); assert.strictEqual(r.drops[0].back, 'unknown'); assert.strictEqual(r.drops[0].outMin, null);
});

test('a drop the player fixed by hand (reload) says so; one still down at the end says "not yet"', () => {
  const beats = [];
  for (let t = T(17, 0, 0); t <= T(17, 1, 0); t += MIN) beats.push({ t, a: { 1: { s: t >= T(17, 0, 10) && t < T(17, 0, 20) ? 'offline' : 'online', u: t === T(17, 0, 15) ? 1 : undefined }, 2: { s: t >= T(17, 0, 50) ? 'maintenance' : 'online' } } });
  const [r1, r2] = summarize(beats, { ...W, accounts: ACCS.slice(0, 2) }).accounts;
  assert.strictEqual(r1.drops[0].back, 'user'); assert.strictEqual(r1.drops[0].cause, 'เน็ตหลุด หรือเซิร์ฟเวอร์ไม่ตอบ');
  assert.strictEqual(r2.drops[0].back, 'notYet'); assert.strictEqual(r2.drops[0].cause, 'เกมปิดปรับปรุง');
});

test('the night still running: the hours after "now" are not counted as missing', () => {
  const beats = mockNight().filter((b) => b.t <= T(17, 2, 0));
  const r = summarize(beats, { ...W, now: T(17, 2, 0) });
  assert.strictEqual(r.spanMin, 240); assert.strictEqual(r.accounts[0].missingMin, 0); assert.strictEqual(r.accounts[0].onlineMin, 240);
});

// ---------- the app side: HUB.earn -> one line a minute in userData/journal -> HUB.overnightSummary ----------
test('journal: Gold is flushed once per beat, a reopened app does not count it again, the balance is never read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-journal-'));
  HUB.userDataDir = dir;
  HUB.store = { data: { accounts: ACCS.map((a) => ({ ...a })), settings: {} }, save() { this.saved = (this.saved || 0) + 1; } };
  const win = { isDestroyed: () => false };
  const mk = (status, silver) => ({ status, inGame: status === 'online', win, data: { stats: { silver } }, adapter: { inv: new Map([['drop_bone', 4], ['sword#1', 1]]) } });
  HUB.games = new Map([[1, mk('online', 9e9)], [2, mk('disconnected', 5)]]); // acc 3 not opened
  const realNow = Date.now; let clockNow = T(16, 23, 0);
  Date.now = () => clockNow;
  try {
    HUB.earn(HUB.games.get(1), 'kill', 40); HUB.earn(HUB.games.get(1), 'npc', 60); HUB.earn(HUB.games.get(1), 'fee', 100);
    HUB.earn(HUB.games.get(1), 'kill', -5); HUB.earn(HUB.games.get(1), 'kill', NaN); HUB.earn(HUB.games.get(1), 'bogus', 9); // ignored
    HUB.journalBeat();
    clockNow += MIN; HUB.journalBeat(); // nothing new came in: no Gold on this line
    const file = path.join(dir, 'journal', dayFile(T(16, 23, 0)));
    const lines = parseLines(fs.readFileSync(file, 'utf8'));
    assert.strictEqual(lines.length, 2);
    assert.deepStrictEqual(lines[0].a[1].g, { kill: 40, npc: 60 }); assert.strictEqual(lines[0].a[1].fee, 100);
    assert.strictEqual(lines[1].a[1].g, undefined);
    assert.strictEqual(lines[0].a[2].s, 'disconnected'); assert.strictEqual(lines[0].a[3].s, 'closed');
    assert.ok(Number.isFinite(lines[0].a[1].uv)); // the junk at its NPC price (sword#1 is not junk)
    assert.ok(!JSON.stringify(lines).includes('9000000000')); // the balance is nowhere in the journal
    // "reopen": a fresh runtime state, a beat after a gap; the earlier lines stay as they are, nothing is written twice
    HUB.games.get(1).earned = null; clockNow = T(17, 6, 0); HUB.journalBeat();
    const all = parseLines(fs.readFileSync(file, 'utf8') + (fs.existsSync(path.join(dir, 'journal', dayFile(clockNow))) ? fs.readFileSync(path.join(dir, 'journal', dayFile(clockNow)), 'utf8') : ''));
    assert.strictEqual(all.length, 3);
    // the summary from the files, with the time the user set
    clockNow = T(17, 9, 0);
    const r = HUB.overnightSummary({ from: '22:00', to: '08:00' });
    assert.strictEqual(r.accounts[0].received.kill, 40); assert.strictEqual(r.accounts[0].received.net, 0);
    assert.ok(r.accounts[0].missingMin > 400); // the app ran 3 minutes of the night
    assert.strictEqual(r.accounts[2].onlineMin, 0); // known: the window was not opened (not "no data")
    assert.deepStrictEqual(HUB.store.data.settings.night, { from: '22:00', to: '08:00' });
    HUB.overnightSummary({ from: '23:15', to: '07:45' });
    assert.deepStrictEqual(HUB.store.data.settings.night, { from: '23:15', to: '07:45' });
    HUB.overnightSummary({ from: 'nonsense' }); // a bad time is not stored
    assert.strictEqual(HUB.store.data.settings.night.from, '23:15');
  } finally { Date.now = realNow; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('journal: a failed disk write keeps the Gold for the next minute, a half-written line does not break the file, a restart writes nothing twice', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-journal2-'));
  HUB.userDataDir = dir;
  HUB.store = { data: { accounts: [{ id: 1, name: 'A' }], settings: {} }, save() {} };
  const g = { status: 'online', inGame: true, win: { isDestroyed: () => false }, data: { stats: {} }, adapter: { inv: new Map() } };
  HUB.games = new Map([[1, g]]);
  const realNow = Date.now; const realAppend = fs.appendFileSync; let clockNow = T(17, 1, 0); let diskFull = false;
  Date.now = () => clockNow;
  fs.appendFileSync = (f, text, ...rest) => { if (diskFull) { realAppend(f, text.slice(0, 7), ...rest); const e = new Error('ENOSPC: no space left on device'); e.code = 'ENOSPC'; throw e; } return realAppend(f, text, ...rest); };
  try {
    HUB.earn(g, 'npc', 500); HUB.earn(g, 'unconfirmed', 77);
    diskFull = true; assert.strictEqual(HUB.journalBeat(), false); // failed: half a line on disk
    assert.ok(g.earned && g.earned.npc === 500, 'kept in memory');
    clockNow += MIN; HUB.earn(g, 'npc', 300); assert.strictEqual(HUB.journalBeat(), false);
    diskFull = false; clockNow += MIN; HUB.earn(g, 'kill', 10);
    assert.strictEqual(HUB.journalBeat(), true);
    assert.strictEqual(g.earned, null, 'cleared only after the write');
    clockNow += MIN; HUB.journalBeat(); // nothing new
    // a normal quit: the last minute is written too
    HUB.earn(g, 'market', 1000); clockNow += 20000; assert.strictEqual(HUB.journalFlush(), true);
    // "restart": a fresh runtime, the same file
    g.earned = null; clockNow += 5 * MIN; HUB.journalBeat();
    const file = path.join(dir, 'journal', dayFile(T(17, 1, 0)));
    const lines = parseLines(fs.readFileSync(file, 'utf8'));
    const total = (k) => lines.reduce((n, b) => n + ((b.a[1].g || {})[k] || 0), 0);
    assert.deepStrictEqual([total('npc'), total('kill'), total('market')], [800, 10, 1000], 'every Gold once: none lost, none twice');
    assert.strictEqual(lines.reduce((n, b) => n + (b.a[1].uc || 0), 0), 77);
    assert.strictEqual(lines.length, 4, 'the two half lines are skipped (4 good: after the disk came back, the quiet minute, the quit, the restart)');
    const r = summarize(lines, { from: T(17, 0, 0), to: T(17, 8, 0), accounts: [{ id: 1, name: 'A' }], now: T(17, 9, 0) });
    assert.strictEqual(r.accounts[0].received.total, 1810); assert.strictEqual(r.accounts[0].unconfirmed, 77, '"not confirmed" is its own figure');
  } finally { Date.now = realNow; fs.appendFileSync = realAppend; fs.rmSync(dir, { recursive: true, force: true }); }
});

test('GAP is a few minutes, so one missed beat (a busy PC) is not "app closed"', () => {
  assert.ok(GAP >= 2 * MIN && GAP <= 5 * MIN);
  const beats = []; for (let t = T(17, 0, 0); t <= T(17, 1, 0); t += (t === T(17, 0, 30) ? 2 * MIN : MIN)) beats.push({ t, a: { 1: { s: 'online' } } });
  const r = summarize(beats, { ...W, from: T(17, 0, 0), to: T(17, 1, 0), accounts: [ACCS[0]] }).accounts[0];
  assert.strictEqual(r.missingMin, 0); assert.strictEqual(r.onlineMin, 60);
});


test('timeline segments: cover only seen time, merge neighbours, mark the drop, leave the closed hours out (drawn as unknown)', () => {
  const ok = (acc) => { let last = W.from; for (const [a, b] of acc.segments) { assert.ok(a >= last && b > a, 'ordered, no overlap'); last = b; } };
  ok(A); ok(B); ok(C);
  assert.deepStrictEqual(A.segments.map((x) => x[2]), ['on']); // one merged block, not 600
  assert.ok(B.segments.some(([a, b, k]) => k === 'drop' && a >= T(17, 1, 10) - 60000 && b <= T(17, 1, 26)));
  const seen = (acc) => acc.segments.reduce((n, [a, b]) => n + (b - a), 0) / 60000;
  assert.strictEqual(Math.round(seen(C)), C.coveredMin); // the gap is not painted at all
  assert.ok(!C.segments.some(([a, b]) => a < T(17, 5, 0) && b > T(17, 0, 0)));
  assert.deepStrictEqual(summarize([], W).accounts[0].segments, []);
});

console.log(`overnight summary: ${pass} tests passed`);
