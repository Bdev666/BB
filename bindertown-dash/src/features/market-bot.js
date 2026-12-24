const HUB = require('../core/hub');

// ---------- the market bot: ONE place that asks the central market, for every account ----------
// 16 Dec, the player: "a bot inside the program that checks the market so it does not load the game, and lists the expensive pieces
// itself so nothing gets messy". Game code (build 20261216): the market keeps its sales history per KIND + GRADE (base id + colour), not
// per piece - every Epic ring_t10 in every bag has the same price history. So:
//   1) one answer serves every piece of that kind + grade in every account's bag (no second ask for the same thing)
//   2) an ask for a kind + grade answered in the last 5 minutes (or already on its way) is not sent again
//   3) every 2 minutes the bot looks through all bags and asks a few unpriced kinds (like a person browsing the market window)
//   4) a piece the guard says 'list' (sold for real, again and again, at listMin+) is listed right away by its account (Premium,
//      "ลงตลาด" on) - not only when the bag gets heavy. Same rule, same price, one chance (bag.js listGear).
// Locked, bound, marked or invested pieces are never asked about by the bot and never listed (bag.js safeToSalvage).

const FRESH_MS = 5 * 60000;   // an answer this young is used as it is
const FLIGHT_MS = 4000;       // an ask on its way (the market answers in ~1 s): the answer will come, do not ask again
const ASK_PER_TICK = 4;       // kinds asked per bot round when the market is slow to answer (each ask = the board + the sell guide, like opening one item)
const ASK_BACKLOG_MAX = 12;   // kinds asked per round while the market answers well and many kinds wait: a full bag is priced in 1-2 rounds, not 8
// The gap between asks (1.5 s) is unchanged: the market sees the same pace, only for longer. If it starts skipping asks (less than half of
// the kinds asked in the last 4 minutes were answered) the round shrinks back to ASK_PER_TICK.
const askBudget = (backlog) => {
  const now = Date.now(); let asked = 0; let answered = 0;
  for (const k of kinds.values()) if (k.askedAt && now - k.askedAt < 4 * 60000 && now - k.askedAt > 8000) { asked++; if (k.at && k.at >= k.askedAt) answered++; }
  const slow = asked >= 3 && answered < asked / 2;
  stats.slow = slow;
  return slow ? ASK_PER_TICK : Math.max(ASK_PER_TICK, Math.min(ASK_BACKLOG_MAX, backlog));
};
const LIST_EVERY_MS = 5 * 60000; // listing at most every 5 minutes per account

const kinds = new Map(); // kind + grade -> { guide: last sell-guide answer, at, askedAt }
const stats = { asked: 0, served: 0, shared: 0, listed: 0, since: Date.now(), lastAt: 0 };
const events = []; // what the bot did, newest last (the 🤖 panel)
const event = (text) => { events.push({ at: Date.now(), text }); if (HUB.botSay) HUB.botSay('market', text); if (events.length > 30) events.shift(); };
HUB.marketBotStats = () => ({ ...stats, kinds: kinds.size, events: events.slice(-15) });

// the market's own key for a piece: base id + grade ("ring_t10|epic"); the grade comes from the piece's affix rows (rarityOf)
HUB.marketKeyOf = (id) => `${HUB.baseOf(id)}|${HUB.rarityOf(id)}`;
const isPiece = (id) => String(id).includes('#');

// every market answer passes here (main.js): a sell-guide answer for a real bag piece (its exact id, so its grade is certain) is kept
// for its kind + grade and copied to every other piece of that kind + grade in every bag
HUB.marketShare = function marketShare(ev) {
  if (!ev || !ev.id || !isPiece(ev.id) || !ev.q || ev.q.src !== 'sales') return 0;
  const key = HUB.marketKeyOf(ev.id);
  const k = kinds.get(key) || {}; k.guide = ev; k.at = Date.now(); kinds.set(key, k);
  if (kinds.size > 500) kinds.delete(kinds.keys().next().value);
  let n = 0;
  for (const [, g] of HUB.games) {
    if (!g.adapter || !g.adapter.inv || !g.data) continue;
    for (const x of g.adapter.inv.keys()) if (x !== ev.id && isPiece(x) && HUB.marketKeyOf(x) === key) { g.data.ingest({ ...ev, id: x }); n++; }
  }
  stats.shared += n;
  return n;
};

