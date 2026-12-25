const HUB = require('../core/hub');
const { marketQuote } = require('../game-adapter');

// ---------- the listings check: of what is on the market now, what really sells and what will not ----------
// 16 Dec, the player: "the market is full of my listings, no slot left - which of them really sell?"
// Live (16 Dec): the server answers the sell guide (marketGuide) for ANY piece id by its kind + grade, a listed piece included, so each
// listing is judged on the same real sales the listing decision used:
//   · sell  - goes within a day: real sales in the last 48 h, priced at most 10% over what it sells for, and the listings at or under ours
//             clear within a day at the kind's sales rate
//   · slow  - should go before the listing runs out
//   · no    - will not: nobody bought the kind+grade in 7 days, priced far over what it sells for, or the queue under it takes longer than
//             the listing has left (+12 h of grace: what was 'sure' when listed is not taken down an hour later on the edge)
// What will not sell is taken down and listed again at the market's real price (fixListings below), the player's own listings included
// (17 Dec, the player asked); with no real market, BinderDash's own come home and are salvaged, the player's come back to the bag.
const DAY = 864e5;
HUB.MARKET_SLOTS = 40; // the game's own limit of listings per character
const LIFE_MS = 3 * DAY; // a listing lives 3 days, then the game mails it back (game code 20261212)
const GUIDE_FRESH = 30 * 60000;
const ASK_PER_RUN = 8;

// the newest raw sell guide for a kind + grade from any account (adapter.marketGuides keeps the last 300 answers per account)
HUB.rawGuide = function rawGuide(itemId, maxAge = GUIDE_FRESH) {
  const key = HUB.marketKeyOf(itemId); let best = null;
  for (const [, g] of HUB.games) {
    const m = g.adapter && g.adapter.marketGuides; if (!m) continue;
    for (const [k, v] of m) if (v && (!best || v.at > best.at) && Date.now() - v.at < maxAge && HUB.marketKeyOf(k) === key) best = v;
  }
  return best;
};

