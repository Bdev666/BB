const HUB = require('../core/hub');

require('./material-bank');
// Sales and salvage stay in place. A separate opt-in material trip may follow an automatic run.
// 16 Dec, the player: the bank trips filled the vaults with worthless gear and pulled the characters off their farm spot; the bag should
// keep its weight for the materials, which are worth something. So, from where it farms, with AUTO fighting on:
//   1) monster junk (drop_*, the kills' Gold since 10 Dec) -> the NPC shop through the game's HUD sell (Premium)
//   2) gear the guard says 'salvage' -> salvaged (Gold + a chance of Essence per affix row; game code, build 20261212)
//   3) gear the guard says 'list' (a real sale at listMin+) -> the central market at that price (Premium)
// Locked, bound and worn pieces, potions, cards and materials are never touched.
// Game code / live checks: { type: 'sell', itemId, qty } answered by 'sold' (from anywhere: Premium only, "ซื้อ/ขายผ่าน HUD ได้เฉพาะ
// Premium"); { type: 'salvage', itemId } from the bag's own menu, anywhere; marketList through commands.js.

const free = (g, id) => g.adapter && g.adapter.inv && g.adapter.inv.has(id) && !HUB.bossHeld?.(g, id) && !g.adapter.locks.has(id) && !(g.adapter.bound && g.adapter.bound.has && g.adapter.bound.has(id));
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
const earn = (...a) => HUB.earn && HUB.earn(...a); // overnight.js: Gold that really came in ("สรุปเมื่อคืน")
HUB.junkStacks = (g) => (g.adapter && g.adapter.inv ? [...g.adapter.inv] : []).filter(([k, q]) => /^drop_/.test(k) && q > 0 && !HUB.bossHeld?.(g, k) && !g.adapter.bound?.has(k) && !(g.adapter.locks && g.adapter.locks.has(k)) && !(HUB.isKept && HUB.isKept(k, g))).map(([id, qty]) => ({ id, qty }));
// what may ever be salvaged / listed by the program, whatever the verdict or the setting: a plain piece with nothing on it (any grade).
// Never Tidebound, an Inscription (^), a Region Set (!), Fine / Pristine (~), a sign (@), a refine, a seal, a Star, Masterwork or a Pact
// (16 Dec: Tidebound and Inscription pieces the player had locked were unlocked by 1.8.3 and salvaged) - and never anything locked.
HUB.safeToSalvage = (id) => {
  const core = String(id).replace(/^cash:/, '').split('#')[0].split('|')[0];
  return !/[~^!@&$*%+=]/.test(core) && !/_tide\b|_tide_/.test(core) && !(HUB.isTidebound && HUB.isTidebound(id));
};
HUB.salvageCandidates = (g) => byVerdict(g, 'salvage').filter((x) => HUB.safeToSalvage(x.id)).sort((a, b) => (a.price || 0) - (b.price || 0));
HUB.listCandidates = (g) => byVerdict(g, 'list').filter((x) => HUB.safeToSalvage(x.id)).sort((a, b) => b.price - a.price);

// ---------- what the bag work brought in, per account and day (the player, 16 Dec: "is the lock / sell system any use yet?") ----------
// kept in the store (today + yesterday): junk Gold, salvage Gold + Essences + repair kits (measured from the bag and the Gold before / after),
// market listings made and their fees (1%, at least 100 G: game code 20261212), Gold collected from sales
const dayKey = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const LEDGER0 = () => ({ day: dayKey(), junkN: 0, junkGold: 0, salvN: 0, salvGold: 0, ess: {}, kits: 0, listedN: 0, fees: 0, relisted: 0, soldGold: 0 });
HUB.bagLedger = function bagLedger(id) {
  const all = HUB.store.data.bagLedger || (HUB.store.data.bagLedger = {});
  let L = all[id];
  if (!L || L.day !== dayKey()) { all[`${id}:prev`] = L && L.day ? L : all[`${id}:prev`]; L = all[id] = LEDGER0(); }
  return L;
};
HUB.listingFee = (total) => Math.max(100, Math.ceil(Math.max(0, total) * 0.01));
// Gold value of a ledger: what came in, the Essences at the fair market price this PC has seen (guard.js worthOf)
HUB.ledgerValue = function ledgerValue(L) {
  let ess = 0; let essKnown = 0;
  for (const [eid, q] of Object.entries(L.ess || {})) {
    let best = 0; for (const [, g] of HUB.games) { const p = g.data && g.data.itemPrices && g.data.itemPrices.get(eid); if (p) best = Math.max(best, HUB.worthOf(p)); }
    if (best) { ess += best * q; essKnown += q; }
  }
  return { gold: (L.junkGold || 0) + (L.salvGold || 0) + (L.soldGold || 0) - (L.fees || 0), ess: Math.round(ess), essKnown };
};
HUB.ledgerText = function ledgerText(L) {
  if (!L) return 'ยังไม่มีข้อมูล';
  const G = (n) => Math.round(n || 0).toLocaleString('en-US');
  const essN = Object.values(L.ess || {}).reduce((t, q) => t + q, 0); const v = HUB.ledgerValue(L);
  const top = Object.entries(L.ess || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, q]) => `${HUB.pretty ? HUB.pretty(k) : k} x${q}`).join(', ');
  return [`ขายขยะ ${L.junkN} ชิ้น ${G(L.junkGold)} G`, `แยกชิ้น ${L.salvN} ชิ้น ได้ ${G(L.salvGold)} G + Essence ${essN}${top ? ` [${top}]` : ''}${L.kits ? ` + ชุดซ่อม ${L.kits}` : ''}`,
    `ลงตลาด ${L.listedN} ชิ้น (ค่าธรรมเนียม ${G(L.fees)} G${L.relisted ? `, ถอนมาตั้งใหม่ ${L.relisted}` : ''}) · รับเงินที่ขายได้ ${G(L.soldGold)} G`,
    `รวม ${G(v.gold)} G${v.ess ? ` + Essence ~${G(v.ess)} G ตามราคาตลาด` : ''}`].join('\n   ');
};

