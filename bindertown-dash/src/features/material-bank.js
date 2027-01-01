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
// The rest of the game's "gather" category (client 20261231): spirit wisps, Node War materials, day / night / event materials.
const gathered = ['sw_wisp1', 'sw_wisp2', 'sw_wisp3', 'sw_wisp4', 'sw_wisp5', 'sw_gold_wisp',
  ...['wood', 'ore', 'herb', 'fish', 'wisp'].flatMap(k => [6, 7, 8].map(n => `nw_m_${k}${n}`)),
  'owlwood_knot', 'dewbark', 'lampstone', 'dawn_quartz', 'moth_orchid', 'dewdrop_clover', 'lanternfish', 'mirror_carp', 'windfall_seed', 'omen_feather'];
for (const key of gathered) materials.add(key);
// a Fine / Pristine grade of a listed material is "id~1" / "id~2" (the game's own ids)
const kindOf = key => String(key).replace(/~[12]$/, '');
// HUB.pretty drops the grade, but each grade is its own id with its own stacks: every text here says which one
const GRADES = { '': '', '~1': 'Fine', '~2': 'Pristine' };
const label = key => { const grade = GRADES[String(key).slice(kindOf(key).length)]; return HUB.pretty(key) + (grade ? ` (${grade})` : ''); };
// a refusal about the place, the character or the pace holds for every item, not just the one sent
const ROUND_REFUSAL = /ผู้ดูแลคลัง|คลังระยะไกล|ใกล้|สิทธิ์|ต่อสู้|ตาย|เร็วเกิน|รอสักครู่|remote bank|too far|too fast|combat|permission|wait/i;
// a vault "has" an item when it holds any grade of it; capacity and stacks stay per exact id (grades never share a stack)
const hasBase = (v, key) => v.some(x => x.qty > 0 && kindOf(x.id) === kindOf(key));
// every vault holding any grade of it; 0 = none
const vaultsOf = (bank, key) => bank.vaults.flatMap((v, i) => hasBase(v, key) ? [i + 1] : []).join(', ') || 0;
// The game's vault holds 100 STACKS, not 100 kinds (client 20261231): 999 a stack, 9,999 for gathered things and two coins,
// essences and Spirit Cards take no stack.
const VAULT_STACKS = 100;
const BIG = new Set([...gathered, 'wood', 'resin_wood', 'ironwood', 'elderwood', 'spiritwood', 'stone', 'copper_ore', 'iron_ore', 'mithril_ore', 'star_shard',
  'herb_leaf', 'moonleaf', 'frost_mint', 'ember_root', 'spirit_bloom', 'raw_fish', 'river_trout', 'silverfin', 'frost_koi', 'spirit_koi',
  'amber_resin', 'raw_gem', 'golden_pollen', 'old_pearl', 'spirit_coin', 'nw_core']);
