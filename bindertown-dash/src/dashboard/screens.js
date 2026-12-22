// 01 จอเฝ้าฟาร์ม: the game screens inside the Dashboard (features/screens.js streams the pictures). Loaded before dashboard.js:
// declarations only, initScreens() runs from there.
//   - one stream per shown screen, at most 3 at once (the same limit as before); the filmstrip below lists every account but streams
//     nothing (status + how old its last picture is), so more accounts never cost more video
//   - "จอเดียว" / "จอรวม" only change which ids are streamed: switching never opens a game or a session again
//   - looking, picking an account, scrolling the strip: nothing goes into the game. Input goes only to the screen the player armed with
//     "เล่นจอนี้" (outlined, labelled); Esc, another account or another page disarms it
//   - a picture older than a few seconds is labelled as the last picture, not live

const SCR_MAX = 3;
let scrOn = false; let scrLive = false; let scrIds = []; let scrMode = 'single'; let scrControl = null;
const scrLast = new Map(); // id -> when its last picture came
const scrStatus = { online: ['ออนไลน์', 'ok'], reconnecting: ['กำลังเชื่อมต่อใหม่', 'warn'], disconnected: ['หลุด', 'warn'], offline: ['โหลดเกมไม่ได้', 'warn'], maintenance: ['เกมปิดปรับปรุง', 'warn'], crashed: ['หน้าเกมหยุดทำงาน', 'warn'], closed: ['ปิดอยู่', 'off'], loading: ['กำลังโหลด', 'off'], lobby: ['ยังไม่เข้าเกม', 'off'], demo: ['ตัวอย่าง', 'off'] };
const scrStat = (a) => scrStatus[a && a.status] || ['ไม่ทราบสถานะ', 'off'];
const scrOpen = () => ((state && state.accounts) || []).filter((a) => a.status !== 'closed' && a.status !== 'demo');
const scrName = (a) => (a.summary && a.summary.name && a.summary.name !== a.name ? `${a.name} · ${a.summary.name}` : a.name);
const scrNo = (id) => { const i = ((state && state.accounts) || []).findIndex((a) => a.id === id); return i < 0 ? '–' : String(i + 1).padStart(2, '0'); };
function scrAge(id) {
  const t = scrLast.get(id); if (!t) return null;
  return Math.max(0, Math.round((Date.now() - t) / 1000));
}
function scrAgeText(id, a) {
  const s = scrAge(id);
  if (s == null) return a && a.status === 'closed' ? 'ไม่มีภาพ · เกมปิดอยู่' : 'ยังไม่มีภาพ';
  if (s <= 3 && scrIds.includes(id) && a && a.status === 'online') return 'ภาพสด';
  return `ภาพล่าสุด ${s < 60 ? `${s} วินาที` : s < 3600 ? `${Math.round(s / 60)} นาที` : `${Math.round(s / 3600)} ชม.`}ที่แล้ว`;
}
function scrSend() { dash.invoke('screens', scrOn && scrLive && !document.hidden ? scrIds : []); }
function scrWant() {
  if (!scrLive) return [];
  const open = scrOpen().map((a) => a.id);
  if (scrMode === 'single') return open.includes(selected) ? [selected] : [];
  return [selected, ...open.filter((x) => x !== selected)].filter((x) => open.includes(x)).slice(0, SCR_MAX);
}
function scrSync() {
  const want = scrWant();
  const changed = want.join(',') !== scrIds.join(',');
  if (changed) { scrIds = want; scrSend(); }
  if (scrControl != null && (!scrIds.includes(scrControl) || scrControl !== selected)) scrControl = null;
  return changed;
}

// the page shows / hides (studio.js): streams only while it is on screen
function screensShown(on) {
  scrOn = on;
  if (!on) { scrLive = false; scrControl = null; }
  if (!scrSync()) scrSend();
  renderScreens();
}
// "📺 ดูจอ" from anywhere: the monitor, that account, one screen
function openScreens(ids) {
  if (ids && ids.length) { selected = ids[0]; detail = null; if (typeof refreshDetail === 'function') refreshDetail(); }
  scrLive = true;
  scrMode = 'single';
  if (typeof goPage === 'function') goPage('watch'); else screensShown(true);
  renderScreens();
}
function closeScreens() { if (typeof goPage === 'function') goPage('tools'); }
function toggleScreenPreviews() {
  scrLive = !scrLive;
  scrControl = null;
  scrSync();
  renderScreens();
}
function setScrMode(m) { scrMode = m; scrControl = null; scrSync(); renderScreens(); }
function scrPick(id, focus) {
  if (id !== selected) { selectAccount(id); }
  scrControl = null; scrSync(); renderScreens();
  if (focus) { const b = document.querySelector(`#film [data-id="${id}"]`); if (b) b.focus(); }
}

