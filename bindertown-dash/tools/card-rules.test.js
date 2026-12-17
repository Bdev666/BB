// Card album rules (src/core/card-rules.js): slots, Spirit Load, Echo copies, sets, old builds kept as they are
const assert = require('assert');
const { slotsAt, loadCap, checkAlbum, RULES_META, UNCONFIRMED, INLINE } = require('../src/core/card-rules');
let pass = 0; const test = (n, f) => { try { f(); pass++; } catch (e) { console.error(`✗ ${n}\n`, e); process.exit(1); } };
const R = (key) => ({ kind: 'region', key, name: key }); const K = (key) => ({ kind: 'kin', key, name: key }); const C = (key, need) => ({ kind: 'color', key, name: key, need });
const card = (id, o = {}) => ({ id, role: 'trash', star: 5, sets: [], ...o });

test('slots and Spirit Load at the levels the wiki lists (Lv 12 … 99)', () => {
  for (const [lv, load, slots] of [[11, 0, 0], [12, 4, 1], [18, 5, 2], [25, 6, 3], [32, 7, 4], [40, 8, 5], [50, 10, 6], [60, 12, 7], [70, 13, 8], [85, 16, 9], [99, 24, 12]]) {
    assert.strictEqual(loadCap(lv), load, `load Lv ${lv}`); assert.strictEqual(slotsAt(lv), slots, `slots Lv ${lv}`);
  }
});
test('Lv 98: still 9 slots / Load 18; Lv 99: 12 / 24; Lv 106: 12 / 25 (game code, marked unconfirmed); cap 30', () => {
  assert.deepStrictEqual([slotsAt(98), loadCap(98)], [9, 18]);
  assert.deepStrictEqual([slotsAt(106), loadCap(106)], [12, 25]);
  assert.strictEqual(loadCap(200), 30);
  assert.ok(UNCONFIRMED.some((u) => u.key === 'load-above-99'));
});
test('a 12-card build fits at Lv 99 with Load 24, and every rule names its source', () => {
  const cards = [...Array(8)].map((_, i) => card('m' + i)).concat([card('e1', { role: 'elite' }), card('e2', { role: 'elite' }), card('mb', { role: 'mini-boss' }), card('b', { role: 'boss' })]);
  const r = checkAlbum(99, cards);
  assert.strictEqual(r.used, 20); assert.strictEqual(r.slots, 12); assert.deepStrictEqual(r.issues, []);
  const fit = checkAlbum(99, [...Array(10)].map((_, i) => card('m' + i)).concat([card('e', { role: 'elite' }), card('b', { role: 'boss' })]));
  assert.strictEqual(fit.used, 17); assert.deepStrictEqual(fit.issues, []); assert.ok(fit.ok);
  assert.ok(RULES_META.build && RULES_META.checked && RULES_META.sources.every((s) => /^https:\/\//.test(s.url)));
});
test('over the Load: flagged, nothing dropped', () => {
  const r = checkAlbum(85, [card('b1', { role: 'boss' }), card('b2', { role: 'boss' }), card('b3', { role: 'boss' }), card('m1')]);
  assert.strictEqual(r.used, 16); assert.deepStrictEqual(r.issues, []);
  const over = checkAlbum(85, [card('b1', { role: 'boss' }), card('b2', { role: 'boss' }), card('b3', { role: 'boss' }), card('e', { role: 'elite' })]);
  assert.strictEqual(over.used, 17); assert.ok(over.issues.some((x) => x.kind === 'load')); assert.strictEqual(over.cards.length, 4); assert.ok(!over.ok);
});
test('an old 12-card build opened at Lv 98: shown as it is, with the slot problem (no silent change)', () => {
  const old = [...Array(12)].map((_, i) => card('m' + i));
  const r = checkAlbum(98, old);
  assert.strictEqual(r.cards.length, 12); assert.strictEqual(r.cards.filter((c) => c.inSlot).length, 9);
  assert.ok(r.issues.find((x) => x.kind === 'slots' && /ใบที่ 10–12/.test(x.text)));
  assert.deepStrictEqual(old.map((c) => c.id), r.cards.map((c) => c.id)); // order and cards untouched
});
test('copies: 100 / 50 / 25 / 0 %, the true form is the same monster, a 4th copy is flagged', () => {
  const r = checkAlbum(99, [card('wisp'), card('wisp'), card('true_wisp', { group: 'wisp' }), card('wisp'), card('moth')]);
  assert.deepStrictEqual(r.cards.map((c) => c.mult), [1, 0.5, 0.25, 0, 1]);
  assert.ok(r.issues.some((x) => x.kind === 'echo'));
});
test('sets count different monsters only: Echo copies never add a member', () => {
  const r = checkAlbum(99, [card('a', { sets: [R('ashford'), K('wisp')] }), card('a', { sets: [R('ashford'), K('wisp')] }), card('a', { sets: [R('ashford'), K('wisp')] }), card('b', { sets: [R('ashford')] })]);
  const reg = r.sets.find((x) => x.kind === 'region'); assert.strictEqual(reg.count, 2); assert.ok(!reg.on);
  assert.ok(!r.sets.find((x) => x.kind === 'kin').on); // one wisp monster, three copies: no Kin Pair
});
test('one card opens several sets at once, and the set shows which cards make it', () => {
  const r = checkAlbum(99, [card('w1', { sets: [R('sanctum'), K('wisp'), C('purple')] }), card('w2', { sets: [R('sanctum'), K('wisp'), C('purple')] }), card('x', { sets: [R('sanctum'), C('purple')] })]);
  const on = r.sets.filter((x) => x.on).map((x) => x.kind).sort(); assert.deepStrictEqual(on, ['color', 'kin', 'region']);
  assert.deepStrictEqual(r.sets.find((x) => x.kind === 'kin').members, ['w1', 'w2']);
  assert.strictEqual(r.sets.find((x) => x.kind === 'region').tier, 1);
});
test('colour sets need ★3+; Legendary needs 2; region tier II at 5', () => {
  const low = checkAlbum(99, ['a', 'b', 'c'].map((id, i) => card(id, { star: i ? 3 : 2, sets: [C('red')] })));
  assert.strictEqual(low.sets[0].count, 2); assert.ok(!low.sets[0].on);
  const leg = checkAlbum(99, [card('L1', { star: 3, role: 'boss', sets: [C('legend', 2)] }), card('L2', { star: 4, role: 'boss', sets: [C('legend', 2)] })]);
  assert.ok(leg.sets[0].on);
  const five = checkAlbum(99, ['a', 'b', 'c', 'd', 'e'].map((id) => card(id, { sets: [R('vale')] })));
  assert.strictEqual(five.sets[0].tier, 2);
});
test('cards past the open slots do not count for sets', () => {
  const r = checkAlbum(12, [card('a', { sets: [K('x')] }), card('b', { sets: [K('x')] })]);
  assert.strictEqual(r.sets[0].count, 1);
});
test('the inlined copy for the lab page is the same code', () => {
  const f = new Function(INLINE + '\nreturn { slotsAt, loadCap, checkAlbum };')();
  for (const lv of [12, 85, 98, 99, 106, 130]) { assert.strictEqual(f.loadCap(lv), loadCap(lv)); assert.strictEqual(f.slotsAt(lv), slotsAt(lv)); }
});
console.log(`card rules tests passed (${pass})`);
