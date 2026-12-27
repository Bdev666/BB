const HUB = require('../core/hub');
const blockedWhy = require('./item-protection');

// ---------- commands from the Dashboard ----------
// Only what the player presses. Each goes out the way the game's own UI sends it:
// a click on the game's own button, the game's own window.__game helpers, or the
// same 'input' message the game client sends.
// Every warp the game allows is under one cooldown (the world boss warp in, the town warp before it, the warp out of the
// arena and the one back to the farm map are the same kind), so they are paced together: HUB.warpGap waits until the last
// one is old enough, and any notice that names a wait ("N s") makes the next one wait that long.
const WARP_TYPES = new Set(['warpTo', 'worldBossWarp', 'arenaWarp', 'sparringWarp', 'trainingWarp', 'partyGoto']);
HUB.markWarp = (g) => { g.lastWarpAt = Date.now(); };
HUB.warpGap = async function warpGap(g, minMs = 4000) {
  for (let i = 0; i < 120; i++) { // 60 s at most
    const need = Math.max(minMs, g.warpWaitMs || 0) - (Date.now() - (g.lastWarpAt || 0));
    if (need <= 0) return;
    await HUB.sleep(Math.min(500, need));
  }
};
HUB.sendInput = function sendInput(id, obj) {
  const g = HUB.rt(id);
  if (obj && WARP_TYPES.has(obj.type)) HUB.markWarp(g);
  if (!g.win || g.win.isDestroyed()) return Promise.resolve(false);
  if (HUB.auditGate && !HUB.auditGate(id, obj)) return Promise.resolve(false); // the program reviewer (auditor.js): the player's rules, last
  const b64 = HUB.encodeInput(obj).toString('base64');
  return g.win.webContents.executeJavaScript(`window.__bdSend ? window.__bdSend(${JSON.stringify(b64)}) : false`, true).catch(() => false);
};

// ---------- the death screen ----------
// One reader and one presser for every respawn (the player's button, Telegram, the watcher, the backup). Only the game's two
// named buttons are ever pressed: #drespawnhere (up on the spot, maybe for Gold) and #drespawn (back to town). No "first
// button" fallback, and no message sent past the screen: what the game does not offer, BinderDash does not do.
// opt.choice: none = read only · 'here' · 'town' · 'auto' (here when allowed or free, else town)
// opt.allowPaid: the player's "respawn here (costs Gold)" setting is on · opt.maxGold: the price the player just confirmed
// Runs inside the game page (sent as text): no outside names.
function respawnPage(opt) {
  const shown = (e) => !!e && !e.hidden && getComputedStyle(e).display !== 'none';
  const o = document.getElementById('deathoverlay');
  let me = null; try { me = window.__game && window.__game.me(); } catch { /* not ready */ }
  const dead = me ? me.state === 'dead' || me.hp <= 0 : null;
  if (shown(o) && dead === false) { if (o.style) o.style.display = 'none'; return { dead: false, stale: true }; } // left over on a living character
  if (!shown(o) && !dead) return { dead: false };
  const named = (id) => { const b = shown(o) ? document.getElementById(id) : null; return shown(b) ? b : null; };
  const hereB = named('drespawnhere'); const townB = named('drespawn');
  let here = null;
  if (hereB) {
    const small = hereB.querySelector ? hereB.querySelector('small') : null;
    const t = String((small || hereB).textContent || '').replace(/^\s*(เกิดที่เดิม|Respawn here)/i, '').trim();
    const paid = /^([\d,]+)\s*(G|Gold)?$/i.exec(t);
    // free only when the price line says exactly that ("ไม่ฟรี" or any other wording = unknown)
    here = { disabled: !!hereB.disabled, cost: /^(ฟรี|free)(\s*\([^)]*\))?$/i.test(t) ? 0 : paid ? Number(paid[1].replace(/,/g, '')) : null };
  }
  const info = { dead: true, here, town: townB ? { disabled: !!townB.disabled } : null };
  if (!opt.choice) return info;
  let pick = opt.choice;
  if (pick === 'auto') pick = opt.allowPaid || (here && here.cost === 0) ? 'here' : 'town';
  const button = pick === 'here' ? hereB : townB;
  if (!button) return { ...info, pick, why: 'missing' };
  if (button.disabled) return { ...info, pick, why: 'disabled' };
  if (pick === 'here') {
    if (here.cost === null) return { ...info, pick, why: 'unknownCost' };
    if (here.cost > 0 && !opt.allowPaid && !(here.cost <= opt.maxGold)) return { ...info, pick, why: 'paid' };
  }
  button.click();
  return { ...info, pick, clicked: true };
}
const RESPAWN_WHY = {
  missing: 'หน้าตายของเกมยังไม่มีปุ่มที่ต้องการ · ไม่กดปุ่มอื่นแทน',
  disabled: 'เกมยังปิดปุ่มนี้อยู่ (รอเวลา หรือ Gold ไม่พอ)',
  unknownCost: 'อ่านค่าเกิดที่เดิมไม่ได้ · ตรวจในหน้าเกม',
  paid: 'เกิดที่เดิมต้องเสีย Gold เกินที่ยืนยันไว้ · ไม่ได้กด',
};
HUB.respawnAllowsPaid = () => HUB.store?.data?.settings?.autoRespawnHere === true;
HUB.respawnScreen = (g, opt = {}) => HUB.pageRun(g, `(${respawnPage})(${JSON.stringify(opt)})`, 'respawnPage');
async function respawn(g, arg) {
  const opt = arg.choice === 'here' ? { choice: 'here', maxGold: Number(arg.maxGold) || 0 }
    : arg.choice === 'town' ? { choice: 'town' }
      : { choice: arg.hereOnly ? 'here' : 'auto', allowPaid: HUB.respawnAllowsPaid() };
  const r = await HUB.respawnScreen(g, opt);
  if (!r) return { ok: false, error: 'อ่านหน้าเกมไม่ได้ ลองใหม่' };
  if (!r.dead) return { ok: false, error: 'ตัวละครไม่ได้ตายอยู่' };
  if (!r.clicked) return { ok: false, error: RESPAWN_WHY[r.why] || 'ยังกดเกิดไม่ได้' };
  // pressed is not up again: only the character standing counts
  for (let i = 0; i < 16; i++) {
    const alive = await g.win.webContents.executeJavaScript(`(() => { const m = window.__game && window.__game.me(); return !!(m && m.hp > 0 && m.state !== 'dead'); })()`, true).catch(() => false);
    if (alive === true) return { ok: true, pick: r.pick };
    await HUB.sleep(500);
  }
  return { ok: false, pending: true, error: 'กดปุ่มแล้ว แต่เกมยังไม่ยืนยันว่าตัวละครฟื้น' };
}

