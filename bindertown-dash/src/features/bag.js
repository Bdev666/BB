const HUB = require('../core/hub');

// ---------- the bag, cleared where the character stands (nothing walks anywhere) ----------
// 16 Dec, the player: the bank trips filled the vaults with worthless gear and pulled the characters off their farm spot; the bag should
// keep its weight for the materials, which are worth something. So, from where it farms, with AUTO fighting on:
//   1) monster junk (drop_*, the kills' Gold since 10 Dec) -> the NPC shop through the game's HUD sell (Premium)
//   2) gear the guard says 'salvage' -> salvaged (Gold + a chance of Essence per affix row; game code, build 20261212)
//   3) gear the guard says 'list' (a real sale at listMin+) -> the central market at that price (Premium)
// Locked, bound and worn pieces, potions, cards and materials are never touched.
// Game code / live checks: { type: 'sell', itemId, qty } answered by 'sold' (from anywhere: Premium only, "ซื้อ/ขายผ่าน HUD ได้เฉพาะ
// Premium"); { type: 'salvage', itemId } from the bag's own menu, anywhere; marketList through commands.js.

const free = (g, id) => g.adapter && g.adapter.inv && g.adapter.inv.has(id) && !g.adapter.locks.has(id) && !(g.adapter.bound && g.adapter.bound.has && g.adapter.bound.has(id));
const byVerdict = (g, act) => {
  const out = [];
  for (const [id, qty] of g.adapter && g.adapter.inv ? g.adapter.inv : []) {
    if (!(qty > 0) || !String(id).includes('#') || !free(g, id)) continue;
    const v = HUB.guardRules(g, id); if (v.action !== act) continue;
    out.push({ id, qty, label: HUB.pretty(HUB.baseOf(id)), price: v.price || 0, why: v.why });
  }
  return out;
};
// monster junk (drop_*) in the bag: since the 10 Dec patch the whole Gold of the kills, 1 weight each
HUB.junkStacks = (g) => (g.adapter && g.adapter.inv ? [...g.adapter.inv] : []).filter(([k, q]) => /^drop_/.test(k) && q > 0 && !(g.adapter.locks && g.adapter.locks.has(k))).map(([id, qty]) => ({ id, qty }));
HUB.salvageCandidates = (g) => byVerdict(g, 'salvage').sort((a, b) => (a.price || 0) - (b.price || 0));
HUB.listCandidates = (g) => byVerdict(g, 'list').sort((a, b) => b.price - a.price);

async function sellOne(id, g, itemId, qty) {
  const sent = Date.now(); const had = g.adapter.inv.get(itemId) || 0;
  if (!(await HUB.sendInput(id, { type: 'sell', itemId, qty }))) return { ok: false };
  for (let t = 0; t < 3000; t += 150) {
    await HUB.sleep(150); // eslint-disable-line no-await-in-loop
    if ((g.adapter.inv.get(itemId) || 0) <= had - qty) return { ok: true };
    if (g.lastNotice && g.lastNotice.at >= sent) return { ok: false, why: g.lastNotice.text, premium: /Premium/.test(g.lastNotice.text) };
  }
  return { ok: false, why: 'เกมไม่ตอบ' };
}

