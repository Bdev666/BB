// 01 ภาพรวมฟาร์ม: every account at a glance from the state the main process already sends (nothing captures or streams a game).
// Loaded before dashboard.js: declarations only, initScreens() runs from there.
//   - one card per account: name, status, map, HP / SP, weight, alerts; a missing number says "ไม่มีข้อมูล"
//   - the card's main button follows the real window: closed -> เปิดเกม, visible -> ซ่อนหน้าต่างเกม, minimized / hidden -> แสดงหน้าต่างเกม
//   - looking, picking a card, switching page: nothing goes into a game. Show / hide only move the window; the game keeps running.

const scrStatus = { online: ['ออนไลน์', 'ok'], reconnecting: ['กำลังเชื่อมต่อใหม่', 'warn'], disconnected: ['หลุด', 'warn'], offline: ['โหลดเกมไม่ได้', 'warn'], maintenance: ['เกมปิดปรับปรุง', 'warn'], crashed: ['หน้าเกมหยุดทำงาน', 'warn'], closed: ['ปิดอยู่', 'off'], loading: ['กำลังโหลด', 'off'], lobby: ['ยังไม่เข้าเกม', 'off'], demo: ['ตัวอย่าง', 'off'] };
const scrStat = (a) => scrStatus[a && a.status] || ['ไม่ทราบสถานะ', 'off'];
const scrName = (a) => (a.summary && a.summary.name && a.summary.name !== a.name ? `${a.name} · ${a.summary.name}` : a.name);
const scrNo = (id) => { const i = ((state && state.accounts) || []).findIndex((a) => a.id === id); return i < 0 ? '–' : String(i + 1).padStart(2, '0'); };

// the window as the main process reports it: 'visible' | 'minimized' | 'hidden' | 'closed' (older states: from `hidden`)
const winState = (a) => a.windowState || (a.status === 'closed' || a.status === 'demo' ? 'closed' : a.hidden ? 'hidden' : 'visible');
const WIN_TEXT = { visible: ['หน้าต่างแสดงอยู่', 'ok'], minimized: ['หน้าต่างย่ออยู่', 'warn'], hidden: ['หน้าต่างซ่อนอยู่', 'off'], closed: ['ยังไม่เปิดเกม', 'off'] };
// what the main button does for this window state (pure: tools/overview.test.js checks it)
function winAction(ws) {
  if (ws === 'visible') return { cmd: 'hide', label: 'ซ่อนหน้าต่างเกม' };
  if (ws === 'closed') return { cmd: 'open', label: 'เปิดเกม' };
  return { cmd: 'show', label: 'แสดงหน้าต่างเกม' };
}
// the group buttons work on windows that exist: show = any hidden / minimized, hide = any visible
function winGroup(accounts) {
  const st = (accounts || []).map(winState).filter((w) => w !== 'closed');
  return { showAll: st.some((w) => w !== 'visible'), hideAll: st.some((w) => w === 'visible') };
}
if (typeof module !== 'undefined') module.exports = { winState, winAction, winGroup };

// one command at a time: a click locks every overview button until the main process reports a new window state (or 6 s pass),
// so a stale card cannot fire the old command twice and the group buttons cannot collide with the per-account ones
const ovBusy = new Map(); // id (null = group) -> { sig, timer }
const ovSig = (id) => {
  const accs = (state && state.accounts) || [];
  return (id == null ? accs : accs.filter((a) => a.id === id)).map((a) => `${a.id}:${winState(a)}:${a.status}`).join('|');
};
function ovRelease(id) { const b = ovBusy.get(id); if (b) { clearTimeout(b.timer); ovBusy.delete(id); } }
function ovSettle() { for (const [id, b] of [...ovBusy]) if (ovSig(id) !== b.sig) ovRelease(id); }
async function ovRun(id, cmd) {
  if (ovBusy.size) return;
  ovBusy.set(id, { sig: ovSig(id), timer: setTimeout(() => { ovRelease(id); renderOverview(); }, 6000) });
  renderOverview();
  try {
    const r = await (id == null ? dash.invoke(cmd) : dash.invoke(cmd, id));
    if (r && r.warnFreeLimit) showBanner('เปิดเกิน 3 ตัวแล้ว: ตรวจกฎของเกมเรื่องจำนวนตัวละครต่อ IP ด้วย');
    if (r && r.ok === false) { ovRelease(id); showBanner(r.error || 'เปลี่ยนสถานะหน้าต่างเกมไม่ได้ ลองอีกครั้ง'); renderOverview(); }
    return r;
  } catch {
    ovRelease(id);
    showBanner('เปลี่ยนสถานะหน้าต่างเกมไม่ได้ ลองอีกครั้ง');
    renderOverview();
  }
}
// "ดูจอ" from anywhere: that account's game window (opened when closed, else shown and focused)
function openScreens(ids) {
  const id = ids && ids[0]; if (id == null) return;
  const a = (((state && state.accounts) || []).find((x) => x.id === id));
  selectAccount(id);
  if (a) ovRun(id, winAction(winState(a)).cmd === 'hide' ? 'show' : winAction(winState(a)).cmd);
}
// pick a card from anywhere (a signal, the setup page): the account is chosen and its card comes into view; nothing goes into the game
function scrPick(id, focus) {
  if (id !== selected) selectAccount(id);
  renderOverview();
  const c = document.querySelector(`#ov-grid [data-id="${id}"]`); if (c) { c.scrollIntoView({ block: 'nearest' }); if (focus) c.focus(); }
}