// one listing judged against its kind's real sales; guide = { sales, listed, cap } (listed includes this listing itself)
HUB.listingVerdict = function listingVerdict(l, guide, own, now = Date.now()) {
  const qty = Math.max(1, Number(l.qty) || 1); const unit = Math.ceil((Number(l.price) || 0) / qty);
  const others = [...(guide.listed || []).map(Number)];
  { const i = others.reduce((b, n, j) => (b < 0 || Math.abs(n - unit) < Math.abs(others[b] - unit) ? j : b), -1); if (i >= 0 && Math.abs(others[i] - unit) <= Math.max(2, unit * 0.001)) others.splice(i, 1); }
  const q = marketQuote({ sales: guide.sales || [], listed: others, cap: guide.cap }, now);
  const fair = q.fair; const age = l.at ? now - l.at : 0;
  const left = Math.max(0, (own ? HUB.STALE_LISTING_MS || DAY : LIFE_MS) - age);
  const ahead = others.filter((n) => n > 0 && n <= unit && (!fair || n <= fair * 3)).length;
  const days = q.perDay ? (ahead + 1) / q.perDay : Infinity;
  const G = (n) => Math.round(n).toLocaleString('en-US');
  // relist: the price it would sell at now (the cheapest real listing -1%, never over the fair price nor under 70% of it); 0 = no real market
  const fairOk = !!(fair && !q.thin && !q.capped && q.sold14 >= 2);
  const relist = fairOk ? Math.max(Math.round(fair * 0.7), q.ask || fair) : 0;
  const out = { unit, qty, fair, relist, ahead, perDay: q.perDay, days: Number.isFinite(days) ? +days.toFixed(1) : null, lastSale: q.lastSale, left, age, sold7: q.sold7 };
  const hoursLeft = Math.round(left / 36e5);
  if (!q.sold7) return { ...out, verdict: 'no', why: q.sold14 ? `7 วันล่าสุดไม่มีใครซื้อชนิด+เกรดนี้เลย` : 'ไม่มีใครซื้อชนิด+เกรดนี้ใน 14 วัน' };
  if (q.thin) return { ...out, verdict: 'no', why: `ขายจริงแค่ ${q.sold14} ครั้งใน 14 วัน (ไม่มีตลาดจริง)` };
  if (fair && unit > fair * 1.5) return { ...out, verdict: 'no', why: `ตั้ง ${G(unit)} G แพงกว่าที่ขายได้จริง (~${G(fair)} G) ${(unit / fair).toFixed(1)} เท่า` };
  if (days * DAY > left + 12 * 3600000) return { ...out, verdict: 'no', why: `ถูกกว่า/เท่าเรา ${ahead} ชิ้น · ขาย ~${q.perDay} ชิ้น/วัน = ~${Number.isFinite(days) ? days.toFixed(1) : '∞'} วัน แต่ประกาศเหลือ ${hoursLeft} ชม.` };
  if (days <= 1 && now - q.lastSale < 2 * DAY && (!fair || unit <= fair * 1.1)) return { ...out, verdict: 'sell', cheap: !!(fair && unit < fair * 0.5), why: `ขายออกภายใน ~${Math.max(1, Math.round(days * 24))} ชม. (คิว ${ahead} ชิ้น · ขาย ~${q.perDay}/วัน · ราคาจริง ~${G(fair)} G)${fair && unit < fair * 0.5 ? ` · ⚠ ตั้งถูกกว่าราคาจริงเกินครึ่ง: ขาดทุน ~${G(fair - unit)} G` : ''}` };
  const slowWhy = now - q.lastSale >= 2 * DAY ? `ไม่มีคนซื้อมา ${Math.floor((now - q.lastSale) / 36e5)} ชม.` : fair && unit > fair * 1.1 ? `แพงกว่าราคาจริง (~${G(fair)} G) อยู่บ้าง` : `คิว ${ahead} ชิ้น · ~${days.toFixed(1)} วัน`;
  return { ...out, verdict: 'slow', why: `น่าจะขายออกก่อนหมดเวลา (เหลือ ${hoursLeft} ชม.) · ${slowWhy}` };
};

