'use strict';
const HUB = require('../core/hub');
const drops = require('../mob-drops');
// Only known crafting drops. Never infer safety from a stack size or an unknown id.
const materials = new Set(Object.values(drops).flatMap(m => m.d)
  .filter(([kind, key]) => kind === 'm' || (kind === 'v' && /^(essence_|(?:copper|iron|mithril)_ore$)/.test(key)))
  .map(([, key]) => key));
// What the game's own gathering nodes give, and each job's rare bonus (game code, build 20261231: the node list and item table).
// Mob drops alone left out wood, herbs and most fish: a gatherer's full bag counted as "nothing to deposit".
for (const key of ['wood', 'resin_wood', 'ironwood', 'elderwood', 'spiritwood', 'stone', 'copper_ore', 'iron_ore', 'mithril_ore', 'star_shard',
  'herb_leaf', 'moonleaf', 'frost_mint', 'ember_root', 'spirit_bloom', 'raw_fish', 'river_trout', 'silverfin', 'frost_koi', 'spirit_koi',
  'amber_resin', 'raw_gem', 'golden_pollen', 'old_pearl']) materials.add(key);
function stacks(a) {
  return [...a.inv].filter(([key, n]) => materials.has(key) && Number.isSafeInteger(n) && n > 0 &&
    a.locks && !a.locks.has(key) && a.bound && !a.bound.has(key)).sort((a, b) => b[1] - a[1]);
}
const modes = ['existing', 'all', 'custom'];
const policy = id => HUB.account?.(id)?.materialPolicy || { mode: 'existing', items: {} };
const matching = (bank, key) => bank.vaults.findIndex(v => v.some(x => x.id === key && x.qty > 0));
// Vault 1 is free and never sold (wiki /systems/rules; the game has no price for it). Nothing in any vault and no rule ever saved:
// the "only what the vault has" default could never put the first item in, and there is no choice of the player's to protect.
const untouched = (id, bank) => !HUB.account?.(id)?.materialPolicy && !!bank?.vaults?.length && bank.vaults.every(v => !v.length);
// openEmpty: a deposit the player asked for (button or the account's switch). It lasts the whole round, after the first item is in.
function plan(id, a, bankKnown = true, openEmpty = false) {
  if (!a?.inv || (bankKnown && !a.bank?.vaults?.length)) return [];
  const g = HUB.games?.get(id);
  const open = g?.depositOwner?.open || g?.manualDeposit?.open || (openEmpty && bankKnown && untouched(id, a.bank));
  const { items } = policy(id);
  const mode = open ? 'all' : policy(id).mode;
  if (!modes.includes(mode) || !items) return [];
  const free = bankKnown ? a.bank.vaults.findIndex(v => v.length < 100) : -1;
  const rows = [];
  for (const [key, held] of stacks(a)) {
    if (HUB.bossHeld?.(HUB.games.get(id), key)) continue;
    const same = bankKnown ? matching(a.bank, key) : -1;
    if ((bankKnown && mode === 'existing' && same < 0) || (mode === 'custom' && items[key]?.selected !== true)) continue;
    const keep = items[key]?.keep ?? 0;
    if (!Number.isSafeInteger(keep) || keep < 0 || held <= keep) continue;
    const vault = same >= 0 ? same : free;
    if (!bankKnown || vault >= 0) rows.push({ key, qty: held - keep, keep, vault });
  }
  return rows.sort((x, y) => y.qty - x.qty);
}
const names = keys => keys.slice(0, 4).map(k => HUB.pretty(k)).join(', ') + (keys.length > 4 ? ` และอีก ${keys.length - 4} ชนิด` : '');
const RULES = 'ตั้งค่า → กฎฝากวัตถุดิบและประวัติรายบัญชี';
// Why no row is left, with what the player can do. stuck: only a change of rules, vault or bag kinds can alter it (no timed retry).
function whyNone(id, a, bankKnown) {
  const held = a?.inv ? stacks(a) : [];
  if (!held.length) return { text: 'ไม่มีวัตถุดิบที่ฝากได้ (ของล็อก ผูกตัว อุปกรณ์ ยา การ์ด และของที่ไม่ใช่วัตถุดิบ ไม่ฝาก)', stuck: false };
  const { mode, items } = policy(id);
  const chosen = held.filter(([k]) => !HUB.bossHeld?.(HUB.games?.get(id), k) && (mode !== 'custom' || items?.[k]?.selected === true));
  if (!chosen.length) return { text: mode === 'custom' ? `กฎของบัญชีนี้ฝาก "เฉพาะชนิดที่เลือก" และไม่ได้เลือก ${names(held.map(([k]) => k))} · ติ๊กเลือกใน ${RULES}` : 'วัตถุดิบในกระเป๋าเป็นของบอสที่เก็บไว้', stuck: true };
  const over = chosen.filter(([k, n]) => n > (items?.[k]?.keep ?? 0));
  if (!over.length) return { text: 'วัตถุดิบในกระเป๋าไม่เกินจำนวนสำรองที่ตั้งไว้', stuck: false };
  const absent = bankKnown && mode === 'existing' ? over.filter(([k]) => matching(a.bank, k) < 0) : [];
  if (absent.length === over.length) return { text: `คลังยังไม่มี ${names(absent.map(([k]) => k))} และบัญชีนี้ฝาก "เฉพาะของที่มีในคลัง" · เลือก "วัตถุดิบทั้งหมดในรายการ" ใน ${RULES} หรือฝากชนิดนั้นเองหนึ่งครั้ง`, stuck: true };
  return { text: 'คลังเต็ม ไม่มีช่องว่างสำหรับวัตถุดิบชนิดใหม่ (คลังละ 100 ช่อง) · จัดคลังในเกม โปรแกรมไม่ซื้อคลังเพิ่ม', stuck: true };
}
// The player's own deposit (the Dashboard button) may move no more than the list that was confirmed.
const rowsFor = (id, a, confirmed, bankKnown = true) => (confirmed
  ? plan(id, a, bankKnown).filter(r => confirmed.has(r.key)).map(r => ({ ...r, qty: Math.min(r.qty, confirmed.get(r.key)) }))
  : plan(id, a, bankKnown));