// 1) all junk stacks, where it stands (a Premium-only refusal stops remote tries for 6 h)
async function sellJunk(id, g) {
  const junk = HUB.junkStacks(g); if (!junk.length) return { n: 0, gold: 0 };
  if (g.junkRemoteNoUntil && Date.now() < g.junkRemoteNoUntil) return { n: 0, gold: 0, why: 'ไม่มี Premium: เกมให้ขายที่ร้านในเมืองเท่านั้น' };
  g.soldSilver = 0; let n = 0; let why = '';
  for (const it of junk) {
    const qty = g.adapter.inv.get(it.id) || 0; if (!(qty > 0)) continue;
    const r = await sellOne(id, g, it.id, qty); // eslint-disable-line no-await-in-loop
    if (!r.ok) { why = r.why || 'ขายไม่สำเร็จ'; if (r.premium) g.junkRemoteNoUntil = Date.now() + 6 * 3600000; break; }
    n += qty; await HUB.sleep(150); // eslint-disable-line no-await-in-loop
  }
  const gold = g.soldSilver || 0;
  if (n) { g.sysJunk = { ok: true, why: `ขายขยะมอน ${n} ชิ้น ได้ ${gold.toLocaleString('en-US')} G`, at: Date.now() }; if (HUB.selftest && HUB.selftest.count) HUB.selftest.count(id, 'junkSold', n); }
  else if (why) g.sysJunk = { ok: false, why, at: Date.now() };
  return { n, gold, why };
}
// 2) salvage, cheapest first, up to cap pieces a run (10 at a time, the bag answers in between): all of it, the weight is for materials
async function salvageGear(id, g, cap) {
  const todo = HUB.salvageCandidates(g); const done = []; const today = HUB.guardDoneToday(id);
  for (let i = 0; i < todo.length && done.length < cap; i += 10) {
    const batch = todo.slice(i, i + 10).filter((x) => free(g, x.id) && HUB.guardRules(g, x.id).action === 'salvage').slice(0, cap - done.length);
    if (!batch.length) continue;
    // the game answers a salvage with a notice of what it gave, so gameCommand's "a notice came = refused" does not apply: what counts
    // is the piece leaving the bag (live, 16 Dec)
    await HUB.runCommand(id, 'salvage', { itemIds: batch.map((x) => x.id) }); // eslint-disable-line no-await-in-loop
    await HUB.sleep(2500); // eslint-disable-line no-await-in-loop
    const gone = batch.filter((x) => !(g.adapter.inv && g.adapter.inv.has(x.id)));
    for (const x of gone) { done.push(x.label); today.salvaged.push(`${x.label} (${x.why[0]})`); }
    if (gone.length && HUB.farmDirty) HUB.farmDirty(g); // the salvage Gold is not this minute's farming
    if (!gone.length) { HUB.log.info(`acc ${id}: salvage: the game kept ${batch.length} piece(s)${g.lastNotice ? ` (${g.lastNotice.text})` : ''} -> stop this run`); break; }
  }
  return done;
}
// 3) the market, up to 5 a run and never past 40 listings (the game's own limit)
async function listGear(id, g) {
  const out = []; const mine = g.myListings && g.myListings.list ? g.myListings.list.length : null;
  let room = Math.min(5, mine == null ? 3 : Math.max(0, 40 - mine));
  for (const it of HUB.listCandidates(g)) {
    if (room <= 0) break;
    if (!free(g, it.id)) continue;
    const r = await HUB.gameCommand(id, 'marketList', { itemId: it.id, qty: it.qty, unitPrice: Math.round(it.price) }); // eslint-disable-line no-await-in-loop
    if (!r || !r.ok) { HUB.log.info(`acc ${id}: market list ${it.label}: ${(r && r.error) || 'refused'} -> stop listing this run`); break; }
    out.push(`${it.label} ${Math.round(it.price).toLocaleString('en-US')}`); room--;
    await HUB.sleep(600); // eslint-disable-line no-await-in-loop
  }
  return out;
}