const stackSize = key => BIG.has(String(key).replace(/^cash:/, '').replace(/[~|+#*@!%^&].*$/, '')) ? 9999 : 999;
const stackless = key => /^(?:cash:)?(?:essence_|spirit_card)/.test(key);
const stacksOf = (key, qty) => stackless(key) || !(qty > 0) ? 0 : Math.ceil(qty / stackSize(key));
function vaultUsed(vault) {
  const sum = new Map();
  for (const x of vault || []) if (x.qty > 0) sum.set(x.id, (sum.get(x.id) || 0) + x.qty);
  return [...sum].reduce((n, [key, qty]) => n + stacksOf(key, qty), 0);
}
// Where the next pieces of one item go: room left in a stack of this exact id, then a free stack in a vault that has this
// id, then one in a vault that has another grade of it, then any vault (never for "only what the vault has"). null = no room.
function place(bank, key, existingOnly) {
  const rows = bank.vaults.map((v, vault) => {
    const held = count(bank, vault, key), used = vaultUsed(v), size = stackSize(key);
    const open = used > VAULT_STACKS ? 0 : stackless(key) ? Number.MAX_SAFE_INTEGER : (stacksOf(key, held) + VAULT_STACKS - used) * size - held;
    return { vault, held, open, base: hasBase(v, key), partial: held && open > 0 && !stackless(key) ? stacksOf(key, held) * size - held : 0 };
  });
  const has = rows.filter(r => r.held && r.open > 0);
  const top = has.find(r => r.partial > 0);
  if (top) return { vault: top.vault, max: top.partial };
  const pick = has[0] || rows.find(r => r.base && r.open > 0) || (!existingOnly && rows.find(r => r.open > 0));
  return pick ? { vault: pick.vault, max: pick.open } : null;
}
function stacks(a) {
  return [...a.inv].filter(([key, n]) => materials.has(kindOf(key)) && Number.isSafeInteger(n) && n > 0 &&
    a.locks && !a.locks.has(key) && a.bound && !a.bound.has(key)).sort((a, b) => b[1] - a[1]);
}
const modes = ['existing', 'all', 'custom'];
// An automatic round of the deposit switch takes every listed kind, also new ones: a saved "existing only" or "selected only"
// mode does not hold it back (those stay for a confirmed list and the old global round). Saved reserves are kept in every case.
const opted = id => { const g = HUB.games?.get(id); return HUB.account?.(id)?.depositAuto !== undefined || !!g?.depositOwner || !!g?.manualDeposit; };
const policy = (id, asked = false) => {
  const saved = HUB.account?.(id)?.materialPolicy;
  if (HUB.account?.(id)?.depositAuto === true && !HUB.games?.get(id)?.manualDeposit) return { mode: 'all', items: saved?.items || {} };
  return saved || { mode: asked || opted(id) ? 'all' : 'existing', items: {} };
};
const matching = (bank, key) => bank.vaults.findIndex(v => hasBase(v, key));
// asked: a list the player is about to be shown (no round running yet)
function plan(id, a, bankKnown = true, asked = false) {
  if (!a?.inv || (bankKnown && !a.bank?.vaults?.length)) return [];
  const { mode, items } = policy(id, asked);
  if (!modes.includes(mode) || !items) return [];
  const rows = [];
  for (const [key, held] of stacks(a)) {
    if (HUB.bossHeld?.(HUB.games.get(id), key)) continue;
    const rule = items[key] || items[kindOf(key)];
    if ((bankKnown && mode === 'existing' && matching(a.bank, key) < 0) || (mode === 'custom' && rule?.selected !== true)) continue;
    const keep = rule?.keep ?? 0;
    if (!Number.isSafeInteger(keep) || keep < 0 || held <= keep) continue;
    const want = held - keep;
    if (!bankKnown) { rows.push({ key, qty: want, want, keep, vault: -1 }); continue; }
    const to = place(a.bank, key, mode === 'existing');
    if (to) rows.push({ key, qty: Math.min(want, to.max), want, keep, vault: to.vault });
  }
  return rows.sort((x, y) => y.want - x.want);
}
const names = keys => keys.slice(0, 4).map(label).join(', ') + (keys.length > 4 ? ` และอีก ${keys.length - 4} ชนิด` : '');
const RULES = 'แผนฟาร์ม → กฎวัตถุดิบ (ขั้นสูง)';
// Why no row is left, with what the player can do. stuck: only a change of rules, vault or bag kinds can alter it (no timed retry).
function whyNone(id, a, bankKnown) {
  const held = a?.inv ? stacks(a) : [];
  if (!held.length) return { text: 'ไม่มีวัตถุดิบที่ฝากได้ (ของล็อก ผูกตัว อุปกรณ์ ยา การ์ด และของที่ไม่ใช่วัตถุดิบ ไม่ฝาก)', stuck: false };
  const { mode, items } = policy(id);
  const chosen = held.filter(([k]) => !HUB.bossHeld?.(HUB.games?.get(id), k) && (mode !== 'custom' || (items?.[k] || items?.[kindOf(k)])?.selected === true));
  if (!chosen.length) return { text: mode === 'custom' ? `กฎของบัญชีนี้ฝาก "เฉพาะชนิดที่เลือก" และไม่ได้เลือก ${names(held.map(([k]) => k))} · ติ๊กเลือกใน ${RULES}` : 'วัตถุดิบในกระเป๋าเป็นของบอสที่เก็บไว้', stuck: true };
  const over = chosen.filter(([k, n]) => n > ((items?.[k] || items?.[kindOf(k)])?.keep ?? 0));
  if (!over.length) return { text: 'วัตถุดิบในกระเป๋าไม่เกินจำนวนสำรองที่ตั้งไว้', stuck: false };
  const absent = bankKnown && mode === 'existing' ? over.filter(([k]) => matching(a.bank, k) < 0) : [];
  if (absent.length === over.length) return { text: `คลังยังไม่มี ${names(absent.map(([k]) => k))} และบัญชีนี้ฝาก "เฉพาะของที่มีในคลัง" · เลือก "วัตถุดิบทั้งหมดในรายการ" ใน ${RULES} หรือฝากชนิดนั้นเองหนึ่งครั้ง`, stuck: true };
  return { text: 'คลังเต็ม ทุกคลังไม่มีกองว่างหรือที่ว่างในกองเดิม (คลังละ 100 กอง) · จัดคลังในเกม โปรแกรมไม่ซื้อคลังเพิ่ม', stuck: true };
}
// The player's own deposit (the Dashboard button) may move no more than the list that was confirmed, over all its pieces.
const rowsFor = (id, a, manual, bankKnown = true) => (manual?.confirmed
  ? plan(id, a, bankKnown).map(r => ({ ...r, qty: Math.min(r.qty, (manual.confirmed.get(r.key) || 0) - (manual.sent?.get(r.key) || 0)) })).filter(r => r.qty > 0)
  : plan(id, a, bankKnown));
HUB.canDepositMaterial = (id, a, item, qty, vault) => rowsFor(id, a, HUB.games.get(id)?.manualDeposit).some(row =>
  row.key === item && row.qty === qty && row.vault === vault);
HUB.materialWhy = (id, a, bankKnown) => whyNone(id, a, bankKnown).text;
HUB.materialRows = (id, a, bankKnown, asked) => plan(id, a, bankKnown, asked).map(r => ({ key: r.key, name: label(r.key), qty: r.want }));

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
  const legacy = account.depositAuto === undefined && HUB.store?.data?.settings?.materialBank === true;
  return { ...(account.materialPolicy || { mode: legacy ? 'existing' : 'all', items: {} }), history: account.materialHistory || [], catalog: [...materials].sort().map(key => ({
    key, name: HUB.pretty(key), held: [...(a?.inv || [])].reduce((n, [k, q]) => n + (kindOf(k) === key ? q : 0), 0),
    vault: a?.bank?.vaults ? vaultsOf(a.bank, key) : null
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
      // going back aims at the spot itself for a few tries; 2.5 tiles is still accepted when the game stops short of it
      if (Math.hypot(p.x - target.x, p.y - target.y) <= (returning && i < 4 ? 0.5 : 2.5)) return true;
      if (!await HUB.sendInput(id, { type: 'moveTo', x: target.x + (returning ? 0 : 1), y: target.y })) throw Error('ส่งคำสั่งเดินไม่ได้');
    }
    await HUB.sleep(1500);
  }
  throw Error('เดินไม่ถึงพิกัด');
};

// manual.confirmed (Map item -> quantity): the player pressed "deposit" and confirmed that list. No weight threshold, no
// automatic-round switches, and the character stays at the bank: going back is the player's own button.
// owned (the per-account deposit-at-capacity switch): the switch alone allows the deposit AND the walk, AUTO may be on or off; bagAuto / materialBank / materialWalk are not asked. An account that never chose the switch keeps the old global settings.
HUB.materialBank = async function materialBank(id, g, manual = null, owned = false) {
  const startedAt = Date.now();
  const settings = () => HUB.store.data.settings;
  // the account's own round goes by weight or slots; the old global round by weight only
  const heavy = () => !!manual || (owned ? HUB.bagCapacity(g).full : g.data.stats.weightPct >= (settings().weightFullPct ?? 90));
  const step = text => { if (owned) depositNote(g, text, true); };
  const preview = !owned && !heavy();
  const rows = (bankKnown) => rowsFor(id, a, manual, bankKnown);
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
    !g.data.stats.dead && !g.humanCheck && !(owned ? HUB.actedSince(g, startedAt) : HUB.atWindow(g)) && !HUB.inRaid(g) && !HUB.WORLD_ARENAS.has(HUB.mapOf(g));
  // the account's own switch wins over the global settings once it has been chosen (on: its own round does it; off: none)
  const enabled = () => !!manual || (!cancelled() && (owned ? account?.depositAuto === true
    : account?.depositAuto === undefined && settings().bagAuto !== false && settings().materialBank === true));
  if (owned && !heavy()) return { ok: false, moved: 0, reason: 'ยังไม่ถึงเกณฑ์ฝาก' };
  if (manual ? g.bagBusy || !safe() || HUB.travellingNow(g) || !a?.inv
    : !enabled() || (preview && (!(g.data.stats.weightPct >= 80) || Date.now() < g.bankPreviewAt)) || g.bagBusy || !safe() || (owned ? blockerOf(g) : HUB.driverOf(g)) || HUB.travellingNow(g) ||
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
  const refusals = [], skip = new Set(); // ids the game refused this round: not sent again
  let refusedInRow = 0;
  let noMatch = '', stuck = false, uncertain = null, refused = false, stopped = false, returned = false, autoNote = '', mode = '', left = [];
  const into = () => receipts.length ? ' เข้าคลัง ' + [...new Set(receipts.map(r => r.vault))].sort().join(', ') : '';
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
    // the account's own round takes a free warp when the game offers one; it never pays
    const result = await HUB.travelTo(id, g, map, stop, owned ? { mode: 'auto' } : {});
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
    step('กำลังตรวจคลัง');
    check();
    if (!await HUB.sendInput(id, { type: 'bankQuery' })) throw unavailable;
    await waitFor(() => {
      if (a.bankResult !== said && a.bankResult?.ok === false) { unavailable.message = 'เกมไม่ให้อ่านคลัง: ' + a.bankResult.reason; throw unavailable; }
      return a.bank && a.bank !== prev && a.bank.vaults.length;
    }, 20, 250, unavailable);
    check();
    if (account.bankVaults !== a.bank.vaults.length) { account.bankVaults = a.bank.vaults.length; HUB.store.save(); }
    if (!enabled()) throw Error('ปิดฝากวัตถุดิบแล้ว');
    if (policy(id).mode === 'existing') {
      const seen = g.bankNotified || (g.bankNotified = new Map());
      const unseen = stacks(a).filter(([key]) => matching(a.bank, key) < 0 && Date.now() - (seen.get(key) || 0) >= 86400000);
      if (unseen.length) {
        for (const [key] of unseen) seen.set(key, Date.now());
        HUB.notify(id, 'bag', 'วัตถุดิบที่ยังไม่มีในคลัง เก็บไว้ในกระเป๋า · ' + unseen.map(([key]) => label(key)).join(', '));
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
    mode = ui.mode || ''; // hunt / gather / fish: the game keeps it, and it is checked again after AUTO is back
    home = spot;
    if (resume && !await HUB.setAuto(id, false)) throw Error('พัก AUTO ไม่สำเร็จ');
    if (resume) await waitFor(async () => (await HUB.liveUi(id)).auto === false, 10, 250, 'ยืนยันการพัก AUTO ไม่ได้');
    step(`กำลังไป ${HUB.mapName(town)}`);
    await travel(town, false);
    const npc = await HUB.findNpc(g, { act: 'bank' });
    if (!valid(npc) || npc.map !== town) throw Error('ไม่พบผู้ดูแลคลัง');
    step('กำลังเดินไปหาผู้ดูแลคลัง');
    // where the game's own "walk to this NPC" button goes (client 20261231): one tile below, never onto the NPC's side
    await HUB.walkToSpot(id, g, town, { x: npc.x + 0.5, y: npc.y + 1.5 }, true, () => {
      check();
      if (!active()) throw Error('ปิดการเดินไปคลังแล้ว');
    });
    try { await query(); } catch (e) { throw e === unavailable ? Error(`ถึงผู้ดูแลคลังแล้ว แต่${e.message}`) : e; }
  }
  async function depositHere() {
    const touched = new Set(receipts.map(r => r.key));
    // the switch's own round takes every eligible kind (a finite list); the other rounds keep 20 kinds a trip. One kind may
    // take several requests (the room left in a stack, then another vault), each confirmed before the next.
    // Still above it: the program reviewer's limit of 120 deposit requests per account per hour (auditor.js).
    const list = rows(true);
    for (const { key } of owned ? list : list.slice(0, Math.max(0, 20 - kinds))) {
      if (skip.has(key)) continue;
      for (let piece = 0; piece < 12; piece++) {
        if (!enabled() || (!manual && !owned && g.data.stats.weightPct < (settings().bagAt ?? 60))) break;
        const viaRemote = remote();
        if (!viaRemote && !nearby(await HUB.findNpc(g, { act: 'bank' }))) throw denied;
        check();
        if (!enabled() || (home && !active())) break;
        const row = rows(true).find(x => x.key === key);
        if (!row) break;
        const { qty, vault } = row; // want = all that was due of this kind, qty = what fits this time
        const had = a.inv.get(key);
        const before = a.bank, said = a.bankResult;
        const notice = g.lastNotice;
        step(`กำลังฝาก ${label(key)} × ${qty} เข้าคลัง ${vault + 1}`);
        check();
        const message = { type: 'bankItem', action: 'deposit', vault, itemId: key, qty };
        if (!await HUB.sendInput(id, message)) {
          const why = HUB.auditCheck?.(id, message)?.why; // the reviewer's own reason, e.g. its hourly limit
          if (viaRemote && !why) throw denied;
          throw Error(why ? `ส่งคำขอฝากไม่ได้: ${why}` : 'ส่งคำขอฝากไม่ได้');
        }
        let refusal = null;
        uncertain = { key, held: had }; // sent: until the vault and the bag both show it, no later round may send it again
        await waitFor(() => {
          // A timeout alone is not proof of rejection. Do not replay an uncertain transfer.
          if (viaRemote && g.lastNotice && g.lastNotice !== notice &&
              /ผู้ดูแลคลัง|คลังระยะไกล|remote bank/i.test(g.lastNotice.text) &&
              a.bank === before && a.inv?.get(key) === had) { uncertain = null; throw denied; }
          // the game's own answer to a bank action: a refusal carries its reason
          if (a.bankResult !== said && a.bankResult?.ok === false && a.bank === before && a.inv?.get(key) === had) {
            if (viaRemote && /ผู้ดูแลคลัง|คลังระยะไกล|remote bank/i.test(a.bankResult.reason)) { uncertain = null; throw denied; }
            refusal = a.bankResult.reason || '';
            return true;
          }
          // confirmed = the vault gained at least qty AND the bag went down (not exactly: AUTO may drop one more of the same ore meanwhile)
          return a.bank && a.bank !== before && count(a.bank, vault, key) >= count(before, vault, key) + qty &&
            a.inv && (a.inv.get(key) ?? 0) < had;
        }, 24, 250, `ส่งคำขอฝาก ${label(key)} แล้ว แต่ยังยืนยันยอดฝากไม่ได้ หยุดรอบนี้ ไม่ส่งซ้ำ`);
        uncertain = null;
        if (refusal !== null) {
          refused = true; skip.add(key);
          refusals.push(`${label(key)} (คลัง ${vault + 1}): ${refusal || 'ไม่บอกเหตุผล'}`);
          // go on to other items only after a stated reason about this one; three in a row is not about one item
          if (!refusal || ROUND_REFUSAL.test(refusal) || ++refusedInRow >= 3) throw Error('หยุดรอบนี้ ไม่ส่งชนิดอื่นต่อ');
          break;
        }
        refusedInRow = 0;
        moved += qty;
        if (!touched.has(key)) { touched.add(key); kinds++; }
        if (manual) (manual.sent || (manual.sent = new Map())).set(key, (manual.sent.get(key) || 0) + qty);
        receipts.push({ at: Date.now(), key, qty, vault: vault + 1 });
        if (qty >= row.want) break; // a next piece only when this one was cut short by the room left
      }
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
    if (moved && a.bank?.vaults && policy(id).mode === 'existing')
      left = stacks(a).filter(([key]) => matching(a.bank, key) < 0).map(([key]) => key);
    // the switch's round: whatever is still above its reserve had no room in any vault
    if (owned && moved && a.bank?.vaults) {
      const { items } = policy(id);
      left = stacks(a).filter(([key, n]) => n > ((items?.[key] || items?.[kindOf(key)])?.keep ?? 0) && !HUB.bossHeld?.(g, key) && !plan(id, a).some(r => r.key === key)).map(([key]) => key);
    }
  } catch (e) { reason = e.message; }
  finally {
    if (refusals.length) reason = ['เกมปฏิเสธการฝาก ' + refusals.join(' · '), reason].filter(Boolean).join(' · ');
    try {
      if (home && !manual) {
        step('กำลังกลับจุดเดิม');
        await travel(origin, true);
        // back to the channel it left (free, the game's own menu), before the walk to the exact spot
        if (channel && await HUB.readChannel(g) !== channel) await HUB.switchChannel(id, g, channel, check);
        await approach(origin, home, true);
        if (channel && await HUB.readChannel(g) !== channel) throw Error(`ยังยืนยัน CH${channel} ไม่ได้`);
        check();
        // a deposit that was refused or not confirmed does not keep the character idle: once the same spot and channel are
        // verified, AUTO comes back as it was, unless the player stopped it meanwhile
        stopped = noResume();
        const off = () => `ไม่เปิด AUTO คืน เพราะคุณสั่งหยุดหรือปิด${cancelled() ? 'การฝาก' : 'การเก็บ'}`;
        if (stopped) { if (resume) autoNote = off(); }
        else if (resume) {
          if (!await HUB.setAuto(id, true, { unlessSleeping: true })) throw Error('เปิด AUTO คืนไม่ได้');
          await waitFor(async () => (await HUB.liveUi(id)).auto === true, 10, 250, 'ยืนยันการเปิด AUTO คืนไม่ได้');
          const now = (await HUB.liveUi(id)).mode || '';
          // a stop that arrived while AUTO was being turned on still wins
          if (noResume()) { stopped = true; await HUB.setAuto(id, false); autoNote = off(); }
          else if (mode && now !== mode) { await HUB.setAuto(id, false); throw Error(`เปิด AUTO แล้วโหมดในเกมคือ ${now || 'อ่านไม่ได้'} ไม่ใช่ ${mode} จึงปิดไว้`); }
        }
        returned = true;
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
      // a return that was not verified (failed, interrupted) or a stop: nothing may start hunting or AUTO by itself (HUB.depositHeld)
      if (owned && home) g.depositHold = returned && !stopped ? 0 : Date.now();
      if (owned && home) g.autoSeenOffAt = Date.now(); // the stuck-AUTO clock starts again: the trip itself is no idle time
      if (owned && g.bounty) g.bounty.progAt = Date.now(); // the trip is not "no progress"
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
      const why = ['ฝากวัตถุดิบ ' + moved + ' ชิ้น (' + kinds + ' ชนิด)' + into(), reason, autoNote].filter(Boolean).join(' · ');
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
  return { ok: !!moved && !reason, moved, kinds, into: into(), reason: [reason, autoNote].filter(Boolean).join(' · '),
    uncertain, stuck: refused || (!!owned && !reason && left.length > 0) || (!moved && stuck && reason === noMatch), byPlayer: !!owned && HUB.actedSince(g, startedAt),
    left: left.length ? `ยังเหลือ ${names(left)} (${owned ? 'คลังไม่มีช่องว่าง' : 'คลังยังไม่มีชนิดนี้'})` : '' };
};

// ---------- the account's one deposit switch and its own round ----------
// One round per account at a time; it does not depend on the bag run, on AUTO or on the collecting plan. It waits while something else
// drives the account or a hand is on the game. After a round that did not work it waits, and after MAX_FAILS it stops trying.
const HAND_QUIET_MS = 20000;
const MAX_FAILS = 3;
const fullAt = () => HUB.store.data.settings.weightFullPct ?? 90;
// Only what the game page showed (weight bar, "used / cap" of the bag). Unread is null, never zero.
HUB.bagCapacity = function bagCapacity(g) {
  const s = g?.data?.stats || {};
  const weight = typeof s.weightPct === 'number' && Number.isFinite(s.weightPct) ? s.weightPct : null;
  // "0 / n" with things in the bag is the page before it drew the bag
  const read = Number.isInteger(s.slotsUsed) && s.slotsMax > 0 && !(s.slotsUsed === 0 && g.adapter?.inv?.size);
  const used = read ? s.slotsUsed : null, max = read ? s.slotsMax : null;
  const at = fullAt();
  return { weight, used, max, at, known: weight !== null && read, full: (weight !== null && weight >= at) || (read && used * 100 / max >= at) };
};
// A bounty drives the account only while it travels or a step is running; standing and hunting, it can be paused: the round sets
// materialTrip, and the bounty step then waits (HUB.mayAct) until the character is back.
function blockerOf(g) {
  const d = HUB.driverOf(g);
  if (d !== 'bounty') return d;
  if (g.bounty.busy || g.bounty.phase === 'travel') return 'bounty';
  // hidden behind the bounty in driverOf's order, still at work
  if (g.turbo?.running) return 'refine';
  if (g.ramReloadAt && Date.now() - g.ramReloadAt < 90 * 1000) return 'ram';
  return null;
}
function waitingFor(g) {
  if (g.data.stats.dead) return 'รอ: ตัวละครตาย';
  if (g.humanCheck) return 'รอ: เกมขอยืนยันว่าเป็นคน';
  if (HUB.travellingNow(g)) return 'รอ: กำลังเดินทาง';
  const d = blockerOf(g);
  if (d) return `รอ: กำลัง${HUB.DRIVE_TH[d]}`;
  if (g.bagBusy) return 'รอ: กำลังจัดกระเป๋า';
  return '';
}
const depositNote = (g, text, busy = false) => { const d = g.deposit || (g.deposit = { text: '', busy: false }); if (d.text !== text || d.busy !== busy) { d.text = text; d.busy = busy; HUB.pushState?.(); } };
// What a new trip could find different. sig: what the last vault read would take now (a new kind the vault has no room for
// changes nothing); after MAX_FAILS only the vaults or the rules count. The vaults by their rows, not their stack counts:
// taking part of a stack out frees room and leaves the count as it was.
const vaultSig = (id, g) => JSON.stringify([policy(id), (g.adapter.bank?.vaults || []).map(v => v.map(x => `${x.id}:${x.qty}`).sort()), HUB.account(id)?.depositAuto]);
const signature = (id, g) => vaultSig(id, g) + JSON.stringify(plan(id, g.adapter, !!g.adapter.bank?.vaults?.length, true).map((r) => r.key).sort());
function resting(id, g) {
  const r = g.depositRest;
  if (!r) return false;
  // sent and never confirmed: nothing is sent again until the bag shows fewer of it (or the player switches off and on)
  if (r.uncertain) return !g.adapter.inv.size || (g.adapter.inv.get(r.uncertain.key) ?? 0) >= r.uncertain.held; // an empty bag = not read
  return Date.now() < r.until && r.sig === (r.hard ? vaultSig(id, g) : signature(id, g));
}
function nextAction(id, g, on) {
  if (!HUB.playing?.(g) || !g.adapter?.inv) return 'เข้าเกมและรอให้อ่านกระเป๋าได้ก่อน';
  if (g.depositBusy) return 'ฝากให้ยืนยันแล้วกลับจุดเดิม';
  const held = HUB.depositHeld(g) ? 'AUTO/ค่าหัวพักไว้ เพราะกลับจุดเดิมไม่สำเร็จหรือมีคำสั่งหยุด · เปิด AUTO เองเมื่อพร้อม · ' : '';
  if (!on) return `${held}เปิดสวิตช์เพื่อให้ฝากเองเมื่อกระเป๋าถึงความจุ`;
  const cap = HUB.bagCapacity(g);
  if (!cap.full) return held + (cap.known ? `จะฝากเมื่อน้ำหนักหรือช่องถึง ${cap.at}%` : 'อ่านน้ำหนัก/ช่องไม่ครบ · ยังไม่ถือว่ากระเป๋าว่าง');
  if (!resting(id, g)) return `${held}กระเป๋าถึงเกณฑ์ · จะเริ่มรอบฝากเมื่อไม่มีสิ่งที่ต้องรอ`;
  if (g.depositRest.uncertain) return `${held}ไม่ส่งซ้ำจนกว่าของชิ้นนั้นจะลดลง · ตรวจคลังในเกม แล้วปิดและเปิดสวิตช์ใหม่`;
  if (g.depositRest.until === Infinity) return `${held}ไม่เดินซ้ำ · จะฝากเองเมื่อคลังหรือกฎเปลี่ยน หรือกระเป๋ามีชนิดที่คลังรับได้`;
  return `${held}ลองใหม่เวลา ${new Date(g.depositRest.until).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}`;
}
HUB.depositState = (id) => {
  const a = HUB.account(id); const g = HUB.games.get(id); const d = g?.deposit;
  const on = a?.depositAuto === true;
  const cap = g && HUB.playing?.(g) ? HUB.bagCapacity(g) : null;
  return { on, chosen: a?.depositAuto !== undefined, text: d?.text || '', busy: !!d?.busy, last: d?.last || null,
    bag: cap && { weight: cap.weight === null ? null : Math.round(cap.weight), used: cap.used, max: cap.max }, next: g ? nextAction(id, g, on) : 'เปิดเกมของบัญชีนี้ก่อน' };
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
  if (g && !g.depositBusy) { g.depositRest = null; g.depositFails = 0; g.depositHold = 0; depositNote(g, ''); }
  HUB.pushState?.();
  return { ok: true, text: on ? 'เปิดแล้ว · ถึงความจุจะฝากแล้วกลับจุดเดิม' : 'ปิดแล้ว' };
};
async function depositRound(id, g) {
  g.depositBusy = true; depositNote(g, 'กำลังฝากแล้วกลับ', true);
  let r;
  try { r = await HUB.materialBank(id, g, null, true); } catch (e) { r = { ok: false, moved: 0, reason: e.message }; }
  const moved = r?.moved || 0; const why = r?.reason || '';
  g.depositBusy = false;
  // the player taking over is not a failure of the round
  if (moved && !why) g.depositFails = 0; else if (!r?.byPlayer) g.depositFails = (g.depositFails || 0) + 1;
  const hard = g.depositFails >= MAX_FAILS;
  const stop = !!(r?.stuck || r?.uncertain || hard);
  if (g.adapter?.inv) g.depositRest = { hard, uncertain: r?.uncertain || null, why: why || r?.left, sig: hard ? vaultSig(id, g) : signature(id, g), until: stop ? Infinity : Date.now() + (moved ? 2 : 30) * 60000 };
  // the result stays until the next round; the note above it is only what is happening now
  const d = g.deposit || (g.deposit = { text: '', busy: false });
  d.last = { at: Date.now(), ok: !!moved && !why, text: moved ? [`ฝากแล้ว ${moved} ชิ้น${r.into || ''}`, why, r?.left].filter(Boolean).join(' · ') : why || 'ไม่ได้ฝาก' };
  depositNote(g, '');
  return r;
}
HUB.depositTick = async function depositTick() {
  const rounds = [];
  for (const [id, g] of HUB.openGames()) {
    if (HUB.account(id)?.depositAuto !== true || g.depositBusy || !HUB.playing(g) || !g.adapter?.inv) continue;
    const cap = HUB.bagCapacity(g);
    if (!cap.full) { if (cap.known && !g.depositRest?.uncertain) { g.depositRest = null; g.depositFails = 0; } depositNote(g, ''); continue; }
    const wait = waitingFor(g);
    if (wait) { depositNote(g, wait); continue; }
    if (HUB.actedSince(g, Date.now() - HAND_QUIET_MS)) { depositNote(g, 'รอ: คุณเพิ่งกดหรือคลิกในหน้าเกม'); continue; }
    if (resting(id, g)) { depositNote(g, g.depositRest.until === Infinity ? `กระเป๋ายังถึงเกณฑ์ · ${g.depositRest.why || 'ฝากเพิ่มไม่ได้'}` : ''); continue; }
    depositNote(g, '');
    rounds.push(depositRound(id, g));
  }
  await Promise.all(rounds);
};
