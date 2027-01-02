const HUB = require('../core/hub');

// ---------- farm ledger: what one minute of farming is really worth, per map ----------
// Counted: the Silver balance going up while AUTO farms = Silver from kills (the game's own number, so combo and
// Gold cards are already in it) + the game's auto-sell / Soulforge of Normal/Magic gear, minus potions bought and
// respawn fees, + ETC picked up at the NPC price. Never counted: market prices, mail, Pass, bounty rewards (a minute
// with one of those in it is left out), minutes on the road, at a world boss or without a kill.
const FARM_KEEP = 300; // rows (= farming minutes) kept per account + map
const FARM_DAYS = 10;
let farmDirtyStore = false;
function farmBucket(g) {
  const m = Math.floor(Date.now() / 60000);
  if (!g.ledger || g.ledger.m !== m) {
    if (g.ledger) farmClose(g.ledger);
    g.ledger = { m, id: g.accId, map: HUB.mapOf(g), lv: g.data.stats.level || 0, bal: 0, kill: 0, etc: 0, kills: 0, dirty: !!g.travelling };
  }
  return g.ledger;
}
HUB.farmDirty = function farmDirty(g) { if (g) farmBucket(g).dirty = true; };
HUB.farmEvent = function farmEvent(id, g, ev) {
  if (!g.inGame || g.demo) return;
  const L = farmBucket(g);
  if (ev.type === 'kill') { L.kills++; L.kill += Number(ev.silver) || 0; }
  // what a kill is worth = its Gold + its junk: since the 10 Dec patch monsters drop no Gold, the Gold is in the junk (same total as before)
  else if (ev.type === 'loot' && ev.value > 0 && /^drop_/.test(ev.id || '')) { L.etc += ev.value; L.kill += ev.value; (g.etcPrice || (g.etcPrice = {}))[HUB.baseOf(ev.id)] = ev.value / (ev.qty || 1); }
  else if (ev.type === 'sold' && ev.auto) { const p = g.etcPrice && g.etcPrice[HUB.baseOf(ev.id || '')]; if (p) L.etc -= p * (ev.qty || 1); else if (/^drop_/.test(ev.id || '')) L.kill += ev.silver || 0; } // junk sold before it was seen: the kills' Gold // ETC sold by the game: the balance has it now
  else if (ev.type === 'sold' && !ev.auto && /^drop_/.test(ev.id || '') && g.etcPrice && g.etcPrice[HUB.baseOf(ev.id)]) L.etc -= g.etcPrice[HUB.baseOf(ev.id)] * (ev.qty || 1); // junk sold (counted when picked up): Gold in, junk out
  else if (ev.type === 'sold' && !ev.auto) L.dirty = true; // a sale from the sell window (old loot) is not this minute's farming
};
HUB.farmBalance = function farmBalance(g) {
  const s = Number(g.data.stats.silver);
  if (!Number.isFinite(s)) return;
  const L = farmBucket(g);
  if (g.lastBal != null) L.bal += s - g.lastBal;
  if (L.map !== HUB.mapOf(g) || (g.claimUntil && Date.now() < g.claimUntil)) L.dirty = true; // changed map inside the minute / rewards coming in
  g.lastBal = s;
};
function farmClose(L) {
  if (L.dirty || !L.kills || !L.map || HUB.WORLD_ARENAS.has(L.map) || !L.id) return;
  if (L.bal - L.kill > 20000000) { HUB.log.info(`farm ledger acc ${L.id}: +${L.bal} Silver in one minute on ${L.map} (not from kills or sales?) -> left out`); return; } // a claim / trade the dashboard did not see
  if (L.bal + L.etc - L.kill < -10000000) { HUB.log.info(`farm ledger acc ${L.id}: ${L.bal} Silver in one minute on ${L.map} (spent on something other than farming?) -> left out`); return; } // a refine / market buy / seal: one such minute made a map look like -41M G/h
  const all = HUB.store.data.farm || (HUB.store.data.farm = {});
  const key = `${L.id}:${L.map}`;
  const rows = all[key] || (all[key] = []);
  rows.push([L.m, L.lv, Math.round(L.bal + L.etc), Math.round(L.kill), L.kills]);
  const old = Math.floor(Date.now() / 60000) - FARM_DAYS * 1440;
  while (rows.length && (rows.length > FARM_KEEP || rows[0][0] < old)) rows.shift();
  farmDirtyStore = true;
}
// per map for one account, near its level: Silver per hour (median of the minutes, one bad minute does not swing it)
let farmHistCache = null;
function farmHist() { if (!farmHistCache || Date.now() - farmHistCache.at > 30 * 60000) { let h = {}; try { h = HUB.selftest.farmHistory(14); } catch (e) { HUB.log.warn(`farm history: ${e.message}`); } farmHistCache = { at: Date.now(), h }; } return farmHistCache.h; }
HUB.farmSummary = function farmSummary(accId, level, sinceMin = 0) {
  const live = farmSummaryLedger(accId, level, sinceMin);
  if (sinceMin) return live; // a measurement window: only what was measured in it
  // + the stats log (every 10 min, 14 days): what kills earned per map (Gold + junk, the same before and after the 10 Dec patch). It has no auto-sell, so maps known only from
  // there get an estimate: their kill Silver x this account's own (profit / kill Silver) from maps measured both ways
  const hist = farmHist(); const byMap = new Map(live.map((x) => [x.map, x]));
  const ratios = live.filter((x) => x.minutes >= 10 && x.killSilverHr > 0).map((x) => x.netHr / x.killSilverHr);
  const ratio = ratios.length ? Math.max(0.8, Math.min(3, ratios.reduce((t, x) => t + x, 0) / ratios.length)) : 1;
  for (const a of Object.values(hist)) {
    if (Number(a.acc) !== accId || HUB.WORLD_ARENAS.has(a.map)) continue;
    const st = a.steps.filter((s) => !level || !s.lv || Math.abs(s.lv - level) <= 5);
    const min = st.reduce((t, s) => t + s.min, 0); if (min < 20) continue;
    const killHr = Math.round(st.reduce((t, s) => t + s.silver, 0) / min * 60); const killsHr = Math.round(st.reduce((t, s) => t + s.kills, 0) / min * 60);
    if (killsHr < 100) continue; // a town / standing around, not a farm
    // deaths cost: respawning in place is 5,000 G each in fields (a log: a Scout dying 45 times an hour paid
    // 2/3 of its kill Silver back in fees); time lost dead is already in the kill numbers
    const deathsHr = +(st.reduce((t, s) => t + (s.deaths || 0), 0) / min * 60).toFixed(1);
    const fee = Math.round(deathsHr * 5000);
    const x = byMap.get(a.map);
    if (x) Object.assign(x, { histMinutes: min, histKillHr: killHr, deathsHr });
    else { const e = { map: a.map, name: HUB.mapName(a.map), minutes: 0, netHr: Math.round(killHr * ratio) - fee, est: true, killSilverHr: killHr, killsHr, deathsHr, histMinutes: min, histKillHr: killHr, last: Math.max(...st.map((s) => s.t)) }; live.push(e); byMap.set(a.map, e); }
  }
  return live.sort((p, q) => q.netHr - p.netHr);
};
function farmSummaryLedger(accId, level, sinceMin = 0) {
  const out = [];
  for (const [key, rows] of Object.entries(HUB.store.data.farm || {})) {
    const [a, map] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)];
    if (Number(a) !== accId) continue;
    const r = rows.filter((x) => x[0] >= sinceMin && (!level || !x[1] || Math.abs(x[1] - level) <= 5));
    if (!r.length) continue;
    // the plain average: sales come in lumps, a median would leave them out
    const mean = r.reduce((t, x) => t + x[2], 0) / r.length;
    out.push({ map, name: HUB.mapName(map), minutes: r.length, netHr: Math.round(mean * 60), killSilverHr: Math.round(r.reduce((t, x) => t + x[3], 0) / r.length * 60), killsHr: Math.round(r.reduce((t, x) => t + x[4], 0) / r.length * 60), last: r[r.length - 1][0] * 60000 });
  }
  return out.sort((p, q) => q.netHr - p.netHr);
}
HUB.farmSaveTick = function farmSaveTick() { if (farmDirtyStore) { farmDirtyStore = false; HUB.store.save(); } };

