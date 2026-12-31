const HUB = require('../core/hub');

// ---------- the program reviewer: a second pair of eyes on what BinderDash itself does ----------
// 16 Dec, the player: "a bot that checks the program is doing nothing strange or wrong". Two parts:
//   1) a GATE every message BinderDash sends to the game passes (commands.js sendInput) and every HUD sale: the player's hard rules are
//      checked there, last, whatever module asked - a bug anywhere else cannot break them:
//        · only the message types the program is known to use (game code, build 20261216: the diamond spenders - gemexTrade, bmBuy,
//          petBuy, passBuyTier, candyBuy, winterBuy, marketBuy, rankedBuyRuns, buildBuySlot - are none of them, so they never go out)
//        · never an unlock; never salvage / sell / list a locked piece; never salvage or list a marked / invested piece
//        · never list below half of what the piece really sells for (the quote's fair price)
//        · a runaway loop is stopped: too many salvages / listings / sales in an hour
//      A blocked message is not sent, written down, and told on Telegram.
//   2) a REVIEW every 10 minutes of what happened: a piece that was locked and now is not (the game does not show the diamond count
//      to the page - live check 16 Dec - so diamonds are guarded by the gate alone), timers that keep failing, the character keeper fixing the same character again and again, own listings far under price.
// Everything item-related BinderDash did is kept in logs/audit-YYYY-M-D.jsonl (Telegram /review shows today).

const ALLOWED = new Set(['bankItem', 'bankQuery', 'moveTo', 'beaconQuery', 'bountyClaim', 'dailyClaim', 'weeklyClaim', 'fieldBossQuery', 'huntQuery', 'lockItem', 'mailClaim', 'mailQuery',
  'marketCancel', 'marketCollect', 'marketGuide', 'marketItem', 'marketList', 'marketQuery', 'passBonusOpen', 'passClaimAll', 'passQuery',
  'refine', 'respawn', 'salvage', 'sell', 'vendorBuy', 'chat', 'keyDown', 'keyUp', 'worldBossWarp']); // every type the program's own code sends (grep, 1.9.3)
const ITEM_TYPES = new Set(['bankItem', 'lockItem', 'marketCancel', 'marketCollect', 'marketList', 'refine', 'salvage', 'sell', 'vendorBuy', 'mailClaim']);
const PER_HOUR = { bankItem: 120, salvage: 300, marketList: 40, sell: 800, lockItem: 400 };

const day = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const today = { day: day(), done: {}, blocked: [], findings: [] };
const roll = () => { if (today.day !== day()) Object.assign(today, { day: day(), done: {}, blocked: [], findings: [] }); };
const recent = new Map(); // `${acc}:${type}` -> times in the last hour

function journal(row) {
  try {
    const dir = HUB.path.join(HUB.log.dir(), 'audit'); HUB.fs.mkdirSync(dir, { recursive: true });
    HUB.fs.appendFileSync(HUB.path.join(dir, `audit-${today.day}.jsonl`), JSON.stringify({ t: new Date().toISOString(), ...row }) + '\n');
  } catch { /* the log folder is not writable: the check itself still works */ }
}
const label = (x) => (!x ? '' : HUB.pretty ? HUB.pretty(HUB.baseOf(x)) : HUB.baseOf(x));
const plain = (x) => !HUB.safeToSalvage || HUB.safeToSalvage(x);