async function sellOne(id, g, itemId, qty) {
  const adapter = g.adapter;
  const sent = Date.now(); const had = adapter.inv.get(itemId) || 0;
  if (!(await HUB.sendInput(id, { type: 'sell', itemId, qty }))) return { ok: false };
  for (let t = 0; t < 3000; t += 150) {
    await HUB.sleep(150); // eslint-disable-line no-await-in-loop
    if (g.adapter !== adapter || !adapter.inv || !g.inGame || g.status !== 'online') return { ok: false, why: 'บัญชีเปลี่ยนสถานะระหว่างขาย' };
    if ((adapter.inv.get(itemId) || 0) <= had - qty) return { ok: true };
    if (g.lastNotice && g.lastNotice.at >= sent) return { ok: false, why: g.lastNotice.text, premium: /Premium/.test(g.lastNotice.text) };
  }
  return { ok: false, why: 'เกมไม่ตอบ' };
}

// 1) all junk stacks, where it stands (a Premium-only refusal stops remote tries for 6 h)
// only = Map(itemId -> qty) from an approved preview (approvals.js): nothing else, never more than shown
async function sellJunk(id, g, only) {
  const junk = HUB.junkStacks(g).filter((x) => !only || only.has(x.id)); if (!junk.length) return { n: 0, gold: 0 };
  if (g.junkRemoteNoUntil && Date.now() < g.junkRemoteNoUntil) return { n: 0, gold: 0, why: 'ไม่มี Premium: เกมให้ขายที่ร้านในเมืองเท่านั้น' };
  g.soldSilver = 0; let n = 0; let kinds = 0; let why = '';
  for (const it of junk) {
    const qty = Math.min(g.adapter.inv.get(it.id) || 0, only ? only.get(it.id) || 0 : Infinity); if (!(qty > 0)) continue;
    if (!free(g, it.id) || HUB.isKept?.(it.id, g)) continue; // recheck after the preview
    const r = await sellOne(id, g, it.id, qty); // eslint-disable-line no-await-in-loop
    if (!r.ok) { why = r.why || 'ขายไม่สำเร็จ'; if (r.premium) g.junkRemoteNoUntil = Date.now() + 6 * 3600000; break; }
    n += qty; kinds++; await HUB.sleep(150); // eslint-disable-line no-await-in-loop
  }
  const gold = g.soldSilver || 0;
  if (n) { const L = HUB.bagLedger(id); L.junkN += n; L.junkGold += gold; }
  if (n) { g.sysJunk = { ok: true, why: `ขายขยะมอน ${n} ชิ้น ได้ ${gold.toLocaleString('en-US')} G`, at: Date.now() }; if (HUB.selftest && HUB.selftest.count) HUB.selftest.count(id, 'junkSold', n); }
  else if (why) g.sysJunk = { ok: false, why, at: Date.now() };
  return { n, gold, why, kinds };
}
// 2) salvage, cheapest first, up to cap pieces a run (10 at a time, the bag answers in between): all of it, the weight is for materials
async function salvageGear(id, g, cap, only) {
  const todo = HUB.salvageCandidates(g).filter((x) => !only || only.has(x.id)); const done = []; const today = HUB.guardDoneToday(id);
  for (let i = 0; i < todo.length && done.length < cap; i += 10) {
    const batch = todo.slice(i, i + 10).filter((x) => free(g, x.id) && HUB.safeToSalvage(x.id) && HUB.guardRules(g, x.id).action === 'salvage').slice(0, cap - done.length);
    if (!batch.length) continue;
    // the game answers a salvage with a notice of what it gave, so gameCommand's "a notice came = refused" does not apply: what counts
    // is the piece leaving the bag (live, 16 Dec)
    const snap = () => { const o = { gold: Number(g.data.stats.silver) || 0, items: {} }; for (const [k, q] of g.adapter.inv || []) if (/^essence_/.test(k) || k === 'repair_kit') o.items[k] = q; return o; };
    const before = snap(); const seq0 = g.earnSeq || 0;
    const adapter = g.adapter;
    const sent = await HUB.runCommand(id, 'salvage', { itemIds: batch.map((x) => x.id), automatic: true }); // eslint-disable-line no-await-in-loop
    await HUB.sleep(2500); // eslint-disable-line no-await-in-loop
    if (g.adapter !== adapter || !adapter.inv || !g.inGame || g.status !== 'online') break;
    const gone = batch.filter(x => sent?.ok && (!sent.sent || sent.sent.includes(x.id)) && !adapter.inv.has(x.id));
    if (gone.length) {
      // what the salvage gave: the bag and the Gold before / after (the game's notice text is not read)
      const after = snap(); const L = HUB.bagLedger(id); L.salvN += gone.length;
      // the Gold the salvage gave = the balance before / after, but only when nothing else paid in between (a kill, the game's
      // auto-sell): then it cannot be told apart and it is kept as "ยังยืนยันยอดไม่ได้", not as salvage income
      const dg = after.gold - before.gold;
      if (dg > 0 && dg < 5000000) { if ((g.earnSeq || 0) === seq0) { L.salvGold += dg; earn(g, 'salvage', dg); } else earn(g, 'unconfirmed', dg); }
      for (const [k, q] of Object.entries(after.items)) { const d = q - (before.items[k] || 0); if (d > 0) { if (k === 'repair_kit') L.kits += d; else L.ess[k] = (L.ess[k] || 0) + d; } }
    }
    for (const x of gone) { done.push(x.label); today.salvaged.push(`${x.label} (${x.why[0]})`); }
    if (gone.length && HUB.farmDirty) HUB.farmDirty(g); // the salvage Gold is not this minute's farming
    if (!gone.length) { HUB.log.info(`acc ${id}: salvage: the game kept ${batch.length} piece(s)${g.lastNotice ? ` (${g.lastNotice.text})` : ''} -> stop this run`); break; }
  }
  return done;
}
// 3) the market, up to 5 a run and never past 40 listings (the game's own limit)
// only = Map(itemId -> approved unit price): a piece whose fresh price moved more than 5% from it is left in the bag
async function listGear(id, g, only, minimum = 0) {
  const out = []; const skipped = []; const mine = g.myListings && g.myListings.list ? g.myListings.list.length : null;
  let room = Math.min(5, mine == null ? 3 : Math.max(0, 40 - mine));
  // a fresh look at the market first (board + each sale): a price from an hour ago is not what it sells for now
  const first = HUB.listCandidates(g).filter((x) => !only || only.has(x.id));
  if (first.length) { try { await HUB.priceGear(id, first.slice(0, 8).map((x) => x.id)); } catch { /* the old answers stand */ } }
  for (const it of HUB.listCandidates(g)) {
    if (it.price < minimum || (only && !only.has(it.id))) continue;
    if (only && Math.abs(it.price - only.get(it.id)) > only.get(it.id) * 0.05) { skipped.push(`${it.label} (ราคาเปลี่ยน)`); continue; }
    const p = g.data.itemPrices.get(it.id);
    if (!HUB.freshSales(p)) { if (only) skipped.push(`${it.label} (ไม่มีประวัติขายที่ยังสด)`); continue; }
    if (room <= 0) break;
    const current = HUB.guardRules(g, it.id);
    if (!free(g, it.id) || current.action !== 'list' || current.price !== it.price) continue;
    const r = await HUB.gameCommand(id, 'marketList', { itemId: it.id, qty: it.qty, unitPrice: Math.round(it.price) }); // eslint-disable-line no-await-in-loop
    if (r?.unsure) {
      const pending = g.pending?.find(p => p.itemId === it.id && p.state === 'waiting');
      if (pending) pending.autoListing = true;
      skipped.push(it.label + ' (รอตลาดยืนยัน)');
      break;
    }
    if (!r || !r.ok) { HUB.log.info(`acc ${id}: market list ${it.label}: ${(r && r.error) || 'refused'} -> stop listing this run`); break; }
    out.push(`${it.label} ${Math.round(it.price).toLocaleString('en-US')}`); room--;
    HUB.recordBagListing(id, g, it.id, it.qty, Math.round(it.price));
    await HUB.sleep(600); // eslint-disable-line no-await-in-loop
  }
  out.skipped = skipped;
  return out;
}