// ---------- travel the player asked for on the Dashboard ----------
// The destination must be a town or farm map BinderDash knows; whether there is a way is the game's own world map's answer.
async function travelCommand(id, g, cmd, arg) {
  const map = String(arg.map || '');
  const info = HUB.mapInfo && HUB.mapInfo(map);
  if (!info || info.kind === 'special') return { ok: false, error: 'ยังไม่มีเส้นทางที่ยืนยันสำหรับแมพนี้' };
  if (HUB.mapOf(g) === map) return { ok: false, error: `อยู่ที่ ${info.name} แล้ว` };
  if (cmd === 'travel') await HUB.pvpCancel?.(id, 'ผู้เล่นสั่งเดินทางเอง', { release: true });
  const drive = HUB.driverOf(g);
  const busy = (drive === 'pvp' ? null : drive) || (g.bagBusy ? 'material' : null);
  if (busy) return { ok: false, error: `รอ: กำลัง${HUB.DRIVE_TH[busy]}` };
  if (cmd === 'travelOptions') return HUB.travelOptions(g, map);
  const mode = ['walk', 'freeWarp', 'paidWarp'].includes(arg.mode) ? arg.mode : null;
  if (!mode) return { ok: false, error: 'เลือกวิธีเดินทางก่อน' };
  HUB.farmPlanStop?.(id, 'ผู้เล่นสั่งเดินทางเอง');
  const r = await HUB.travelTo(id, g, map, null, { mode, maxGold: Number(arg.maxGold) || 0 });
  if (r.ok) HUB.watchArrival(id, g, map);
  return r;
}

