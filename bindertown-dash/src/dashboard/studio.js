/* global dash, bdTheme */
// BinderDash Studio: the app shell. Four places on the top bar: 01 บัญชี · 02 แผนฟาร์ม · 03 เครื่องมือ · 04 ตั้งค่า.
// Moving between them never sends anything to a game (navigation and game commands are separate buttons). The chosen account,
// the page and the open tool are kept when going away and coming back (and the page across restarts).
// Loaded last: dashboard.js / accounts.js ... are in place.

const PAGES = ['watch', 'plan', 'tools', 'setup'];
const ui = { page: 'watch', tool: null };
try { const v = JSON.parse(localStorage.getItem('studio-ui') || '{}'); if (PAGES.includes(v.page)) ui.page = v.page; if (v.tool) ui.tool = v.tool; } catch { /* first run */ }
try { const st = localStorage.getItem('studio-start'); if (PAGES.includes(st)) ui.page = st; } catch { /* default */ }
const saveUi = () => { try { localStorage.setItem('studio-ui', JSON.stringify({ page: ui.page, tool: ui.tool })); } catch { /* private */ } };
const svgIco = (name) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'ico'); s.setAttribute('aria-hidden', 'true'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', `#i-${name}`); s.append(u); return s; };
// ---------- navigation ----------
function goPage(id, opts = {}) {
  if (!PAGES.includes(id)) id = 'watch';
  ui.page = id; saveUi();
  for (const p of PAGES) {
    $(`#pg-${p}`).hidden = p !== id;
    const b = $(`#nav [data-page="${p}"]`); if (p === id) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  if (id === 'tools') showTool(opts.tool !== undefined ? opts.tool : ui.tool);
  if (id === 'plan') loadPlan();
  if (id === 'setup') renderSetup();
  render();
  if (opts.focus !== false) { const h = $(`#pg-${id} h1:not([hidden])`); if (h && id !== 'tools') { h.tabIndex = -1; h.focus({ preventScroll: true }); } }
}
const charShown = () => ui.page === 'tools' && ui.tool === 'character' && !$('#tool-character').hidden;

// ---------- 03 tools: each opens in the page (not over the game), with its own way back; an open one is kept as it was ----------
const TOOLS = [
  { key: 'character', icon: 'bag', name: 'กระเป๋าและตัวละคร', hint: 'สถานะ ปุ่มควบคุม กระเป๋า ของมีค่า บอส แผนที่ เหตุการณ์ แชต และบัญชีทั้งหมด', open: () => {} },
  { key: 'bots', icon: 'chat', name: 'ผู้ช่วย', hint: 'คุยกับโปรแกรม ผู้เฝ้าจอ บอทตลาด ผู้คุม ผู้ตรวจ และรายงานผล', open: () => openBots() },
  { key: 'market', icon: 'chart', name: 'ตลาดกลาง', hint: 'ราคาตลาดแบบเรียลไทม์ เตือนเมื่อราคาข้ามเส้น และของที่ลงขาย', open: () => openMarketWatch() },
  { key: 'ledger', icon: 'chart', name: 'Market Ledger', hint: 'เงินสุทธิหลังหักภาษีตลาด (5% / 8% / 12% ตามยอดขายของวัน · Premium 1%) และค่าลงขาย', open: () => openMarketLedger() },
  { key: 'price', icon: 'search', name: 'เช็คราคาละเอียด', hint: 'ทีละชิ้น: Inscription / Set / Affix และราคาที่ขายได้จริง', open: () => openPriceCheck() },
  { key: 'farmlab', icon: 'lab', name: 'Farm Lab', hint: 'เทียบฟาร์ม A กับ B (แมพ บัญชี หรือก่อน/หลังเปลี่ยนของ) จากนาทีที่วัดได้จริง', open: () => openFarmLab() },
  { key: 'overview', icon: 'eye', name: 'ภาพรวมทุกบัญชี (พักจอ)', hint: 'ทุกบัญชีบนจอเดียว ซ่อนหน้าต่างเกมไว้ให้เครื่องเย็น · Esc กลับ', open: () => setSleep(true), external: true },
  { key: 'windows', icon: 'window', name: 'ซ่อน/แสดงหน้าต่างเกม', hint: 'หน้าต่างแยกของทุกบัญชีพร้อมกัน (เกมยังเล่นต่อ)', open: () => dash.invoke('toggle-all'), external: true },
];
const panels = new Map(); // key -> pane element (kept: coming back shows it as it was)
function openPanel(key, title, nodes) {
  let pane = panels.get(key);
  if (!pane) { pane = el('div', { class: 'tool-pane', 'data-tool': key }); panels.set(key, pane); $('#tool-panes').append(pane); }
  pane.dataset.title = title;
  pane.replaceChildren(...nodes.filter((n) => n != null && n !== false));
  if (ui.page !== 'tools' || ui.tool !== key) { ui.tool = key; goPage('tools', { tool: key }); } else showTool(key);
}
const panelOn = (key) => ui.page === 'tools' && ui.tool === key && !document.hidden;
const panelAlive = (key, node) => document.body.contains(node) && panels.get(key) && panels.get(key).contains(node);
function showTool(key) {
  const t = TOOLS.find((x) => x.key === key);
  if (!t || t.external) { ui.tool = null; saveUi(); $('#tools-home').hidden = false; $('#tool-host').hidden = true; renderTools(); return; }
  ui.tool = key; saveUi();
  $('#tools-home').hidden = true; $('#tool-host').hidden = false;
  $('#tool-character').hidden = key !== 'character';
  for (const [k, p] of panels) p.hidden = k !== key;
  $('#tool-title').textContent = t.name;
  if (key !== 'character' && !panels.has(key)) t.open(); // first time: build it
  if (key === 'character') { render(); refreshDetail(); }
  $('#tool-title').focus({ preventScroll: true });
}
function renderTools() {
  rebuild($('#tools-list'), 'v1', () => TOOLS.map((t) => el('button', { class: 'tool-row', onclick: () => { if (t.external) { t.open(); return; } goPage('tools', { tool: t.key }); } },
    el('span', { class: 'tile' }, svgIco(t.icon)), el('span', {}, el('b', {}, t.name), el('small', {}, t.hint)), el('span', { class: 'go' }, svgIco('arrow')))));
}
$('#tool-back').addEventListener('click', () => { ui.tool = null; saveUi(); showTool(null); const b = $('#tools-list button'); if (b) b.focus(); });

// ---------- review before doing (one dialog for the whole app) ----------
const ACT = { junk: 'ขาย NPC', list: 'ลงตลาด', salvage: 'แยกชิ้น' };
let rvTimer = null;
function reviewAsk(p, changed) {
  const d = $('#review'); const v = p.preview || {};
  $('#rv-title').textContent = (v.title || 'ตรวจรายการ').replace(/^[^\p{L}\p{N}]+/u, '');
  const body = $('#rv-body');
  const rows = [];
  if (changed) rows.push(el('p', { class: 'rv-changed', role: 'alert' }, '⚠ รายการเปลี่ยนไปจากที่แสดงก่อนหน้า (ของถูกล็อก/ขาย/หายไป หรือราคาเปลี่ยน) ยังไม่ได้ทำอะไร · นี่คือรายการใหม่'));
  if (v.text) rows.push(el('p', {}, v.text));
  for (const l of v.lines || []) rows.push(el('p', {}, l));
  for (const a of v.accounts || []) {
    rows.push(el('h3', {}, `${a.name} · จอ ${String(a.no).padStart(2, '0')}`));
    if (a.note && !a.items.length) { rows.push(el('p', { class: 'muted' }, a.note)); continue; }
    if (a.items.length) {
      rows.push(el('table', { class: 'rv-table' }, el('thead', {}, el('tr', {}, el('th', {}, 'รายการ'), el('th', {}, 'จำนวน'), el('th', {}, 'ราคา'))),
        el('tbody', {}, ...a.items.map((i) => el('tr', {}, el('td', {}, `${i.act ? `${ACT[i.act] || i.act} · ` : ''}${i.label}`), el('td', {}, i.loose ? `≤ ${num(i.qty)}` : num(i.qty)), el('td', {}, i.price ? `${num(i.price)} G${i.qty > 1 ? '/ชิ้น' : ''}` : '–'))))));
    }
    if (a.skipN) rows.push(el('p', { class: 'muted' }, `ไม่แตะ ${a.skipN} ชิ้น: ${a.skip.join(' · ')}`));
  }
  if (v.fee) rows.push(el('p', {}, `ค่าธรรมเนียมตลาด ~${num(v.fee)} G (1% ขั้นต่ำ 100 G ต่อรายการ)`));
  if (!rows.length) rows.push(el('pre', { class: 'rv-raw' }, String(p.text || '').replace(/\n?พิมพ์ "ยืนยัน \d{4}"[^\n]*$/, '')));
  body.replaceChildren(...rows);
  $('#rv-note').textContent = v.lines ? 'Esc หรือ "ยกเลิก" = ไม่ทำ' : [v.footer, 'ทำครั้งเดียว · ทำเฉพาะบัญชีและรายการที่แสดง ไม่เดาเป็นทุกบัญชี'].filter(Boolean).join(' · ');
  $('#rv-ok').textContent = v.okText || `ยืนยัน ${v.verb || 'ทำ'}ตามรายการนี้`;
  const until = Date.now() + (p.ttlMs || 120000) - 3000;
  const tick = () => {
    const s = Math.max(0, Math.round((until - Date.now()) / 1000));
    $('#rv-timer').textContent = s ? `เหลือเวลา ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} นาที` : 'หมดเวลาแล้ว ยังไม่ได้ทำอะไร · ปิดแล้วสั่งใหม่';
    $('#rv-ok').disabled = !s;
  };
  tick(); clearInterval(rvTimer); rvTimer = setInterval(tick, 1000);
  return new Promise((resolve) => {
    d.returnValue = '';
    const done = () => { clearInterval(rvTimer); d.removeEventListener('close', done); resolve(d.returnValue === 'ok' && Date.now() < until); };
    d.addEventListener('close', done);
    d.showModal();
    $('#rv-cancel').focus(); // never start on the dangerous button
  });
}
// the same dialog for the app's own risky buttons (close a game, remove an account, sell valuable pieces)
function reviewConfirm(title, lines, okText) {
  return reviewAsk({ preview: { title, lines, okText, accounts: [] }, ttlMs: 10 * 60000, text: '' });
}
$('#review').addEventListener('cancel', () => { $('#review').returnValue = 'cancel'; }); // Esc: close, do nothing

// ---------- 01 monitor: signals (most important first) and the night so far ----------
const NEED = new Set(['disconnect', 'crash', 'login', 'human', 'death', 'staff', 'elsewhere', 'weightFull']);
const WARN = new Set(['idle', 'maintenance', 'reconnectLimit', 'weight']);
function signals() {
  const out = [];
  for (const a of (state && state.accounts) || []) {
    const nm = (a.summary && a.summary.name) || a.name; const no = acctNo(a.id);
    for (const k of a.alerts || []) {
      const lvl = NEED.has(k) ? 3 : WARN.has(k) || /^potion|^item/.test(k) ? 2 : 1;
      out.push({ id: a.id, lvl, title: `${nm}: ${(a.alertTexts || {})[k] || alertText(k)}`, sub: `บัญชี ${no} · ${acctStat(a)[0]}` });
    }
    if (!(a.alerts || []).length && ['reconnecting', 'disconnected', 'offline', 'crashed', 'maintenance'].includes(a.status)) out.push({ id: a.id, lvl: 2, title: `${nm} ${acctStat(a)[0]}`, sub: `บัญชี ${no}` });
    for (const x of a.screen || []) if (x.level === 'need' || x.level === 'warn') out.push({ id: a.id, lvl: x.level === 'need' ? 3 : 2, title: `${nm}: ${x.text}`, sub: `บัญชี ${no} · ผู้เฝ้าจอ` });
  }
  const seen = new Set();
  return out.filter((x) => { const k = `${x.id}|${x.title}`; if (seen.has(k)) return false; seen.add(k); return true; }).sort((x, y) => y.lvl - x.lvl);
}
function renderSignals() {
  const list = signals(); const need = list.filter((x) => x.lvl >= 2).length;
  const c = $('#sig-count'); c.textContent = need ? `${need} ต้องดู` : 'ปกติ'; c.className = `status ${need ? 'warn' : 'ok'}`;
  rebuild($('#signals'), JSON.stringify(list.map((x) => [x.id, x.lvl, x.title, x.sub])), () => (list.length ? list.slice(0, 12).map((x) => el('div', { class: `qitem l${x.lvl}` },
    el('span', { class: 'qsym', 'aria-hidden': 'true' }, x.lvl >= 3 ? '!' : x.lvl === 2 ? '▲' : 'i'),
    el('div', {}, el('b', {}, x.title), el('small', {}, x.sub),
      el('button', { class: 'link', onclick: () => acctPick(x.id) }, `ดูบัญชี ${acctNo(x.id)} `, svgIco('arrow'))))) : [el('div', { class: 'qitem l0' }, el('div', {}, el('b', {}, 'ไม่มีเรื่องต้องดู'), el('small', {}, 'ทุกบัญชีที่เปิดอยู่ปกติ')))]));
}
// ---------- 04 settings ----------
function renderSetup() {
  const accs = (state && state.accounts) || [];
  const tg = (state && state.settings && state.settings.telegram) || {};
  const themeSel = el('select', { id: 'theme-setup' }); fillTheme(themeSel);
  let startPage = 'last'; try { startPage = localStorage.getItem('studio-start') || 'last'; } catch { /* */ }
  const startSel = el('select', { id: 'start-page', onchange: (e) => { try { if (e.target.value === 'last') localStorage.removeItem('studio-start'); else localStorage.setItem('studio-start', e.target.value); } catch { /* */ } } },
    ...[['last', 'หน้าที่เปิดค้างไว้'], ['watch', 'บัญชี'], ['plan', 'แผนฟาร์ม']].map(([v, t]) => el('option', { value: v, ...(v === startPage ? { selected: '' } : {}) }, t)));
  const row = (label, ctl, hint) => el('div', { class: 'pairline' }, el('div', {}, el('label', { for: ctl.id }, label), hint ? el('small', {}, hint) : null), ctl);
  const go = (icon, name, hint, fn) => el('button', { class: 'tool-row', onclick: fn }, el('span', { class: 'tile' }, svgIco(icon)), el('span', {}, el('b', {}, name), el('small', {}, hint)), el('span', { class: 'go' }, svgIco('arrow')));
  const accRows = accs.map((a) => el('div', { class: 'pairline' }, el('div', {}, el('b', {}, `${acctNo(a.id)} · ${a.name}`), el('small', {}, acctStat(a)[0])),
    el('div', { class: 'btnrow' },
      el('button', { class: 'btn soft', onclick: (e) => renameInline(a, e.target) }, 'เปลี่ยนชื่อ'),
      a.status === 'closed' ? el('button', { class: 'btn soft', onclick: () => dash.invoke('open', a.id) }, 'เปิดเกม') : el('button', { class: 'btn soft', onclick: () => dash.invoke('show', a.id) }, 'เปิดหน้าต่างเกม'))));
  $('#setup-body').replaceChildren(
    el('div', {},
      el('section', { class: 'rsection' }, el('h2', {}, 'บัญชีและหน้าต่างเกม'), ...accRows,
        el('div', { class: 'btnrow' }, el('button', { class: 'btn', disabled: state && accs.length >= state.maxAccounts ? '' : null, onclick: async () => { const id = await dash.invoke('add'); if (id === false) showBanner('เพิ่มได้สูงสุด 10 บัญชี'); else { selected = id; render(); renderSetup(); } } }, '＋ เพิ่มบัญชี'),
          el('button', { class: 'btn soft', onclick: () => dash.invoke('toggle-all') }, 'ซ่อน/แสดงหน้าต่างเกมทั้งหมด'))),
      el('section', { class: 'rsection' }, el('h2', {}, 'การแจ้งเตือนและ Telegram'),
        el('p', { class: 'muted' }, `Telegram: ${tg.connected ? 'เชื่อมต่อแล้ว' : 'ยังไม่ได้เชื่อมต่อ'}${tg.notSaved && tg.connected ? ' · เครื่องนี้เข้ารหัส KEY ไม่ได้ จึงไม่บันทึกลงไฟล์ (ต้องใส่ใหม่เมื่อเปิดโปรแกรมใหม่)' : ''} · ไม่แสดง KEY ที่นี่`),
        go('chat', 'ตั้งค่าแจ้งเตือน', 'เลือกเหตุการณ์ เสียง และเวลาเงียบ', () => dash.invoke('open-settings', 'notify')),
        go('chat', 'Telegram', 'เชื่อมต่อ ทดสอบ และคำสั่งระยะไกล', () => dash.invoke('open-settings', 'telegram'))),
      el('section', { class: 'rsection' }, el('h2', {}, 'โปรแกรม อัปเดต และข้อมูล'),
        go('sliders', 'ทั่วไป', 'เปิดพร้อมเครื่อง กระเป๋า ขายขยะ และตัวเลือกเสริม', () => dash.invoke('open-settings', 'general')),
        go('up', 'เวอร์ชันและอัปเดต', `เวอร์ชันนี้ ${(state && state.update && state.update.current) || ''} · ดูว่ามีรุ่นใหม่ไหม`, () => dash.invoke('open-settings', 'about')),
        go('book', 'ข้อมูลในเครื่องและรายงานปัญหา', 'เปิดโฟลเดอร์ข้อมูล ส่งรายงานปัญหา (ไม่มี KEY ในรายงาน)', () => dash.invoke('open-settings', 'data')))),
    el('div', {},
      el('section', { class: 'rsection' }, el('h2', {}, 'เมื่อเปิดโปรแกรม'), row('ธีมแอป', themeSel, 'ตามระบบ = เปลี่ยนตามเครื่องเอง'), row('หน้าแรก', startSel)),
      el('section', { class: 'rsection danger-zone' }, el('h2', {}, 'ส่วนที่มีผลจริง'),
        el('p', { class: 'muted' }, 'ปุ่มในส่วนนี้เปลี่ยนข้อมูลจริง แต่ละอันบอกผลก่อนทำ'),
        go('alert', 'ล้างการล็อกอินของทุกบัญชี', 'ทุกบัญชีออกจากระบบเกม ต้องล็อกอินใหม่ · อยู่ในหน้าต่าง ตั้งค่า → ข้อมูล', () => dash.invoke('open-settings', 'data')),
        go('alert', 'ลบบัญชีออกจากรายการ', 'อยู่ใน เครื่องมือ → กระเป๋าและตัวละคร → ปุ่ม "ลบ" ของบัญชีนั้น (มีหน้าตรวจก่อนลบ)', () => goPage('tools', { tool: 'character' })))));
}

// rename in place (Electron has no prompt()): Enter saves, Esc leaves it as it was
function renameInline(a, btn) {
  const input = el('input', { value: a.name, maxlength: '40', 'aria-label': `ชื่อใหม่ของ ${a.name}` });
  const done = (save) => { if (save && input.value.trim() && input.value.trim() !== a.name) dash.invoke('rename', a.id, input.value.trim()); setTimeout(renderSetup, 50); };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') { e.stopPropagation(); done(false); } });
  input.addEventListener('blur', () => done(true));
  btn.replaceWith(input); input.focus(); input.select();
}

// ---------- theme pickers (top bar + settings: always the same value) ----------
function fillTheme(sel) {
  sel.replaceChildren(...bdTheme.OPTIONS.map(([v, t]) => el('option', { value: v }, t)));
  sel.value = bdTheme.get();
  sel.addEventListener('change', () => bdTheme.set(sel.value));
}
fillTheme($('#theme-top'));
bdTheme.onChange((v) => { for (const s of document.querySelectorAll('#theme-top, #theme-setup')) s.value = v; });

// ---------- render hook (dashboard.js render -> here) ----------
function studioRender() {
  if (ui.page === 'watch') { renderAccounts(); renderSignals(); }
  if (ui.page === 'plan') renderPlan();
  if (ui.page === 'setup' && !document.activeElement.closest('#setup-body')) renderSetup();
}
setInterval(() => { if (ui.page === 'plan' && !document.hidden && Date.now() - planAt > 9000) loadPlan(); }, 10000);

for (const b of document.querySelectorAll('#nav [data-page]')) b.addEventListener('click', () => goPage(b.dataset.page));
for (const b of document.querySelectorAll('[data-goto]')) b.addEventListener('click', () => goPage(b.dataset.goto));
renderTools();
goPage(ui.page, { focus: false });
