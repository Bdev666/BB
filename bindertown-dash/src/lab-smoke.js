// Build Lab regression check against the live game: electron . --lab-smoke   (compare)   |   electron . --lab-smoke=write   (new baseline)
// Runs a few fixed characters through the Lab (the game's own formulas, from the live site) and compares every class path's score with
// tools/lab-baseline.json: a path that drops more than 10 % fails (exit code 1), a path that is gone or an error fails too. The game's own
// balance patches move the numbers on purpose: after one, check the change makes sense and write a new baseline.
const fs = require('fs'); const path = require('path');
const FILE = path.join(__dirname, '..', 'tools', 'lab-baseline.json');
const STATS = { melee: { str: 99, agi: 80, vit: 60, int: 1, dex: 70, luk: 30 }, ranged: { str: 1, agi: 70, vit: 50, int: 1, dex: 99, luk: 40 }, caster: { str: 1, agi: 20, vit: 40, int: 99, dex: 70, luk: 20 } };
const CASES = [['mage', 'caster'], ['acolyte', 'caster'], ['rogue', 'melee'], ['scout', 'ranged'], ['knight', 'melee'], ['warrior', 'melee'], ['summoner', 'caster']];

async function run(labCall, write) {
  const out = {}; const t0 = Date.now();
  for (const [job, kind] of CASES) for (const mode of ['farm', 'boss']) {
    const q = { job, level: 115, jobLevel: 50, c2Job: 50, c2Points: 70, stats: STATS[kind], mode, pack: 6, fightMode: 'sustain', ...(mode === 'boss' ? { target: 'wraithroot_colossus' } : {}) };
    try { const r = await labCall(`window.__bdLab.run(${JSON.stringify(q)})`); out[`${job}:${mode}`] = Object.fromEntries(r.results.map((x) => [x.c2 || 'c1', Math.round(x.score)])); } catch (e) { out[`${job}:${mode}`] = { error: String(e.message || e) }; }
  }
  let code = 0; const lines = [];
  if (write) { fs.writeFileSync(FILE, JSON.stringify(out, null, 1) + '\n'); lines.push(`baseline written: ${Object.keys(out).length} cases`); }
  else {
    let base = {}; try { base = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { lines.push('no baseline (tools/lab-baseline.json): run --lab-smoke=write first'); code = 1; }
    for (const [k, paths] of Object.entries(out)) {
      if (paths.error) { lines.push(`FAIL ${k}: ${paths.error}`); code = 1; continue; }
      for (const [p, v] of Object.entries(paths)) { const b = (base[k] || {})[p]; if (b == null) { lines.push(`new  ${k} ${p} ${v}`); continue; } const d = v / Math.max(1, b) - 1; if (d < -0.1) { lines.push(`FAIL ${k} ${p}: ${b} -> ${v} (${Math.round(d * 100)}%)`); code = 1; } else if (Math.abs(d) > 0.02) lines.push(`moved ${k} ${p}: ${b} -> ${v} (${d > 0 ? '+' : ''}${Math.round(d * 100)}%)`); }
      for (const p of Object.keys(base[k] || {})) if (!(p in paths)) { lines.push(`FAIL ${k} ${p}: path gone`); code = 1; }
    }
    lines.push(code ? 'LAB SMOKE: FAILED' : 'LAB SMOKE: ok');
  }
  lines.push(`(${Math.round((Date.now() - t0) / 1000)} s)`);
  return { code, text: lines.join('\n') };
}
module.exports = { run };
