// Exercise the real renderer with delayed IPC, without Electron or a game account.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { dayLedger, thaiDay } = require('../src/core/market-tax');
const nodes = [];
function el(tag, attrs, ...children) {
  const node = { tag, value: '', ...attrs, children,
    addEventListener(type, fn) { this[type] = fn; },
    replaceChildren(...items) { this.children = items; } };
  nodes.push(node);
  return node;
}
const accounts = [1, 2].map(id => ({ id, name: String(id), sheet: { sales: [], start: '' }, calc: dayLedger([], '') }));
const data = { accounts, day: thaiDay(), bands: [5e6, 5e7, null], maxRows: 200, meta: {}, unconfirmed: [] };
const writes = [];
const dash = { invoke(cmd, id, sheet, day) {
  if (cmd === 'ml-get') return data;
  assert.equal(cmd, 'ml-save');
  return new Promise(resolve => writes.push({ id, sheet, day, resolve }));
} };
const source = fs.readFileSync(require.resolve('../src/dashboard/market.js'), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
(async () => {
  const doc = {};
  await vm.runInNewContext(source + '\nopenMarketLedger()', { el, dash, num: String, document: doc, openPanel() {} });
  const select = nodes.find(n => n.tag === 'select');
  const price = nodes.find(n => n.placeholder === 'ราคา/ชิ้น');
  const add = nodes.find(n => n.tag === 'button' && n.children[0] === 'เพิ่ม').onclick;
  price.value = '100'; add(); add();
  assert.equal(writes.length, 1);
  select.value = '2'; select.change();
  price.value = '250'; add();
  assert.deepEqual(writes.map(w => w.id), [1, 2]);
  for (const w of [...writes].reverse()) {
    assert.equal(w.day, data.day);
    w.resolve({ ok: true, sheet: w.sheet, calc: dayLedger(w.sheet.sales, '') });
    await tick();
  }
  assert.deepEqual(accounts.map(a => a.calc.gross), [100, 250]);
  assert.deepEqual(accounts.map(a => a.sheet.sales[0].unit), [100, 250]);

  // start (opening balance) typed while a save is running: not overwritten, not reverted, saved right after
  const start = nodes.find(n => n.placeholder === 'ไม่รู้ (เว้นว่าง)');
  const before = writes.length;
  price.value = '50'; add();
  const busy = writes[before];
  doc.activeElement = start; start.value = '3000000';
  busy.resolve({ ok: true, sheet: busy.sheet, calc: dayLedger(busy.sheet.sales, '') });
  await tick();
  assert.equal(start.value, '3000000', 'typing in start survives a save finishing');
  doc.activeElement = null;
  price.value = '60'; add();
  const busy2 = writes[before + 1];
  start.change();
  assert.equal(start.value, '3000000', 'start changed during a save is not reverted');
  assert.equal(writes.length, before + 2, 'nothing written while the account is busy');
  busy2.resolve({ ok: true, sheet: busy2.sheet, calc: dayLedger(busy2.sheet.sales, '') });
  await tick();
  assert.equal(writes.length, before + 3, 'queued start saved after the running save');
  assert.equal(writes[before + 2].sheet.start, 3000000);
  assert.equal(writes[before + 2].sheet.sales.length, 3);
  const sw = writes[before + 2]; sw.resolve({ ok: true, sheet: sw.sheet, calc: dayLedger(sw.sheet.sales, sw.sheet.start) });
  await tick();
  assert.equal(accounts[1].sheet.start, 3000000);
  // and back to the state the rest of the test expects
  accounts[1].sheet = { sales: accounts[1].sheet.sales.slice(0, 1), start: '' }; accounts[1].calc = dayLedger(accounts[1].sheet.sales, '');
  writes.splice(before); select.change();
  const removeLast = () => nodes.findLast(n => n.title === 'ลบรายการนี้').onclick();
  removeLast();
  assert.equal(writes[2].sheet.sales.length, 0);
  writes[2].resolve({ ok: false, error: 'เขียนไฟล์ไม่ได้' });
  await tick();
  assert.ok(nodes.some(n => n.textContent === 'เขียนไฟล์ไม่ได้'));
  assert.equal(accounts[1].calc.gross, 250);
  assert.equal(accounts[1].sheet.sales.length, 1);

  const sales = Array.from({ length: 199 }, () => ({ unit: 10, qty: 1 }));
  accounts[1].sheet.sales = sales;
  accounts[1].calc = dayLedger(sales, '');
  select.change();
  price.value = '350'; add();
  const last = writes[3];
  assert.equal(last.sheet.sales.length, 200);
  last.resolve({ ok: true, sheet: last.sheet, calc: dayLedger(last.sheet.sales, '') });
  await tick();
  price.value = '400'; add();
  assert.equal(writes.length, 4);
  assert.equal(price.value, '400');
  assert.equal(accounts[1].calc.gross, 2340);
  assert.equal(accounts[1].sheet.sales.length, 200);
  const msg = nodes.find(n => n.textContent?.includes('ครบ 200 รายการ'));
  assert.ok(msg);

  data.day = '2000-01-01';
  removeLast();
  assert.match(msg.textContent, /วันตลาดเปลี่ยน/);
  msg.textContent = '';
  add();
  assert.match(msg.textContent, /วันตลาดเปลี่ยน/);
  assert.equal(writes.length, 4);
  console.log('Ledger renderer tests passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