function renderOverview() {
  if (!state) return;
  const grid = $('#ov-grid'); if (!grid) return;
  ovSettle();
  const accs = state.accounts || [];
  const g = winGroup(accs);
  $('#ov-show-all').disabled = ovBusy.size > 0 || !g.showAll;
  $('#ov-hide-all').disabled = ovBusy.size > 0 || !g.hideAll;
  if (!accs.length) { grid.replaceChildren(el('p', { class: 'ov-empty' }, 'ยังไม่มีบัญชี เพิ่มบัญชีได้ที่หน้าตั้งค่า')); return; }
  const cards = accs.map((a) => {
    const s = a.summary || {}; const ws = winState(a); const act = winAction(ws); const st = scrStat(a);
    let card = grid.querySelector(`[data-id="${a.id}"]`);
    if (!card) {
      card = el('article', { class: 'ov-card', 'data-id': String(a.id), tabindex: '-1' },
        el('header', {}, el('b', { class: 'ov-name' }), el('span', { class: 'status ov-st' })),
        el('p', { class: 'ov-sub' }),
        el('div', { class: 'ov-bars' }, el('div', { class: 'ov-bar hp' }, el('i', {})), el('div', { class: 'ov-bar sp' }, el('i', {}))),
        el('dl', { class: 'ov-facts' }, el('div', {}, el('dt', {}, 'HP'), el('dd', { class: 'f-hp' })), el('div', {}, el('dt', {}, 'SP'), el('dd', { class: 'f-sp' })), el('div', {}, el('dt', {}, 'น้ำหนัก'), el('dd', { class: 'f-w' })), el('div', {}, el('dt', {}, 'หน้าต่าง'), el('dd', { class: 'f-win' }))),
        el('ul', { class: 'ov-alerts' }),
        el('div', { class: 'ov-actions' },
          el('button', { class: 'btn ov-main' }), el('button', { class: 'btn soft ov-more' }, 'รายละเอียด')));
      card.addEventListener('click', (e) => { if (!e.target.closest('button') && a.id !== selected) selectAccount(a.id); });
      card.querySelector('.ov-more').addEventListener('click', () => { selectAccount(a.id); goPage('tools', { tool: 'character' }); });
      card.querySelector('.ov-main').addEventListener('click', () => { const cur = (state.accounts || []).find((x) => x.id === a.id); if (cur) ovRun(a.id, winAction(winState(cur)).cmd); });
    }
    const set = (sel, t) => { const n = card.querySelector(sel); if (n.textContent !== t) n.textContent = t; };
    const val = (v, f) => (typeof v === 'number' && Number.isFinite(v) ? f(v) : NO_DATA);
    set('.ov-name', `${scrNo(a.id)} · ${scrName(a)}`);
    set('.ov-st', st[0]); card.querySelector('.ov-st').className = `status ov-st ${st[1] === 'ok' ? 'ok' : st[1] === 'warn' ? 'warn' : ''}`;
    set('.ov-sub', [s.level != null ? `Lv.${s.level}` : '', `แมพ ${s.map ? mapLabel(s.map) : NO_DATA}`, s.dead ? '☠ ตาย' : s.auto ? 'AUTO ทำงาน' : a.status === 'online' ? 'AUTO หยุด' : ''].filter(Boolean).join(' · '));
    const cur = (v, m) => (typeof v === 'number' && Number.isFinite(v) && typeof m === 'number' && m > 0 ? `${num(v)} / ${num(m)}` : NO_DATA);
    set('.f-hp', cur(s.hp, s.maxHp));
    set('.f-sp', cur(s.sp, s.maxSp));
    set('.f-w', val(s.weightPct, (v) => `${Math.round(v)}%`));
    set('.f-win', WIN_TEXT[ws][0]);
    card.querySelector('.ov-bar.hp i').style.width = pct(s.hp, s.maxHp) + '%';
    card.querySelector('.ov-bar.sp i').style.width = pct(s.sp, s.maxSp) + '%';
    const al = (a.alerts || []).map((k) => (a.alertTexts || {})[k] || (typeof alertText === 'function' ? alertText(k) : k));
    const ul = card.querySelector('.ov-alerts'); const key = al.join('|');
    if (ul.dataset.k !== key) { ul.dataset.k = key; ul.replaceChildren(...al.slice(0, 4).map((t) => el('li', {}, t))); ul.hidden = !al.length; }
    const main = card.querySelector('.ov-main'); main.textContent = act.label; main.dataset.cmd = act.cmd; main.disabled = ovBusy.size > 0;
    main.classList.toggle('primary', ws !== 'visible');
    card.classList.toggle('picked', a.id === selected); card.classList.toggle('alert', al.length > 0 || !!s.dead);
    return card;
  });
  if (cards.length !== grid.children.length || cards.some((c, i) => grid.children[i] !== c)) grid.replaceChildren(...cards);
}

function initScreens() {
  $('#ov-show-all').addEventListener('click', () => ovRun(null, 'show-all'));
  $('#ov-hide-all').addEventListener('click', () => ovRun(null, 'hide-all'));
}
