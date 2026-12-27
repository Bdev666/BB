/* global dash */
// 01 บัญชี: every account as a list, and the picked one's buttons. No pictures of the games here: "เปิดหน้าต่างเกม" shows the
// real window. Loaded before dashboard.js (declarations only; studio.js calls renderAccounts).
const ACCT_STATUS = { online: ['ออนไลน์', 'ok'], reconnecting: ['กำลังเชื่อมต่อใหม่', 'warn'], disconnected: ['หลุด', 'warn'], offline: ['โหลดเกมไม่ได้', 'warn'], maintenance: ['เกมปิดปรับปรุง', 'warn'], crashed: ['หน้าเกมหยุดทำงาน', 'warn'], closed: ['ปิดอยู่', 'off'], loading: ['กำลังโหลด', 'off'], lobby: ['ยังไม่เข้าเกม', 'off'], demo: ['ตัวอย่าง', 'off'] };
const acctStat = (a) => ACCT_STATUS[a && a.status] || ['ไม่ทราบสถานะ', 'off'];
const acctNo = (id) => { const i = ((state && state.accounts) || []).findIndex((a) => a.id === id); return i < 0 ? '–' : String(i + 1).padStart(2, '0'); };
const acctName = (a) => (a.summary && a.summary.name && a.summary.name !== a.name ? `${a.name} · ${a.summary.name}` : a.name);
const acctLine = (a) => {
  const s = a.summary || {};
  if (a.status !== 'online') return acctStat(a)[0];
  return [a.mapName || 'ยังไม่รู้แมพ', s.dead ? 'ตาย' : s.auto ? 'AUTO เปิด' : 'AUTO ปิด', a.lastActionAt ? `สัญญาณล่าสุด ${new Date(a.lastActionAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}` : 'ยังไม่มีสัญญาณ'].join(' · ');
};
function acctPick(id) { selectAccount(id); goPage('watch', { focus: false }); }

// the three farm buttons of one account (also in the character tool's controls)
function farmButtons(a) {
  const busy = !!(a.trip && a.trip.busy); const off = a.status !== 'online' || busy || !!(a.summary && a.summary.dead);
  const start = async (action, arg) => {
    const r = await dash.invoke('farm-trip', a.id, action, arg);
    if (!r || !r.ok) showBanner(`${a.name}: ${(r && r.error) || 'ทำไม่สำเร็จ'}`);
    else if (r.text) showBanner(`${a.name}: ${r.text}`);
  };
  const deposit = async (e) => {
    e.target.disabled = true;
    const r = await dash.invoke('farm-trip', a.id, 'depositPreview');
    e.target.disabled = false;
    if (!r || !r.ok) { showBanner(`${a.name}: ${(r && r.error) || 'ดูรายการฝากไม่ได้'}`); return; }
    const yes = await reviewConfirm(`ฝากวัตถุดิบ · ${a.name}`, [...r.rows.map((x) => `${x.name} × ${num(x.qty)}`),
      r.known ? 'ฝากเฉพาะรายการนี้ ตามกฎฝากและจำนวนสำรองของบัญชี' : 'ยังอ่านคลังจากจุดนี้ไม่ได้ · จะเดินไปหาผู้ดูแลคลังแล้วตรวจอีกครั้ง ฝากไม่เกินรายการนี้'], `ยืนยันฝาก ${r.rows.length} รายการ`);
    if (yes) start('deposit', { rows: r.rows, char: r.char });
  };
  return [
    el('button', { class: 'ctl', disabled: off ? '' : null, title: 'จำแมพ พิกัด และ AUTO ไว้ แล้วเดินทางเข้าเมืองของภูมิภาค', onclick: () => start('town') }, '🏙 กลับเมือง'),
    el('button', { class: 'ctl', disabled: off ? '' : null, title: 'ดูรายการก่อน แล้วยืนยันจึงฝาก', onclick: deposit }, '🏦 ฝากวัตถุดิบเข้าคลัง'),
    el('button', { class: 'ctl', disabled: off || !a.farmSpot ? '' : null, title: a.farmSpot ? 'กลับแมพและพิกัดที่บันทึกไว้ แล้วคืน AUTO ถ้าเคยเปิด' : 'ยังไม่มีจุดฟาร์มที่บันทึกไว้', onclick: () => start('farm') },
      a.farmSpot ? `↩ กลับไปฟาร์มจุดเดิม · ${a.farmSpot.name}` : '↩ ยังไม่มีจุดฟาร์มที่บันทึกไว้'),
  ];
}
const tripLine = (a) => (a.trip ? el('p', { class: a.trip.ok ? 'hint' : 'hint bad', role: 'status' }, `${a.name}: ${a.trip.text}`) : null);

