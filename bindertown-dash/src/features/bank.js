const HUB = require('../core/hub');

// ---------- bag full while farming unattended: put the valuable gear into the bank, then back to the farming spot ----------
// A log (3-4 Dec): three accounts farmed for hours at 100% bag weight, so nothing more could be picked up; most of the weight was gear
// worth keeping (Tier 10+, Epic, unpriced), the kind the guard protects and must never salvage. The bank takes it with no weight.
// Checked against the live game (4 Dec): the bank works only next to the town's bank keeper (the NPC whose act is 'bank'), or anywhere
// while the diamond-shop "remote bank bag" runs; a deposit from farther gets the notice "Bank ใช้ได้ที่ผู้ดูแลคลังในเมือง…". The game's
// own deposit message is { type: 'bankItem', action: 'deposit', vault, itemId, qty }, answered by a fresh 'bank' list.
// Game code: a vault has 100 slots and no weight limit; the first vault is free, more cost Gold / diamonds (never bought here).
// What goes in: unworn gear the guard would keep (its "lock" or "keep" verdict, locked pieces included). Never potions, cards,
// materials or junk the guard would salvage. Before the bank (the player's choice, 5 Dec, each can be switched off): gear with a
// known market price under 100k goes to the NPC shop, gear at 1M+ goes on the market, and a full bank gets vaults 2-5 for Gold.
const VAULT_SLOTS = 100;
HUB.bankCandidates = function bankCandidates(g) {
  const inv = g.adapter && g.adapter.inv ? [...g.adapter.inv] : [];
  const out = [];
  for (const [id, qty] of inv) {
    if (!(qty > 0) || !String(id).includes('#')) continue; // gear pieces only (one slot each)
    if (g.adapter.bound && g.adapter.bound.has && g.adapter.bound.has(id)) continue; // bound to the character: keep at hand
    const v = HUB.guardRules(g, id);
    if ((v.action === 'salvage' || v.action === 'sell') && !g.adapter.locks.has(id)) continue; // the shop's / the salvage's, not the bank's
    out.push({ id, qty, label: HUB.pretty(HUB.baseOf(id)), price: v.price || 0, tier: v.tier || 0 });
  }
  // highest Tier first (the heavy late-game gear), then price
  return out.sort((a, b) => (b.tier - a.tier) || (b.price - a.price));
};
const freeSlots = (bank) => (bank && bank.vaults ? bank.vaults.map((v) => Math.max(0, VAULT_SLOTS - v.length)) : []);

// ---------- the rest of the bag pipeline (the player's choice for 7 days unattended: sell the cheap, list the dear, bank the rest) ----------
// Which piece goes where is the item guard's verdict (guard.js): 'sell' = a real sale under sellBelow -> the NPC shop, 'list' = worth
// listMin or more -> the market. Checked against the live game (5 Dec): { type: 'sell', itemId, qty } answered by 'sold' { itemId, qty,
// silver }; next to the town's merchant (act 'sell') it sells, from anywhere else the game says "ซื้อ/ขายผ่าน HUD ได้เฉพาะ Premium".
const byVerdict = (g, act) => {
  const out = [];
  for (const [id, qty] of g.adapter && g.adapter.inv ? g.adapter.inv : []) {
    if (!(qty > 0) || !String(id).includes('#') || g.adapter.locks.has(id) || (g.adapter.bound && g.adapter.bound.has && g.adapter.bound.has(id))) continue;
    const v = HUB.guardRules(g, id); if (v.action !== act) continue;
    out.push({ id, qty, label: HUB.pretty(HUB.baseOf(id)), price: v.price || 0 });
  }
  return out;
};
// monster junk (drop_*) in the bag: since the 10 Dec patch the whole Gold of the kills, 1 weight each (game code: junk sold to the NPC)
HUB.junkStacks = (g) => (g.adapter && g.adapter.inv ? [...g.adapter.inv] : []).filter(([k, q]) => /^drop_/.test(k) && q > 0 && !(g.adapter.locks && g.adapter.locks.has(k))).map(([id, qty]) => ({ id, qty, label: HUB.pretty(HUB.baseOf(id)) }));
HUB.sellCandidates = (g) => byVerdict(g, 'sell').sort((a, b) => a.price - b.price);
HUB.listCandidates = (g) => byVerdict(g, 'list').sort((a, b) => b.price - a.price);
// vaults 2-5 cost Gold (game code: 30k + (n-2) x 10k, at most 5 with Gold; more cost diamonds: never bought)
HUB.vaultPrice = (owned) => { const n = owned + 1; return Number.isInteger(owned) && n >= 2 && n <= 5 ? 30000 + (n - 2) * 10000 : null; };
const goldOf = (g) => HUB.pageRun(g, '(() => { try { return window.__game.me().silver; } catch (e) { return null; } })()', 'gold');
async function sellOne(id, g, itemId, qty) {
  const sent = Date.now(); const had = g.adapter.inv.get(itemId) || 0;
  if (!(await HUB.sendInput(id, { type: 'sell', itemId, qty }))) return { ok: false };
  for (let t = 0; t < 3000; t += 150) {
    await HUB.sleep(150); // eslint-disable-line no-await-in-loop
    if ((g.adapter.inv.get(itemId) || 0) <= had - qty) return { ok: true };
    if (g.lastNotice && g.lastNotice.at >= sent) return { ok: false, why: g.lastNotice.text, premium: /Premium/.test(g.lastNotice.text) };
  }
  return { ok: false, why: 'เกมไม่ตอบ' };
}

