const HUB = require('../core/hub');

// ---------- the item guard: one verdict per gear piece, the same one the bag pipeline (bag.js) acts on ----------
// Everything happens where the character stands: nothing walks to a bank, a shop or a smith (16 Dec: the bank only filled with worthless
// gear and the trips pulled characters off their farm spot).
//   🔒 lock     only what the player put work into: refined +7 or more, Soul Seal, a Binder Star row, Masterwork, a Pact. Locked = the
//               game's own auto-sell and every sale / salvage here leave it alone. (16 Dec: the market watch list is a price feed by base
//               + grade, and "on the watch list" locked every piece of that base, any grade: every white boots_t12 for one watched Epic.)
//   🏷 list     a real market sale (not just an ask) at listMin (100k) or more: the central market at that price (Premium)
//   🔨 salvage  everything else: Gold + a chance of Essence (materials) per affix row, an Inscription goes into the Codex
//   ⏳ wait     not asked on the market yet (Rare / Epic / marked / Tier 8+): asked first, then list or salvage
// Prices: `last` = the last real sale, `low` = the cheapest listing. A listing alone can be a troll ask (bow_t12 epic "1,000,000,000",
// a Rare bell at 103M while the Epic sold at 20M): a sale is the proof, a listing only a ceiling.
const TIER_JUNK = 8; // under this a Normal / Magic piece is "low"
const REFINE_LOCK = 7; // +1..+6 is cheap to redo; from +7 the refine is real work (and risk) that the player paid for
HUB.gearValue = function gearValue(g, id) {
  const p = g.data && g.data.itemPrices ? g.data.itemPrices.get(id) : null;
  if (!p) return { known: false, last: 0, low: 0, vol7: 0 };
  const last = p.last || (p.basis === 'last' ? p.price : 0) || 0; const low = p.low || (p.basis === 'listed' ? p.price : 0) || 0;
  return { known: last > 0 || low > 0, last, low, vol7: p.vol7 || 0 };
};
// what to ask on the market: the cheapest listing (nobody buys above it), at most 2x the last sale (a troll ask). 16 Dec log: one sale of
// a Magic leather_t12 at 40,000,000 while it was listed at 2,000,000 - the old 70%-of-the-last-sale floor would have asked 28M for it.
HUB.listPrice = (v) => Math.round(v.last && v.low ? Math.min(v.low, v.last * 2) : v.last || v.low || 0);
// what a piece is really worth now: the lower of the last sale and the cheapest listing (one odd sale is not a price)
HUB.fairPrice = (v) => Math.round(v.last && v.low ? Math.min(v.last, v.low) : v.last || v.low || 0);
HUB.guardRules = function guardRules(g, id) {
  const s = HUB.store.data.settings;
  const base = HUB.baseOf(id); const head = String(id).replace(/^cash:/, '').split('#')[0];
  const tier = +((/_t(\d+)/.exec(base) || [])[1] || 0);
  const refine = +((/\+(\d+)/.exec(head.split('|')[0]) || [])[1] || 0);
  const rar = HUB.rarityOf(id); const v = HUB.gearValue(g, id);
  const G = (n) => Math.round(n).toLocaleString('en-US');
  const lockWhy = [];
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
  const listMin = s.listMin ?? 100000;
  const rawP = g.data && g.data.itemPrices ? g.data.itemPrices.get(id) : null;
  if (v.known && v.last >= listMin * 0.7 && HUB.listPrice(v) >= listMin) {
    // a real sale behind it (an ask alone - 200M for a T10 Rare in the log - would sit on the market unsold for 3 days)
    const price = HUB.listPrice(v);
    if (s.autoList !== false) return { action: 'list', why: [`ขายจริงล่าสุด ${G(v.last)} G${v.low && v.low < v.last ? ` · ถูกสุดในตลาด ${G(v.low)} G` : ''} · ตั้งขาย ~${G(price)} G`], tier, price };
    return { action: 'salvage', why: [`ราคาตลาด ~${G(price)} G แต่ปิดการลงตลาดไว้`], tier, price };
  }
  // the rest goes to salvage, where it stands: half the shop price in Gold + a 25% chance of an Essence per affix row (materials with a
  // market price) + a 5% repair kit, and an Inscription is kept in the Smith's Codex for good (game code, build 20261212). The NPC shop
  // pays almost nothing for gear (wiki: boots_t12 115 G, robe_t10 147 G) and the bank only filled up with it.
  const low = (rar === 'normal' || rar === 'magic') && tier < TIER_JUNK && !special && !refine;
  if (!rawP && !low) return { action: 'wait', why: ['รอถามราคาตลาดก่อน'], unknown: true, tier, price: null };
  if (v.known) return { action: 'salvage', why: [v.last ? `ขายจริงล่าสุด ${G(v.last)} G (ต่ำกว่า ${G(listMin)})` : `มีแต่ราคาตั้งขาย ${G(v.low)} G ยังไม่เคยขายออก`], tier, price: v.last || 0 };
  return { action: 'salvage', why: [low ? `${rar === 'normal' ? 'Normal' : 'Magic'} Tier ${tier || 'ต่ำ'}` : 'ตลาดไม่มีขาย/ไม่มีคนซื้อ'], unknown: !rawP, tier, price: null };
};
// the gear of one account that is not locked yet, each with its verdict
HUB.guardScan = function guardScan(g) {
  const inv = g.adapter && g.adapter.inv ? [...g.adapter.inv.keys()] : [];
  const gear = inv.filter((x) => x.includes('#'));
  const locked = gear.filter((x) => g.adapter.locks.has(x)).length;
  const items = gear.filter((x) => !g.adapter.locks.has(x)).map((x) => ({ id: x, label: `${HUB.pretty(HUB.baseOf(x))}${/\+(\d+)/.exec(String(x).split('#')[0].split('|')[0]) ? ' +' + /\+(\d+)/.exec(String(x).split('#')[0].split('|')[0])[1] : ''}`, rarity: HUB.rarityOf(x), ...HUB.guardRules(g, x) }));
  // locked pieces the rules would not lock (old rules, or locked by hand): offered for unlocking, never unlocked without a word
  const unlockable = gear.filter((x) => g.adapter.locks.has(x)).map((x) => ({ id: x, label: `${HUB.pretty(HUB.baseOf(x))}${/\+(\d+)/.exec(String(x).split('#')[0].split('|')[0]) ? ' +' + /\+(\d+)/.exec(String(x).split('#')[0].split('|')[0])[1] : ''}`, rarity: HUB.rarityOf(x), ...HUB.guardRules(g, x) })).filter((x) => x.action !== 'lock');
  const by = { lock: 0, list: 0, salvage: 0, wait: 0 }; const rules = {};
  for (const it of items) { by[it.action]++; if (it.action === 'lock') for (const w of it.why) { const k = w.replace(/[\d,.+]+/g, 'N'); rules[k] = (rules[k] || 0) + 1; } }
  return { gear: gear.length, locked, ...by, rules, items, unlockable };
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
// the player asked (dashboard / Telegram): unlock the locked pieces the rules would not lock, whoever locked them
HUB.guardUnlock = async function guardUnlock(id) {
  const g = HUB.games.get(id); if (!g || !g.inGame || g.demo || g.status !== 'online') return { ok: false, error: 'ยังไม่ได้เข้าเกม' };
  const list = HUB.guardScan(g).unlockable; let n = 0;
  for (const it of list) {
    if (!(g.adapter.inv && g.adapter.inv.has(it.id)) || !g.adapter.locks.has(it.id)) continue;
    if (await HUB.sendInput(id, { type: 'lockItem', itemId: it.id, locked: false })) { n++; rememberLock(id, it.id, false); } // eslint-disable-line no-await-in-loop
    await HUB.sleep(250); // eslint-disable-line no-await-in-loop
  }
  HUB.log.info(`acc ${id}: guard: unlocked ${n} piece(s) the rules do not keep (asked by the player)`);
  return { ok: true, n, of: list.length };
};
async function guardAct(id, g, scan) {
  const s = HUB.store.data.settings; const mode = s.guardMode || 'observe';
  if (mode === 'observe') return null;
  if (g.win && !g.win.isDestroyed() && g.win.isFocused()) { g.guardNote = 'ผู้เล่นอยู่หน้าเกม: ไม่ล็อก'; return null; }
  if (HUB.driverOf(g)) { g.guardNote = `รอ ${HUB.DRIVE_TH[HUB.driverOf(g)] || HUB.driverOf(g)}`; return null; }
  const today = HUB.guardDoneToday(id); const run = { locked: [], salvaged: [], unlocked: [] };
  // 0) locks the rules do not keep: the guard's own (a rule changed), and once per account every lock made before 16 Dec (the old rules
  //    locked Tide / Inscription / Region Set / unpriced Epic / watched bases; those stayed locked and blocked every sale and salvage:
  //    the player's call, 16 Dec, "the lock system is a mess"). Pieces the player invested in are never in this list.
  const acct = HUB.account(id) || {}; const mine = new Set(acct.guardLocked || []);
  const reset = !acct.guardReset1;
  const toUnlock = scan.unlockable.filter((x) => reset || mine.has(uuidOf(x.id))).slice(0, reset ? 60 : 30);
  for (const it of toUnlock) {
    if (await HUB.sendInput(id, { type: 'lockItem', itemId: it.id, locked: false })) { run.unlocked.push(it.label); rememberLock(id, it.id, false); } // eslint-disable-line no-await-in-loop
    await HUB.sleep(300); // eslint-disable-line no-await-in-loop
  }
  // 1) lock what it protects (a cap per run and per day: a bag of 300 pieces goes over several runs)
  const toLock = scan.items.filter((x) => x.action === 'lock').slice(0, Math.max(0, Math.min(s.guardLockCap ?? 30, 300 - today.locked.length)));
  for (const it of toLock) {
    if (!(g.adapter.inv && g.adapter.inv.has(it.id)) || g.adapter.locks.has(it.id)) continue;
    if (await HUB.sendInput(id, { type: 'lockItem', itemId: it.id, locked: true })) { run.locked.push(it.label); today.locked.push(`${it.label} (${it.why[0]})`); rememberLock(id, it.id, true); } // eslint-disable-line no-await-in-loop
    await HUB.sleep(300); // eslint-disable-line no-await-in-loop
  }
  const w = Number(g.data.stats.weightPct);
  if (reset && run.unlocked.length === scan.unlockable.length) { acct.guardReset1 = true; HUB.store.save(); } // all done: from now on only its own
  if (run.unlocked.length) {
    HUB.log.info(`acc ${id}: guard unlocked ${run.unlocked.length} lock(s) the rules do not keep${reset ? ' (one-time clean-up of the old rules)' : ''} [${run.unlocked.slice(0, 5).join(', ')}]`);
    if (reset) HUB.notify(id, 'guard', `🔓 ปลดล็อกอุปกรณ์ที่ล็อกไว้ตามกฎเก่า ${run.unlocked.length} ชิ้น (${run.unlocked.slice(0, 4).join(', ')}${run.unlocked.length > 4 ? ' …' : ''}) · ยังล็อกเฉพาะของที่ตีบวก +7 ขึ้นไป/ผนึก/Binder Star/Masterwork/Pact`);
  }
  if (run.locked.length || run.salvaged.length || run.unlocked.length) {
    HUB.log.info(`acc ${id}: guard (${mode}) locked ${run.locked.length}${run.locked.length ? ' [' + run.locked.slice(0, 5).join(', ') + ']' : ''} · salvaged ${run.salvaged.length}${run.salvaged.length ? ' [' + run.salvaged.slice(0, 5).join(', ') + ']' : ''} · weight ${Number.isFinite(w) ? Math.round(w) + '%' : '?'}`);
    g.guardNote = `ล่าสุด: ล็อก ${run.locked.length}${run.unlocked.length ? ` · ปลดล็อก ${run.unlocked.length}` : ''}`;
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
