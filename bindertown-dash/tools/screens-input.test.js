// Watch page input routing: viewing never sends anything to the game; keys reach it only from inside the armed screen
const assert = require('assert');
const { scrKeyRoute } = require('../src/dashboard/screens.js');
let pass = 0; const test = (n, f) => { try { f(); pass++; } catch (e) { console.error(`✗ ${n}\n`, e); process.exit(1); } };
const k = (o) => scrKeyRoute({ armed: true, key: 'a', reviewOpen: false, modalOpen: false, field: false, inArmed: true, ...o });
test('not armed (just watching): nothing goes anywhere', () => { for (const key of ['a', 'Tab', 'Escape', ' ']) assert.strictEqual(k({ armed: false, key }), 'none'); });
test('armed and focus in the screen: a letter goes to the game', () => assert.strictEqual(k({}), 'game'));
test('armed but focus left the screen (switched page/account, clicked elsewhere): the app keeps the key', () => assert.strictEqual(k({ inArmed: false }), 'ui'));
test('Tab always moves through the app, never to the game', () => assert.strictEqual(k({ key: 'Tab' }), 'ui'));
test('typing in a field stays in the field', () => assert.strictEqual(k({ field: true }), 'ui'));
test('Esc with no dialog: stops control, never sent', () => { assert.strictEqual(k({ key: 'Escape' }), 'disarm'); assert.strictEqual(k({ key: 'Escape', inArmed: false }), 'disarm'); });
test('Esc with the review dialog open: the dialog cancels first, control stays as it was', () => { assert.strictEqual(k({ key: 'Escape', reviewOpen: true }), 'review'); assert.strictEqual(k({ key: 'a', reviewOpen: true }), 'review'); assert.strictEqual(k({ key: 'Escape', modalOpen: true }), 'review'); });
console.log(`screens input tests passed (${pass})`);