// the pieces BinderDash itself put on the market (by the '#uuid'): only those are ever taken down again, never the player's own listings
const uuidOf = (x) => String(x).split('#').pop();
HUB.recordBagListing = function recordBagListing(id, g, itemId, qty, unit) {
  const L = HUB.bagLedger(id);
  const fee = HUB.listingFee(unit * qty);
  L.listedN++; L.fees += fee;
  earn(g, 'fee', fee);
  const a = HUB.account(id); if (!a) return; const u = uuidOf(itemId);
  const set = new Set(a.bdListed || []); set.add(u); a.bdListed = [...set].slice(-200);
  a.bdUnsold = (a.bdUnsold || []).filter(x => x !== itemId);
  HUB.store.save();
};
// Listing history alone cannot distinguish a manual recall from an unsold return.
HUB.unsoldReturn = (id, itemId) => id != null && !!HUB.store.data.accounts?.find(a => a.id === id)?.bdUnsold?.includes(itemId);
// kinds that did NOT sell when BinderDash listed them (taken down unsold after 24 h): not listed again for 7 days, whatever the numbers say
// (buyers pick by affixes too: the history is per kind + grade, so a kind that just failed is the best evidence there is)
const MISS_MS = 7 * 864e5;
HUB.marketMiss = (itemId) => { const k = HUB.marketKeyOf ? HUB.marketKeyOf(itemId) : HUB.baseOf(itemId); const m = HUB.store.data.marketMiss || (HUB.store.data.marketMiss = {}); m[k] = Date.now(); for (const [x, t] of Object.entries(m)) if (Date.now() - t > MISS_MS) delete m[x]; HUB.store.save(); };
HUB.missedKind = (itemId) => { const m = HUB.store.data.marketMiss || {}; const k = HUB.marketKeyOf ? HUB.marketKeyOf(itemId) : HUB.baseOf(itemId); return !!(m[k] && Date.now() - m[k] < MISS_MS); };
HUB.isOwnListing = (id, itemId) => { const a = HUB.account(id) || {}; return String(itemId).includes('#') && (a.bdListed || []).includes(uuidOf(itemId)); };

