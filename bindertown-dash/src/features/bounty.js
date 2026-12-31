const HUB = require('../core/hub');
require('./auto-window');

// ---------- daily bounties (ค่าหัว): claim what is done, then go and hunt the next one ----------
// Everything goes through the game's own hunt window: its list (map, monster, progress), its
// "go to map" button and the world map's "travel" button (the game walks there by itself),
// then the monster is looked up on the map, AUTO goes on next to it, and the reward is claimed at 40/40.
const MOB_BY_NAME = (() => { const m = require('../game-names').mobs || {}; const o = {}; for (const [id, nm] of Object.entries(m)) if (!o[nm]) o[nm] = id; return o; })();
const BOUNTY_LIST_JS = `(() => { const win = document.getElementById('huntwin'); if (!win) return null;
  const wasOpen = win.style.display === 'block'; if (!wasOpen) { const b = document.getElementById('openhunt'); if (!b) return null; b.click(); }
  const tab = win.querySelector('[data-htab="bounty"]'); if (tab && !tab.classList.contains('on')) tab.click();
  const out = [...document.querySelectorAll('#huntbody .hu1b')].map((x) => { const go = x.querySelector('[data-goto]'); const cl = x.querySelector('[data-claim]'); const sm = [...x.querySelectorAll('.hu1tx small')].map((e) => e.textContent);
    const band = /Lv\\s*(\\d+)\\D+(\\d+)/.exec(sm[0] || ''); const pr = /(\\d+)\\s*\\/\\s*(\\d+)/.exec(sm[1] || '');
    return { id: cl ? cl.dataset.claim : '', map: go ? go.dataset.goto : '', name: ((x.querySelector('.hu1tx b') || {}).textContent || '').replace(/\\s*×\\s*\\d+\\s*$/, '').trim(),
      lo: band ? +band[1] : 0, hi: band ? +band[2] : 0, prog: pr ? +pr[1] : 0, need: pr ? +pr[2] : 40, claimed: x.classList.contains('claimed'), done: x.classList.contains('done') }; });
  if (!wasOpen) win.style.display = 'none';
  return out; })()`;