// what a piece really goes for, for the "too dear" check: the quote's fair price when real sales back it (2+), else the cheapest listing
HUB.priceRef = (p) => { if (!p) return 0; const q = p.q; if (q && q.src === 'sales' && !q.thin && q.fair) return q.fair; const low = p.low || (q && q.lowest) || 0; return low || (q && q.fair) || 0; };
// the rules, for one outgoing message: { ok } or { ok: false, why }
HUB.auditCheck = function auditCheck(id, obj) {
  const type = obj && obj.type;
  if (!type || !ALLOWED.has(type)) return { ok: false, why: `ชนิดคำสั่งที่โปรแกรมไม่เคยใช้ (${type || '?'}) · กันการใช้เพชร/ซื้อของโดยไม่ตั้งใจ` };
  if (type === 'worldBossWarp') { // the free join / leave of a World Boss round, and only while that round holds the account
    const g = HUB.games.get(id);
    return g?.wb && g.wb.kind === obj.kind && typeof obj.enter === 'boolean' && !g.humanCheck
      ? { ok: true } : { ok: false, why: 'ไม่มีรอบ World Boss ที่กำลังทำงาน' };
  }
  if (['bankItem', 'bankQuery', 'moveTo'].includes(type)) {
    const game = HUB.games.get(id);
    const settings = HUB.store.data.settings;
    // a round the account's own deposit switch owns carries its permission with it; nothing is opened for the other paths
    const owner = game?.depositOwner || game?.wb?.owner; // a World Boss round carries its own too: the fight's hands are not the way back's
    const since = owner && owner === game.depositOwner ? HUB.actedSince : HUB.handsSince;
    const hand = owner ? since(game, owner.at) : HUB.atWindow(game);
    if (!game?.materialTrip || !game.bagBusy || hand || game.humanCheck || HUB.inEvent(game))
      return { ok: false, why: 'ไม่มีรอบฝากวัตถุดิบที่กำลังทำงาน' };
    // The return walk is allowed even when the player turned off future deposits mid-trip.
    if (type === 'moveTo') return Number.isFinite(obj.x) && Number.isFinite(obj.y)
      ? { ok: true } : { ok: false, why: 'พิกัดเดินไม่ถูกต้อง' };
    if (!game.manualDeposit && !game.depositOwner && (settings.materialBank !== true || settings.bagAuto === false)) return { ok: false, why: 'ปิดฝากวัตถุดิบ' };
    if (type === 'bankItem' && (HUB.wantedGear?.(obj.itemId, game) || HUB.bossHeld?.(game, obj.itemId) || obj.action !== 'deposit' || !Number.isInteger(obj.vault) ||
        !game.adapter?.bank?.vaults?.[obj.vault] || !HUB.canDepositMaterial?.(id, game.adapter, obj.itemId, obj.qty, obj.vault)))
      return { ok: false, why: 'อนุญาตเฉพาะฝากวัตถุดิบที่ไม่ล็อกตามยอดจริง' };
  }
  if (!ITEM_TYPES.has(type)) return { ok: true };
  const g = HUB.games.get(id); const locks = g && g.adapter && g.adapter.locks; const item = String(obj.itemId || '');
  const locked = !!(item && locks && locks.has(item));
  if (type === 'marketList' && HUB.worldBossItem?.(g, item)) return { ok: false, why: HUB.WORLD_LOOT_WHY };
  if (['sell', 'salvage', 'marketList'].includes(type) && HUB.bossHeld?.(g, item))
    return { ok: false, why: 'เก็บของบอสหรือรอตรวจที่มาของดรอป' };
  if (['sell', 'salvage', 'marketList'].includes(type) &&
      ((type !== 'marketList' && g?.marketPosting === item) || g?.adapter?.bound?.has(item) || HUB.isKept?.(item, g) || HUB.listingPending?.(g, item)))
    return { ok: false, why: 'ของผูกตัว อยู่ในรายการเก็บ หรือรอตลาดยืนยัน' };
  if (type === 'lockItem' && obj.locked !== true) return { ok: false, why: 'ห้ามปลดล็อกของเด็ดขาด' };
  if ((type === 'salvage' || type === 'sell' || type === 'marketList') && locked) return { ok: false, why: `${label(item)} ล็อกอยู่ ห้ามย่อย/ขาย/ลงตลาด` };
  if ((type === 'salvage' || type === 'marketList') && item.includes('#') && !plain(item)) return { ok: false, why: `${label(item)} มีของติด/ลงทุนแล้ว (Inscription, Set, ตีบวก, ผนึก, Star, Tidebound ฯลฯ) ห้ามย่อย/ลงตลาด` };
  if (type === 'sell' && item.includes('#') && !plain(item)) return { ok: false, why: `${label(item)} มีของติด/ลงทุนแล้ว ห้ามขาย NPC` };
  if (type === 'marketList') {
    const p = g && g.data && g.data.itemPrices ? g.data.itemPrices.get(item) : null; const fair = p && p.q && p.q.src === 'sales' ? p.q.fair : 0;
    const unit = Math.floor(Number(obj.price || obj.unitPrice || 0) / Math.max(1, Number(obj.qty) || 1));
    if (fair > 0 && unit > 0 && unit < fair * 0.5) return { ok: false, why: `ราคา ${unit.toLocaleString('en-US')} G ต่ำกว่าครึ่งของราคาที่ขายได้จริง (${Math.round(fair).toLocaleString('en-US')} G)` };
    // too dear: it would only sit on the market (16 Dec: a Normal boot listed at 400M). Reference = what it really sells for, else the
    // cheapest listing of its kind; the game's own cap (max per piece) when the market gives one
    const ref = HUB.priceRef(p);
    if (ref > 0 && unit > ref * 3) return { ok: false, why: `ราคา ${unit.toLocaleString('en-US')} G สูงเกิน 3 เท่าของราคาที่ขายได้จริง/ชิ้นถูกสุดในตลาด (${Math.round(ref).toLocaleString('en-US')} G) ตั้งไปก็ค้างตลาด` };
    const cap = p && p.q && p.q.cap; if (cap > 0 && unit > cap) return { ok: false, why: `ราคาเกินเพดานของเกม ${cap.toLocaleString('en-US')} G/ชิ้น` };
  }
  const cap = PER_HOUR[type];
  if (cap) {
    const k = `${id}:${type}`; const now = Date.now(); const list = (recent.get(k) || []).filter((t) => now - t < 3600000);
    if (list.length >= cap) return { ok: false, why: `${type} เกิน ${cap} ครั้งใน 1 ชม. (อาจวนซ้ำผิดปกติ) · หยุดไว้ก่อน` };
  }
  return { ok: true };
};