// ---------- does this game build still have what each automation uses? ----------
const UI_CHECK_JS = `(() => { const g = window.__game; const has = (id) => !!document.getElementById(id);
  const fn = (k) => !!(g && typeof g[k] === 'function');
  const pages = !!document.querySelector('#autowin .awtabs'); // five-page AUTO window: its controls are drawn only while open
  return { api: fn('me') && fn('state') && fn('mapId'), sell: fn('sell'), autoPanel: has('autoopt') && (has('autowin') || has('autoopts')), farmRange: pages || has('au-farm'), targets: pages || has('au-targets'), respawnBox: pages || has('au-respawn'),
    hunt: has('openhunt') && has('huntwin'), channel: has('chbtn'), worldMap: has('worldwin') && !!document.querySelector('#worldwin [data-wm="go"]'), worldBtn: has('worldbtn') }; })()`;
const UI_USES = { api: 'อ่านข้อมูลตัวละคร (ทุกระบบ)', sell: 'ขายของให้ NPC', autoPanel: 'ตั้งค่า AUTO (ระยะฟาร์ม, เลือกมอน, เกิดที่เดิม)', farmRange: 'ระยะฟาร์ม (ค่าหัว)', targets: 'ตีเฉพาะมอนค่าหัว', respawnBox: 'เปิดเกิดที่เดิมอัตโนมัติ', hunt: 'ทำค่าหัว', channel: 'ย้าย CH เมื่อคนเยอะ', worldMap: 'เดินทางไปแมพ (หาที่ฟาร์ม / ไปฟาร์ม / กลับจุดเดิม)', worldBtn: 'แผนที่โลก' };
HUB.uiCheck = async function uiCheck(id, g) {
  if (!g.win || g.win.isDestroyed() || !g.inGame || g.demo) return;
  let r; try { r = await g.win.webContents.executeJavaScript(UI_CHECK_JS, true); } catch { return; }
  if (!r) return;
  const missing = Object.entries(r).filter(([, ok]) => !ok).map(([k]) => k);
  g.uiMissing = missing;
  if (missing.length) {
    HUB.log.warn(`acc ${id}: this game build lacks what some automations use: ${missing.join(', ')}`);
    HUB.setAlert(id, 'uiMissing', true, `⚠ เกมอัปเดต: ระบบเหล่านี้อาจใช้ไม่ได้ · ${missing.map((k) => UI_USES[k] || k).join(' · ')} · ส่ง log ให้ผู้พัฒนา`);
  } else { if (g.alerts.has('uiMissing')) HUB.setAlert(id, 'uiMissing', false); HUB.log.info(`acc ${id}: game buttons used by the automations: all there`); }
};