// one run for one account; why = 'auto' | 'telegram' | 'ปุ่ม'
HUB.bagRun = async function bagRun(id, why = 'auto') {
  const g = HUB.games.get(id); const s = HUB.store.data.settings;
  if (!g || !g.inGame || g.demo || g.status !== 'online') return { ok: false, error: 'บัญชีนี้ยังไม่ได้เข้าเกม' };
  if (g.bagBusy) return { ok: false, error: 'กำลังจัดกระเป๋าอยู่' };
  g.bagBusy = true;
  const w0 = Number(g.data.stats.weightPct);
  const premium = HUB.isPremium(id, g);
  try {
    const junk = s.autoJunk !== false && premium ? await sellJunk(id, g) : { n: 0, gold: 0 };
    const salv = s.autoSalvage !== false ? await salvageGear(id, g, Math.max(1, Math.min(100, s.bagSalvageCap ?? 40))) : [];
    const listed = s.autoList !== false && premium ? await listGear(id, g) : [];
    const w1 = Number(g.data.stats.weightPct); const pct = (w) => (Number.isFinite(w) ? Math.round(w) : '?');
    const parts = [junk.n && `ขายขยะมอน ${junk.n} ชิ้น ${junk.gold.toLocaleString('en-US')} G`, salv.length && `แยกชิ้น ${salv.length} ชิ้น`, listed.length && `ลงตลาด ${listed.length} ชิ้น`].filter(Boolean);
    const note = !premium && HUB.junkStacks(g).length ? 'ไม่มี Premium: ขายขยะ/ลงตลาดจากที่ยืนไม่ได้' : junk.why || '';
    HUB.log.info(`acc ${id}: bag (${why}) junk ${junk.n} (${junk.gold} G) · salvaged ${salv.length}${salv.length ? ' [' + salv.slice(0, 5).join(', ') + ']' : ''} · listed ${listed.length}${listed.length ? ' [' + listed.slice(0, 3).join(', ') + ']' : ''} · weight ${pct(w0)}% -> ${pct(w1)}%${note ? ' · ' + note : ''}`);
    g.sysBag = { ok: parts.length > 0, why: parts.length ? `${parts.join(' · ')} · กระเป๋า ${pct(w0)}% → ${pct(w1)}%` : note || 'ไม่มีอะไรต้องทำ', at: Date.now() };
    if (parts.length) g.data.log('other', `🎒 ${parts.join(' · ')} · กระเป๋า ${pct(w0)}% → ${pct(w1)}%`);
    if (parts.length && why !== 'auto') HUB.notify(id, 'bag', `🎒 ${parts.join(' · ')} · กระเป๋า ${pct(w0)}% → ${pct(w1)}%`);
    return parts.length ? { ok: true, junk: junk.n, gold: junk.gold, salvaged: salv.length, listed: listed.length, w0, w1 } : { ok: false, error: note || 'ไม่มีขยะมอน/อุปกรณ์ที่ควรแยกชิ้นหรือลงตลาด (ของที่เหลือเป็นวัตถุดิบ/ยา/ของที่ล็อก)' };
  } finally { g.bagBusy = false; HUB.pushState(); }
};

// every minute: an account at bagAt % or more clears its bag where it stands (at most every 10 minutes); never in a world-boss arena or
// a Raid room, never with the player at the game window
HUB.bagTick = async function bagTick() {
  const s = HUB.store.data.settings; if (s.bagAuto === false) return;
  const now = Date.now();
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online' || g.bagBusy || g.data.stats.dead) continue;
    const w = Number(g.data.stats.weightPct); if (!Number.isFinite(w) || w < (s.bagAt ?? 60)) continue;
    if (g.bagNextAt && now < g.bagNextAt) continue;
    if (HUB.WORLD_ARENAS.has(HUB.mapOf(g)) || HUB.inRaid(g)) continue;
    if (g.win && !g.win.isDestroyed() && g.win.isFocused()) continue; // the player is at the game: maybe sorting by hand
    g.bagNextAt = now + 10 * 60000;
    await HUB.bagRun(id, 'auto').catch((e) => HUB.log.warn(`acc ${id}: bag: ${e.message}`)); // eslint-disable-line no-await-in-loop
  }
};

// the player asked (Telegram /junk): the junk alone, where it stands (Premium)
HUB.junkSellNow = async function junkSellNow(id) {
  const g = HUB.games.get(id); if (!g || !g.inGame || g.demo || g.status !== 'online') return { ok: false, error: 'ยังไม่ได้เข้าเกม' };
  if (g.bagBusy) return { ok: false, error: 'กำลังจัดกระเป๋าอยู่' };
  if (!HUB.isPremium(id, g)) return { ok: false, error: 'ไม่มี Premium: เกมให้ขายที่ร้านในเมืองเท่านั้น (โปรแกรมไม่เดินไปให้)' };
  g.bagBusy = true;
  try { const r = await sellJunk(id, g); return r.n ? { ok: true, n: r.n, gold: r.gold } : { ok: false, error: r.why || 'ไม่มีขยะมอนในกระเป๋า' }; } finally { g.bagBusy = false; HUB.pushState(); }
};