// called by sendInput / the HUD sale: true = send it
HUB.auditGate = function auditGate(id, obj) {
  roll();
  const r = HUB.auditCheck(id, obj);
  const type = obj && obj.type; const item = obj && obj.itemId ? String(obj.itemId) : '';
  if (!r.ok) {
    const key = `${id}|${type}|${item}|${r.why}`;
    const seen = today.blocked.find((b) => b.key === key);
    if (seen) seen.n++;
    else {
      today.blocked.push({ key, acc: id, type, item: label(item), why: r.why, at: Date.now(), n: 1 });
      if (today.blocked.length > 200) today.blocked.shift();
      HUB.log.warn(`acc ${id}: AUDIT blocked ${type}${item ? ' ' + item : ''}: ${r.why}`);
      HUB.notify(id, 'event', `🛡 ผู้ตรวจโปรแกรมกันคำสั่งไว้: ${type}${item ? ' · ' + label(item) : ''} · ${r.why}`);
      if (HUB.botSay) HUB.botSay('audit', `กันคำสั่ง ${type}${item ? ' · ' + label(item) : ''} ไว้: ${r.why}`, id);
    }
    journal({ acc: id, type, item, blocked: r.why });
    return false;
  }
  if (ITEM_TYPES.has(type)) {
    const k = `${id}:${type}`; const now = Date.now(); recent.set(k, (recent.get(k) || []).filter((t) => now - t < 3600000).concat(now));
    today.done[type] = (today.done[type] || 0) + 1;
    journal({ acc: id, type, item, qty: obj.qty, price: obj.price || obj.unitPrice, locked: obj.locked });
  }
  return true;
};

// ---------- the review, every 10 minutes ----------
const lockSeen = new Map(); // acc -> Set of locked ids seen
function finding(id, key, text) {
  roll();
  if (today.findings.some((f) => f.key === `${id}|${key}`)) return;
  today.findings.push({ key: `${id}|${key}`, acc: id, text, at: Date.now() });
  HUB.log.warn(`acc ${id || '-'}: REVIEW ${text}`);
  journal({ acc: id, review: text });
  HUB.notify(id || null, 'event', `🔎 ผู้ตรวจโปรแกรม: ${text}`);
  if (HUB.botSay) HUB.botSay('audit', text, id || null);
}
HUB.auditReviewTick = function auditReviewTick() {
  roll();
  if (HUB.store.data.settings.auditReview === false) return;
  today.reviewAt = Date.now();
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || !g.adapter || !g.adapter.inv) continue;
    const name = g.data.stats.name || (HUB.account(id) || {}).name || id;
    // a piece that was locked and is still in the bag, now unlocked (BinderDash never unlocks: the gate stops it - so this is the game
    // or someone at the game; said either way)
    const before = lockSeen.get(id); const now = new Set([...g.adapter.locks].filter((x) => g.adapter.inv.has(x)));
    if (before) for (const x of before) if (g.adapter.inv.has(x) && !g.adapter.locks.has(x)) finding(id, `unlock:${x}`, `${name}: ${label(x)} เคยล็อกไว้ ตอนนี้ไม่ได้ล็อกแล้ว (โปรแกรมไม่ปลดล็อกเอง: ตรวจในเกมว่าใครปลด)`);
    lockSeen.set(id, now);
    // own listings far under what the kind really sells for
    for (const l of (g.myListings && g.myListings.list) || []) {
      const p = g.data.itemPrices.get(l.itemId); const fair = p && p.q && p.q.src === 'sales' ? p.q.fair : 0;
      const unit = Number(l.price || 0) / Math.max(1, Number(l.qty) || 1);
      const ref = HUB.priceRef(p);
      if (ref && unit > ref * 3) {
        const own = HUB.isOwnListing && HUB.isOwnListing(id, l.itemId);
        finding(id, `dear:${l.id}`, `${name}: ประกาศ ${label(l.itemId)} ราคา ${Math.round(unit).toLocaleString('en-US')} G สูงเกิน 3 เท่าของราคาจริง (${Math.round(ref).toLocaleString('en-US')} G)${own ? ' · รายงานเท่านั้น โปรแกรมไม่ถอนให้ ลองตั้งราคาใหม่เอง' : ' · ประกาศที่ลงเอง: ไม่แตะ ลองตั้งราคาใหม่'}`);
      }
      if (fair && unit && unit < fair * 0.5) finding(id, `cheap:${l.id}`, `${name}: ประกาศ ${label(l.itemId)} ราคา ${Math.round(unit).toLocaleString('en-US')} G ต่ำกว่าครึ่งของราคาขายจริง ${Math.round(fair).toLocaleString('en-US')} G`);
    }
    // the character keeper fixing the same character too often
    const fixes = ((g.keeper && g.keeper.fixes) || []).filter((f) => Date.now() - f.at < 3600000);
    if (fixes.length >= 6) finding(id, `keeper:${Math.floor(Date.now() / 3600000)}`, `${name}: ผู้คุมตัวละครต้องแก้ ${fixes.length} ครั้งใน 1 ชม. (${[...new Set(fixes.map((f) => f.what))].join(', ')}) ควรให้คนดู`);
  }
  // timers that keep failing
  const f = HUB.timerFails || new Map();
  for (const [name, v] of f) if (Date.now() - v.at < 15 * 60000 && v.n >= 3) finding(null, `timer:${name}:${Math.floor(v.n / 50)}`, `งาน "${name}" ผิดพลาดซ้ำ ${v.n} ครั้ง: ${v.msg}`);
};

