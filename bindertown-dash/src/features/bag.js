const HUB = require('../core/hub');
require('./auto-window');

require('./material-bank');
// Gear is never salvaged or listed by the program. A separate opt-in material trip may follow an automatic run.
// 16 Dec, the player: the bank trips filled the vaults with worthless gear and pulled the characters off their farm spot; the bag should
// keep its weight for the materials, which are worth something. So, from where it farms, with AUTO fighting on:
//   1) monster junk (drop_*, the kills' Gold since 10 Dec) -> the NPC shop through the game's HUD sell (Premium)
//   2) gear is left in the bag: the player chooses, confirms, and only then is it salvaged or listed (approvals.js)
// Locked, bound and worn pieces, potions, cards and materials are never touched.
// Game code / live checks: { type: 'sell', itemId, qty } answered by 'sold' (from anywhere: Premium only, "ซื้อ/ขายผ่าน HUD ได้เฉพาะ
// Premium"); { type: 'salvage', itemId } from the bag's own menu, anywhere; marketList through commands.js.

const free = (g, id) => g.adapter && g.adapter.inv && g.adapter.inv.has(id) && !HUB.bossHeld?.(g, id) && !g.adapter.locks.has(id) && !(g.adapter.bound && g.adapter.bound.has && g.adapter.bound.has(id));
const byVerdict = (g, act) => {
  const out = [];
  for (const [id, qty] of g.adapter && g.adapter.inv ? g.adapter.inv : []) {
    if (!(qty > 0) || !String(id).includes('#') || !free(g, id)) continue;
    const v = HUB.guardPolicy(g, id); if (v.action !== act) continue;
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
async function sellJunk(id, g, only, allowed = () => true) {
  const junk = HUB.junkStacks(g).filter((x) => !only || only.has(x.id)); if (!junk.length) return { n: 0, gold: 0 };
  if (g.junkRemoteNoUntil && Date.now() < g.junkRemoteNoUntil) return { n: 0, gold: 0, why: 'ไม่มี Premium: เกมให้ขายที่ร้านในเมืองเท่านั้น' };
  g.soldSilver = 0; let n = 0; let kinds = 0; let why = '';
  for (const it of junk) {
    if (!allowed()) break;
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
//   b) listings are only read and reported; unsold pieces come back by the game's own 3-day mail.
HUB.STALE_LISTING_MS = 24 * 3600000;
// BinderDash's own listings older than 24 h (shown in the health panel only)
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
  // The program never takes a listing down, lists or salvages by itself: the player picks and confirms those (approvals.js).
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

const bagStartAt = (s) => s.bagAt ?? 60;
const bagUrgentAt = (s) => Math.max(bagStartAt(s), Math.min(80, s.weightFullPct ?? 90));
const canAutoBag = (id, g, s) => s.bagAuto !== false && HUB.games.get(id) === g && HUB.playing(g) &&
  !g.data.stats.dead && !g.humanCheck && !HUB.inEvent(g) && !HUB.atWindow(g);

// one run for one account; why = 'auto' | 'telegram' | 'ปุ่ม'
// plan (the player's approved preview, approvals.js): { junk: Map(id -> qty), list: Map(id -> price), salvage: Set(id) } - only those
HUB.bagRun = async function bagRun(id, why = 'auto', plan = null) {
  const g = HUB.games.get(id); const s = HUB.store.data.settings;
  if (!g || !g.inGame || g.demo || g.status !== 'online') return { ok: false, error: 'บัญชีนี้ยังไม่ได้เข้าเกม' };
  if (g.bagBusy) return { ok: false, error: 'กำลังจัดกระเป๋าอยู่' };
  g.bagBusy = true;
  const w0 = Number(g.data.stats.weightPct);
  const premium = HUB.isPremium(id, g);
  const automatic = why === 'auto' && !plan;
  const adapter = g.adapter;
  const allowed = () => !automatic || (g.adapter === adapter && canAutoBag(id, g, HUB.store.data.settings));
  try {
    // Only monster junk goes by itself. Gear is salvaged or listed by the player alone, after choosing and confirming (approvals.js).
    const junk = (plan ? plan.junk.size : s.autoJunk !== false) && premium ? await sellJunk(id, g, plan && plan.junk, allowed) : { n: 0, gold: 0 };
    const w1 = Number(g.data.stats.weightPct); const pct = (w) => (Number.isFinite(w) ? Math.round(w) : '?');
    const parts = [junk.n && `ขายขยะมอน ${junk.n} ชิ้น ${junk.gold.toLocaleString('en-US')} G`].filter(Boolean);
    const acted = !!junk.n;
    const gear = HUB.tradableGear ? HUB.tradableGear(g).length : 0;
    const note = !allowed() ? 'พักจัดกระเป๋าเพราะสถานะเกมเปลี่ยนหรือผู้เล่นกลับมา'
      : !premium && HUB.junkStacks(g).length ? 'ไม่มี Premium: นำขยะไปขายที่ร้านในเมืองเอง'
      : junk.why || (!acted && gear ? `อุปกรณ์ ${gear} ชิ้นรอคุณเลือกย่อยหรือลงตลาดเอง${g.myListings?.list?.length >= 40 ? ' · ช่องตลาดเต็ม' : ''}` : '') || '';
    HUB.log.info(`acc ${id}: bag (${why}) junk ${junk.n} (${junk.gold} G) · weight ${pct(w0)}% -> ${pct(w1)}%${note ? ' · ' + note : ''}`);
    g.sysBag = { ok: acted, why: parts.length ? `${parts.join(' · ')} · กระเป๋า ${pct(w0)}% → ${pct(w1)}%` : note || 'ไม่มีของที่จัดได้ตามกฎและการตั้งค่า ลองฝากของเอง', at: Date.now() };
    if (parts.length && note) g.sysBag.why += ' · ' + note;
    if (parts.length) g.data.log('other', `🎒 ${parts.join(' · ')} · กระเป๋า ${pct(w0)}% → ${pct(w1)}%`);
    if (parts.length && why !== 'auto') HUB.notify(id, 'bag', `🎒 ${parts.join(' · ')} · กระเป๋า ${pct(w0)}% → ${pct(w1)}%`);
    return acted ? { ok: true, junk: junk.n, junkKinds: junk.kinds || 0, gold: junk.gold, w0, w1 } : { ok: false, error: note || 'ไม่มีขยะมอนให้ขาย (อุปกรณ์ให้คุณเลือกย่อยหรือลงตลาดเอง)' };
  } finally { g.bagBusy = false; HUB.pushState(); }
};

function bagRunWeight(id, g, s) {
  if (g?.bagBusy || !canAutoBag(id, g, s)) return null;
  const w = Number(g.data.stats.weightPct);
  if (!Number.isFinite(w) || w < bagStartAt(s)) return null;
  return w;
}
// mode: undefined = the normal run · 'rising' = the weight climbs steadily (the urgent cooldown) · 'fact' = new facts came (a price, a free
// market slot): no cooldown at all, the per-account lock (perAccount 'bagwork') and bagRunWeight (the player's start level) still apply
function queueBagRun(id, g, s, mode) {
  const weight = bagRunWeight(id, g, s);
  if (weight === null) return;
  if (mode !== 'fact' && Date.now() < (weight >= bagUrgentAt(s) || mode === 'rising' ? g.bagUrgentAt : g.bagNextAt)) return;
  const started = HUB.perAccount('bag', id, g, async () => {
    const settings = HUB.store.data.settings;
    const startWeight = bagRunWeight(id, g, settings);
    if (startWeight === null) return;
    const result = await HUB.bagRun(id, 'auto');
    const beforeBank = Number(g.data.stats.weightPct);
    if (result && settings.materialBank) await HUB.materialBank(id, g).catch(e => HUB.log.warn('material bank: ' + e.message));
    if (HUB.games.get(id) !== g || !HUB.playing(g)) return;
    const weightNow = Number(g.data.stats.weightPct);
    const urgent = startWeight >= bagUrgentAt(settings) || weightNow >= bagUrgentAt(settings) || !!g.bagRising;
    const finished = Date.now();
    const cleared = result?.junk || weightNow < beforeBank;
    const critical = weightNow >= (settings.weightCriticalPct ?? 95);
    g.bagCriticalRounds = critical ? (g.bagCriticalRounds || 0) + 1 : 0;
    g.bagNextAt = finished + 3 * 60000;
    if (urgent) g.bagUrgentAt = finished + (cleared ? 60000 : 3 * 60000);
    // Stuck (nothing more can be cleared by the rules): the farm goes on, the player is told which account and why. A new cause is told at
    // once (at least 2 min after the last notice); the same cause again at most every 30 min. When it frees up the cause resets.
    // the latest cause that was confirmed in this round: the bank's own answer (vault full, not allowed...) comes after the bag's
    const why = (result && settings.materialBank && g.sysBag?.why) || result?.error || g.sysBag?.why || 'ตรวจของที่กันไว้และช่องตลาด';
    const cause = String(why).replace(/[\d,.%]+/g, 'N').slice(0, 80);
    if (!critical) g.bagBlockedCause = null;
    const sinceNotice = g.bagBlockedNoticeAt ? finished - g.bagBlockedNoticeAt : Infinity;
    const causeChanged = g.bagBlockedCause !== cause;
    if (critical && (!cleared || g.bagCriticalRounds >= 2) && !HUB.atWindow(g) &&
        (causeChanged ? sinceNotice >= 2 * 60000 : sinceNotice >= 30 * 60000)) {
      g.bagBlockedNoticeAt = finished; g.bagBlockedCause = cause;
      HUB.notify(id, 'bagBlocked', `🎒 ${g.data.stats.name || 'บัญชี ' + id}: หลังจัดกระเป๋ายังหนัก ${Math.round(weightNow)}% · ${why} · ฟาร์มทำต่อ ถ้าเต็มจริงเกมอาจเก็บดรอปเพิ่มไม่ได้`);
    }
  }, 'bagwork');
  // an event that came while the job ran was kept: look again now that the lock is free
  if (started) started.then(() => { if (g.bagKickPending) { g.bagKickPending = false; HUB.bagKick(id, g); } });
  return started;
}
// A steady climb (a farm that drops more than the bag clears) is a reason to start early, before the normal cooldown ends: the weight
// samples of the last 10 minutes; if the rate would carry it past the urgent level before the next normal run, run now (only above the
// player's start level: queueBagRun checks it). A jump of more than 10 points in one step (reconnect, partial data, a sale) and the first
// 2 minutes in the game are not a trend: they empty the samples.
const RISE_JUMP = 10; const RISE_MIN_SAMPLES = 4; const RISE_MIN_MS = 3 * 60000; const RISE_MIN_GAIN = 3;
function weightRising(id, g, s, previous, weight, now = Date.now()) {
  const log = g.bagWeightLog || (g.bagWeightLog = []);
  if (!Number.isFinite(previous) || Math.abs(weight - previous) > RISE_JUMP || (g.inGameAt && now - g.inGameAt < 120000)) { log.length = 0; g.bagRising = false; return false; }
  if (weight !== previous) log.push({ t: now, w: weight });
  while (log.length && now - log[0].t > 10 * 60000) log.shift();
  const first = log[0]; const last = log[log.length - 1];
  const rising = !!first && log.length >= RISE_MIN_SAMPLES && last.t - first.t >= RISE_MIN_MS && last.w - first.w >= RISE_MIN_GAIN && log.every((x, i) => i === 0 || x.w >= log[i - 1].w - 1);
  if (!rising) { g.bagRising = false; return false; }
  const perMin = (last.w - first.w) / ((last.t - first.t) / 60000);
  const waitMin = Math.max(3, ((g.bagNextAt || now) - now) / 60000); // until the next normal run
  g.bagRising = weight + perMin * waitMin >= bagUrgentAt(s);
  return g.bagRising;
}
HUB.weightRising = weightRising;
HUB.bagOnWeight = function bagOnWeight(id, g, previous) {
  const s = HUB.store.data.settings;
  const weight = Number(g.data.stats.weightPct);
  if (weight < (s.weightCriticalPct ?? 95)) g.bagCriticalRounds = 0;
  const before = Number.isFinite(previous) ? previous : 0;
  const rising = weightRising(id, g, s, previous, weight);
  if ([bagStartAt(s), bagUrgentAt(s)].some((level) => before < level && weight >= level) || rising) return queueBagRun(id, g, s, rising ? 'rising' : undefined);
};
// New facts (a price answer came, a market slot opened) are a reason to look at the account's bag now, not when the cooldown ends.
// Debounced 2 s (answers arrive in a burst), at most one look per 30 s per account, never while a run is going (g.bagBusy / the perAccount
// lock), only above the player's start level, and only when there is something that could be done with a fresh price.
const KICK_GAP_MS = 30000; const KICK_DEBOUNCE_MS = 2000;
// An event inside the 30 s gap is not dropped: one timer waits until the gap is over (events in between are the same timer), and the
// state is read again when it fires: the account, the market slots, the lock, and whether anything could be done with a fresh price.
HUB.bagKick = function bagKick(id, g) {
  const s = HUB.store.data.settings;
  g = g || HUB.games.get(id);
  if (s.bagAuto === false || !g) return;
  if (g.bagBusy || g._job_bagwork) { g.bagKickPending = true; return; } // a run is going: kept, looked at when it ends (not sent twice)
  if (g.bagKickTimer) return; // already waiting: this event is part of that look
  const gapLeft = g.bagKickAt ? KICK_GAP_MS - (Date.now() - g.bagKickAt) : 0;
  g.bagKickTimer = setTimeout(() => {
    g.bagKickTimer = null;
    try {
      if (HUB.games.get(id) !== g) return;
      if (g.bagBusy || g._job_bagwork) { g.bagKickPending = true; return; }
      if (!HUB.junkStacks(g).length) return; // gear waits for the player; only junk can be cleared without them
      if (queueBagRun(id, g, HUB.store.data.settings, 'fact')) g.bagKickAt = Date.now(); // the time counts only when a run really started
    } catch (e) { HUB.log.warn(`acc ${id}: bag kick: ${e.message}`); }
  }, Math.max(KICK_DEBOUNCE_MS, gapLeft + 100));
};
HUB.bagKickAll = function bagKickAll() { for (const [id, g] of HUB.openGames()) HUB.bagKick(id, g); };
// Poll as a fallback after a blocked account, a cooldown, or a missed weight event.
let nextWaitSweepAt = 0;
HUB.bagTick = async function bagTick() {
  const now = Date.now();
  if (now >= nextWaitSweepAt) {
    nextWaitSweepAt = now + 60000;
    try { HUB.waitSweep?.(); } catch (e) { HUB.log.warn('wait sweep: ' + e.message); }
  }
  const s = HUB.store.data.settings;
  if (s.bagAuto === false) return;
  await Promise.all(HUB.openGames().map(([id, g]) => queueBagRun(id, g, s)));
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
// ---------- the game's own AUTO loot filter: Normal / Magic gear is never picked up (the bag stays free for materials) ----------
// Game code, build 20261212: AUTO Settings › "เก็บของ" has one button per kind ([data-lk] in #au-lootfilter: craft, use, valuable, ...,
// normal, magic, rare, epic); a kind switched off is not walked to by AUTO, and with Premium it does not go into the bag by itself either.
// A click goes through the game's own handler: it saves the setting (<slot>.pref.autoCfg) and sends {type:'lootFilter'} to the server.
// Normal / Magic: worth ~100 G at the NPC, little on salvage, and they fill the bag (16 Dec: the player asked to stop picking them up).
const LOOT_OFF = ['normal', 'magic'];
const LOOT_READ_JS = `(() => { try { const k = Object.keys(localStorage).filter((x) => /\\.pref\\.autoCfg$/.test(x)); if (!k.length) return { saved: false };
  return { saved: true, off: k.map((x) => { const c = JSON.parse(localStorage.getItem(x) || '{}'); return Array.isArray(c.lootOff) ? c.lootOff : []; }) }; } catch (e) { return null; } })()`;
const OLD_LOOT_SET_JS = (kinds, on) => `(async () => { const CLICK_IF_ON = ${on ? 'false' : 'true'}; const win = document.getElementById('autoopts'); const open = document.getElementById('autoopt'); if (!win || !open) return { ok: false, why: 'no auto settings' };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const was = win.style.display === 'block'; if (!was) open.click();
  await wait(400);
  const kinds = ${JSON.stringify(kinds)}; const changed = []; let seen = 0;
  for (const k of kinds) { const b = document.querySelector('#au-lootfilter [data-lk="' + k + '"]'); if (!b) continue; seen++;
    if (b.classList.contains('on') === CLICK_IF_ON) { b.click(); changed.push(k); await wait(80); } }
  if (!was) win.style.display = 'none';
  return { ok: seen > 0, changed, why: seen ? '' : 'no loot buttons' }; })()`;
// five-page layout: ของดรอป › อุปกรณ์ is a table of [data-awcell="<part>:<rarity>"] (class a-keep / a-sell / a-forge / a-leave),
// set by choosing an action (data-awbr) and pressing cells. Off changes "keep" cells only, so the player's sell / forge
// choices stay; on turns "leave" cells back to "keep".
const LOOT_PARTS = ['weapon', 'offhand', 'headgear', 'face', 'mouth', 'armor', 'boots', 'belt', 'necklace', 'accessory'];
const LOOT_SET_JS = (kinds, on) => HUB.autoWindowJS('drop', `
  const picked = (sel, attr) => { const b = win.querySelector('.awpane ' + sel); return b ? b.dataset[attr] : null; };
  const prevSub = picked('[data-awsub][aria-checked="true"]', 'awsub');
  await click('.awpane [data-awsub="gear"]');
  const prevBrush = picked('[data-awbr][aria-pressed="true"]', 'awbr');
  const changed = []; let seen = 0;
  if (await click('.awpane [data-awbr="${on ? 'keep' : 'leave'}"]')) {
    for (const k of ${JSON.stringify(kinds)}) {
      const cells = [...win.querySelectorAll('.awpane [data-awcell$=":' + k + '"]')].map((b) => b.dataset.awcell);
      for (const c of cells) { seen++;
        const read = () => win.querySelector('.awpane [data-awcell="' + c + '"]');
        if (!read() || !read().classList.contains('${on ? 'a-leave' : 'a-keep'}')) continue;
        await click('.awpane [data-awcell="' + c + '"]');
        if (read() && read().classList.contains('${on ? 'a-keep' : 'a-leave'}') && !changed.includes(k)) changed.push(k);
      }
    }
  }
  if (prevBrush) await click('.awpane [data-awbr="' + prevBrush + '"]');
  if (prevSub) await click('.awpane [data-awsub="' + prevSub + '"]');
  return { ok: seen > 0, changed, why: seen ? '' : 'no loot table' };`, OLD_LOOT_SET_JS(kinds, on));
const offers = (o, k) => o.includes(k) || LOOT_PARTS.every((p) => o.includes(`${p}:${k}`));
HUB.lootNeedsOff = (read) => !!(read && read.saved !== undefined && (!read.saved || read.off.some((o) => LOOT_OFF.some((k) => !offers(o, k)))));
HUB.lootNeedsOn = (read) => !!(read && read.saved && read.off.some((o) => LOOT_OFF.some((k) => o.some((x) => x === k || String(x).endsWith(`:${k}`)))));
// The player's own button only (never a timer): switch Normal / Magic pickup back on in every open account.
HUB.lootRestore = async function lootRestore() {
  if (HUB.store.data.settings.lootGearOff === true) return { ok: false, error: 'ปิดสวิตช์ “ไม่เก็บอุปกรณ์ Normal / Magic” ก่อน' };
  let done = 0; let failed = 0;
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online' || !g.win || g.win.isDestroyed()) continue;
    const run = HUB.perAccount('loot', id, g, async () => {
      let r; try { r = await g.win.webContents.executeJavaScript(LOOT_SET_JS(LOOT_OFF, true), true); } catch (e) { r = { ok: false, why: e.message }; }
      if (r && r.ok) done++; else { failed++; HUB.log.info(`acc ${id}: AUTO loot filter: could not restore (${(r && r.why) || '?'})`); }
    }, 'bagwork');
    if (run) await run; else failed++; // eslint-disable-line no-await-in-loop -- busy with other bag work
  }
  return done ? { ok: true, done, failed } : { ok: false, error: failed ? 'คืนค่าไม่สำเร็จ ลองตั้งในเกมเอง' : 'ไม่มีบัญชีในเกม' };
};
HUB.lootTick = async function lootTick() {
  const jobs = [];
  if (HUB.store.data.settings.lootGearOff !== true) return; // off: the game's setting is the player's own
  const now = Date.now();
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online' || !g.win || g.win.isDestroyed()) continue;
    if (g.lootSetAt && now - g.lootSetAt < 30 * 60000) continue; // at most every 30 min (the window opens for a moment)
    if (g.win.isFocused()) continue; // the player is at the game: not under their hands
    jobs.push(HUB.perAccount('loot', id, g, async () => {
      const read = await HUB.pageRun(g, LOOT_READ_JS, 'LOOT_READ_JS');
      if (!HUB.lootNeedsOff(read)) return;
      g.lootSetAt = now;
      let r; try { r = await g.win.webContents.executeJavaScript(LOOT_SET_JS(LOOT_OFF, false), true); } catch (e) { r = { ok: false, why: e.message }; }
      if (r && r.ok && r.changed.length) {
        const kinds = r.changed.map((k) => (k === 'normal' ? 'Normal' : 'Magic')).join(' / ');
        HUB.log.info(`acc ${id}: AUTO loot filter: stopped picking up ${r.changed.join(' + ')} gear`);
        g.data.log('other', `🎒 ตั้ง AUTO ไม่เก็บอุปกรณ์ ${kinds} แล้ว`);
      } else if (!r || !r.ok) HUB.log.info(`acc ${id}: AUTO loot filter: could not set (${(r && r.why) || '?'})`);
    }, 'bagwork'));
  }
  await Promise.all(jobs);
};
