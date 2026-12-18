/* global dash, bdTheme */
// BinderDash Studio: the app shell. Four places on the top bar: 01 จอเฝ้าฟาร์ม · 02 สมุดบันทึก · 03 เครื่องมือ · 04 ตั้งค่า.
// Moving between them never sends anything to a game (navigation and game commands are separate buttons). The chosen account,
// the page, the open tool and the logbook's night are kept when going away and coming back (and the page across restarts).
// Loaded last: dashboard.js / screens.js / lab.js ... are in place.

const PAGES = ['watch', 'log', 'tools', 'setup'];
const ui = { page: 'watch', tool: null, night: 'last', nightsAgo: 0 };
try { const v = JSON.parse(localStorage.getItem('studio-ui') || '{}'); if (PAGES.includes(v.page)) ui.page = v.page; if (v.tool) ui.tool = v.tool; } catch { /* first run */ }
try { const st = localStorage.getItem('studio-start'); if (PAGES.includes(st)) ui.page = st; } catch { /* default */ }
const saveUi = () => { try { localStorage.setItem('studio-ui', JSON.stringify({ page: ui.page, tool: ui.tool })); } catch { /* private */ } };
const svgIco = (name) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'ico'); s.setAttribute('aria-hidden', 'true'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', `#i-${name}`); s.append(u); return s; };
const G = (n) => `${Math.round(n || 0).toLocaleString('en-US')} G`;
const NO_DATA = 'ไม่มีข้อมูล';
const hm = (min) => (min == null ? NO_DATA : min >= 60 ? `${Math.floor(min / 60)} ชม. ${min % 60} นาที` : `${min} นาที`);
const hhmm = (t) => new Date(t).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
const dayTime = (t) => new Date(t).toLocaleString('th-TH', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// ---------- navigation ----------
function goPage(id, opts = {}) {
  if (!PAGES.includes(id)) id = 'watch';
  ui.page = id; saveUi();
  for (const p of PAGES) {
    $(`#pg-${p}`).hidden = p !== id;
    const b = $(`#nav [data-page="${p}"]`); if (p === id) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  if (typeof screensShown === 'function') screensShown(id === 'watch');
  if (id === 'tools') showTool(opts.tool !== undefined ? opts.tool : ui.tool);
  if (id === 'log') loadLog();
  if (id === 'setup') renderSetup();
  if (id === 'watch') loadWatchMetrics();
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
  { key: 'lab', icon: 'lab', name: 'Build Lab', hint: 'หาชุดสกิลและการ์ดที่แรงที่สุด ด้วยตัวคำนวณดาเมจของเกม', open: () => openLab() },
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
  $('#rv-title').textContent = (v.title || 'ตรวจรายการ').replace(/^\W+\s*/u, '');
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
        el('tbody', {}, ...a.items.slice(0, 40).map((i) => el('tr', {}, el('td', {}, `${i.act ? `${ACT[i.act] || i.act} · ` : ''}${i.label}`), el('td', {}, i.loose ? `≤ ${num(i.qty)}` : num(i.qty)), el('td', {}, i.price ? `${num(i.price)} G${i.qty > 1 ? '/ชิ้น' : ''}` : '–'))))));
      if (a.items.length > 40) rows.push(el('p', { class: 'muted' }, `… อีก ${a.items.length - 40} รายการ`));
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
    const nm = (a.summary && a.summary.name) || a.name; const no = scrNo(a.id);
    for (const k of a.alerts || []) {
      const lvl = NEED.has(k) ? 3 : WARN.has(k) || /^potion|^item/.test(k) ? 2 : 1;
      out.push({ id: a.id, lvl, title: `${nm}: ${(a.alertTexts || {})[k] || alertText(k)}`, sub: `จอ ${no} · ${scrStat(a)[0]}` });
    }
    if (!(a.alerts || []).length && ['reconnecting', 'disconnected', 'offline', 'crashed', 'maintenance'].includes(a.status)) out.push({ id: a.id, lvl: 2, title: `${nm} ${scrStat(a)[0]}`, sub: `จอ ${no}` });
    for (const x of a.screen || []) if (x.level === 'need' || x.level === 'warn') out.push({ id: a.id, lvl: x.level === 'need' ? 3 : 2, title: `${nm}: ${x.text}`, sub: `จอ ${no} · ผู้เฝ้าจอ` });
    const age = scrAge(a.id);
    if (scrIds.includes(a.id) && a.status === 'online' && age != null && age > 10) out.push({ id: a.id, lvl: 1, title: `ภาพจากจอ ${no} ไม่มาใหม่ ${age} วินาที`, sub: `${nm} · ไม่ได้แปลว่าเกมหลุด` });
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
      el('button', { class: 'link', onclick: () => { setScrMode('single'); scrPick(x.id, true); } }, `ดูจอ ${scrNo(x.id)} `, svgIco('arrow'))))) : [el('div', { class: 'qitem l0' }, el('div', {}, el('b', {}, 'ไม่มีเรื่องต้องดู'), el('small', {}, 'ทุกบัญชีที่เปิดอยู่ปกติ')))]));
}
let watchNight = null; let watchNightAt = 0;
async function loadWatchMetrics() {
  if (Date.now() - watchNightAt < 55000 && watchNight) return;
  watchNightAt = Date.now();
  try { watchNight = await dash.invoke('overnight-summary', { which: 'tonight' }); } catch { watchNight = null; }
  render();
}
function renderWatchMetrics() {
  const accs = (state && state.accounts) || [];
  const on = accs.filter((a) => a.status === 'online').length;
  $('#m-online').textContent = `${on} / ${accs.length} บัญชี`;
  const n = watchNight;
  if (!n || n.state === 'notStarted') { $('#m-received').textContent = n ? `ยังไม่เริ่ม (${n.night.from})` : NO_DATA; $('#m-unsold').textContent = NO_DATA; return; }
  const rec = n.accounts.filter((a) => a.received); const uv = n.accounts.filter((a) => a.unsold != null);
  $('#m-received').textContent = rec.length ? G(rec.reduce((t, a) => t + a.received.net, 0)) : NO_DATA;
  $('#m-unsold').textContent = uv.length ? G(uv.reduce((t, a) => t + a.unsold, 0)) : NO_DATA;
}