// ---------- the game's own AUTO loot filter: Normal / Magic gear is never picked up (the bag stays free for materials) ----------
// Game code, build 20261212: AUTO Settings › "เก็บของ" has one button per kind ([data-lk] in #au-lootfilter: craft, use, valuable, ...,
// normal, magic, rare, epic); a kind switched off is not walked to by AUTO, and with Premium it does not go into the bag by itself either.
// A click goes through the game's own handler: it saves the setting (<slot>.pref.autoCfg) and sends {type:'lootFilter'} to the server.
// Normal / Magic: worth ~100 G at the NPC, little on salvage, and they fill the bag (16 Dec: the player asked to stop picking them up).
const LOOT_OFF = ['normal', 'magic'];
const LOOT_READ_JS = `(() => { try { const k = Object.keys(localStorage).filter((x) => /\\.pref\\.autoCfg$/.test(x)); if (!k.length) return { saved: false };
  return { saved: true, off: k.map((x) => { const c = JSON.parse(localStorage.getItem(x) || '{}'); return Array.isArray(c.lootOff) ? c.lootOff : []; }) }; } catch (e) { return null; } })()`;
const LOOT_SET_JS = (kinds) => `(async () => { const win = document.getElementById('autoopts'); const open = document.getElementById('autoopt'); if (!win || !open) return { ok: false, why: 'no auto settings' };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const was = win.style.display === 'block'; if (!was) open.click();
  await wait(400);
  const kinds = ${JSON.stringify(kinds)}; const changed = []; let seen = 0;
  for (const k of kinds) { const b = document.querySelector('#au-lootfilter [data-lk="' + k + '"]'); if (!b) continue; seen++;
    if (b.classList.contains('on')) { b.click(); changed.push(k); await wait(80); } }
  if (!was) win.style.display = 'none';
  return { ok: seen > 0, changed, why: seen ? '' : 'no loot buttons' }; })()`;
HUB.lootNeedsOff = (read) => !!(read && read.saved !== undefined && (!read.saved || read.off.some((o) => LOOT_OFF.some((k) => !o.includes(k)))));
HUB.lootTick = async function lootTick() {
  const s = HUB.store.data.settings; if (s.lootGearOff === false) return;
  const now = Date.now();
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online' || !g.win || g.win.isDestroyed()) continue;
    if (g.lootSetAt && now - g.lootSetAt < 30 * 60000) continue; // at most every 30 min (the window opens for a moment)
    if (g.win.isFocused()) continue; // the player is at the game: not under their hands
    const read = await HUB.pageRun(g, LOOT_READ_JS, 'LOOT_READ_JS'); // eslint-disable-line no-await-in-loop
    if (!HUB.lootNeedsOff(read)) continue;
    g.lootSetAt = now;
    let r; try { r = await g.win.webContents.executeJavaScript(LOOT_SET_JS(LOOT_OFF), true); } catch (e) { r = { ok: false, why: e.message }; } // eslint-disable-line no-await-in-loop
    if (r && r.ok && r.changed.length) {
      HUB.log.info(`acc ${id}: AUTO loot filter: stopped picking up ${r.changed.join(' + ')} gear`);
      g.data.log('other', `🎒 ตั้ง AUTO ไม่เก็บอุปกรณ์ ${r.changed.map((k) => (k === 'normal' ? 'Normal' : 'Magic')).join(' / ')} แล้ว (เหลือที่ไว้เก็บวัตถุดิบ)`);
    } else if (!r || !r.ok) HUB.log.info(`acc ${id}: AUTO loot filter: could not set (${(r && r.why) || '?'})`);
  }
};
