'use strict';
// Performance meter (Q0 of BRIEF-BinderDash-Performance-TH.md). It only MEASURES: nothing here changes what the program does.
//   loop      main-process event-loop delay (p50 / p95 / p99 / max per 10 s window): a long number here = the whole program stutters
//   tasks     every SCHEDULE job: how long its synchronous part blocked the main process, and how long the whole job took
//   push      the Dashboard state: build + stringify time, size, sends per second
//   save      Store.save() time (it writes files)
//   market    price asks (priceGear): time per batch, pieces asked, pieces the market did not answer
//   accounts  per account: game FPS (from the page), page-read time, RAM and CPU of the game's own process
// Read it: Settings > "สุขภาพประสิทธิภาพ", the IPC 'perf-report', one log line a minute (`perf:`), or set BD_PERF_DUMP=<file> to have the whole
// report written there every 10 s (for a benchmark run).
const { monitorEventLoopDelay } = require('perf_hooks');
const fs = require('fs');
const HUB = require('../core/hub');

// a small rolling window of numbers with quantiles
class Ring {
  constructor(n = 240) { this.a = []; this.n = n; this.total = 0; this.count = 0; this.worst = 0; }
  add(v) {
    if (!Number.isFinite(v)) return;
    this.a.push(v); if (this.a.length > this.n) this.a.shift();
    this.total += v; this.count++; if (v > this.worst) this.worst = v;
  }
  q(p) { if (!this.a.length) return null; const s = [...this.a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; }
  mean() { return this.count ? this.total / this.count : null; }
}
const r1 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
const ring = (r) => ({ n: r.count, mean: r1(r.mean()), p50: r1(r.q(0.5)), p95: r1(r.q(0.95)), max: r1(r.worst) });

const P = HUB.perf = {
  startedAt: Date.now(),
  tasks: new Map(),
  pushBuild: new Ring(), pushBytes: new Ring(), pushSent: 0, pushSame: 0, pushStamps: [],
  save: new Ring(), market: new Map(), snap: new Map(),
  loop: [], // last 30 windows, each { at, p50, p95, p99, max, mean } in ms
};
const task = (name) => { let t = P.tasks.get(name); if (!t) { t = { runs: 0, skipped: 0, sync: new Ring(), whole: new Ring(), slowSync: 0, running: 0 }; P.tasks.set(name, t); } return t; };
P.taskRun = (name, syncMs) => { const t = task(name); t.runs++; t.sync.add(syncMs); if (syncMs > 100) t.slowSync++; };
P.taskDone = (name, wholeMs) => { task(name).whole.add(wholeMs); };
P.taskSkip = (name) => { task(name).skipped++; };
P.pushBuilt = (ms, bytes) => { P.pushBuild.add(ms); P.pushBytes.add(bytes); };
P.pushWent = () => { P.pushSent++; const now = Date.now(); P.pushStamps.push(now); while (P.pushStamps.length && now - P.pushStamps[0] > 60000) P.pushStamps.shift(); };
P.pushSkipped = () => { P.pushSame++; };
P.marketAsk = (kind, ms, asked, missed) => {
  let m = P.market.get(kind); if (!m) { m = { batches: 0, ms: new Ring(60), asked: 0, missed: 0 }; P.market.set(kind, m); }
  m.batches++; m.ms.add(ms); m.asked += asked || 0; m.missed += missed || 0;
};
P.snapRead = (id, ms) => { let r = P.snap.get(id); if (!r) { r = new Ring(120); P.snap.set(id, r); } r.add(ms); };

// ---- event-loop delay ----
const hist = monitorEventLoopDelay({ resolution: 20 }) /* RES below */;
hist.enable();
const RES = 20; // the histogram's timer period: Node counts it in every value, so an idle loop reads ~RES, not 0
setInterval(() => {
  const ms = (ns) => Math.max(0, Math.round(ns / 1e4) / 100 - RES); // ns -> ms (2 decimals), minus the timer period = the real delay
  if (hist.count) P.loop.push({ at: Date.now(), p50: ms(hist.percentile(50)), p95: ms(hist.percentile(95)), p99: ms(hist.percentile(99)), max: ms(hist.max), mean: ms(hist.mean) });
  if (P.loop.length > 30) P.loop.shift();
  hist.reset();
}, 10000).unref();

// ---- Store.save() ----
try { const { Store } = require('../store'); Store.onSave = (ms, bytes) => P.save.add(ms); } catch { /* the meter works without it */ }

// ---- processes: RAM and CPU of each game window's own process ----
function processes() {
  let metrics = []; try { metrics = require('electron').app.getAppMetrics(); } catch { return { available: false }; }
  const mb = (m) => Math.round(((m.memory && m.memory.workingSetSize) || 0) / 1024);
  const by = new Map(metrics.map((m) => [m.pid, m]));
  const main = metrics.find((m) => m.type === 'Browser');
  return {
    available: true,
    totalMB: metrics.reduce((t, m) => t + mb(m), 0),
    cpuPct: r1(metrics.reduce((t, m) => t + ((m.cpu && m.cpu.percentCPUUsage) || 0), 0)),
    mainMB: main ? mb(main) : null, mainCpuPct: main ? r1(main.cpu && main.cpu.percentCPUUsage) : null,
    of: (g) => { let pid = null; try { pid = g.win && !g.win.isDestroyed() ? g.win.webContents.getOSProcessId() : null; } catch { /* no window */ } const m = pid && by.get(pid); return m ? { ramMB: mb(m), cpuPct: r1(m.cpu && m.cpu.percentCPUUsage) } : null; },
  };
}

HUB.perfReport = function perfReport() {
  const now = Date.now(); const pr = processes();
  const last = P.loop[P.loop.length - 1] || null;
  const recent = P.loop.slice(-30);
  const tasks = [...P.tasks].map(([name, t]) => ({ name, runs: t.runs, skipped: t.skipped, slowSync: t.slowSync, sync: ring(t.sync), whole: ring(t.whole) }))
    .sort((a, b) => (b.sync.p95 || 0) - (a.sync.p95 || 0));
  const accounts = [];
  for (const [id, g] of HUB.games || []) {
    if (!g || g.demo) continue;
    const f = g.perf || null; const rd = P.snap.get(id); const p = pr.available ? pr.of(g) : null;
    accounts.push({
      id, name: (HUB.account && (HUB.account(id) || {}).name) || '', online: g.status === 'online',
      fps: f && f.n ? { avg: r1(f.sum / f.n), min: f.min, worstFrameMs: f.worst, samples: f.n } : null,
      pageRead: rd ? ring(rd) : null, ramMB: p ? p.ramMB : null, cpuPct: p ? p.cpuPct : null,
    });
  }
  const sec = Math.max(1, Math.min(60, (now - P.startedAt) / 1000));
  return {
    at: new Date(now).toISOString(), uptimeSec: Math.round((now - P.startedAt) / 1000),
    loop: { last, worstP99: recent.length ? Math.max(...recent.map((w) => w.p99)) : null, worstMax: recent.length ? Math.max(...recent.map((w) => w.max)) : null },
    tasks,
    push: { build: ring(P.pushBuild), bytes: ring(P.pushBytes), sent: P.pushSent, unchanged: P.pushSame, perSec: r2(P.pushStamps.length / sec) },
    save: ring(P.save),
    market: Object.fromEntries([...P.market].map(([k, m]) => [k, { batches: m.batches, ms: ring(m.ms), asked: m.asked, missed: m.missed, missedPct: m.asked ? r1((m.missed / m.asked) * 100) : null }])),
    process: pr.available ? { totalMB: pr.totalMB, cpuPct: pr.cpuPct, mainMB: pr.mainMB, mainCpuPct: pr.mainCpuPct } : null,
    accounts,
  };
};

// one line an hour about the market: how many prices were asked, how many the market never answered, how the bot did. When a player
// says "the market does not answer" this line (in the log bundle) says how often, and since when, without a new version to find out.
let lastHour = { asked: 0, missed: 0, batches: 0, botAsked: 0, botServed: 0, botShared: 0, botListed: 0 };
setInterval(() => {
  try {
    const m = P.market.get('priceGear') || { asked: 0, missed: 0, batches: 0, ms: new Ring(1) };
    const b = HUB.marketBotStats ? HUB.marketBotStats() : {};
    const cur = { asked: m.asked, missed: m.missed, batches: m.batches, botAsked: b.asked || 0, botServed: b.served || 0, botShared: b.shared || 0, botListed: b.listed || 0 };
    const prev = lastHour; const d = (k) => cur[k] - prev[k];
    lastHour = cur;
    const asked = d('asked'); const missed = d('missed');
    HUB.log.info(`market hour: asked ${asked} piece(s) in ${d('batches')} batch(es), no answer ${missed}${asked ? ` (${Math.round((missed / asked) * 100)}%)` : ''}, batch p50 ${r1(m.ms.q(0.5)) ?? '-'} ms · bot asked ${d('botAsked')}, served from cache ${d('botServed')}, shared ${d('botShared')}, listed ${d('botListed')}${b.slow ? ' · market slow: bot asks fewer kinds' : ''}`);
  } catch (e) { HUB.log.warn('market hour line: ' + e.message); }
}, 3600000).unref();

// one line a minute in the log: the numbers that say "stutter" at a glance
setInterval(() => {
  try {
    const r = HUB.perfReport(); const slow = r.tasks.find((t) => t.sync.p95 != null);
    const acc = r.accounts.map((a) => `#${a.id} fps ${a.fps ? `${a.fps.avg}/${a.fps.min}` : '-'} ram ${a.ramMB == null ? '-' : a.ramMB + 'MB'} read p95 ${a.pageRead ? a.pageRead.p95 + 'ms' : '-'}`).join(' · ');
    HUB.log.info(`perf: loop p99 ${r.loop.worstP99 == null ? '-' : r.loop.worstP99 + 'ms'} (max ${r.loop.worstMax == null ? '-' : r.loop.worstMax + 'ms'}) · push ${r.push.perSec}/s ${r.push.bytes.p95 == null ? '-' : Math.round(r.push.bytes.p95 / 1024) + 'KB'} build p95 ${r.push.build.p95 == null ? '-' : r.push.build.p95 + 'ms'} · save p95 ${r.save.p95 == null ? '-' : r.save.p95 + 'ms'} · slowest task ${slow ? `${slow.name.slice(0, 28)} p95 ${slow.sync.p95}ms` : '-'} · app ${r.process ? r.process.totalMB + 'MB' : '-'}${acc ? ' · ' + acc : ''}`);
  } catch (e) { HUB.log.warn('perf line: ' + e.message); }
}, 60000).unref();

// benchmark runs: BD_PERF_DUMP=<file> keeps the full report in that file (rewritten every 10 s)
if (process.env.BD_PERF_DUMP) {
  const file = process.env.BD_PERF_DUMP;
  setInterval(() => { try { fs.writeFileSync(file, JSON.stringify(HUB.perfReport(), null, 2)); } catch (e) { HUB.log.warn('perf dump: ' + e.message); } }, 10000).unref();
}