// The game's "warp to X (then walk on)?" box. Answered only when it is that very box, for the map being travelled to:
// its two buttons, its title and its price line. Warp only when the price line says free; a price = walk (never pays Gold).
// Any other box, a hidden one, an unclear price or another destination: nothing is pressed and it stays for the player.
// Runs inside the game page (sent as text): no outside names.
function warpBoxPage(NAME, walking) {
  const el = (id) => document.getElementById(id);
  const box = el('buyconfirm');
  if (!box || box.hidden || box.style.display === 'none' || (!box.offsetParent && getComputedStyle(box).display === 'none')) return { box: false };
  const [title, body, yes, no] = ['bctitle', 'bcbody', 'bcyes', 'bcno'].map(el);
  const text = (e) => String((e && (e.innerText || e.textContent)) || '').trim();
  if (!title || !body || !yes || !no || !['เดินไปเอง', 'Walk'].includes(text(no)) || !['วาร์ป', 'วาร์ปแล้วเดินต่อ'].includes(text(yes))) return { box: true, warp: false };
  const head = text(title);
  if (head !== `วาร์ปไป ${NAME}?` && !(head.endsWith(' แล้วเดินต่อ?') && text(body).startsWith(`${NAME} ไม่มีจุดวาร์ป`))) return { box: true, warp: false };
  const price = /ค่าวาร์ป\s*(ฟรี · Premium(?![^\s·])|[\d,]+)/.exec(text(body));
  if (!price) return { box: true, warp: true, pressed: false };
  const free = !walking && price[1] === 'ฟรี · Premium';
  const button = free ? yes : no;
  if (button.disabled) return { box: true, warp: true, free, pressed: false };
  button.click(); return { box: true, warp: true, free, pressed: true };
}
HUB.answerWarpBox = async function answerWarpBox(id, g, stop = null) {
  const map = g.travelling && g.travelling.map;
  const name = map && HUB.mapName ? HUB.mapName(map) : '';
  if (!name) return null; // no destination to compare with: hands off
  for (let i = 0; i < 8; i++) { // the box comes after the server answers (a moment)
    if (stop?.()) return null;
    let r = await HUB.pageRun(g, `(${warpBoxPage})(${JSON.stringify(name)}, ${!!g.materialTrip})`, 'warpBoxPage'); // eslint-disable-line no-await-in-loop
    if (r && r.pressed) { HUB.log.info(`acc ${id}: travel -> ${r.free ? 'warp (free)' : 'walk (warp would cost Gold)'}`); return r; }
    await HUB.sleep(500); // eslint-disable-line no-await-in-loop
  }
  return null;
};
// the game's own AUTO settings "targets on this map" (one switch per monster kind, off = AUTO never hits it):
// keep only the bounty monster on, or put back the ones BinderDash switched off. Bosses are left alone.
const OLD_MOB_FILTER_JS = (mode, names, offNames = []) => `(async () => { const win = document.getElementById('autoopts'); const open = document.getElementById('autoopt'); if (!win || !open) return { ok: false, why: 'no auto settings' };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const was = win.style.display === 'block'; if (!was) open.click();
  await wait(400);
  const mode = ${JSON.stringify(mode)}; const names = ${JSON.stringify(names)}; const offNames = ${JSON.stringify(offNames)}; const changed = []; const turnedOn = []; let found = false;
  const label = (b) => ((b.querySelector('.autgn b') || {}).textContent || '').trim();
  // the target is not in the list: switching "the others" off would leave AUTO with nothing to hit
  if (mode === 'only' && ![...document.querySelectorAll('#au-targets .autg')].some((b) => !b.querySelector('em.r-boss') && label(b) === names[0])) { if (!was) win.style.display = 'none'; return { ok: true, changed, turnedOn, found: false }; }
  for (let guard = 0; guard < 40; guard++) {
    const btns = [...document.querySelectorAll('#au-targets .autg')];
    const pick = btns.find((b) => { const nm = ((b.querySelector('.autgn b') || {}).textContent || '').trim(); if (b.querySelector('em.r-boss')) return false;
      const on = b.classList.contains('on');
      if (mode === 'only') { if (nm === names[0]) { found = true; return !on && !turnedOn.includes(nm); } return on && !changed.includes(nm); }
      return (names.includes(nm) && !on) || (offNames.includes(nm) && on && !changed.includes(nm)); });
    if (!pick) break;
    const nm = ((pick.querySelector('.autgn b') || {}).textContent || '').trim();
    pick.click(); if (mode === 'only' && nm === names[0]) turnedOn.push(nm); else changed.push(nm);
    await wait(60);
  }
  if (!was) win.style.display = 'none';
  return { ok: true, changed, turnedOn, found: mode === 'only' ? found : true }; })()`;
// five-page layout: the target page lists each monster kind as [data-awmobt="<id>"] (aria-pressed = AUTO hits it). The wanted
// one must carry the exact name; with two of that name, the id decides. Success = the switches read back as wanted.
// Saved lists hold ids here, names from the earlier layout: both are understood.
const MOB_PAGE_BODY = (mode, names, offNames, wantId) => `
  const mode = ${JSON.stringify(mode)}; const names = ${JSON.stringify(names)}; const offNames = ${JSON.stringify(offNames)}; const wantId = ${JSON.stringify(wantId)};
  const rows = () => [...win.querySelectorAll('.awpane [data-awmobt]')].filter((b) => !b.querySelector('.r-boss'));
  const key = (b) => b.dataset.awmobt; const label = (b) => ((b.querySelector('span b') || {}).textContent || '').trim();
  const on = (b) => b.getAttribute('aria-pressed') === 'true';
  const changed = []; const turnedOn = []; const ids = {}; for (const b of rows()) ids[label(b)] = key(b);
  if (!rows().length) return { ok: mode === 'only', changed, turnedOn, found: false, why: 'no monster list (AUTO not in hunt mode?)' };
  let target = null;
  if (mode === 'only') {
    const same = rows().filter((b) => label(b) === names[0]);
    const hit = same.find((b) => key(b) === wantId) || (same.length === 1 ? same[0] : null);
    if (!hit) return { ok: true, changed, turnedOn, found: false, ids };
    target = key(hit);
  }
  const listed = (list, b) => list.includes(key(b)) || list.includes(label(b));
  const wanted = (b) => (target ? key(b) === target : listed(names, b) ? true : listed(offNames, b) ? false : on(b));
  const plan = rows().map((b) => [key(b), on(b), wanted(b)]);
  for (const [k, was, want] of plan) {
    if (was === want) continue;
    await click('.awpane [data-awmobt="' + k + '"]');
    const now = rows().find((b) => key(b) === k);
    if (now && on(now) === want) (want ? turnedOn : changed).push(k);
  }
  const good = plan.every(([k, , want]) => rows().some((b) => key(b) === k && on(b) === want));
  if (mode === 'only') return { ok: good, changed, turnedOn, found: good, ids, why: good ? '' : 'switches did not change' };
  return { ok: good, changed: turnedOn, turnedOn: [], found: good };`;