async function waitBank(g, since, ms = 5000) {
  for (let t = 0; t < ms; t += 250) { if (g.adapter.bank && g.adapter.bank.at >= since) return g.adapter.bank; await HUB.sleep(250); } // eslint-disable-line no-await-in-loop
  return null;
}
// one deposit, checked: the piece must leave the bag (a refusal comes back as a notice, the bag stays)
async function deposit(id, g, vault, itemId, qty) {
  const sent = Date.now(); const had = g.adapter.inv.get(itemId) || 0;
  if (!(await HUB.sendInput(id, { type: 'bankItem', action: 'deposit', vault, itemId, qty }))) return { ok: false };
  for (let t = 0; t < 3000; t += 150) {
    await HUB.sleep(150); // eslint-disable-line no-await-in-loop
    if ((g.adapter.inv.get(itemId) || 0) <= had - qty) return { ok: true };
    if (g.lastNotice && g.lastNotice.at >= sent) return { ok: false, why: g.lastNotice.text };
  }
  return { ok: false, why: 'เกมไม่ตอบ' };
}

HUB.bankTrip = async function bankTrip(id, why = 'auto') {
  const g = HUB.games.get(id); const s = HUB.store.data.settings;
  if (!g || !g.inGame || g.demo || g.status !== 'online') return { ok: false, error: 'บัญชีนี้ยังไม่ได้เข้าเกม' };
  if (g.bankBusy) return { ok: false, error: 'กำลังไปฝากของอยู่' };
  const toSell = s.autoSell === false ? [] : HUB.sellCandidates(g);
  const junk = s.autoJunk === false ? [] : HUB.junkStacks(g);
  const toList = s.autoList === false || !HUB.isPremium(id, g) ? [] : HUB.listCandidates(g);
  if (!junk.length && !toSell.length && !toList.length && !HUB.bankCandidates(g).length) return { ok: false, error: 'ไม่มีอุปกรณ์ที่ควรขาย/ลงตลาด/ฝาก (ของที่เหลือเป็นยา/วัตถุดิบ หรือของที่ระบบย่อยจะย่อย)' };
  g.bankBusy = { at: Date.now(), phase: 'start' }; g.bankLeft = null;
  const map0 = HUB.mapOf(g); const self = (g.data.world && g.data.world.self) || {};
  const from = HUB.isFieldMap(map0) ? { map: map0, x: self.x != null ? Math.round(self.x) : null, y: self.y != null ? Math.round(self.y) : null } : g.farmSpot ? { ...g.farmSpot } : null;
  const w0 = Number(g.data.stats.weightPct);
  const light = () => { const w = Number(g.data.stats.weightPct); return Number.isFinite(w) && w <= (s.bankTo ?? 70); };
  const done = []; const sold = []; const listed = []; let note = ''; let moved = false; let vaultsBought = 0;
  const abort = () => !g.win || g.win.isDestroyed() || g.status !== 'online' || g.bossTrip || HUB.WORLD_ARENAS.has(HUB.mapOf(g)) || HUB.inRaid(g);
  const go = async (act) => { g.bankBusy.phase = 'go'; moved = true; const r = await HUB.goToNpc(id, g, { act, stop: abort }); if (!r.ok) note = abort() ? 'มีงานที่สำคัญกว่าเข้ามา (บอส/Raid) · หยุดไว้ก่อน' : r.error; return r.ok; };
  let atShop = false; let junkSold = 0; g.soldSilver = 0;
  try {
    // 0) the monster junk first (the kills' Gold, and most of the weight): all of it, from where it stands with Premium, else at the merchant
    if (junk.length) {
      g.bankBusy.phase = 'junk';
      for (const it of junk) {
        if (abort()) break;
        const qty = g.adapter.inv.get(it.id) || 0; if (!(qty > 0)) continue;
        let r = await sellOne(id, g, it.id, qty); // eslint-disable-line no-await-in-loop
        if (!r.ok && r.premium && !atShop) { if (!(await go('sell'))) break; atShop = true; r = await sellOne(id, g, it.id, qty); } // eslint-disable-line no-await-in-loop
        if (!r.ok) { note = r.why || 'ขายขยะไม่สำเร็จ'; break; }
        junkSold += qty;
        await HUB.sleep(150); // eslint-disable-line no-await-in-loop
      }
      if (junkSold) { sold.push(`ขยะมอน ${junkSold} ชิ้น`); HUB.log.info(`acc ${id}: sold ${junkSold} monster junk to the NPC shop for ${g.soldSilver || 0} G`); }
    }
    // 1) cheap gear to the NPC shop: from where it stands with Premium, else at the merchant
    if (toSell.length) {
      g.bankBusy.phase = 'sell';
      for (const it of toSell) {
        if (abort() || light()) break;
        if (!g.adapter.inv.has(it.id)) continue;
        let r = await sellOne(id, g, it.id, it.qty); // eslint-disable-line no-await-in-loop // eslint-disable-line no-await-in-loop
        if (!r.ok && r.premium && !atShop) { if (!(await go('sell'))) break; atShop = true; r = await sellOne(id, g, it.id, it.qty); } // eslint-disable-line no-await-in-loop
        if (!r.ok) { note = r.why || 'ขายไม่สำเร็จ'; break; }
        sold.push(it.label);
        await HUB.sleep(200); // eslint-disable-line no-await-in-loop
      }
      if (sold.length) HUB.log.info(`acc ${id}: sold ${sold.length} cheap piece(s) to the NPC shop (under ${(s.sellBelow ?? 100000).toLocaleString('en-US')} G each) for ${g.soldSilver || 0} G`);
    }
    // 2) dear gear on the central market at its known price (Premium only; the game refuses what it will not take)
    if (toList.length && !light() && !abort()) {
      g.bankBusy.phase = 'list';
      const mine = g.myListings && g.myListings.list ? g.myListings.list.length : null;
      let room = Math.min(5, mine == null ? 3 : Math.max(0, 40 - mine));
      for (const it of toList) {
        if (room <= 0 || abort() || light()) break;
        if (!g.adapter.inv.has(it.id)) continue;
        const r = await HUB.gameCommand(id, 'marketList', { itemId: it.id, qty: it.qty, unitPrice: Math.round(it.price) }); // eslint-disable-line no-await-in-loop
        if (!r || !r.ok) { HUB.log.info(`acc ${id}: market list ${it.label}: ${(r && r.error) || 'refused'} -> stop listing this trip`); break; }
        listed.push(`${it.label} ${Math.round(it.price).toLocaleString('en-US')}`); room--;
        await HUB.sleep(600); // eslint-disable-line no-await-in-loop
      }
    }
    // 3) the bank for what is left worth keeping
    const todo = HUB.bankCandidates(g);
    if (todo.length && !light() && !abort()) {
      g.bankBusy.phase = 'bank';
      const sinceQ = Date.now(); await HUB.sendInput(id, { type: 'bankQuery' });
      let bank = await waitBank(g, sinceQ);
      if (!bank) note = 'คลังไม่ตอบ';
      else {
        const canBuy = () => s.bankBuyVault !== false && HUB.vaultPrice(bank.vaults.length) != null;
        if (!freeSlots(bank).some((n) => n > 0) && !canBuy()) note = 'คลังเต็มทุกคลัง';
        else {
          // the remote bank bag (or already next to the keeper): deposit where it stands
          let here = (g.adapter.remoteBankUntil || 0) > Date.now();
          const npcHere = await HUB.findNpc(g, { act: 'bank' });
          if (!here && npcHere && Math.hypot(npcHere.me[0] - npcHere.x, npcHere.me[1] - npcHere.y) <= 2.5) here = true;
          if (!here) { const sinceT = Date.now(); if (await go('bank')) bank = (await waitBank(g, sinceT)) || bank; else bank = null; }
          // 4) every vault full: one more for Gold (vaults 2-5), keeping goldKeep in hand
          while (bank && !freeSlots(bank).some((n) => n > 0) && canBuy() && !abort()) {
            const price = HUB.vaultPrice(bank.vaults.length); const gold = await goldOf(g); // eslint-disable-line no-await-in-loop
            const keep = s.goldKeep ?? 500000;
            if (gold == null || gold < price + keep) { note = `คลังเต็ม · Gold ไม่พอเปิดคลัง ${bank.vaults.length + 1} (${price.toLocaleString('en-US')} G + เก็บไว้ ${keep.toLocaleString('en-US')})`; break; }
            const n0 = bank.vaults.length; const sinceB = Date.now();
            await HUB.sendInput(id, { type: 'bankBuyVault' }); // eslint-disable-line no-await-in-loop
            await HUB.sleep(800); await HUB.sendInput(id, { type: 'bankQuery' }); // eslint-disable-line no-await-in-loop
            const b2 = await waitBank(g, sinceB); // eslint-disable-line no-await-in-loop
            if (!b2 || b2.vaults.length <= n0) { note = (g.lastNotice && g.lastNotice.at >= sinceB ? g.lastNotice.text : '') || 'เปิดคลังเพิ่มไม่สำเร็จ'; break; }
            bank = b2; vaultsBought++;
            HUB.log.info(`acc ${id}: bank full -> bought vault ${b2.vaults.length} for ${price} G (Gold ${gold} -> ~${gold - price})`);
            HUB.notify(id, 'bank', `🏦 คลังเต็ม: เปิดคลังที่ ${b2.vaults.length} ให้แล้ว ${price.toLocaleString('en-US')} Gold (เพิ่ม 100 ช่อง)`);
          }
          if (bank && freeSlots(bank).some((n) => n > 0)) {
            g.bankBusy.phase = 'deposit';
            const room = freeSlots(bank); let v = room.findIndex((n) => n > 0);
            for (const it of todo) {
              if (abort()) { note = 'มีงานที่สำคัญกว่าเข้ามา (บอส/Raid)'; break; }
              while (v >= 0 && v < room.length && room[v] <= 0) v++;
              if (v < 0 || v >= room.length) { note = 'คลังเต็มแล้ว'; break; }
              if (!g.adapter.inv.has(it.id)) continue;
              const r = await deposit(id, g, v, it.id, it.qty); // eslint-disable-line no-await-in-loop
              if (!r.ok) { note = r.why || 'ฝากไม่สำเร็จ'; break; }
              room[v]--; done.push(it.label);
              if (light()) break;
              await HUB.sleep(250); // eslint-disable-line no-await-in-loop
            }
            g.bankLeft = room.reduce((x, y) => x + y, 0);
          } else if (bank && !note) note = 'คลังเต็มทุกคลัง';
        }
      }
    }
    const w1 = Number(g.data.stats.weightPct);
    const pct = (w) => (Number.isFinite(w) ? Math.round(w) : '?');
    const left = g.bankLeft;
    const parts = [sold.length && `ขาย NPC ${sold.length} ชิ้น ${(g.soldSilver || 0).toLocaleString('en-US')} G`, listed.length && `ลงตลาด ${listed.length} ชิ้น`, done.length && `ฝากคลัง ${done.length} ชิ้น`, vaultsBought && `เปิดคลังเพิ่ม ${vaultsBought}`].filter(Boolean);
    HUB.log.info(`acc ${id}: bag (${why}) sold ${sold.length}, listed ${listed.length}${listed.length ? ' [' + listed.slice(0, 3).join(', ') + ']' : ''}, deposited ${done.length}${done.length ? ' [' + done.slice(0, 5).join(', ') + (done.length > 5 ? ', …' : '') + ']' : ''} · weight ${pct(w0)}% -> ${pct(w1)}%${left != null ? ` · ${left} bank slot(s) left` : ''}${note ? ' · ' + note : ''}`);
    const any = sold.length + listed.length + done.length > 0;
    g.sysBank = { ok: any, why: any ? parts.join(' · ') + (left != null ? ` · คลังเหลือ ${left} ช่อง` : '') : note, at: Date.now() };
    if (any) {
      g.data.log('other', `🏦 กระเป๋าเต็ม: ${parts.join(' · ')} · กระเป๋า ${pct(w0)}% → ${pct(w1)}%`);
      HUB.notify(id, 'bank', `🏦 กระเป๋าเต็ม: ${parts.join(' · ')} · กระเป๋า ${pct(w0)}% → ${pct(w1)}%${left != null ? ` · คลังเหลือ ${left} ช่อง` : ''}${note ? ' · ' + note : ''}`);
    }
    const full = /คลังเต็ม/.test(note);
    return any ? { ok: true, deposited: done.length, sold: sold.length, listed: listed.length, left, full: full && !light() } : { ok: false, error: note || 'ไม่ได้ทำอะไร', full };
  } finally {
    // back to where it farmed (the way-back walk of farm.js: warp, walk to the spot, AUTO on)
    if (moved && from && from.map && !HUB.inRaid(g)) g.loopBack = { map: from.map, x: from.x, y: from.y, at: Date.now(), done: false, why: 'bank' };
    else if (moved) await HUB.setAuto(id, true);
    g.bankBusy = null; HUB.pushState();
  }
};