function renderScreens() {
  if (!state) return;
  scrSync();
  const accs = state.accounts || [];
  const a = accs.find((x) => x.id === selected);
  // the strip: every account (any number), none of them streams
  const film = $('#film');
  rebuild(film, JSON.stringify([selected, accs.map((x) => [x.id, scrName(x), x.status, (x.alerts || []).length])]), () => (accs.length ? accs.map((x) => {
    const [st, cl] = scrStat(x);
    return el('button', { 'data-id': String(x.id), 'aria-pressed': String(x.id === selected), class: `fs-${cl}`, title: `${scrName(x)} · ${st}` },
      el('strong', { 'aria-hidden': 'true' }, scrNo(x.id)),
      el('span', {}, el('b', {}, scrName(x)), el('small', {}, el('span', { class: 'sym', 'aria-hidden': 'true' }, cl === 'ok' ? '●' : cl === 'warn' ? '▲' : '○'), ` ${st}`, (x.alerts || []).length ? ` · ${(x.alerts || []).length} เรื่อง` : ''), el('small', { class: 'fs-age' }, '')));
  }) : [el('p', { class: 'film-empty' }, 'ยังไม่มีบัญชี · เพิ่มได้ที่ ตั้งค่า → บัญชีและหน้าต่างเกม')]));
  // the viewer's head: the chosen account
  const [st, cl] = scrStat(a);
  $('#v-num').textContent = a ? `จอ ${scrNo(a.id)}` : 'จอ –';
  $('#v-name').textContent = a ? scrName(a) : 'ยังไม่ได้เลือกบัญชี';
  const vs = $('#v-status'); vs.textContent = a ? st : '–'; vs.className = `status ${cl}`;
  const canPlay = !!(a && scrIds.includes(a.id) && a.status === 'online');
  const ctl = $('#v-control'); ctl.disabled = !canPlay; ctl.setAttribute('aria-pressed', String(scrControl === selected));
  ctl.querySelector('span').textContent = scrControl === selected ? 'กำลังรับคีย์บอร์ด · Esc หยุด' : 'เล่นจอนี้';
  const live = $('#v-live');
  live.setAttribute('aria-pressed', String(scrLive));
  live.textContent = scrLive ? 'ปิดภาพเกม' : 'เปิดภาพเกม';
  $('#v-window').disabled = !(a && a.status !== 'closed' && a.status !== 'demo');
  $('#v-single').setAttribute('aria-pressed', String(scrMode === 'single')); $('#v-grid').setAttribute('aria-pressed', String(scrMode === 'grid'));
  // the screens
  const grid = $('#scr-grid');
  grid.className = 'scr-grid n' + Math.max(1, scrIds.length);
  rebuild(grid, `${scrIds.join(',')}|${a ? a.status : ''}|${scrMode}|${scrLive}`, () => (scrIds.length ? scrIds.map(scrTile) : [scrEmpty(a)]));
  for (const id of scrIds) {
    const x = accs.find((y) => y.id === id); const tile = grid.querySelector(`.scr-tile[data-id="${id}"]`); if (!x || !tile) continue;
    const s = x.summary || {}; const [st2, cl2] = scrStat(x);
    tile.querySelector('.scr-name').textContent = scrName(x);
    tile.querySelector('.scr-sub').textContent = [s.level != null ? `Lv.${s.level}` : '', s.map ? mapLabel(s.map) : '', s.auto ? 'AUTO' : '', st2].filter(Boolean).join(' · ');
    tile.classList.toggle('picked', id === selected && scrIds.length > 1);
    tile.classList.toggle('armed', scrControl === id);
    tile.querySelector('.scr-dot').className = `scr-dot ${cl2}`;
    tile.querySelector('.scr-armed').hidden = scrControl !== id;
  }
  renderScreenAges();
}
function renderScreenAges() {
  if (!state) return;
  const accounts = new Map((state.accounts || []).map((account) => [account.id, account]));
  const current = accounts.get(selected);
  $('#v-age').textContent = !scrLive ? 'ปิดภาพเกม' : current ? scrAgeText(current.id, current) : '';
  for (const button of $('#film').querySelectorAll('button[data-id]')) {
    const id = Number(button.dataset.id);
    button.querySelector('.fs-age').textContent = scrAgeText(id, accounts.get(id));
  }
  const grid = $('#scr-grid');
  for (const id of scrIds) {
    const account = accounts.get(id);
    const tile = grid.querySelector(`.scr-tile[data-id="${id}"]`);
    if (!account || !tile) continue;
    const age = scrAge(id);
    const stale = account.status !== 'online' ? (age == null ? '' : 'ภาพล่าสุดก่อนหลุด · ไม่ใช่ภาพสด') : age != null && age > 5 ? `ภาพค้าง ${age} วินาที · ไม่ใช่ภาพสด` : '';
    const tag = tile.querySelector('.scr-stale');
    tag.textContent = stale;
    tag.hidden = !stale;
    tile.classList.toggle('stale', !!stale);
  }
}
function scrEmpty(a) {
  if (!a) return el('div', { class: 'scr-empty' }, el('b', {}, 'ยังไม่ได้เลือกบัญชี'), el('span', {}, 'เลือกจากแถบด้านล่าง'));
  if (a.status === 'closed' || a.status === 'demo') {
    return el('div', { class: 'scr-empty' }, el('b', {}, `${scrName(a)} ปิดอยู่`), el('span', {}, 'ยังไม่มีภาพจากบัญชีนี้'),
      el('button', { class: 'btn', onclick: async () => { const r = await dash.invoke('open', a.id); if (r && r.warnFreeLimit) showBanner('เปิดเกิน 3 ตัวแล้ว: ตรวจกฎของเกมเรื่องจำนวนตัวละครต่อ IP ด้วย'); } }, 'เปิดเกมบัญชีนี้'));
  }
  if (!scrLive) return el('div', { class: 'scr-empty' }, el('b', {}, 'ปิดภาพเกม'));
  return el('div', { class: 'scr-empty' }, el('b', {}, scrStat(a)[0]), el('span', {}, 'ยังไม่มีภาพ'));
}