// ---------- the market upkeep (Premium: the market works from the HUD), every 10 minutes ----------
//   a) Gold from sales waits in the market until "รับเงิน" (marketCollect): it is collected (it was never collected before 1.8.4)
//   b) a piece BinderDash listed more than 24 h ago that someone now undercuts is taken down (marketCancel, it comes back to the bag);
//      the next bag run lists it again at the new price, or salvages it when that is under listMin. A listing lives 3 days, then the game
//      mails it back (game code 20261212); the 1% listing fee is paid again on a relist, so at most once a day per piece.
HUB.STALE_LISTING_MS = 24 * 3600000;
// one chance (16 Dec, the player): a piece BinderDash listed that did not sell in 24 h comes back and is salvaged, never relisted
HUB.staleListings = function staleListings(id, g, now = Date.now()) {
  const mine = (g.myListings && g.myListings.list) || [];
  return mine.filter((m) => !HUB.bossHeld?.(g, m.itemId) && !HUB.isKept?.(m.itemId, g) && HUB.safeToSalvage(m.itemId) && m.at && now - m.at >= HUB.STALE_LISTING_MS && HUB.isOwnListing(id, m.itemId));
};
HUB.marketUpkeep = async function marketUpkeep(id, g) {
  if (!HUB.isPremium(id, g) || g.bagBusy) return { collected: 0, cancelled: 0 };
  const out = { collected: 0, cancelled: 0 };
  const t0 = Date.now();
  await HUB.sendInput(id, { ...HUB.MARKET_FILTER, type: 'marketQuery', sort: 'def', off: 0 });
  for (let i = 0; i < 20 && !(g.myListings && g.myListings.at >= t0); i++) await HUB.sleep(200); // eslint-disable-line no-await-in-loop
  const m = g.myListings; if (!m || m.at < t0) return out;
  if (m.pending > 0) {
    // what counts as collected is the market's own number going down (asked again after "รับเงิน"), never the Gold balance (kills and
    // the game's auto-sell move it at the same time) and never "pending" alone. Not confirmed -> kept apart as "ยังยืนยันยอดไม่ได้"
    const r = await HUB.marketCollectConfirmed(id, g);
    out.collected = r.confirmed; out.unconfirmed = r.unconfirmed;
    if (r.confirmed > 0) { HUB.bagLedger(id).soldGold += r.confirmed; earn(g, 'market', r.confirmed); if (HUB.farmDirty) HUB.farmDirty(g); }
    if (r.unconfirmed > 0) earn(g, 'unconfirmed', r.unconfirmed);
    HUB.log.info(`acc ${id}: market: collected ${r.confirmed} G from sales (confirmed by the market)${r.unconfirmed ? `, ${r.unconfirmed} G not confirmed` : ''} (${m.soldToday || 0} sold today)`);
    if (r.confirmed > 0) g.data.log('other', `💰 รับเงินที่ขายได้ในตลาด ${r.confirmed.toLocaleString('en-US')} G`);
  }
  const gone = new Set();
  for (const x of HUB.store.data.settings.autoList === false ? [] : HUB.staleListings(id, g).slice(0, 5)) {
    if (g.bagBusy || HUB.store.data.settings.autoList === false) break;
    if (!g.adapter?.inv || g.adapter.inv.has(x.itemId) || HUB.bossHeld?.(g, x.itemId) || HUB.isKept?.(x.itemId, g)) continue;
    if (!(await HUB.sendInput(id, { type: 'marketCancel', id: x.id }))) break;
    // marked now, not after the wait: a piece that comes back late must be salvaged, never listed (and charged 1%) again
    const account = HUB.account(id);
    if (account) {
      account.bdUnsold = [...new Set([...(account.bdUnsold || []), x.itemId])].slice(-500);
      HUB.store.save();
    }
    for (let i = 0; i < 25 && !g.adapter?.inv?.get(x.itemId); i++) await HUB.sleep(200);
    if (!g.adapter?.inv?.get(x.itemId)) break;
    out.cancelled++; gone.add(x.id); HUB.bagLedger(id).relisted++; try { HUB.marketMiss(x.itemId); } catch (e) { HUB.log.warn(`market miss: ${e.message}`); }
    HUB.log.info(`acc ${id}: market: took down ${x.itemId} (asked ${Math.round(x.price / Math.max(1, x.qty))} G, unsold for 24 h) -> salvage`);
    g.data.log('other', `🏷 ${HUB.pretty(HUB.baseOf(x.itemId))} ขายไม่ออกใน 24 ชม. → ถอนกลับมาย่อย`);
    await HUB.sleep(600); // eslint-disable-line no-await-in-loop
  }
  // then every listing left is judged on its kind's real sales: BinderDash's own that will not sell come down (listing-check.js)
  if (gone.size) g.myListings.list = g.myListings.list.filter((x) => !gone.has(x.id));
  if (HUB.listingCheck) { try { const c = await HUB.listingCheck(id, g); if (c) out.cancelled += c.taken; } catch (e) { HUB.log.warn(`acc ${id}: listings check: ${e.message}`); } }
  return out;
};
// the 🤖 panel's "check now": a fresh list of this account's listings, then the check
HUB.listingCheckNow = async function listingCheckNow(id) {
  const g = HUB.games.get(id);
  if (!g || !g.inGame || g.status !== 'online') return { ok: false, error: 'บัญชีนี้ยังไม่ได้เข้าเกม' };
  if (!HUB.isPremium(id, g)) return { ok: false, error: 'ไม่มี Premium: ดูตลาดผ่าน HUD ไม่ได้' };
  const t0 = Date.now();
  await HUB.sendInput(id, { ...HUB.MARKET_FILTER, type: 'marketQuery', sort: 'def', off: 0 });
  for (let i = 0; i < 25 && !(g.myListings && g.myListings.at >= t0); i++) await HUB.sleep(200); // eslint-disable-line no-await-in-loop
  if (!g.myListings || g.myListings.at < t0) return { ok: false, error: 'ตลาดไม่ตอบ' };
  return { ok: true, check: await HUB.listingCheck(id, g) };
};
// the player's own click on one listing (the 🤖 panel): back into the bag
HUB.listingCancel = async function listingCancel(id, listingId) {
  const g = HUB.games.get(id); if (!g || !g.myListings) return { ok: false, error: 'ยังไม่รู้รายการประกาศ' };
  const l = g.myListings.list.find((x) => x.id === listingId); if (!l) return { ok: false, error: 'ไม่พบประกาศนี้ (อาจขายไปแล้ว)' };
  if (!(await HUB.sendInput(id, { type: 'marketCancel', id: l.id }))) return { ok: false, error: 'ส่งคำสั่งไม่ได้' };
  HUB.log.info(`acc ${id}: listing ${l.itemId} taken down by the player (bots panel)`);
  g.myListings.list = g.myListings.list.filter((x) => x.id !== listingId);
  if (g.listingCheck) { g.listingCheck.rows = g.listingCheck.rows.filter((r) => r.id !== listingId); g.listingCheck.used = g.myListings.list.length; }
  return { ok: true };
};
// the player asked (Telegram /recall): every listing of this account back into the bag (marketCancel, game code 20261212)
HUB.marketRecall = async function marketRecall(id, g, go) {
  if (!HUB.isPremium(id, g)) return { ok: false, error: 'ไม่มี Premium: ตลาดผ่าน HUD ใช้ไม่ได้ ถอนในเกมที่ตลาดในเมือง' };
  const t0 = Date.now();
  await HUB.sendInput(id, { ...HUB.MARKET_FILTER, type: 'marketQuery', sort: 'def', off: 0 });
  for (let i = 0; i < 25 && !(g.myListings && g.myListings.at >= t0); i++) await HUB.sleep(200); // eslint-disable-line no-await-in-loop
  const m = g.myListings; if (!m || m.at < t0) return { ok: false, error: 'ตลาดไม่ตอบ' };
  const names = m.list.map((x) => HUB.pretty(HUB.baseOf(x.itemId)));
  if (!go) return { ok: true, n: m.list.length, names };
  let n = 0;
  for (const x of m.list) {
    if (await HUB.sendInput(id, { type: 'marketCancel', id: x.id })) n++; // eslint-disable-line no-await-in-loop
    await HUB.sleep(500); // eslint-disable-line no-await-in-loop
  }
  HUB.log.info(`acc ${id}: market: recalled ${n} listing(s) (asked by the player)`);
  return { ok: true, n, names };
};
HUB.marketUpkeepTick = async function marketUpkeepTick() {
  const jobs = [];
  const s = HUB.store.data.settings; // collecting sale Gold is always safe; taking listings down only with listing on
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online' || g.data.stats.dead) continue;
    if (HUB.WORLD_ARENAS && HUB.WORLD_ARENAS.has(HUB.mapOf(g))) continue;
    jobs.push(HUB.perAccount('marketUpkeep', id, g, () => HUB.marketUpkeep(id, g), 'bagwork'));
  }
  await Promise.all(jobs);
};

