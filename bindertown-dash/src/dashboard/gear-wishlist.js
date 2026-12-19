/* global dash */
(() => {
  const get = key => document.getElementById('wish-' + key);
  const search = get('search'), choices = get('choices'), list = get('list'), status = get('status');
  const grade = min => ({ normal: 'ทุกระดับ', magic: 'Magic ขึ้นไป', rare: 'Rare ขึ้นไป', epic: 'Epic' })[min];
  let busy = false;
  async function load(change) {
    if (busy) return;
    busy = search.readOnly = get('save').disabled = true;
    status.textContent = 'กำลังอ่านข้อมูล…';
    choices.replaceChildren();
    try {
      const data = await dash.invoke('gear-wishlist', change);
      if (data.error) { status.textContent = data.error; return; }
      if (data.choices) {
        status.textContent = 'พบหลายรายการ เลือกชิ้นที่ต้องการเก็บ';
        for (const r of data.choices) {
          const button = document.createElement('button');
          button.textContent = r.label + ' · ' + r.base + ' · ' + grade(data.min);
          button.onclick = () => load({ base: r.base, min: data.min });
          choices.append(button);
        }
        return;
      }
      if (change && change.min !== null) search.value = '';
      list.replaceChildren();
      for (const r of data.rules) {
        const row = document.createElement('div'), label = document.createElement('b');
        row.className = 'row';
        label.textContent = r.label + ' · ' + grade(r.min) + (data.online ? ' · พบ ' + r.count + ' ชิ้น' : '');
        const remove = document.createElement('button');
        remove.textContent = 'ลบกฎ';
        remove.onclick = () => {
          if (confirm('เลิกเก็บ ' + r.label + ' ตามกฎนี้ทุกบัญชี?')) load({ base: r.base, min: null });
        };
        row.append(label, remove);
        list.append(row);
      }
      status.textContent = (change ? 'บันทึกแล้ว · ' : '') + data.rules.length + ' กฎ · ' +
        (data.online ? 'ตรวจกระเป๋าแล้ว ' + data.online + ' บัญชี' : 'เปิดเกมเพื่อดูจำนวนที่พบ');
    } catch {
      status.textContent = 'อ่านข้อมูลไม่ได้ กรุณาลองอีกครั้ง';
    } finally {
      busy = search.readOnly = get('save').disabled = false;
    }
  }
  search.oninput = () => { choices.replaceChildren(); status.textContent = ''; };
  get('refresh').onclick = () => load();
  get('form').onsubmit = e => { e.preventDefault(); load(search.value); };
  load();
})();
