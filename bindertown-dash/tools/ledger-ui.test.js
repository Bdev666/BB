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

// Delayed quotes and account switches must not overwrite manual prices or redirect a sale.
(async () => {
  const renderer = fs.readFileSync(require.resolve('../src/dashboard/dashboard.js'), 'utf8');
  const sell = renderer.slice(renderer.indexOf('async function openMarketSell('), renderer.indexOf('// skill spam:'));
  const controls = new Map();
  const requests = [];
  const approvals = [];
  const now = Date.now();
  const quote = (ask, at) => ({ q: { ask, fair: ask, sure: true, src: 'sales' }, qAt: at });
  const oldPrices = { first: quote(1300000, now), second: quote(1600000, now - 31 * 60000) };
  const latest = { first: oldPrices.first, second: quote(1700000, now) };
  let finishQuote;
  const priceRequest = new Promise((resolve) => { finishQuote = resolve; });
  const ctx = {
    selected: 1,
    state: { settings: { listMin: 1000000 }, accounts: [{ id: 1, name: 'One' }] },
    detail: { itemPrices: oldPrices },
    RARITIES: [['normal', 'Normal']], num: String, $: () => ({ hidden: false }),
    openModal: (title) => assert.match(title, /One/),
    tradableGear: () => [{ id: 'first', name: 'First' }, { id: 'second', name: 'Second' }],
    el(tag, attrs, ...children) {
      const control = {
        tag, value: attrs.value || '', checked: false, disabled: attrs.disabled != null, isConnected: true,
        children, ...attrs, addEventListener(event, handler) { this[event] = handler; },
        replaceChildren(...next) { this.children = next; }
      };
      if (attrs['aria-label']) controls.set(attrs['aria-label'], control);
      if (tag === 'button') controls.set(children[0], control);
      if (attrs.step === '100000') controls.set('minimum', control);
      return control;
    },
    dash: { invoke(command, id, name, args) {
      requests.push({ command, id, name, args });
      return command === 'game-cmd' ? priceRequest : { itemPrices: latest };
    } },
    approve: async (_kind, request) => {
      approvals.push(request);
      return { ok: false, results: [{ itemId: 'first', pending: true, unsure: true }] };
    },
    setTimeout: (callback) => callback()
  };
  const pending = vm.runInNewContext(sell + '\nopenMarketSell()', ctx);
  const manual = controls.get('ราคาลงขาย First');
  const first = controls.get('เลือกลงขาย First');
  const second = controls.get('เลือกลงขาย Second');
  assert.equal(first.checked, true);
  assert.equal(second.checked, false, 'a stale quote does not select a listing');
  manual.value = '1555000';
  manual.input();
  first.checked = false;
  first.change();
  controls.get('minimum').value = '1000001';
  controls.get('minimum').change();
  assert.equal(first.checked, false, 'changing the threshold preserves an explicit deselection');
  ctx.selected = 2;
  finishQuote();
  await pending;
  assert.equal(manual.value, '1555000');
  assert.deepEqual(requests.map((request) => request.id), [1, 1]);
  assert.deepEqual(Array.from(requests[0].args.itemIds), ['second'], 'request only missing fresh prices');
  first.checked = true;
  first.change();
  second.checked = false;
  second.change();
  await controls.get('ตรวจรายการลงขาย').onclick();
  assert.equal(approvals[0].id, 1);
  assert.equal(approvals[0].arg.items[0].unitPrice, 1555000);
  assert.equal(first.disabled, true, 'a pending listing cannot be submitted twice');
  console.log('Market sale renderer tests passed');
})().catch(e => { console.error(e); process.exitCode = 1; });

// A valuation arriving late must leave protected gear untouched and keep the original account.
(async () => {
  const renderer = fs.readFileSync(require.resolve('../src/dashboard/dashboard.js'), 'utf8');
  const salvage = renderer.slice(renderer.indexOf('async function openSalvage('), renderer.indexOf('// ---------- sell gear on the central market'));
  const controls = new Map();
  const calls = [];
  let finish;
  const verdicts = new Promise((resolve) => { finish = resolve; });
  const ctx = {
    selected: 1, state: { accounts: [{ id: 1, name: 'One' }] }, RARITIES: [['normal', 'Normal']],
    gearList: () => [{ id: 'spare', name: 'Spare' }, { id: 'unknown', name: 'Unknown' }, { id: 'locked', name: 'Locked' }],
    dash: { invoke(command, id) { calls.push([command, id]); return verdicts; } },
    openModal: (title) => assert.match(title, /One/),
    closeModal() {}, showBanner() {},
    approve: async (_kind, request) => {
      calls.push([request.cmd, request.id, Array.from(request.arg.itemIds)]);
      return { ok: true, text: 'done' };
    },
    el(tag, attrs, ...children) {
      const control = {
        ...attrs, checked: false, disabled: attrs.disabled != null, isConnected: true,
        classList: { toggle() {} }, addEventListener(event, handler) { this[event] = handler; },
        replaceChildren() {}
      };
      if (attrs['aria-label']) controls.set(attrs['aria-label'], control);
      if (tag === 'button') controls.set(children[0], control);
      return control;
    }
  };
  const pending = vm.runInNewContext(salvage + '\nopenSalvage()', ctx);
  const button = controls.get('ตรวจรายการย่อย (0)');
  assert.equal(button.disabled, true, 'no disposal before receiving verdicts');
  ctx.selected = 2;
  finish({ items: [{ id: 'spare', price: 50 }, { id: 'unknown', price: 0 }, { id: 'locked', blocked: 'locked' }] });
  await pending;
  assert.equal(controls.get('เลือกย่อย Spare').checked, false, 'nothing is chosen for the player');
  assert.equal(controls.get('เลือกย่อย Unknown').disabled, false, 'no price needed');
  assert.equal(controls.get('เลือกย่อย Unknown').checked, false);
  assert.equal(controls.get('เลือกย่อย Locked').disabled, true);
  controls.get('เลือกย่อย Spare').checked = true;
  await button.onclick();
  assert.deepEqual(calls, [['salvage-verdicts', 1], ['salvage', 1, ['spare']]]);
  console.log('Salvage renderer tests passed');
})().catch(e => { console.error(e); process.exitCode = 1; });

// Every item that can be affected must be visible in the confirmation dialog.
(() => {
  const source = fs.readFileSync(require.resolve('../src/dashboard/studio.js'), 'utf8');
  const review = source.slice(source.indexOf('const ACT ='), source.indexOf('// the same dialog'));
  const dialog = { addEventListener() {}, showModal() {} };
  const fields = { '#review': dialog, '#rv-body': { replaceChildren() {} }, '#rv-cancel': { focus() {} } };
  let itemCount;
  const items = Array.from({ length: 45 }, (_, id) => ({ qty: 1, label: String(id), act: 'salvage' }));
  vm.runInNewContext(review + '\nreviewAsk({ preview: { accounts: [{ name: "One", no: 1, items }] } }, false)', {
    items, num: String, setInterval: () => 0, clearInterval() {},
    $: (id) => fields[id] || (fields[id] = {}),
    el(tag, _attrs, ...children) { if (tag === 'tbody') itemCount = children.length; return {}; }
  });
  assert.equal(itemCount, 45);
  console.log('Market and salvage confirmation lists every affected item');
})();