function renderAccounts() {
  const accs = (state && state.accounts) || [];
  const open = (a) => (a.status === 'closed' ? dash.invoke('open', a.id) : dash.invoke('show', a.id));
  rebuild($('#watch-list'), JSON.stringify([selected, accs.map((a) => [a.id, acctName(a), a.status, acctLine(a)])]), () => (accs.length ? accs.map((a) => el('button', { class: `acct-row${a.id === selected ? ' sel' : ''}`, 'data-id': String(a.id), 'aria-pressed': String(a.id === selected), onclick: () => { selectAccount(a.id); renderAccounts(); } },
    el('span', { class: 'mono' }, acctNo(a.id)), el('span', {}, el('b', {}, acctName(a)), el('small', {}, acctLine(a))), el('span', { class: `status ${acctStat(a)[1]}` }, acctStat(a)[0]))) : [el('p', { class: 'muted' }, 'ยังไม่มีบัญชี · เพิ่มได้ที่หน้าตั้งค่า')]));
  const a = accs.find((x) => x.id === selected);
  const s = (a && a.summary) || {};
  rebuild($('#watch-detail'), JSON.stringify(a ? [a.id, a.name, a.status, a.mapName, a.driver, a.plan, a.pvp, s.dead, s.auto, a.trip, a.farmSpot] : null), () => (a ? [
    el('h2', {}, acctName(a)),
    el('p', { class: 'muted' }, [a.status === 'online' ? a.mapName || 'ยังไม่รู้แมพ' : acctStat(a)[0], a.driver ? `กำลัง${a.driver}` : a.plan && a.plan.running ? (PHASE[a.plan.phase] || PHASE.off)[0] : s.auto ? 'AUTO เปิด' : 'AUTO ปิด'].join(' · ')),
    a.pvp && a.pvp.note ? el('p', { class: a.pvp.phase === 'blocked' ? 'hint bad' : 'hint', role: 'status' }, `PvP: ${a.pvp.note}`) : null,
    el('div', { class: 'btnrow' },
      el('button', { class: 'btn', onclick: () => open(a) }, a.status === 'closed' ? 'เปิดเกม' : 'เปิดหน้าต่างเกม'),
      el('button', { class: 'btn soft', onclick: () => goPage('plan') }, 'แผนฟาร์ม')),
    el('h3', {}, 'การเดินทางและคลัง'),
    a.status === 'online' ? el('div', { class: 'ctl-row' },
      s.dead ? el('button', { class: 'ctl danger', onclick: () => openRespawn(a) }, '✚ ฟื้นคืนชีพ') : null,
      el('button', { class: 'ctl', disabled: s.dead ? '' : null, onclick: () => openTravel(a) }, '🧭 วาร์ป / เดินทาง'),
      farmButtons(a)) : null,
    offReason(a) ? el('p', { class: 'hint' }, offReason(a)) : null,
    tripLine(a),
  ] : [el('p', { class: 'muted' }, 'เลือกบัญชีเพื่อดูปุ่มคำสั่ง')]));
}
// why the buttons are off, in words (a disabled button's tooltip cannot be reached)
function offReason(a) {
  if (a.status !== 'online') return 'ปุ่มเดินทางและคลังใช้ได้เมื่อเข้าเกมแล้ว';
  if (a.summary && a.summary.dead) return 'ตัวละครตายอยู่ · กดฟื้นคืนชีพก่อน';
  if (a.trip && a.trip.busy) return 'กำลังทำคำสั่งก่อนหน้า · รอให้เสร็จ';
  if (a.driver) return `ระบบกำลัง${a.driver} · คำสั่งเดินทางจะใช้ได้เมื่อจบหรือหยุดก่อน`;
  return a.farmSpot ? '' : 'ยังไม่มีจุดฟาร์มที่บันทึกไว้ จึงยังกลับจุดเดิมไม่ได้';
}