// one run for one account; why = 'auto' | 'telegram' | 'ปุ่ม'
// plan (the player's approved preview, approvals.js): { junk: Map(id -> qty), list: Map(id -> price), salvage: Set(id) } - only those
HUB.bagRun = async function bagRun(id, why = 'auto', plan = null) {
  const g = HUB.games.get(id); const s = HUB.store.data.settings;
  if (!g || !g.inGame || g.demo || g.status !== 'online') return { ok: false, error: 'บัญชีนี้ยังไม่ได้เข้าเกม' };
  if (g.bagBusy) return { ok: false, error: 'กำลังจัดกระเป๋าอยู่' };
  g.bagBusy = true;
  const w0 = Number(g.data.stats.weightPct);
  const premium = HUB.isPremium(id, g);
  try {
    // one simple rule (16 Dec, the player): junk -> NPC, a piece that really sells -> the market, the rest -> salvaged.
    // Locked / marked / invested pieces are never touched.
    const junk = (plan ? plan.junk.size : s.autoJunk !== false) && premium ? await sellJunk(id, g, plan && plan.junk) : { n: 0, gold: 0 };
    // the plain pieces the market was never asked about (Rare / Epic / Tier 8+): asked now, so each gets its verdict this run
    const ask = byVerdict(g, 'wait').filter((x) => HUB.safeToSalvage(x.id) && !HUB.freshSales(g.data.itemPrices.get(x.id))).slice(0, 15).map((x) => x.id);
    if (!plan && ask.length && HUB.priceGear) { try { await HUB.priceGear(id, ask); } catch { /* left for the next run */ } }
    const listed = (plan ? plan.list.size : s.autoList !== false) && premium ? await listGear(id, g, plan && plan.list) : [];
    const salv = (plan ? plan.salvage.size : s.autoSalvage !== false) ? await salvageGear(id, g, plan ? plan.salvage.size : Math.max(1, Math.min(100, s.bagSalvageCap ?? 40)), plan && plan.salvage) : [];
    const w1 = Number(g.data.stats.weightPct); const pct = (w) => (Number.isFinite(w) ? Math.round(w) : '?');
    const parts = [junk.n && `ขายขยะมอน ${junk.n} ชิ้น ${junk.gold.toLocaleString('en-US')} G`, salv.length && `แยกชิ้น ${salv.length} ชิ้น`, listed.length && `ลงตลาด ${listed.length} ชิ้น`, listed.skipped && listed.skipped.length && `ไม่ได้ลง ${listed.skipped.length} ชิ้น: ${listed.skipped.slice(0, 3).join(', ')}`].filter(Boolean);
    const note = !premium && HUB.junkStacks(g).length ? 'ไม่มี Premium: นำขยะไปขายที่ร้านในเมืองเอง ลงตลาดจากที่ยืนไม่ได้' : junk.why || '';
    HUB.log.info(`acc ${id}: bag (${why}) junk ${junk.n} (${junk.gold} G) · salvaged ${salv.length}${salv.length ? ' [' + salv.slice(0, 5).join(', ') + ']' : ''} · listed ${listed.length}${listed.length ? ' [' + listed.slice(0, 3).join(', ') + ']' : ''} · weight ${pct(w0)}% -> ${pct(w1)}%${note ? ' · ' + note : ''}`);
    const acted = !!(junk.n || salv.length || listed.length);
    g.sysBag = { ok: acted, why: parts.length ? `${parts.join(' · ')} · กระเป๋า ${pct(w0)}% → ${pct(w1)}%` : note || 'ไม่มีของที่จัดได้ตามกฎและการตั้งค่า ลองฝากของเอง', at: Date.now() };
    if (parts.length && note) g.sysBag.why += ' · ' + note;
    if (parts.length) g.data.log('other', `🎒 ${parts.join(' · ')} · กระเป๋า ${pct(w0)}% → ${pct(w1)}%`);
    if (parts.length && why !== 'auto') HUB.notify(id, 'bag', `🎒 ${parts.join(' · ')} · กระเป๋า ${pct(w0)}% → ${pct(w1)}%`);
    return acted ? { ok: true, junk: junk.n, junkKinds: junk.kinds || 0, gold: junk.gold, salvaged: salv.length, listed: listed.length, w0, w1 } : { ok: false, error: parts.join(' · ') || note || 'ไม่มีขยะมอน/อุปกรณ์ที่ควรแยกชิ้นหรือลงตลาด (ของที่เหลือเป็นวัตถุดิบ/ยา/ของที่ล็อก)' };
  } finally { g.bagBusy = false; HUB.pushState(); }
};