HUB.canDepositMaterial = (id, a, item, qty, vault) => rowsFor(id, a, HUB.games.get(id)?.manualDeposit?.confirmed).some(row =>
  row.key === item && row.qty === qty && row.vault === vault);
HUB.materialWhy = (id, a, bankKnown) => whyNone(id, a, bankKnown).text;
HUB.materialRows = (id, a, bankKnown, openEmpty) => plan(id, a, bankKnown, openEmpty).map(r => ({ key: r.key, name: HUB.pretty(r.key), qty: r.qty }));

HUB.materialSettings = (id, patch) => {
  const account = HUB.account(id);
  if (!account) return { error: 'ไม่พบบัญชี' };
  if (patch !== undefined) {
    if (!modes.includes(patch?.mode) || !patch.items || typeof patch.items !== 'object' || Array.isArray(patch.items))
      return { error: 'โหมดฝากไม่ถูกต้อง' };
    const items = {};
    for (const [key, row] of Object.entries(patch.items)) {
      if (!materials.has(key) || typeof row?.selected !== 'boolean' || !Number.isSafeInteger(row.keep) || row.keep < 0)
        return { error: 'ตรวจชนิดวัตถุดิบและจำนวนสำรอง' };
      if (row.selected || row.keep) items[key] = { selected: row.selected, keep: row.keep };
    }
    const old = account.materialPolicy;
    account.materialPolicy = { mode: patch.mode, items };
    if (!HUB.store.save()) { account.materialPolicy = old; return { error: 'บันทึกไม่ได้' }; }
    return { ok: true };
  }
  const a = HUB.games.get(id)?.adapter;
  return { ...policy(id), history: account.materialHistory || [], catalog: [...materials].sort().map(key => ({
    key, name: HUB.pretty(key), held: a?.inv?.get(key) || 0,
    vault: a?.bank?.vaults ? matching(a.bank, key) + 1 : null
  })) };
};
// every row of that id: a vault may hold the same item in more than one stack
const count = (bank, v, key) => (bank.vaults[v] || []).reduce((n, x) => n + (x.id === key && x.qty > 0 ? x.qty : 0), 0);
// a failure notice for the same cause is sent at most once in 6 hours per account; a failed return to the farm spot is always sent (AUTO may still be off)
const NOTICE_EVERY = 6 * 3600000;
const position = g => HUB.pageRun(g, '(() => { const g=window.__game, m=g.me(); return {map:g.mapId(),x:m.x,y:m.y}; })()', 'bank position');
const valid = p => p && Number.isFinite(p.x) && Number.isFinite(p.y);
HUB.gamePosition = async g => { const p = await position(g); return valid(p) && p.map ? p : null; };
// walk to an exact spot of the map the character is on; true = there. check() throws when the walk must stop
HUB.walkToSpot = async function walkToSpot(id, g, map, target, returning, check) {
  for (let i = 0; i < 60; i++) {
    check();
    const p = await position(g);
    check();
    if (valid(p) && p.map === map && HUB.mapOf(g) === map) {
      if (Math.hypot(p.x - target.x, p.y - target.y) <= 2.5) return true;
      if (!await HUB.sendInput(id, { type: 'moveTo', x: target.x + (returning ? 0 : 1), y: target.y })) throw Error('ส่งคำสั่งเดินไม่ได้');
    }
    await HUB.sleep(1500);
  }
  throw Error('เดินไม่ถึงพิกัด');
};

