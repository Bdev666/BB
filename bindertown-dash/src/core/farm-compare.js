'use strict';
// Farm Lab: farm A against farm B on the minutes the farm ledger really measured (features/farm.js), kept apart so it can be checked.
// A row is one clean farming minute: [minute, level, net Gold, kill Gold, kills]. Read-only maths: nothing here talks to a game.
//
// Why blocks: sales and auto-sell come in lumps and the minutes next to each other are alike, so the spread of single minutes
// makes a difference look surer than it is. The minutes are put in roughly 10-minute blocks (in time order) and the spread is taken
// across the blocks. A difference counts only when it is bigger than about 2 standard errors (95 %) AND both sides have enough.

const BLOCK = 10;          // minutes per block
const MIN_MINUTES = 30;    // fewer measured minutes than this on a side: "ข้อมูลน้อย"
const MIN_BLOCKS = 3;
const Z = 1.96;

// rows -> what one side earned. opt: { level, from, to } (level: only rows within +-5 levels; from/to: minute numbers, inclusive)
function farmSide(rows, opt) {
  const o = opt || {};
  const r = (rows || []).filter((x) => Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[2])
    && (o.from == null || x[0] >= o.from) && (o.to == null || x[0] <= o.to)
    && (!o.level || !x[1] || Math.abs(x[1] - o.level) <= 5)).sort((a, b) => a[0] - b[0]);
  const n = r.length;
  if (!n) return { minutes: 0, blocks: 0, netHr: 0, seHr: null, killsHr: 0, killGoldHr: 0, from: null, to: null };
  const mean = (k) => r.reduce((t, x) => t + (Number(x[k]) || 0), 0) / n;
  const blocks = [];
  // Balance the remainder across blocks so every minute contributes to both estimates.
  const count = Math.floor(n / BLOCK);
  for (let i = 0; i < count; i++) {
    const part = r.slice(Math.floor(i * n / count), Math.floor((i + 1) * n / count));
    blocks.push(part.reduce((t, x) => t + x[2], 0) / part.length);
  }
  let seHr = null;
  if (blocks.length >= 2) {
    const m = mean(2);
    const sd = Math.sqrt(blocks.reduce((t, x, i) => {
      const size = Math.floor((i + 1) * n / count) - Math.floor(i * n / count);
      return t + size * (x - m) ** 2;
    }, 0) / (count - 1));
    seHr = Math.round(sd / Math.sqrt(n) * 60);
  }
  const lvs = r.map((x) => x[1]).filter((v) => v > 0);
  return {
    minutes: n, blocks: blocks.length,
    netHr: Math.round(mean(2) * 60), seHr, killsHr: Math.round(mean(4) * 60), killGoldHr: Math.round(mean(3) * 60),
    from: r[0][0], to: r[n - 1][0], lvMin: lvs.length ? Math.min(...lvs) : null, lvMax: lvs.length ? Math.max(...lvs) : null,
  };
}

// a and b from farmSide. verdict: 'a' | 'b' (that side earns more, past the 95 % range) | 'tie' (inside it) | 'thin' (not enough minutes)
function farmCompare(a, b) {
  const diffHr = b.netHr - a.netHr;
  const pct = a.netHr > 0 ? Math.round(diffHr / a.netHr * 1000) / 10 : null;
  const thin = [a, b].filter((s) => s.minutes < MIN_MINUTES || s.blocks < MIN_BLOCKS || s.seHr == null);
  if (thin.length) return { verdict: 'thin', diffHr, pct, rangeHr: null, need: MIN_MINUTES, why: thin.map((s) => (s === a ? 'A' : 'B')).join(' และ ') };
  const rangeHr = Math.round(Z * Math.sqrt(a.seHr * a.seHr + b.seHr * b.seHr));
  const verdict = Math.abs(diffHr) <= rangeHr ? 'tie' : diffHr > 0 ? 'b' : 'a';
  return { verdict, diffHr, pct, rangeHr, need: MIN_MINUTES };
}

module.exports = { BLOCK, MIN_MINUTES, MIN_BLOCKS, farmSide, farmCompare };
