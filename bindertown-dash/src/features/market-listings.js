const HUB = require('../core/hub');
const blockedWhy = require('./item-protection');

// ---------- central-market listings that take a while to appear ----------
// While the market is processing a unique piece, it cannot safely be sold or salvaged again.
HUB.listingPending = (g, item) => !!g?.pending?.some(p => p.itemId === item && p.state === 'waiting');
HUB.LISTING_DELAY_MS = 5 * 60 * 1000;
// A 'waiting' piece with no market answer stays held (no reply is not a refusal) but is let go after 24 h: a piece still in the bag never reached the
// market, so it is 'failed' (free again); otherwise it is 'notSeen'. Past 1 h the market is asked every 10 minutes, not every 50 seconds.
HUB.LISTING_WAIT_MAX_MS = 24 * 3600000;
HUB.addPending = function addPending(g, itemId, qty, unit, confirmed) {
  g.pending = g.pending.filter((p) => p.itemId !== itemId);
  g.pending.push({ itemId, name: HUB.pretty(HUB.baseOf(itemId)), rarity: HUB.rarityOf(itemId), qty, unit, at: Date.now(), confirmed, state: 'waiting' });
};
// the board is the whole board only when its pages are all there (ev.ids lists the others' ids): never clean up from a partial page
const complete0 = (list, ev) => !Array.isArray(ev.ids) || ev.ids.every((key) => list.some((m) => m.id === key));
HUB.onMyListings = function onMyListings(id, list, ev = {}) {
  const g = HUB.rt(id);
  const wasFull = g.myListings && g.myListings.list && g.myListings.list.length >= 40;
  g.myListings = { list, at: Date.now(), pending: ev.pending || 0, soldToday: ev.soldToday || 0 };
  if (wasFull && list.length < 40 && HUB.bagKick) HUB.bagKick(id, g); // a market slot opened: list what waits
  // 2.1.9: a piece BinderDash listed once that is now in the bag and on no listing is no longer BinderDash's own. Without this, a piece that
  // came back and was then listed by the player by hand was taken for BinderDash's own and was taken down and salvaged after 24 h.
  try {
    const acc = HUB.account(id); const inv = g.adapter && g.adapter.inv;
    if (acc && Array.isArray(acc.bdListed) && acc.bdListed.length && inv && complete0(list, ev)) {
      const onBoard = new Set(list.map((m) => String(m.itemId).split('#').pop()));
      const home = new Set([...inv.keys()].map((k) => String(k).split('#').pop()));
      const keep = acc.bdListed.filter((u) => onBoard.has(u) || !home.has(u));
      if (keep.length !== acc.bdListed.length) { acc.bdListed = keep; HUB.store.save(); }
    }
  } catch (e) { HUB.log.warn('own listings cleanup: ' + e.message); }
  // Some board pages carry only the IDs of our other listings.
  const visible = new Set(list.filter(m => m.itemId).map(m => m.id));
  const complete = Array.isArray(ev.ids) && ev.ids.every(key => visible.has(key));
  for (const p of g.pending) {
    const match = list.find(m => m.itemId === p.itemId && m.qty === p.qty && m.price === p.unit * p.qty);
    if (match) {
      p.state = 'listed';
      if (p.autoListing && match.at >= p.at - 60000 && g.adapter.inv && !g.adapter.inv.has(p.itemId)) {
        p.autoListing = false;
        HUB.recordBagListing(id, g, p.itemId, p.qty, p.unit);
      }
    }
    else if (complete && Date.now() - p.at > HUB.LISTING_DELAY_MS + 60 * 1000 && p.state === 'waiting') p.state = p.confirmed || !(g.adapter.inv && g.adapter.inv.get(p.itemId)) ? 'notSeen' : 'failed';
  }
};
// once the market's delay is over, look at "my listings" for each account with listings waiting
HUB.marketTick = function marketTick() {
  for (const [id, g] of HUB.games) {
    if (g.status !== 'online') continue;
    for (const p of g.pending) {
      if (p.state === 'waiting' && Date.now() - p.at > HUB.LISTING_WAIT_MAX_MS) p.state = p.confirmed || !(g.adapter.inv && g.adapter.inv.get(p.itemId)) ? 'notSeen' : 'failed';
    }
    g.pending = g.pending.filter(p => p.state === 'waiting' || Date.now() - p.at < (p.state === 'listed' ? 15 : 60) * 60000);
    const due = g.pending.some((p) => p.state === 'waiting' && Date.now() - p.at > HUB.LISTING_DELAY_MS);
    const slow = g.pending.some((p) => p.state === 'waiting' && Date.now() - p.at > 3600000);
    if (due && (!g.myListings || Date.now() - g.myListings.at > (slow ? 10 * 60 * 1000 : 50 * 1000))) HUB.sendInput(id, { ...HUB.MARKET_FILTER, type: 'marketQuery', sort: 'def', off: 0 });
    // bag pieces without a price: asked by the market bot (market-bot.js), one ask per kind + grade for all accounts
  }
};