// sell every junk stack where the character stands (the game's HUD sell: Premium only; a refusal stops remote tries for 6 h)
async function sellJunkHere(id, g, w = Number(g.data.stats.weightPct)) {
  const junk = HUB.junkStacks(g); if (!junk.length) return { ok: false, error: 'ไม่มีขยะมอนในกระเป๋า' };
  g.junkBusy = true; g.soldSilver = 0;
  let n = 0; let why = '';
  try {
    for (const it of junk) {
      const qty = g.adapter.inv.get(it.id) || 0; if (!(qty > 0)) continue;
      const r = await sellOne(id, g, it.id, qty); // eslint-disable-line no-await-in-loop
      if (!r.ok) { why = r.why || 'ขายไม่สำเร็จ'; if (r.premium) g.junkRemoteNoUntil = Date.now() + 6 * 3600000; break; }
      n += qty; await HUB.sleep(150); // eslint-disable-line no-await-in-loop
    }
  } finally { g.junkBusy = false; }
  const gold = g.soldSilver || 0;
  if (n) { g.sysJunk = { ok: true, why: `ขายขยะมอน ${n} ชิ้น ได้ ${gold.toLocaleString('en-US')} G`, at: Date.now() }; HUB.log.info(`acc ${id}: junk: sold ${n} piece(s) where it stands for ${gold} G (bag ${w}%)`); if (HUB.selftest && HUB.selftest.count) HUB.selftest.count(id, 'junkSold', n); }
  else if (why) { g.sysJunk = { ok: false, why, at: Date.now() }; HUB.log.info(`acc ${id}: junk: not sold (${why})`); }
  HUB.pushState();
  return n ? { ok: true, n, gold, partial: !!why } : { ok: false, error: why || 'ไม่ได้ขาย' };
}
// the player asked (Telegram / dashboard): Premium sells where it stands; without Premium the merchant is the only way
HUB.junkSellNow = async function junkSellNow(id) {
  const g = HUB.games.get(id); if (!g || !g.inGame || g.demo || g.status !== 'online') return { ok: false, error: 'ยังไม่ได้เข้าเกม' };
  if (g.junkBusy || g.bankBusy) return { ok: false, error: 'กำลังขาย/ฝากของอยู่' };
  if (!HUB.isPremium(id, g)) return { ok: false, error: 'ไม่มี Premium: เกมให้ขายที่ร้านค้าในเมืองเท่านั้น (วาร์ปเข้าเมืองต้อง Premium)' };
  return sellJunkHere(id, g);
};