// manual.confirmed (Map item -> quantity): the player pressed "deposit" and confirmed that list. No weight threshold, no
// automatic-round switches, and the character stays at the bank: going back is the player's own button.
// owned (the per-account switch "ใกล้เต็มให้ฝากแล้วกลับ" and its button): { now } — the switch alone allows the deposit AND the walk, AUTO may be
// on or off; bagAuto / materialBank / materialWalk are not asked. An account that never chose the switch keeps the old global settings.
HUB.materialBank = async function materialBank(id, g, manual = null, owned = null) {
  const startedAt = Date.now();
  const settings = () => HUB.store.data.settings;
  const heavy = () => !!manual || !!owned?.now || g.data.stats.weightPct >= (settings().weightFullPct ?? 90);
  const preview = !owned && !heavy();
  const rows = (bankKnown) => rowsFor(id, a, manual?.confirmed, bankKnown);
  const a = g.adapter;
  const account = HUB.account(id);
  // the round belongs to the character and the game window it started with: no command goes for anyone else
  const who = () => String(g.data.stats.name || '');
  const char = who(), win = g.win;
  const same = () => account && HUB.account(id) === account && HUB.games.get(id) === g && g.adapter === a && g.win === win && who() === char;
  // switching the deposit off cancels the round under way for good (switching it on again gives nothing back to it)
  const cancelAt = g.depositCancel || 0;
  const cancelled = () => !manual && (g.depositCancel || 0) !== cancelAt;
  const safe = () => HUB.mayAct(g, manual ? 'manual' : 'material') && same() && g.inGame && !g.demo && g.status === 'online' &&
    !g.data.stats.dead && !g.humanCheck && !(owned ? HUB.handsSince(g, startedAt) : HUB.atWindow(g)) && !HUB.inRaid(g) && !HUB.WORLD_ARENAS.has(HUB.mapOf(g));
  // the account's own switch wins over the global settings once it has been chosen (on: its own round does it; off: none)
  const enabled = () => !!manual || (!cancelled() && (owned ? !!owned.now || account?.depositAuto === true
    : account?.depositAuto === undefined && settings().bagAuto !== false && settings().materialBank === true));
  if (owned && !heavy()) return { ok: false, moved: 0, reason: 'ยังไม่ถึงเกณฑ์ฝาก' };
  if (manual ? g.bagBusy || !safe() || g.travelling || !a?.inv
    : !enabled() || (preview && (!(g.data.stats.weightPct >= 80) || Date.now() < g.bankPreviewAt)) || g.bagBusy || !safe() || HUB.driverOf(g) || g.travelling ||
      (!owned && Date.now() < g.bankRetryAt) || !a?.inv || !stacks(a).length) {
    if (owned) return { ok: false, moved: 0, reason: a?.inv && !stacks(a).length ? 'ไม่มีวัตถุดิบที่ฝากได้' : 'รอ: เกมไม่พร้อม กำลังเดินทาง หรือมีงานอื่นของบัญชีนี้' };
    return manual ? { ok: false, moved: 0, reason: 'ตอนนี้ฝากไม่ได้ (เกมไม่พร้อม ตัวละครตาย หรือมีผู้เล่นอยู่หน้าเกม)' } : undefined;
  }
  const origin = HUB.mapOf(g);
  // the player's stop (dashboard / game) or switching the collecting off during the round: AUTO is not turned on again
  const noResume = () => cancelled() || (g.userStopAt || 0) >= startedAt || (g.gatherOffAt || 0) >= startedAt;
  // Existing entitlement only. Never open a purchase dialog or buy a vault.
  const unavailable = Error('อ่านคลังจากจุดนี้ไม่ได้');
  const denied = Error('เกมไม่อนุญาตให้ฝากจากจุดนี้');
  if (!HUB.isFieldMap(origin) && !HUB.isTown(origin)) return manual || owned ? { ok: false, moved: 0, reason: 'ฝากจากแมพนี้ไม่ได้' } : undefined;
  g.bagBusy = true;
  g.materialTrip = true;
  if (owned) g.depositOwner = { at: startedAt }; // the auditor lets this round (and only it) deposit and walk
  if (preview) g.bankPreviewAt = Date.now() + 10 * 60000;
  g.bankLive = !manual && !preview; // a round the deposit switch can cancel
  const receipts = [];
  let noMatch = '', stuck = false, left = [];
  const nothing = (known) => { const w = whyNone(id, a, known); stuck = w.stuck; return Error(noMatch = w.text); };
  let moved = 0, kinds = 0, reason = '', home = null, resume = false, channel = null;
  const remote = () => !home && a.remoteBankUntil > Date.now();
  const check = () => { if (!safe()) throw Error('หยุดเพราะสถานะเกมเปลี่ยนหรือผู้เล่นกลับมา'); };
  const active = () => !!manual || (enabled() && (!!owned || settings().materialWalk === true));
  async function waitFor(test, rounds, ms, message) {
    for (let i = 0; i < rounds; i++) {
      check();
      if (await test()) return;
      await HUB.sleep(ms);
    }
    throw typeof message === 'string' ? Error(message) : message;
  }
  async function travel(map, returning) {
    check();
    if (HUB.mapOf(g) === map) return;
    const stop = () => !safe() || (!returning && !active());
    if (stop()) throw Error('หยุดการเดินทาง');
    const result = await HUB.travelTo(id, g, map, stop);
    if (!result.ok) throw Error(result.error || 'เริ่มเดินทางไม่ได้');
    await waitFor(() => HUB.mapOf(g) === map, 360, 1000, 'เดินทางไม่ถึงแผนที่เป้าหมาย');
  }
  const approach = (map, target, returning) => HUB.walkToSpot(id, g, map, target, returning, () => {
    check();
    if (!returning && !active()) throw Error('ปิดการเดินไปคลังแล้ว');
  });
  const nearby = npc => valid(npc) && npc.map === HUB.mapOf(g) && npc.me && Math.hypot(npc.me[0] - npc.x, npc.me[1] - npc.y) <= 2.5;
  async function query() {
    const prev = a.bank, said = a.bankResult;
    check();
    if (!await HUB.sendInput(id, { type: 'bankQuery' })) throw unavailable;
    await waitFor(() => {
      if (a.bankResult !== said && a.bankResult?.ok === false) { unavailable.message = 'เกมไม่ให้อ่านคลัง: ' + a.bankResult.reason; throw unavailable; }
      return a.bank && a.bank !== prev && a.bank.vaults.length;
    }, 20, 250, unavailable);
    check();
    if (account.bankVaults !== a.bank.vaults.length) { account.bankVaults = a.bank.vaults.length; HUB.store.save(); }
    if (!enabled()) throw Error('ปิดฝากวัตถุดิบแล้ว');
    const round = manual || (owned && g.depositOwner);
    if (round && untouched(id, a.bank)) round.open = true;
    if (policy(id).mode === 'existing') {
      const seen = g.bankNotified || (g.bankNotified = new Map());
      const unseen = stacks(a).filter(([key]) => matching(a.bank, key) < 0 && Date.now() - (seen.get(key) || 0) >= 86400000);
      if (unseen.length) {
        for (const [key] of unseen) seen.set(key, Date.now());
        HUB.notify(id, 'bag', 'วัตถุดิบที่ยังไม่มีในคลัง เก็บไว้ในกระเป๋า · ' + unseen.map(([key]) => HUB.pretty(key)).join(', '));
      }
    }
    if (!rows(true).length) throw nothing(true);
  }
  async function walkToBank() {
    check();
    if (home || !rows(false).length) throw nothing(false);
    if (!active()) throw Error('ปิดการเดินไปคลังแล้ว');
    // A deposit the player asked for walks without having read a vault before: vault 1 is free for every character. The old
    // global-settings round keeps its rule: no vault ever read for this account -> no AUTO pause and no walk.
    if (!manual && !owned && !(a.bank?.vaults?.length > 0 || account.bankVaults > 0)) throw Error('ยังไม่พบว่าบัญชีนี้มีคลัง ไม่เดินไปคลัง · เปิดคลังในเกมหนึ่งครั้งก่อน');
    const town = HUB.bankTown(origin);
    if (!town) throw Error('ไม่พบเมืองในภูมิภาคนี้');
    const ui = await HUB.liveUi(id);
    const spot = await position(g);
    check();
    if (!active() || !heavy() || !rows(false).length || ui.sleeping || !valid(spot) || spot.map !== origin || HUB.mapOf(g) !== origin ||
        (!manual && !owned && HUB.isFieldMap(origin) && ui.auto !== true)) throw Error(owned ? 'รอพิกัดที่ยืนยันได้' : 'รอ AUTO ฟาร์มและพิกัดที่ยืนยันได้');
    // the game's own CH chip; null = it cannot be read, and then only map and position are checked on the way back
    const ch = await HUB.readChannel?.(g) ?? null;
    check();
    channel = ch;
    resume = ui.auto === true;
    home = spot;
    if (resume && !await HUB.setAuto(id, false)) throw Error('พัก AUTO ไม่สำเร็จ');
    if (resume) await waitFor(async () => (await HUB.liveUi(id)).auto === false, 10, 250, 'ยืนยันการพัก AUTO ไม่ได้');
    await travel(town, false);
    const npc = await HUB.findNpc(g, { act: 'bank' });
    if (!valid(npc) || npc.map !== town) throw Error('ไม่พบผู้ดูแลคลัง');
    await approach(town, npc, false);
    try { await query(); } catch (e) { throw e === unavailable ? Error(`ถึงผู้ดูแลคลังแล้ว แต่${e.message}`) : e; }
  }
  async function depositHere() {
    const done = new Set(receipts.map(r => r.key));
    for (const { key } of rows(true).filter(r => !done.has(r.key)).slice(0, 20 - kinds)) {
      if (!enabled() || (!manual && !owned && g.data.stats.weightPct < (settings().bagAt ?? 60))) break;
      const viaRemote = remote();
      if (!viaRemote && !nearby(await HUB.findNpc(g, { act: 'bank' }))) throw denied;
      check();
      if (!enabled() || (home && !active())) break;
      const row = rows(true).find(x => x.key === key);
      if (!row) continue;
      const { qty, vault, keep } = row;
      const before = a.bank, said = a.bankResult;
      const notice = g.lastNotice;
      if (!await HUB.sendInput(id, { type: 'bankItem', action: 'deposit', vault, itemId: key, qty })) {
        if (viaRemote) throw denied;
        throw Error('ส่งคำขอฝากไม่ได้');
      }
      await waitFor(() => {
        // A timeout alone is not proof of rejection. Do not replay an uncertain transfer.
        if (viaRemote && g.lastNotice && g.lastNotice !== notice &&
            /ผู้ดูแลคลัง|คลังระยะไกล|remote bank/i.test(g.lastNotice.text) &&
            a.bank === before && a.inv?.get(key) === keep + qty) throw denied;
        // the game's own answer to a bank action: a refusal carries its reason
        if (a.bankResult !== said && a.bankResult?.ok === false && a.bank === before && a.inv?.get(key) === keep + qty) {
          if (viaRemote && /ผู้ดูแลคลัง|คลังระยะไกล|remote bank/i.test(a.bankResult.reason)) throw denied;
          throw Error(`เกมปฏิเสธการฝาก ${HUB.pretty(key)}: ${a.bankResult.reason || 'ไม่บอกเหตุผล'}`);
        }
        // confirmed = the vault gained at least qty AND the bag went down (not exactly the reserve: AUTO may drop one more of the same ore meanwhile)
        return a.bank && a.bank !== before && count(a.bank, vault, key) >= count(before, vault, key) + qty &&
          a.inv && (a.inv.get(key) ?? 0) < keep + qty;
      }, 24, 250, `ส่งคำขอฝาก ${HUB.pretty(key)} แล้ว แต่ยังยืนยันยอดฝากไม่ได้ หยุดรอบนี้ ไม่ส่งซ้ำ`);
      moved += qty; kinds++;
      receipts.push({ at: Date.now(), key, qty, vault: vault + 1 });
    }
  }
  try {
    try {
      await query();
      if (preview || !heavy()) return;
      await depositHere();
    } catch (e) {
      if (preview || (e !== unavailable && e !== denied) || !heavy()) throw e;
      if (!active()) throw Error('ฝากจากจุดนี้ไม่ได้ เปิดเดินไปคลังหรือไปที่ผู้ดูแลคลัง');
      await walkToBank();
      await depositHere();
    }
    // kinds the "only what the vault has" rule left in the bag, said with the result
    if (moved && a.bank?.vaults && !g.depositOwner?.open && !manual?.open && policy(id).mode === 'existing')
      left = stacks(a).filter(([key]) => matching(a.bank, key) < 0).map(([key]) => key);
  } catch (e) { reason = e.message; }
  finally {
    try {
      if (home && !manual) {
        await travel(origin, true);
        // back to the channel it left (free, the game's own menu), before the walk to the exact spot
        if (channel && await HUB.readChannel(g) !== channel) await HUB.switchChannel(id, g, channel, check);
        await approach(origin, home, true);
        if (channel && await HUB.readChannel(g) !== channel) throw Error(`ยังยืนยัน CH${channel} ไม่ได้`);
        check();
        if (resume && noResume()) reason = [reason, `ไม่เปิด AUTO คืน เพราะคุณสั่งหยุดหรือปิด${cancelled() ? 'การฝาก' : 'การเก็บ'}`].filter(Boolean).join(' · ');
        else if (resume) {
          if (!await HUB.setAuto(id, true, { unlessSleeping: true })) throw Error('เปิด AUTO คืนไม่ได้');
          await waitFor(async () => (await HUB.liveUi(id)).auto === true, 10, 250, 'ยืนยันการเปิด AUTO คืนไม่ได้');
        }
      } else if (manual && resume && same() && !noResume() && HUB.mapOf(g) === origin) {
        // the player's deposit ended without leaving the farm map: the pause for the walk is undone
        await HUB.setAuto(id, true, { unlessSleeping: true });
      }
    } catch (e) {
      reason += ' กลับจุดฟาร์มไม่สำเร็จ ' + e.message;
      // the spot is kept for the "กลับไปฟาร์มจุดเดิม" button
      if (owned && home && account === HUB.account(id)) { account.farmSpot = { char, map: origin, x: home.x, y: home.y, ...(channel ? { ch: channel } : {}), auto: resume && !noResume(), pending: true }; HUB.store.save(); }
    }
    finally {
      if (home) g.travelling = null;
      if (owned) g.depositOwner = null;
      g.materialTrip = false; g.bagBusy = false; g.bankLive = false;
      if (!preview && !manual) g.bankRetryAt = Date.now() + (home || reason ? 10 : 1) * 60000;
    }
    if (preview) {
      g.sysBag = { at: Date.now(), ok: !reason, why: reason || 'ตรวจคลังแล้ว ฝากได้ ' + plan(id, a).length + ' ชนิด' };
      HUB.pushState();
    } else {
      if (receipts.length && account === HUB.account(id)) {
        account.materialHistory = [...receipts.reverse(), ...(account.materialHistory || [])].slice(0, 50);
        if (!HUB.store.save()) reason += ' บันทึกประวัติลงไฟล์ไม่ได้';
      }
      const why = ['ฝากวัตถุดิบ ' + moved + ' ชิ้น (' + kinds + ' ชนิด)', reason].filter(Boolean).join(' · ');
      g.sysBag = { at: Date.now(), ok: !!moved && !reason, why };
      g.data.log('other', '🏦 ' + why);
      if (reason && reason !== noMatch && !manual && !owned?.now) {
        const sent = g.bankNoticeAt || (g.bankNoticeAt = new Map()); const k = reason.trim().replace(/\d+/g, '#');
        if (reason.includes('กลับจุดฟาร์มไม่สำเร็จ') || Date.now() - (sent.get(k) || 0) >= NOTICE_EVERY) {
          sent.set(k, Date.now()); HUB.notify(id, 'bag', '🏦 ' + why);
        }
      }
      HUB.pushState();
    }
  }
  return { ok: !!moved && !reason, moved, kinds, reason, stuck: !moved && stuck && reason === noMatch,
    left: left.length ? `ยังเหลือ ${names(left)} (คลังยังไม่มีชนิดนี้)` : '' };
};

