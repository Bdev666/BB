const HUB = require('../core/hub');

// ---------- guard for unattended farming: what would be LOCKED, what would be SALVAGED (observation phase: nothing is done) ----------
// Farming overnight, "no price" must not mean "worthless": an item never sold has no price, and that is what boss drops and new gear
// look like. Rules (first version, observation only - the report says what the program WOULD do, nothing is locked or salvaged):
//   protect (would lock): Tidebound / sealed / inscribed / marked pieces, Rare or Epic, Tier 10+, refined, a price at or above the
//     "valuable" limit, a steady seller, on the market watch list, any Magic+ piece of Tier 8+ with no price at all
//   would salvage: Normal / Magic pieces of a low Tier (under 8) with no price or a price under the limit that do not sell steadily
//   everything else: kept as it is
const TIER_JUNK = 8; // under this a Normal / Magic piece is "low"
HUB.guardRules = function guardRules(g, id) {
  const s = HUB.store.data.settings;
  const base = HUB.baseOf(id); const head = String(id).replace(/^cash:/, '').split('#')[0];
  const tier = +((/_t(\d+)/.exec(base) || [])[1] || 0);
  const refine = +((/\+(\d+)/.exec(head.split('|')[0]) || [])[1] || 0);
  const rar = HUB.rarityOf(id); const p = g.data && g.data.itemPrices ? g.data.itemPrices.get(id) : null;
  const known = !!(p && p.price != null && p.price > 0);
  const lockWhy = [];
  if (HUB.isTidebound(id)) lockWhy.push('Tidebound');
  if (/[*@^~$&!%]/.test(head)) lockWhy.push('ผนึก/Inscription/มีเครื่องหมายพิเศษ');
  if (rar === 'rare' || rar === 'epic') lockWhy.push(`เกรด ${rar === 'epic' ? 'Epic' : 'Rare'}`);
  if (tier >= 10) lockWhy.push(`Tier ${tier}`);
  if (refine > 0) lockWhy.push(`ตีบวก +${refine}`);
  const watch = (HUB.mwList ? HUB.mwList() : []).some((w) => w.itemId === id || (w.itemId && HUB.baseOf(w.itemId) === base));
  if (watch) lockWhy.push('อยู่ในรายการเฝ้าตลาด');
  if (known && p.price >= (s.valuableMinGold || 1000000)) lockWhy.push(`ราคาขายล่าสุด ${Math.round(p.price).toLocaleString('en-US')} G`);
  if (p && p.vol7 >= (s.salvageKeepVol ?? 3) && (s.salvageKeepVol ?? 3) > 0) lockWhy.push(`ขายออกบ่อย ${p.vol7} ชิ้น/7 วัน`);
  if (!known && rar !== 'normal' && tier >= TIER_JUNK) lockWhy.push('ไม่รู้ราคา (Magic ขึ้นไป Tier 8+) เก็บไว้ให้ตัดสินใจ');
  if (lockWhy.length) return { action: 'lock', why: lockWhy, tier, price: known ? p.price : null };
  if (!known) return { action: 'salvage', why: [`${rar === 'normal' ? 'Normal' : 'Magic'} Tier ${tier || 'ต่ำ'} ไม่มีราคา`], unknown: true, tier, price: null };
  if (p.price < (s.salvageMaxPrice ?? 1000000)) return { action: 'salvage', why: [`ราคาขายล่าสุดต่ำ ${Math.round(p.price).toLocaleString('en-US')} G`], tier, price: p.price };
  return { action: 'keep', why: ['ราคาเกินเพดานย่อย'], tier, price: p.price };
};
// the gear of one account that is not locked yet, each with its verdict
HUB.guardScan = function guardScan(g) {
  const inv = g.adapter && g.adapter.inv ? [...g.adapter.inv.keys()] : [];
  const gear = inv.filter((x) => x.includes('#'));
  const locked = gear.filter((x) => g.adapter.locks.has(x)).length;
  const items = gear.filter((x) => !g.adapter.locks.has(x)).map((x) => ({ id: x, label: `${HUB.pretty(HUB.baseOf(x))}${/\+(\d+)/.exec(String(x).split('#')[0].split('|')[0]) ? ' +' + /\+(\d+)/.exec(String(x).split('#')[0].split('|')[0])[1] : ''}`, rarity: HUB.rarityOf(x), ...HUB.guardRules(g, x) }));
  const by = { lock: 0, salvage: 0, keep: 0 }; let unknownSalvage = 0; const rules = {};
  for (const it of items) { by[it.action]++; if (it.unknown) unknownSalvage++; if (it.action === 'lock') for (const w of it.why) { const k = w.replace(/[\d,.+]+/g, 'N'); rules[k] = (rules[k] || 0) + 1; } }
  return { gear: gear.length, locked, ...by, unknownSalvage, rules, items };
};
// every account, with the unpriced candidates asked about first (a few, like browsing the market)
HUB.guardRun = async function guardRun(askPrices = true) {
  const out = [];
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online') continue;
    if (askPrices && (!g.guardAskedAt || Date.now() - g.guardAskedAt > 60 * 60000)) {
      const todo = HUB.tradableGear(g).filter((x) => !g.data.itemPrices.has(x) && HUB.rarityOf(x) !== 'epic').slice(0, 12);
      g.guardAskedAt = Date.now();
      if (todo.length) { try { await HUB.priceGear(id, todo); } catch { /* the verdict says "no price" */ } }
    }
    const r = HUB.guardScan(g);
    out.push({ id, name: g.data.stats.name || (HUB.account(id) || {}).name || String(id), ...r });
    HUB.log.info(`acc ${id}: guard (observing) gear ${r.gear}, already locked ${r.locked} · would lock ${r.lock}${Object.keys(r.rules).length ? ' (' + Object.entries(r.rules).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => `${k} ${v}`).join(', ') + ')' : ''} · would salvage ${r.salvage} (${r.unknownSalvage} with no price) · keep ${r.keep}`);
  }
  HUB.guardLast = { at: Date.now(), accounts: out };
  return HUB.guardLast;
};
HUB.guardTick = function guardTick() {
  if (HUB.guardBusy) return Promise.resolve();
  HUB.guardBusy = true;
  return HUB.guardRun(true).then((rep) => {
    // one line of numbers per run into guard-YYYYMMDD.jsonl: after a night the player can read how the verdicts went
    try {
      const d = new Date(); const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
      const dir = HUB.path.join(HUB.log.dir(), 'guard'); HUB.fs.mkdirSync(dir, { recursive: true });
      HUB.fs.appendFileSync(HUB.path.join(dir, `guard-${day}.jsonl`), JSON.stringify({ t: new Date().toISOString(), accounts: rep.accounts.map((a) => ({ acc: a.id, gear: a.gear, locked: a.locked, lock: a.lock, salvage: a.salvage, keep: a.keep, unknownSalvage: a.unknownSalvage, rules: a.rules, sample: a.items.filter((x) => x.action !== 'keep').slice(0, 10).map((x) => [x.label, x.rarity, x.action, x.why[0]]) })) }) + '\n');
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
    return `${a.name}: ของ ${a.gear} ชิ้น · จะล็อก ${a.lock}${ex('lock') ? ' [' + ex('lock') + ']' : ''} · จะย่อย ${a.salvage}${a.unknownSalvage ? ` (ไม่มีราคา ${a.unknownSalvage})` : ''}${ex('salvage') ? ' [' + ex('salvage') + ']' : ''} · เก็บ ${a.keep}`;
  });
  const text = `🛡 สรุปของในกระเป๋า (โหมดสังเกตการณ์ ยังไม่ได้ล็อก/ย่อยอะไร)\n${lines.join('\n')}`.slice(0, 1500);
  HUB.notify(null, 'guard', text);
  return text;
};