// every minute: a Premium account farming with the bag at junkSellAt % or more sells its monster junk where it stands (the game's own
// HUD sell, Premium only: no travel, AUTO keeps fighting). Without Premium the bag-full trip sells it at the merchant (step 0 above).
HUB.junkTick = async function junkTick() {
  const s = HUB.store.data.settings; if (s.autoJunk === false) return;
  const now = Date.now();
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online' || g.bankBusy || g.junkBusy || g.data.stats.dead) continue;
    if (!HUB.isPremium(id, g) || (g.junkRemoteNoUntil && now < g.junkRemoteNoUntil)) continue;
    const w = Number(g.data.stats.weightPct); if (!Number.isFinite(w) || w < (s.junkSellAt ?? 60)) continue;
    if (g.junkNextAt && now < g.junkNextAt) continue;
    if (HUB.WORLD_ARENAS.has(HUB.mapOf(g)) || HUB.inRaid(g) || g.bossTrip) continue;
    const junk = HUB.junkStacks(g); if (!junk.length) continue;
    g.junkNextAt = now + 10 * 60000;
    await sellJunkHere(id, g, w);
    HUB.pushState();
  }
};

// every minute: an account farming unattended with the bag at or over bankAt % goes to the bank (at most every 20 minutes; a full bank
// or nothing to put in = no new try for 6 hours, said once)
HUB.bankTick = function bankTick() {
  const s = HUB.store.data.settings; if (s.bankTrip === false) return;
  const now = Date.now();
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online' || g.bankBusy || g.data.stats.dead) continue;
    const w = Number(g.data.stats.weightPct); if (!Number.isFinite(w) || w < (s.bankAt ?? 95)) continue;
    if (!HUB.isFieldMap(HUB.mapOf(g))) continue; // farming, not in a town / boss room / raid
    if (HUB.driverOf(g)) continue; // something else runs the character
    if (g.win && !g.win.isDestroyed() && g.win.isFocused()) continue; // the player is at the game: maybe on purpose
    if (g.bankNextAt && now < g.bankNextAt) continue;
    g.bankNextAt = now + 20 * 60000;
    HUB.bankTrip(id, 'bag full').then((r) => {
      if (r.ok && !r.full) return;
      if (r.ok) { g.bankNextAt = Date.now() + 6 * 3600000; HUB.notify(id, 'bank', '🏦 คลังเต็มทุกคลังแล้ว (คลัง 6 ขึ้นไปต้องใช้เพชร โปรแกรมไม่ซื้อให้) · ขาย/ย่อยของในคลังเพื่อให้ฝากต่อได้'); return; }
      g.bankNextAt = Date.now() + 6 * 3600000;
      HUB.log.info(`acc ${id}: bank trip: ${r.error}`);
      g.sysBank = { ok: false, why: r.error, at: Date.now() };
      HUB.notify(id, 'bank', r.full ? '🏦 กระเป๋าเต็มแต่คลังเต็มทุกคลังแล้ว (คลัง 6 ขึ้นไปต้องใช้เพชร โปรแกรมไม่ซื้อให้) · ขาย/ย่อยของในคลังเพื่อให้ฝากต่อได้' : `🏦 กระเป๋าเต็ม ฝากของเข้าคลังไม่ได้: ${r.error}`);
    }).catch((e) => { g.bankBusy = null; HUB.log.warn(`acc ${id}: bank trip: ${e.message}`); });
  }
};
