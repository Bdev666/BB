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
HUB.canDepositMaterial = (a, item, qty) => !!a?.inv && stacks(a).some(([key, n]) => key === item && n === qty);
const slot = (bank, key) => {
  const same = bank.vaults.findIndex(v => v.some(x => x.id === key));
  return same >= 0 ? same : bank.vaults.findIndex(v => v.length < 100);
};
const count = (bank, v, key) => bank.vaults[v]?.find(x => x.id === key)?.qty || 0;
const position = g => HUB.pageRun(g, '(() => { const g=window.__game, m=g.me(); return {map:g.mapId(),x:m.x,y:m.y}; })()', 'bank position');
const valid = p => p && Number.isFinite(p.x) && Number.isFinite(p.y);

HUB.materialBank = async function materialBank(id, g) {
  const settings = () => HUB.store.data.settings;
  const heavy = () => g.data.stats.weightPct >= (settings().weightFullPct ?? 90);
  const a = g.adapter;
  const safe = () => HUB.games.get(id) === g && g.adapter === a && g.inGame && !g.demo && g.status === 'online' &&
    !g.data.stats.dead && !g.humanCheck && !HUB.atWindow(g) && !HUB.inRaid(g) && !HUB.WORLD_ARENAS.has(HUB.mapOf(g));
  const enabled = () => settings().bagAuto !== false && settings().materialBank === true;
  if (!enabled() || !heavy() || g.bagBusy || !safe() || HUB.driverOf(g) || g.travelling ||
      Date.now() < g.bankRetryAt || !a?.inv || !stacks(a).length) return;
  const origin = HUB.mapOf(g);
  const remote = () => a.remoteBankUntil > Date.now();
  if (!HUB.isFieldMap(origin) && !HUB.isTown(origin)) return;
  g.bagBusy = true;
  g.materialTrip = true;
  let moved = 0, kinds = 0, reason = '', home = null, resume = false;
  const check = () => { if (!safe()) throw Error('หยุดเพราะสถานะเกมเปลี่ยนหรือผู้เล่นกลับมา'); };
  const active = () => enabled() && settings().materialWalk === true;
  async function waitFor(test, rounds, ms, message) {
    for (let i = 0; i < rounds; i++) {
      check();
      if (await test()) return;
      await HUB.sleep(ms);
    }
    throw Error(message);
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
  async function approach(map, target, returning) {
    await waitFor(async () => {
      const p = await position(g);
      check();
      if (!returning && !active()) throw Error('ปิดการเดินไปคลังแล้ว');
      if (!valid(p) || p.map !== map || HUB.mapOf(g) !== map) return false;
      if (Math.hypot(p.x - target.x, p.y - target.y) <= 2.5) return true;
      if (!await HUB.sendInput(id, { type: 'moveTo', x: target.x + (returning ? 0 : 1), y: target.y })) throw Error('ส่งคำสั่งเดินไม่ได้');
      return false;
    }, 60, 1500, 'เดินไม่ถึงพิกัด');
  }
  const nearby = npc => valid(npc) && npc.map === HUB.mapOf(g) && npc.me && Math.hypot(npc.me[0] - npc.x, npc.me[1] - npc.y) <= 2.5;
  async function query() {
    const prev = a.bank;
    check();
    if (!await HUB.sendInput(id, { type: 'bankQuery' })) throw Error('ขอข้อมูลคลังไม่ได้');
    await waitFor(() => a.bank && a.bank !== prev && a.bank.vaults.length, 20, 250, 'ไม่มีข้อมูลคลังล่าสุด');
    if (!stacks(a).some(([key]) => slot(a.bank, key) >= 0)) throw Error('คลังเต็มหรือไม่มีวัตถุดิบที่ฝากได้');
  }
  try {
    await query();
    if (!remote() && !nearby(await HUB.findNpc(g, { act: 'bank' }))) {
      if (!active()) throw Error('ไม่มีสิทธิ์คลังระยะไกล เปิดเดินไปคลังหรือไปที่ผู้ดูแลคลัง');
      const town = HUB.bankTown(origin);
      if (!town) throw Error('ไม่พบเมืองในภูมิภาคนี้');
      const ui = await HUB.liveUi(id);
      const spot = await position(g);
      check();
      if (!active() || !heavy() || !stacks(a).length || ui.sleeping || !valid(spot) || spot.map !== origin || HUB.mapOf(g) !== origin ||
          (HUB.isFieldMap(origin) && ui.auto !== true)) throw Error('รอ AUTO ฟาร์มและพิกัดที่ยืนยันได้');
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
    for (const [key] of stacks(a).slice(0, 20)) {
      if (!enabled() || !heavy()) break;
      if (!remote() && !nearby(await HUB.findNpc(g, { act: 'bank' }))) throw Error('อยู่นอกระยะคลัง');
      check();
      if (!enabled() || (home && !active())) break;
      const qty = stacks(a).find(([k]) => k === key)?.[1];
      if (!qty) continue;
      const before = a.bank, vault = slot(before, key);
      if (vault < 0) { reason = 'คลังเต็มบางรายการ'; continue; }
      if (!await HUB.sendInput(id, { type: 'bankItem', action: 'deposit', vault, itemId: key, qty })) throw Error('ส่งคำขอฝากไม่ได้');
      await waitFor(() => a.bank && a.bank !== before && count(a.bank, vault, key) >= count(before, vault, key) + qty &&
        a.inv && !a.inv.get(key), 24, 250, 'ยังยืนยันยอดฝากไม่ได้ หยุดรอบนี้');
      moved += qty; kinds++;
    }
  } catch (e) { reason = e.message; }
  finally {
    try {
      if (home) {
        await travel(origin, true);
        await approach(origin, home, true);
        check();
        if (resume) {
          if (!await HUB.setAuto(id, true, { unlessSleeping: true })) throw Error('เปิด AUTO คืนไม่ได้');
          await waitFor(async () => (await HUB.liveUi(id)).auto === true, 10, 250, 'ยืนยันการเปิด AUTO คืนไม่ได้');
        }
      }
    } catch (e) { reason += ' กลับจุดฟาร์มไม่สำเร็จ ' + e.message; }
    finally {
      if (home) g.travelling = null;
      g.materialTrip = false; g.bagBusy = false;
      g.bankRetryAt = Date.now() + (home || reason ? 10 : 1) * 60000;
    }
    const why = ['ฝากวัตถุดิบ ' + moved + ' ชิ้น (' + kinds + ' ชนิด)', reason].filter(Boolean).join(' · ');
    g.sysBag = { at: Date.now(), ok: !!moved && !reason, why };
    g.data.log('other', '🏦 ' + why);
    if (reason) HUB.notify(id, 'bag', '🏦 ' + why);
    HUB.pushState();
  }
};