// ---------- 02 logbook (read only): the night on one time axis for every account ----------
let logData = null;
async function loadLog(extra = {}) {
  const r = await dash.invoke('overnight-summary', { which: ui.night, nightsAgo: ui.nightsAgo, ...extra }).catch(() => null);
  logData = r; renderLog();
}
function renderLog() {
  const r = logData; const body = $('#log-body');
  for (const b of document.querySelectorAll('[data-night]')) b.setAttribute('aria-pressed', String(b.dataset.night === ui.night));
  $('#log-prev').hidden = ui.night !== 'last'; $('#log-next').hidden = ui.night !== 'last' || !ui.nightsAgo;
  if (!r) { body.replaceChildren(el('p', { class: 'muted' }, 'อ่านบันทึกไม่ได้')); return; }
  if (document.activeElement !== $('#log-from')) $('#log-from').value = r.night.from;
  if (document.activeElement !== $('#log-to')) $('#log-to').value = r.night.to;
  const which = r.which === 'tonight' ? (r.state === 'notStarted' ? 'คืนนี้ · ยังไม่เริ่ม' : 'คืนนี้ · กำลังบันทึก (ถึงตอนนี้)') : r.nightsAgo ? `ย้อนหลัง ${r.nightsAgo + 1} คืน` : 'เมื่อคืน';
  $('#log-sub').textContent = `${which} · ${dayTime(r.from)} ถึง ${dayTime(r.to)} (เวลาเครื่องนี้) · อ่านอย่างเดียว`;
  if (r.which === 'tonight' && r.state === 'notStarted') {
    body.replaceChildren(el('section', { class: 'rsection' }, el('h2', {}, 'ยังไม่มีข้อมูลคืนนี้'), el('p', { class: 'muted' }, `เริ่มบันทึกเวลา ${r.night.from} · ยังไม่แสดงยอดเป็น 0`)));
    return;
  }
  const A = r.accounts; const known = A.filter((a) => a.onlineMin != null);
  const sum = (f) => known.reduce((t, a) => t + f(a), 0);
  const rec = A.filter((a) => a.received);
  const uc = A.filter((a) => a.unconfirmed > 0);
  const uv = A.filter((a) => a.unsold != null);
  const metrics = el('div', { class: 'metricline' },
    el('div', {}, el('small', {}, `ออนไลน์รวมของ ${known.length} บัญชี (ผลรวมแต่ละบัญชี เฉพาะช่วงที่วัดได้)`), el('strong', {}, known.length ? hm(sum((a) => a.onlineMin)) : NO_DATA)),
    el('div', {}, el('small', {}, 'เงินที่ได้รับจริง (หักค่าลงตลาดแล้ว)'), el('strong', {}, rec.length ? G(rec.reduce((t, a) => t + a.received.net, 0)) : NO_DATA)),
    el('div', {}, el('small', {}, 'ยังยืนยันยอดไม่ได้ · ไม่นับเป็นรายได้'), el('strong', {}, uc.length ? G(uc.reduce((t, a) => t + a.unconfirmed, 0)) : rec.length ? '0 G' : NO_DATA)),
    el('div', {}, el('small', {}, 'ของที่ยังไม่ขาย · ราคา NPC ประมาณ'), el('strong', {}, uv.length ? G(uv.reduce((t, a) => t + a.unsold, 0)) : NO_DATA)));
  // the timeline: solid = online, the event colour = a real drop, hatched = not known (the app was closed), blank = not yet
  const span = r.to - r.from; const end = Math.min(r.to, Date.now());
  const pctOf = (t) => `${(((t - r.from) / span) * 100).toFixed(3)}%`;
  const bar = (a) => {
    const segs = []; let at = r.from;
    for (const [x, y, k] of a.segments || []) { if (x > at) segs.push([at, x, 'unknown']); segs.push([x, y, k]); at = y; }
    if (end > at) segs.push([at, end, 'unknown']);
    const desc = segs.filter((s) => s[2] !== 'on').map((s) => `${s[2] === 'drop' ? 'หลุด' : s[2] === 'off' ? 'ไม่ได้ออนไลน์' : 'ไม่ทราบ'} ${hhmm(s[0])}–${hhmm(s[1])}`).join(', ');
    const b = el('div', { class: 'tbar', role: 'img', 'aria-label': `${a.name}: ${a.onlineMin == null ? NO_DATA : `ออนไลน์ ${hm(a.onlineMin)}`}${desc ? ` · ${desc}` : ''}` });
    for (const [x, y, k] of segs) { const i = el('i', { class: `t-${k}`, title: `${hhmm(x)}–${hhmm(y)} ${k === 'on' ? 'ออนไลน์' : k === 'drop' ? 'หลุด' : k === 'off' ? 'ไม่ได้ออนไลน์' : 'ไม่ทราบ (แอปปิด)'}` }); i.style.left = pctOf(x); i.style.width = `${(((y - x) / span) * 100).toFixed(3)}%`; b.append(i); }
    return b;
  };
  const ticks = []; for (let t = r.from; t <= r.to; t += Math.max(3600000, Math.round(span / 6 / 3600000) * 3600000)) ticks.push(t);
  const axis = el('div', { class: 'taxis', 'aria-hidden': 'true' }, ...ticks.map((t) => { const s = el('span', {}, hhmm(t)); s.style.left = pctOf(t); return s; }));
  const tracks = el('div', { class: 'rails' }, ...A.map((a) => el('div', { class: 'track' }, el('b', { title: a.name }, a.name), bar(a))), el('div', { class: 'track' }, el('span', {}), axis));
  const legend = el('p', { class: 'legend' }, el('span', { class: 'lg on' }, 'ออนไลน์'), el('span', { class: 'lg drop' }, 'หลุดจริง'), el('span', { class: 'lg off' }, 'ไม่ได้ออนไลน์ (ปิด/กำลังโหลด)'), el('span', { class: 'lg unknown' }, 'ไม่ทราบ · แอปปิด'));
  // the same as words (to read without the picture), and the money per account
  const back = { user: 'ผู้ใช้สั่งโหลดใหม่', self: 'กลับมาเอง', notYet: 'ยังไม่กลับ', unknown: 'ไม่ทราบว่ากลับเมื่อไร (แอปปิด)' };
  const events = [];
  for (const a of A) for (const d of a.drops || []) events.push([d.at, `${a.name} หลุด · ${d.cause}`, `${back[d.back] || d.back}${d.backAt ? ` เวลา ${hhmm(d.backAt)}` : ''}${d.outMin != null ? ` · หลุด ${hm(d.outMin)}` : ''}`]);
  for (const a of A) if (a.missingMin > 0) events.push([Infinity, `${a.name} ไม่มีข้อมูล ${hm(a.missingMin)}`, 'แอปปิดหรือบัญชีไม่ได้เปิด · ยืนยันไม่ได้ว่าเกมหลุด']);
  events.sort((x, y) => x[0] - y[0]);
  const ledger = el('section', { class: 'rsection' }, el('h2', {}, 'เหตุการณ์สำคัญ'),
    ...(events.length ? events.map(([t, title, sub]) => el('div', { class: 'ledger' }, el('time', {}, t === Infinity ? '–' : hhmm(t)), el('div', {}, el('b', {}, title), el('p', { class: 'muted' }, sub)))) : [el('p', { class: 'muted' }, known.length ? 'ไม่มีการหลุดในช่วงนี้' : NO_DATA)]));
  const money = el('section', { class: 'rsection' }, el('h2', {}, 'แยกตามบัญชี'),
    el('table', { class: 'acct-table' }, el('thead', {}, el('tr', {}, ...['บัญชี', 'ออนไลน์', 'หลุด', 'ได้รับจริง', 'ยังยืนยันไม่ได้', 'ของยังไม่ขาย'].map((h) => el('th', { scope: 'col' }, h)))),
      el('tbody', {}, ...A.map((a) => el('tr', {}, el('th', { scope: 'row' }, a.name), el('td', {}, hm(a.onlineMin), a.missingMin > 0 && a.onlineMin != null ? el('small', { class: 'muted' }, ` (ไม่มีข้อมูล ${hm(a.missingMin)})`) : null),
        el('td', {}, a.drops == null ? NO_DATA : `${a.drops.length} ครั้ง`),
        el('td', {}, a.received ? G(a.received.net) : NO_DATA, a.received ? el('small', { class: 'muted' }, ` มอน ${G(a.received.kill)} · NPC ${G(a.received.npc)} · ย่อย ${G(a.received.salvage)} · ตลาด ${G(a.received.market)}${a.received.fee ? ` · ค่าลงตลาด −${G(a.received.fee)}` : ''}`) : null),
        el('td', {}, a.unconfirmed == null ? NO_DATA : G(a.unconfirmed)), el('td', {}, a.unsold == null ? NO_DATA : G(a.unsold)))))));
  body.replaceChildren(metrics, el('div', { class: 'report' }, el('section', { class: 'rsection' }, el('h2', {}, 'ภาพทั้งคืน'), el('p', { class: 'muted' }, 'ทุกบัญชีบนแกนเวลาเดียวกัน'), tracks, legend), ledger), money,
    el('p', { class: 'foot' }, 'นับเงินจากเหตุการณ์ที่เกิดจริง (มอน · ขาย NPC · ย่อย · รับเงินตลาดที่ตลาดยืนยัน) ไม่ใช้ยอด Gold คงเหลือ · ช่วงที่แอปปิดแสดง "ไม่มีข้อมูล" ไม่ใช่ 0'));
}
for (const b of document.querySelectorAll('[data-night]')) b.addEventListener('click', () => { ui.night = b.dataset.night; ui.nightsAgo = 0; loadLog(); });
$('#log-prev').addEventListener('click', () => { ui.nightsAgo = Math.min(13, ui.nightsAgo + 1); loadLog(); });
$('#log-next').addEventListener('click', () => { ui.nightsAgo = Math.max(0, ui.nightsAgo - 1); loadLog(); });
$('#log-apply').addEventListener('click', () => loadLog({ from: $('#log-from').value, to: $('#log-to').value }));