// ---------- who drives this character now ----------
// Material trips run only when idle. Raid takes priority, other drivers wait until the return.
const DRIVE_PRIO = { raid: 6, manual: 5.5, pvp: 5.2, worldboss: 5.1, material: 5, plan: 4.5, bounty: 4, refine: 2, stuck: 1, ram: 0 };
HUB.DRIVE_TH = { raid: 'อยู่ในห้อง Raid', manual: 'ทำคำสั่งเดินทาง/ฝากของที่สั่งไว้', material: 'ฝากวัตถุดิบและกลับจุดเดิม', pvp: 'กลับหลังตายใน PvP', worldboss: 'ไป World Boss และกลับจุดเดิม', plan: 'ทำตามแผนฟาร์ม', bounty: 'ทำค่าหัว', refine: 'ตีบวก', stuck: 'แก้ AUTO ค้าง', ram: 'โหลดหน้าเกมใหม่' };
// A Raid room (the game's new auto queue takes the account there from wherever it farms): AUTO in it only keeps the buffs up, so
// nothing is hit and nothing should be "fixed" until the account is out again
HUB.inRaid = (g) => /^raid_/.test(HUB.mapOf(g));
HUB.driverOf = function driverOf(g) {
  const list = [];
  if (HUB.inRaid(g)) list.push('raid');
  if (g.manualTrip) list.push('manual');
  if (g.materialTrip) list.push('material');
  if (g.pvpDrive) list.push('pvp');
  if (g.wbDrive) list.push('worldboss');
  if (g.turbo && g.turbo.running) list.push('refine');
  if (g.planDrive) list.push('plan');
  if (g.bounty && g.bounty.on) list.push('bounty');
  if (g.ramReloadAt && Date.now() - g.ramReloadAt < 90 * 1000) list.push('ram');
  list.sort((a, b) => DRIVE_PRIO[b] - DRIVE_PRIO[a]);
  return list[0] || null;
};
// who may go ahead: nobody else drives, or it is itself, or it outranks the one driving
HUB.mayAct = function mayAct(g, who) {
  const d = HUB.driverOf(g);
  return !d || d === who || DRIVE_PRIO[who] > DRIVE_PRIO[d];
};
HUB.waitNote = function waitNote(g) { const d = HUB.driverOf(g); return d ? `รอ: กำลัง${HUB.DRIVE_TH[d]}` : ''; };

