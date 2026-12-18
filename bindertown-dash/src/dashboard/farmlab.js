// Farm Lab: farm A against farm B on the minutes the farm ledger measured (main: features/farm-lab.js, core/farm-compare.js).
// Loaded before dashboard.js: only declarations here; they run when the Tools page opens it. Read-only: nothing is sent to a game.

async function openFarmLab() {
  const G = (n) => num(n || 0);
  const when = (t) => (t ? new Date(t).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '-');
  const out = el('div', {}); const msg = el('small', { class: 'hint' });
  let opts = [];
  try { opts = await dash.invoke('farmlab-options'); } catch { opts = []; }

  const sideUi = (label) => {
    const acc = el('select', {}, ...opts.map((a) => el('option', { value: String(a.id) }, a.name)));
    const map = el('select', {});
    const from = el('input', { type: 'datetime-local', title: 'ตั้งแต่ (เว้นว่าง = ทั้งหมดที่มี)' });
    const to = el('input', { type: 'datetime-local', title: 'ถึง (เว้นว่าง = ล่าสุด)' });
    const fillMaps = () => {
      const a = opts.find((x) => String(x.id) === acc.value);
      const maps = (a && a.maps) || [];
      map.replaceChildren(...(maps.length ? maps.map((m) => el('option', { value: m.map }, `${m.name} · ${num(m.minutes)} นาที`)) : [el('option', { value: '' }, 'ยังไม่มีนาทีที่วัดได้')]));
    };
    acc.addEventListener('change', fillMaps); fillMaps();
    const ms = (i) => (i.value ? new Date(i.value).getTime() : '');
    return {
      node: el('div', { class: 'lab-row' }, el('b', {}, `${label} `), acc, map, el('small', { class: 'hint' }, ' ตั้งแต่ '), from, el('small', { class: 'hint' }, ' ถึง '), to),
      get: () => ({ acc: +acc.value, map: map.value, from: ms(from), to: ms(to) }), acc, map,
    };
  };
  const A = sideUi('A'); const B = sideUi('B');
  // a useful start: B = the same account's second map, when there is one
  { const a = opts.find((x) => x.maps.length > 1) || opts[0];
    if (a) { A.acc.value = B.acc.value = String(a.id); A.acc.dispatchEvent(new Event('change')); B.acc.dispatchEvent(new Event('change')); if (a.maps[1]) B.map.value = a.maps[1].map; } }

  const card = (k, s) => el('div', { class: 'lab-row' }, el('b', {}, `${k}: ${s.name || '-'} `),
    el('span', { class: 'chip' }, `${G(s.netHr)} G/ชม.${s.seHr != null ? ` (±${G(s.seHr * 1.96)})` : ''}`),
    el('span', { class: 'chip' }, `วัดได้ ${num(s.minutes)} นาที`),
    el('span', { class: 'chip' }, `ฆ่า ${G(s.killsHr)}/ชม.`), el('span', { class: 'chip' }, `Gold จากมอน ${G(s.killGoldHr)}/ชม.`),
    s.lvMin ? el('span', { class: 'chip' }, s.lvMin === s.lvMax ? `Lv ${s.lvMin}` : `Lv ${s.lvMin}–${s.lvMax}`) : null,
    el('small', { class: 'hint' }, s.minutes ? ` ${when(s.from)} → ${when(s.to)}` : ''));
  const verdictText = (r) => {
    const pct = r.pct == null ? '' : ` (${r.pct > 0 ? '+' : ''}${r.pct}%)`;
    if (r.verdict === 'thin') return `ข้อมูลน้อย: ฝั่ง ${r.why} มีนาทีที่วัดได้ไม่ถึง ${r.need} นาที · ยังสรุปไม่ได้ ให้ฟาร์มต่ออีกสักพักแล้วเทียบใหม่`;
    if (r.verdict === 'tie') return `ต่างกัน ${G(Math.abs(r.diffHr))} G/ชม.${pct} แต่ยังอยู่ในช่วงแกว่ง ±${G(r.rangeHr)} · ยังบอกไม่ได้ว่าอันไหนดีกว่า`;
    const win = r.verdict === 'b' ? 'B' : 'A'; const lose = win === 'B' ? r.a : r.b;
    // the percent against the side that earns less, so it always reads "X% more" (B vs A would read -24% when A wins)
    const more = lose.netHr > 0 ? ` (มากกว่า ${win === 'B' ? 'A' : 'B'} ${Math.round(Math.abs(r.diffHr) / lose.netHr * 1000) / 10}%)` : '';
    return `${win} ได้มากกว่า ${G(Math.abs(r.diffHr))} G/ชม.${more} · เกินช่วงแกว่ง ±${G(r.rangeHr)} (ค่าประมาณจากข้อมูลที่วัดได้)`;
  };
  const run = async () => {
    msg.textContent = ' กำลังเทียบ…';
    let r = null; try { r = await dash.invoke('farmlab-run', { a: A.get(), b: B.get() }); } catch { r = null; }
    msg.textContent = '';
    if (!r) { out.replaceChildren(el('p', {}, '✖ เทียบไม่ได้')); return; }
    out.replaceChildren(card('A', r.a), card('B', r.b),
      el('p', { class: r.verdict === 'a' || r.verdict === 'b' ? 'pos' : 'hint' }, el('b', {}, verdictText(r))),
      ...r.notes.map((n) => el('p', { class: 'hint' }, `⚠ ${n}`)));
  };

  openPanel('farmlab', 'Farm Lab · เทียบฟาร์ม A/B', [
    opts.some((a) => a.maps.length) ? null : el('p', { class: 'hint' }, 'ยังไม่มีนาทีฟาร์มที่วัดได้ · เปิดเกมให้ AUTO ฟาร์มสักพัก แอปจะเก็บให้เอง (เก็บย้อนหลัง 10 วัน)'),
    A.node, B.node,
    el('div', { class: 'lab-row' }, el('button', { class: 'tiny', onclick: run }, 'เทียบ'), msg),
    out,
    el('p', { class: 'hint' }, 'ใช้เฉพาะนาทีที่ AUTO ฟาร์มจริงและวัดได้สะอาด: Gold จากมอน + ของที่เกมขายเอง + ของ ETC ตามราคา NPC − ค่ายา/ค่าเกิด · ไม่นับราคาตลาด เมล Pass หรือรางวัล · นาทีที่เดินทาง อยู่บอสโลก หรือไม่ได้ฆ่าอะไรถูกตัดออก'),
    el('p', { class: 'hint' }, 'ช่วงแกว่ง (±) คิดจากก้อนละประมาณ 10 นาที รวมเศษนาทีท้ายช่วง เพราะของที่ขายได้มาเป็นก้อน ๆ · ต้องมีอย่างน้อย 30 นาทีต่อฝั่ง · ใช้เทียบ ก่อน/หลังเปลี่ยนของได้: เลือกแมพเดียวกันแล้วตั้งช่วงเวลาให้ไม่ทับกัน · หน้านี้อ่านอย่างเดียว ไม่ส่งอะไรเข้าเกม'),
  ]);
}
