// Refreshes the game data that ships inside the app from the game wiki (built from the game's own code):
//   src/game-names.js   names of jobs, skills, monsters, items, maps + which monsters live where
//   src/mob-table.js    monster role and level (species stays as it was; a new monster has none)
//   src/drop-prices.js  NPC sell price of every monster's drop item (wiki page /items/drop)
//   src/item-sell.js    NPC sell price of every other item (gear base price, materials, potions ...)
// Run: node tools/update-game-data.js        (prints what changed; add --write to save)
// The running app also pulls the same data once a day (src/features/gamedata.js); this keeps the built-in copy current.
const fs = require('fs'); const path = require('path');
const BASE = 'https://wiki.bindertowngame.com';
const write = process.argv.includes('--write');
const src = (f) => path.join(__dirname, '..', 'src', f);
const get = async (u, tries = 3) => { for (let i = 0; i < tries; i++) { try { const r = await fetch(BASE + u, { signal: AbortSignal.timeout(90000) }); if (r.ok) return r; } catch { /* retry */ } } throw new Error('could not fetch ' + u); };
const decode = (t) => t.replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

(async () => {
  const d = await (await get('/tools/build-data.json')).json();
  const old = require(src('game-names.js')); const oldMobs = require(src('mob-table.js'));
  const names = { jobs: {}, skills: {}, mobs: {}, items: {}, maps: {}, homes: {}, jobSkills: old.jobSkills };
  for (const k of ['jobs', 'skills', 'mobs', 'items', 'maps']) for (const x of d[k]) names[k][x.id] = x.name;
  for (const m of d.mobs) for (const h of m.homes || []) (names.homes[h.map] = names.homes[h.map] || []).push([m.id, (m.levels || [0, 0])[0], (m.levels || [0, 0])[1], m.role]);
  const sell = {}; for (const i of d.items.slice().sort((a, b) => a.id.localeCompare(b.id))) if (i.sell > 0) sell[i.id] = i.sell;
  const mobs = {};
  for (const m of d.mobs.slice().sort((a, b) => a.id.localeCompare(b.id))) {
    const [lo, hi] = m.levels || [0, 0]; const o = oldMobs.MOBS[m.id];
    let lv = o ? o[1] : (lo === hi ? lo : 0); if (o && lv && !(lv >= lo && lv <= hi)) lv = lo === hi ? lo : 0;
    mobs[m.id] = [m.role, lv, o ? o[2] : ''];
  }
  // drop prices: one row per drop item with its NPC price; named by "<category> · <Monster>" or by the drop's own name
  const html = await (await get('/items/drop')).text();
  const dropNames = require(src('drop-names.js')); const inv = {}; for (const [k, v] of Object.entries(dropNames)) (inv[v] = inv[v] || []).push(k);
  const byName = Object.fromEntries(d.mobs.map((m) => [m.name, m.id])); const prices = {}; const lost = [];
  for (const row of html.split(/<tr/).slice(1)) {
    const cells = [...row.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((c) => decode(c[1].replace(/<[^>]+>/g, '').trim()));
    const price = cells.map((c) => /^(\d+) G$/.exec(c)).find(Boolean); if (!price || !cells[0]) continue;
    const label = cells[0]; const nm = label.includes(' · ') ? label.split(' · ').pop().trim() : null;
    const id = (nm && byName[nm]) || (inv[label] && inv[label].length === 1 ? inv[label][0] : null);
    if (id) prices[id] = +price[1]; else lost.push(label);
  }
  const report = (what, a, b) => { const ka = Object.keys(a); const kb = Object.keys(b); const ch = kb.filter((k) => k in a && JSON.stringify(a[k]) !== JSON.stringify(b[k])).length; console.log(`${what}: ${ka.length} -> ${kb.length} (new ${kb.filter((k) => !(k in a)).length}, gone ${ka.filter((k) => !(k in b)).length}, changed ${ch})`); };
  for (const k of ['jobs', 'skills', 'mobs', 'items', 'maps', 'homes']) report('names.' + k, old[k], names[k]);
  report('item sell', require(src('item-sell.js')), sell); report('mob table', oldMobs.MOBS, mobs); report('drop prices', require(src('drop-prices.js')), prices);
  if (lost.length) console.log('drop rows not matched to a monster:', lost.length, lost.slice(0, 5).join(' | '));
  if (Object.keys(prices).length < 200) throw new Error('too few drop prices read: the wiki page changed? nothing written');
  if (!write) { console.log('(dry run: add --write to save)'); return; }
  fs.writeFileSync(src('game-names.js'), "// Binder Town names, from the game wiki's data file (wiki.bindertowngame.com/tools/build-data.json,\n// which the wiki builds from the game's own code). Regenerate: node tools/update-game-data.js --write\nmodule.exports = " + JSON.stringify(names) + ';\n');
  const tail = fs.readFileSync(src('mob-table.js'), 'utf8'); const t = tail.slice(tail.indexOf('\nconst CATEGORY'));
  fs.writeFileSync(src('mob-table.js'), "// Monster role, level and species: roles and levels from the game wiki's data (build-data.json); species from the Binder Town client.\n// A level of 0 = a wide range, the live level is used instead. Regenerate: node tools/update-game-data.js --write\nconst MOBS = {\n" + Object.entries(mobs).map(([k, v]) => `  ${k}: ${JSON.stringify(v).replace(/,/g, ', ')},`).join('\n') + '\n};\n' + t);
  fs.writeFileSync(src('drop-prices.js'), "// NPC sell price (Silver, before the economy index) of each monster's drop item, from the game wiki (/items/drop). The formula in\n// game-adapter.js is only the fallback for a monster that is not in this list. Regenerate: node tools/update-game-data.js --write\nmodule.exports = {\n" + Object.keys(prices).sort().map((k) => `  ${k}: ${prices[k]},`).join('\n') + '\n};\n');
  fs.writeFileSync(src('item-sell.js'), '// NPC sell price (Silver, base: Normal x1, Magic x2.5, Rare x6, Epic x16) of every item the game sells to a shop, from the game wiki data.\n// Regenerate: node tools/update-game-data.js --write (the app also refreshes it from the wiki once a day)\nmodule.exports = ' + JSON.stringify(sell) + ';\n');
  console.log('written');
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
