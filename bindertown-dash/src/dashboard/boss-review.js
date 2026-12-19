/* global dash */
const renderBossAccounts = (() => {
  const get = id => document.getElementById('boss-' + id);
  const panel = get('panel'), account = get('account'), list = get('list'), status = get('status');
  let signature, request = 0;
  async function load(release) {
    const seq = ++request;
    list.replaceChildren();
    if (!account.value) { status.textContent = 'ไม่มีบัญชี'; return; }
    status.textContent = 'กำลังอ่านกระเป๋า…';
    try {
      const result = await dash.invoke('boss-review', Number(account.value), release);
      if (request !== seq) return;
      if (result.error) { status.textContent = result.error; return; }
      status.textContent = 'เก็บไว้ในกระเป๋า ' + result.rows.length + ' รายการ';
      for (const row of result.rows) {
        const line = document.createElement('div'), label = document.createElement('div');
        line.className = 'row';
        label.textContent = row.label + ' × ' + row.qty;
        const detail = document.createElement('p');
        detail.textContent = [row.role, row.mob, row.item].filter(Boolean).join(' · ');
        label.append(detail);
        const button = document.createElement('button');
        button.textContent = 'ปลดการเก็บ';
        button.onclick = () => {
          if (request === seq && confirm('ปลดการเก็บ ' + row.item + ' × ' + row.qty +
              ' ทั้งรายการ? ระบบอาจขาย ย่อย หรือฝากตามกฎเดิมในรอบถัดไป')) load(row);
        };
        line.append(label, button);
        list.append(line);
      }
    } catch (err) { if (request === seq) status.textContent = err.message; }
  }
  panel.ontoggle = () => { if (panel.open) load(); };
  get('refresh').onclick = account.onchange = () => load();
  return accounts => {
    const next = JSON.stringify(accounts.map(a => [a.id, a.name]));
    if (next === signature) return;
    signature = next;
    request++;
    const previous = account.value;
    account.replaceChildren(...accounts.map(a => new Option(a.name, String(a.id))));
    if (accounts.some(a => String(a.id) === previous)) account.value = previous;
    if (panel.open) load();
  };
})();
