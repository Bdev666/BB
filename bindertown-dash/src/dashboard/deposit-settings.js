/* global dash */
const renderDepositAccounts = (() => {
  const get = name => document.getElementById('deposit-' + name);
  const panel = get('panel'), account = get('account'), mode = get('mode'), status = get('status');
  let signature, request = 0, inputs = [];
  function syncMode() {
    for (const row of inputs) row.check.disabled = mode.value !== 'custom';
  }
  function element(tag, text) {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }
  async function load() {
    const seq = ++request;
    inputs = [];
    get('form').hidden = true;
    get('history').replaceChildren();
    if (!account.value) { status.textContent = 'ไม่มีบัญชี'; return; }
    status.textContent = 'กำลังโหลด…';
    try {
      const result = await dash.invoke('material-settings', Number(account.value));
      if (seq !== request) return;
      if (result.error) throw Error(result.error);
      mode.value = result.mode;
      const names = new Map();
      get('rows').replaceChildren(...result.catalog.map(({key, name, held, vault}) => {
        names.set(key, name);
        const tr = document.createElement('tr');
        const check = document.createElement('input'), keep = document.createElement('input');
        check.type = 'checkbox'; check.checked = !!result.items[key]?.selected;
        check.setAttribute('aria-label', 'เลือก ' + name);
        Object.assign(keep, { type: 'number', min: 0, step: 1, required: true, value: result.items[key]?.keep ?? 0 });
        keep.setAttribute('aria-label', 'สำรอง ' + name);
        tr.insertCell().append(check);
        tr.append(element('td', name), element('td', held), element('td', vault === null ? '?' : vault || '–'));
        tr.insertCell().append(keep);
        inputs.push({ key, check, keep });
        return tr;
      }));
      get('history').replaceChildren(...result.history.map(r => element('div',
        new Date(r.at).toLocaleString('th-TH') + ' · ' + (names.get(r.key) || r.key) + ' × ' + r.qty + ' → คลัง ' + r.vault)));
      if (!result.history.length) get('history').textContent = 'ยังไม่มีรายการฝากสำเร็จ';
      syncMode();
      get('form').hidden = false;
      status.textContent = '';
    } catch (err) { if (seq === request) status.textContent = err.message; }
  }
  panel.addEventListener('toggle', () => { if (panel.open && !inputs.length) load(); });
  account.onchange = get('refresh').onclick = load;
  mode.onchange = syncMode;
  get('form').oninput = () => { status.textContent = 'ยังไม่ได้บันทึก โปรดบันทึกก่อนเปลี่ยนบัญชีหรือโหลดใหม่'; };
  get('form').onsubmit = async e => {
    e.preventDefault();
    if (!inputs.length || !account.value) return;
    const seq = request;
    const items = Object.fromEntries(inputs.map(({ key, check, keep }) => [key, { selected: check.checked, keep: keep.valueAsNumber }]));
    get('save').disabled = true;
    try {
      const result = await dash.invoke('material-settings', Number(account.value), { mode: mode.value, items });
      if (seq === request) status.textContent = result.ok ? 'บันทึกแล้ว' : result.error;
    } catch (err) { if (seq === request) status.textContent = err.message; }
    finally { get('save').disabled = false; }
  };
  return accounts => {
    const next = JSON.stringify(accounts.map(a => [a.id, a.name]));
    if (next === signature) return;
    signature = next;
    const previous = account.value;
    account.replaceChildren(...accounts.map(a => new Option(a.name, String(a.id))));
    if (accounts.some(a => String(a.id) === previous)) account.value = previous;
    if (account.value !== previous || !inputs.length) {
      request++; inputs = [];
      if (panel.open) load();
    }
  };
})();