// every minute: an account at bagAt % or more clears its bag where it stands (normally every 10 minutes, sooner near full); never in a world-boss arena or
// a Raid room, never with the player at the game window
HUB.bagTick = async function bagTick() {
  const jobs = [];
  try { HUB.waitSweep?.(); } catch (e) { HUB.log.warn('wait sweep: ' + e.message); }
  const s = HUB.store.data.settings; if (s.bagAuto === false) return;
  const now = Date.now();
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online' || g.bagBusy || g.data.stats.dead) continue;
    const w = Number(g.data.stats.weightPct); if (!Number.isFinite(w) || w < (s.bagAt ?? 60)) continue;
    const urgent = w >= (s.weightFullPct ?? 90);
    if (now < (urgent ? g.bagUrgentAt : g.bagNextAt)) {
      if (!urgent && w >= 80 && s.materialBank) HUB.materialBank(id, g).catch(e => HUB.log.warn('material preview: ' + e.message));
      continue;
    }
    if (HUB.WORLD_ARENAS.has(HUB.mapOf(g)) || HUB.inRaid(g)) continue;
    if (HUB.atWindow(g)) continue; // the player is at the game: maybe sorting by hand
    g.bagNextAt = now + 10 * 60000;
    g.bagUrgentAt = now + 3 * 60000;
    // A round trip can take minutes: it runs on its own for this account and the loop moves on to the next one.
    jobs.push(HUB.perAccount('bag', id, g, async () => {
      const result = await HUB.bagRun(id, 'auto');
      if (result && s.materialBank) HUB.materialBank(id, g).catch(e => HUB.log.warn('material bank: ' + e.message));
      // A skipped listing alone does not free space. Back off if an urgent run made no progress.
      if (!urgent || result?.junk || result?.listed || result?.salvaged) g.bagUrgentAt = Date.now() + 60000;
    }, 'bagwork'));
  }
  await Promise.all(jobs);
};