// ---------- AUTO not acting: no skill cast and no kill for 3 minutes on a farm map ----------
// A log (4 Dec): a Mage cast nothing for 14 hours while tiny damage-reflect "hits" kept the old clock (any own hit) fresh, so neither this
// fix nor the idle alert ever fired. Activity is now what the character really does: a skill / basic attack it sends, or a kill.
// own hits are never activity (the reflect damage that hid the 14 hours is an own hit); kills always come from the server, casts while the
// frame watcher is attached
// 16 Dec log: an account on AUTO "Gathering" (logging on howling_steppes) cast and killed nothing, so it was "fixed" every 3 min and
// its page reloaded; the gather / fish requests AUTO sends count as activity too
HUB.lastAction = (g) => Math.max(g.lastCastAt || 0, g.lastKillAt || 0, g.lastGatherAt || 0);
async function stuckCheck(id, g) {
  const s = HUB.store.data.settings;
  if (HUB.depositHeld?.(g)) return; // a failed deposit round left AUTO off on purpose
  if (!s.stuckFix || !g.inGame || g.demo || g.status !== 'online' || g.alerts.has('death') || g.humanCheck || g.data.stats.dead || g.pvp?.hold) return;
  const d0 = HUB.driverOf(g); if (d0 && d0 !== 'bounty') return; // something else runs it (a bounty standing on its map may be helped)
  if (g.bounty && g.bounty.on && g.bounty.phase === 'travel') return;
  const map = HUB.mapOf(g); if (!HUB.isFieldMap || !HUB.isFieldMap(map)) return; // towns, boss rooms, Raid: nothing to fight here
  const now = Date.now(); const last = Math.max(HUB.lastAction(g), g.inGameAt || 0, g.autoSeenOffAt || 0, g.kickAt || 0);
  if (now - last < 3 * 60000) return;
  const ui = await HUB.liveUi(id);
  if (ui.sleeping || g.potionStopped) { g.autoSeenOffAt = now; return; } // the game's sleep screen / the no-potion stop: leave AUTO as it is
  // Fishing: one cast can wait minutes for a bite (the game: "ปล่อยไว้ได้ตลอด"); Gathering: a node can take a while to come back
  if (ui.auto && (ui.mode === 'fish' || (ui.mode === 'gather' && now - (g.lastGatherAt || 0) < 10 * 60000))) { g.autoSeenOffAt = now; return; }
  if (!ui.auto) {
    // AUTO off: the player's choice while their hands are on the game; otherwise put back on at once, like a person playing would
    const away = !HUB.atWindow(g, now);
    if (s.autoResume === false || !away) { g.autoSeenOffAt = now; return; }
    HUB.log.info(`acc ${id}: AUTO was off on ${map} with nobody at the game window -> AUTO on`);
    g.data.log('other', '▶ AUTO ปิดอยู่และไม่มีคนอยู่หน้าเกม · เปิด AUTO ให้');
    await HUB.gameCommand(id, 'auto', {}); g.kickAt = now; HUB.selftest.count(id, 'autoResume'); HUB.keeperNote && HUB.keeperNote(id, g, 'autoResume', 'AUTO ปิดอยู่ ไม่มีคนอยู่หน้าเกม · เปิด AUTO ให้');
    return;
  }
  g.kicks = (g.kicks || []).filter((t) => now - t < 3600000);
  if (g.kicks.length >= 4) {
    // four AUTO off/on in an hour did not bring it back: the page is stuck (the player's rule: reload only when stuck or cut off)
    if (!g.stuckReloadAt || now - g.stuckReloadAt > 30 * 60000) {
      g.stuckReloadAt = now; g.kicks = [];
      HUB.log.info(`acc ${id}: AUTO did nothing after 4 off/on in an hour on ${map} -> reloading the game page`);
      HUB.notify(id, 'idle', '🔧 AUTO ไม่ทำงานแม้ปิด/เปิดใหม่ 4 ครั้ง · โหลดหน้าเกมใหม่ให้');
      HUB.keeperNote && HUB.keeperNote(id, g, 'reload', 'AUTO ไม่ทำงานแม้ปิด/เปิด 4 ครั้งใน 1 ชม. · โหลดหน้าเกมใหม่');
      try { g.win.webContents.reload(); } catch { /* closed */ }
    }
    return;
  }
  g.kicks.push(now); g.kickAt = now;
  HUB.log.info(`acc ${id}: AUTO on but no cast or kill for ${Math.round((now - last) / 60000)} min on ${map} -> AUTO off/on (${g.kicks.length} this hour)`);
  g.data.log('other', '🔧 AUTO เปิดอยู่แต่ไม่ได้ร่ายสกิล/ฆ่ามอน 3 นาที · ปิดแล้วเปิด AUTO ใหม่');
  HUB.selftest.count(id, 'stuckFix'); HUB.keeperNote && HUB.keeperNote(id, g, 'stuckFix', `AUTO ไม่ร่ายสกิล/ไม่ฆ่ามอน ${Math.round((now - last) / 60000)} นาที · ปิด/เปิด AUTO ใหม่`);
  await HUB.gameCommand(id, 'auto', {}); await HUB.sleep(1500);
  await HUB.setAuto(id, true);
}