// what the reviewer saw today (Telegram /review, the health panel)
HUB.auditToday = () => { roll(); return { day: today.day, reviewAt: today.reviewAt || 0, done: { ...today.done }, blocked: today.blocked.map(({ key, ...b }) => b), findings: today.findings.map(({ key, ...x }) => x) }; };
HUB.auditText = function auditText() {
  const a = HUB.auditToday(); const T = { salvage: 'ย่อย', sell: 'ขาย NPC', marketList: 'ลงตลาด', marketCancel: 'ถอนประกาศ', marketCollect: 'รับเงินขาย', lockItem: 'ล็อก', refine: 'ตีบวก', vendorBuy: 'ซื้อยา', mailClaim: 'รับจดหมาย' };
  const done = Object.entries(a.done).map(([k, v]) => `${T[k] || k} ${v}`).join(' · ') || 'ยังไม่มี';
  return [`🔎 ผู้ตรวจโปรแกรม (วันนี้)`, `ทำกับของไปแล้ว: ${done}`,
    a.blocked.length ? `🛡 กันไว้ ${a.blocked.length} เรื่อง:\n${a.blocked.slice(-8).map((b) => `  · บัญชี ${b.acc} ${b.type}${b.item ? ' ' + b.item : ''}: ${b.why}${b.n > 1 ? ` (${b.n} ครั้ง)` : ''}`).join('\n')}` : '🛡 ไม่มีคำสั่งผิดกฎ',
    a.findings.length ? `⚠ พบ ${a.findings.length} เรื่อง:\n${a.findings.slice(-8).map((x) => `  · ${x.text}`).join('\n')}` : '✅ ตรวจย้อนหลังแล้วไม่พบอะไรผิดปกติ'].join('\n');
};

// History records gate decisions, not a receipt from the game.
HUB.recordWish = (acc, item, qty) => {
  roll();
  journal({ acc, item, qty, type: 'wish' });
};
HUB.itemHistory = async () => {
  const rows = [];
  const types = new Set(['bankItem', 'lockItem', 'marketList', 'sell', 'salvage', 'wish']);
  const date = new Date();
  for (let i = 0; i < 7 && rows.length < 100; i++, date.setDate(date.getDate() - 1)) {
    const name = 'audit-' + [date.getFullYear(), date.getMonth()+1, date.getDate()].join('-') + '.jsonl';
    let file;
    try {
      file = await HUB.fs.promises.open(HUB.path.join(HUB.log.dir(), 'audit', name), 'r');
      const { size } = await file.stat();
      const buf = Buffer.alloc(Math.min(size, 128 * 1024));
      const { bytesRead } = await file.read(buf, 0, buf.length, size - buf.length);
      for (const line of buf.toString('utf8', 0, bytesRead).split('\n').reverse()) {
        if (!line) continue;
        let r;
        try { r = JSON.parse(line); } catch { continue; } // partial line at either boundary
        if (!r || !types.has(r.type) || typeof r.item !== 'string') continue;
        rows.push({ t: r.t, account: r.acc, type: r.type, label: label(r.item), qty: r.qty, blocked: r.blocked });
        if (rows.length >= 100) break;
      }
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    } finally { await file?.close(); }
  }
  return rows;
};
