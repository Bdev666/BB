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
  await vm.runInNewContext(source + '\nopenMarketLedger()', { el, dash, num: String, document: {}, openPanel() {} });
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
