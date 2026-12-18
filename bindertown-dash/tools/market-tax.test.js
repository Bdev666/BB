// Market Ledger (src/core/market-tax.js): market tax by the day's sales, Premium flat 1 %, listing fee, the Thai day, estimates
const assert = require('assert');
const M = require('../src/core/market-tax');
const { saleTax, listingFee, thaiDay, dayLedger } = M;
const T = (...a) => { const r = saleTax(...a); return { ...r, parts: r.parts.map((x) => ({ gross: x.gross, rate: +x.rate.toFixed(4) })) }; };
const rates = (parts) => parts.map((p) => +p.rate.toFixed(4));
let pass = 0; const test = (n, f) => { try { f(); pass++; } catch (e) { console.error(`✗ ${n}\n`, e); process.exit(1); } };

test('first 5M of the day: 5 %', () => {
  assert.deepStrictEqual(T(0, 1000000, false), { tax: 50000, net: 950000, parts: [{ gross: 1000000, rate: 0.05 }] });
  assert.strictEqual(T(0, 5000000, false).net, 4750000);
});
test('a sale across 5M: each part at its own rate (not the whole sale at 8 %)', () => {
  const r = T(4000000, 2000000, false);
  assert.deepStrictEqual(r.parts, [{ gross: 1000000, rate: 0.05 }, { gross: 1000000, rate: 0.08 }]);
  assert.deepStrictEqual([r.net, r.tax], [1870000, 130000]);
});
test('one 60M sale from 0: 5M at 5 %, 45M at 8 %, 10M at 12 %', () => {
  const r = T(0, 60000000, false);
  assert.deepStrictEqual(r.parts.map((p) => [p.gross, p.rate]), [[5000000, 0.05], [45000000, 0.08], [10000000, 0.12]]);
  assert.deepStrictEqual([r.net, r.tax], [54950000, 5050000]);
});
test('past 50M: 12 %, exactly at the line counts in the higher band', () => {
  assert.deepStrictEqual(T(60000000, 100, false), { tax: 12, net: 88, parts: [{ gross: 100, rate: 0.12 }] });
  assert.deepStrictEqual(T(5000000, 100, false).parts, [{ gross: 100, rate: 0.08 }]);
  assert.deepStrictEqual(T(4999999, 2, false).parts, [{ gross: 1, rate: 0.05 }, { gross: 1, rate: 0.08 }]);
});
test('Premium (when listed): 1 % on every sale, the day total does not matter', () => {
  assert.deepStrictEqual(T(0, 60000000, true), { tax: 600000, net: 59400000, parts: [{ gross: 60000000, rate: 0.01 }] });
  assert.deepStrictEqual(T(90000000, 1000, true), { tax: 10, net: 990, parts: [{ gross: 1000, rate: 0.01 }] });
});
test('rounding as the game does: gross floored, net floored once at the end', () => {
  assert.deepStrictEqual(T(0, 100.7, false), { tax: 5, net: 95, parts: [{ gross: 100, rate: 0.05 }] });
  assert.deepStrictEqual(T(0, 19, false), { tax: 1, net: 18, parts: [{ gross: 19, rate: 0.05 }] }); // 18.05 -> 18
  assert.deepStrictEqual(T(0, 0, false), { tax: 0, net: 0, parts: [] });
  assert.deepStrictEqual(T(0, 0, true), { tax: 0, net: 0, parts: [] });
});
test('listing fee: 1 %, at least 100 G, rounded up (same as features/bag.js)', () => {
  assert.deepStrictEqual([listingFee(5000), listingFee(1000000), listingFee(12345), listingFee(-5)], [100, 10000, 124, 100]);
  const HUB = require('../src/core/hub'); require('../src/features/bag');
  for (const x of [0, 99, 10000, 12345, 987654321]) assert.strictEqual(listingFee(x), HUB.listingFee(x));
});
test('the market day starts at midnight Thai time (UTC+7)', () => {
  assert.strictEqual(thaiDay(Date.UTC(2026, 11, 18, 16, 59, 59)), '2026-12-18');
  assert.strictEqual(thaiDay(Date.UTC(2026, 11, 18, 17, 0, 0)), '2026-12-19');
});
test('a day: the sales add up in order, the second sale pays more once 5M is passed', () => {
  const d = dayLedger([{ unit: 3000000, qty: 1 }, { unit: 1000000, qty: 3 }], 0);
  assert.deepStrictEqual(d.rows.map((r) => [r.before, r.net]), [[0, 2850000], [3000000, 2820000]]);
  assert.deepStrictEqual([d.gross, d.net, d.tax, d.soldAfter, d.estimate, d.known], [6000000, 5670000, 330000, 6000000, false, true]);
});
test('day start not known: counted from 0 and marked estimate (Premium-only days are exact)', () => {
  assert.strictEqual(dayLedger([{ unit: 1000, qty: 1 }], null).estimate, true);
  assert.strictEqual(dayLedger([{ unit: 1000, qty: 1 }], '').estimate, true);
  assert.strictEqual(dayLedger([{ unit: 1000, qty: 1, premium: true }], null).estimate, false);
  const k = dayLedger([{ unit: 1000000, qty: 1 }], 49500000);
  assert.deepStrictEqual(rates(k.rows[0].parts), [0.08, 0.12]); assert.strictEqual(k.estimate, false);
});
test('listing fee on the day: kept Gold = net - fees', () => {
  const d = dayLedger([{ unit: 200000, qty: 2, fee: true }, { unit: 5000, qty: 1, fee: true }], 0);
  assert.deepStrictEqual(d.rows.map((r) => [r.net, r.fee, r.keep]), [[380000, 4000, 376000], [4750, 100, 4650]]);
  assert.deepStrictEqual([d.fees, d.keep], [4100, 380650]);
});
test('every rule names its source and build; the open points are listed; INLINE runs on its own', () => {
  assert.ok(M.TAX_META.build && M.TAX_META.sources.every((s) => /^https:\/\//.test(s.url)));
  assert.ok(M.UNCONFIRMED.some((u) => u.key === 'sold-before'));
  const f = new Function(M.INLINE + '\nreturn { saleTax, dayLedger };')();
  assert.deepStrictEqual(f.saleTax(4000000, 2000000, false), saleTax(4000000, 2000000, false));
  assert.deepStrictEqual(M.BANDS.map((b) => b.upTo), [5e6, 5e7, Infinity]);
});
console.log(`market-tax: ${pass} tests passed`);

// the feature (features/market-ledger.js) on a stand-in store: one sheet per account and market day, inputs cleaned, nothing sent
{
  const HUB = require('../src/core/hub'); require('../src/features/premium');
  let saves = 0;
  HUB.store = { data: { accounts: [{ id: 1, name: 'A', premium: 'no' }, { id: 2, name: 'B', premium: 'yes' }] }, save() { saves++; } };
  HUB.games = new Map();
  HUB.account = (id) => HUB.store.data.accounts.find((a) => a.id === id); // as main.js:96
  require('../src/features/market-ledger');
  test('ledger: saved per account, bad input cleaned, Premium default from the account', () => {
    const r = HUB.mlSave(1, { start: '', sales: [{ unit: '3000000', qty: 1 }, { unit: -5, qty: 2 }, { unit: 1000000.9, qty: 3, premium: 1, note: 'x'.repeat(99) }] }, thaiDay());
    assert.ok(r.ok); assert.strictEqual(saves, 1);
    assert.deepStrictEqual(r.sheet.sales.map((s) => [s.unit, s.qty, s.premium, s.note.length]), [[3000000, 1, false, 0], [1000000, 3, true, 60]]);
    assert.strictEqual(r.calc.estimate, true);
    const g = HUB.mlGet();
    assert.strictEqual(g.day, thaiDay()); assert.deepStrictEqual(g.accounts.map((a) => a.premium), [false, true]);
    assert.strictEqual(g.accounts[0].calc.net, 2850000 + 2970000); assert.strictEqual(g.accounts[1].calc.rows.length, 0);
    assert.deepStrictEqual(HUB.mlSave(9, {}), { ok: false, error: 'ไม่พบบัญชีนี้' });
  });
  test('ledger: a new market day starts empty and keeps yesterday once', () => {
    HUB.store.data.marketLedger.day = '2000-01-01';
    const g = HUB.mlGet();
    assert.strictEqual(g.accounts[0].calc.rows.length, 0); assert.strictEqual(g.prevDay, '2000-01-01');
    assert.strictEqual(HUB.store.data.marketLedger.prev.acc[1].sales.length, 2);
  });
  test('ledger: an empty sheet is removed, not kept', () => {
    HUB.mlSave(1, { start: 0, sales: [] }, thaiDay()); assert.ok(HUB.store.data.marketLedger.acc[1]);
    HUB.mlSave(1, { start: '', sales: [] }, thaiDay()); assert.strictEqual(HUB.store.data.marketLedger.acc[1], undefined);
  });
  test('reject stale, undated and oversized saves without overwriting current sales', () => {
    const full = { sales: Array(200).fill({ unit: 10 }) };
    assert.ok(HUB.mlSave(1, full, thaiDay()).ok);
    const count = saves;
    assert.strictEqual(HUB.mlSave(1, {}, '2000-01-01').ok, false);
    assert.strictEqual(HUB.mlSave(1, {}).ok, false);
    assert.strictEqual(HUB.mlSave(1, { sales: [...full.sales, { unit: 1 }] }, thaiDay()).ok, false);
    assert.strictEqual(saves, count);
    assert.strictEqual(HUB.mlGet().accounts[0].calc.gross, 2000);
  });
  test('failed writes restore the saved ledger', () => {
    const save = HUB.store.save;
    HUB.store.save = () => false;
    try {
      assert.strictEqual(HUB.mlSave(1, {}, thaiDay()).ok, false);
      assert.strictEqual(HUB.mlGet().accounts[0].calc.gross, 2000);
    } finally { HUB.store.save = save; }
  });
  console.log(`market-ledger: ${pass} tests passed in all`);
}
