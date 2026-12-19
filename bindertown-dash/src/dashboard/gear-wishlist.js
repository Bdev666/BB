/* global dash */
(() => {
  const get = key => document.getElementById('wish-' + key);
  const search = get('search'), choices = get('choices'), list = get('list'), status = get('status'), scope = get('scope');
  const grade = min => ({ normal: 'ทุกระดับ', magic: 'Magic ขึ้นไป', rare: 'Rare ขึ้นไป', epic: 'Epic' })[min];
  const icon = base => {
    const kind = base.split('_')[0];
    return ({ axe:'🪓', sword:'⚔️', greatsword:'⚔️', dagger:'🗡️', bow:'🏹', crossbow:'🏹', ring:'💍',
      shield:'🛡️', boots:'🥾', staff:'🪄', wand:'🪄', robe:'🥋', tome:'📖' })[kind] || '🎒';
  };
  let busy = false, accounts = [];
  const nameOf = id => accounts.find(a => a.id === id)?.name || 'บัญชี ' + id;
  const selected = () => scope.value ? Number(scope.value) : null;
  function renderRule(r, online, preview) {
    const card = document.createElement('div'), row = document.createElement('div'), label = document.createElement('b');
    row.className = 'row';
    const owner = r.account == null ? 'ทุกบัญชี' : nameOf(r.account);
    label.textContent = icon(r.base) + ' ' + r.label + ' · ' + grade(r.min) + ' · ' + owner +
      (online ? ' · พบ ' + r.count + ' ชิ้น' : ' · ยังไม่มีข้อมูลกระเป๋า');
    row.append(label);
    if (!preview && (r.account ?? null) === selected()) {
      const remove = document.createElement('button');
      remove.textContent = 'ลบกฎ';
      remove.onclick = () => {
        if (confirm('เลิกเก็บ ' + r.label + ' ตามกฎนี้สำหรับ ' + owner + '?')) load({ base: r.base, min: null });
      };
      row.append(remove);
    }
    card.append(row);
    for (const item of r.items) {
      const line = document.createElement('p');
      line.textContent = nameOf(item.account) + ' · ' + item.grade + ' × ' + item.qty + ' · ' + item.reasons.join(' · ');
      card.append(line);
    }
    return card;
  }
  async function load(change, preview = false) {
    if (busy) return;
    busy = scope.disabled = search.readOnly = get('save').disabled = get('preview').disabled = true;
    status.textContent = 'กำลังอ่านข้อมูล…';
    choices.replaceChildren();
    try {
      const account = selected();
      const data = await dash.invoke('gear-wishlist', change, account, preview);
      if (data.error) { status.textContent = data.error; return; }
      if (data.choices) {
        status.textContent = 'พบหลายรายการ เลือกเพื่อ' + (preview ? 'จำลอง' : 'บันทึกกฎ');
        for (const r of data.choices) {
          const button = document.createElement('button');
          button.textContent = (preview ? 'จำลอง · ' : 'เก็บ · ') + r.label + ' · ' + r.base + ' · ' + grade(data.min);
          button.onclick = () => load({ base: r.base, min: data.min }, preview);
          choices.append(button);
        }
        return;
      }
      if (data.preview) {
        status.textContent = 'ผลจำลองเท่านั้น · ยังไม่ได้บันทึก';
        choices.append(renderRule(data.preview, data.online, true));
        return;
      }
      accounts = data.accounts;
      scope.replaceChildren(new Option('ทุกบัญชี', ''), ...accounts.map(a => new Option(a.name, String(a.id))));
      scope.value = account == null ? '' : String(account);
      if (change && change.min !== null) search.value = '';
      list.replaceChildren(...data.rules.map(r => renderRule(r, data.online, false)));
      status.textContent = (change ? 'บันทึกแล้ว · ' : '') + data.rules.length + ' กฎ · ' +
        (data.online ? 'ตรวจกระเป๋าแล้ว ' + data.online + ' บัญชี' : 'เปิดเกมเพื่อดูจำนวนที่พบ');
    } catch {
      status.textContent = 'อ่านข้อมูลไม่ได้ กรุณาลองอีกครั้ง';
    } finally {
      busy = scope.disabled = search.readOnly = get('save').disabled = get('preview').disabled = false;
    }
  }
  get('history-load').onclick = async () => {
    const history = get('history');
    const verbs = { bankItem:'ฝาก', marketList:'ลงตลาด', sell:'ขาย', salvage:'ย่อย', lockItem:'ล็อก', wish:'พบของตามกฎ' };
    try {
      const rows = await dash.invoke('item-history');
      history.textContent = rows.length ? '' : 'ไม่มีรายการ';
      for (const r of rows) {
        const line = document.createElement('p');
        line.textContent = [new Date(r.t).toLocaleString('th-TH'), nameOf(r.account), verbs[r.type], r.label,
          r.qty && '× ' + r.qty, r.blocked ? 'กันไว้ · ' + r.blocked : r.type === 'wish' ? '' : 'ผ่านการตรวจ'].filter(Boolean).join(' · ');
        history.append(line);
      }
    } catch { history.textContent = 'อ่านประวัติไม่ได้'; }
  };
  scope.onchange = () => { list.replaceChildren(); load(); };
  search.oninput = () => { choices.replaceChildren(); status.textContent = ''; };
  get('refresh').onclick = () => load();
  get('preview').onclick = () => load(search.value, true);
  get('form').onsubmit = e => { e.preventDefault(); load(search.value); };
  load();
})();