const G = (n) => Math.round(n).toLocaleString('en-US');
const uuidOf = (x) => String(x).split('#').pop();
const REPRICE_EVERY = 6 * 3600000; // one piece is repriced at most every 6 h (each listing pays the 1% fee again)
const ACTS_PER_RUN = 5;
// 17 Dec, the player: "the market says 1M and it is listed at 40M - whatever won't sell, take it down and list it again, why leave it there?"
// Every listing that will not sell (or that someone now undercuts), the player's own included:
//   · a real market (2+ real sales in 14 days): taken down and listed again at once at what it sells for now (relist), when that is lower
//   · no real market: BinderDash's own come down as before (salvaged, the kind rests 7 days); the player's come back to the bag (the slot freed)
// Never: a piece with any mark (refine, seal, Star, Masterwork, Pact, Inscription, Tide - its price is not its kind's price), a piece the player
// said to keep, a listing under 30 minutes old, the same piece twice in 6 h. "ตั้งราคาใหม่เอง" off = the player's own are only reported.
async function fixListings(id, g, rows, s, now, done, moved) {
  const name = g.data.stats.name || id;
  const seen = g.repricedAt || (g.repricedAt = new Map());
  for (const [u, t] of seen) if (now - t > REPRICE_EVERY) seen.delete(u);
  const reprice = s.autoReprice !== false;
  let acts = 0;
  for (const r of rows) {
    if (acts >= ACTS_PER_RUN) break;
    if (!(r.verdict === 'no' || (r.verdict === 'slow' && r.relist && r.relist < r.unit * 0.99)) || !(r.age >= 30 * 60000)) continue;
    // 2.1.9: a listing the player made (not recorded as BinderDash's own) is NEVER touched: the program took them down and relisted
    // them cheaper or salvaged them, and players lost whole fortunes. It is only reported in the check; the player decides.
    if (!r.own) continue;
    if (!reprice && !r.own) continue;
    const plain = HUB.safeToSalvage ? HUB.safeToSalvage(r.itemId) : !/[~^!@&$*%+=]/.test(String(r.itemId).split('#')[0]);
    if (!plain || HUB.bossHeld?.(g, r.itemId) || (HUB.isKept && HUB.isKept(r.itemId, g)) || seen.has(uuidOf(r.itemId))) continue;
    const cheaper = r.relist && r.relist < r.unit * 0.99 && (!r.own || r.relist >= (s.listMin ?? 1000000));
    if (!cheaper && r.verdict !== 'no') continue;
    if (!cheaper && !r.own && r.relist) continue; // a real market and already at its price: it waits its turn
    if (!(await HUB.sendInput(id, { type: 'marketCancel', id: r.id }))) break; // eslint-disable-line no-await-in-loop
    acts++; seen.set(uuidOf(r.itemId), now);
    if (!cheaper) {
      r.taken = true; done.push(r);
      if (r.own) { try { HUB.marketMiss(r.itemId); } catch { /* the rest still happens */ } }
      HUB.log.info(`acc ${id}: listings check: took down ${r.itemId} (${r.unit} G, ${r.own ? 'BinderDash' : 'the player'}): ${r.why}`);
      if (HUB.botSay) HUB.botSay('listing', `${name}: ถอน ${r.label} (${G(r.unit)} G) คืนช่อง · ${r.why}`, id);
      g.data.log('other', `🏷 ถอน ${r.label} (${G(r.unit)} G) ออกจากตลาด: ${r.why}${r.own ? ' → กลับมาย่อย' : ' → กลับเข้ากระเป๋า (ไม่มีตลาดจริงให้ตั้งใหม่)'}`);
      await HUB.sleep(600); // eslint-disable-line no-await-in-loop
      continue;
    }
    // back in the bag (the game answers with the inventory), then listed again at the market's price
    const inv = () => (g.adapter && g.adapter.inv ? g.adapter.inv.get(r.itemId) || 0 : 0);
    for (let i = 0; i < 25 && !inv(); i++) await HUB.sleep(200); // eslint-disable-line no-await-in-loop
    const res = inv() ? await HUB.gameCommand(id, 'marketList', { itemId: r.itemId, qty: r.qty || 1, unitPrice: r.relist }) : { ok: false, error: 'ของยังไม่กลับเข้ากระเป๋า' }; // eslint-disable-line no-await-in-loop
    if (res?.unsure) {
      g.data.log('other', '🏷 รอตลาดยืนยันการตั้งราคาใหม่ ' + r.label);
      break;
    }
    if (!res || !res.ok) {
      r.taken = true; done.push(r);
      HUB.log.info(`acc ${id}: reprice ${r.itemId}: taken down, relist refused (${(res && res.error) || '?'}) -> left in the bag`);
      g.data.log('other', `🏷 ถอน ${r.label} แล้วแต่ลงใหม่ไม่ได้ (${(res && res.error) || '?'}) → อยู่ในกระเป๋า`);
      break;
    }
    r.repriced = r.relist; moved.push(r);
    try { const L = HUB.bagLedger(id); L.fees += HUB.listingFee(r.relist * (r.qty || 1)); } catch { /* the ledger is a report only */ }
    HUB.log.info(`acc ${id}: repriced ${r.itemId} ${r.unit} -> ${r.relist} G (${r.own ? 'BinderDash' : 'the player'}): ${r.why}`);
    if (HUB.botSay) HUB.botSay('listing', `${name}: ตั้ง ${r.label} ใหม่ ${G(r.unit)} → ${G(r.relist)} G (ราคาที่ขายได้จริงตอนนี้) · เดิม: ${r.why}`, id);
    g.data.log('other', `🔁 ${r.label} ตั้งราคาใหม่ ${G(r.unit)} → ${G(r.relist)} G ตามตลาด (${r.why})`);
    await HUB.sleep(600); // eslint-disable-line no-await-in-loop
  }
}

