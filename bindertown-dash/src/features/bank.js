const HUB = require('../core/hub');

// ---------- bag full while farming unattended: put the valuable gear into the bank, then back to the farming spot ----------
// A log (3-4 Dec): three accounts farmed for hours at 100% bag weight, so nothing more could be picked up; most of the weight was gear
// worth keeping (Tier 10+, Epic, unpriced), the kind the guard protects and must never salvage. The bank takes it with no weight.
// Checked against the live game (4 Dec): the bank works only next to the town's bank keeper (the NPC whose act is 'bank'), or anywhere
// while the diamond-shop "remote bank bag" runs; a deposit from farther gets the notice "Bank ใช้ได้ที่ผู้ดูแลคลังในเมือง…". The game's
// own deposit message is { type: 'bankItem', action: 'deposit', vault, itemId, qty }, answered by a fresh 'bank' list.
// Game code: a vault has 100 slots and no weight limit; the first vault is free, more cost Gold / diamonds (never bought here).
// What goes in: unworn gear the guard would keep (its "lock" or "keep" verdict, locked pieces included). Never potions, cards,
// materials or junk the guard would salvage. Nothing is sold, salvaged or dropped: everything stays the player's, in the bank.
const VAULT_SLOTS = 100;
HUB.bankCandidates = function bankCandidates(g) {
  const inv = g.adapter && g.adapter.inv ? [...g.adapter.inv] : [];
  const out = [];
  for (const [id, qty] of inv) {
    if (!(qty > 0) || !String(id).includes('#')) continue; // gear pieces only (one slot each)
    if (g.adapter.bound && g.adapter.bound.has && g.adapter.bound.has(id)) continue; // bound to the character: keep at hand
    const v = HUB.guardRules(g, id);
    if (v.action === 'salvage' && !g.adapter.locks.has(id)) continue; // the guard's junk stays in the bag (its own rules decide)
    out.push({ id, qty, label: HUB.pretty(HUB.baseOf(id)), price: v.price || 0, tier: v.tier || 0 });
  }
  // heaviest kinds first is not known per piece: highest Tier first (the heavy late-game gear), then price
  return out.sort((a, b) => (b.tier - a.tier) || (b.price - a.price));
};
const freeSlots = (bank) => (bank && bank.vaults ? bank.vaults.map((v) => Math.max(0, VAULT_SLOTS - v.length)) : []);
const BANK_NPC_JS = `(() => { try { const g = window.__game; const n = (g.npcs() || []).find((x) => x.act === 'bank'); const me = g.me(); return n ? { id: n.id, x: n.x, y: n.y, me: [me.x, me.y] } : null; } catch (e) { return null; } })()`;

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
  const todo = HUB.bankCandidates(g);
  if (!todo.length) return { ok: false, error: 'ไม่มีอุปกรณ์ที่ควรฝาก (ของที่เหลือเป็นยา/วัตถุดิบ หรือของที่ระบบย่อยจะย่อย)' };
  g.bankBusy = { at: Date.now(), phase: 'start' };
  const map0 = HUB.mapOf(g); const self = (g.data.world && g.data.world.self) || {};
  const from = HUB.isFieldMap(map0) ? { map: map0, x: self.x != null ? Math.round(self.x) : null, y: self.y != null ? Math.round(self.y) : null } : g.farmSpot ? { ...g.farmSpot } : null;
  const w0 = Number(g.data.stats.weightPct);
  const done = []; let note = ''; let moved = false;
  const abort = () => !g.win || g.win.isDestroyed() || g.status !== 'online' || g.bossTrip || HUB.WORLD_ARENAS.has(HUB.mapOf(g)) || HUB.inRaid(g);
  try {
    const sinceQ = Date.now(); await HUB.sendInput(id, { type: 'bankQuery' });
    let bank = await waitBank(g, sinceQ);
    if (!bank) { note = 'คลังไม่ตอบ'; return { ok: false, error: note }; }
    if (!freeSlots(bank).some((n) => n > 0)) { note = 'คลังเต็มทุกคลัง'; return { ok: false, error: note, full: true }; }
    // 1) the remote bank bag (or already next to the keeper): try one deposit where it stands
    const firstVault = freeSlots(bank).findIndex((n) => n > 0);
    let here = (g.adapter.remoteBankUntil || 0) > Date.now();
    const npcHere = await HUB.pageRun(g, BANK_NPC_JS, 'BANK_NPC_JS');
    if (!here && npcHere && Math.hypot(npcHere.me[0] - npcHere.x, npcHere.me[1] - npcHere.y) <= 2.5) here = true;
    if (!here) {
      // 2) to the town's bank keeper: AUTO off, warp to the town (Premium) if this map has none, walk, talk
      g.bankBusy.phase = 'go';
      if ((await HUB.liveUi(id)).auto) await HUB.gameCommand(id, 'auto', {});
      moved = true;
      let npc = npcHere;
      if (!npc) {
        const town = HUB.townFor ? HUB.townFor(map0) : null;
        if (!town || !HUB.isPremium(id, g)) { note = 'ไม่ได้อยู่ในเมืองและวาร์ปเข้าเมืองไม่ได้ (ต้อง Premium)'; return { ok: false, error: note }; }
        await HUB.warpGap(g); await HUB.sendInput(id, { type: 'warpTo', mapId: town }); g.lastWarpAt = Date.now();
        for (let i = 0; i < 25 && !(npc = await HUB.pageRun(g, BANK_NPC_JS, 'BANK_NPC_JS')); i++) { if (abort()) break; await HUB.sleep(1000); } // eslint-disable-line no-await-in-loop
        if (!npc) { note = `ไม่เจอผู้ดูแลคลังใน ${HUB.mapName(HUB.mapOf(g))}`; return { ok: false, error: note }; }
      }
      for (let i = 0; i < 30; i++) { // walk next to the keeper (up to ~45 s)
        if (abort()) { note = 'มีงานที่สำคัญกว่าเข้ามา (บอส/Raid) · หยุดไว้ก่อน'; return { ok: false, error: note }; }
        const now = await HUB.pageRun(g, BANK_NPC_JS, 'BANK_NPC_JS'); if (!now) break; // eslint-disable-line no-await-in-loop
        if (Math.hypot(now.me[0] - now.x, now.me[1] - now.y) <= 2.5) { npc = now; break; }
        await HUB.sendInput(id, { type: 'moveTo', x: now.x + 1, y: now.y }); // eslint-disable-line no-await-in-loop
        await HUB.sleep(1500); // eslint-disable-line no-await-in-loop
      }
      const sinceT = Date.now();
      await HUB.pageRun(g, `(() => { try { window.__game.talk(${JSON.stringify(npc.id)}); return true; } catch (e) { return false; } })()`, 'talk bank');
      bank = (await waitBank(g, sinceT)) || bank;
    }
    // 3) deposit, a piece at a time like the game's own button, into the vaults with room; stop at the target weight
    g.bankBusy.phase = 'deposit';
    const room = freeSlots(bank); let v = room.findIndex((n) => n > 0); if (v < 0) v = firstVault;
    for (const it of todo) {
      if (abort()) { note = 'มีงานที่สำคัญกว่าเข้ามา (บอส/Raid)'; break; }
      while (v >= 0 && v < room.length && room[v] <= 0) v++;
      if (v < 0 || v >= room.length) { note = 'คลังเต็มแล้ว'; break; }
      if (!g.adapter.inv.has(it.id)) continue;
      const r = await deposit(id, g, v, it.id, it.qty); // eslint-disable-line no-await-in-loop
      if (!r.ok) { note = r.why || 'ฝากไม่สำเร็จ'; break; }
      room[v]--; done.push(it.label);
      const w = Number(g.data.stats.weightPct);
      if (Number.isFinite(w) && w <= (s.bankTo ?? 70)) break;
      await HUB.sleep(250); // eslint-disable-line no-await-in-loop
    }
    const left = room.reduce((a, b) => a + b, 0);
    const w1 = Number(g.data.stats.weightPct);
    HUB.log.info(`acc ${id}: bank (${why}) deposited ${done.length} piece(s)${done.length ? ' [' + done.slice(0, 5).join(', ') + (done.length > 5 ? ', …' : '') + ']' : ''} · weight ${Number.isFinite(w0) ? Math.round(w0) : '?'}% -> ${Number.isFinite(w1) ? Math.round(w1) : '?'}% · ${left} bank slot(s) left${note ? ' · ' + note : ''}`);
    g.sysBank = { ok: done.length > 0, why: done.length ? `ฝาก ${done.length} ชิ้น · คลังเหลือ ${left} ช่อง` : note, at: Date.now() };
    if (done.length) {
      g.data.log('other', `🏦 ฝากอุปกรณ์เข้าคลัง ${done.length} ชิ้น · กระเป๋า ${Number.isFinite(w0) ? Math.round(w0) : '?'}% → ${Number.isFinite(w1) ? Math.round(w1) : '?'}%`);
      HUB.notify(id, 'bank', `🏦 กระเป๋าเต็ม: ฝากอุปกรณ์เข้าคลังให้แล้ว ${done.length} ชิ้น (${done.slice(0, 3).join(', ')}${done.length > 3 ? ' …' : ''}) · กระเป๋า ${Number.isFinite(w0) ? Math.round(w0) : '?'}% → ${Number.isFinite(w1) ? Math.round(w1) : '?'}% · คลังเหลือ ${left} ช่อง${note ? ' · ' + note : ''}`);
    }
    if (left <= 0) return { ok: done.length > 0, deposited: done.length, full: true, error: note };
    return done.length ? { ok: true, deposited: done.length, left } : { ok: false, error: note || 'ไม่ได้ฝากอะไร' };
  } finally {
    // back to where it farmed (the way-back walk of farm.js: warp, walk to the spot, AUTO on)
    if (moved && from && from.map && !HUB.inRaid(g)) g.loopBack = { map: from.map, x: from.x, y: from.y, at: Date.now(), done: false, why: 'bank' };
    else if (moved && !(await HUB.liveUi(id)).auto) await HUB.gameCommand(id, 'auto', {});
    g.bankBusy = null; HUB.pushState();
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
    if (HUB.driverOf(g) || g.travelling || (g.turbo && g.turbo.running)) continue; // something else runs the character
    if (g.win && !g.win.isDestroyed() && g.win.isFocused()) continue; // the player is at the game: maybe on purpose
    if (g.bankNextAt && now < g.bankNextAt) continue;
    g.bankNextAt = now + 20 * 60000;
    HUB.bankTrip(id, 'bag full').then((r) => {
      if (r.ok) return;
      g.bankNextAt = Date.now() + 6 * 3600000;
      HUB.log.info(`acc ${id}: bank trip: ${r.error}`);
      g.sysBank = { ok: false, why: r.error, at: Date.now() };
      HUB.notify(id, 'bank', r.full ? '🏦 กระเป๋าเต็มแต่คลังเต็มทุกคลังแล้ว · เปิดคลังเพิ่มหรือขาย/ย่อยของในคลัง (โปรแกรมไม่ซื้อคลังให้)' : `🏦 กระเป๋าเต็ม ฝากของเข้าคลังไม่ได้: ${r.error}`);
    }).catch((e) => { g.bankBusy = null; HUB.log.warn(`acc ${id}: bank trip: ${e.message}`); });
  }
};