const MOB_FILTER_JS = (mode, names, offNames = []) => HUB.autoWindowJS('target', MOB_PAGE_BODY(mode, names, offNames, mode === 'only' ? MOB_BY_NAME[names[0]] || '' : ''), OLD_MOB_FILTER_JS(mode, names, offNames));
async function bountyFilterOn(id, g, map, name) {
  let r; try { r = await g.win.webContents.executeJavaScript(MOB_FILTER_JS('only', [name]), true); } catch (e) { r = { ok: false, why: e.message }; }
  if (r && (r.changed?.length || r.turnedOn?.length)) { const old = g.mobFilter && g.mobFilter.map === map ? g.mobFilter : {};
    // a switch flipped back and forth ends where the player had it: it is in neither list
    const asId = (n) => r.ids?.[n] || n;
    const on = new Set((old.names || []).map(asId)); const off = new Set((old.off || []).map(asId));
    for (const n of r.changed) if (!off.delete(n)) on.add(n);
    for (const n of r.turnedOn || []) if (!on.delete(n)) off.add(n);
    g.mobFilter = { map, names: [...on], off: [...off] }; HUB.store.data.mobFilter = { ...(HUB.store.data.mobFilter || {}), [id]: g.mobFilter }; HUB.store.save(); }
  HUB.log.info(`acc ${id}: bounty -> AUTO only on ${name}${r && r.ok ? ` (${r.changed.length} other kind(s) switched off)` : ` (could not set: ${(r && r.why) || '?'})`}`);
  return r;
}
async function bountyFilterOff(id, g) {
  const f = g.mobFilter || (HUB.store.data.mobFilter || {})[id];
  if (!f || !(f.names?.length || f.off?.length) || HUB.mapOf(g) !== f.map || !g.win || g.win.isDestroyed()) return false;
  let r = await HUB.pageRun(g, MOB_FILTER_JS('restore', f.names || [], f.off || []), 'MOB_FILTER_JS');
  if (r && r.ok) { g.mobFilter = null; const all = HUB.store.data.mobFilter || {}; delete all[id]; HUB.store.save(); HUB.log.info(`acc ${id}: AUTO targets back as they were (${r.changed.length} kind(s) on again)`); return true; }
  return false;
}
HUB.mobFilterOnly = bountyFilterOn; // the farm plan targets one monster the same way
HUB.mobFilterRestore = bountyFilterOff;
const MOB_SPOT_JS = (type) => `(() => { try { const g = window.__game; const me = g.me(); const all = []; g.state().mobs.forEach((m) => all.push(m));
  const want = all.filter((m) => (m.mobType || m.type) === ${JSON.stringify(type)} && m.hp > 0).map((m) => ({ x: m.x, y: m.y, d: Math.hypot(m.x - me.x, m.y - me.y) })).sort((a, b) => a.d - b.d);
  return want.length ? { x: Math.round(want[0].x), y: Math.round(want[0].y), d: want[0].d, n: want.length } : { n: 0 }; } catch (e) { return null; } })()`;
// the game's AUTO range (AUTO settings: N tiles around the start point, or 0 = whole map); returns the old one
const FARM_R_JS = (v) => `(() => { const box = document.getElementById('au-farm'); if (!box) return null; const on = box.querySelector('[data-farm].on'); const prev = on ? Number(on.dataset.farm) : null;
  const b = box.querySelector('[data-farm="' + ${JSON.stringify(String(v))} + '"]'); if (b && prev !== ${Number(v)}) b.click(); return prev; })()`;