// ---------- "ใกล้เต็มให้ฝากแล้วกลับ": the per-account switch, its button and its own round ----------
// One round per account at a time; it does not depend on the bag run, on AUTO or on the collecting plan. It waits while something else
// drives the account or a hand is on the game, and after a round that moved nothing it waits for something relevant to change.
const HAND_QUIET_MS = 20000;
const depositNote = (g, text, busy = false) => { const d = g.deposit || (g.deposit = { text: '', busy: false }); if (d.text !== text || d.busy !== busy) { d.text = text; d.busy = busy; HUB.pushState?.(); } };
// what a new attempt could find different: the kinds that can go, the rules for them, the vaults and their fill
const signature = (id, g) => JSON.stringify([stacks(g.adapter).map(([k]) => k).sort(), policy(id), (g.adapter.bank?.vaults || []).map((v) => v.length), HUB.account(id)?.depositAuto]);
HUB.depositState = (id) => {
  const a = HUB.account(id); const d = HUB.games.get(id)?.deposit;
  return { on: a?.depositAuto === true, chosen: a?.depositAuto !== undefined, text: d?.text || '', busy: !!d?.busy, last: d?.last || null };
};
HUB.depositSet = function depositSet(id, on) {
  const a = HUB.account(id);
  if (!a) return { ok: false, error: 'ไม่พบบัญชี' };
  a.depositAuto = !!on; HUB.store.save();
  const g = HUB.games.get(id);
  if (g && !on) {
    g.depositCancel = (g.depositCancel || 0) + 1;
    // the macro this round is holding does not come back by itself; the player may start it again
    if (g.bankLive && HUB.spamCfg?.(id).on) { HUB.spamSet(id, { on: false }); g.spamState = 'หยุด: ยกเลิกรอบฝาก'; }
  }
  if (g) { g.depositRest = null; if (!g.depositBusy) depositNote(g, ''); }
  HUB.pushState?.();
  return { ok: true, text: on ? 'เปิดแล้ว · ใกล้เต็มจะฝากแล้วกลับจุดเดิม' : 'ปิดแล้ว' };
};
async function depositRound(id, g, now) {
  g.depositBusy = true; depositNote(g, 'กำลังฝากแล้วกลับ', true);
  let r;
  try { r = await HUB.materialBank(id, g, null, { now }); } catch (e) { r = { ok: false, moved: 0, reason: e.message }; }
  const moved = r?.moved || 0; const why = r?.reason || '';
  g.depositBusy = false;
  if (g.adapter?.inv) g.depositRest = { sig: signature(id, g), until: r?.stuck ? Infinity : Date.now() + (moved ? 2 : 30) * 60000 };
  // the result stays until the next round; the note above it is only what is happening now
  const d = g.deposit || (g.deposit = { text: '', busy: false });
  d.last = { at: Date.now(), ok: !!moved && !why, text: moved ? [`ฝากแล้ว ${moved} ชิ้น`, why, r?.left].filter(Boolean).join(' · ') : why || 'ไม่ได้ฝาก' };
  depositNote(g, '');
  return r;
}
// the button: the same round now, also under the weight threshold
HUB.depositNow = async function depositNow(id) {
  const { g, error } = HUB.tripReady(id);
  if (error) return { ok: false, error };
  if (g.depositBusy) return { ok: false, error: 'กำลังฝากอยู่' };
  if (!g.adapter?.inv) return { ok: false, error: 'ยังอ่านกระเป๋าไม่ได้' };
  if (!stacks(g.adapter).length) return { ok: false, error: whyNone(id, g.adapter, false).text };
  HUB.farmPlanStop?.(id, 'ผู้เล่นสั่งฝากของเอง');
  depositRound(id, g, true); // goes on by itself; its progress is in the state
  return { ok: true, text: '' }; // progress and result are in the state; no lasting "started" line over a failure
};
HUB.depositTick = async function depositTick() {
  const rounds = [];
  for (const [id, g] of HUB.openGames()) {
    if (HUB.account(id)?.depositAuto !== true || g.depositBusy || !HUB.playing(g) || !g.adapter?.inv) continue;
    const at = HUB.store.data.settings.weightFullPct ?? 90; const w = Number(g.data.stats.weightPct);
    if (!(w >= at)) { g.depositRest = null; continue; }
    const driver = HUB.driverOf(g);
    if (g.data.stats.dead || g.humanCheck || g.travelling || g.bagBusy || driver) {
      depositNote(g, g.data.stats.dead ? 'รอ: ตัวละครตาย' : g.humanCheck ? 'รอ: เกมขอยืนยันว่าเป็นคน' : driver ? `รอ: กำลัง${HUB.DRIVE_TH[driver]}` : g.travelling ? 'รอ: กำลังเดินทาง' : 'รอ: กำลังจัดกระเป๋า');
      continue;
    }
    if (HUB.handsSince(g, Date.now() - HAND_QUIET_MS)) { depositNote(g, 'รอคุณหยุดควบคุมเกม'); continue; }
    if (g.depositRest && Date.now() < g.depositRest.until && g.depositRest.sig === signature(id, g)) continue;
    rounds.push(depositRound(id, g, false));
  }
  await Promise.all(rounds);
};