// the player asked (Telegram /junk): the junk alone, where it stands (Premium)
HUB.junkSellNow = async function junkSellNow(id) {
  const g = HUB.games.get(id); if (!g || !g.inGame || g.demo || g.status !== 'online') return { ok: false, error: 'ยังไม่ได้เข้าเกม' };
  if (g.bagBusy) return { ok: false, error: 'กำลังจัดกระเป๋าอยู่' };
  if (!HUB.isPremium(id, g)) return { ok: false, error: 'ไม่มี Premium: เกมให้ขายที่ร้านในเมืองเท่านั้น (โปรแกรมไม่เดินไปให้)' };
  g.bagBusy = true;
  try { const r = await sellJunk(id, g); return r.n ? { ok: true, n: r.n, gold: r.gold } : { ok: false, error: r.why || 'ไม่มีขยะมอนในกระเป๋า' }; } finally { g.bagBusy = false; HUB.pushState(); }
};

// the player approved these stacks (approvals.js): those alone, at most the shown quantity
HUB.sellStacks = async function sellStacks(id, only) {
  const g = HUB.games.get(id); if (!g || !g.inGame || g.demo || g.status !== 'online') return { ok: false, error: 'ยังไม่ได้เข้าเกม' };
  if (g.bagBusy) return { ok: false, error: 'กำลังจัดกระเป๋าอยู่' };
  if (!HUB.isPremium(id, g)) return { ok: false, error: 'ไม่มี Premium: เกมให้ขายที่ร้านในเมืองเท่านั้น (โปรแกรมไม่เดินไปให้)' };
  g.bagBusy = true;
  try { const r = await sellJunk(id, g, only); return r.n ? { ok: true, n: r.n, gold: r.gold, kinds: r.kinds, error: r.why || '' } : { ok: false, n: 0, kinds: 0, error: r.why || 'ไม่มีขยะมอนที่ขายได้แล้ว' }; } finally { g.bagBusy = false; HUB.pushState(); }
};
// this account's listings, asked from the market now (Premium: the HUD market)
// "รับเงิน" then ask the market again: collected = what pending went down by (the market's own figures). A retry finds pending
// already 0 and counts nothing, so a collect is never counted twice.
HUB.marketCollectConfirmed = async function marketCollectConfirmed(id, g) {
  const ask = async () => {
    const t0 = Date.now();
    await HUB.sendInput(id, { ...HUB.MARKET_FILTER, type: 'marketQuery', sort: 'def', off: 0 });
    for (let i = 0; i < 20 && !(g.myListings && g.myListings.at >= t0); i++) await HUB.sleep(200); // eslint-disable-line no-await-in-loop
    const m = g.myListings; return m && m.at >= t0 && Number.isFinite(Number(m.pending)) ? Number(m.pending) : null;
  };
  const before = await ask(); // fresh, right before: a retry with an old figure finds 0 here and counts nothing
  if (!(before > 0)) return { confirmed: 0, unconfirmed: 0 };
  await HUB.sendInput(id, { type: 'marketCollect' }); await HUB.sleep(1500);
  const after = await ask();
  if (after == null || after >= before) return { confirmed: 0, unconfirmed: before }; // no answer / still held by the market
  return { confirmed: before - after, unconfirmed: 0 };
};
HUB.myListingsNow = async function myListingsNow(id, g) {
  if (!HUB.isPremium(id, g)) return { ok: false, error: 'ไม่มี Premium: ตลาดผ่าน HUD ใช้ไม่ได้ ถอนในเกมที่ตลาดในเมือง' };
  const t0 = Date.now();
  await HUB.sendInput(id, { ...HUB.MARKET_FILTER, type: 'marketQuery', sort: 'def', off: 0 });
  for (let i = 0; i < 25 && !(g.myListings && g.myListings.at >= t0); i++) await HUB.sleep(200); // eslint-disable-line no-await-in-loop
  const m = g.myListings; if (!m || m.at < t0) return { ok: false, error: 'ตลาดไม่ตอบ' };
  return { ok: true, list: m.list };
};
// take down exactly these listings (the approved ones), each only while it is still up
HUB.cancelListings = async function cancelListings(id, g, ids) {
  const want = new Set(ids.map(String)); const sent = new Set(); let n = 0; const names = [];
  for (const x of (g.myListings && g.myListings.list) || []) {
    if (!want.has(String(x.id))) continue;
    if (await HUB.sendInput(id, { type: 'marketCancel', id: x.id })) { n++; sent.add(String(x.id)); names.push(HUB.pretty(HUB.baseOf(x.itemId))); } // eslint-disable-line no-await-in-loop
    await HUB.sleep(500); // eslint-disable-line no-await-in-loop
  }
  if (g.myListings) g.myListings.list = g.myListings.list.filter((x) => !sent.has(String(x.id)));
  if (g.listingCheck) { g.listingCheck.rows = g.listingCheck.rows.filter((r) => !sent.has(String(r.id))); g.listingCheck.used = g.myListings ? g.myListings.list.length : g.listingCheck.used; }
  HUB.log.info(`acc ${id}: market: took down ${n} listing(s) (approved by the player)`);
  return { ok: true, n, names };
};
HUB.bagRun.__salvage = salvageGear; // for the tests
// the market bot (market-bot.js): list what really sells now, with the same rule and price as the bag run (Premium, "ลงตลาด" on)
HUB.listNow = async function listNow(id, only, minimum = 0) {
  const g = HUB.games.get(id); if (!g || !g.inGame || g.demo || g.status !== 'online') return { ok: false, error: 'ยังไม่ได้เข้าเกม' };
  if (g.bagBusy) return { ok: false, error: 'กำลังจัดกระเป๋าอยู่' };
  if (HUB.store.data.settings.autoList === false || !HUB.isPremium(id, g)) return { ok: false, error: 'ลงตลาดปิดอยู่ / ไม่มี Premium' };
  g.bagBusy = true;
  try {
    const listed = await listGear(id, g, only, minimum);
    if (listed.length) { HUB.log.info(`acc ${id}: market bot listed ${listed.length} [${listed.join(', ')}]`); g.data.log('other', `🏷 บอทตลาดลงขาย ${listed.join(' · ')} G`); }
    return { ok: true, listed };
  } finally { g.bagBusy = false; HUB.pushState(); }
};