HUB.stuckCheck = stuckCheck;

// ---------- travel with the game's own world map ----------
// The map panel's footer is the game's answer to "is there a way there": a "warp" button (its price on it, and it warps AT
// ONCE when pressed, with no question) and / or a "walk" button. So warp is pressed only when the price line says free, or
// when it is no more than the price the player has just confirmed. Anything else unreadable = nothing is pressed.
// Runs inside the game page (sent as text): no outside names.
async function worldPage(MAP, NAME, PICK) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const win = document.getElementById('worldwin'); const open = document.getElementById('worldbtn');
  if (!win || !open) return { ok: false, why: 'ไม่พบแผนที่โลกของเกม' };
  const wasOpen = win.style.display === 'block';
  const close = () => { if (wasOpen) return; const x = win.querySelector('[data-wmclose]'); if (x) x.click(); };
  if (!wasOpen) open.click();
  // the window's own click handler selects whatever map a [data-wmmap] button inside it names
  const select = document.createElement('button'); select.type = 'button'; select.dataset.wmmap = MAP; select.hidden = true;
  win.appendChild(select); select.click(); select.remove();
  const head = () => { const h = win.querySelector('[data-wm="head"] h2'); return h ? h.textContent.trim() : ''; };
  const foot = () => win.querySelector('[data-wm="go"]');
  for (let i = 0; i < 12; i++) { // the list of towns one can warp to comes from the server
    const loading = foot() && foot().querySelector('button.warp:not([data-wmgo])');
    if (head() === NAME && !loading) break;
    await wait(300);
  }
  if (head() !== NAME || !foot()) { close(); return { ok: false, why: 'แผนที่โลกไม่แสดงปลายทางที่ตรงกัน' }; }
  const warpB = foot().querySelector('button[data-wmgo="warp"]'); const walkB = foot().querySelector('button[data-wmgo="walk"]');
  let warp = null;
  if (warpB) {
    const label = warpB.querySelector('b'); const money = label && label.querySelector('.money');
    const free = !!label && !money && /^(วาร์ป|Warp)\s*(ฟรี|Free) · Premium$/.test(label.textContent.trim());
    const price = money && /^[\d,]+$/.test(money.textContent.trim()) ? Number(money.textContent.trim().replace(/,/g, '')) : null;
    // "lands there" is plain text; "land at a town, then walk N maps" is two spans: only the first is a warp all the way
    const small = warpB.querySelector('small');
    warp = { cost: free ? 0 : price, disabled: !!warpB.disabled, direct: !!small && !small.querySelector('span') };
  }
  const walk = walkB ? { disabled: !!walkB.disabled, text: (walkB.querySelector('small') || walkB).textContent.trim() } : null;
  const info = { ok: true, warp, walk, note: warpB || walkB ? '' : foot().textContent.trim() };
  if (!PICK) { close(); return info; }
  const freeNow = !!warp && warp.cost === 0 && !warp.disabled;
  const mode = PICK.mode === 'auto' ? (freeNow ? 'freeWarp' : 'walk') : PICK.mode;
  const fail = (why) => { close(); return { ...info, ok: false, why }; };
  if (PICK.direct && !(mode === 'freeWarp' && warp && warp.direct)) return fail('ไม่มีวาร์ปตรงถึงปลายทาง');
  if (mode === 'freeWarp' && !freeNow) return fail('วาร์ปฟรีไม่ได้ตอนนี้');
  if (mode === 'paidWarp' && !(warp && !warp.disabled && warp.cost !== null && warp.cost <= PICK.maxGold)) return fail('ราคาวาร์ปเปลี่ยนหรืออ่านไม่ได้ · ดูทางไปใหม่');
  if (mode === 'walk' && !walk) return fail(info.note || 'เกมไม่มีทางเดินไปแมพนี้');
  if (mode === 'walk' && walk.disabled) { close(); return { ...info, via: 'walk', already: true }; } // already walking there
  const box = document.getElementById('buyconfirm');
  const asking = () => !!box && !box.hidden && getComputedStyle(box).display !== 'none';
  const before = asking();
  (mode === 'walk' ? walkB : warpB).click();
  await wait(500);
  // the game has a question of its own (e.g. too little Soul Seal power): the player answers it, never BinderDash
  if (!before && asking()) { const t = document.getElementById('bctitle'); return { ...info, ok: false, why: `เกมถามยืนยันก่อน: ${t ? t.textContent.trim() : ''} · ตอบในหน้าเกม` }; }
  return { ...info, via: mode };
}
const runWorld = async (g, map, pick) => {
  try { return await g.win.webContents.executeJavaScript(`(${worldPage})(${[map, HUB.mapName(map), pick].map((x) => JSON.stringify(x)).join(',')})`, true); } catch (e) { return { ok: false, why: e.message }; }
};
HUB.travelOptions = async function travelOptions(g, map) {
  const r = await runWorld(g, map, null);
  return r && r.ok ? { ...r, map, name: HUB.mapName(map) } : { ok: false, error: (r && r.why) || 'อ่านทางไปไม่ได้' };
};
// opt.mode: 'auto' (free warp, else walk: never pays) · 'walk' · 'freeWarp' · 'paidWarp' with opt.maxGold the confirmed price
HUB.travelTo = travelTo;
async function travelTo(id, g, map, stop = null, opt = {}) {
  if (HUB.mapOf(g) === map) return { ok: true, here: true };
  const wasAuto = !!(await HUB.liveUi(id).catch(() => null))?.auto;
  await HUB.setAuto(id, false); // the game's travel walks; AUTO would fight on the way
  await HUB.warpGap(g); // right after another warp (the arena exit) the game would refuse or walk instead
  const stopped = stop?.();
  const r = stopped ? null : await runWorld(g, map, { mode: opt.mode || (g.materialTrip ? 'walk' : 'auto'), maxGold: opt.maxGold || 0, direct: !!opt.direct });
  if (!r || !r.ok) {
    if (!stopped && wasAuto) await HUB.setAuto(id, true, { unlessSleeping: true }); // nothing moved: farm on
    return { ok: false, error: stopped ? 'หยุดการเดินทาง' : `เดินทางไม่ได้ (${(r && r.why) || '?'})` };
  }
  if (r.via !== 'walk') HUB.markWarp(g);
  g.travelling = { map, at: Date.now() }; HUB.farmDirty(g);
  HUB.log.info(`acc ${id}: travel ${HUB.mapOf(g)} -> ${map} (${r.via})`);
  return { ok: true, via: r.via };
}
// "travelling" still true? A trip whose owner stopped watching (a bounty switched off or timed out on the way) ends here
HUB.travellingNow = function travellingNow(g) {
  const trip = g.travelling;
  if (!trip) return false;
  if (HUB.mapOf(g) === trip.map || Date.now() - (trip.at || 0) > 6 * 60000) { g.travelling = null; return false; }
  return true;
};
// a travel the player started: "travelling" ends on arrival (or is given up), so the other systems go on
HUB.watchArrival = function watchArrival(id, g, map, limit = 6 * 60000) {
  const trip = g.travelling;
  const timer = setInterval(() => {
    if (g.travelling !== trip) { clearInterval(timer); return; }
    if (HUB.mapOf(g) !== map && g.inGame && Date.now() - trip.at < limit) return;
    clearInterval(timer); g.travelling = null;
    HUB.log.info(`acc ${id}: travel to ${map} ${HUB.mapOf(g) === map ? 'arrived' : 'not confirmed'}`);
  }, 1000);
  timer.unref?.();
};
// dying a lot on a farm map costs real money (5,000 G a respawn): say so once in a while, with a better map
function deathRateCheck(id, g) {
  const now = Date.now(); const map = HUB.mapOf(g);
  if (!map || HUB.WORLD_ARENAS.has(map)) return;
  const n = (g.deathLog || []).filter((t) => now - t < 3600000).length;
  if (n < 20 || (g.deathWarnAt && now - g.deathWarnAt < 6 * 3600000) || HUB.store.data.settings.notify.deathRate === false) return;
  if (g.inGameAt && now - g.inGameAt < 45 * 60000) return; // an hour's worth first
  g.deathWarnAt = now;
  const lv = g.data.stats.level || 0;
  const rows = HUB.farmSummary(id, lv).filter((x) => !HUB.WORLD_ARENAS.has(x.map));
  const here = rows.find((x) => x.map === map);
  const better = rows.filter((x) => x.map !== map && (x.deathsHr == null || x.deathsHr < n / 2) && (!here || x.netHr > here.netHr))[0];
  HUB.log.info(`acc ${id}: ${n} deaths in the last hour on ${map} (~${n * 5000} G in respawns)${better ? ` -> suggest ${better.map} (${better.netHr}/h)` : ''}`);
  HUB.notify(id, 'deathRate', `☠ ตาย ${n} ครั้งใน 1 ชม. ที่ ${HUB.mapName(map)} · ค่าเกิด ~${(n * 5000).toLocaleString('en-US')} G/ชม.${here ? ` (เงินจากมอน ~${Math.round(here.killSilverHr / 1000)}k/ชม.)` : ''}${better ? ` · แมพที่คุ้มกว่า: ${better.name} ~${Math.round(better.netHr / 1000)}k/ชม. (ย้ายเองถ้าต้องการ)` : ''}`);
}
// ---------- standing in a town instead of farming: say so (nothing walks it back: the player decides where it farms) ----------
// A log: after a death (no respawn in place) the account stood in the town for 5-6 hours, AUTO on and nothing to hit. Once per stay,
// after 10 minutes in a town with nobody at the game window: a notification.
function townWatch(id, g) {
  const now = Date.now(); const map = HUB.mapOf(g);
  if (!map || g.status !== 'online' || g.data.stats.dead) return;
  if (!HUB.isTown(map) || HUB.driverOf(g)) { g.townSince = 0; g.townSaid = false; return; }
  if (!g.townSince) g.townSince = now;
  if (g.townSaid || now - g.townSince < 10 * 60000) return;
  if (HUB.atWindow(g)) return; // the player is at the game: on purpose
  g.townSaid = true;
  HUB.log.info(`acc ${id}: standing in ${map} for 10 min, not farming`);
  HUB.notify(id, 'idle', `🏙 ยืนอยู่ในเมือง ${HUB.mapName(map)} 10 นาทีแล้ว ไม่ได้ฟาร์ม${HUB.isPremium(id, g) ? '' : ' (ไม่มี Premium: ตายแล้วเกิดในเมือง)'} · พาไปจุดฟาร์มเองแล้วเปิด AUTO`);
}
HUB.townWatch = townWatch;
HUB.farmTick = function farmTick() {
  for (const [id, g] of HUB.games) {
    if (!g.inGame || g.demo) continue;
    farmBucket(g); // closes the minute that just ended
    stuckCheck(id, g).catch(() => {});
    deathRateCheck(id, g);
    try { townWatch(id, g); } catch (e) { HUB.log.warn(`acc ${id}: town watch: ${e.message}`); }
  }
};
