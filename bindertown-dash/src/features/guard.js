const HUB = require('../core/hub');

// ---------- the item guard: one verdict per gear piece, the same one the bag pipeline (bag.js) acts on ----------
// Everything happens where the character stands: nothing walks to a bank, a shop or a smith (16 Dec: the bank only filled with worthless
// gear and the trips pulled characters off their farm spot).
//   🔒 lock     only what the player put work into: refined +7 or more, Soul Seal, a Binder Star row, Masterwork, a Pact. Locked = the
//               game's own auto-sell and every sale / salvage here leave it alone. (16 Dec: the market watch list is a price feed by base
//               + grade, and "on the watch list" locked every piece of that base, any grade: every white boots_t12 for one watched Epic.)
//   🏷 list     a fresh sales guide shows a reliable high price or steady sales, or actual value for lower-grade Mini Boss/Elite gear.
//   🔨 salvage  everything else: Gold + a chance of Essence (materials) per affix row, an Inscription goes into the Codex
//   ⏳ wait     not asked on the market yet (Rare / Epic / marked / Tier 8+): asked first, then list or salvage
// Prices: `last` = the last real sale, `low` = the cheapest listing. A listing alone can be a troll ask (bow_t12 epic "1,000,000,000",
// a Rare bell at 103M while the Epic sold at 20M): a sale is the proof, a listing only a ceiling.
const TIER_JUNK = 8; // under this a Normal / Magic piece is "low"
const REFINE_LOCK = 7; // +1..+6 is cheap to redo; from +7 the refine is real work (and risk) that the player paid for
// one market answer (session-data itemPrices entry) -> { last, low, vol7, q }: the one reader every price in the program goes through
HUB.priceView = function priceView(p) {
  if (!p) return { known: false, last: 0, low: 0, vol7: 0, q: null };
  const last = p.last || (p.basis === 'last' ? p.price : 0) || 0; const low = p.low || (p.basis === 'listed' ? p.price : 0) || 0;
  return { known: last > 0 || low > 0, last, low, vol7: p.vol7 || 0, q: p.q || null };
};
HUB.gearValue = (g, id) => HUB.priceView(g.data && g.data.itemPrices ? g.data.itemPrices.get(id) : null);
// what one market answer is really worth (fair price of the real sales, else the lower of last sale / cheapest listing)
HUB.worthOf = (p) => HUB.fairPrice(HUB.priceView(p));
// what to ask on the market: the quote's ask (median of real sales with the troll sales cut, 1% under a cheaper realistic listing -
// game-adapter marketQuote). Without a quote (an old answer) the lower of the last sale and the cheapest listing: never a single high sale.
HUB.listPrice = (v) => Math.round(v.q && v.q.ask ? v.q.ask : v.last && v.low ? Math.min(v.last, v.low) : v.last || v.low || 0);
// what a piece is really worth now: the quote's fair price (median of the real sales), else the lower of last sale / cheapest listing
HUB.fairPrice = (v) => Math.round(v.q && v.q.fair ? v.q.fair : v.last && v.low ? Math.min(v.last, v.low) : v.last || v.low || 0);
HUB.priceFresh = p => {
  const at = p?.qAt ?? p?.at;
  return Number.isFinite(at) && at <= Date.now() && Date.now() - at < 30 * 60000;
};
HUB.freshSales = p => p?.q?.src === 'sales' && HUB.priceFresh(p);
HUB.noMarketValue = (g, id) => {
  const p = g.data?.itemPrices?.get(id);
  // soldAny === 0: the guide itself holds no sale at all (an older sale, 15-30 days back, is still a price - never "no market")
  return HUB.freshSales(p) && p.q.fair === 0 && p.q.ask === 0 && p.q.sold14 === 0 && p.q.soldAny === 0 &&
    !p.q.lowest && !p.low && !p.last && !p.price;
};
// Require a recent actual sale before treating nonzero market value as cheap.
HUB.cheapForSalvage = (g, id) => {
  const p = g.data?.itemPrices?.get(id);
  const limit = Math.min(1000000, HUB.store.data.settings.listMin ?? 1000000);
  return HUB.freshSales(p) && p.q.sold14 > 0 && !p.q.capped && p.q.fair > 0 &&
    Math.max(p.q.fair, p.q.ask || 0, p.last || 0) < limit && HUB.guardRules(g, id).action === 'salvage';
};
// How long a piece has been waiting on "not sure to sell yet": kept in store.data.waitSince (stats.json) as { since, seen } per account:item.
// Waiting for ever fills the bag (21 Dec, the owner). Past settings.waitMaxHours AND with the bag at its clearing level, the piece is listed once
// at the price the market takes (q.ask, never under 70% of the fair price); if it does not sell in 24 h it comes back and the old rule salvages it.
HUB.staleWait = (g, id) => {
  const s = HUB.store.data.settings; const maxH = Number(s.waitMaxHours ?? 24); const now = Date.now();
  const w = HUB.store.data.waitSince || (HUB.store.data.waitSince = {});
  const k = `${g.accId}:${id}`; const e = w[k] || (w[k] = { since: now, seen: now }); e.seen = now;
  const hours = (now - e.since) / 36e5;
  const filling = Number(g.data?.stats?.weightPct) >= (s.bagAt ?? 60);
  return { hours, maxH, expired: maxH > 0 && hours >= maxH && filling };
};
// A piece the market never answers for must not sit in the bag for ever (the bag fills, nothing can be salvaged). After waiting past
// `waitMaxHours` with the bag filling up: plain gear of a low grade (Normal / Magic / Rare, no mark, no refine) is salvaged (it pays
// materials, and a piece nobody has sold in 14 days is not worth a listing slot); anything dearer (Epic and up, Tidebound / Inscription)
// is never salvaged blind: it stays "wait" with `stuck: true` and the player is told (guardTick) and can salvage it by hand.
const BLIND_OK = new Set(['normal', 'magic', 'rare']);
HUB.staleUnknown = (g, id, ctx) => {
  const age = HUB.staleWait(g, id);
  if (!age.expired) return null;
  // a piece that really sold for a lot (last sale >= 70% of the listing floor) is never salvaged blind, however old the answer is:
  // it stays "wait" and the market is asked again
  if (ctx.valued) return { stuck: true, hours: Math.floor(age.hours), valued: ctx.valued };
  if (BLIND_OK.has(ctx.rar) && !ctx.special && !ctx.refine) {
    return { action: 'salvage', why: [`รอราคาตลาดมา ${Math.floor(age.hours)} ชม. ตลาดไม่ตอบและกระเป๋าเริ่มเต็ม → ย่อย (ชิ้นเกรดต่ำ ไม่มีของติด)`], tier: ctx.tier, price: 0, stale: true };
  }
  return { stuck: true, hours: Math.floor(age.hours) };
};
HUB.waitSweep = () => { // forget pieces not seen waiting for 3 days (sold, salvaged, or the verdict changed)
  const w = HUB.store.data.waitSince; if (!w) return; const now = Date.now(); let n = 0;
  for (const [k, e] of Object.entries(w)) if (!e || now - e.seen > 3 * 864e5) { delete w[k]; n++; }
  if (n) HUB.store.save();
};
HUB.guardRules = function guardRules(g, id) {
  const s = HUB.store.data.settings;
  const base = HUB.baseOf(id); const head = String(id).replace(/^cash:/, '').split('#')[0];
  const tier = require('../game-adapter').tierOf(base);
  const refine = +((/\+(\d+)/.exec(head.split('|')[0]) || [])[1] || 0);
  const rar = HUB.rarityOf(id); const v = HUB.gearValue(g, id);
  const G = (n) => Math.round(n).toLocaleString('en-US');
  const lockWhy = [];
  if (HUB.wantedGear?.(id, g)) lockWhy.push('ตรงกฎเก็บอุปกรณ์');
  // the marks in the id (game code, build 20261212): ^ins_* Inscription, !set_* Region Set, ~1/~2 Fine/Pristine, @ a crafter's sign
  // come with drops; &N Soul Seal, $ Binder Star row, * Masterwork, % Pact and +N refine are what the PLAYER put into a piece.
  // Locked = the game and this app never sell / list it, so only the player's own work is locked: a drop is worth what the market pays
  // (15 Dec: every Rare / Epic drop with any mark - Region Set, Fine, Inscription - was locked, the bag kept filling with locked junk).
  // Tide / Inscription drops stay safe from the game's AUTO sell by its own "always keep" chips (Tidebound kept by default).
  const core = head.split('|')[0];
  const special = HUB.isTidebound(id) || /\^/.test(core) || /!/.test(core);
  const seal = +((/&(\d+)/.exec(core) || [])[1] || 0);
  if (refine >= REFINE_LOCK) lockWhy.push(`ตีบวก ${refine > 15 ? ['I', 'II', 'III', 'IV', 'V'][Math.min(20, refine) - 16] : '+' + refine}`);
  if (seal > 0) lockWhy.push(`ผนึกวิญญาณ ${seal}`);
  if (/\$/.test(core)) lockWhy.push('ใช้ Binder Star แล้ว');
  if (/\*/.test(core)) lockWhy.push('Masterwork');
  if (/%/.test(core)) lockWhy.push('มี Pact');
  if (lockWhy.length) return { action: 'lock', why: lockWhy, tier, price: v.last || v.low || null };
  // the player said to keep this one by name ("เก็บ ..."): never sold, salvaged or listed
  if (HUB.bossHeld?.(g, id)) return { action: 'wait', why: ['เก็บของบอสหรือรอตรวจที่มาของดรอป'], tier, price: null };
  if (HUB.isKept && HUB.isKept(id, g)) return { action: 'wait', why: ['คุณสั่งเก็บไว้ (รายการเก็บ)'], tier, price: v.last || v.low || null };
  if (g.adapter?.bound?.has(id) || g.adapter?.locks?.has(id) || HUB.listingPending?.(g, id))
    return { action: 'wait', why: ['ล็อก ผูกตัว หรือรอตลาดยืนยัน'], tier, price: null };
  const listMin = s.listMin ?? 1000000;
  // Only a verified automatic return after the listing deadline qualifies.
  if (HUB.unsoldReturn?.(g.accId, id)) {
    // 2.1.9: an unsold return is salvaged only when nothing known says it is worth a listing: a piece that sold, or is listed,
    // for half the listing floor or more comes back to the bag and WAITS (the player is told) - salvaging it lost billions
    const worth = Math.max(v.q && v.q.fair ? v.q.fair : 0, v.last || 0, v.low || 0, v.q && v.q.lowest ? v.q.lowest : 0);
    if (worth >= listMin * 0.5) return { action: 'wait', why: ['ขายไม่ออกในรอบนี้ แต่มีมูลค่า ' + G(worth) + ' G ไม่ย่อยเอง: ตั้งราคาใหม่หรือเก็บไว้'], stuck: true, tier, price: worth };
    return { action: 'salvage', why: ['ลงตลาดแล้วขายไม่ออก → ย่อย'], tier, price: 0 };
  }
  const rawP = g.data && g.data.itemPrices ? g.data.itemPrices.get(id) : null;
  const bossMarket = HUB.bossMarketGear?.(g, id);
  const freshSales = HUB.freshSales(rawP);
  const q = v.q;
  if (bossMarket && !freshSales) return { action: 'wait', why: ['รอประวัติขายจริงของดรอป Mini Boss / Elite'], unknown: true, tier, price: null };
  if (freshSales && !q.capped && q.ask > 0 && q.fair > 0 && q.sold14 > 0) {
    const highValue = q.fair >= listMin && q.sold14 >= 2 && q.ask >= q.fair * 0.7;
    if (q.sure || highValue || (bossMarket && q.ask >= q.fair * 0.7)) {
      if (HUB.missedKind?.(id)) return { action: 'wait', why: ['ชนิด+เกรดนี้เพิ่งลงแล้วขายไม่ออก (พัก 7 วัน)'], tier, price: q.fair };
      const basis = q.sure ? 'ขายออกสม่ำเสมอ' : highValue ? 'ราคาขายจริงถึงเกณฑ์' : 'ดรอป Mini Boss / Elite ที่มีราคาขายจริง';
      return { action: 'list', why: [`${basis} · ตั้งขาย ${G(q.ask)} G`], tier, price: q.ask };
    }
  }
  if (bossMarket && (q?.soldAny > 0 || q?.sold14 > 0) && !q.capped) {
    return { action: 'wait', why: ['เคยขายได้ รอราคาที่เหมาะสม'], tier, price: q.fair || null };
  }
  const low = (rar === 'normal' || rar === 'magic') && tier < TIER_JUNK && !special && !refine;
  if (rawP && (!HUB.priceFresh(rawP) || (!low && !HUB.freshSales(rawP)))) {
    if (q?.src === 'sales' && !q.capped && q.sold14 > 0 && (q.fair >= listMin || q.sure)) {
      return { action: 'wait', why: ['ราคาเดิมมีมูลค่าหรือขายออกสม่ำเสมอ รอข้อมูลตลาดล่าสุด'], unknown: true, tier, price: q.fair };
    }
    const st = HUB.staleUnknown(g, id, { rar, special, refine, tier, valued: v.known && v.last >= listMin * 0.7 ? v.last : 0 });
    if (st && st.action) return st;
    return { action: 'wait', why: [st ? (st.valued ? `เคยขายได้ ${G(st.valued)} G รอข้อมูลตลาดล่าสุด ไม่ย่อยเอง (รอมา ${st.hours} ชม.)` : `รอราคาตลาดมา ${st.hours} ชม. ของแพงไม่ย่อยเอง: ตรวจแล้วกดย่อยเองหรือลงขายเอง`) : 'รอราคาตลาดล่าสุด'], unknown: true, stuck: !!st, tier, price: st && st.valued ? st.valued : null };
  }
  // one "sale" the market's own listings contradict (boots_t10 Normal: 500M once, listed at 200k): no market at all - like a listing alone
  if (q && q.capped) return { action: 'salvage', why: [`ขายจริงแค่ครั้งเดียวที่ ${G(q.saleSaid)} G ไม่ตรงกับตลาด (ชิ้นถูกสุดตั้งไว้ ${G(q.lowest || q.fair)} G ยังไม่มีคนซื้อ) = ยังไม่มีตลาดจริง`], tier, price: 0 };
  if (q && q.fair >= listMin) {
    // waited too long with the bag filling up: one listing at the price the market takes, then the old rule (salvage if it comes back)
    const age = HUB.staleWait(g, id);
    if (age.expired && q.sellable && freshSales && q.ask >= q.fair * 0.7 && !HUB.missedKind?.(id)) {
      return { action: 'list', why: [`รอมา ${Math.floor(age.hours)} ชม. กระเป๋าเริ่มเต็ม → ลงครั้งเดียวที่ราคาที่ขายได้ ${G(q.ask)} G (ราคากลาง ${G(q.fair)} G) ถ้าขายไม่ออกใน 24 ชม. จะย่อย`], tier, price: q.ask };
    }
    // worth something but it would not sell now: kept and asked again later (never salvaged, never listed at a dream price)
    const whyNot = HUB.missedKind && HUB.missedKind(id) ? 'ชนิด+เกรดนี้เพิ่งลงแล้วขายไม่ออก (พัก 7 วัน)' : q.sureWhy || q.why || (q.src !== 'sales' ? 'รอประวัติการขายทีละครั้ง' : `ต้องตั้ง ${G(q.ask)} G ถึงจะขายออก ต่ำกว่าขั้นต่ำ ${G(listMin)} G`);
    return { action: 'wait', why: [`ยังไม่ลงขาย (ไม่ชัวร์ว่าขายออก): ${whyNot} (ราคากลาง ${G(q.fair)} G)`], tier, price: q.fair };
  }
  if (!q && v.known && v.last >= listMin * 0.7) {
    // an old answer without the sales behind it: ask again (the guide), never list on one sale (1.8.3: 40,000,000 boots)
    return { action: 'wait', why: [`รอเช็คประวัติการขายก่อน (ขายล่าสุด ${G(v.last)} G)`], tier, price: HUB.fairPrice(v) };
  }
  // the rest goes to salvage, where it stands: half the shop price in Gold + a 25% chance of an Essence per affix row (materials with a
  // market price) + a 5% repair kit, and an Inscription is kept in the Smith's Codex for good (game code, build 20261212). The NPC shop
  // pays almost nothing for gear (wiki: boots_t12 115 G, robe_t10 147 G) and the bank only filled up with it.
  if (!rawP && !low) {
    const st = HUB.staleUnknown(g, id, { rar, special, refine, tier, valued: v.known && v.last >= listMin * 0.7 ? v.last : 0 });
    if (st && st.action) return st;
    return { action: 'wait', why: [st ? `ตลาดไม่ตอบมา ${st.hours} ชม. ของแพงไม่ย่อยเอง: ตรวจแล้วกดย่อยเองหรือลงขายเอง` : 'รอถามราคาตลาดก่อน'], unknown: true, stuck: !!st, tier, price: null };
  }
  if (q && q.fair) return { action: 'salvage', why: [`ราคาที่ขายได้จริง ~${G(q.fair)} G (ต่ำกว่า ${G(listMin)})`], tier, price: q.fair };
  if (q && !q.fair && (v.low || q.lowest)) return { action: 'salvage', why: [`มีแต่ราคาตั้งขาย ${G(v.low || q.lowest)} G ไม่มีใครซื้อใน ${q.src === 'sales' ? 14 : 7} วัน`], tier, price: 0 };
  if (v.known) return { action: 'salvage', why: [v.last ? `ขายจริงล่าสุด ${G(v.last)} G (ต่ำกว่า ${G(listMin)})` : `มีแต่ราคาตั้งขาย ${G(v.low)} G ยังไม่เคยขายออก`], tier, price: v.last || 0 };
  return { action: 'salvage', why: [low ? `${rar === 'normal' ? 'Normal' : 'Magic'} Tier ${tier || 'ต่ำ'}` : 'ตลาดไม่มีขาย/ไม่มีคนซื้อ'], unknown: !rawP, tier, price: null };
};
// ---------- 2.1.10: the bag policy over the rules above (the player's table: keep boss drops, salvage only the proven cheap, list only above 1M) ----------
//   1  Mini Boss / World Boss / Elite drops, any grade, any value: never sold, salvaged, listed (bossHeld, plus the Normal/Magic Mini Boss / Elite gear
//      that used to be listed)
//   2  Normal / Magic: salvaged only when the market's own FRESH answer says no price, or under 100,000 G
//   3  Rare: salvaged only when the real value is under 100,000 G AND at least 10 comparable listings sit under 100,000 G (fresh market data, a sale behind it)
//   4  listed only when BOTH the real selling value and the price to list are OVER 1,000,000 G (exactly 1,000,000 is not)
//   5  anything else (Epic and up never salvaged by the program): kept
HUB.SALVAGE_BELOW = 100000; HUB.RARE_COMPARABLES = 10;
// every AUTOMATIC decision (bag runs, automatic salvage) goes through guardPolicy; guardRules is the raw verdict it starts from
HUB.guardPolicy = function guardPolicy(g, id) {
  const r = HUB.guardRules(g, id);
  if (!r || (r.action !== 'salvage' && r.action !== 'list')) return r;
  const s = HUB.store.data.settings; const listMin = s.listMin ?? 1000000;
  const G = (n) => Math.round(n).toLocaleString('en-US');
  const hold = (why, extra = {}) => ({ action: 'wait', why: [why], tier: r.tier, price: r.price ?? null, ...extra });
  if (HUB.bossMarketGear?.(g, id)) return hold('เก็บไว้ · ดรอป Mini Boss / Elite ไม่ย่อย ไม่ขาย ไม่ลงตลาดเอง');
  const rawP = g.data && g.data.itemPrices ? g.data.itemPrices.get(id) : null;
  const q = rawP && rawP.q ? rawP.q : null;
  if (r.action === 'list') {
    const fair = q && q.fair ? q.fair : 0; const ask = r.price || 0;
    if (!(fair > listMin && ask > listMin)) return hold(`ยังไม่ลงขาย: ราคาขายจริง ${G(fair)} G และราคาที่จะลง ${G(ask)} G ต้องมากกว่า ${G(listMin)} G ทั้งคู่`, { price: fair || ask });
    return r;
  }
  const rar = HUB.rarityOf(id);
  if (rar !== 'normal' && rar !== 'magic' && rar !== 'rare') return hold('เก็บไว้ · Epic ขึ้นไปโปรแกรมไม่ย่อยเอง ถ้าจะย่อยให้เลือกเองในหน้าต่างย่อย');
  const fresh = !!(rawP && HUB.priceFresh && HUB.priceFresh(rawP));
  if (r.stale || !fresh) return hold('เก็บไว้ · รอข้อมูลตลาดสดยืนยันก่อนย่อย (ตลาดยังไม่ตอบหรือข้อมูลเก่า)', { stuck: !!r.stale, unknown: true });
  const v = HUB.gearValue(g, id);
  const value = Math.max(q && q.fair ? q.fair : 0, v.last || 0, v.low || 0, q && q.lowest ? q.lowest : 0);
  if (value >= HUB.SALVAGE_BELOW) return hold(`เก็บไว้ · มีมูลค่า ${G(value)} G (ย่อยเองเฉพาะต่ำกว่า ${G(HUB.SALVAGE_BELOW)} G)`, { price: value });
  if (rar === 'rare') {
    const sold = !!(q && q.src === 'sales' && q.fair > 0 && q.sold14 > 0);
    const cheapN = q && q.cheapN != null ? q.cheapN : -1;
    if (!sold) return hold('เก็บไว้ · Rare ต้องมีราคาขายจริงรองรับก่อนย่อย รอประวัติขายจริง');
    if (cheapN < HUB.RARE_COMPARABLES) return hold(`เก็บไว้ · Rare ตลาดมีของเทียบกันต่ำกว่า ${G(HUB.SALVAGE_BELOW)} G แค่ ${Math.max(0, cheapN)} รายการ (ต้อง ${HUB.RARE_COMPARABLES} ขึ้นไป)`, { price: value });
    return { ...r, why: [`ย่อยได้ · Rare ตลาดมี ${cheapN} รายการต่ำกว่า ${G(HUB.SALVAGE_BELOW)} G (ขายจริง ~${G(value)} G)`], price: value };
  }
  return r;
};
// the gear of one account that is not locked yet, each with its verdict
HUB.guardScan = function guardScan(g) {
  const inv = g.adapter && g.adapter.inv ? [...g.adapter.inv.keys()] : [];
  const gear = inv.filter((x) => x.includes('#'));
  const locked = gear.filter((x) => g.adapter.locks.has(x)).length;
  const items = gear.filter((x) => !g.adapter.locks.has(x)).map((x) => ({ id: x, label: `${HUB.pretty(HUB.baseOf(x))}${/\+(\d+)/.exec(String(x).split('#')[0].split('|')[0]) ? ' +' + /\+(\d+)/.exec(String(x).split('#')[0].split('|')[0])[1] : ''}`, rarity: HUB.rarityOf(x), ...HUB.guardRules(g, x) }));
  const by = { lock: 0, list: 0, salvage: 0, wait: 0 }; const rules = {};
  for (const it of items) { by[it.action]++; if (it.action === 'lock') for (const w of it.why) { const k = w.replace(/[\d,.+]+/g, 'N'); rules[k] = (rules[k] || 0) + 1; } }
  return { gear: gear.length, locked, ...by, rules, items };
};
const dayKey = () => new Date().toDateString();
HUB.guardDoneToday = function guardDoneToday(id) {
  const d = HUB.guardDone || (HUB.guardDone = {}); if (d.day !== dayKey()) { for (const k of Object.keys(d)) delete d[k]; d.day = dayKey(); }
  return d[id] || (d[id] = { locked: [], salvaged: [] });
};
// the pieces this guard locked (by the uuid after '#', which survives refines / seals), kept with the account
const uuidOf = (id) => String(id).split('#').pop();
function rememberLock(id, itemId, on) {
  const a = HUB.account(id); if (!a) return;
  const set = new Set(a.guardLocked || []); if (on) set.add(uuidOf(itemId)); else set.delete(uuidOf(itemId));
  a.guardLocked = [...set].slice(-3000); HUB.store.save();
}
// 17 Dec, the player: "never touch what is locked". BinderDash never unlocks anything, by itself or by a command: a locked piece
// stays locked until the player unlocks it in the game. (Before 1.8.5 there was a one-time clean-up of old locks, an unlock button and
// /unlock; all removed.) It only locks the pieces the player invested in, and never sells / salvages / lists a locked one.
async function guardAct(id, g, scan) {
  const s = HUB.store.data.settings; const mode = s.guardMode || 'observe';
  if (mode === 'observe') return null;
  if (HUB.atWindow(g)) { g.guardNote = 'ผู้เล่นอยู่หน้าเกม: ไม่ล็อก'; return null; }
  if (HUB.driverOf(g)) { g.guardNote = `รอ ${HUB.DRIVE_TH[HUB.driverOf(g)] || HUB.driverOf(g)}`; return null; }
  const today = HUB.guardDoneToday(id);
  const run = { locked: [], salvaged: [] };
  // 1) lock what it protects (a cap per run and per day: a bag of 300 pieces goes over several runs)
  const toLock = scan.items.filter((x) => x.action === 'lock').slice(0, Math.max(0, Math.min(s.guardLockCap ?? 30, 300 - today.locked.length)));
  for (const it of toLock) {
    if (!(g.adapter.inv && g.adapter.inv.has(it.id)) || g.adapter.locks.has(it.id)) continue;
    if (HUB.guardRules(g, it.id).action !== 'lock') continue;
    if (await HUB.sendInput(id, { type: 'lockItem', itemId: it.id, locked: true })) { run.locked.push(it.label); today.locked.push(`${it.label} (${it.why[0]})`); rememberLock(id, it.id, true); } // eslint-disable-line no-await-in-loop
    await HUB.sleep(300); // eslint-disable-line no-await-in-loop
  }
  const w = Number(g.data.stats.weightPct);
  if (run.locked.length || run.salvaged.length) {
    HUB.log.info(`acc ${id}: guard (${mode}) locked ${run.locked.length}${run.locked.length ? ' [' + run.locked.slice(0, 5).join(', ') + ']' : ''} · salvaged ${run.salvaged.length}${run.salvaged.length ? ' [' + run.salvaged.slice(0, 5).join(', ') + ']' : ''} · weight ${Number.isFinite(w) ? Math.round(w) + '%' : '?'}`);
    g.guardNote = `ล่าสุด: ล็อก ${run.locked.length}`;
    return run;
  }
  g.guardNote = 'ไม่มีอะไรต้องทำ';
  return null;
}
// every account, with the unpriced candidates asked about first (a few, like browsing the market)
HUB.guardRun = async function guardRun(askPrices = true, act = false) {
  const out = [];
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online') continue;
    if (askPrices && (!g.guardAskedAt || Date.now() - g.guardAskedAt > 30 * 60000)) {
      const todo = HUB.tradableGear(g).filter((x) => !g.data.itemPrices.has(x) && !g.adapter.locks.has(x) && HUB.guardRules(g, x).action === 'wait').slice(0, 20);
      g.guardAskedAt = Date.now();
      if (todo.length) { try { await HUB.priceGear(id, todo); } catch { /* the verdict says "no price" */ } }
    }
    let r = HUB.guardScan(g);
    if (act) { try { const done = await guardAct(id, g, r); if (done) { r = HUB.guardScan(g); r.done = done; } } catch (e) { HUB.log.warn(`acc ${id}: guard: ${e.message}`); } }
    out.push({ id, name: g.data.stats.name || (HUB.account(id) || {}).name || String(id), ...r });
    HUB.log.info(`acc ${id}: guard (${HUB.store.data.settings.guardMode || 'observe'}) gear ${r.gear}, already locked ${r.locked} · lock ${r.lock}${Object.keys(r.rules).length ? ' (' + Object.entries(r.rules).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} ${v}`).join(', ') + ')' : ''} · list ${r.list} · salvage ${r.salvage} · wait ${r.wait}`);
  }
  HUB.guardLast = { at: Date.now(), mode: HUB.store.data.settings.guardMode || 'observe', accounts: out };
  return HUB.guardLast;
};
HUB.guardTick = function guardTick() {
  if (HUB.guardBusy) return Promise.resolve();
  HUB.guardBusy = true;
  return HUB.guardRun(true, true).then((rep) => {
    // one line of numbers per run into guard-YYYYMMDD.jsonl: after a night the player can read how the verdicts went
    try {
      const d = new Date(); const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      const dir = HUB.path.join(HUB.log.dir(), 'guard'); HUB.fs.mkdirSync(dir, { recursive: true });
      HUB.fs.appendFileSync(HUB.path.join(dir, `guard-${day}.jsonl`), JSON.stringify({ t: new Date().toISOString(), accounts: rep.accounts.map((a) => ({ acc: a.id, gear: a.gear, locked: a.locked, lock: a.lock, list: a.list, salvage: a.salvage, wait: a.wait, rules: a.rules, sample: a.items.filter((x) => x.action !== 'wait').slice(0, 10).map((x) => [x.label, x.rarity, x.action, x.why[0]]) })) }) + '\n');
    } catch { /* numbers only: a failed write changes nothing */ }
    // pieces the market does not answer for that the program will not salvage blind: told to the player, once per 6 h per account
    try {
      const n = HUB.stuckNotified || (HUB.stuckNotified = {});
      for (const a of rep.accounts) {
        const stuck = a.items.filter((x) => x.stuck);
        if (!stuck.length || Date.now() - (n[a.id] || 0) < 6 * 3600000) continue;
        n[a.id] = Date.now();
        HUB.notify(a.id, 'bagStuck', `🎒 ${a.name}: ${stuck.length} ชิ้นรอราคาตลาดนานเกิน (ของแพง ไม่ย่อยเอง) เช่น ${stuck.slice(0, 3).map((x) => x.label).join(', ')} → เปิด 🔨 ย่อยของ แล้วติ๊กเองหรือลงขายเอง`);
      }
    } catch { /* a failed notice changes nothing */ }
  }).finally(() => { HUB.guardBusy = false; });
};
// the morning summary (once a day at the set hour): numbers per account and a few examples of each, as a notification / Telegram
HUB.guardDigest = function guardDigest(force = false) {
  const s = HUB.store.data.settings; if (!force && s.guardDigest === false) return null;
  const now = new Date(); const day = now.toDateString();
  if (!force && (now.getHours() < (s.guardDigestHour ?? 8) || HUB.guardDigestDay === day)) return null;
  const rep = HUB.guardLast; if (!rep || !rep.accounts.length) return null;
  HUB.guardDigestDay = day;
  const lines = rep.accounts.map((a) => {
    const ex = (act) => a.items.filter((x) => x.action === act).slice(0, 3).map((x) => `${x.label} (${x.why[0]})`).join(', ');
    const done = (HUB.guardDone || {})[a.id];
    const did = done && (done.locked.length || done.salvaged.length) ? ` · วันนี้ทำแล้ว: ล็อก ${done.locked.length}${done.locked.length ? ' [' + done.locked.slice(0, 3).join(', ') + ']' : ''} ย่อย ${done.salvaged.length}${done.salvaged.length ? ' [' + done.salvaged.slice(0, 3).join(', ') + ']' : ''}` : '';
    const g2 = HUB.games.get(a.id); const adv = g2 && g2.advice && g2.advice.length ? `\n   💡 ${g2.advice.slice(0, 3).map((x) => x.title).join(' · ')}` : '';
    if (HUB.bagLedger) HUB.bagLedger(a.id); /* rolls today over to yesterday first */ const led = HUB.store.data.bagLedger && HUB.store.data.bagLedger[`${a.id}:prev`]; const ledTxt = led && HUB.ledgerText ? `\n   📒 เมื่อวาน: ${HUB.ledgerText(led)}` : '';
    return `${a.name}${did}${ledTxt}\n   ของ ${a.gear} ชิ้น · 🔒 ล็อก ${a.lock}${ex('lock') ? ' [' + ex('lock') + ']' : ''} · 🏷 ลงตลาด ${a.list}${ex('list') ? ' [' + ex('list') + ']' : ''} · 🔨 แยกชิ้น ${a.salvage} · ⏳ รอราคา ${a.wait}${adv}`;
  });
  const mode = s.guardMode || 'observe';
  const text = `🛡 สรุปของในกระเป๋า (${mode === 'observe' ? 'โหมดสังเกตการณ์: ยังไม่ล็อก' : 'ล็อกของที่ลงทุนแล้วให้'} · ขายขยะ/แยกชิ้น/ลงตลาด ทำตรงที่ยืนเมื่อกระเป๋าหนัก)\n${lines.join('\n')}`.slice(0, 1800);
  if (HUB.guardDone) for (const k of Object.keys(HUB.guardDone)) if (k !== 'day') HUB.guardDone[k] = { locked: [], salvaged: [] }; // the next summary counts from here
  HUB.notify(null, 'guard', text);
  return text;
};