// ---------- the game's own AUTO loot filter: Normal / Magic gear is never picked up (the bag stays free for materials) ----------
// Game code, build 20261212: AUTO Settings › "เก็บของ" has one button per kind ([data-lk] in #au-lootfilter: craft, use, valuable, ...,
// normal, magic, rare, epic); a kind switched off is not walked to by AUTO, and with Premium it does not go into the bag by itself either.
// A click goes through the game's own handler: it saves the setting (<slot>.pref.autoCfg) and sends {type:'lootFilter'} to the server.
// Normal / Magic: worth ~100 G at the NPC, little on salvage, and they fill the bag (16 Dec: the player asked to stop picking them up).
const LOOT_OFF = ['normal', 'magic'];
const LOOT_READ_JS = `(() => { try { const k = Object.keys(localStorage).filter((x) => /\\.pref\\.autoCfg$/.test(x)); if (!k.length) return { saved: false };
  return { saved: true, off: k.map((x) => { const c = JSON.parse(localStorage.getItem(x) || '{}'); return Array.isArray(c.lootOff) ? c.lootOff : []; }) }; } catch (e) { return null; } })()`;
const LOOT_SET_JS = (kinds, on) => `(async () => { const CLICK_IF_ON = ${on ? 'false' : 'true'}; const win = document.getElementById('autoopts'); const open = document.getElementById('autoopt'); if (!win || !open) return { ok: false, why: 'no auto settings' };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const was = win.style.display === 'block'; if (!was) open.click();
  await wait(400);
  const kinds = ${JSON.stringify(kinds)}; const changed = []; let seen = 0;
  for (const k of kinds) { const b = document.querySelector('#au-lootfilter [data-lk="' + k + '"]'); if (!b) continue; seen++;
    if (b.classList.contains('on') === CLICK_IF_ON) { b.click(); changed.push(k); await wait(80); } }
  if (!was) win.style.display = 'none';
  return { ok: seen > 0, changed, why: seen ? '' : 'no loot buttons' }; })()`;
HUB.lootNeedsOff = (read) => !!(read && read.saved !== undefined && (!read.saved || read.off.some((o) => LOOT_OFF.some((k) => !o.includes(k)))));
// "pick up everything" (the default since 1.8.8): Normal / Magic that 1.8.3 switched off are switched back on (only those two kinds)
HUB.lootNeedsOn = (read) => !!(read && read.saved && read.off.some((o) => LOOT_OFF.some((k) => o.includes(k))));
HUB.lootTick = async function lootTick() {
  const jobs = [];
  const s = HUB.store.data.settings; const off = s.lootGearOff === true;
  const now = Date.now();
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online' || !g.win || g.win.isDestroyed()) continue;
    if (g.lootSetAt && now - g.lootSetAt < 30 * 60000) continue; // at most every 30 min (the window opens for a moment)
    if (g.win.isFocused()) continue; // the player is at the game: not under their hands
    jobs.push(HUB.perAccount('loot', id, g, async () => {
      const read = await HUB.pageRun(g, LOOT_READ_JS, 'LOOT_READ_JS');
      if (!(off ? HUB.lootNeedsOff(read) : HUB.lootNeedsOn(read))) return;
      g.lootSetAt = now;
      let r; try { r = await g.win.webContents.executeJavaScript(LOOT_SET_JS(LOOT_OFF, !off), true); } catch (e) { r = { ok: false, why: e.message }; }
      if (r && r.ok && r.changed.length) {
        const kinds = r.changed.map((k) => (k === 'normal' ? 'Normal' : 'Magic')).join(' / ');
        HUB.log.info(`acc ${id}: AUTO loot filter: ${off ? 'stopped' : 'back to'} picking up ${r.changed.join(' + ')} gear`);
        g.data.log('other', off ? `🎒 ตั้ง AUTO ไม่เก็บอุปกรณ์ ${kinds} แล้ว` : `🎒 ตั้ง AUTO กลับมาเก็บอุปกรณ์ ${kinds} แล้ว (เก็บทุกอย่าง แล้วขาย/ย่อย)`);
      } else if (!r || !r.ok) HUB.log.info(`acc ${id}: AUTO loot filter: could not set (${(r && r.why) || '?'})`);
    }, 'bagwork'));
  }
  await Promise.all(jobs);
};
