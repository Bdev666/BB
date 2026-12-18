const assert = require('node:assert/strict');
const H = require('../src/core/hub');
require('../src/features/worldboss');
require('../src/features/farm');
require('../src/features/bag');
require('../src/features/auditor');
H.WORLD_ARENAS = new Set();
const field = 'southvale_field', town = 'valebrook';
async function run(opts = {}) {
  const settings = { materialBank: true, materialWalk: true, ...opts.settings };
  const stats = { map: field, weightPct: 96, auto: true, ...opts.stats };
  const a = { inv: new Map([['iron_ore', 60], ['stone', 9], ['mithril_ore', 12], ['potion', 50], ['drop_x', 12],
    ['card', 1], ['sword_t1#a', 1], ['unknown', 6]]), locks: new Set(['stone']), bound: new Set(['mithril_ore']),
    remoteBankUntil: opts.remote ? Date.now() + 60000 : 0 };
  const g = { status: 'online', inGame: true, adapter: a, data: { stats, log() {} } };
  const calls = [], deposit = [], route = [], auto = [];
  let x = 12, y = 22;
  H.games = new Map([[1, g]]); H.store = { data: { settings } };
  H.notify = H.pushState = H.sleep = () => {};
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
  H.sendInput = (_, m) => {
    assert.ok(H.auditCheck(1, m).ok, JSON.stringify(m));
    if (m.type === 'bankItem') {
      for (const patch of [{action:'withdraw'}, {qty:61}, {itemId:'stone',qty:9}, {itemId:'potion',qty:50}, {vault:9}, {type:'bankBuyVault'}])
        assert.equal(H.auditCheck(1, {...m,...patch}).ok, false);
    }
    calls.push(m.type);
    if (m.type === 'bankQuery') {
      a.bank = { vaults: opts.full ? [full] : [full, [{ id: 'iron_ore', qty: 3 }]] };
      if (opts.player) g.embedHandsAt = Date.now();
      if (opts.interrupt) g.humanCheck = true;
      if (opts.lock) a.locks.add('iron_ore');
    } else if (m.type === 'moveTo') { x = m.x; y = m.y; }
    else if (m.type === 'bankItem') {
      deposit.push(m);
      if (!opts.timeout) a.bank = { vaults: [full, [{ id: 'iron_ore', qty: 63 }]] };
      a.inv.delete(m.itemId);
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
  return { calls, deposit, route, auto, g, x, y };
}
(async () => {
  for (const opts of [{settings:{materialBank:false}}, {settings:{bagAuto:false}}, {stats:{weightPct:89}}, {stats:{map:'raid_a'}}])
    assert.deepEqual((await run(opts)).calls, []);
  for (const opts of [{full:true}, {player:true}, {interrupt:true}, {settings:{materialWalk:false}}, {stats:{auto:false}}, {lock:true}]) {
    const r = await run(opts);
    assert.deepEqual(r.route, []); assert.deepEqual(r.deposit, []);
  }
  const expected = [{ type:'bankItem', action:'deposit', vault:1, itemId:'iron_ore', qty:60 }];
  const remote = await run({remote:true});
  assert.deepEqual(remote.deposit, expected); assert.deepEqual(remote.auto, []); assert.deepEqual(remote.route, []);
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
  console.log('material bank: 16 scenarios passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