// before an ask goes out (commands.js requestPrice): true = no need to send it.
// A fresh answer for the kind + grade is given to the piece at once; an ask already on its way will be shared when it lands.
HUB.marketServe = function marketServe(itemId) {
  if (!isPiece(itemId)) return false;
  const key = HUB.marketKeyOf(itemId); const k = kinds.get(key); const now = Date.now();
  if (k && k.guide && now - k.at < FRESH_MS) {
    for (const [, g] of HUB.games) if (g.data) g.data.ingest({ ...k.guide, id: itemId });
    stats.served++;
    return true;
  }
  if (k && k.askedAt && now - k.askedAt < FLIGHT_MS) { stats.served++; return true; }
  kinds.set(key, { ...(k || {}), askedAt: now });
  stats.asked++;
  return false;
};

const online = (g) => g && g.inGame && !g.demo && g.status === 'online' && !(g.data.stats && g.data.stats.dead);
const fresh = (g, x) => { const p = g.data.itemPrices.get(x); return HUB.freshSales(p); };

// one round: ask a few unpriced kinds, then let each account list what really sells
HUB.marketBotTick = async function marketBotTick() {
  const s = HUB.store.data.settings;
  if (s.marketBot === false) return;
  const accs = HUB.openGames().filter(([, g]) => online(g));
  if (!accs.length) return;
  stats.lastAt = Date.now();
  // 1) what no account has a fresh price for: one piece per kind + grade, from whichever bag holds it
  const want = new Map();
  for (const [id, g] of accs) {
    for (const x of HUB.tradableGear(g)) {
      if (!HUB.safeToSalvage(x) || fresh(g, x)) continue;
      const key = HUB.marketKeyOf(x); if (!want.has(key)) want.set(key, [id, x]);
    }
  }
  // Missing replies for early inventory slots must not starve the remaining kinds.
  const todo = [...want.entries()]
    .sort(([a], [b]) => (kinds.get(a)?.askedAt || 0) - (kinds.get(b)?.askedAt || 0))
    .slice(0, askBudget(want.size)).map(([, request]) => request);
  for (const [id, x] of todo) {
    await HUB.requestPrice(id, x, true); // eslint-disable-line no-await-in-loop
    await HUB.sleep(1500); // eslint-disable-line no-await-in-loop
  }
  if (todo.length) { event(`ถามราคา ${todo.length} แบบ: ${todo.map(([, x]) => `${HUB.pretty ? HUB.pretty(HUB.baseOf(x)) : HUB.baseOf(x)} (${HUB.rarityOf(x)})`).join(', ')}`); await HUB.sleep(2500); }
  // 2) list what really sells, now (not only when the bag is heavy)
  if (s.autoList === false) return;
  for (const [id, g] of accs) {
    if (g.bagBusy || (g.botListAt && Date.now() - g.botListAt < LIST_EVERY_MS)) continue;
    if (!HUB.isPremium(id, g)) continue;
    if (HUB.inEvent(g) || HUB.atWindow(g)) continue; // a world boss / raid, or the player is at the game window
    if (!HUB.listCandidates(g).some((c) => fresh(g, c.id))) continue;
    g.botListAt = Date.now();
    const r = await HUB.listNow(id).catch((e) => ({ ok: false, error: e.message })); // eslint-disable-line no-await-in-loop
    if (r && r.listed && r.listed.length) {
      stats.listed += r.listed.length;
      event(`${g.data.stats.name || id}: ลงขาย ${r.listed.length} ชิ้น · ${r.listed.join(' · ')} G`);
      HUB.notify(id, 'bag', `🏷 บอทตลาดลงขาย ${r.listed.length} ชิ้น: ${r.listed.join(' · ')} G`);
    }
  }
};
