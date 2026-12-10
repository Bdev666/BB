const HUB = require('../core/hub');

// ---------- the item guard: one verdict per gear piece, the same one the bag pipeline acts on ----------
// A log (29 Nov - 5 Dec, observe mode): it "would lock" 48 / 63 / 118 pieces of 98 / 107 / 145 and salvage 0, every night. Its rules
// locked any Tier 10+ piece and anything that sold often, which is everything these characters pick up, and a locked piece is one the
// game will not sell or list: the bag could only fill. The verdicts now follow what a piece is worth on the market:
//   🔒 lock    the pieces to keep for good: Tidebound / sealed / inscribed / marked at Rare or Epic (the game's own rule since 10 Dec), refined, on the market watch list, and Epic with no
//              price at all (a new boss drop looks like that). Locked = the game's own auto-sell and every sale here leave it alone.
//   🏷 list    worth listMin (1M) or more: the central market at that price (Premium; otherwise it goes to the bank)
//   💸 sell    a real sale (not just an ask) under sellBelow (100k): the NPC shop for Gold
//   🏦 bank    everything in between, and what has no price yet
//   🔨 salvage only Normal / Magic under Tier 8 with no price (the full mode, when the bag is heavy)
// Prices: `last` = the last real sale, `low` = the cheapest listing. A listing alone can be a troll ask (bow_t12 epic "1,000,000,000",
// a Rare bell at 103M while the Epic sold at 20M): a sale is the proof, a listing only a ceiling.
const TIER_JUNK = 8; // under this a Normal / Magic piece is "low"
HUB.gearValue = function gearValue(g, id) {
  const p = g.data && g.data.itemPrices ? g.data.itemPrices.get(id) : null;
  if (!p) return { known: false, last: 0, low: 0, vol7: 0 };
  const last = p.last || (p.basis === 'last' ? p.price : 0) || 0; const low = p.low || (p.basis === 'listed' ? p.price : 0) || 0;
  return { known: last > 0 || low > 0, last, low, vol7: p.vol7 || 0 };
};
// what to ask on the market: the cheapest listing, kept between 70% and 2x the last sale (an undercut war or a troll ask)
HUB.listPrice = (v) => Math.round(v.last && v.low ? Math.max(v.last * 0.7, Math.min(v.low, v.last * 2)) : v.last || v.low || 0);
HUB.guardRules = function guardRules(g, id) {
  const s = HUB.store.data.settings;
  const base = HUB.baseOf(id); const head = String(id).replace(/^cash:/, '').split('#')[0];
  const tier = +((/_t(\d+)/.exec(base) || [])[1] || 0);
  const refine = +((/\+(\d+)/.exec(head.split('|')[0]) || [])[1] || 0);
  const rar = HUB.rarityOf(id); const v = HUB.gearValue(g, id);
  const G = (n) => Math.round(n).toLocaleString('en-US');
  const lockWhy = [];
  // the game's own auto-sell since the 10 Dec hotfixes (20261209-223136 / -232849): Tide and Inscription pieces are kept at Rare / Epic,
  // white / green / blue ones are sold like any other piece. Here the same: Rare / Epic locked, the rest go by their market price
  const high = rar === 'rare' || rar === 'epic';
  const special = HUB.isTidebound(id) || /[*@^~$&!%]/.test(head);
  if (high && HUB.isTidebound(id)) lockWhy.push(`Tidebound ${rar === 'epic' ? 'Epic' : 'Rare'}`);
  if (high && /[*@^~$&!%]/.test(head)) lockWhy.push('ผนึก/Inscription/มีเครื่องหมายพิเศษ');
  if (refine > 0) lockWhy.push(`ตีบวก +${refine}`);
  const watch = (HUB.mwList ? HUB.mwList() : []).some((w) => w.itemId === id || (w.itemId && HUB.baseOf(w.itemId) === base));
  if (watch) lockWhy.push('อยู่ในรายการเฝ้าตลาด');
  if (!v.known && rar === 'epic') lockWhy.push('Epic ยังไม่มีราคาตลาด');
  if (lockWhy.length) return { action: 'lock', why: lockWhy, tier, price: v.last || v.low || null };
  const listMin = s.listMin ?? 1000000; const sellBelow = s.sellBelow ?? 100000;
  if (v.known) {
    const price = HUB.listPrice(v);
    // listed only with a real sale behind it (an ask alone - 200M for a T10 Rare in the log - would sit on the market unsold for 3 days)
    if (price >= listMin && v.last >= listMin * 0.7) return s.autoList === false ? { action: 'bank', why: [`ราคาตลาด ~${G(price)} G (ปิดการลงตลาดไว้)`], tier, price } : { action: 'list', why: [`ขายจริงล่าสุด ${G(v.last)} G · ตั้งขาย ~${G(price)} G`], tier, price };
    if (v.last > 0 && v.last < sellBelow && (!v.low || v.low < sellBelow * 3)) return s.autoSell === false ? { action: 'bank', why: [`ขายจริงล่าสุด ${G(v.last)} G (ปิดการขาย NPC ไว้)`], tier, price: v.last } : { action: 'sell', why: [`ขายจริงล่าสุด ${G(v.last)} G${v.low ? ` · ตั้งขายถูกสุด ${G(v.low)} G` : ''}`], tier, price: v.last };
    return { action: 'bank', why: [v.last ? `ขายจริงล่าสุด ${G(v.last)} G` : `มีแต่ราคาตั้งขาย ${G(v.low)} G (ยังไม่เคยขายออก)`], tier, price: v.last || v.low };
  }
  if (special) return { action: 'bank', why: [`${HUB.isTidebound(id) ? 'Tide' : 'Inscription'} ${rar === 'magic' ? 'Magic' : 'Normal'} ยังไม่มีราคาตลาด`], unknown: true, tier, price: null }; // never salvaged unpriced
  if ((rar === 'normal' || rar === 'magic') && tier < TIER_JUNK) return { action: 'salvage', why: [`${rar === 'normal' ? 'Normal' : 'Magic'} Tier ${tier || 'ต่ำ'} ไม่มีราคา`], unknown: true, tier, price: null };
  return { action: 'bank', why: ['ยังไม่มีราคาตลาด'], unknown: true, tier, price: null };
};
// the gear of one account that is not locked yet, each with its verdict
HUB.guardScan = function guardScan(g) {
  const inv = g.adapter && g.adapter.inv ? [...g.adapter.inv.keys()] : [];
  const gear = inv.filter((x) => x.includes('#'));
  const locked = gear.filter((x) => g.adapter.locks.has(x)).length;
  const items = gear.filter((x) => !g.adapter.locks.has(x)).map((x) => ({ id: x, label: `${HUB.pretty(HUB.baseOf(x))}${/\+(\d+)/.exec(String(x).split('#')[0].split('|')[0]) ? ' +' + /\+(\d+)/.exec(String(x).split('#')[0].split('|')[0])[1] : ''}`, rarity: HUB.rarityOf(x), ...HUB.guardRules(g, x) }));
  const by = { lock: 0, list: 0, sell: 0, bank: 0, salvage: 0 }; let unknownSalvage = 0; const rules = {};
  for (const it of items) { by[it.action]++; if (it.unknown) unknownSalvage++; if (it.action === 'lock') for (const w of it.why) { const k = w.replace(/[\d,.+]+/g, 'N'); rules[k] = (rules[k] || 0) + 1; } }
  return { gear: gear.length, locked, ...by, unknownSalvage, rules, items };
};
const dayKey = () => new Date().toDateString();
HUB.guardDoneToday = function guardDoneToday(id) {
  const d = HUB.guardDone || (HUB.guardDone = {}); if (d.day !== dayKey()) { for (const k of Object.keys(d)) delete d[k]; d.day = dayKey(); }
  return d[id] || (d[id] = { locked: [], salvaged: [] });
};
async function guardAct(id, g, scan) {
  const s = HUB.store.data.settings; const mode = s.guardMode || 'observe';
  if (mode === 'observe') return null;
  if (g.win && !g.win.isDestroyed() && g.win.isFocused()) { g.guardNote = 'ผู้เล่นอยู่หน้าเกม: ไม่ล็อก/ย่อย'; return null; }
  if (HUB.driverOf(g)) { g.guardNote = `รอ ${HUB.DRIVE_TH[HUB.driverOf(g)] || HUB.driverOf(g)}`; return null; }
  const today = HUB.guardDoneToday(id); const run = { locked: [], salvaged: [] };
  // 1) lock what it protects (a cap per run and per day: a bag of 300 pieces goes over several runs)
  const toLock = scan.items.filter((x) => x.action === 'lock').slice(0, Math.max(0, Math.min(s.guardLockCap ?? 30, 300 - today.locked.length)));
  for (const it of toLock) {
    if (!(g.adapter.inv && g.adapter.inv.has(it.id)) || g.adapter.locks.has(it.id)) continue;
    if (await HUB.sendInput(id, { type: 'lockItem', itemId: it.id, locked: true })) { run.locked.push(it.label); today.locked.push(`${it.label} (${it.why[0]})`); } // eslint-disable-line no-await-in-loop
    await HUB.sleep(300); // eslint-disable-line no-await-in-loop
  }
  // 2) full mode, bag heavy: salvage proven junk, known low prices first, then the unpriced low-Tier ones; never when the market has not
  //    answered this account for an hour (then "no price" may just mean "no answer")
  const w = Number(g.data.stats.weightPct);
  if (mode === 'full' && Number.isFinite(w) && w >= (s.guardSalvageAt ?? 90)) {
    const marketOk = [...g.data.itemPrices.values()].some((p) => p && p.at && Date.now() - p.at < 60 * 60000);
    if (toLock.length) await HUB.sleep(2500); // the bag answer with the new locks first
    const junk = scan.items.filter((x) => x.action === 'salvage' && (marketOk || !x.unknown)).sort((a, b) => ((a.unknown ? 1 : 0) - (b.unknown ? 1 : 0)) || ((a.price || 0) - (b.price || 0)));
    const cap = Math.max(0, Math.min(s.guardSalvageCap ?? 40, 400 - today.salvaged.length));
    for (let i = 0; i < junk.length && run.salvaged.length < cap; i += 10) {
      const batch = junk.slice(i, i + 10).filter((x) => g.adapter.inv && g.adapter.inv.has(x.id) && !g.adapter.locks.has(x.id) && HUB.guardRules(g, x.id).action === 'salvage').slice(0, cap - run.salvaged.length);
      if (!batch.length) continue;
      const r = await HUB.gameCommand(id, 'salvage', { itemIds: batch.map((x) => x.id) }); // eslint-disable-line no-await-in-loop
      if (!r || !r.ok) break;
      for (const x of batch) { run.salvaged.push(x.label); today.salvaged.push(`${x.label} (${x.why[0]})`); }
      await HUB.sleep(3000); // eslint-disable-line no-await-in-loop
      if (Number(g.data.stats.weightPct) < (s.guardSalvageTo ?? 75)) break;
    }
  }
  if (run.locked.length || run.salvaged.length) {
    HUB.log.info(`acc ${id}: guard (${mode}) locked ${run.locked.length}${run.locked.length ? ' [' + run.locked.slice(0, 5).join(', ') + ']' : ''} · salvaged ${run.salvaged.length}${run.salvaged.length ? ' [' + run.salvaged.slice(0, 5).join(', ') + ']' : ''} · weight ${Number.isFinite(w) ? Math.round(w) + '%' : '?'}`);
    g.guardNote = `ล่าสุด: ล็อก ${run.locked.length} · ย่อย ${run.salvaged.length}`;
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
    if (askPrices && (!g.guardAskedAt || Date.now() - g.guardAskedAt > 60 * 60000)) {
      const todo = HUB.tradableGear(g).filter((x) => !g.data.itemPrices.has(x) && HUB.rarityOf(x) !== 'epic').slice(0, 12);
      g.guardAskedAt = Date.now();
      if (todo.length) { try { await HUB.priceGear(id, todo); } catch { /* the verdict says "no price" */ } }
    }
    let r = HUB.guardScan(g);
    if (act) { try { const done = await guardAct(id, g, r); if (done) { r = HUB.guardScan(g); r.done = done; } } catch (e) { HUB.log.warn(`acc ${id}: guard: ${e.message}`); } }
    out.push({ id, name: g.data.stats.name || (HUB.account(id) || {}).name || String(id), ...r });
    HUB.log.info(`acc ${id}: guard (${HUB.store.data.settings.guardMode || 'observe'}) gear ${r.gear}, already locked ${r.locked} · lock ${r.lock}${Object.keys(r.rules).length ? ' (' + Object.entries(r.rules).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} ${v}`).join(', ') + ')' : ''} · list ${r.list} · sell ${r.sell} · bank ${r.bank} · salvage ${r.salvage} (${r.unknownSalvage} with no price)`);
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
      HUB.fs.appendFileSync(HUB.path.join(dir, `guard-${day}.jsonl`), JSON.stringify({ t: new Date().toISOString(), accounts: rep.accounts.map((a) => ({ acc: a.id, gear: a.gear, locked: a.locked, lock: a.lock, list: a.list, sell: a.sell, bank: a.bank, salvage: a.salvage, unknownSalvage: a.unknownSalvage, rules: a.rules, sample: a.items.filter((x) => x.action !== 'bank').slice(0, 10).map((x) => [x.label, x.rarity, x.action, x.why[0]]) })) }) + '\n');
    } catch { /* numbers only: a failed write changes nothing */ }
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
    return `${a.name}${did}: ของ ${a.gear} ชิ้น · 🔒 ล็อก ${a.lock}${ex('lock') ? ' [' + ex('lock') + ']' : ''} · 🏷 ลงตลาด ${a.list}${ex('list') ? ' [' + ex('list') + ']' : ''} · 💸 ขาย NPC ${a.sell} · 🏦 ฝาก ${a.bank} · 🔨 ย่อย ${a.salvage}${adv}`;
  });
  const mode = s.guardMode || 'observe';
  const text = `🛡 สรุปของในกระเป๋า (${mode === 'observe' ? 'โหมดสังเกตการณ์: ยังไม่ล็อก/ย่อย' : mode === 'lock' ? 'ล็อกของพิเศษให้แล้ว' : 'ล็อกของพิเศษ + ย่อยของไร้ค่าเมื่อกระเป๋าหนัก'} · ขาย/ลงตลาด/ฝาก ทำตอนกระเป๋าเต็ม)\n${lines.join('\n')}`.slice(0, 1800);
  if (HUB.guardDone) for (const k of Object.keys(HUB.guardDone)) if (k !== 'day') HUB.guardDone[k] = { locked: [], salvaged: [] }; // the next summary counts from here
  HUB.notify(null, 'guard', text);
  return text;
};