// five-page layout: [data-awfarm="<tiles, 0 = whole map>"] on the target page. onlyFrom: change only while it still reads that
HUB.farmRangeJS = (v, onlyFrom = null) => HUB.autoWindowJS('target', `
  const read = () => { const b = win.querySelector('.awpane [data-awfarm][aria-checked="true"]'); return b ? Number(b.dataset.awfarm) : null; };
  const prev = read(); if (prev === null) return null;
  if (${JSON.stringify(onlyFrom)} !== null && prev !== ${JSON.stringify(onlyFrom)}) return null;
  if (prev !== ${Number(v)}) { await click('.awpane [data-awfarm="${Number(v)}"]'); if (read() !== ${Number(v)}) return null; }
  return prev;`, onlyFrom === null ? FARM_R_JS(v) : 'null');
HUB.setFarmRange = async function setFarmRange(g, v) { try { return await g.win.webContents.executeJavaScript(HUB.farmRangeJS(v), true); } catch { return null; } };
async function bountyRestore(g, id) {
  if (id != null) await bountyFilterOff(id, g); const B = g.bounty; if (B && B.prevFarm != null && g.win && !g.win.isDestroyed()) { await HUB.setFarmRange(g, B.prevFarm); B.prevFarm = null; } }
async function bountyList(id) {
  const g = HUB.games.get(id); if (!g || !g.win || g.win.isDestroyed()) return null;
  const list = await HUB.pageRun(g, BOUNTY_LIST_JS, 'BOUNTY_LIST_JS');
  if (Array.isArray(list)) { const names = g.bountyNames || (g.bountyNames = {}); for (const b of list) if (b.id && b.name) names[b.id] = b.name; } // the claim log says which one
  return list;
}
// how many each daily task needs, from its id (game code, build 20261212): `<date>#g:<line>` gathering lines, `<date>#pt:<task>` the
// party tasks (kill 150 together, 5 Elites, 1 mini boss), anything else a map bounty (40 of its monster)
const GATHER_NEED = { logging: 60, mining: 60, herbalism: 60, fishing: 30, spirit: 40 };
const PARTY_NEED = { together: 150, elite: 5, mini: 1 };
HUB.bountyNeed = function bountyNeed(bid) {
  let m = /#g:(\w+)$/.exec(bid); if (m) return GATHER_NEED[m[1]] || 999;
  m = /#pt:(\w+)$/.exec(bid); if (m) return PARTY_NEED[m[1]] || 999;
  return 40;
};
const LABEL = { together: 'party: kill together', elite: 'party: Elites', mini: 'party: mini boss', logging: 'logging', mining: 'mining', herbalism: 'herbalism', fishing: 'fishing', spirit: 'spirit' };
HUB.bountyLabel = (bid) => { const m = /#(?:g|pt):(\w+)$/.exec(bid || ''); return m ? LABEL[m[1]] || m[1] : ''; };
HUB.bountyStatus = function bountyStatus(g) { const b = g.bounty; return b ? { on: !!b.on, phase: b.phase, target: b.cur ? `${b.cur.name} @ ${b.cur.map}` : '', done: b.claimedN || 0, note: b.note || '' } : null; };
HUB.bountyStart = async function bountyStart(id, on = true) {
  const g = HUB.games.get(id); if (!g || !g.inGame || g.demo) return { ok: false, error: 'บัญชีนี้ยังไม่ได้เข้าเกม' };
  if (!on) { if (g.bounty) { g.bounty.on = false; g.bounty.phase = 'off'; await bountyRestore(g, id); } HUB.log.info(`acc ${id}: bounties off`); HUB.pushState(); return { ok: true }; }
  HUB.farmPlanStop?.(id, 'เปิดทำค่าหัว'); // one of them leads the character
  await HUB.pvpCancel?.(id, 'เปิดทำค่าหัว', { release: true });
  g.depositHold = 0;
  const bounty = g.bounty = { on: true, phase: 'start', claimedN: 0, skip: [], at: Date.now(), note: '' };
  await HUB.sendInput(id, { type: 'huntQuery' });
  HUB.log.info(`acc ${id}: bounties on`);
  HUB.pushState();
  setTimeout(() => { if (g.bounty === bounty) queueBountyStep(id, g); }, 1500);
  return { ok: true };
};
const claimable = (quest) => quest.id && !quest.claimed && quest.prog >= quest.need;
const claimDay = (g) => g.hunt?.day || new Date(Date.now()).toISOString().slice(0, 10);
function confirmClaims(id, g, ids) {
  for (const bid of ids) {
    const claim = g.claimSent?.get(bid);
    if (!claim || claim.confirmed || claim.day !== claimDay(g)) continue;
    claim.confirmed = true;
    if (claim.run && g.bounty === claim.run) claim.run.claimedN = (claim.run.claimedN || 0) + 1;
    HUB.selftest.count(id, 'bountyClaims', 1);
  }
}
async function bountyClaimDone(id, list, run = null) {
  const g = HUB.games.get(id);
  const ownsTurn = () => HUB.games.get(id) === g && g?.inGame &&
    (run ? g.bounty === run && run.on : !g.bounty?.on && HUB.store.data.settings.bountyAutoClaim !== false);
  let sentAny = false, sendFailed = false;
  for (const b of list) {
    if (!ownsTurn()) return false;
    if (!claimable(b) || g.hunt?.claimed.includes(b.id)) continue;
    // one claim per bounty per 10 min: a claim the server turned down (16 Dec log: the party task needs 150, it was sent every 20 s
    // at 40) is not sent again and again
    const sent = g.claimSent || (g.claimSent = new Map());
    const previous = sent.get(b.id);
    const day = claimDay(g);
    if (previous?.day === day && (previous.confirmed || Date.now() - previous.at < 10 * 60000)) continue;
    const claim = { at: Date.now(), day, run, confirmed: false };
    sent.set(b.id, claim);
    HUB.farmDirty(g);
    if (!(await HUB.sendInput(id, { type: 'bountyClaim', id: b.id }))) { // eslint-disable-line no-await-in-loop
      if (!claim.confirmed) sent.delete(b.id);
      sendFailed = true;
      continue;
    }
    if (!ownsTurn()) return false;
    sentAny = true;
    HUB.log.info(`acc ${id}: bounty claim sent ${b.id} (${b.name || b.map || HUB.bountyLabel(b.id) || run?.cur?.name || 'name not read'})`);
    await HUB.sleep(500); // eslint-disable-line no-await-in-loop
  }
  if (sentAny && ownsTurn()) await HUB.sendInput(id, { type: 'huntQuery' });
  return !sendFailed;
}
function huntBounties(hunt, current) {
  if (!hunt) return [];
  return Object.entries(hunt.prog).map(([id, prog]) => ({
    id, prog, need: id === current?.id ? current.need : HUB.bountyNeed(id), claimed: hunt.claimed.includes(id)
  }));
}
function claimHunt(id, g) {
  const hunt = g.hunt;
  if (!hunt || g.huntClaimSnapshot === hunt || g.bounty?.on || HUB.store.data.settings.bountyAutoClaim === false) return;
  const job = HUB.perAccount('bounty claim', id, g, async () => {
    if (await bountyClaimDone(id, huntBounties(hunt))) g.huntClaimSnapshot = hunt;
  });
  if (job) job.then(() => { if (HUB.games.get(id) === g && g.inGame && g.hunt !== hunt) claimHunt(id, g); });
}
function queueBountyStep(id, g) {
  const bounty = g.bounty;
  if (!bounty?.on) return;
  if (bounty.busy) { bounty.stepPending = true; return; }
  void bountyStep(id);
}
HUB.bountyOnHunt = function bountyOnHunt(id, g, event) {
  const previous = g.hunt;
  const hunt = g.hunt = { day: event.day, prog: event.progById || {}, claimed: event.claimedIds || [], at: Date.now() };
  if (!g.inGame || g.demo) return;
  confirmClaims(id, g, hunt.claimed);
  const bounty = g.bounty;
  if (!bounty?.on) { claimHunt(id, g); return; }
  const current = bounty.cur;
  if (current && previous?.prog[current.id] !== hunt.prog[current.id]) bounty.killsSinceProgress = 0;
  const wasFinished = (quest) => previous?.day === hunt.day &&
    ((previous?.prog[quest.id] ?? 0) >= quest.need || previous?.claimed.includes(quest.id));
  const newFinish = huntBounties(hunt, current).some((quest) => quest.prog >= quest.need && !quest.claimed && !wasFinished(quest));
  const waitingId = current?.id || bounty.claimWaitingId;
  if (newFinish || (waitingId && hunt.claimed.includes(waitingId) && !previous?.claimed.includes(waitingId))) queueBountyStep(id, g);
};
// Local kills can prompt a progress query. Only server progress can trigger a claim.
HUB.bountyOnKill = function bountyOnKill(id, g, event) {
  const bounty = g.bounty, current = bounty?.cur;
  if (!bounty?.on || bounty.phase !== 'hunt' || !current) return;
  const matchesTarget = (event.mob && event.mob === MOB_BY_NAME[current.name]) || event.target === current.name;
  if (!matchesTarget) return;
  const progress = g.hunt?.prog[current.id] ?? current.prog;
  if (progress >= current.need) return;
  bounty.killsSinceProgress = (bounty.killsSinceProgress || 0) + 1;
  const now = Date.now();
  if (progress + bounty.killsSinceProgress < current.need || now - (bounty.verifyAt || 0) < 2000) return;
  bounty.verifyAt = now;
  return HUB.sendInput(id, { type: 'huntQuery' });
};
function waitingForClaim(g, bounty, list) {
  const current = bounty.cur;
  const row = current ? list.find((b) => b.id === current.id) : list.find((b) => b.map && claimable(b));
  const quest = current || row;
  bounty.claimWaitingId = null;
  if (!quest || row?.claimed || g.hunt?.claimed.includes(quest.id)) return false;
  if ((g.hunt?.prog[quest.id] ?? 0) < quest.need && !(row && claimable(row))) return false;
  bounty.claimWaitingId = quest.id;
  bounty.note = `รอเกมยืนยันรับรางวัล ${quest.name}`;
  return true;
}
async function bountyStep(id) {
  const g = HUB.games.get(id); const B = g && g.bounty;
  if (!B || !B.on || !g.inGame || g.demo || !g.win || g.win.isDestroyed() || B.busy) return;
  if (!HUB.mayAct(g, 'bounty')) { B.note = HUB.waitNote(g) || 'พักไว้'; return; } // a world boss (or the way back from it) first
  if (HUB.depositHeld?.(g)) { B.note = 'พักค่าหัว: รอบฝากไม่สำเร็จ · เปิด AUTO เองเมื่อพร้อม'; return; }
  B.busy = true;
  try {
    const fromServer = huntBounties(g.hunt, B.cur).filter(claimable);
    await bountyClaimDone(id, fromServer, B);
    if (g.bounty !== B || !B.on) return;
    const list = await bountyList(id);
    if (g.bounty !== B || !B.on) return;
    if (!list || !list.length) { B.note = 'อ่านหน้าค่าหัวไม่ได้'; return; }
    // the hunt window shows the last progress it got: merge the server's numbers in
    if (g.hunt) for (const b of list) { if (g.hunt.prog[b.id] != null) b.prog = Math.min(b.need, g.hunt.prog[b.id]); if (g.hunt.claimed.includes(b.id)) b.claimed = true; }
    confirmClaims(id, g, list.filter((b) => b.claimed).map((b) => b.id));
    const serverIds = new Set(fromServer.map((b) => b.id));
    await bountyClaimDone(id, list.filter((b) => !serverIds.has(b.id)), B);
    if (g.bounty !== B || !B.on) return;
    if (waitingForClaim(g, B, list)) return;
    const lv = Number(g.data.stats.level) || 0; const here = HUB.mapOf(g);
    B.later = B.later || {};
    const doable = list.filter((b) => b.map && !b.claimed && b.prog < b.need && !B.skip.includes(b.id) && (!b.hi || b.hi <= lv + 2));
    // set aside for 30 min: no progress for 8 min (e.g. a monster that only comes out at night)
    const fresh = doable.filter((b) => !B.later[b.id] || Date.now() - B.later[b.id] > 30 * 60 * 1000);
    const open = fresh.length ? fresh : [];
    if (!fresh.length && doable.length) { await bountyFilterOff(id, g); B.phase = 'wait'; B.note = `รอมอนเกิด ${doable.length} ใบ (เช่นมอนกลางคืน) · ลองใหม่ทุก 30 นาที · AUTO ต่อ`; await HUB.setAuto(id, true); return; }
    if (!open.length) {
      const hard = list.filter((b) => b.map && !b.claimed && b.prog < b.need && b.hi > lv + 2).length;
      B.on = false; B.phase = 'done';
      B.note = hard ? `ทำครบที่ทำได้แล้ว · เหลือ ${hard} ใบที่มอนเลเวลสูงเกิน` : 'ทำค่าหัวครบทุกใบแล้ว';
      HUB.log.info(`acc ${id}: bounties finished (${B.claimedN || 0} claimed${hard ? `, ${hard} too hard` : ''})`);
      await bountyRestore(g, id);
      HUB.notify(id, 'bounty', `📜 ${B.note} · อยู่ที่ ${HUB.mapName(here)} AUTO ต่อ`);
      await HUB.setAuto(id, true);
      return;
    }
    // stay on the current one while it is not finished; else the one on this map; else the easiest
    let cur = B.cur && open.find((b) => b.id === B.cur.id);
    if (!cur) cur = open.find((b) => b.map === here) || open.slice().sort((a, b) => a.hi - b.hi)[0];
    if (!B.cur || B.cur.id !== cur.id) { B.cur = cur; B.phase = 'pick'; B.travelAt = 0; B.progAt = Date.now(); B.killsSinceProgress = 0; HUB.log.info(`acc ${id}: bounty -> ${cur.name} x${cur.need} at ${cur.map} (${cur.prog}/${cur.need})`); }
    if (B.cur.prog !== cur.prog || !B.progAt) B.progAt = Date.now();
    B.cur.prog = cur.prog;
    if (B.phase === 'hunt' && here === cur.map && Date.now() - B.progAt > 8 * 60 * 1000) {
      B.later[cur.id] = Date.now(); B.cur = null; B.progAt = 0; B.phase = 'pick';
      await bountyFilterOff(id, g); // its monster is not around: AUTO may hit everything again meanwhile
      B.note = `${cur.name} ไม่ขึ้นเลย 8 นาที (อาจเกิดเฉพาะกลางคืน) · ไปใบอื่นก่อน`;
      HUB.log.info(`acc ${id}: bounty ${cur.id} no progress for 8 min -> later`);
      return;
    }
    if (here !== cur.map) {
      if (B.phase === 'travel' && Date.now() - B.travelAt < 6 * 60 * 1000) { B.note = `กำลังเดินทางไป ${HUB.mapName(cur.map)}`; await HUB.answerWarpBox(id, g); return; }
      if (B.phase === 'travel') { B.skip.push(cur.id); B.cur = null; B.note = `ไป ${HUB.mapName(cur.map)} ไม่ถึงใน 6 นาที · ข้ามใบนี้`; HUB.log.info(`acc ${id}: bounty travel timed out -> skip ${cur.id}`); return; }
      await bountyFilterOff(id, g); // the targets switched off on this map come back before leaving it
      const r = await HUB.travelTo(id, g, cur.map); // AUTO off, the game's world-map travel, free warp or walk
      if (!r.ok) { B.skip.push(cur.id); B.cur = null; B.note = `${r.error} · ข้ามใบนี้`; return; }
      B.phase = 'travel'; B.travelAt = Date.now(); B.note = `กำลังเดินทางไป ${HUB.mapName(cur.map)}`;
      HUB.log.info(`acc ${id}: bounty travel ${here} -> ${cur.map}`);
      // the moment it is on the map: the next step at once (the 20-s tick left it standing there)
      const to = cur.map; const t0 = Date.now();
      let looking = false;
      const watch = setInterval(async () => {
        if (!g.bounty || !g.bounty.on || g.bounty.phase !== 'travel' || Date.now() - t0 > 6 * 60000 || !g.win || g.win.isDestroyed()) { clearInterval(watch); return; }
        if (looking) return; looking = true;
        let m = HUB.mapOf(g); try { m = await g.win.webContents.executeJavaScript('window.__game && window.__game.mapId()', true); } catch { /* page busy: use the last snapshot */ }
        looking = false;
        if (m === to) { clearInterval(watch); g.travelling = null;
          // AUTO on the moment it lands; the bounty step then keeps it to the bounty monster
          await HUB.sleep(800); { const prev = await HUB.setFarmRange(g, 0); if (prev != null && prev !== 0 && g.bounty && g.bounty.prevFarm == null) g.bounty.prevFarm = prev; } if (HUB.store.data.settings.bountyOnlyTarget === false) await HUB.setAuto(id, true); g.bountyArrivedAt = Date.now(); HUB.log.info(`acc ${id}: bounty arrived at ${to} (${Math.round((Date.now() - t0) / 1000)} s)`); const kick = (n) => { if (g.bounty && g.bounty.busy && n < 40) { setTimeout(() => kick(n + 1), 500); return; } bountyStep(id).catch(() => {}); }; setTimeout(() => kick(0), 300); } // the step may be busy (another tick): try again shortly
      }, 1000);
      return;
    }
    // on the map: stand next to the bounty monster and fight there
    const type = MOB_BY_NAME[cur.name] || '';
    if (B.phase !== 'hunt' || !(await HUB.liveUi(id)).auto) {
      // AUTO on at once over the whole map (it walks to the monsters itself), then keep it to the bounty monster.
      // (it used to walk to the monster with AUTO off first: up to 20 s more of standing around)
      { const prev = await HUB.setFarmRange(g, 0); if (prev != null && prev !== 0 && B.prevFarm == null) B.prevFarm = prev; } // whole map while on a bounty
      if (HUB.store.data.settings.bountyOnlyTarget !== false) { // AUTO hits only the bounty monster, confirmed before it goes on
        const r = await bountyFilterOn(id, g, cur.map, cur.name);
        if (g.bounty !== B || !B.on) return;
        if (!r?.ok || !r.found) { await HUB.setAuto(id, false); B.phase = 'pick'; B.note = `ยังยืนยันเป้าหมาย ${cur.name} ใน AUTO ไม่ได้ (ตรวจว่า AUTO อยู่โหมดล่ามอน) · ไม่เปิด AUTO`; return; }
      }
      await HUB.setAuto(id, true);
      let spot = await HUB.pageRun(g, MOB_SPOT_JS(type), 'MOB_SPOT_JS');
      await HUB.setAuto(id, true); // the settings window can pause it: make sure
      B.phase = 'hunt';
      HUB.log.info(`acc ${id}: bounty hunting ${cur.name} at ${cur.map}${spot && spot.n ? '' : ' (none in sight: AUTO here)'}${g.bountyArrivedAt ? ` · AUTO ${((Date.now() - g.bountyArrivedAt) / 1000).toFixed(1)} s after arriving` : ''}`); g.bountyArrivedAt = 0;
    }
    B.note = `ล่า ${cur.name} ${cur.prog}/${cur.need} ที่ ${HUB.mapName(cur.map)}`;
  } catch (err) { HUB.log.warn(`acc ${id}: bounty step: ${err.message}`); }
  finally {
    B.busy = false;
    HUB.pushState();
    if (B.stepPending && g.bounty === B) {
      B.stepPending = false;
      queueBountyStep(id, g);
    }
  }
}
HUB.bountyTick = function bountyTick() {
  for (const [id, g] of HUB.games) {
    if (!g.inGame || g.demo) continue;
    if (g.bounty?.on) {
      const bounty = g.bounty;
      HUB.sendInput(id, { type: 'huntQuery' });
      setTimeout(() => { if (g.bounty === bounty) queueBountyStep(id, g); }, 1500);
      continue;
    }
    if (!g.mobFilter && (HUB.store.data.mobFilter || {})[id]) g.mobFilter = HUB.store.data.mobFilter[id];
    if (g.mobFilter && !g.plan?.on && HUB.mapOf(g) === g.mobFilter.map) bountyFilterOff(id, g).catch(() => {});
    // claim finished bounties by themselves (free, setting on by default): ask for fresh numbers every 5 min
    if (HUB.store.data.settings.bountyAutoClaim !== false && (!g.huntAskAt || Date.now() - g.huntAskAt > 5 * 60 * 1000)) { g.huntAskAt = Date.now(); HUB.sendInput(id, { type: 'huntQuery' }); }
    claimHunt(id, g);
  }
};
