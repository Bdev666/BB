// Refreshes the game data that ships inside the app from the game wiki (built from the game's own code):
//   src/game-names.js   names of jobs, skills, monsters, items, maps + which monsters live where
//   src/mob-table.js    monster role and level (species stays as it was; a new monster has none)
//   src/drop-prices.js  NPC sell price of every monster's drop item (wiki page /items/drop)
//   src/mob-drops.js    per monster EXP / Job EXP / Gold and drop chances (only with --drops)
//   src/item-sell.js    NPC sell price of every other item (gear base price, materials, potions ...)
// Run: node tools/update-game-data.js        (prints what changed; add --write to save)
//      add --drops to also read the 229 monster pages (EXP, Gold, drop chances -> src/mob-drops.js; takes a few minutes)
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
  const equip = {}; const use = {};
  for (const i of d.items.slice().sort((a, b) => a.id.localeCompare(b.id))) { if (i.equip) equip[i.id] = [i.equip.slotTh, i.equip.lv || 1, i.equip.atk || 0, i.equip.matk || 0, i.equip.def || 0, (i.equip.jobs || []).join(',')]; if (/potion|elixir|ether/.test(i.id) && i.use && i.use.length) use[i.id] = i.use[0]; }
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
  report('item equip', require(src('item-equip.js')), equip); report('item use', require(src('item-use.js')), use);
  report('item sell', require(src('item-sell.js')), sell); report('mob table', oldMobs.MOBS, mobs); report('drop prices', require(src('drop-prices.js')), prices);
  if (lost.length) console.log('drop rows not matched to a monster:', lost.length, lost.slice(0, 5).join(' | '));
  if (Object.keys(prices).length < 200) throw new Error('too few drop prices read: the wiki page changed? nothing written');
  if (!write) { console.log('(dry run: add --write to save)'); return; }
  fs.writeFileSync(src('game-names.js'), "// Binder Town names, from the game wiki's data file (wiki.bindertowngame.com/tools/build-data.json,\n// which the wiki builds from the game's own code). Regenerate: node tools/update-game-data.js --write\nmodule.exports = " + JSON.stringify(names) + ';\n');
  const tail = fs.readFileSync(src('mob-table.js'), 'utf8'); const t = tail.slice(tail.indexOf('\nconst CATEGORY'));
  fs.writeFileSync(src('mob-table.js'), "// Monster role, level and species: roles and levels from the game wiki's data (build-data.json); species from the Binder Town client.\n// A level of 0 = a wide range, the live level is used instead. Regenerate: node tools/update-game-data.js --write\nconst MOBS = {\n" + Object.entries(mobs).map(([k, v]) => `  ${k}: ${JSON.stringify(v).replace(/,/g, ', ')},`).join('\n') + '\n};\n' + t);
  fs.writeFileSync(src('drop-prices.js'), "// NPC sell price (Silver, before the economy index) of each monster's drop item, from the game wiki (/items/drop). The formula in\n// game-adapter.js is only the fallback for a monster that is not in this list. Regenerate: node tools/update-game-data.js --write\nmodule.exports = {\n" + Object.keys(prices).sort().map((k) => `  ${k}: ${prices[k]},`).join('\n') + '\n};\n');
  fs.writeFileSync(src('item-equip.js'), '// Gear from the game data (wiki build-data.json, built from the game code): id -> [slot (Thai), level to wear, ATK, MATK, DEF at +0, jobs that can wear it (empty = all)].\n// Regenerate: node tools/update-game-data.js --write (the app also refreshes it from the wiki once a day)\nmodule.exports = ' + JSON.stringify(equip) + ';\n');
  fs.writeFileSync(src('item-use.js'), "// What a potion does, as the game's own item card says it (wiki build-data.json). Regenerate: node tools/update-game-data.js --write\nmodule.exports = " + JSON.stringify(use) + ';\n');
  fs.writeFileSync(src('item-sell.js'), '// NPC sell price (Silver, base: Normal x1, Magic x2.5, Rare x6, Epic x16) of every item the game sells to a shop, from the game wiki data.\n// Regenerate: node tools/update-game-data.js --write (the app also refreshes it from the wiki once a day)\nmodule.exports = ' + JSON.stringify(sell) + ';\n');
  if (process.argv.includes('--drops')) {
    const KEEP = { 'การ์ด & วิญญาณ': 'c', 'ของมีค่า': 'v', 'ชิ้นส่วนมอน (ขาย NPC)': 'p', 'วัตถุดิบ / ของใช้': 'm' };
    const num = (x) => parseFloat(String(x).replace(/,/g, '')); const out = {}; const ids = d.mobs.map((m) => m.id).slice(0, +process.env.DROP_LIMIT || undefined); let next = 0; const bad = [];
    const one = async (id) => {
      const h = await (await get('/mob/' + id)).text();
      const m = /EXP <span class="num">([\d,.]+)<\/span> · .*?Job EXP<\/button> <span class="num">([\d,.]+)<\/span> · Gold <span class="num">([\d,]+)(?:–([\d,]+))?<\/span> <small class="muted">\(ที่ Lv (\d+)/.exec(h);
      const sec = /<section class="sec" id="s\d+"><h2>ของดรอป<\/h2>(.*?)<\/section>/s.exec(h);
      if (!m || !sec) { bad.push(id); return; }
      const rows = []; let lane = '';
      for (const tr of sec[1].match(/<tr.*?<\/tr>/gs) || []) {
        const lh = /class="lane-h"><td[^>]*>(.*?)<\/td>/s.exec(tr); if (lh) { lane = decode(lh[1].replace(/<[^>]+>/g, '')).trim(); continue; }
        const k = KEEP[lane]; const a = /href="\/item\/([A-Za-z0-9_|~#:.+-]+)"/.exec(tr); const c = [...tr.matchAll(/<td class="r">(.*?)<\/td>/gs)].map((x) => x[1]);
        if (!k || !a || c.length < 3) continue;
        const ch = /([\d.,]+)%/.exec(c[0]); const q = /(\d+)(?:–(\d+))?/.exec(c[2]); if (!ch || !q) continue;
        rows.push([k, a[1], num(ch[1]), +q[1], +(q[2] || q[1])]);
      }
      out[id] = { x: Math.round(num(m[1])), j: Math.round(num(m[2])), g: [num(m[3]), num(m[4] || m[3])], l: +m[5], d: rows };
    };
    await Promise.all(Array.from({ length: 8 }, async () => { while (next < ids.length) await one(ids[next++]).catch(() => bad.push('?')); }));
    console.log(`monster pages read: ${Object.keys(out).length} of ${ids.length}${bad.length ? ', not read: ' + bad.join(',') : ''}`);
    if (Object.keys(out).length < ids.length * 0.95) throw new Error('too many monster pages failed: mob-drops.js not written');
    fs.writeFileSync(src('mob-drops.js'), "// Per monster, from the game wiki (/mob/<id>): x = EXP, j = Job EXP, g = Gold min-max, l = the level those are for,\n// d = drops [kind (c card/spirit, v valuable, p monster part sold to the NPC, m material), item id, chance % per kill, qty min, qty max].\n// Chances are base (before night x1.4, Premium x1.15, PvP channel x1.3). Regenerate: node tools/update-game-data.js --drops --write\nmodule.exports = {\n" + Object.keys(out).sort().map((k) => `  ${k}: ${JSON.stringify(out[k])},`).join('\n') + '\n};\n');
  }
  console.log('written');
})().catch((e) => { console.error('FAILED:', e.message); process.exit(1); });
