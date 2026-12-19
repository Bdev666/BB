// Run the settings renderer with reordered IPC replies from two accounts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require.resolve('../src/dashboard/settings.html'), 'utf8');
const nodes = {};
function node(tag) {
  return { tag, value: '', children: [],
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; if (tag === 'select') this.value = items[0]?.value || ''; },
    insertCell() { const td = node('td'); this.append(td); return td; },
    addEventListener(name, f) { this[name] = f; },
    setAttribute(key, val) { this[key] = val; },
    get valueAsNumber() { return Number(this.value); } };
}
const document = { createElement: node, getElementById(id) {
  const match = html.match(new RegExp('<([a-z]+)[^>]* id="' + id + '"'));
  assert.ok(match, id);
  return nodes[id] ||= node(match[1]);
} };
function Option(name, value) { this.value = value; }
const calls = [];
const dash = { invoke(cmd, id, patch) {
  assert.equal(cmd, 'material-settings');
  return new Promise(resolve => calls.push({ id, patch, resolve }));
} };
const src = fs.readFileSync(require.resolve('../src/dashboard/deposit-settings.js'), 'utf8');
const render = vm.runInNewContext(src + '\nrenderDepositAccounts', { document, Option, dash });
const get = name => document.getElementById('deposit-' + name);
const data = mode => ({ mode, items: {}, history: [], catalog: [{key:'iron_ore',name:'Iron',held:60,vault:2}] });
(async () => {
  const accounts = [{ id:1, name:'A' }, { id:2, name:'B' }];
  render(accounts);
  get('panel').open = true;
  const first = get('panel').toggle();
  get('account').value = '2';
  const second = get('account').onchange();
  calls[1].resolve(data('existing')); await second;
  calls[0].resolve(data('all')); await first;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(get('mode').value,'existing');
  const cells = get('rows').children[0].children;
  const checkbox = cells[0].children[0], reserve = cells[4].children[0];
  assert.equal(checkbox.disabled,true);
  get('mode').value = 'custom'; get('mode').onchange();
  assert.equal(checkbox.disabled,false);
  checkbox.checked = true; reserve.value = '20';
  render(accounts);
  const save = get('form').onsubmit({preventDefault(){}});
  assert.equal(calls[2].id,2);
  assert.equal(calls[2].patch.mode,'custom');
  assert.equal(calls[2].patch.items.iron_ore.keep,20);
  assert.equal(calls[2].patch.items.iron_ore.selected,true);
  calls[2].resolve({ok:true}); await save;
  assert.equal(get('status').textContent,'บันทึกแล้ว');
  const review = fs.readFileSync(require.resolve('../src/dashboard/boss-review.js'), 'utf8');
  const reviews = [];
  let confirmed = false;
  const boss = vm.runInNewContext(review + '\nrenderBossAccounts', { document, Option, confirm: () => confirmed,
    dash: { invoke(cmd, id, release) {
      assert.equal(cmd, 'boss-review');
      return new Promise(resolve => reviews.push({ id, release, resolve }));
    } } });
  boss(accounts);
  const list = nodes['boss-list'];
  nodes['boss-panel'].open = true;
  nodes['boss-panel'].ontoggle();
  nodes['boss-account'].value = '2';
  const next = nodes['boss-account'].onchange();
  const item = { item:'axe#u', label:'Axe', token:'seen', qty:1, mob:'abyss_angler' };
  reviews[1].resolve({rows:[item]}); await next;
  reviews[0].resolve({rows:[]}); await new Promise(resolve => setImmediate(resolve));
  const release = list.children[0].children[1];
  release.onclick();
  assert.equal(reviews.length,2);
  confirmed = true;
  release.onclick();
  assert.equal(reviews[2].id,2);
  assert.equal(reviews[2].release.token,'seen');
  reviews[2].resolve({rows:[]}); await new Promise(resolve => setImmediate(resolve));
  assert.equal(list.children.length,0);
  console.log('Boss review account isolation and confirmation passed');
  console.log('deposit settings: switched account, delayed response and reserve save passed');
})().catch(e => { console.error(e); process.exitCode = 1; });
