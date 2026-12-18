// Farm Lab (src/core/farm-compare.js + features/farm-lab.js): A vs B on measured farming minutes, honest about thin or close results
const assert = require('assert');
const F = require('../src/core/farm-compare');
let pass = 0; const test = (n, f) => { try { f(); pass++; } catch (e) { console.error(`✗ ${n}\n`, e); process.exit(1); } };
// n minutes from minute m0 at level lv, net Gold per minute from fn(i)
const rows = (n, fn, m0 = 1000, lv = 100) => [...Array(n)].map((_, i) => [m0 + i, lv, fn(i), Math.round(fn(i) * 0.8), 5]);

test('a sale in the final partial block affects uncertainty too', () => {
  const a = F.farmSide(rows(30, () => 100));
  for (let n = 31; n < 40; n++) {
    const b = F.farmSide(rows(n, i => i === n - 1 ? 3200 : 100));
    assert.ok(b.seHr > 0);
    assert.strictEqual(F.farmCompare(a, b).verdict, 'tie');
  }
});

test('one side: Gold per hour is the plain mean x 60, blocks of 10 minutes, kills and kill Gold per hour', () => {
  const s = F.farmSide(rows(35, () => 1000));
  assert.deepStrictEqual([s.minutes, s.blocks, s.netHr, s.seHr, s.killsHr, s.killGoldHr, s.from, s.to], [35, 3, 60000, 0, 300, 48000, 1000, 1034]);
  const lumpy = F.farmSide(rows(20, (i) => (i === 3 ? 60000 : 0))); // one sale in 20 minutes
  assert.strictEqual(lumpy.netHr, 180000); assert.ok(lumpy.seHr > 0);
});
test('time window and level filter; bad rows are skipped; nothing measured -> zeros', () => {
  const r = rows(60, () => 100).concat([[5000, 100, NaN, 0, 0], 'x', [6000, 140, 9999, 0, 1]]);
  assert.strictEqual(F.farmSide(r, { from: 1010, to: 1019 }).minutes, 10);
  assert.strictEqual(F.farmSide(r, { level: 100 }).minutes, 60);
  assert.strictEqual(F.farmSide(r).minutes, 61);
  assert.deepStrictEqual(F.farmSide([], {}).minutes, 0); assert.strictEqual(F.farmSide(null).seHr, null);
});
test('a clear difference: B wins, with the 95 % range and the percent', () => {
  const noise = (base) => (i) => base + ((i * 37) % 11 - 5) * 20;
  const c = F.farmCompare(F.farmSide(rows(120, noise(1000))), F.farmSide(rows(120, noise(1500))));
  assert.strictEqual(c.verdict, 'b'); assert.strictEqual(c.diffHr, 30000); assert.strictEqual(c.pct, 50); assert.ok(c.rangeHr > 0 && c.rangeHr < 30000);
  assert.strictEqual(F.farmCompare(F.farmSide(rows(120, noise(1500))), F.farmSide(rows(120, noise(1000)))).verdict, 'a');
});
test('a small difference inside the noise is a tie, not a winner', () => {
  const wild = (base) => (i) => base + ((Math.floor(i / 10) % 2) ? 2000 : -2000); // whole blocks swing, like a lumpy sale
  const c = F.farmCompare(F.farmSide(rows(100, wild(1000))), F.farmSide(rows(100, wild(1050))));
  assert.strictEqual(c.verdict, 'tie'); assert.strictEqual(c.diffHr, 3000);
});
test('under 30 minutes (or under 3 blocks) on a side: "thin", whatever the numbers say', () => {
  const c = F.farmCompare(F.farmSide(rows(29, () => 100)), F.farmSide(rows(200, () => 9000)));
  assert.deepStrictEqual([c.verdict, c.why, c.rangeHr], ['thin', 'A', null]);
  assert.strictEqual(F.farmCompare(F.farmSide(rows(10, () => 1)), F.farmSide(rows(10, () => 1))).why, 'A และ B');
  assert.strictEqual(F.farmCompare(F.farmSide(rows(0, () => 0)), F.farmSide(rows(40, () => 5))).pct, null); // no base: no percent
});

// the feature on a stand-in store
{
  const HUB = require('../src/core/hub');
  HUB.store = { data: { accounts: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }], farm: { '1:field_1': rows(60, () => 1000), '1:field_2': rows(60, () => 2000, 1000, 120), '2:field_1': rows(5, () => 1) } } };
  HUB.mapName = (m) => ({ field_1: 'ทุ่ง 1', field_2: 'ทุ่ง 2' })[m] || m;
  require('../src/features/farm-lab');
  test('Farm Lab options: each account with its measured maps, most minutes first', () => {
    const o = HUB.farmLabOptions();
    assert.deepStrictEqual(o.map((a) => [a.id, a.maps.map((m) => [m.map, m.name, m.minutes])]), [[1, [['field_1', 'ทุ่ง 1', 60], ['field_2', 'ทุ่ง 2', 60]]], [2, [['field_1', 'ทุ่ง 1', 5]]]]);
    assert.strictEqual(o[0].maps[0].from, 1000 * 60000);
  });
  test('Farm Lab run: two maps, level gap noted; same map + overlapping time noted; time window in ms', () => {
    const r = HUB.farmLabRun({ a: { acc: 1, map: 'field_1' }, b: { acc: 1, map: 'field_2' } });
    assert.deepStrictEqual([r.a.netHr, r.b.netHr, r.verdict, r.a.name], [60000, 120000, 'b', 'ทุ่ง 1']);
    assert.ok(r.notes.some((n) => /เลเวล/.test(n)));
    const s = HUB.farmLabRun({ a: { acc: 1, map: 'field_1', to: 1039 * 60000 }, b: { acc: 1, map: 'field_1', from: 1020 * 60000 } });
    assert.deepStrictEqual([s.a.minutes, s.b.minutes], [40, 40]); assert.ok(s.notes.some((n) => /ซ้อน/.test(n)));
    assert.strictEqual(HUB.farmLabRun({ a: { acc: 2, map: 'field_1' }, b: { acc: 9, map: 'nope' } }).verdict, 'thin');
    assert.strictEqual(HUB.farmLabRun({}).verdict, 'thin');
  });
}
console.log(`farm-compare: ${pass} tests passed`);