function scrTile(id) {
  const img = el('canvas', { class: 'scr-img', 'aria-hidden': 'true' }); // frames are decoded off the page thread (createImageBitmap) and drawn here
  const view = el('div', { class: 'scr-view', tabindex: '-1', role: 'img', 'aria-label': 'ภาพจากเกม' }, img, el('div', { class: 'scr-wait' }, 'กำลังโหลดภาพ…'),
    el('div', { class: 'scr-stale', hidden: '' }), el('div', { class: 'scr-armed', hidden: '' }, 'จอนี้รับเมาส์และคีย์บอร์ด · Esc หยุด'));
  const tile = el('div', { class: 'scr-tile', 'data-id': String(id) },
    el('div', { class: 'scr-bar' }, el('span', { class: 'scr-dot' }), el('b', { class: 'scr-name' }), el('small', { class: 'scr-sub' })),
    view);
  // where on the game a point of the picture is (the picture keeps its shape inside the box)
  const at = (e) => {
    const r = img.getBoundingClientRect(); const nw = Number(img.dataset.w) || img.width; const nh = Number(img.dataset.h) || img.height;
    if (!nw || !nh) return null;
    const k = Math.min(r.width / nw, r.height / nh); const dw = nw * k; const dh = nh * k;
    const x = (e.clientX - r.left - (r.width - dw) / 2) / dw; const y = (e.clientY - r.top - (r.height - dh) / 2) / dh;
    return x < 0 || y < 0 || x > 1 || y > 1 ? null : { x, y };
  };
  const armed = () => scrOn && scrControl === id;
  const send = (ev) => { if (armed()) dash.invoke('screen-input', id, ev); };
  let lastMove = 0;
  // not armed: a click only picks this screen (nothing reaches the game)
  view.addEventListener('mousedown', (e) => { if (!armed()) { if (id !== selected) scrPick(id); return; } e.preventDefault(); view.focus(); const p = at(e); if (p) send({ type: 'mouseDown', ...p, button: e.button }); });
  view.addEventListener('mouseup', (e) => { if (!armed()) return; const p = at(e); if (p) send({ type: 'mouseUp', ...p, button: e.button }); });
  view.addEventListener('mousemove', (e) => { if (!armed()) return; const now = Date.now(); if (now - lastMove < (e.buttons ? 30 : 80)) return; lastMove = now; const p = at(e); if (p) send({ type: 'mouseMove', ...p }); });
  view.addEventListener('wheel', (e) => { if (!armed()) return; e.preventDefault(); const p = at(e); if (p) send({ type: 'mouseWheel', ...p, dx: e.deltaX, dy: e.deltaY }); }, { passive: false });
  view.addEventListener('contextmenu', (e) => { if (armed()) e.preventDefault(); });
  return tile;
}

