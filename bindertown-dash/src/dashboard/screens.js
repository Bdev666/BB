// 📺 the game screens inside the Dashboard: up to 3 characters at once, playable by mouse and keyboard (features/screens.js sends the
// pictures and takes the input back into the game). Loaded before dashboard.js: declarations only, initScreens() runs from there.

const SCR_MAX = 3;
let scrOn = false; let scrIds = []; let scrActive = null;

const scrOpen = () => ((state && state.accounts) || []).filter((a) => a.status !== 'closed' && a.status !== 'demo');
function scrSend() { dash.invoke('screens', scrOn && !document.hidden ? scrIds : []); }

function openScreens(ids) {
  scrOn = true;
  const open = scrOpen().map((a) => a.id);
  if (ids && ids.length) scrIds = ids.filter((x) => open.includes(x)).slice(0, SCR_MAX);
  if (!scrIds.length) scrIds = open.slice(0, SCR_MAX);
  $('#screens').hidden = false; document.body.classList.add('screens-view'); $('#screens-btn').classList.add('on');
  renderScreens(); scrSend();
}
function closeScreens() {
  scrOn = false; scrActive = null;
  $('#screens').hidden = true; document.body.classList.remove('screens-view'); $('#screens-btn').classList.remove('on');
  scrSend();
  $('#scr-grid').dataset.key = '';
  render(); refreshDetail(); // the character page catches up
}
function scrToggle(id) {
  if (scrIds.includes(id)) scrIds = scrIds.filter((x) => x !== id);
  else { scrIds = [...scrIds, id]; if (scrIds.length > SCR_MAX) scrIds = scrIds.slice(-SCR_MAX); }
  renderScreens(); scrSend();
}

function renderScreens() {
  if (!scrOn) return;
  const open = scrOpen(); const ids = open.map((a) => a.id);
  const before = scrIds.join(','); scrIds = scrIds.filter((x) => ids.includes(x)); if (scrIds.join(',') !== before) scrSend();
  const nameOf = (a) => (a.summary && a.summary.name) || a.name;
  rebuild($('#scr-pick'), JSON.stringify([open.map((a) => [a.id, nameOf(a)]), scrIds]), () => (open.length
    ? open.map((a) => el('button', { class: 'chip' + (scrIds.includes(a.id) ? ' on' : ''), title: scrIds.includes(a.id) ? 'เอาจอนี้ออก' : `เพิ่มจอนี้ (สูงสุด ${SCR_MAX} จอ)`, onclick: () => scrToggle(a.id) }, nameOf(a)))
    : [el('span', { class: 'hint' }, 'ยังไม่มีบัญชีที่เปิดเกมอยู่ · เปิดเกมได้ที่การ์ดตัวละคร')]));
  const grid = $('#scr-grid');
  grid.className = 'scr-grid n' + Math.max(1, scrIds.length);
  rebuild(grid, scrIds.join(','), () => (scrIds.length ? scrIds.map(scrTile) : [el('div', { class: 'empty scr-empty' }, 'เลือกตัวละครด้านบนเพื่อดูจอ (ได้พร้อมกัน 3 จอ)')]));
  for (const id of scrIds) {
    const a = open.find((x) => x.id === id); const tile = grid.querySelector(`.scr-tile[data-id="${id}"]`); if (!a || !tile) continue;
    const s = a.summary || {};
    tile.querySelector('.scr-name').textContent = nameOf(a);
    tile.querySelector('.scr-sub').textContent = [s.level != null ? `Lv.${s.level}` : '', s.map ? mapLabel(s.map) : '', s.auto ? 'AUTO' : '', s.maxHp ? `HP ${Math.round(pct(s.hp, s.maxHp))}%` : '', a.status !== 'online' ? (STATUS_TEXT[a.status] || a.status) : ''].filter(Boolean).join(' · ');
    tile.classList.toggle('active', scrActive === id);
    tile.querySelector('.scr-solo').textContent = scrIds.length > 1 ? '⤢ จอเดียว' : '⊞ หลายจอ';
  }
}

