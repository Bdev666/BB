'use strict';
const HUB = require('../core/hub');
const drops = require('../mob-drops');
// Only known crafting drops. Never infer safety from a stack size or an unknown id.
const materials = new Set(Object.values(drops).flatMap(m => m.d)
  .filter(([kind, key]) => kind === 'm' || (kind === 'v' && /^(essence_|(?:copper|iron|mithril)_ore$)/.test(key)))
  .map(([, key]) => key));
function stacks(a) {
  return [...a.inv].filter(([key, n]) => materials.has(key) && Number.isSafeInteger(n) && n > 0 &&
    a.locks && !a.locks.has(key) && a.bound && !a.bound.has(key)).sort((a, b) => b[1] - a[1]);
}
const modes = ['existing', 'all', 'custom'];
const policy = id => HUB.account?.(id)?.materialPolicy || { mode: 'existing', items: {} };
const matching = (bank, key) => bank.vaults.findIndex(v => v.some(x => x.id === key && x.qty > 0));
function plan(id, a, bankKnown = true) {
  if (!a?.inv || (bankKnown && !a.bank?.vaults?.length)) return [];
  const { mode, items } = policy(id);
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
// The player's own deposit (the Dashboard button) may move no more than the list that was confirmed.
const rowsFor = (id, a, confirmed, bankKnown = true) => (confirmed
  ? plan(id, a, bankKnown).filter(r => confirmed.has(r.key)).map(r => ({ ...r, qty: Math.min(r.qty, confirmed.get(r.key)) }))
  : plan(id, a, bankKnown));
HUB.canDepositMaterial = (id, a, item, qty, vault) => rowsFor(id, a, HUB.games.get(id)?.manualDeposit?.confirmed).some(row =>
  row.key === item && row.qty === qty && row.vault === vault);
HUB.materialRows = (id, a, bankKnown) => plan(id, a, bankKnown).map(r => ({ key: r.key, name: HUB.pretty(r.key), qty: r.qty }));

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
HUB.materialBank = async function materialBank(id, g, manual = null) {
  const settings = () => HUB.store.data.settings;
  const heavy = () => !!manual || g.data.stats.weightPct >= (settings().weightFullPct ?? 90);
  const preview = !heavy();
  const rows = (bankKnown) => rowsFor(id, a, manual?.confirmed, bankKnown);
  const a = g.adapter;
  const account = HUB.account(id);
  const safe = () => HUB.mayAct(g, manual ? 'manual' : 'material') && account && HUB.account(id) === account && HUB.games.get(id) === g && g.adapter === a && g.inGame && !g.demo && g.status === 'online' &&
    !g.data.stats.dead && !g.humanCheck && !HUB.atWindow(g) && !HUB.inRaid(g) && !HUB.WORLD_ARENAS.has(HUB.mapOf(g));
  const enabled = () => !!manual || (settings().bagAuto !== false && settings().materialBank === true);
  if (manual ? g.bagBusy || !safe() || g.travelling || !a?.inv
    : !enabled() || (preview && (!(g.data.stats.weightPct >= 80) || Date.now() < g.bankPreviewAt)) || g.bagBusy || !safe() || HUB.driverOf(g) || g.travelling ||
      Date.now() < g.bankRetryAt || !a?.inv || !stacks(a).length) return manual ? { ok: false, moved: 0, reason: 'ตอนนี้ฝากไม่ได้ (เกมไม่พร้อม ตัวละครตาย หรือมีผู้เล่นอยู่หน้าเกม)' } : undefined;
  const origin = HUB.mapOf(g); const startedAt = Date.now();
  // the player's stop (dashboard / game) or switching the collecting off during the round: AUTO is not turned on again
  const noResume = () => (g.userStopAt || 0) >= startedAt || (g.gatherOffAt || 0) >= startedAt;
  // Existing entitlement only. Never open a purchase dialog or buy a vault.
  const unavailable = Error('อ่านคลังจากจุดนี้ไม่ได้');
  const denied = Error('เกมไม่อนุญาตให้ฝากจากจุดนี้');
  if (!HUB.isFieldMap(origin) && !HUB.isTown(origin)) return manual ? { ok: false, moved: 0, reason: 'ฝากจากแมพนี้ไม่ได้' } : undefined;
  g.bagBusy = true;
  g.materialTrip = true;
  if (preview) g.bankPreviewAt = Date.now() + 10 * 60000;
  const receipts = [];
  const noMatch = 'ไม่มีรายการตามกฎฝาก หรือคลังไม่มีที่ว่าง';
  let moved = 0, kinds = 0, reason = '', home = null, resume = false;
  const remote = () => !home && a.remoteBankUntil > Date.now();
  const check = () => { if (!safe()) throw Error('หยุดเพราะสถานะเกมเปลี่ยนหรือผู้เล่นกลับมา'); };
  const active = () => !!manual || (enabled() && settings().materialWalk === true);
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
    const prev = a.bank;
    check();
    if (!await HUB.sendInput(id, { type: 'bankQuery' })) throw unavailable;
    await waitFor(() => a.bank && a.bank !== prev && a.bank.vaults.length, 20, 250, unavailable);
    check();
    if (account.bankVaults !== a.bank.vaults.length) { account.bankVaults = a.bank.vaults.length; HUB.store.save(); }
    if (!enabled()) throw Error('ปิดฝากวัตถุดิบแล้ว');
    if (policy(id).mode === 'existing') {
      const seen = g.bankNotified || (g.bankNotified = new Map());
      const unseen = stacks(a).filter(([key]) => matching(a.bank, key) < 0 && Date.now() - (seen.get(key) || 0) >= 86400000);
      if (unseen.length) {
        for (const [key] of unseen) seen.set(key, Date.now());
        HUB.notify(id, 'bag', 'วัตถุดิบที่ยังไม่มีในคลัง เก็บไว้ในกระเป๋า · ' + unseen.map(([key]) => HUB.pretty(key)).join(', '));
      }
    }
    if (!rows(true).length) throw Error(noMatch);
  }
  async function walkToBank() {
    check();
    if (home || !rows(false).length) throw Error(noMatch);
    if (!active()) throw Error('ปิดการเดินไปคลังแล้ว');
    // entitlement first: no vault ever read for this account -> no AUTO pause and no walk (a read from the game opens it once)
    if (!(a.bank?.vaults?.length > 0 || account.bankVaults > 0)) throw Error('ยังไม่พบว่าบัญชีนี้มีคลัง ไม่เดินไปคลัง · เปิดคลังในเกมหนึ่งครั้งก่อน');
    const town = HUB.bankTown(origin);
    if (!town) throw Error('ไม่พบเมืองในภูมิภาคนี้');
    const ui = await HUB.liveUi(id);
    const spot = await position(g);
    check();
    if (!active() || !heavy() || !rows(false).length || ui.sleeping || !valid(spot) || spot.map !== origin || HUB.mapOf(g) !== origin ||
        (!manual && HUB.isFieldMap(origin) && ui.auto !== true)) throw Error('รอ AUTO ฟาร์มและพิกัดที่ยืนยันได้');
    resume = ui.auto === true;
    home = spot;
    if (resume && !await HUB.setAuto(id, false)) throw Error('พัก AUTO ไม่สำเร็จ');
    if (resume) await waitFor(async () => (await HUB.liveUi(id)).auto === false, 10, 250, 'ยืนยันการพัก AUTO ไม่ได้');
    await travel(town, false);
    const npc = await HUB.findNpc(g, { act: 'bank' });
    if (!valid(npc) || npc.map !== town) throw Error('ไม่พบผู้ดูแลคลัง');
    await approach(town, npc, false);
    await query();
  }
  async function depositHere() {
    const done = new Set(receipts.map(r => r.key));
    for (const { key } of rows(true).filter(r => !done.has(r.key)).slice(0, 20 - kinds)) {
      if (!enabled() || (!manual && g.data.stats.weightPct < (settings().bagAt ?? 60))) break;
      const viaRemote = remote();
      if (!viaRemote && !nearby(await HUB.findNpc(g, { act: 'bank' }))) throw denied;
      check();
      if (!enabled() || (home && !active())) break;
      const row = rows(true).find(x => x.key === key);
      if (!row) continue;
      const { qty, vault, keep } = row;
      const before = a.bank;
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
        // confirmed = the vault gained at least qty AND the bag went down (not exactly the reserve: AUTO may drop one more of the same ore meanwhile)
        return a.bank && a.bank !== before && count(a.bank, vault, key) >= count(before, vault, key) + qty &&
          a.inv && (a.inv.get(key) ?? 0) < keep + qty;
      }, 24, 250, 'ยังยืนยันยอดฝากไม่ได้ หยุดรอบนี้');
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
  } catch (e) { reason = e.message; }
  finally {
    try {
      if (home && !manual) {
        await travel(origin, true);
        await approach(origin, home, true);
        check();
        if (resume && noResume()) reason = [reason, 'ไม่เปิด AUTO คืน เพราะคุณสั่งหยุดหรือปิดการเก็บ'].filter(Boolean).join(' · ');
        else if (resume) {
          if (!await HUB.setAuto(id, true, { unlessSleeping: true })) throw Error('เปิด AUTO คืนไม่ได้');
          await waitFor(async () => (await HUB.liveUi(id)).auto === true, 10, 250, 'ยืนยันการเปิด AUTO คืนไม่ได้');
        }
      } else if (manual && resume && !noResume() && HUB.mapOf(g) === origin) {
        // the player's deposit ended without leaving the farm map: the pause for the walk is undone
        await HUB.setAuto(id, true, { unlessSleeping: true });
      }
    } catch (e) { reason += ' กลับจุดฟาร์มไม่สำเร็จ ' + e.message; }
    finally {
      if (home) g.travelling = null;
      g.materialTrip = false; g.bagBusy = false;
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
      if (reason && reason !== noMatch && !manual) {
        const sent = g.bankNoticeAt || (g.bankNoticeAt = new Map()); const k = reason.trim().replace(/\d+/g, '#');
        if (reason.includes('กลับจุดฟาร์มไม่สำเร็จ') || Date.now() - (sent.get(k) || 0) >= NOTICE_EVERY) {
          sent.set(k, Date.now()); HUB.notify(id, 'bag', '🏦 ' + why);
        }
      }
      HUB.pushState();
    }
  }
  return { ok: !!moved && !reason, moved, kinds, reason };
};