const priceAsked = new Map(); // itemId -> time
// force: true = ask even if this piece was asked in the last 10 minutes; 'live' = always a new answer from the market (the price checker)
HUB.requestPrice = function requestPrice(id, itemId, force = false) {
  const last = priceAsked.get(itemId) || 0;
  if (!force && Date.now() - last < 10 * 60 * 1000) return Promise.resolve(true);
  // the market bot: the same kind + grade answered a moment ago (or on its way) = no new ask. Not for a drop waiting for its
  // "valuable" notice (that one needs the answer event) and not for the price checker.
  const g0 = HUB.rt(id);
  if (force !== 'live' && HUB.marketServe && !(g0.valuableWait && g0.valuableWait.has(itemId)) && HUB.marketServe(itemId)) return Promise.resolve(true);
  priceAsked.set(itemId, Date.now());
  // remember what was asked: the board may answer with its own id for the kind + grade (not the bag piece's id)
  const g = HUB.rt(id); g.priceAsks = (g.priceAsks || []).filter((a) => Date.now() - a.at < 8000); g.priceAsks.push({ id: itemId, at: Date.now() });
  // the market board's item view (kind + grade): what the game's market window asks for
  const ok = HUB.sendInput(id, { ...HUB.MARKET_FILTER, type: 'marketItem', itemId, loff: 0 });
  // and the sell window's own guide for this exact piece: each sale of 30 days + every listed price (what the game's "ราคาประเมิน" uses)
  if (String(itemId).includes('#')) setTimeout(() => { try { HUB.sendInput(id, { type: 'marketGuide', itemId }); } catch { /* the board answer is enough */ } }, 250);
  return ok;
};

HUB.gameCommand = async function gameCommand(id, cmd, arg) {
  if (cmd === 'respawn') await HUB.pvpCancel?.(id, 'ผู้เล่นสั่งเกิดเอง');
  const original = HUB.rt(id);
  const originalAdapter = original.adapter;
  const posting = cmd === 'marketList' ? original : null;
  if (posting?.marketPosting) return { ok: false, error: 'รอตลาดตอบรายการก่อนหน้า' };
  if (posting) posting.marketPosting = arg.itemId;
  let r;
  try { r = await HUB.runCommand(id, cmd, arg); }
  finally { if (posting) posting.marketPosting = null; }
  if (cmd === 'salvage' && r.ok) {
    const game = original;
    const adapter = originalAdapter;
    let confirmed = [];
    for (let attempt = 0; attempt <= 15; attempt++) {
      if (HUB.rt(id) !== game || !game.inGame || game.status !== 'online' || game.adapter !== adapter || !adapter.inv) {
        confirmed = [];
        break;
      }
      confirmed = r.sent.filter(key => !adapter.inv.has(key));
      if (confirmed.length === r.sent.length || attempt === 15) break;
      await HUB.sleep(200);
    }
    return { ok: confirmed.length > 0, confirmed, error: confirmed.length ? '' : 'ยังยืนยันการย่อยไม่ได้' };
  }
  if (!r.ok || !['sell', 'sellEtc', 'chat'].includes(cmd)) return r;
  // the game answers refusals with a notice ("ซื้อ/ขายผ่าน HUD ได้เฉพาะ Premium ..."): pass it on
  const g = HUB.rt(id);
  const sentAt = Date.now();
  await HUB.sleep(1500);
  if (g.lastNotice && g.lastNotice.at >= sentAt) return { ok: false, error: g.lastNotice.text };
  return r;
};