function scrTile(id) {
  const img = el('canvas', { class: 'scr-img' }); // frames are decoded off the page thread (createImageBitmap) and drawn here
  const view = el('div', { class: 'scr-view' }, img, el('div', { class: 'scr-wait' }, 'กำลังโหลดภาพ…'));
  const tile = el('div', { class: 'scr-tile', 'data-id': String(id) },
    el('div', { class: 'scr-bar' },
      el('span', { class: 'dot online' }), el('b', { class: 'scr-name' }), el('small', { class: 'scr-sub' }),
      el('button', { class: 'tiny scr-solo', onclick: () => { if (scrIds.length > 1) { scrIds = [id]; } else { scrIds = [id, ...scrOpen().map((a) => a.id).filter((x) => x !== id)].slice(0, SCR_MAX); } renderScreens(); scrSend(); } }),
      el('button', { class: 'tiny', title: 'ดูการ์ดตัวละครนี้', onclick: () => { selectAccount(id); closeScreens(); } }, '👤'),
      el('button', { class: 'tiny', title: 'เปิดเป็นหน้าต่างแยก (แบบเดิม)', onclick: () => dash.invoke('show', id) }, '⧉')),
    view);
  // where on the game a point of the picture is (the picture keeps its shape inside the box)
  const at = (e) => {
    const r = img.getBoundingClientRect(); const nw = Number(img.dataset.w) || img.width; const nh = Number(img.dataset.h) || img.height;
    if (!nw || !nh) return null;
    const k = Math.min(r.width / nw, r.height / nh); const dw = nw * k; const dh = nh * k;
    const x = (e.clientX - r.left - (r.width - dw) / 2) / dw; const y = (e.clientY - r.top - (r.height - dh) / 2) / dh;
    return x < 0 || y < 0 || x > 1 || y > 1 ? null : { x, y };
  };
  const send = (ev) => dash.invoke('screen-input', id, ev);
  let lastMove = 0;
  view.addEventListener('mousedown', (e) => { e.preventDefault(); scrActive = id; renderScreens(); const p = at(e); if (p) send({ type: 'mouseDown', ...p, button: e.button }); });
  view.addEventListener('mouseup', (e) => { const p = at(e); if (p) send({ type: 'mouseUp', ...p, button: e.button }); });
  view.addEventListener('mousemove', (e) => { const now = Date.now(); if (now - lastMove < (e.buttons ? 30 : 80)) return; lastMove = now; const p = at(e); if (p) send({ type: 'mouseMove', ...p }); });
  view.addEventListener('wheel', (e) => { e.preventDefault(); const p = at(e); if (p) send({ type: 'mouseWheel', ...p, dx: e.deltaX, dy: e.deltaY }); }, { passive: false });
  view.addEventListener('contextmenu', (e) => e.preventDefault());
  return tile;
}

// keys typed while a screen is picked (its frame lit) go to that game
const SCR_KEYS = { ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Control: 'Control', Meta: 'Meta' };
function scrKey(e) {
  if (!scrOn || scrActive == null || !scrIds.includes(scrActive)) return;
  if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  if (!$('#modal').hidden) return;
  const key = SCR_KEYS[e.key] || e.key; if (!key || key === 'Unidentified' || key === 'Dead') return;
  e.preventDefault(); e.stopImmediatePropagation();
  dash.invoke('screen-input', scrActive, { type: e.type === 'keydown' ? 'keyDown' : 'keyUp', key, shift: e.shiftKey, control: e.ctrlKey, alt: e.altKey, meta: e.metaKey });
}

function initScreens() {
  dash.onFrame((f) => {
    if (!scrOn) return;
    const cv = document.querySelector(`.scr-tile[data-id="${f.id}"] .scr-img`); if (!cv || cv.dataset.busy === '1') return; // still drawing the last one: skip
    cv.dataset.busy = '1';
    createImageBitmap(new Blob([f.jpg], { type: 'image/jpeg' })).then((bmp) => {
      if (cv.width !== bmp.width || cv.height !== bmp.height) { cv.width = bmp.width; cv.height = bmp.height; }
      cv.getContext('2d').drawImage(bmp, 0, 0); bmp.close();
      cv.dataset.w = f.w; cv.dataset.h = f.h;
      const wait = cv.nextElementSibling; if (wait) wait.hidden = true;
    }).catch(() => {}).finally(() => { cv.dataset.busy = ''; });
  });
  $('#screens-btn').addEventListener('click', () => (scrOn ? closeScreens() : openScreens()));
  $('#scr-close').addEventListener('click', closeScreens);
  document.addEventListener('mousedown', (e) => { if (scrOn && scrActive != null && !e.target.closest('.scr-view')) { scrActive = null; renderScreens(); } });
  document.addEventListener('keydown', scrKey, true); document.addEventListener('keyup', scrKey, true);
  document.addEventListener('visibilitychange', scrSend);
}