HUB.tradableGear = function tradableGear(g) {
  return g.adapter.inv ? [...g.adapter.inv.keys()].filter((x) => x.includes('#') && !g.adapter.locks.has(x) && !HUB.bossHeld?.(g, x) && !g.adapter.bound.has(x)) : [];
};

// gear the program may ever salvage, of the chosen grades: unlocked, in the bag and plain (bag.js safeToSalvage: no Inscription, Region
// Set, Fine/Pristine, sign, refine, seal, Star, Masterwork, Pact, never Tidebound). Which of these really go is the guard's one verdict.
HUB.isTidebound = (id) => /_tide$/.test(HUB.baseOf(id));
HUB.salvageable = function salvageable(g, rarities) {
  const want = new Set(Array.isArray(rarities) ? rarities : ['normal', 'magic']); // an empty list = no grade chosen = nothing
  return g.adapter.inv ? [...g.adapter.inv.keys()].filter((x) => x.includes('#') && want.has(HUB.rarityOf(x)) && !blockedWhy(g, x)) : [];
};
// the one salvage rule for every button, command and the bag run: what the guard says 'salvage' (bag.js / guard.js)
HUB.salvageVerdict = function salvageVerdict(g, id) {
  const why = blockedWhy(g, id);
  if (why) return { salvage: false, why };
  const v = HUB.guardRules(g, id);
  // manual: the rule says "wait" only because the price is missing / the piece would not sell for sure: the player may still choose to
  // salvage it by hand (never for a piece that is locked, bound, kept by name, held for a boss or waiting for the market)
  const hard = v.action !== 'wait' || HUB.bossHeld?.(g, id) || (HUB.isKept && HUB.isKept(id, g)) || g.adapter?.bound?.has(id) || g.adapter?.locks?.has(id) || HUB.listingPending?.(g, id);
  return { salvage: v.action === 'salvage', action: v.action, why: (v.why || []).join(' · '), price: v.price || 0, manual: !hard };
};
// salvage plan for one account (the player chose the grades): never waits for the market. Normal / Magic go unless a price on hand
// says it sells; higher grades only when the rule says salvage. The confirm step lists every piece.
HUB.salvagePlan = async function salvagePlan(id, rarities) {
  const g = HUB.rt(id); const all = HUB.salvageable(g, rarities);
  const ok = all.filter((x) => {
    const v = HUB.salvageVerdict(g, x);
    return v.salvage || (['normal', 'magic'].includes(HUB.rarityOf(x)) && v.action !== 'list');
  });
  return { all, ok, kept: all.length - ok.length };
};
// ask the market about gear in the bag that has no recent price, then wait for the answers
HUB.priceGear = async function priceGear(id, ids) {
  const g = HUB.rt(id);
  const todo = ids.filter((x) => !g.adapter.bound.has(x) && !HUB.freshSales(g.data.itemPrices.get(x)));
  // ask, wait, and ask again for the pieces the market did not answer (it can skip quick repeated asks)
  const t0 = Date.now();
  let missing = todo;
  for (let round = 0; round < 3 && missing.length; round++) {
    for (const x of missing) { await HUB.requestPrice(id, x, true); await HUB.sleep(round ? 800 : 450); } // eslint-disable-line no-await-in-loop
    // wait for the answers, but only as long as they take (up to 2.5 s): the asks above are spaced the same as before, so the market sees no more
    const unanswered = () => missing.filter((x) => !g.data.itemPrices.has(x) || g.data.itemPrices.get(x).at < t0 - 5 * 60000); // shared by the market bot within 5 min = answered
    for (let waited = 0; waited < 2500 && unanswered().length; waited += 150) await HUB.sleep(150); // eslint-disable-line no-await-in-loop
    missing = unanswered();
  }
  HUB.selftest.count(id, 'priceAsked', todo.length); HUB.selftest.count(id, 'priceMissed', missing.length);
  if (HUB.perf && todo.length) HUB.perf.marketAsk('priceGear', Date.now() - t0, todo.length, missing.length);
  if (todo.length) g.sysPrice = { asked: todo.length, answered: todo.length - missing.length, at: Date.now() }; // for the health panel
  if (missing.length) HUB.log.info(`acc ${id}: market gave no price for ${missing.length} piece(s) after 3 tries`);
  return todo.length;
};

// AUTO / sleep straight from the game page: the once-a-second snapshot can be a beat behind
HUB.liveUi = async function liveUi(id) {
  const g = HUB.rt(id);
  try {
    return await g.win.webContents.executeJavaScript(`({ auto: document.body.classList.contains('auto-on'), sleeping: document.body.classList.contains('sleeping'), mode: document.body.dataset.automode || '' })`, true);
  } catch { return { auto: g.data.stats.auto, sleeping: g.data.stats.sleeping }; }
};
