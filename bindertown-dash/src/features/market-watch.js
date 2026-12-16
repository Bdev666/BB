const HUB = require('../core/hub');

// ---------- real-time market watch: items followed on the central market, refreshed in the background ----------
// One online account asks the market about one watched item every few seconds (like browsing the board).
// A watched item is "base id + grade": gear grade comes from how many affixes the asked id carries
// (the server counts them: 1-2 = Magic, 3 = Rare, 4 = Epic), stackables and cards are asked as they are.
HUB.GRADE_SUFFIX = { normal: '', magic: '|str:1:1', rare: '|str:1:1,agi:1:1,vit:1:1', epic: '|str:1:1,agi:1:1,vit:1:1,int:1:1' };
HUB.marketLive = new Map(); // key -> latest view
HUB.mwLastAsk = 0;
HUB.mwList = () => HUB.store.data.marketWatch || (HUB.store.data.marketWatch = []);
HUB.mwHist = () => HUB.store.data.marketHist || (HUB.store.data.marketHist = {});
HUB.marketWatchSeen = function marketWatchSeen(ev) {
  const watch = HUB.mwList(); if (!watch.length) return;
  const hit = watch.filter((w) => w.key === ev.key || w.itemId === ev.id); if (!hit.length) return;
  const now = Date.now();
  for (const w of hit) {
    if (!w.key && ev.key) w.key = ev.key;
    const k = w.key || w.itemId;
    const prev = HUB.marketLive.get(k);
    // fair / ask: the quote (game-adapter marketQuote: median of the real sales, troll sales cut) - the same price the bag run lists at
    const q = ev.q || null;
    const view = { low: ev.low != null ? ev.low : ev.price != null && ev.basis === 'listed' ? ev.price : 0, last: ev.last || 0, stock: ev.stock != null ? ev.stock : prev ? prev.stock : 0, vol7: ev.vol7 != null ? ev.vol7 : prev ? prev.vol7 : 0, fair: q && q.fair ? Math.round(q.fair) : prev && !q ? prev.fair : 0, ask: q && q.ask ? Math.round(q.ask) : prev && !q ? prev.ask : 0, sellable: q ? !!q.sellable : !!(prev && prev.sellable), at: now, prevLow: prev ? prev.low : null, prevLast: prev ? prev.last : null };
    HUB.marketLive.set(k, view);
    w.at = now;
    const h = HUB.mwHist(); const list = h[k] || (h[k] = []);
    const lastPt = list[list.length - 1];
    if (!lastPt || now - lastPt[0] > 60000 || lastPt[1] !== view.low || lastPt[2] !== view.last) { list.push([now, view.low, view.last, view.stock, view.vol7]); if (list.length > 500) list.splice(0, list.length - 500); }
    // alerts: lowest listing at or under "below", or at or over "above" (once per crossing)
    // alerts: "below" = something can be bought that cheap now (lowest listing); "above" = it really sells that high (the quote's fair
    // price, else the last sale) - one troll listing or one odd sale never fires an alert
    const buy = view.low || 0; const worth = view.fair || view.last || 0;
    if (w.below && buy && buy <= w.below && !w.belowSent) { w.belowSent = true; HUB.notify(null, 'marketWatch', `📉 ${w.name}: ตลาดกลางถูกสุด ${Math.round(buy).toLocaleString('en-US')} G (≤ ${Math.round(w.below).toLocaleString('en-US')})`); }
    if (w.below && buy > w.below) w.belowSent = false;
    if (w.above && worth && worth >= w.above && !w.aboveSent) { w.aboveSent = true; HUB.notify(null, 'marketWatch', `📈 ${w.name}: ราคาที่ขายได้จริง ${Math.round(worth).toLocaleString('en-US')} G (≥ ${Math.round(w.above).toLocaleString('en-US')})`); }
    if (w.above && worth < w.above) w.aboveSent = false;
  }
  HUB.store.save();
  HUB.pushState();
};
HUB.marketWatchTick = function marketWatchTick() {
  const watch = HUB.mwList(); if (!watch.length) return;
  const every = Math.max(1, Number(HUB.store.data.settings.marketWatchMin) || 2) * 60000;
  if (Date.now() - HUB.mwLastAsk < 3000) return;
  const acc = HUB.openGames().find(([, g]) => g.inGame && g.status === 'online' && !g.demo);
  if (!acc) return;
  const due = watch.filter((w) => !w.at || Date.now() - w.at >= every).sort((a, b) => (a.at || 0) - (b.at || 0))[0];
  if (!due) return;
  HUB.mwLastAsk = Date.now();
  if (!due.at) due.at = 0;
  due.askedAt = Date.now();
  HUB.requestPrice(acc[0], due.itemId, true);
};
HUB.mwSearch = function mwSearch(q) {
  const N = require('../game-names');
  const t = String(q || '').trim().toLowerCase(); if (t.length < 2) return [];
  const out = [];
  for (const [id, name] of Object.entries(N.items)) {
    if (id.startsWith('cash') || id.startsWith('drop_')) continue;
    if (id.toLowerCase().includes(t) || String(name).toLowerCase().includes(t)) out.push({ id, name });
    if (out.length >= 30) break;
  }
  return out;
};