// ---------- 04 settings ----------
function renderSetup() {
  const accs = (state && state.accounts) || [];
  const tg = (state && state.settings && state.settings.telegram) || {};
  const themeSel = el('select', { id: 'theme-setup' }); fillTheme(themeSel);
  let startPage = 'last'; try { startPage = localStorage.getItem('studio-start') || 'last'; } catch { /* */ }
  const startSel = el('select', { id: 'start-page', onchange: (e) => { try { if (e.target.value === 'last') localStorage.removeItem('studio-start'); else localStorage.setItem('studio-start', e.target.value); } catch { /* */ } } },
    ...[['last', 'หน้าที่เปิดค้างไว้'], ['watch', 'จอเฝ้าฟาร์ม'], ['log', 'สมุดบันทึก']].map(([v, t]) => el('option', { value: v, ...(v === startPage ? { selected: '' } : {}) }, t)));
  const row = (label, ctl, hint) => el('div', { class: 'pairline' }, el('div', {}, el('label', { for: ctl.id }, label), hint ? el('small', {}, hint) : null), ctl);
  const go = (icon, name, hint, fn) => el('button', { class: 'tool-row', onclick: fn }, el('span', { class: 'tile' }, svgIco(icon)), el('span', {}, el('b', {}, name), el('small', {}, hint)), el('span', { class: 'go' }, svgIco('arrow')));
  const accRows = accs.map((a) => el('div', { class: 'pairline' }, el('div', {}, el('b', {}, `${scrNo(a.id)} · ${a.name}`), el('small', {}, scrStat(a)[0])),
    el('div', { class: 'btnrow' },
      el('button', { class: 'btn soft', onclick: (e) => renameInline(a, e.target) }, 'เปลี่ยนชื่อ'),
      a.status === 'closed' ? el('button', { class: 'btn soft', onclick: () => dash.invoke('open', a.id) }, 'เปิดเกม') : el('button', { class: 'btn soft', onclick: () => openScreens([a.id]) }, 'ดูจอ'))));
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
        go('sliders', 'ทั่วไป', 'เปิดพร้อมเครื่อง กระเป๋า ขาย/ย่อยอัตโนมัติ และตัวเลือกเสริม', () => dash.invoke('open-settings', 'general')),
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
  if (ui.page === 'watch') { renderSignals(); renderWatchMetrics(); }
  if (ui.page === 'setup' && !document.activeElement.closest('#setup-body')) renderSetup();
}
setInterval(() => { if (ui.page === 'watch') loadWatchMetrics(); }, 60000);

for (const b of document.querySelectorAll('#nav [data-page]')) b.addEventListener('click', () => goPage(b.dataset.page));
for (const b of document.querySelectorAll('[data-goto]')) b.addEventListener('click', () => goPage(b.dataset.goto));
renderTools();
goPage(ui.page, { focus: false });