// check every listing of one account; takedown: take BinderDash's own "no" listings down (autoList on)
HUB.listingCheck = async function listingCheck(id, g, { takedown = true, ask = true } = {}) {
  const m = g.myListings; if (!m || !Array.isArray(m.list)) return null;
  const now = Date.now();
  // one sell-guide ask per kind + grade nobody has a fresh answer for (any account's answer counts)
  if (ask) {
    const need = new Map();
    for (const l of m.list) if (String(l.itemId).includes('#') && !HUB.rawGuide(l.itemId)) need.set(HUB.marketKeyOf(l.itemId), l.itemId);
    for (const x of [...need.values()].slice(0, ASK_PER_RUN)) {
      await HUB.sendInput(id, { type: 'marketGuide', itemId: x }); // eslint-disable-line no-await-in-loop
      await HUB.sleep(1200); // eslint-disable-line no-await-in-loop
    }
    if (need.size) await HUB.sleep(1500);
  }
  const rows = m.list.map((l) => {
    const own = !!(HUB.isOwnListing && HUB.isOwnListing(id, l.itemId));
    const guide = HUB.rawGuide(l.itemId, 2 * 3600000);
    const label = HUB.pretty(HUB.baseOf(l.itemId)); const rarity = HUB.rarityOf(l.itemId);
    if (!guide) return { id: l.id, itemId: l.itemId, label, rarity, own, qty: l.qty, unit: Math.ceil((l.price || 0) / Math.max(1, l.qty || 1)), verdict: 'unknown', why: 'ยังไม่ได้ราคาจากตลาด (รอบหน้า)' };
    return { id: l.id, itemId: l.itemId, label, rarity, own, ...HUB.listingVerdict(l, guide, own, now) };
  });
  const s = HUB.store.data.settings;
  const done = []; const moved = [];
  if (takedown && s.autoList !== false && s.marketBot !== false && HUB.isPremium(id, g) && !g.bagBusy) {
    g.bagBusy = true; // the bag run waits: a piece on its way back to the market is not salvaged in between
    try { await fixListings(id, g, rows, s, now, done, moved); } finally { g.bagBusy = false; }
  }
  const order = { no: 0, unknown: 1, slow: 2, sell: 3 };
  rows.sort((a, b) => order[a.verdict] - order[b.verdict] || (b.unit || 0) - (a.unit || 0));
  const n = (v) => rows.filter((r) => r.verdict === v && !r.taken && !r.repriced).length;
  g.listingCheck = { at: now, rows, used: m.list.length - done.length, max: HUB.MARKET_SLOTS, sell: n('sell'), slow: n('slow'), no: n('no'), unknown: n('unknown'), taken: done.length, repriced: moved.length };
  if (done.length) HUB.notify(id, 'bag', `🏷 ${g.data.stats.name || id}: ถอนประกาศที่ขายไม่ออก ${done.length} ชิ้น (${done.map((r) => r.label).join(', ')}) คืนช่องตลาด`);
  if (moved.length) HUB.notify(id, 'bag', `🔁 ${g.data.stats.name || id}: ตั้งราคาใหม่ตามตลาด ${moved.length} ชิ้น (${moved.map((r) => `${r.label} ${G(r.unit)} → ${G(r.repriced)} G`).join(', ')})`);
  return g.listingCheck;
};

// one line per account for Telegram / the health panel
HUB.listingLine = (g) => {
  const c = g.listingCheck; if (!c) return '';
  return `ช่อง ${c.used}/${c.max} · ✅ ขายออก ${c.sell} · 🕒 ช้า ${c.slow} · ❌ ไม่ออก ${c.no}${c.unknown ? ` · ❔ ${c.unknown}` : ''}${c.taken ? ` · ถอนแล้ว ${c.taken}` : ''}${c.repriced ? ` · ตั้งราคาใหม่ ${c.repriced}` : ''}`;
};