// keys go to the armed screen only; Esc never goes to the game: it disarms
const SCR_KEYS = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Control: 'Control', Meta: 'Meta' };
// what a key does while a screen is armed: 'review' (a dialog is open: the dialog gets it), 'disarm' (Esc), 'ui' (Tab, typing in a field,
// or focus is not inside the armed screen: the app keeps it) or 'game'. Pure, so tools/screens-input.test.js can check it.
function scrKeyRoute(k) {
  if (!k.armed) return 'none';
  if (k.reviewOpen || k.modalOpen) return 'review';
  if (k.key === 'Escape') return 'disarm';
  if (k.key === 'Tab' || k.field || !k.inArmed) return 'ui';
  return 'game';
}
function scrKey(e) {
  const armed = scrOn && scrControl != null && scrIds.includes(scrControl);
  const tile = armed && document.querySelector(`.scr-tile[data-id="${scrControl}"]`);
  const route = scrKeyRoute({ armed, key: e.key, reviewOpen: !!$('#review').open, modalOpen: !$('#modal').hidden,
    field: !!(e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)), inArmed: !!(tile && tile.contains(document.activeElement)) });
  if (route === 'disarm') { if (e.type === 'keydown') { scrControl = null; renderScreens(); } e.preventDefault(); e.stopImmediatePropagation(); return; }
  if (route !== 'game') return;
  const key = SCR_KEYS[e.key] || e.key; if (!key || key === 'Unidentified' || key === 'Dead') return;
  e.preventDefault(); e.stopImmediatePropagation();
  dash.invoke('screen-input', scrControl, { type: e.type === 'keydown' ? 'keyDown' : 'keyUp', key, shift: e.shiftKey, control: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
}
if (typeof module !== 'undefined') module.exports = { scrKeyRoute };

function initScreens() {
  dash.onFrame((f) => {
    if (!scrOn || !scrLive || document.hidden) return;
    const cv = document.querySelector(`.scr-tile[data-id="${f.id}"] .scr-img`); if (!cv || cv.dataset.busy === '1') return; // still drawing the last one: skip
    cv.dataset.busy = '1';
    createImageBitmap(new Blob([f.jpg], { type: 'image/jpeg' })).then((bmp) => {
      try {
        if (!scrOn || !scrLive || document.hidden || !cv.isConnected) return;
        if (cv.width !== bmp.width || cv.height !== bmp.height) { cv.width = bmp.width; cv.height = bmp.height; }
        cv.getContext('2d').drawImage(bmp, 0, 0);
      } finally { bmp.close(); }
      scrLast.set(f.id, Date.now());
      cv.dataset.w = f.w; cv.dataset.h = f.h;
      const wait = cv.parentNode.querySelector('.scr-wait'); if (wait) wait.hidden = true;
    }).catch(() => {}).finally(() => { cv.dataset.busy = ''; });
  });
  $('#v-single').addEventListener('click', () => setScrMode('single'));
  $('#v-grid').addEventListener('click', () => setScrMode('grid'));
  $('#v-live').addEventListener('click', toggleScreenPreviews);
  $('#v-control').addEventListener('click', () => {
    scrControl = scrControl === selected ? null : selected; renderScreens();
    const v = scrControl != null && document.querySelector(`.scr-tile[data-id="${scrControl}"] .scr-view`); if (v) v.focus(); // keys reach the game only while focus is in this screen
  });
  $('#v-window').addEventListener('click', () => { if (selected != null) dash.invoke('show', selected); });
  // the strip: a click picks (nothing goes to the game); arrows move along it
  $('#film').addEventListener('click', (e) => { const b = e.target.closest('button[data-id]'); if (b) scrPick(Number(b.dataset.id)); });
  $('#film').addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const bs = [...$('#film').querySelectorAll('button[data-id]')]; const i = bs.indexOf(document.activeElement); if (i < 0) return;
    const n = bs[(i + (e.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length]; e.preventDefault(); scrPick(Number(n.dataset.id), true);
  });
  document.addEventListener('keydown', scrKey, true); document.addEventListener('keyup', scrKey, true);
  document.addEventListener('visibilitychange', scrSend);
  setInterval(() => { if (scrOn && !document.hidden) renderScreenAges(); }, 1000);
}