HUB.runCommand = async function runCommand(id, cmd, arg, canContinue = () => true) {
  const g = HUB.rt(id);
  if (!g.win || g.win.isDestroyed()) return { ok: false, error: 'เปิดเกมบัญชีนี้ก่อน' };
  if (!g.inGame) return { ok: false, error: 'ยังไม่ได้เข้าเกม' };
  const js = (code) => g.win.webContents.executeJavaScript(code, true).catch(() => false);
  const click = (sel) => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find((x) => x.offsetParent || x.id === 'autobig'); if (!b) return false; b.click(); return true; })()`);
  let ok = false;
  switch (cmd) {
    case 'auto':
    case 'sleep': {
      const before = await HUB.liveUi(id);
      ok = await click(cmd === 'auto' ? '#autobig' : '#autoeco');
      if (ok) {
        await HUB.sleep(400);
        const after = await HUB.liveUi(id);
        Object.assign(g.data.stats, { auto: after.auto, sleeping: after.sleeping });
        if (cmd === 'auto' && after.auto === before.auto) return { ok: false, error: `เกมไม่${before.auto ? 'ปิด' : 'เปิด'} AUTO ให้ (เช่น อยู่ในเมือง ตัวละครตาย หรือกำลังวาร์ป)` };
      }
      break;
    }
    case 'respawn': {
      const r = await respawn(g, arg || {});
      HUB.log.info(`acc ${id}: command respawn ${(arg && arg.choice) || 'auto'} -> ${r.ok ? 'up again' : r.error}`);
      return r;
    }
    case 'respawnInfo': {
      const r = await HUB.respawnScreen(g);
      return r ? { ok: true, ...r, mapName: HUB.mapName ? HUB.mapName(HUB.mapOf(g)) : '' } : { ok: false, error: 'อ่านหน้าเกมไม่ได้ ลองใหม่' };
    }
    case 'travelOptions':
    case 'travel': return travelCommand(id, g, cmd, arg || {});
    case 'sell': {
      const qty = Math.max(1, Math.floor(Number(arg.qty) || 0));
      if (!/^[\w~#.,:+^|$&!%@*-]+$/.test(arg.itemId || '')) return { ok: false, error: 'ไอเทมไม่ถูกต้อง' };
      if (HUB.auditGate && !HUB.auditGate(id, { type: 'sell', itemId: arg.itemId, qty })) return { ok: false, error: 'ผู้ตรวจโปรแกรมไม่ให้ขายชิ้นนี้' };
      ok = await js(`(window.__game && window.__game.sell) ? (window.__game.sell(${JSON.stringify(arg.itemId)}, ${qty}), true) : false`);
      break;
    }
    case 'sellNpc': {
      const adapter = g.adapter;
      const orders = new Map();
      for (const it of (Array.isArray(arg.items) ? arg.items.slice(0, 300) : [])) {
        const itemId = String(it.itemId || '');
        const qty = Number(it.qty);
        const have = adapter.inv?.get(itemId);
        if (!g.inGame || g.adapter !== adapter || orders.has(itemId) || !Number.isSafeInteger(qty) || qty < 1 || !(have >= qty)) continue;
        if (!/^[\w~#.,:+^|$&!%@*-]+$/.test(itemId) || adapter.locks?.has(itemId)) continue;
        if (arg.onlyWorthless && !HUB.noMarketValue(g, itemId)) continue;
        if (HUB.auditGate && !HUB.auditGate(id, { type: 'sell', itemId, qty })) continue;
        if (await js(`window.__game.sell(${JSON.stringify(itemId)}, ${qty}), true`)) orders.set(itemId, have);
        await HUB.sleep(250);
      }
      const confirmed = () => g.inGame && g.adapter === adapter && adapter.inv
        ? [...orders].filter(([key, before]) => (adapter.inv.get(key) ?? 0) < before).length : 0; // below the pre-sale count: a drop of the same item during the wait must not hide the sale
      for (let i = 0; i < 15 && confirmed() < orders.size; i++) await HUB.sleep(200);
      const n = confirmed();
      HUB.log.info(`acc ${id}: NPC sale confirmed ${n}/${orders.size} stacks`);
      return { ok: n > 0, n, error: n ? '' : 'ยังยืนยันยอดขาย NPC ไม่ได้' };
    }
    case 'sellEtc': {
      // every monster drop in the bag (ETC), one sell per stack, like the game's sell window
      const drops = HUB.junkStacks(g);
      if (!drops.length) return { ok: false, error: 'ไม่มีของดรอปในกระเป๋า' };
      return HUB.runCommand(id, 'sellNpc', { items: drops.map(x => ({ itemId: x.id, qty: x.qty })) });
    }
    case 'price': ok = await HUB.requestPrice(id, arg.itemId, true); break;
    case 'priceAll': {
      // ask the market about every tradable gear piece in the bag (one after another, like browsing)
      const requested = Array.isArray(arg.itemIds) ? new Set(arg.itemIds) : null;
      const ids = HUB.tradableGear(g).filter((itemId) => !requested || requested.has(itemId));
      for (const itemId of ids) {
        // eslint-disable-next-line no-await-in-loop
        await HUB.requestPrice(id, itemId, true);
        // eslint-disable-next-line no-await-in-loop
        await HUB.sleep(350);
      }
      return { ok: true, count: ids.length };
    }
    case 'marketList': {
      // list one piece / stack on the central market at the price the player confirmed
      const itemId = String(arg.itemId || '');
      const unit = Math.floor(Number(arg.unitPrice) || 0);
      const have = g.adapter.inv ? g.adapter.inv.get(itemId) || 0 : 0;
      const qty = Number(arg.qty ?? 1);
      if (!Number.isSafeInteger(qty) || qty < 1 || qty > have) return { ok: false, error: 'จำนวนในกระเป๋าเปลี่ยนไป ตรวจรายการใหม่' };
      if (!have) return { ok: false, error: 'ไม่มีของชิ้นนี้ในกระเป๋าแล้ว' };
      if (g.adapter.locks.has(itemId)) return { ok: false, error: 'ของชิ้นนี้ล็อกไว้ในเกม' };
      if (HUB.worldBossItem?.(g, itemId)) return { ok: false, error: HUB.WORLD_LOOT_WHY };
      if (HUB.bossHeld?.(g, itemId)) return { ok: false, error: 'เก็บของบอสหรือรอตรวจที่มาของดรอป' };
      if (g.adapter.bound.has(itemId)) return { ok: false, error: 'ของผูกตัว ลงขายไม่ได้' };
      if (HUB.listingPending?.(g, itemId)) return { ok: false, error: 'รอตลาดยืนยันรายการก่อนหน้า' };
      if (!Number.isSafeInteger(qty * unit) || unit < 1) return { ok: false, error: 'ใส่ราคาก่อน' };
      const sentAt = Date.now();
      const adapter = g.adapter, previous = g.lastMarket;
      const removed = () => g.inGame && g.adapter === adapter && adapter.inv && (adapter.inv.get(itemId) ?? 0) <= have - qty;
      if (!(await HUB.sendInput(id, { type: 'marketList', itemId, qty, price: qty * unit }))) return { ok: false, error: 'เกมยังไม่พร้อม' };
      for (let i = 0; i < 20; i++) {
        // eslint-disable-next-line no-await-in-loop
        await HUB.sleep(200);
        const m = g.lastMarket;
        if (m && m !== previous && m.at >= sentAt && (!m.ok || removed())) {
          HUB.log.info(`acc ${id}: market list ${itemId.split(/[|#]/)[0]} x${qty} @ ${unit} -> ${m.ok ? 'listed' : 'refused: ' + m.reason}`);
          if (m.ok) HUB.addPending(g, itemId, qty, unit, true);
          return m.ok ? { ok: true, pending: true } : { ok: false, error: m.reason || 'ตลาดไม่รับรายการนี้' };
        }
        // HUD notices (including warp cooldowns) are not market responses.
      }
      // no answer yet: the market may still be working on it (listings show up ~5 min later).
      // If the piece left the bag it went to the market; either way it is rechecked later.
      const gone = !!removed();
      HUB.addPending(g, itemId, qty, unit, gone);
      HUB.log.info(`acc ${id}: market list ${itemId.split(/[|#]/)[0]} x${qty} @ ${unit} -> no answer, ${gone ? 'left the bag' : 'still in bag'}; recheck later`);
      return { ok: false, pending: true, unsure: true, error: 'รอตลาดยืนยัน ยังไม่นับว่าลงขายสำเร็จ' };
    }
    case 'marketCancel': ok = await HUB.sendInput(id, { type: 'marketCancel', id: Number(arg.listingId) }); break;
    case 'buy': {
      // NPC shop potions only (the game's vendor list); the game charges Silver
      const p = HUB.POTIONS.find((x) => x.id === arg.itemId);
      const qty = Math.max(1, Math.min(999, Math.floor(Number(arg.qty) || 0)));
      if (!p) return { ok: false, error: 'ซื้อได้เฉพาะยาจากร้าน NPC' };
      // the shop takes at most 99 per purchase: buy in rounds and count what really arrived in the bag
      // every quality grade of this potion (potion, potion~1, potion~2): what the hotbar draws from
      const have = () => { let n = 0; if (g.adapter.inv) for (const [k, q] of g.adapter.inv) if (HUB.baseOf(k) === p.id) n += q || 0; return n; };
      const start = have();
      let left = qty; let reason = '';
      // keepSilver: never spend below this (auto-buy); the unit price is learned from the first round
      const keep = Math.max(0, Number(arg.keepSilver) || 0);
      const silverNow = async () => { try { return await g.win.webContents.executeJavaScript('(window.__game && window.__game.me() || {}).silver', true); } catch { return null; } };
      let unit = (p.price || 12) * 1.5;
      while (left > 0) {
        let n = Math.min(99, left);
        if (arg.keepSilver != null) {
          const sv = await silverNow(); // eslint-disable-line no-await-in-loop
          if (sv != null) n = Math.min(n, Math.floor((sv - keep) / unit));
          if (n <= 0) { reason = `เหลือ Silver ไม่เกินที่ตั้งเก็บไว้ (${keep.toLocaleString('en-US')})`; break; }
        }
        const svBefore = arg.keepSilver != null ? await silverNow() : null; // eslint-disable-line no-await-in-loop
        const before = have(); const sentAt = Date.now();
        // eslint-disable-next-line no-await-in-loop
        if (!(await HUB.sendInput(id, { type: 'vendorBuy', itemId: p.id, qty: n }))) { reason = 'เกมยังไม่พร้อม'; break; }
        let got = 0;
        for (let i = 0; i < 25 && !got; i++) {
          // eslint-disable-next-line no-await-in-loop
          await HUB.sleep(120);
          got = have() - before;
          if (!got && g.lastNotice && g.lastNotice.at >= sentAt) { reason = g.lastNotice.text; break; }
        }
        if (got > 0 && svBefore != null) { const sv = await silverNow(); const u = sv != null ? (svBefore - sv) / got : 0; if (u >= (p.price || 1) * 0.3 && u <= (p.price || 1) * 10) unit = u; } // eslint-disable-line no-await-in-loop -- kills add Silver meanwhile: keep only a believable price
        // say which: the numbers are here (silver, bag weight), the guess list is only the fallback
        const why = async () => { const sv = await silverNow(); const sum = g.data.summary ? g.data.summary() : {}; const wp = sum.weightPct;
          if (sv != null && sv < unit * Math.min(n, 10)) return `Silver ไม่พอ (มี ${Math.round(sv).toLocaleString('en-US')})`;
          if (wp != null && wp >= 90) return `กระเป๋าหนัก ${Math.round(wp)}%`;
          return 'ร้านไม่ขายเพิ่ม (ต้องเป็น Premium หรืออยู่ใกล้ร้าน)'; };
        if (got <= 0) { reason = reason || await why(); break; } // eslint-disable-line no-await-in-loop
        left -= got;
        if (got < n) { reason = `ได้ไม่ครบรอบนี้ (${await why()})`; break; } // eslint-disable-line no-await-in-loop
      }
      const bought = have() - start;
      HUB.log.info(`acc ${id}: buy ${p.id} x${qty} -> got ${bought}${reason ? ' (' + reason + ')' : ''}`);
      return bought > 0 ? { ok: true, bought, asked: qty, note: reason } : { ok: false, error: reason || 'ซื้อไม่สำเร็จ' };
    }
    case 'salvage': {
      // one or more gear pieces from the bag; locked ones are skipped like in the game
      const ids = (Array.isArray(arg.itemIds) ? arg.itemIds : [arg.itemId]).filter((x) => typeof x === 'string' && x.includes('#'));
      const adapter = g.adapter;
      const sent = [];
      for (const itemId of new Set(ids)) {
        if (!canContinue() || !g.inGame || g.adapter !== adapter || HUB.rt(id) !== g) break;
        if (blockedWhy(g, itemId)) continue;
        if (arg.onlyWorthless && !HUB.noMarketValue(g, itemId) && !HUB.cheapForSalvage(g, itemId)) continue;
        if (arg.automatic && HUB.guardPolicy(g, itemId).action !== 'salvage') continue;
        if (await HUB.sendInput(id, { type: 'salvage', itemId })) sent.push(itemId);
        await HUB.sleep(250);
      }
      return { ok: !!sent.length, sent, error: sent.length ? '' : 'ไม่มีของที่ย่อยได้อย่างปลอดภัย' };
    }
    case 'chat': {
      const text = String(arg.text || '').trim().slice(0, 200);
      const channel = ['world', 'map', 'party', 'guild', 'whisper', 'trade'].includes(arg.channel) ? arg.channel : 'map';
      if (!text) return { ok: false, error: 'ไม่มีข้อความ' };
      const msg = { type: 'chat', text, channel };
      if (channel === 'whisper') { if (!arg.to) return { ok: false, error: 'ใส่ชื่อคนที่จะกระซิบ' }; msg.to = String(arg.to).trim(); }
      ok = await HUB.sendInput(id, msg);
      break;
    }
    default: return { ok: false, error: 'ไม่รู้จักคำสั่ง' };
  }
  HUB.log.info(`acc ${id}: command ${cmd}${cmd === 'chat' ? ` (${arg.channel}, ${String(arg.text || '').length} chars)` : arg.itemId ? ` ${arg.itemId}` : ''} -> ${ok ? 'sent' : 'not sent'}`);
  return ok ? { ok: true } : { ok: false, error: 'เกมยังไม่พร้อม ลองใหม่อีกครั้ง' };
};
