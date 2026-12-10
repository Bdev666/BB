const HUB = require('../core/hub');

// ---------- game data from the wiki, kept current without a new release ----------
// The wiki builds its data from the game's own code (build-data.json: jobs, skills, monsters, items, maps). Once a day the app asks for it,
// keeps a copy in the user data folder and puts what it says into the tables the app already uses (names, monster roles / levels / homes).
// What ships inside the app is the fallback: no network, a changed shape or a bad answer changes nothing.
const NAMES = require('../game-names');
const { MOBS } = require('../mob-table');
const ITEM_SELL = require('../item-sell');
const ITEM_EQUIP = require('../item-equip');
const ITEM_USE = require('../item-use');
const DROP_PRICE = require('../drop-prices'); // what each monster's junk sells for (the Gold of a kill since 10 Dec)
const { parseDropPage } = require('../drop-page');
const URL_DROPS = 'https://wiki.bindertowngame.com/items/drop';
const URL_DATA = 'https://wiki.bindertowngame.com/tools/build-data.json';
const EVERY_MS = 24 * 3600 * 1000;
const file = () => HUB.path.join(HUB.userDataDir, 'game-data.json');

// the answer has to look like the data (a few hundred skills, thousands of items) before anything is changed
function valid(d) {
  return !!d && Array.isArray(d.jobs) && d.jobs.length >= 6 && Array.isArray(d.skills) && d.skills.length > 200 && Array.isArray(d.mobs) && d.mobs.length > 100
    && Array.isArray(d.items) && d.items.length > 1000 && Array.isArray(d.maps) && d.maps.length > 50
    && d.items.every((i) => i && typeof i.id === 'string' && typeof i.name === 'string') && d.mobs.every((m) => m && typeof m.id === 'string');
}
// puts the wiki's data into NAMES and the monster table, in place (every module holds these objects). Returns what changed.
function apply(d) {
  const got = { items: 0, maps: 0, mobs: 0, skills: 0, levels: 0, roles: 0 };
  const names = (key, list) => { for (const x of list) { if (!x || typeof x.id !== 'string' || typeof x.name !== 'string' || !x.name) continue; if (NAMES[key][x.id] !== x.name) { if (!(x.id in NAMES[key]) && key !== 'mobs') got[key === 'jobs' ? 'skills' : key]++; NAMES[key][x.id] = x.name; } } };
  names('jobs', d.jobs); names('skills', d.skills); names('items', d.items); names('maps', d.maps); names('mobs', d.mobs);
  for (const i of d.items) {
    if (i.sell > 0 && ITEM_SELL[i.id] !== i.sell) ITEM_SELL[i.id] = i.sell;
    if (i.equip) ITEM_EQUIP[i.id] = [i.equip.slotTh, i.equip.lv || 1, i.equip.atk || 0, i.equip.matk || 0, i.equip.def || 0, (i.equip.jobs || []).join(',')];
    if (/potion|elixir|ether/.test(i.id) && Array.isArray(i.use) && i.use.length) ITEM_USE[i.id] = String(i.use[0]);
  }
  const homes = {};
  for (const m of d.mobs) {
    const [lo, hi] = Array.isArray(m.levels) && m.levels.length === 2 ? m.levels : [0, 0];
    for (const h of m.homes || []) if (h && h.map) (homes[h.map] = homes[h.map] || []).push([m.id, lo, hi, m.role]);
    const t = MOBS[m.id];
    if (!t) { MOBS[m.id] = [m.role, lo === hi ? lo : 0, '']; got.mobs++; continue; }
    if (m.role && t[0] !== m.role) { t[0] = m.role; got.roles++; }
    if (t[1] && !(t[1] >= lo && t[1] <= hi)) { t[1] = lo === hi ? lo : 0; got.levels++; } // 0 = a wide range: the live level is used
  }
  if (Object.keys(homes).length > 30) { for (const k of Object.keys(NAMES.homes)) delete NAMES.homes[k]; Object.assign(NAMES.homes, homes); }
  got.junk = applyDrops(d.dropPrices);
  return got;
}
// junk prices: only a full page (200+ monsters, sane numbers) replaces what the app has
function applyDrops(p) {
  if (!p || typeof p !== 'object' || Object.keys(p).length < 200 || !Object.values(p).every((v) => Number.isFinite(v) && v > 0 && v < 1e7)) return 0;
  let n = 0; for (const [k, v] of Object.entries(p)) if (DROP_PRICE[k] !== v) { DROP_PRICE[k] = v; n++; }
  return n;
}
HUB.gameData = { valid, apply, applyDrops };

HUB.loadGameData = function loadGameData() {
  try {
    const d = JSON.parse(HUB.fs.readFileSync(file(), 'utf8'));
    if (!valid(d)) return;
    const got = apply(d.data || d);
    HUB.log.info(`game data from the wiki (saved ${d.at ? new Date(d.at).toISOString().slice(0, 16) : '?'}) applied: ${Object.entries(got).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(', ') || 'nothing new'}`);
  } catch { /* no copy yet */ }
};
// the browser's own network stack (it follows the PC's proxy settings like the game windows do); plain https only without Electron
async function download() {
  let net = null; try { net = require('electron').net; } catch { net = null; }
  if (net && typeof net.fetch === 'function') {
    const res = await net.fetch(URL_DATA, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text(); if (text.length > 20 * 1024 * 1024) throw new Error('too big');
    return JSON.parse(text);
  }
  return new Promise((resolve, reject) => {
    const req = require('https').get(URL_DATA, { timeout: 30000 }, (res) => {
      if (res.statusCode !== 200) { res.resume(); reject(new Error(`HTTP ${res.statusCode}`)); return; }
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => req.destroy(new Error('timeout'))); req.on('error', reject);
  });
}
async function downloadText(url) {
  let net = null; try { net = require('electron').net; } catch { net = null; }
  const res = await (net && typeof net.fetch === 'function' ? net.fetch(url, { signal: AbortSignal.timeout(60000) }) : fetch(url, { signal: AbortSignal.timeout(60000) }));
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}
HUB.gameDataTick = async function gameDataTick(force = false) {
  let at = HUB.gameDataTried || 0; // a failed try also waits (until the next start or the next day)
  if (!at) { try { at = JSON.parse(HUB.fs.readFileSync(file(), 'utf8')).at || 0; } catch { at = 0; } }
  if (!force && at && Date.now() - at < EVERY_MS) return null;
  HUB.gameDataTried = Date.now();
  try {
    const data = await download();
    if (!valid(data)) { HUB.log.warn('game data from the wiki: the answer does not look like the data, not used'); return null; }
    // the junk page too (not in the data file); a failure keeps the prices the app has
    try { const r = parseDropPage(await downloadText(URL_DROPS), data.mobs, require('../drop-names')); if (Object.keys(r.prices).length >= 200) data.dropPrices = r.prices; else HUB.log.info(`junk prices from the wiki: only ${Object.keys(r.prices).length} read, not used`); } catch (e) { HUB.log.info(`junk prices from the wiki: not updated (${e.message})`); }
    const got = apply(data);
    HUB.fs.writeFileSync(file() + '.tmp', JSON.stringify({ at: Date.now(), data })); HUB.fs.renameSync(file() + '.tmp', file());
    HUB.log.info(`game data from the wiki updated: ${Object.entries(got).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(', ') || 'nothing new'}`);
    return got;
  } catch (e) { HUB.log.info(`game data from the wiki: not updated (${e.message})`); return null; }
};
