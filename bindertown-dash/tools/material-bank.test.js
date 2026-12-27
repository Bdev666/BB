const assert = require('node:assert/strict');
const H = require('../src/core/hub');
require('../src/features/worldboss');
require('../src/features/farm');
require('../src/features/bag');
require('../src/features/auditor');
require('../src/features/bounty');
H.WORLD_ARENAS = new Set();
const field = 'southvale_field', town = 'valebrook';
async function run(opts = {}) {
  const account = { id: 1, materialPolicy: opts.policy, bankVaults: opts.noVault ? 0 : 2 }; // 2 = a vault list was read for this account before
  if (opts.history) account.materialHistory = Array.from({ length: opts.history }, (_, i) => ({ at: 1, key: 'old' + i, qty: 1, vault: 1 }));
  H.account = id => id === 1 ? account : undefined;
  H.pretty = key => key;
  const settings = { materialBank: true, materialWalk: true, ...opts.settings };
  const stats = { map: field, weightPct: 96, auto: true, ...opts.stats };
  const a = { inv: new Map([['iron_ore', 60], ['stone', 9], ['mithril_ore', 12], ['potion', 50], ['drop_x', 12],
    ['card', 1], ['sword_t1#a', 1], ['unknown', 6]]), locks: new Set(['stone']), bound: new Set(['mithril_ore']),
    remoteBankUntil: opts.remote ? Date.now() + 60000 : 0 };
  const g = { status: 'online', inGame: true, adapter: a, data: { stats, log() {} } };
  const calls = [], deposit = [], route = [], auto = [];
  let x = 12, y = 22;
  H.games = new Map([[1, g]]); H.store = { data: { settings } };
  const notices = [];
  H.notify = (_, kind, message) => notices.push(message);
  H.pushState = H.sleep = () => {};
  H.store.save = () => !opts.saveFails;
  H.pageRun = () => ({ map: stats.map, x, y });
  H.liveUi = () => ({ auto: stats.auto });
  H.setAuto = (_, on) => { auto.push(on); stats.auto = on; return true; };
  H.travelTo = (_, game, map) => {
    assert.equal(H.driverOf(game), 'material');
    route.push(map);
    if (opts.failReturn && map === field) return { ok: false };
    stats.map = map; x = y = 0; return { ok: true };
  };
  H.findNpc = () => stats.map === town ? { map: town, x: 5, y: 5, me: [x,y] } : null;
  const full = Array.from({ length: 100 }, (_, i) => ({ id: 'item' + i, qty: 1 }));
  let queries = 0;
  if (opts.extra) a.inv.set('copper_ore', 800);
  H.sendInput = (_, m) => {
    assert.ok(H.auditCheck(1, m).ok, JSON.stringify(m));
    if (m.type === 'bankItem') {
      for (const patch of [{action:'withdraw'}, {qty:61}, {qty:m.qty+1}, {vault:0}, {itemId:'stone',qty:9}, {itemId:'potion',qty:50}, {vault:9}, {type:'bankBuyVault'}])
        assert.equal(H.auditCheck(1, {...m,...patch}).ok, false);
    }
    calls.push(m.type);
    if (m.type === 'bankQuery') {
      queries++;
      if (opts.noQuery && stats.map === field) return opts.noQuery === 'timeout';
      if (opts.expire) a.remoteBankUntil = 0;
      a.bank = { vaults: opts.full ? [full] : [full, opts.empty || (opts.changed && queries > 1) ? [] : [{ id: 'iron_ore', qty: opts.zero ? 0 : 3 }, ...(opts.split ? [{ id: 'iron_ore', qty: 2 }] : [])]] };
      if (opts.player) g.embedHandsAt = Date.now();
      if (opts.interrupt) g.humanCheck = true;
      if (opts.lock) a.locks.add('iron_ore');
    } else if (m.type === 'moveTo') { x = m.x; y = m.y; }
    else if (m.type === 'bankItem') {
      if (opts.deny && stats.map === field) {
        if (opts.deny === 'notice') g.lastNotice = { at:Date.now(), text:'Bank ใช้ได้ที่ผู้ดูแลคลังในเมือง' };
        return opts.deny === 'notice';
      }
      deposit.push(m);
      if (!opts.timeout) {
        a.bank = structuredClone(a.bank);
        const v = a.bank.vaults[m.vault], row = opts.split ? v.findLast(x => x.id === m.itemId) : v.find(x => x.id === m.itemId);
        if (row) row.qty += m.qty;
        else v.push({id:m.itemId,qty:m.qty});
      }
      a.inv.set(m.itemId, a.inv.get(m.itemId) - m.qty + (opts.drop ? 1 : 0)); // opts.drop: AUTO drops one more of the same ore while we wait
      if (opts.weightAfter) stats.weightPct = opts.weightAfter;
    } else assert.fail(m.type);
    return true;
  };
  if (opts.tick) {
    H.openGames = () => [[1,g]];
    H.bagRun = async () => { stats.weightPct = opts.after; return { ok: false }; };
    await H.bagTick();
    await new Promise(resolve => setImmediate(resolve));
  } else await H.materialBank(1, g);
  assert.ok(!g.bagBusy && !g.materialTrip);
  return { calls, deposit, route, auto, g, x, y, account, notices };
}
(async () => {
  for (const opts of [{settings:{materialBank:false}}, {settings:{bagAuto:false}}, {stats:{weightPct:79}}, {stats:{map:'raid_a'}}])
    assert.deepEqual((await run(opts)).calls, []);
  for (const opts of [{full:true}, {player:true}, {interrupt:true}, {settings:{materialWalk:false}}, {stats:{auto:false}}, {lock:true}]) {
    const r = await run(opts);
    assert.deepEqual(r.route, []); assert.deepEqual(r.deposit, []);
  }
  const mayAct = H.mayAct;
  try {
    H.mayAct = (g, who) => who === 'material' ? !g.materialTrip : mayAct(g, who);
    const interrupted = await run({noQuery:'denied'});
    assert.deepEqual(interrupted.route, []);
    assert.deepEqual(interrupted.auto, []);
    assert.deepEqual(interrupted.deposit, []);
  } finally { H.mayAct = mayAct; }
  // no vault was ever read for this account: no AUTO pause, no walk, no deposit (not just "denied after arriving")
  for (const opts of [{noVault:true,noQuery:'denied'}, {noVault:true,noQuery:'timeout'}]) {
    const r = await run(opts);
    assert.deepEqual(r.route, [], JSON.stringify(opts)); assert.deepEqual(r.auto, []); assert.deepEqual(r.deposit, []);
  }
  // a successful read remembers it: the next walk is allowed
  const learnt = await run({noVault:true});
  assert.equal(learnt.account.bankVaults, 2);
  const expected = [{ type:'bankItem', action:'deposit', vault:1, itemId:'iron_ore', qty:60 }];
  const remote = await run({remote:true});
  assert.deepEqual(remote.deposit, expected); assert.deepEqual(remote.auto, []); assert.deepEqual(remote.route, []);
  for (const opts of [{noQuery:'denied'}, {noQuery:'timeout'}, {remote:true,noQuery:'denied'},
    {remote:true,expire:true}, {remote:true,deny:'notice'}, {remote:true,deny:'send'}]) {
    const fallback = await run(opts);
    assert.deepEqual(fallback.route, [town,field], JSON.stringify(opts));
    assert.deepEqual(fallback.deposit, expected);
    assert.deepEqual(fallback.auto, [false,true]);
    assert.equal(fallback.account.materialHistory.length,1);
  }
  for (const opts of [{noQuery:'denied',settings:{materialWalk:false}}, {noQuery:'denied',stats:{weightPct:80}},
    {noQuery:'denied',policy:{mode:'custom',items:{}}}, {remote:true,timeout:true}]) {
    const skipped = await run(opts);
    assert.deepEqual(skipped.route, []);
    assert.equal(skipped.account.materialHistory,undefined);
  }
  const trip = await run();
  assert.deepEqual(trip.deposit, expected);
  assert.deepEqual(trip.route, [town, field]); assert.deepEqual(trip.auto, [false,true]);
  assert.deepEqual([trip.x,trip.y], [12,22]); assert.ok(trip.g.sysBag.ok);
  const fail = await run({timeout:true});
  assert.equal(fail.deposit.length,1); assert.match(fail.g.sysBag.why,/ยืนยันยอด/);
  assert.deepEqual(fail.route,[town,field]); assert.equal(fail.g.sysBag.ok,false);
  const stranded = await run({failReturn:true});
  assert.match(stranded.g.sysBag.why,/กลับจุดฟาร์มไม่สำเร็จ/); assert.deepEqual(stranded.auto,[false]);
  assert.deepEqual((await run({tick:true,after:65})).calls, []);
  assert.deepEqual((await run({tick:true,after:96,remote:true})).deposit, expected);
  for (const opts of [{empty:true},{zero:true},{policy:{mode:'custom',items:{}}},{policy:{mode:'existing',items:{iron_ore:{keep:60}}}}]) {
    const r = await run(opts);
    assert.deepEqual(r.route, []); assert.deepEqual(r.deposit, []);
  }
  const pre = await run({stats:{weightPct:80},empty:true});
  assert.deepEqual(pre.calls, ['bankQuery']); assert.equal(pre.notices.length, 1);
  pre.g.data.stats.weightPct = 90;
  await H.materialBank(1, pre.g);
  assert.deepEqual(pre.calls, ['bankQuery','bankQuery']); assert.equal(pre.notices.length, 1);
  const changed = await run({changed:true});
  assert.deepEqual(changed.deposit, []); assert.deepEqual(changed.route, [town,field]);
  const selected = {mode:'custom',items:{iron_ore:{keep:20,selected:true}}};
  const custom = await run({empty:true,extra:true,policy:selected});
  assert.deepEqual(custom.deposit, [{...expected[0],qty:40}]);
  assert.equal(custom.g.adapter.inv.get('iron_ore'),20);
  assert.equal(custom.account.materialHistory[0].qty,40);
  assert.equal(custom.account.materialHistory[0].vault,2);
  assert.equal(fail.account.materialHistory,undefined);
  assert.deepEqual((await run({extra:true})).deposit,expected);
  const all = {mode:'all',items:{}};
  assert.equal((await run({extra:true,policy:all,weightAfter:70})).deposit.length,2);
  assert.equal((await run({extra:true,policy:all,weightAfter:59})).deposit.length,1);
  const other = {id:2};
  H.account = id => id === 2 ? other : custom.account;
  assert.equal(H.materialSettings(2).mode,'existing');
  assert.deepEqual(H.materialSettings(2).history,[]);
  assert.ok(H.materialSettings(2,{mode:'custom',items:{potion:{keep:0,selected:true}}}).error);
  assert.ok(H.materialSettings(2,{mode:'all',items:{iron_ore:{keep:-1,selected:true}}}).error);
  assert.ok(H.materialSettings(2,selected).ok);
  H.store.save = () => false;
  assert.ok(H.materialSettings(2,all).error);
  assert.deepEqual(other.materialPolicy,selected);
  // a drop of the same ore while waiting must not hide a deposit that really happened
  const drop = await run({drop:true});
  assert.equal(drop.g.adapter.inv.get('iron_ore'),1); assert.doesNotMatch(drop.g.sysBag.why,/ยืนยันยอด/);
  assert.equal(drop.account.materialHistory.length,1); assert.equal(drop.account.materialHistory[0].qty,60); assert.ok(drop.g.sysBag.ok);
  // the same item in two stacks of one vault: the deposit lands in the second stack and is still counted
  const split = await run({split:true});
  assert.equal(split.account.materialHistory[0].qty,60); assert.ok(split.g.sysBag.ok);
  // a failure notice for the same cause is sent once in 6 hours, not every 10 minutes
  const quiet = await run({settings:{materialWalk:false}});
  assert.match(quiet.g.sysBag.why,/ฝากจากจุดนี้ไม่ได้/); assert.equal(quiet.notices.length,1);
  for (let i = 0; i < 3; i++) { quiet.g.bankRetryAt = 0; await H.materialBank(1, quiet.g); }
  assert.equal(quiet.notices.length,1);
  quiet.g.bankRetryAt = 0; quiet.g.bankNoticeAt.clear(); await H.materialBank(1, quiet.g);
  assert.equal(quiet.notices.length,2);
  // a failed return to the farm spot is never held back
  const stuck = await run({failReturn:true}); assert.equal(stuck.notices.length,1);
  stuck.g.bankRetryAt = 0; stuck.g.adapter.inv.set('iron_ore',60); stuck.g.data.stats.weightPct = 96; stuck.g.data.stats.map = field;
  await H.materialBank(1, stuck.g); assert.equal(stuck.notices.length,2);
  // history: newest first, at most 50, and a failed file write is reported without touching another account
  const capped = await run({history:50});
  assert.equal(capped.account.materialHistory.length,50); assert.equal(capped.account.materialHistory[0].key,'iron_ore');
  assert.equal(capped.account.materialHistory[49].key,'old48');
  const unsaved = await run({saveFails:true}), bystander = {id:3};
  assert.match(unsaved.g.sysBag.why,/บันทึกประวัติลงไฟล์ไม่ได้/); assert.equal(unsaved.g.sysBag.ok,false);
  assert.equal(unsaved.account.materialHistory.length,1); assert.equal(bystander.materialHistory,undefined);
  const choices = [];
  H.log = {info(){}};
  H.mapName = () => 'Valebrook';
  H.pageRun = (_, code) => require('node:vm').runInNewContext(code, { document: {
    getElementById: id => id === 'buyconfirm' ? {style:{},offsetParent:true} :
      {textContent:{bctitle:'วาร์ปไป Valebrook?', bcbody:'Valebrook มีจุดวาร์ป · ค่าวาร์ป 500', bcyes:'วาร์ป', bcno:'เดินไปเอง'}[id], click() { choices.push(id); }}
  } });
  await H.answerWarpBox(1, {materialTrip:true, travelling:{map:'valebrook'}});
  assert.deepEqual(choices,['bcno']);
  console.log('material bank: travel, audit, preview, policies, reserve, history and account isolation passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
