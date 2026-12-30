/* global dash */
const STATUS_TEXT = {
  closed: 'ยังไม่เปิด', loading: 'กำลังโหลด', reconnecting: 'กำลังต่อใหม่…', lobby: 'ยังไม่เข้าเกม (ล็อกอิน/โหลด)', online: 'ออนไลน์', disconnected: 'หลุด', demo: 'ตัวอย่าง',
  maintenance: 'ปิดปรับปรุง', crashed: 'หน้าเกมหยุดทำงาน', offline: 'โหลดเกมไม่ได้',
};
const ALERT_TEXT = {
  disconnect: 'หลุดจากเซิร์ฟเวอร์', idle: 'ไม่มีข้อมูลจากเกม · AUTO อาจหยุด',
  crash: 'หน้าเกมค้าง/หยุดทำงาน', maintenance: 'เกมปิดปรับปรุง',
  death: 'ตัวละครตาย', weight: 'กระเป๋าใกล้เต็ม', weightFull: 'กระเป๋าเต็ม', premium: 'Premium ใกล้หมด',
  elsewhere: 'ถูกเปิดที่อื่น', staff: 'ถูกตัดโดยทีมงาน', login: 'ต้องล็อกอินใหม่', human: 'เกมขอยืนยันว่าเป็นคน',
  reconnectLimit: 'หลุดนาน · ลองต่อเองทุก 10 นาที',
};
const alertText = (k) => ALERT_TEXT[k] || (k.startsWith('potion:') ? `${k.slice(7)} ใกล้หมด` : k.startsWith('item:') ? `${k.slice(5)} เหลือน้อย` : k);
const EV_KINDS = [
  ['hit', 'โจมตี', 'var(--c-hit)', '⚔'], ['hurt', 'โดนตี', 'var(--c-hurt)', '🛡'],
  ['loot', 'เก็บของ', 'var(--c-loot)', '✦'], ['exp', 'EXP', 'var(--c-exp)', '★'], ['other', 'อื่น ๆ', 'var(--c-other)', 'ⓘ'],
];
const CHAT_CH = [
  ['world', 'โลก', 'var(--ch-world)'], ['party', 'ปาร์ตี้', 'var(--ch-party)'], ['guild', 'กิลด์', 'var(--ch-guild)'],
  ['whisper', 'กระซิบ', 'var(--ch-whisper)'], ['map', 'แมพ', 'var(--ch-map)'], ['trade', 'เทรด', 'var(--ch-trade)'],
  ['system', 'ระบบ', 'var(--ch-system)'],
];

const $ = (sel) => document.querySelector(sel);
let state = null;
let detail = null;
let selected = null;
let editing = false;
let evFilter = 'all';
let chatFilter = 'all';

// ---------- helpers ----------
function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v; // CSSOM: allowed by the page's CSP (a style attribute is not)
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c);
  return e;
}
const num = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(n).toLocaleString('en-US') : '-');
function short(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '-';
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (a >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (a >= 1e4) return (n / 1e3).toFixed(1) + 'K';
  return num(n);
}
const signed = (n) => (typeof n === 'number' ? (n >= 0 ? '+' : '') + short(n) : '-');
const pct = (cur, max) => (typeof cur === 'number' && max > 0 ? Math.max(0, Math.min(100, (cur / max) * 100)) : 0);
function dur(ms) {
  if (!(ms >= 0)) return '-';
  const m = Math.floor(ms / 60000), h = Math.floor(m / 60);
  return h ? `${h}h ${m % 60}m` : `${m}m`;
}
const hhmmss = (t) => new Date(t).toLocaleTimeString('en-GB');
function setWidth(node, p) { node.style.width = p + '%'; }
function miniBar(kind, p) { const i = document.createElement('i'); setWidth(i, p); return el('div', { class: 'mini ' + kind }, i); }
function color(node, c) { node.style.setProperty('--cc', c); return node; }
// Rebuild a container only when what it shows changed, so clicks aren't lost
// to an element being replaced between mousedown and mouseup.
function rebuild(container, key, build) {
  if (container.dataset.key === key) return;
  container.dataset.key = key;
  container.replaceChildren(...build().flat().filter((n) => n != null && n !== false));
}

// ---------- account list ----------
function accountCard(a) {
  const s = a.summary || {};
  const open = a.status !== 'closed';
  const name = el('span', { class: 'acc-name', title: 'ดับเบิลคลิกเพื่อเปลี่ยนชื่อ' }, s.name ? `${a.name} · ${s.name}` : a.name);
  name.addEventListener('dblclick', (e) => { e.stopPropagation(); startRename(a, name); });
  return el('div', {
    class: 'acc' + (a.id === selected ? ' sel' : '') + (a.alerts.length ? ' alert' : ''),
    'data-id': a.id,
    title: 'คลิก = ดูบัญชีนี้ · ดับเบิลคลิก = เปิดหน้าต่างเกม · Ctrl+1–9 เลือกบัญชี',
  },
  el('div', { class: 'acc-top' }, el('span', { class: 'dot ' + a.status }), name),
  moneyLine(a, s, open),
  el('div', { class: 'acc-meta' },
    el('span', {}, s.level != null ? `Lv.${s.level}` : STATUS_TEXT[a.status] || a.status, a.memoryMB ? ` · ${num(a.memoryMB)} MB` : '', s.ping != null ? ` · ${s.ping} ms` : ''),
    open && s.rewards ? el('span', { class: 'gift', title: 'มีของรอรับ (Pass / จดหมาย)' }, `🎁 ${s.rewards}`) : null,
    open && s.expPerHour ? el('span', { class: 'pos' }, `${short(s.expPerHour)}/ชม.`) : null),
  open && s.maxHp ? [miniBar('hp', pct(s.hp, s.maxHp)), miniBar('sp', pct(s.sp, s.maxSp)), miniBar('exp', expPctOf(s))] : null,
  a.alerts.length ? el('div', { class: 'acc-alert', title: a.alerts.map((k) => (a.alertTexts || {})[k] || alertText(k)).join('\n') }, '⚠ ' + a.alerts.map((k) => { const t = (a.alertTexts || {})[k]; const c = t && t.replace(/\s*\((ตั้งไว้|ช่องลัด)[^)]*\)/g, ''); return c && c.length <= 40 ? c : alertText(k); }).join(' · ')) : null,
  a.compat && !a.compat.ok ? el('div', { class: 'acc-alert' }, '⚠ อ่านข้อมูลเกมไม่ครบ (เกมอัปเดต)') : null);
}

// Gold per hour right under the name: the figure the game's own sleep screen shows (farm Gold since the game opened, per hour)
function moneyLine(a, s, open) {
  if (!open) return null;
  const g = s.goldPerHour;
  return el('div', { class: 'acc-meta acc-money', title: 'Gold ต่อชั่วโมง นับแบบหน้าพักจอของเกม: Gold ที่ได้ตั้งแต่เปิดเกม ÷ เวลา (เงินก้อนเกิน 5 ล้านในครั้งเดียว เช่น ขายตลาด ไม่นับ)' },
    typeof g === 'number' ? el('span', { class: 'pos' }, `💰 ${short(g)}/ชม.`) : el('span', { class: 'hint' }, '💰 กำลังวัด…'));
}

function startRename(a, node) {
  const input = el('input', { class: 'rename', value: a.name, maxlength: '40' });
  const done = (save) => {
    if (!editing) return;
    editing = false;
    if (save && input.value.trim()) dash.invoke('rename', a.id, input.value);
    render();
  };
  input.addEventListener('click', (e) => e.stopPropagation());
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
  input.addEventListener('blur', () => done(true));
  editing = true;
  node.replaceWith(input);
  input.focus();
  input.select();
}

// ---------- detail ----------
function profileButtons(a) {
  const b = [];
  if (a.status === 'closed' || a.status === 'demo') {
    b.push(el('button', { class: 'primary', title: 'เปิดหน้าต่างเกมของบัญชีนี้', onclick: async () => {
      const r = await dash.invoke('open', a.id);
      if (r && r.warnFreeLimit) showBanner('เปิดเกิน 3 ตัวแล้ว: ตรวจกฎของเกมเรื่องจำนวนตัวละครต่อ IP ด้วย');
    } }, 'เปิดเกม'));
  } else {
    b.push(el('button', { title: 'โหลดหน้าเกมใหม่ (เหมือน Ctrl+R) ตอนเกมค้าง', onclick: () => dash.invoke('reload', a.id) }, '⟳ รีเฟรช'));
    b.push(el('button', { class: 'primary', title: 'แสดงหน้าต่างเกมจริงของบัญชีนี้', onclick: () => dash.invoke('show', a.id) }, '🗔 เปิดหน้าต่างเกม'));
    if (!a.hidden) b.push(el('button', { title: 'ซ่อนหน้าต่างแยก (เกมยังเล่นต่อ)', onclick: () => dash.invoke('hide', a.id) }, '◌ ซ่อนหน้าต่าง'));
    b.push(el('button', { class: 'danger', title: 'ตัวละครออกจากเกม Auto Play หยุด (บัญชียังอยู่ในรายการ)', onclick: async () => {
      if (await reviewConfirm(`ปิดเกมของ ${a.name}`, ['ตัวละครจะออกจากเกม Auto Play หยุด', 'บัญชียังอยู่ในรายการ เปิดใหม่ได้'], 'ปิดเกม')) dash.invoke('close', a.id);
    } }, '✕ ปิดเกม'));
  }
  b.push(el('button', { class: 'danger', title: 'ลบบัญชีออกจากรายการ', onclick: async () => {
    if (await reviewConfirm(`ลบบัญชี ${a.name}`, ['เอาออกจากรายการ และลบการล็อกอินของบัญชีนี้ในเครื่อง', 'ของในเกมไม่ถูกแตะ · เพิ่มกลับได้แต่ต้องล็อกอินใหม่'], 'ลบบัญชี')) { dash.invoke('remove', a.id); selected = null; }
  } }, 'ลบ'));
  return b;
}

// EXP % straight from the game's HUD when there, else exp / maxExp (demo)
function expPctOf(s) {
  if (typeof s.expPct === 'number') return Math.max(0, Math.min(100, s.expPct));
  return pct(s.exp, s.maxExp);
}

function renderProfile(a) {
  const d = detail || { stats: {}, rates: {}, buffs: [] };
  const s = d.stats || {};
  const r = d.rates || {};
  $('#d-avatar').textContent = (s.name || a.name || '?').slice(0, 1).toUpperCase();
  $('#d-name').textContent = s.name || a.name;
  const badge = $('#d-status');
  badge.className = 'badge ' + a.status;
  badge.textContent = STATUS_TEXT[a.status] || a.status;
  const sub = $('#d-sub');
  sub.replaceChildren(...[
    s.job ? s.job : null,
    s.level != null ? ` · Lv.${s.level}` : null,
    s.jobLevel != null ? el('span', {}, '  Job ', el('b', {}, String(s.jobLevel))) : null,
    s.silver != null ? el('span', {}, '  Silver ', el('b', {}, short(s.silver))) : null,
    s.gold != null ? el('span', {}, '  Gold ', el('b', {}, num(s.gold))) : null,
    d.net && d.net.ping != null ? el('span', { class: 'ping' }, `  ${d.net.ping} ms`) : null,
    d.premiumUntil > Date.now() ? el('span', { class: 'prem', title: 'Premium' }, `  ♛ ${dur(d.premiumUntil - Date.now())}`) : null,
    typeof s.weightPct === 'number' ? el('span', { class: s.weightPct >= 90 ? 'heavy' : '', title: 'น้ำหนักกระเป๋า' }, `  🎒 ${Math.round(s.weightPct)}%`) : null,
    s.name ? null : a.status === 'closed' ? 'กด "เปิดเกม" เพื่อเริ่ม' : 'ยังอ่านข้อมูลตัวละครไม่ได้',
  ].filter(Boolean));
  rebuild($('#d-buttons'), `${a.id}:${a.status}:${a.hidden}`, () => profileButtons(a));

  const ep = expPctOf(s);
  const hasExp = typeof s.expPct === 'number' || !!s.maxExp;
  setWidth($('#d-exp'), ep);
  setWidth($('#d-hp'), pct(s.hp, s.maxHp));
  setWidth($('#d-sp'), pct(s.sp, s.maxSp));
  $('#d-hp-t').textContent = s.maxHp ? `${num(s.hp)} / ${num(s.maxHp)}` : '';
  $('#d-sp-t').textContent = s.maxSp ? `${num(s.sp)} / ${num(s.maxSp)}` : '';
  $('#d-exp-t').textContent = hasExp ? ep.toFixed(2) + '%' : '';
  let eta = '';
  if (hasExp) {
    eta = `Lv.${(s.level || 0) + 1}`;
    // real game: from how fast EXP % grows; demo: from exp / maxExp
    const left = typeof s.expPct === 'number' ? r.expLeft : s.maxExp - s.exp;
    const ms = typeof s.expPct === 'number' ? r.levelEtaMs : (r.expPerHour > 0 ? (left / r.expPerHour) * 3600000 : null);
    if (ms > 0) eta += ` อีก ~${dur(ms)}`;
    if (left > 0) eta += ` · ขาด ${short(left)}`;
  }
  $('#d-exp-eta').textContent = eta;

  const attrs = ['str', 'agi', 'vit', 'int', 'dex', 'luk'].filter((k) => s[k] != null && ['str', 'agi', 'vit', 'int', 'dex', 'luk'].some((x) => Number(s[x]) > 0));
  $('#d-attrs').replaceChildren(...attrs.map((k) => el('div', { class: 'attr' }, el('span', {}, k.toUpperCase()), el('b', {}, String(s[k])))));
  const now = Date.now();
  // one chip per kind of buff (the game can stack the same one several times), with an icon and what it does
  const BUFF = { Power: ['⚔', 'พลังโจมตีเพิ่ม'], Guard: ['🛡', 'ป้องกันเพิ่ม'], Shield: ['🔰', 'โล่ดูดซับดาเมจ'], Haste: ['💨', 'เร็วขึ้น (โจมตี/เคลื่อนที่)'], Focus: ['🎯', 'สมาธิ: คริ/ความแม่นเพิ่ม'], Item: ['🧪', 'บัฟจากไอเทม'], Xpup: ['📈', 'EXP เพิ่ม'], Regen: ['💚', 'ฟื้น HP'], Mana: ['💧', 'ฟื้น SP'] };
  const merged = new Map();
  for (const b of d.buffs || []) {
    const m = merged.get(b.name) || { name: b.name, n: 0, until: 0, stacks: 0 };
    m.n++; m.until = Math.max(m.until, b.until || 0); m.stacks += b.stacks || 0; merged.set(b.name, m);
  }
  $('#d-buffs').replaceChildren(...[...merged.values()].map((b) => {
    const [ic, what] = BUFF[b.name] || ['✨', 'บัฟ'];
    const left = b.until && b.until > now ? dur(b.until - now) : '';
    const count = b.n > 1 ? b.n : b.stacks > 1 ? b.stacks : 0;
    return el('div', { class: 'buff', title: `${b.name}: ${what}${count ? ` · ซ้อน ${count}` : ''}${left ? ` · เหลือ ${left}` : ''}` },
      el('span', { class: 'bi' }, ic), b.name, count ? el('b', { class: 'bn' }, '×' + count) : null, left ? el('small', {}, left) : null);
  }));
}

function chips(container, list, current, onPick) {
  if (container.dataset.key === current) return;
  container.dataset.key = current;
  const all = el('button', { class: 'chip all' + (current === 'all' ? ' on' : ''), onclick: () => onPick('all') }, 'ทั้งหมด');
  container.replaceChildren(all, ...list.map(([k, label, c]) =>
    color(el('button', { class: 'chip' + (current === k ? ' on' : ''), onclick: () => onPick(k) }, label), c)));
}

// The event / chat lists: nothing is built when nothing changed (it used to build every line, hundreds of nodes, 2-4 times a second:
// 8-9 ms of every render), and new lines are appended to what is there instead of the whole list being made again.
const lineId = (x) => `${x.t}|${String(x.text || '').slice(0, 24)}|${x.from || ''}`;
function fillLines(box, items, make) {
  const f = evFilter + '/' + chatFilter;
  const key = items.length + ':' + (items.length ? lineId(items[items.length - 1]) : '') + ':' + f;
  if (box.dataset.key === key) return;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
  const prevLast = box.dataset.last; const same = box.dataset.f === f && box.dataset.key;
  box.dataset.key = key; box.dataset.f = f; box.dataset.last = items.length ? lineId(items[items.length - 1]) : '';
  let from = -1;
  if (same && prevLast) for (let i = items.length - 1; i >= 0; i--) if (lineId(items[i]) === prevLast) { from = i; break; }
  if (from >= 0 && box.firstElementChild && !box.firstElementChild.classList.contains('empty')) {
    const add = items.slice(from + 1).map(make);
    if (add.length) box.append(...add);
    while (box.childElementCount > items.length) box.firstElementChild.remove(); // the oldest ones the list dropped
  } else {
    box.replaceChildren(...(items.length ? items.map(make) : [el('div', { class: 'empty' }, 'ยังไม่มีข้อมูล')]));
  }
  if (atBottom) box.scrollTop = box.scrollHeight;
}

function renderLogs() {
  const d = detail || { events: [], chat: [] };
  chips($('#ev-chips'), EV_KINDS, evFilter, (k) => { evFilter = k; renderLogs(); });
  chips($('#chat-chips'), CHAT_CH, chatFilter, (k) => { chatFilter = k; renderLogs(); });
  const kinds = Object.fromEntries(EV_KINDS.map((k) => [k[0], k]));
  fillLines($('#ev-lines'), d.events.filter((e) => evFilter === 'all' || e.kind === evFilter), (e) => {
    const k = kinds[e.kind] || kinds.other;
    return color(el('div', { class: 'line' }, el('time', {}, hhmmss(e.t)), el('span', { class: 'k' }, k[3]), el('span', {}, e.text)), k[2]);
  });
  const chans = Object.fromEntries(CHAT_CH.map((c) => [c[0], c]));
  fillLines($('#chat-lines'), d.chat.filter((c) => chatFilter === 'all' || c.channel === chatFilter), (c) => {
    const ch = chans[c.channel] || ['', c.channel, 'var(--muted)'];
    return color(el('div', { class: 'line' }, el('time', {}, hhmmss(c.t)),
      el('span', { class: 'from' }, ch[1]),
      el('span', {}, c.guild ? el('span', { class: 'guild' }, `[${c.guild}] `) : null, c.from ? el('b', {}, c.from + ': ') : null, c.text)), ch[2]);
  });
}

const MAP_IMG = 'https://wiki.bindertowngame.com/img/gen/map/';
const KIND_TEXT = { town: 'เมือง', boss: 'ถ้ำ Field Boss', special: 'แมพพิเศษ' };
function findMap(name) {
  if (!name || !window.BT_MAPS) return null;
  const key = String(name).toLowerCase().replace(/\s*lv.*$/, '').trim();
  return window.BT_MAPS.find((m) => m.id === key || m.name.toLowerCase() === key || m.id === key.replace(/[^a-z0-9]+/g, '_')) || null;
}

function renderMap() {
  const d = detail || {};
  const w = d.world;
  const name = d.stats && d.stats.map;
  const info = findMap(name);
  $('#d-map').textContent = info ? info.name : name || 'แผนที่';
  $('#d-map-sub').textContent = info
    ? [info.region.replace(/^Region [A-Z] · /, ''), info.min != null ? `Lv.${info.min}–${info.max}` : KIND_TEXT[info.kind]].filter(Boolean).join(' · ')
    : '';
  const img = $('#map-bg');
  // the game's own minimap (map art + dots) when the game is running; wiki art otherwise
  const live = d.minimap || '';
  const src = live || (info ? MAP_IMG + info.id + '.webp' : '');
  img.classList.toggle('live', !!live);
  if (live) { if (img.dataset.src !== src) { img.dataset.src = src; img.src = src; } img.hidden = false; }
  else if (img.dataset.src !== src) {
    img.dataset.src = src;
    img.hidden = true;
    if (src) { img.onload = () => { img.hidden = false; }; img.onerror = () => { img.hidden = true; }; img.src = src; }
  }
  const cv = $('#minimap');
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, cv.width, cv.height);
  $('#c-mon').textContent = w && w.monsters ? w.monsters.length : 0;
  $('#c-ply').textContent = w && w.players ? w.players.length : 0;
  $('#c-drop').textContent = w && w.drops ? w.drops.length : 0;
  if (live) return; // already has the game's dots
  if (!w) {
    if (src) return;
    ctx.fillStyle = '#8f89ad';
    ctx.font = '13px Segoe UI, Tahoma';
    ctx.textAlign = 'center';
    ctx.fillText('ยังไม่มีข้อมูลแผนที่', cv.width / 2, cv.height / 2);
    return;
  }
  const sx = cv.width / (w.w || 1), sy = cv.height / (w.h || 1);
  const dot = (p, r, c) => { ctx.beginPath(); ctx.arc(p.x * sx, p.y * sy, r, 0, Math.PI * 2); ctx.fillStyle = c; ctx.fill(); };
  for (const p of w.drops || []) dot(p, 3, '#ffc233');
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#ffffffaa';
  for (const p of w.monsters || []) { dot(p, 4, '#ff4d6d'); ctx.stroke(); }
  for (const p of w.players || []) { dot(p, 4, '#38bdf8'); ctx.stroke(); }
  if (w.self) { dot(w.self, 9, '#ffb54766'); dot(w.self, 5.5, '#ffffff'); ctx.strokeStyle = '#ffb547'; ctx.lineWidth = 2.5; ctx.stroke(); }
}

let watchEditing = null; // item name whose limit / sell amount is being typed
function renderBag() {
  if (watchEditing) return;
  const watch = (state && state.settings.itemWatch) || {};
  const a = state && state.accounts.find((x) => x.id === selected);
  const live = !!a && a.status === 'online';
  const items = ((detail && detail.bag) || []).slice().sort((x, y) => y.qty - x.qty);
  const key = JSON.stringify([live, canSell(), watch, items.map((it) => [it.name, it.qty, Math.round(it.usedPerHour), Math.round(it.gainedPerHour), it.minutesLeft && Math.round(it.minutesLeft), it.market])]);
  rebuild($('#bag'), key, () => (items.length ? items.map((it) => bagRow(it, watch[it.name], live)) : [el('div', { class: 'empty' }, 'ยังไม่มีข้อมูลกระเป๋า')]));
  const w = detail && detail.stats && detail.stats.weightPct;
  $('#bag-sum').textContent = items.length ? `${items.length} รายการ${typeof w === 'number' ? ` · หนัก ${Math.round(w)}%` : ''}` : '';
  $('#bag-sum').className = 'sum' + (typeof w === 'number' && w >= 90 ? ' bad' : '');
}

function bagRow(it, limit, live) {
  const low = (limit != null && it.qty < limit) || (it.minutesLeft != null && it.minutesLeft < ((state && state.settings.potionMinutes) || 30));
  const id = it.ids && it.ids.length === 1 ? it.ids[0].id : null; // one stack: can sell / price it
  const info = [
    it.minutesLeft != null ? `หมดใน ~${dur(it.minutesLeft * 60000)}` : null,
    it.usedPerHour > 0 ? `ใช้ ${short(it.usedPerHour)}/ชม.` : null,
    it.gainedPerHour > 0 ? `เก็บได้ ${short(it.gainedPerHour)}/ชม.` : null,
    it.market != null ? `ตลาด ~${short(it.market)} G` : null,
    limit != null ? `เตือน < ${num(limit)}` : null,
  ].filter(Boolean).join(' · ');
  // gear: which grades / pieces are in this row (many pieces share one Thai name); tap to see each piece
  const gear = (it.ids || []).filter((x) => x.gear);
  const grades = gear.length ? ['epic', 'rare', 'magic', 'normal'].map((r) => [r, gear.filter((x) => (x.rarity || 'normal') === r).length]).filter(([, n]) => n) : [];
  const best = grades.length ? grades[0][0] : '';
  const kind = gear.length ? '⚔' : (it.ids || []).some((x) => /^drop_/.test(x.id)) ? '📦' : /potion|elixir|ether|โพชั่น|ยา/.test(it.name + ' ' + ((it.ids || [])[0] || {}).id) ? '🧪' : /card/.test(((it.ids || [])[0] || {}).id || '') ? '🃏' : '•';
  const gradeTxt = grades.map(([r, n]) => `${(RARITIES.find((x) => x[0] === r) || RARITIES[0])[1]} ${n}`).join(' · ');
  const locked = gear.filter((x) => x.locked).length;
  const pieces = gear.length ? el('div', { class: 'pieces', hidden: '' }, ...gear.map((x) => { const lb = gearLabel(x, it.name); const ref = lb.title.slice(it.name.length).trim(); return el('div', { class: 'piece' }, el('span', { class: 'rar r-' + (x.rarity || 'normal') }, (RARITIES.find((r) => r[0] === (x.rarity || 'normal')) || RARITIES[0])[1]), el('span', { class: 'pt', title: lb.title + (lb.sub ? ' · ' + lb.sub : '') }, (x.locked ? '🔒 ล็อก ' : '') + (ref || 'ไม่ตีบวก') + (lb.sub ? ' · ' + lb.sub : ''))); })) : null;
  const row = el('div', { class: 'item' + (low ? ' low' : '') + (best ? ' g-' + best : '') },
    el('div', { class: 'ic' + (best ? ' r-' + best : '') }, kind),
    el('div', { class: 'nm', title: it.name, onclick: pieces ? () => { pieces.hidden = !pieces.hidden; } : null }, el('span', { class: 't' }, it.name + (pieces ? ' ▾' : '')), el('small', {}, [gradeTxt, locked ? `🔒 ${locked}` : '', info].filter(Boolean).join(' · ') || ' '), pieces),
    el('div', { class: 'q' }, num(it.qty)),
    el('div', { class: 'acts' },
      el('button', { class: 'tiny', title: 'ตั้งเตือนเมื่อเหลือน้อยกว่า…', onclick: () => editAmount(row, it.name, 'watch', limit) }, '🔔'),
      live && id ? el('button', { class: 'tiny', title: 'ดูราคาตลาด (Gold)', onclick: () => cmd('price', { itemId: id }, 'กำลังถามราคาตลาด…') }, 'G?') : null,
      live && id ? el('button', { class: 'tiny', disabled: canSell() ? null : '', title: canSell() ? 'ขายให้ NPC' : SELL_RULE, onclick: () => editAmount(row, it.name, 'sell', it.qty, id) }, 'ขาย') : null));
  return row;
}

// inline number box on a bag row: alert limit or how many to sell
function editAmount(row, name, mode, value, itemId) {
  watchEditing = name;
  const input = el('input', { type: 'number', min: '0', class: 'watch', value: value != null ? String(value) : '' });
  const done = async (save) => {
    if (!watchEditing) return;
    watchEditing = null;
    if (save && mode === 'watch') dash.invoke('item-watch', name, input.value === '' || input.value === '0' ? null : input.value);
    if (save && mode === 'sell' && Number(input.value) > 0) {
      await cmd('sell', { itemId, qty: Number(input.value) }); // the confirm step shows the piece, quantity and NPC price
    }
    $('#bag').dataset.key = '';
    renderBag();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
  input.addEventListener('blur', () => done(mode === 'watch'));
  row.querySelector('.acts').replaceWith(el('div', { class: 'acts' }, el('small', { class: 'hint' }, mode === 'sell' ? 'ขายกี่ชิ้น ' : 'เตือนเมื่อ < '), input));
  input.focus();
  input.select();
}

// ---------- game version / read health ----------
function renderCompat(a) {
  const c = a.compat;
  const box = $('#compat');
  if (!c || (c.ok && c.knownBuild)) { box.hidden = true; return; }
  const key = JSON.stringify(c);
  if (box.dataset.key === key && !box.hidden) return;
  box.dataset.key = key;
  box.className = 'compat' + (c.ok ? ' info' : ' warn');
  box.replaceChildren(...[
    el('span', {}, c.ok
      ? `ℹ เกมอัปเดตเป็น build ${c.build} · BinderDash อ่านข้อมูลได้ปกติ`
      : `⚠ เกม build ${c.build || '?'} · ${c.problems.join(' · ')} — ตัวเลขบางส่วนอาจผิด รออัปเดต BinderDash`),
    c.ok ? null : el('button', { class: 'tiny', onclick: async () => { await dash.invoke('make-report'); showBanner('สร้างรายงานแล้ว ส่งไฟล์ในโฟลเดอร์ที่เปิดขึ้นมาให้ผู้พัฒนาได้เลย'); } }, 'สร้างรายงานปัญหา'),
  ].filter(Boolean));
  box.hidden = false;
}

// ---------- world events strip ----------
function renderEvents() {
  const ev = (state && state.events) || [];
  const box = $('#events');
  box.hidden = !ev.length;
  rebuild(box, JSON.stringify(ev.map((e) => [e.name, e.perks, Math.round((e.endsInMs || e.startsInMs) / 60000)])), () => ev.map((e) => el('span', { class: 'ev' + (e.live ? ' live' : '') },
    e.live ? '🔥 ' : '⏳ ', el('b', {}, e.name), e.perks.length ? ` · ${e.perks.join(' · ')}` : '',
    e.live ? (e.endsInMs ? ` · เหลือ ${dur(e.endsInMs)}` : '') : ` · เริ่มในอีก ${dur(e.startsInMs)}`)));
}

// what this character should do next: facts only (each line says where it comes from), the player can hide a line for 7 days
function renderAdvice() {
  const a = state && state.accounts.find((x) => x.id === selected); const list = (a && a.advice) || [];
  rebuild($('#d-advice'), JSON.stringify([selected, list]), () => (list.length ? [el('details', { open: '' },
    el('summary', {}, `💡 ควรทำต่อ (${list.length})`),
    ...list.map((x) => el('div', { class: 'arow p' + x.prio }, el('b', {}, x.title), el('small', {}, ' ' + x.detail), el('span', { class: 'chip', title: 'ที่มาของข้อมูล' }, x.src),
      el('button', { class: 'tiny', title: 'ไม่แสดงข้อนี้ 7 วัน', onclick: () => dash.invoke('advice-hide', a.id, x.key) }, 'ซ่อน'))))] : []));
}
// the status strip of the account on screen: what the watcher sees (online, alive, map, AUTO, farming, potions, bag ...),
// trouble first; the per-system health folded under it
const LVL = { ok: 0, info: 1, warn: 2, need: 3 };
function renderHealth() {
  const a = state && state.accounts.find((x) => x.id === selected);
  const screen = (a && a.screen) || []; const rows = (a && a.health) || []; const app = state && state.appHealth;
  const worst = screen.reduce((m, x) => Math.max(m, LVL[x.level] || 0), 0);
  const sysOrder = { bad: 0, warn: 1, ok: 2, idle: 3, off: 4 }; const sysIcon = { ok: '✔', warn: '⚠', bad: '✖', idle: '·', off: '○' };
  const sys = rows.slice().sort((x, y) => sysOrder[x.state] - sysOrder[y.state]);
  const head = worst === 3 ? ['need', '🙋 ต้องการคนดู'] : worst === 2 ? ['warn', '⚠ มีเรื่อง · ระบบกำลังแก้'] : ['ok', '✅ ทุกอย่างปกติ'];
  const shown = screen.filter((x) => x.level !== 'ok').concat(screen.filter((x) => x.level === 'ok'));
  rebuild($('#d-health'), JSON.stringify([selected, shown, sys, app]), () => (screen.length || sys.length ? [
    el('div', { class: `ws-head ws-${head[0]}` }, el('b', {}, head[1]), el('span', { class: 'ws-by' }, '👁 ผู้เฝ้าจอ')),
    el('div', { class: 'ws-chips' }, ...shown.map((x) => el('span', { class: `ws-chip l-${x.level}`, title: x.text }, x.text))),
    sys.length ? el('details', { class: 'ws-sys' }, el('summary', {}, 'ระบบอัตโนมัติของบัญชีนี้'),
      ...sys.map((r) => el('div', { class: 'hrow h-' + r.state }, el('b', {}, `${sysIcon[r.state] || ''} ${r.name}`), el('small', {}, ' ' + r.note))),
      app ? el('div', { class: 'hrow h-' + app.state }, el('b', {}, `${sysIcon[app.state]} ทั้งโปรแกรม`), el('small', {}, ' ' + app.note)) : null) : null,
  ] : []));
}

// ---------- every account at once ----------
async function openAll() {
  potionList = potionList || await dash.invoke('potions');
  const inGame = state.accounts.filter((a) => a.status === 'online');
  const out = el('div', { class: 'results' });
  const run = async (cmd, arg, label) => {
    out.replaceChildren(el('p', { class: 'hint' }, `${label}…`));
    const res = await dash.invoke('game-cmd-all', cmd, arg);
    out.replaceChildren(...(res.length ? res.map((r) => el('div', { class: 'res ' + (r.ok ? 'ok' : 'bad') },
      `${r.ok ? (r.skipped ? '–' : '✔') : '✖'} ${r.name}${r.skipped && !r.error ? ' (เป็นอยู่แล้ว)' : ''}${r.count ? ` · ${r.count} ชิ้น` : ''}${r.error ? ` · ${r.error}` : ''}`)) : [el('p', {}, 'ไม่มีบัญชีที่อยู่ในเกม')]));
  };
  const runApproved = async (cmd, arg) => {
    const r = await approve('gameAll', { cmd, arg });
    out.replaceChildren(...String(r.ok ? r.text : r.error || r.text || 'ไม่สำเร็จ').split('\n').map((x) => el('div', { class: 'res ' + (r.ok ? 'ok' : 'bad') }, x)));
  };
  const sel = el('select', {}, potionList.map((p) => el('option', { value: p.id }, `${p.kind === 'hp' ? '❤' : '💧'} ${p.name} · ${p.price} Silver`)));
  const qty = el('input', { type: 'number', min: '1', max: '999', value: '50' });
  openModal(`สั่งทุกบัญชี (${inGame.length} บัญชีในเกม)`, [
    el('p', { class: 'hint' }, 'ทำทีละบัญชีตามลำดับ เหมือนกดเองทีละบัญชี · บัญชีที่เป็นอยู่แล้วจะข้าม'),
    el('div', { class: 'quick' },
      el('button', { onclick: () => run('autoOn', {}, 'เปิด AUTO') }, '▶ AUTO เปิดทุกบัญชี'),
      el('button', { onclick: () => run('autoOff', {}, 'ปิด AUTO') }, '■ AUTO ปิดทุกบัญชี'),
      el('button', { onclick: () => run('sleep', {}, 'พักจอ') }, '☾ พักจอทุกบัญชี')),
    el('div', { class: 'quick' },
      el('button', { onclick: () => runApproved('sellEtc', {}) }, '🪙 ขาย ETC ทุกบัญชี'),
      el('button', { title: 'รับของในจดหมาย ภารกิจ Pass และ Tier ของ Pass ทุกบัญชี', onclick: async () => { const r = await dash.invoke('claim-rewards-all'); const ok = r.filter((x) => x.ok); showBanner(`🎁 รับของ ${ok.length} บัญชี · จดหมาย ${ok.reduce((t, x) => t + x.mail, 0)} · ภารกิจ ${ok.reduce((t, x) => t + x.daily + x.weekly, 0)}`); setTimeout(() => { $('#banner').hidden = true; }, 3000); } }, '🎁 รับของทุกบัญชี'),
      el('button', { title: 'ทุกบัญชีที่ออนไลน์เริ่มทำค่าหัวรายวันเอง (เดินทาง ล่า รับรางวัล)', onclick: async () => { const r = await dash.invoke('bounty-all', true); showBanner(`📜 เริ่มทำค่าหัว ${r.filter((x) => x.ok).length} บัญชี`); setTimeout(() => { $('#banner').hidden = true; }, 2500); } }, '📜 ทำค่าหัวทุกบัญชี'),
      el('button', { onclick: async () => { await dash.invoke('bounty-all', false); showBanner('หยุดทำค่าหัวทุกบัญชีแล้ว'); setTimeout(() => { $('#banner').hidden = true; }, 2000); } }, '■ หยุดค่าหัว'),
      el('button', { onclick: async () => {
        const rarities = [...document.querySelectorAll('#salv-r input:checked')].map((x) => x.value);
        if (!rarities.length) { out.replaceChildren(el('p', {}, 'เลือกเกรดที่จะย่อยก่อน')); return; }
        out.replaceChildren(el('p', { class: 'hint' }, 'กำลังรวบรวมรายการ…'));
        await runApproved('salvageAll', { rarities }); // the confirm step lists every piece of every account
      } }, '🔨 ย่อยของทุกบัญชี')),
    el('div', { class: 'quick', id: 'salv-r' }, el('span', { class: 'hint' }, 'เกรดที่จะย่อย: '),
      RARITIES.map(([r, label]) => el('label', { class: 'rpick' }, el('input', { type: 'checkbox', value: r, ...(r === 'normal' || r === 'magic' ? { checked: '' } : {}) }), ` ${label}`))),
    el('div', { class: 'quick' }, el('button', { title: 'ของแต่ละชิ้นในกระเป๋าจะไปไหน (ล็อก / ลงตลาด / แยกชิ้น) และเพราะอะไร', onclick: () => openGuard() }, '🛡 ของในกระเป๋าจะไปไหน')),
    el('details', { class: 'salv-sets' }, el('summary', {}, '📁 ตั้งชุดย่อยแยกรายบัญชี (แต่ละบัญชีมีเกรด/ราคา/ข้อ Tidebound ของตัวเอง)'), ...setRows),
    el('label', {}, '🧪 ซื้อยา ', sel, qty, el('button', { onclick: () => run('buy', { itemId: sel.value, qty: Number(qty.value) }, 'ซื้อยา') }, 'ซื้อทุกบัญชี')),
    el('p', { class: 'hint' }, 'ซื้อ/ขายจากระยะไกลใช้ได้เฉพาะบัญชี Premium (กฎของเกม)'),
    out,
  ]);
}
// the item guard: where each gear piece goes (lock / market / salvage, or waiting for a market price), with the rule behind every piece
async function openGuard() {
  const body = el('div', {}, el('p', { class: 'hint' }, 'กำลังอ่านกระเป๋าและถามราคา…'));
  openModal('🛡 ของในกระเป๋าจะไปไหน', [body]);
  const rep = await dash.invoke('guard-report', true);
  if (!rep || !rep.accounts.length) { body.replaceChildren(el('p', {}, 'ยังไม่มีบัญชีที่เข้าเกมอยู่')); return; }
  const sect = (a, act, title, cls) => {
    const list = a.items.filter((x) => x.action === act); if (!list.length) return null;
    return el('details', { open: act === 'lock' ? '' : null }, el('summary', {}, `${title} ${list.length}`),
      ...list.slice(0, 60).map((x) => el('div', { class: 'gearrow ' + cls }, el('span', { class: 'rar r-' + x.rarity }, x.rarity), el('span', { class: 'nm' }, x.label, el('small', {}, x.why.join(' · '))), el('small', { class: 'pr' }, x.price ? `${short(x.price)} G` : 'ไม่รู้ราคา'))),
      list.length > 60 ? el('small', { class: 'hint' }, `…และอีก ${list.length - 60} ชิ้น`) : null);
  };
  const mode = rep.mode || 'lock';
  body.replaceChildren(el('p', { class: 'hint' }, `อ่านเมื่อ ${hhmmss(rep.at)} · ${mode === 'observe' ? 'โหมดสังเกตการณ์: ยังไม่ล็อก' : 'ล็อกของที่ลงทุนแล้วให้'} · ขายขยะมอน/แยกชิ้น/ลงตลาด ทำตรงที่ยืนเมื่อกระเป๋าหนัก ไม่เดินไปไหน (ปิดแต่ละอย่างได้ในตั้งค่า)`),
    ...rep.accounts.map((a) => el('div', { class: 'acc-guard' }, el('b', {}, a.name), el('small', { class: 'hint' }, ` · ของ ${a.gear} ชิ้น (ล็อกอยู่แล้ว ${a.locked}) · 🔒 ${a.lock} · 🏷 ${a.list} · 🔨 ${a.salvage} · ⏳ ${a.wait}`),
      sect(a, 'lock', '🔒 ล็อกไว้ (ของที่ลงทุนแล้ว: ตีบวก +7 ขึ้นไป/ผนึกวิญญาณ/Binder Star/Masterwork/Pact)', 'keep'), sect(a, 'list', '🏷 ลงตลาด (เคยขายจริงตั้งแต่ที่ตั้งไว้)', 'keep'),
      sect(a, 'salvage', '🔨 แยกชิ้น (ได้ Gold + ลุ้น Essence · ไม่มีราคาขายจริงถึงเกณฑ์)', ''), sect(a, 'wait', '⏳ รอถามราคาตลาด (Rare/Epic/ของมีเครื่องหมาย)', 'keep'),
      el('button', { class: 'ctl', onclick: async (e) => { e.target.disabled = true; const x = await approve('clean', { accounts: [a.id] }); e.target.disabled = false; e.target.textContent = x.ok ? String(x.text).split('\n')[0].slice(0, 80) : x.cancelled ? '🎒 จัดกระเป๋าตอนนี้' : x.error || 'ไม่สำเร็จ'; } }, '🎒 จัดกระเป๋าตอนนี้'))));
}
$('#all-btn').addEventListener('click', openAll);

// ---------- bosses ----------
function renderBosses() {
  const b = (state && state.bosses) || { field: [], world: [] };
  const rows = [
    ...b.world.map((w) => ({ cls: w.state === 'live' ? 'up' : '', icon: '🌋', name: w.name, kind: w.kind, live: w.state === 'live',
      sub: w.state === 'live' ? `กำลังสู้ · ${w.fighters} คน${w.hpFrac != null ? ` · HP ${Math.round(w.hpFrac * 100)}%` : ''}` : 'World Boss',
      when: w.state === 'live' ? (w.endsInMs ? `จบใน ${dur(w.endsInMs)}` : 'สด') : w.inMs ? `อีก ${dur(w.inMs)}` : '-' })),
    ...b.field.map((f) => {
      const info = findMap(f.map);
      return { cls: f.up ? 'up' : '', icon: '♛', name: f.name, sub: info ? info.name : f.map, when: f.up ? 'เกิดแล้ว' : `อีก ${dur(f.inMs)}` };
    }),
  ];
  $('#boss-note').textContent = '';
  const up = rows.filter((r) => r.cls === 'up').length;
  $('#boss-sum').textContent = rows.length ? (up ? `เกิดแล้ว ${up}` : `${rows.length} ตัว`) : '';
  $('#boss-sum').className = 'sum' + (up ? ' good' : '');
  if (!rows.length) { rebuild($('#bosses'), 'none', () => [el('div', { class: 'empty' }, 'รอข้อมูลจากเกม · เปิดเกมอย่างน้อย 1 บัญชี')]); return; }
  rebuild($('#bosses'), JSON.stringify(rows), () => rows.map((r) => el('div', { class: 'boss ' + r.cls },
    el('span', { class: 'bi' }, r.icon), el('div', { class: 'bn' }, r.name, el('small', {}, r.sub)), el('b', {}, r.when),
  )));
}

// ---------- one confirm step for what cannot be undone (approvals.js): the whole list first, then the same code back ----------
// one review step for everything that cannot be undone (studio.js reviewAsk: the same dialog everywhere in the app)
async function approve(kind, args) {
  let p = await dash.invoke('approval-ask', { kind, args }).catch((e) => ({ ok: false, text: e.message }));
  let changed = false;
  for (let round = 0; round < 3; round++) {
    if (!p || !p.ok) return { ok: false, error: (p && p.text) || 'ทำไม่ได้' };
    if (p.completed) return p;
    const yes = await reviewAsk(p, changed); // eslint-disable-line no-await-in-loop
    if (!yes) { dash.invoke('approval-cancel'); return { ok: false, cancelled: true, error: 'ยกเลิกแล้ว ไม่ได้ทำอะไร' }; }
    const r = await dash.invoke('approval-confirm', p.code); // eslint-disable-line no-await-in-loop
    if (!r || !r.changed) return r || { ok: false, error: 'ไม่สำเร็จ' };
    p = { ok: !!r.code, code: r.code, text: r.text, preview: r.preview, ttlMs: r.ttlMs }; changed = true; // the list moved since it was shown: nothing done, the new list
  }
  return { ok: false, error: 'รายการเปลี่ยนบ่อยเกินไป ลองใหม่' };
}
const RISKY_CMDS = new Set(['salvage', 'sell', 'sellNpc', 'sellEtc', 'marketList', 'marketCancel']);

// ---------- game controls ----------
async function cmd(name, arg, pending) {
  if (RISKY_CMDS.has(name)) {
    const r = await approve('game', { id: selected, cmd: name, arg });
    if (!r.cancelled) showBanner(r.ok ? r.text || 'เสร็จแล้ว' : r.error || r.text || 'ทำไม่สำเร็จ');
    if (r.ok) setTimeout(() => { $('#banner').hidden = true; }, 2500);
    refreshDetail();
    return r;
  }
  if (pending) showBanner(pending);
  const r = await dash.invoke('game-cmd', selected, name, arg);
  if (!r || !r.ok) showBanner((r && r.error) || 'ทำไม่สำเร็จ');
  else if (pending) setTimeout(() => { $('#banner').hidden = true; }, 1200);
  refreshDetail();
  return r;
}

// the game's rule: selling from anywhere (HUD) is Premium only, otherwise at an NPC shop in town
const SELL_RULE = 'ขายจากระยะไกลได้เฉพาะบัญชี Premium (กฎของเกม) · ไม่มี Premium ต้องไปขายกับร้านค้า NPC ในเมือง';
function canSell() { const a = state && state.accounts && state.accounts.find((x) => x.id === selected); return a && a.premium !== undefined ? !!a.premium : !!(detail && detail.stats && detail.stats.premium); }

// ---------- modal: buy potions / salvage gear ----------
function openModal(title, body) {
  $('#modal-title').textContent = title;
  $('#modal-body').replaceChildren(...body.filter((n) => n != null && n !== false));
  $('#modal').hidden = false;
}
function closeModal() { $('#modal').hidden = true; $('#modal').classList.remove('wide'); }
$('#modal-x').addEventListener('click', closeModal);
$('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

async function openFarmMaps(accId) {
  const r = await dash.invoke('farm-maps', accId);
  const rows = (r && r.rows) || [];
  const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 60 ? `${m} นาที` : m < 1440 ? `${Math.round(m / 60)} ชม.` : `${Math.round(m / 1440)} วัน`; };
  openModal('📊 แมพที่เคยฟาร์ม', [
    el('p', { class: 'hint' }, `เลเวล ${r.level} (นับนาทีที่ฟาร์มตอนเลเวลห่างไม่เกิน 5) · รวมผลฟาร์มจาก log สถิติย้อนหลัง 14 วัน (≈ = ประมาณจาก log) · กำไร = Silver จากมอน (รวมคอมโบ/การ์ด Gold) + ขาย/หลอมอัตโนมัติ Normal/Magic + ETC ราคา NPC − ยาที่ซื้อ · ไม่นับราคาตลาด · ตัวเลขแม่นขึ้นเมื่อเปิดขาย/หลอมอัตโนมัติในเกม`),
    rows.length ? el('table', { class: 'lab-table' },
      el('tr', {}, ...['แมพ', 'กำไร/ชม.', 'จากมอน/ชม.', 'ฆ่า/ชม.', 'ตาย/ชม.', 'วัดแล้ว', 'ล่าสุด', ''].map((h) => el('th', {}, h))),
      ...rows.map((x) => el('tr', { class: x.map === r.here ? 'on' : '' },
        el('td', {}, x.name + (x.map === r.here ? ' (อยู่ตอนนี้)' : '')), el('td', { title: x.est ? 'ประมาณ: รายได้จากมอน (Gold + ขยะ) ใน log สถิติ × สัดส่วนกำไร/เงินจากมอนของตัวนี้ในแมพที่วัดจริง (log สถิติไม่มีเงินขายอัตโนมัติ)' : 'วัดจริง: Silver ในตัวที่เพิ่มขึ้น + ETC − ยา' }, el('b', {}, (x.est ? '≈ ' : '') + num(x.netHr))), el('td', {}, num(x.killSilverHr)), el('td', {}, num(x.killsHr)), el('td', { class: x.deathsHr >= 5 ? 'neg' : '', title: x.deathsHr ? `ค่าเกิดที่เดิม ~${num(Math.round(x.deathsHr * 5000))} G/ชม. (หักออกจากกำไรแล้ว)` : '' }, x.deathsHr != null ? String(x.deathsHr) : '-'), el('td', {}, [x.minutes ? `วัด ${x.minutes} นาที` : '', x.histMinutes ? `log ${x.histMinutes} นาที` : ''].filter(Boolean).join(' · ')), el('td', {}, ago(x.last)),
        el('td', {}, '')))) : el('p', {}, 'ยังไม่มีข้อมูล · เปิด AUTO ฟาร์มสักพัก หรือกด "🔎 หาที่ฟาร์มคุ้มสุด"'),
  ]);
}

// ---------- respawn and travel: what the game offers right now, the player picks ----------
async function openRespawn(a) {
  const title = `✚ เกิดใหม่ · ${a.name}`;
  const out = el('p', { class: 'hint', role: 'status' }, 'กำลังอ่านหน้าตายของเกม…');
  openModal(title, [out]);
  const r = await dash.invoke('game-cmd', a.id, 'respawnInfo');
  if (!out.isConnected) return;
  if (!r || !r.ok || !r.dead) { out.textContent = r && r.ok ? 'ตัวละครไม่ได้ตายอยู่' : (r && r.error) || 'อ่านหน้าเกมไม่ได้'; return; }
  const buttons = [];
  const press = async (arg) => {
    buttons.forEach((b) => { b.disabled = true; });
    out.textContent = 'กดแล้ว · รอตัวละครฟื้น…';
    const res = await dash.invoke('game-cmd', a.id, 'respawn', arg);
    out.textContent = res && res.ok ? '✔ ตัวละครฟื้นแล้ว' : `✖ ${(res && res.error) || 'ยังเกิดใหม่ไม่ได้'}`;
    refreshDetail();
  };
  const option = (label, note, ok, arg) => { const b = el('button', { class: 'act', disabled: ok ? null : '', onclick: () => press(arg) }, el('b', {}, label), el('small', {}, note)); if (ok) buttons.push(b); return b; };
  const h = r.here; const t = r.town;
  const price = !h ? 'เกมยังไม่มีให้เลือก' : h.cost === 0 ? 'ฟรี' : h.cost == null ? 'ยังอ่านค่าใช้จ่ายไม่ได้' : `เสีย ${num(h.cost)} Gold`;
  out.textContent = h || t ? '' : 'รอเกมแสดงปุ่มเกิด แล้วกดใหม่อีกครั้ง';
  openModal(title, [el('div', { class: 'choices' },
    option('เกิดที่เดิม', h && h.disabled ? `${price} · เกมยังปิดปุ่มนี้` : price, h && !h.disabled && h.cost != null, { choice: 'here', maxGold: h && h.cost }),
    option('กลับเมือง', !t ? 'เกมยังไม่มีให้เลือก' : t.disabled ? 'เกมยังปิดปุ่มนี้' : 'ตามปุ่มของเกม', t && !t.disabled, { choice: 'town' })), out]);
}

function openTravel(a) {
  const title = `🧭 เดินทาง · ${a.name}`;
  const here = a.summary && a.summary.map;
  const regions = [...new Set(window.BT_MAPS.filter((m) => m.kind !== 'special').map((m) => m.region))];
  const out = el('div', { role: 'status' });
  const say = (text) => out.replaceChildren(el('p', { class: 'hint' }, text));
  const sel = el('select', { onchange: () => out.replaceChildren() }, regions.map((region) => el('optgroup', { label: region },
    window.BT_MAPS.filter((m) => m.region === region && m.kind !== 'special' && m.id !== here).map((m) => el('option', { value: m.id }, m.name)))));
  const go = async (map, name, arg) => {
    out.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    const r = await dash.invoke('game-cmd', a.id, 'travel', { map, ...arg });
    if (!out.isConnected) return;
    if (!r || !r.ok) { say(`✖ ${(r && r.error) || 'เดินทางไม่ได้'}`); return; }
    say(`สั่งแล้ว · กำลัง${r.via === 'walk' ? 'เดิน' : 'วาร์ป'}ไป ${name}…`);
    // "arrived" only once the game itself says the character is on that map
    for (let i = 0; i < 360 && out.isConnected && !$('#modal').hidden; i++) {
      await new Promise((done) => setTimeout(done, 1000));
      const d = await dash.invoke('detail', a.id);
      if (d && d.stats && d.stats.map === map) { say(`✔ ถึง ${name} แล้ว`); refreshDetail(); return; }
    }
    if (out.isConnected) say(`ยังยืนยันไม่ได้ว่าถึง ${name} · ตรวจในหน้าเกม`);
  };
  const look = async () => {
    const map = sel.value;
    say('กำลังดูทางไปบนแผนที่โลกของเกม…');
    const r = await dash.invoke('game-cmd', a.id, 'travelOptions', { map });
    if (!out.isConnected || sel.value !== map) return;
    if (!r || !r.ok) { say(`✖ ${(r && r.error) || 'อ่านทางไปไม่ได้'}`); return; }
    const choice = (label, note, onclick, ok = true) => el('button', { class: 'act', disabled: ok ? null : '', onclick }, el('b', {}, label), el('small', {}, note));
    const w = r.warp;
    const list = [
      w && w.cost === 0 ? choice('วาร์ปฟรี', w.disabled ? 'เกมยังปิดปุ่มนี้' : 'ตามสิทธิ์ที่เกมแสดง', () => go(map, r.name, { mode: 'freeWarp' }), !w.disabled) : null,
      r.walk ? choice('เดินไป', r.walk.text || 'ไม่เสีย Gold', () => go(map, r.name, { mode: 'walk' })) : null,
      w && w.cost > 0 ? choice(`วาร์ป ${num(w.cost)} Gold`, w.disabled ? 'Gold ไม่พอ หรือเกมยังปิดปุ่ม' : 'ถามยืนยันก่อน', async () => {
        const yes = await reviewConfirm(`วาร์ปแบบเสีย Gold · ${a.name}`, [`ปลายทาง: ${r.name}`, `ค่าวาร์ป ${num(w.cost)} Gold`], `ยืนยันเสีย ${num(w.cost)} Gold`);
        if (yes) go(map, r.name, { mode: 'paidWarp', maxGold: w.cost });
      }, !w.disabled) : null,
    ].filter(Boolean);
    out.replaceChildren(el('p', {}, `ปลายทาง: ${r.name}`), list.length ? el('div', { class: 'choices' }, list)
      : el('p', { class: 'hint' }, r.note || (w ? 'ยังอ่านค่าวาร์ปไม่ได้ · ตรวจในหน้าเกม' : 'ยังไม่มีเส้นทางที่ยืนยัน')));
  };
  openModal(title, [el('label', {}, 'ปลายทาง ', sel), el('button', { class: 'primary', onclick: look }, 'ดูทางไป'), out]);
}

let potionList = null;
async function openBuy() {
  potionList = potionList || await dash.invoke('potions');
  const s = (detail && detail.stats) || {};
  const have = Object.fromEntries(((detail && detail.bag) || []).flatMap((b) => (b.ids || []).map((x) => [x.id, x.qty])));
  const sel = el('select', { id: 'buy-item' }, potionList.map((p) => el('option', { value: p.id }, `${p.kind === 'hp' ? '❤ HP' : '💧 MP'} · ${p.name} · ${p.price} Silver${have[p.id] ? ` · มี ${have[p.id]}` : ''}`)));
  const qty = el('input', { type: 'number', id: 'buy-qty', min: '1', max: '999', value: '50' });
  const cost = el('p', { class: 'hint' });
  const upd = () => {
    const p = potionList.find((x) => x.id === sel.value);
    cost.textContent = `ราคาประมาณ ${num(p.price * (Number(qty.value) || 0))} Silver (ราคาจริงตามดัชนีเศรษฐกิจของเซิร์ฟ) · Silver ที่มี ${num(s.silver)}`;
  };
  sel.addEventListener('change', upd); qty.addEventListener('input', upd); upd();
  const result = el('div', { class: 'buy-result' });
  const go = el('button', { class: 'primary', onclick: async () => {
    go.disabled = true;
    const want = Number(qty.value) || 0;
    result.replaceChildren(el('p', { class: 'hint' }, `กำลังซื้อ ${want} ชิ้น (ร้านขายครั้งละไม่เกิน 99 จะซื้อเป็นรอบ ๆ)…`));
    const r = await dash.invoke('game-cmd', selected, 'buy', { itemId: sel.value, qty: want });
    await refreshDetail();
    if (r && r.ok) result.replaceChildren(el('p', { class: r.bought >= want ? 'ok' : 'warn' }, `✔ ได้ ${num(r.bought)} / ${num(want)} ชิ้น${r.note ? ' · ' + r.note : ''}`));
    else result.replaceChildren(el('p', { class: 'bad' }, '✖ ' + ((r && r.error) || 'ซื้อไม่สำเร็จ')));
    go.disabled = false; upd();
  } }, 'ซื้อ');
  const quick = el('div', { class: 'quick' }, [10, 50, 100, 300].map((n) => el('button', { class: 'tiny', onclick: () => { qty.value = n; upd(); } }, String(n))));
  openModal('🧪 ซื้อยา HP/MP', [
    el('p', { class: 'hint' }, 'ซื้อจากร้าน NPC ผ่าน HUD โดยไม่ต้องเปิดหน้าเกม (ตามกฎเกม ใช้ได้กับบัญชี Premium)'),
    el('label', {}, 'ยา ', sel), el('label', {}, 'จำนวน ', qty, quick), cost, go, result,
  ]);
}

const RARITIES = [['normal', 'Normal'], ['magic', 'Magic'], ['rare', 'Rare'], ['epic', 'Epic']];
// what a market answer is really worth: the quote's fair price (median of the real sales, troll sales cut), else the lower of the
// last sale and the cheapest listing - the same reading as the program's own (guard.js priceView / fairPrice)
function worth(p) {
  if (!p) return 0;
  const last = p.last || (p.basis === 'last' ? p.price : 0) || 0; const low = p.low || (p.basis === 'listed' ? p.price : 0) || 0;
  return Math.round(p.q && p.q.fair ? p.q.fair : last && low ? Math.min(last, low) : last || low);
}
function gearList() {
  return ((detail && detail.bag) || []).flatMap((b) => (b.ids || []).filter((x) => x.gear && !x.locked).map((x) => ({ ...x, name: b.name, market: b.market })));
}
function gearCount() { return gearList().length; }
// which piece is which: Thai name, +refine and its lines (many pieces share one name)
const AFX_TH = { atk: 'ATK', atkpct: 'ATK%', matk: 'MATK', matkpct: 'MATK%', crit: 'คริ', critdmg: 'ดาเมจคริ', cdr: 'คูลดาวน์', aspd: 'สปีดตี', str: 'STR', agi: 'AGI', vit: 'VIT', int: 'INT', dex: 'DEX', luk: 'LUK', hp: 'HP', hppct: 'HP%', vsdebuff: 'ดาเมจใส่ดีบัฟ', guard: 'Guard', spellamp: 'Spell Amp', armorpen: 'เจาะเกราะ', p_bleed: 'Rend', p_echo: 'Echo', p_chain: 'Chain', p_expose: 'Sunder', p_bulwark: 'Bulwark', p_haste: 'Frenzy', p_thorns: 'สะท้อน', sturdy: 'Sturdy', evasive: 'หลบ', move: 'วิ่งเร็ว', leech: 'ดูดเลือด', opener: 'ตีแรก' };
function gearLabel(x, name) {
  const id = String(x.id || '');
  const ref = /\+(\d+)/.exec(id.split('|')[0]);
  const lines = ((/\|([^#]*)/.exec(id) || [])[1] || '').split(',').filter(Boolean).map((a) => { const p = a.split(':'); return `${AFX_TH[p[0]] || p[0]} ${p[2] || ''}`.trim(); });
  return { title: `${name}${ref ? ' +' + ref[1] : ''}`, sub: lines.join(' · ') };
}
// sell chosen pieces to the NPC shop (never locked ones; expensive ones are not ticked)
async function openNpcSell() {
  const min = (state && state.settings.highValueGold) || 5000000;
  const ip = (detail && detail.itemPrices) || {};
  // what the NPC pays: the item's base price (the game's data via the wiki) x its colour: Normal 1, Magic 2.5, Rare 6, Epic 16
  const sellTable = await dash.invoke('item-sell').catch(() => ({})); const MULT = { normal: 1, magic: 2.5, rare: 6, epic: 16 };
  const npcOf = (g) => { const base = sellTable[String(g.id || '').replace(/^cash:/, '').split(/[|#+^*~@$&!%]/)[0]]; return base ? Math.round(base * (MULT[g.rarity || 'normal'] || 1)) * (g.qty || 1) : 0; };
  const gear = ((detail && detail.bag) || []).flatMap((b) => (b.ids || []).filter((x) => x.gear && !x.locked).map((x) => ({ ...x, name: b.name })));
  const rows = gear.map((g) => {
    const p = ip[g.id]; const rich = worth(p) >= min; const lb = gearLabel(g, g.name);
    const box = el('input', { type: 'checkbox', value: g.id, 'data-rarity': g.rarity || 'normal', checked: !rich && ['normal', 'magic'].includes(g.rarity || 'normal') ? '' : null });
    return { g, box, row: el('label', { class: 'gearrow' + (rich ? ' rich' : '') }, box,
      el('span', { class: 'rar r-' + (g.rarity || 'normal') }, (RARITIES.find((r) => r[0] === g.rarity) || RARITIES[0])[1]),
      el('span', { class: 'nm' }, (rich ? '💎 ' : '') + lb.title, lb.sub ? el('small', {}, lb.sub) : null),
      el('small', { class: 'pr' }, `${npcOf(g) ? `NPC ~${num(npcOf(g))} G · ` : ''}${worth(p) ? `ตลาด ~${short(worth(p))} G` : g.bound ? 'ผูกตัว (ขายตลาดไม่ได้)' : 'ยังไม่รู้ราคาตลาด'}`)) };
  });
  const count = el('b', {}, '');
  const total = el('small', { class: 'hint' }, '');
  const upd = () => { const on = rows.filter((r) => r.box.checked); count.textContent = String(on.length); total.textContent = ` · NPC จ่ายรวม ~${num(on.reduce((t, r) => t + npcOf(r.g), 0))} G (ก่อนดัชนีเศรษฐกิจ)`; };
  for (const r of rows) r.box.addEventListener('change', upd);
  const pick = (rar, on) => { for (const r of rows) if ((r.g.rarity || 'normal') === rar && !(worth(ip[r.g.id]) >= min)) r.box.checked = on; upd(); };
  upd();
  openModal('🪙 ขายของให้ NPC', [
    el('p', { class: 'hint' }, `ชื่อภาษาไทยตามเกม · ของที่ล็อกในเกมไม่แสดงและไม่ขาย · 💎 = ราคาตลาด ≥ ${short(min)} G (ไม่ติ๊กให้) · ติ๊ก Normal/Magic ไว้ให้ก่อน`),
    el('div', { class: 'lab-row' }, ...['normal', 'magic', 'rare', 'epic'].map((rar) => el('button', { class: 'tiny', onclick: () => pick(rar, !rows.some((r) => (r.g.rarity || 'normal') === rar && r.box.checked)) }, `เลือก/ไม่เลือก ${(RARITIES.find((r) => r[0] === rar) || RARITIES[0])[1]}`))),
    rows.length ? el('div', { class: 'gearlist' }, ...rows.map((r) => r.row)) : el('p', {}, 'ไม่มีอุปกรณ์ที่ขายได้ (ที่ล็อกไว้ไม่นับ)'),
    el('div', { class: 'lab-row' }, el('button', { class: 'primary', onclick: async () => {
      const items = rows.filter((r) => r.box.checked).map((r) => ({ itemId: r.g.id, qty: r.g.qty || 1 }));
      if (!items.length) return;
      const rich = items.filter((x) => worth(ip[x.itemId]) >= min).length;
      if (rich && !(await reviewConfirm('ขายของมีราคาให้ NPC', [`มี ${rich} ชิ้นที่ราคาตลาด ≥ ${short(min)} G`, 'ขายให้ NPC ได้น้อยกว่าตลาดมาก'], 'ขายต่อ'))) return;
      const r = await cmd('sellNpc', { items }); if (r && r.ok) closeModal();
    } }, 'ขายให้ NPC ', count, ' ชิ้น'), total),
  ]);
}

async function openSalvage() {
  const accountId = selected;
  const gear = gearList();
  const list = el('div', { class: 'gearlist' });
  const out = el('div', {});
  let verdicts = null; // id -> { blocked, price }
  const rows = gear.map((g) => {
    const box = el('input', { type: 'checkbox', value: g.id, disabled: '', 'aria-label': `เลือกย่อย ${g.name}`, 'data-rarity': g.rarity || 'normal' });
    const why = el('small', { class: 'hint' }, ' · กำลังอ่านกระเป๋า…');
    return { g, box, why, row: el('label', { class: 'gear' }, box, el('span', { class: 'rar r-' + (g.rarity || 'normal') }, (RARITIES.find((r) => r[0] === g.rarity) || RARITIES[0])[1]), ` ${g.name}`, why) };
  });
  list.replaceChildren(...(rows.length ? rows.map((r) => r.row) : [el('p', {}, 'ไม่มีอุปกรณ์ในกระเป๋าที่ย่อยได้')]));
  // what may be chosen comes from the program's protection rules; the price is only what is already known
  const judge = (g) => (verdicts && verdicts[g.id]) || { blocked: verdicts ? 'ยังไม่มีผลตรวจ' : 'กำลังอ่านกระเป๋า…', price: 0 };
  let busy = false;
  const updateSelection = () => {
    const count = rows.filter((r) => !r.box.disabled && r.box.checked).length;
    go.disabled = busy || !count;
    go.textContent = busy ? 'กำลังตรวจรายการ…' : `ตรวจรายการย่อย (${count})`;
  };
  const refresh = () => {
    for (const r of rows) {
      const j = judge(r.g);
      r.why.textContent = ' · ' + (j.blocked ? 'เก็บไว้ · ' + j.blocked : j.price ? `ราคาที่มี ~${Math.round(j.price).toLocaleString('en-US')} G` : 'ยังไม่มีราคายืนยัน');
      r.row.classList.toggle('keep', !!j.blocked);
      r.box.checked = false; // nothing is chosen for the player
      r.box.disabled = !!j.blocked;
    }
    updateSelection();
  };
  const go = el('button', { class: 'primary', disabled: '', onclick: async () => {
    const ids = rows.filter((r) => !r.box.disabled && r.box.checked).map((r) => r.g.id);
    if (busy || !ids.length) return;
    busy = true;
    updateSelection();
    try {
      const r = await approve('game', { id: accountId, cmd: 'salvage', arg: { itemIds: ids } });
      if (!r.cancelled) showBanner(r.text || r.error || 'ทำไม่สำเร็จ');
      if ((r.ok || r.status === 'partial') && list.isConnected) closeModal();
      if (selected === accountId) await refreshDetail();
    } catch (e) { showBanner(e.message); }
    finally { busy = false; updateSelection(); }
  } }, 'ตรวจรายการย่อย (0)');
  for (const r of rows) r.box.addEventListener('change', updateSelection);
  // pick by grade, like the game's salvage window (only pieces that are not protected)
  const byRarity = el('div', { class: 'quick' }, el('span', { class: 'hint' }, 'เลือกทั้งเกรด: '), RARITIES.map(([r, label]) => {
    const n = gear.filter((g) => (g.rarity || 'normal') === r).length;
    return el('button', { class: 'tiny', disabled: n ? null : '', onclick: () => {
      const these = rows.filter((x) => (x.g.rarity || 'normal') === r && !judge(x.g).blocked).map((x) => x.box);
      const all = these.length && these.every((x) => x.checked);
      these.forEach((x) => { x.checked = !all; });
      updateSelection();
    } }, `${label} (${n})`);
  }));
  openModal(`🔨 ย่อยของ · ${state?.accounts?.find((a) => a.id === accountId)?.name || `บัญชี ${accountId}`}`, [
    el('p', { class: 'hint' }, 'เลือกชิ้นที่จะย่อยเอง แล้วยืนยันก่อนส่ง · ของล็อก ผูกตัว ของสั่งเก็บ ของบอส และของมีของติด (Inscription / Set / ตีบวก / Tidebound) ย่อยไม่ได้ · ย่อยแล้วกู้คืนไม่ได้'),
    gear.length ? byRarity : null,
    list, out,
    gear.length ? go : null,
  ]);
  if (!rows.length) return;
  try {
    const v = await dash.invoke('salvage-verdicts', accountId);
    if (!list.isConnected) return;
    verdicts = v ? Object.fromEntries(v.items.map((x) => [x.id, x])) : {};
  } catch (e) { out.replaceChildren(el('p', {}, '✖ ' + e.message)); verdicts = {}; }
  refresh();
}

// ---------- sell gear on the central market ----------
// turbo refine: pick a piece (in the bag or worn), the target level, then strike as fast as the server answers
async function openTurbo(a) {
  const bag = ((detail && detail.bag) || []).flatMap((b) => (b.ids || []).filter((x) => x.gear).map((x) => ({ id: x.id, name: b.name, where: 'กระเป๋า', locked: x.locked })));
  const worn = await dash.invoke('refine-worn', a.id).catch(() => []);
  const all = [...worn.map((w) => ({ id: w.id, name: w.name, where: 'สวมอยู่ · ' + w.slot })), ...bag];
  const lv = (id) => { const m = /\+(\d+)/.exec(String(id).split('|')[0]); return m ? +m[1] : 0; };
  // the game names +16..+20 "I".."V" (patch 12 Dec; still "+16".."+20" in the item id)
  const lvName = (n) => (n > 15 ? ['I', 'II', 'III', 'IV', 'V'][Math.min(20, n) - 16] : `+${n}`);
  const pick = el('select', { style: 'max-width:100%' }, ...all.map((x, i) => el('option', { value: String(i) }, `${x.name} ${lvName(lv(x.id))} · ${x.where}${x.locked ? ' 🔒' : ''}`)));
  const target = el('input', { type: 'number', min: '1', max: '20', value: '15', style: 'width:64px' });
  const protect = el('input', { type: 'checkbox' }); const drop = el('input', { type: 'checkbox', checked: '' });
  const keep = el('input', { type: 'number', min: '0', step: '100000', value: '0', style: 'width:120px' });
  const status = el('div', { class: 'hint' }, '');
  const go = el('button', { class: 'primary' }, '🔨 เริ่มตีรัว'); const stop = el('button', { class: 'ctl' }, '■ หยุด');
  const paint = () => { const t = ((state.accounts || []).find((x) => x.id === a.id) || {}).turbo; if (!t) { status.textContent = ''; return; }
    status.textContent = `${t.running ? '⚡ กำลังตี' : 'จบ'} · ${lvName(t.level)}/${lvName(t.target)} · ${t.n} ครั้ง (สำเร็จ ${t.ok} · พลาด ${t.fail} · ตก ${t.drop}) · ${t.sec} วิ${t.why ? ' · ' + t.why : ''}`; go.disabled = !!t.running; stop.disabled = !t.running; };
  go.onclick = async () => { const x = all[+pick.value]; if (!x) return; const r = await dash.invoke('refine-start', a.id, { itemId: x.id, target: +target.value, protect: protect.checked, stopOnDrop: drop.checked, keepSilver: +keep.value || 0 }); if (!r.ok) status.textContent = '✖ ' + r.error; };
  stop.onclick = () => dash.invoke('refine-stop', a.id);
  const timer = setInterval(() => { if ($('#modal').hidden) { clearInterval(timer); return; } paint(); }, 500);
  openModal(`🔨 ตีบวกรัว · ${a.name}`, [
    el('p', { class: 'hint' }, 'ส่งคำสั่งตีบวกของเกมชิ้นเดิมซ้ำทันทีที่เซิร์ฟตอบผลครั้งก่อน (ปุ่มตีอัตโนมัติของเกมหน่วงทุกครั้ง) · ใช้ Gold และวัตถุดิบเท่ากับกดปุ่มเอง · หยุดเมื่อถึงเป้า เกมปฏิเสธ (Gold/วัตถุดิบหมด) หรือกดหยุด'),
    all.length ? el('label', {}, 'ชิ้นที่ตี ', pick) : el('p', {}, 'ไม่พบอุปกรณ์'),
    el('p', { class: 'hint' }, 'ต่อจาก +15 ได้อีก 5 ขั้น I–V (ใส่ 16–20) เฉพาะของ Tier 10 ขึ้นไป · ตีครั้งละ Gold ตามสีกรอบ (Normal/Magic 400,000 · Rare 600,000 · Epic 800,000 · Unique 1,000,000) + หินขั้นลึก 1 ก้อน (ใช้ก้อนผูกตัวก่อน) · Fail Stack อยู่กับตัวละคร · โอกาสสำเร็จพื้นฐาน I 5.88% · II 3.85% · III 3.13% · IV 1% · V 0.15% (ข้อมูลจากโค้ดเกม 16 ธ.ค.) ควรตั้ง "หยุดเมื่อ Gold เหลือ" ไว้'),
    el('div', { class: 'ctl-row' }, el('label', {}, 'ตีถึง + ', target), el('label', {}, el('span', {}, ' ใช้ตัวกันลดขั้น '), protect), el('label', {}, el('span', {}, ' หยุดเมื่อตก '), drop)),
    el('label', {}, 'หยุดเมื่อ Gold เหลือ ≤ ', keep, ' (0 = ไม่เช็ค)'),
    el('div', { class: 'ctl-row' }, go, stop), status,
  ]);
  paint();
}

function tradableGear() {
  return ((detail && detail.bag) || []).flatMap((b) => (b.ids || []).filter((x) => x.gear && !x.locked && !x.bound).map((x) => ({ ...x, name: b.name })));
}

// ---------- high-value gear panel: pieces worth >= highValueGold on the central market ----------
function renderHighValue() {
  const min = (state && state.settings.highValueGold) || 5000000;
  const a = state && state.accounts.find((x) => x.id === selected);
  const live = !!a && a.status === 'online';
  const ip = (detail && detail.itemPrices) || {};
  const gear = tradableGear();
  const rich = gear.map((g) => ({ ...g, p: ip[g.id], w: worth(ip[g.id]) })).filter((g) => g.w >= min).sort((x, y) => y.w - x.w);
  const unknown = gear.filter((g) => !ip[g.id]).length;
  const pending = (detail && detail.pending) || [];
  $('#hv-note').textContent = `≥ ${short(min)} G`;
  $('#hv-sum').textContent = rich.length ? `${rich.length} ชิ้น · ${short(rich.reduce((t, g) => t + g.w, 0))} G` : pending.length ? `รอขึ้นตลาด ${pending.length}` : '';
  const key = JSON.stringify([live, min, rich.map((g) => [g.id, g.w]), unknown, pending.map((p) => [p.itemId, p.state, Math.ceil(p.left / 60000)])]);
  rebuild($('#hivalue'), key, () => {
    const out = rich.map((g) => el('div', { class: 'item hv' },
      el('span', { class: 'rar r-' + (g.rarity || 'normal') }, (RARITIES.find((r) => r[0] === g.rarity) || RARITIES[0])[1]),
      el('div', { class: 'nm' }, gearLabel(g, g.name).title, el('small', {}, gearLabel(g, g.name).sub), el('small', {}, g.p.q && g.p.q.fair ? `ราคากลาง ${short(g.w)} G (ขายจริง ${g.p.q.sold14 ?? '?'} ครั้ง/14 วัน)${g.p.q.sellable ? '' : ' · ขายช้า'}${g.p.low ? ` · ถูกสุดตอนนี้ ${short(g.p.low)}` : ''}` : g.p.basis === 'listed' ? `ยังไม่เคยขายออก · ตลาดถูกสุด ${short(g.w)} G · วางขาย ${g.p.stock}` : `ขายจริงล่าสุด ${short(g.p.last || g.p.price)} G${g.p.low ? ` · ตลาดถูกสุดตอนนี้ ${short(g.p.low)}` : ' · ตอนนี้ไม่มีคนวางขาย'}`)),
      live ? el('button', { class: 'tiny', title: 'ลงขายชิ้นนี้ในตลาดกลาง', onclick: () => openMarketSell({ only: [g.id] }) }, '🏪 ขาย') : null));
    if (rich.length > 1 && live) out.push(el('button', { class: 'ctl small', onclick: () => openMarketSell({ only: rich.map((g) => g.id) }) }, `🏪 ลงขายทั้งหมด ${rich.length} ชิ้น`));
    for (const p of pending) {
      const label = { waiting: `⏳ รอขึ้นตลาด ~${Math.max(1, Math.ceil(p.left / 60000))} นาที`, listed: '✔ ขึ้นตลาดแล้ว', notSeen: '❔ ยังไม่เห็นในประกาศของฉัน ลองดูในเกม', failed: '✖ ไม่ได้ลงขาย (ของยังอยู่ในกระเป๋า)' }[p.state] || p.state;
      out.push(el('div', { class: 'item hv pend ' + p.state },
        el('div', { class: 'nm' }, p.name, el('small', {}, `${num(p.unit)} G · ${label}`))));
    }
    if (!out.length) out.push(el('div', { class: 'empty' }, unknown ? `กำลังเช็คราคาตลาดอุปกรณ์ ${unknown} ชิ้น…` : `ไม่มีอุปกรณ์ราคา ≥ ${short(min)} G ในกระเป๋า`));
    else if (unknown) out.push(el('small', { class: 'hint' }, `ยังเช็คราคาไม่ครบ อีก ${unknown} ชิ้น`));
    return out;
  });
}

// ---------- per-account play buttons, market sell, skill spam (these lived in lab.js until 2.1.6 removed it by mistake) ----------
async function openMarketSell(opt = {}) {
  const accountId = selected;
  const gear = tradableGear().filter((g) => !opt.only || opt.only.includes(g.id));
  const minBox = el('input', { type: 'number', min: '0', step: '100000', value: String(state?.settings?.listMin ?? 1000000) });
  const list = el('div', { class: 'gearlist mklist' });
  const out = el('div', { class: 'results' });
  const rows = gear.map((g) => {
    const box = el('input', { type: 'checkbox', 'aria-label': `เลือกลงขาย ${g.name}` });
    const price = el('input', { type: 'number', min: '1', step: '1', class: 'mkprice', placeholder: 'ราคา', 'aria-label': `ราคาลงขาย ${g.name}` });
    const info = el('small', { class: 'hint' }, 'กำลังถามราคาตลาด…');
    const res = el('small', {});
    const row = el('div', { class: 'mkrow' }, box, el('span', { class: 'rar r-' + (g.rarity || 'normal') }, (RARITIES.find((r) => r[0] === g.rarity) || RARITIES[0])[1]),
      el('div', { class: 'bn' }, g.name, info, res), price, el('span', { class: 'hint' }, 'G'));
    return { g, box, price, info, res, row, filled: false, edited: false, picked: false };
  });
  list.replaceChildren(...(rows.length ? rows.map((r) => r.row) : [el('p', {}, 'ไม่มีอุปกรณ์ที่ลงขายได้ (ของที่ล็อกหรือผูกตัวไม่แสดง)')]));
  const G = (n) => num(n) + ' G';
  let prices = detail?.itemPrices || {}, busy = false;
  const summary = el('p', { class: 'hint' });
  const updateSelection = () => {
    const chosen = rows.filter((r) => r.box.checked && !r.box.disabled);
    const total = chosen.reduce((sum, r) => sum + (Number(r.price.value) || 0), 0);
    summary.textContent = `เลือก ${chosen.length} รายการ · ยอดตั้งขาย ${G(total)}`;
    go.disabled = busy || !chosen.length;
  };
  const fill = () => {
    const min = Number(minBox.value) || 0;
    for (const r of rows) {
      const p = prices[r.g.id];
      if (!p || r.box.disabled) continue;
      // the same quote the bag run lists at (game-adapter marketQuote): median of the real sales, 1% under a cheaper realistic listing
      const q = p.q; const last = p.last || (p.basis === 'last' ? p.price : 0); const low = p.low || (p.basis === 'listed' ? p.price : 0);
      const ask = q && q.ask ? Math.round(q.ask) : last && low ? Math.min(last, low) : last || (low ? low - 1 : 0);
      const quoteAt = p.qAt ?? p.at;
      const now = Date.now();
      const freshSales = q?.src === 'sales' && Number.isFinite(quoteAt) && quoteAt <= now && now - quoteAt < 30 * 60000;
      r.filled = freshSales;
      r.info.textContent = (q && !freshSales ? 'ข้อมูลยังไม่ยืนยันหรือราคาเก่า · ' : '') + (q && q.fair
        ? `ราคากลาง ${G(Math.round(q.fair))} (ขายจริง ${q.sold14 ?? '?'} ครั้ง/14 วัน)${low ? ` · ถูกสุดตามข้อมูล ${G(low)}` : ''}${!freshSales ? '' : q.sure ? ` · แนะนำตั้ง ${G(ask)}` : ` · ขายไม่แน่นอน: ${q.sureWhy || q.why || 'รอดูตลาด'}`}`
        : last || low ? `ตลาด: ${last ? `ขายล่าสุด ${G(last)}` : 'ยังไม่เคยขายออก'}${low ? ` · ถูกสุดตอนนี้ ${G(low)}` : ''} · ขาย 7 วัน ${p.vol7 || 0}` : 'ยังไม่มีข้อมูลซื้อขายสำหรับชนิดและเกรดนี้');
      if (!r.edited) r.price.value = freshSales && ask > 0 ? String(ask) : '';
      if (!r.picked) r.box.checked = freshSales && !!q.sure && ask > 0 && ask >= min;
    }
    updateSelection();
  };
  minBox.addEventListener('change', fill);
  const go = el('button', { class: 'primary', disabled: '', onclick: async () => {
    if (busy) return;
    fill();
    const pick = rows.filter((r) => r.box.checked && !r.box.disabled);
    if (!pick.length) return;
    const bad = pick.find((r) => !Number.isSafeInteger(Number(r.price.value)) || Number(r.price.value) < 1);
    if (bad) { out.replaceChildren(el('p', {}, `ใส่ราคาให้ ${bad.g.name} ก่อน`)); return; }
    // one confirm step for the whole list (approvals.js): every piece, its price and the market fee
    for (const r of pick) r.res.textContent = ' · รอยืนยัน…';
    busy = true;
    updateSelection();
    let all;
    try {
      all = await approve('game', { id: accountId, cmd: 'marketList', arg: { items: pick.map((r) => ({ itemId: r.g.id, qty: 1, unitPrice: Number(r.price.value) })) } });
    } catch (e) { all = { ok: false, error: e.message }; }
    finally { busy = false; updateSelection(); }
    if (!all.ok && !all.results) { for (const r of pick) r.res.textContent = ''; out.replaceChildren(el('p', {}, all.error || 'ไม่ได้ลงขาย')); return; }
    for (const r of pick) {
      const x = (all.results || []).find((y) => y.itemId === r.g.id) || { ok: false, error: 'ไม่ได้ลง (ของเปลี่ยนไปหรือลงขายไม่ได้ ดูเหตุผลในหน้ายืนยัน)' };
      const pending = x.unsure || (!x.ok && x.pending);
      r.res.textContent = pending ? ' · ⏳ รอตลาดยืนยัน' : x.ok ? ' · ✔ เกมรับคำสั่งตั้งขายแล้ว' : ` · ✖ ${x.error || 'ไม่สำเร็จ'}`;
      r.res.className = pending ? 'res hint' : x.ok ? 'res ok' : 'res bad';
      r.box.checked = false;
      r.picked = true;
      if (pending || x.ok) { r.box.disabled = true; r.price.disabled = true; }
    }
    out.replaceChildren(el('p', { class: 'hint' }, all.text || 'ดูผลของแต่ละรายการด้านบน'));
    updateSelection();
  } }, 'ตรวจรายการลงขาย');
  for (const r of rows) {
    r.box.addEventListener('change', () => { r.picked = true; updateSelection(); });
    r.price.addEventListener('input', () => { r.edited = true; updateSelection(); });
  }
  openModal(`🏪 ลงขายตลาดกลาง · ${state?.accounts?.find((a) => a.id === accountId)?.name || `บัญชี ${accountId}`}`, [
    el('p', { class: 'hint' }, 'โปรแกรมแนะนำราคาและเลือกเฉพาะชิ้นที่มีประวัติขายล่าสุดและมีแนวโน้มขายออก ราคาที่พิมพ์เองจะแสดงให้ตรวจอีกครั้งก่อนส่ง'),
    el('label', {}, 'ติ๊กอัตโนมัติเมื่อราคาตลาด ≥ ', minBox, ' G'),
    list, rows.length ? summary : null, rows.length ? go : null, out,
  ]);
  if (rows.length) {
    fill();
    const itemIds = rows.filter((r) => !r.filled).map((r) => r.g.id);
    if (!itemIds.length) return;
    try {
      await dash.invoke('game-cmd', accountId, 'priceAll', { itemIds });
      for (let i = 0; i < 20 && list.isConnected && !$('#modal').hidden && rows.some((r) => !r.filled && !r.box.disabled); i++) {
        const snapshot = await dash.invoke('detail', accountId); // eslint-disable-line no-await-in-loop
        if (!list.isConnected || $('#modal').hidden) return;
        prices = snapshot?.itemPrices || {};
        if (!busy) fill();
        if (rows.every((r) => r.filled || r.box.disabled)) break;
        await new Promise((resolve) => setTimeout(resolve, 700)); // eslint-disable-line no-await-in-loop
      }
      if (!list.isConnected || $('#modal').hidden) return;
      for (const r of rows) if (!r.filled && !prices[r.g.id]) r.info.textContent = 'ยังไม่มีราคาล่าสุดจากตลาด';
    } catch (e) { if (list.isConnected) out.replaceChildren(el('p', { class: 'hint' }, e.message)); }
  }
}

// skill spam: skill keys, one of two per account: repeat the chosen hotbar keys, or a macro (slots in order, each with its own wait)
function openSpam(a) {
  const cur = a.spam || { on: false, slots: [], everyMs: 300 };
  let mode = cur.mode === 'macro' ? 'macro' : 'repeat';
  const picks = new Set(cur.slots || []);
  const steps = (cur.steps || []).map((x) => ({ slot: x.slot, waitMs: x.waitMs }));
  const names = new Map(); // slot -> skill name, when the game lets us read it (the number alone always works)
  const label = (n) => (names.get(n) ? `${n} · ${names.get(n)}` : n === 9 ? '9 (Ult)' : String(n));
  const chips = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => {
    const b = el('button', { class: 'ctl spam-key' + (picks.has(n) ? ' on' : ''), 'aria-pressed': String(picks.has(n)), title: n === 9 ? 'ช่อง 9 = Ultimate ของคลาส 2' : `ปุ่ม ${n} บนแถบสกิล` }, label(n));
    b.onclick = () => { if (picks.has(n)) picks.delete(n); else picks.add(n); b.classList.toggle('on', picks.has(n)); b.setAttribute('aria-pressed', String(picks.has(n))); };
    return b;
  });
  const speed = el('select', {}, ...[[200, 'ถี่มาก (0.2 วิ)'], [300, 'ปกติ (0.3 วิ)'], [500, 'ช้า (0.5 วิ)'], [1000, 'ช้ามาก (1 วิ)']].map(([v, t]) => el('option', { value: String(v), selected: Number(cur.everyMs) === v ? '' : null }, t)));
  const list = el('ol', { class: 'spam-steps' });
  const draw = () => {
    list.replaceChildren(...steps.map((s, i) => el('li', { class: 'ctl-row' }, el('b', {}, `ช่อง ${label(s.slot)}`),
      el('label', {}, 'รอ ', el('input', { type: 'number', class: 'w100', min: '0.15', max: '60', step: '0.05', value: String(s.waitMs / 1000), onchange: (e) => { s.waitMs = Math.round((Number(e.target.value) || 1) * 1000); } }), ' วิ'),
      el('button', { class: 'ctl', disabled: i === 0 ? '' : null, 'aria-label': `เลื่อนขั้น ${i + 1} ขึ้น`, onclick: () => { [steps[i - 1], steps[i]] = [steps[i], steps[i - 1]]; draw(); } }, '↑'),
      el('button', { class: 'ctl', 'aria-label': `ลบขั้น ${i + 1}`, onclick: () => { steps.splice(i, 1); draw(); } }, '✕'))));
  };
  const adders = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => el('button', { class: 'ctl spam-key', title: `เพิ่มช่อง ${n} ต่อท้าย`, onclick: () => { if (steps.length < 30) { steps.push({ slot: n, waitMs: 1000 }); draw(); } } }, `+ ${n}`));
  const loop = el('input', { type: 'checkbox', checked: cur.loop === false ? null : '' });
  const repeatPane = el('div', {}, el('div', { class: 'ctl-row' }, ...chips), el('label', {}, 'ความถี่ ', speed));
  const macroPane = el('div', {}, el('p', { class: 'hint' }, 'กดช่องตามลำดับที่ต้องการ (ช่องเดิมซ้ำได้) แล้วตั้งเวลารอหลังแต่ละขั้น'), el('div', { class: 'ctl-row' }, ...adders), list, el('label', {}, loop, ' วนซ้ำ (ไม่ติ๊ก = เล่นครั้งเดียว)'));
  const tabs = [['repeat', 'กดสกิลซ้ำ'], ['macro', 'มาโคร']].map(([m, t]) => el('button', { class: 'ctl', onclick: () => pick(m) }, t));
  const pick = (m) => { mode = m; repeatPane.hidden = m !== 'repeat'; macroPane.hidden = m !== 'macro'; tabs.forEach((b, i) => { const on = (i === 1) === (m === 'macro'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }); };
  const problem = el('p', { class: 'hint', role: 'alert' }, '');
  const save = async (on) => {
    const r = await dash.invoke('spam-set', a.id, { on, mode, slots: [...picks], everyMs: +speed.value, steps, loop: loop.checked }).catch(() => ({ ok: false, error: 'บันทึกไม่สำเร็จ' }));
    if (r && r.ok === false) { problem.textContent = r.error; return; } // the dialog stays so it can be put right
    closeModal(); // the button on the account shows the new state
  };
  dash.invoke('spam-slots', a.id).then((found) => {
    for (const x of found || []) { const b = chips[x.slot - 1]; if (!b || !x.name) continue; names.set(x.slot, x.name); b.textContent = `${label(x.slot)}${x.auto ? '' : ' (AUTO ไม่ใช้)'}`; }
    draw();
  }).catch(() => {});
  draw(); pick(mode);
  openModal(`⚡ สกิลและมาโคร · ${a.name}`, [
    el('p', { class: 'hint' }, 'โปรแกรมกดเฉพาะปุ่มสกิลบนแถบสกิล ใช้ได้ทั้งตอน AUTO เปิดและปิด ไม่เปิด AUTO ไม่เลือกเป้าหมาย ไม่สั่งเดิน · คูลดาวน์เป็นไปตามเกม'),
    el('div', { class: 'ctl-row' }, ...tabs), repeatPane, macroPane, problem,
    el('p', { class: 'hint' }, 'พักเองตอนตาย พักจอ เดินทาง ฝากคลัง พิมพ์ในเกม หรือมีหน้าต่างยืนยันเปิดอยู่ · ตั้งแยกต่อบัญชี'),
    el('div', { class: 'ctl-row' },
      el('button', { class: 'primary', onclick: () => save(true) }, '▶ เปิด'),
      el('button', { class: 'ctl', onclick: () => save(false) }, '■ หยุด')),
  ]);
}

// the play buttons stay in view; "items & money" and "build" fold under one line (opened state remembered)
let ctlMoreOpen = (() => { try { return localStorage.getItem('ctl-more') === '1'; } catch { return false; } })();
function foldMore(nodes) {
  const groups = nodes.filter((n) => n && n.classList && n.classList.contains('ctl-group'));
  if (groups.length < 2) return nodes;
  const more = el('details', { class: 'ctl-more', ...(ctlMoreOpen ? { open: '' } : {}) }, el('summary', {}, '💰 ของและเงิน'), ...groups.slice(1));
  more.addEventListener('toggle', () => { ctlMoreOpen = more.open; try { localStorage.setItem('ctl-more', ctlMoreOpen ? '1' : ''); } catch { /* */ } });
  return nodes.filter((n) => !groups.slice(1).includes(n)).flatMap((n) => (n === groups[0] ? [n, more] : [n]));
}
function renderControls(a) {
  const s = (detail && detail.stats) || {};
  const live = a.status === 'online';
  const etc = ((detail && detail.bag) || []).filter((it) => it.ids && it.ids.some((x) => /^drop_/.test(x.id)));
  const etcQty = etc.reduce((t, it) => t + it.qty, 0);
  const key = JSON.stringify([a.id, live, s.auto, s.sleeping, s.dead, etcQty, !!s.premium, gearCount(), tradableGear().length, a.autoRespawn, a.bounty, a.deaths && a.deaths.perHour, a.driver, a.spam, a.premium, a.premiumMode, a.premiumGame, a.turbo && [a.turbo.running, a.turbo.level], a.trip, a.farmSpot]);
  rebuild($('#d-controls'), key, () => foldMore(live ? [
    el('div', { class: 'ctl-group' }, el('div', { class: 'ctl-gh' }, '▶ การเล่น'), el('div', { class: 'ctl-row' },
      el('button', { class: 'ctl' + (s.auto ? ' on' : ''), title: 'เปิด/ปิด AUTO ของเกม (เหมือนกดปุ่ม AUTO ในเกม)', onclick: () => cmd('auto') }, s.auto ? '■ AUTO เปิดอยู่' : '▶ AUTO ปิดอยู่'),
      el('button', { class: 'ctl', title: 'โหมดพักจอของเกม: จอมืด ประหยัดเครื่อง AUTO ทำงานต่อ (กลับมาได้ที่หน้าเกม กดค้าง 3 วิ)', onclick: () => cmd('sleep') }, s.sleeping ? '☾ พักจออยู่' : '☾ พักจอ'),
      s.dead ? el('button', { class: 'ctl danger', title: 'เลือกเกิดที่เดิมหรือกลับเมือง', onclick: () => openRespawn(a) }, '✚ ฟื้นคืนชีพ') : null,
      el('button', { class: 'ctl' + (a.premium ? ' on' : ''), title: 'Premium ของบัญชีนี้: ใช้ตัดสินใจหลายระบบ (เกิดที่เดิม วาร์ปฟรี ซื้อ/ขายผ่าน HUD วาร์ปเข้าเมืองก่อนบอสโลก) · กดเพื่อสลับ: อัตโนมัติ (ตามที่เกมบอก) → มี → ไม่มี',
        onclick: () => dash.invoke('account-premium', a.id, a.premiumMode === 'auto' || !a.premiumMode ? 'yes' : a.premiumMode === 'yes' ? 'no' : 'auto') },
        `👑 Premium: ${a.premiumMode === 'yes' ? 'มี (ตั้งเอง)' : a.premiumMode === 'no' ? 'ไม่มี (ตั้งเอง)' : `อัตโนมัติ · ${a.premiumGame === true ? 'มี' : a.premiumGame === false ? 'ไม่มี' : 'ยังไม่รู้ = ถือว่ามี'}`}`),
      el('button', { class: 'ctl' + (a.spam && a.spam.on ? ' on' : ''), title: 'กดสกิลซ้ำหรือเล่นมาโคร ใช้ได้แม้ปิด AUTO' + (a.spam && a.spam.on && a.spam.state ? ` · ตอนนี้: ${a.spam.state}` : ''), onclick: () => openSpam(a) },
        a.spam && a.spam.on ? `⚡ ${a.spam.mode === 'macro' ? 'มาโคร' : `สแปมสกิล ${a.spam.slots.join(' ')}`}${a.spam.state ? ' · ' + a.spam.state : ''}` : a.spam && a.spam.state === 'จบแล้ว' ? '⚡ มาโครจบแล้ว' : '⚡ สกิล / มาโคร'),
      el('button', { class: 'ctl', title: 'เลือกแมพปลายทาง แล้วเลือกวาร์ปหรือเดินตามที่แผนที่โลกของเกมมีให้', onclick: () => openTravel(a) }, '🧭 เดินทาง'),
      farmButtons(a),
      a.autoRespawn ? el('span', { class: 'ctl-chip' + (a.autoRespawn.on ? ' on' : ''), title: a.autoRespawn.on ? 'ตัวเลือก "เกิดที่เดิมอัตโนมัติ" ของเกมเปิดอยู่ · ตายตอน AUTO ในแมพฟิลด์ = ลุกที่เดิม' : 'เปิดตัวเลือกของเกมไม่ได้' }, a.autoRespawn.on ? `↺ เกิดที่เดิม: เปิด${a.autoRespawn.count ? ` (${a.autoRespawn.count} ครั้ง)` : ''}` : (a.autoRespawn.why === 'premium' ? '↺ เกิดที่เดิม: ต้อง Premium' : '↺ เกิดที่เดิม: -')) : null,
      el('button', { class: 'ctl' + (a.bounty && a.bounty.on ? ' on' : ''), title: 'ทำค่าหัวรายวันเอง: เดินทางไปแมพของแต่ละใบ (ปุ่มเดินทางของเกม) ยืนข้างมอนแล้วเปิด AUTO ครบ 40 ตัวรับรางวัลแล้วไปใบต่อไป · ข้ามใบที่มอนเลเวลสูงกว่าตัวละคร', onclick: () => dash.invoke('bounty', a.id, !(a.bounty && a.bounty.on)) }, a.bounty && a.bounty.on ? '■ หยุดทำค่าหัว' : '📜 ทำค่าหัวอัตโนมัติ'),
      el('button', { class: 'ctl', title: 'กำไรต่อชั่วโมงของทุกแมพที่ตัวละครนี้เคยฟาร์ม (ใกล้เลเวลตอนนี้) · ย้ายแมพเองในเกม', onclick: () => openFarmMaps(a.id) }, '📊 แมพที่เคยฟาร์ม'),
      el('button', { class: 'ctl', title: 'รับของในจดหมาย ภารกิจรายวัน/รายสัปดาห์ของ Pass และรางวัล Tier ของ Pass ที่พร้อมรับ (เหมือนกดปุ่มรับในเกม)', onclick: async (e) => { e.target.disabled = true; const r = await dash.invoke('claim-rewards', a.id); showBanner(r && r.ok ? `🎁 รับแล้ว: จดหมาย ${r.mail} · ภารกิจ ${r.daily + r.weekly} · Tier ของ Pass` : (r && r.error) || 'รับของไม่สำเร็จ'); setTimeout(() => { $('#banner').hidden = true; }, 3000); e.target.disabled = false; } }, '🎁 รับของทั้งหมด'))),
    el('div', { class: 'ctl-group' }, el('div', { class: 'ctl-gh' }, '💰 ของและเงิน'), el('div', { class: 'ctl-row' },
      el('button', { class: 'ctl', disabled: canSell() ? null : '', title: canSell() ? 'ซื้อยา HP/MP จากร้าน NPC โดยไม่ต้องเปิดหน้าเกม' : SELL_RULE, onclick: () => openBuy() }, '🧪 ซื้อยา'),
      el('button', { class: 'ctl' + (a.turbo && a.turbo.running ? ' on' : ''), title: 'ตีบวกชิ้นที่เลือกรัวๆ ทันทีที่เซิร์ฟตอบ จนถึงเป้า', onclick: () => openTurbo(a) }, a.turbo && a.turbo.running ? `🔨 ตีรัว +${a.turbo.level}/${a.turbo.target}` : '🔨 ตีบวกรัว'),
      el('button', { class: 'ctl', disabled: tradableGear().length ? null : '', title: 'ลงขายอุปกรณ์ในตลาดกลาง ดูราคาตลาดตามชนิด+เกรดก่อน', onclick: () => openMarketSell() }, `🏪 ลงขายตลาดกลาง (${tradableGear().length})`),
      el('button', { class: 'ctl', disabled: gearCount() ? null : '', title: 'แยกชิ้นอุปกรณ์ในกระเป๋า (ของที่ล็อกไว้ในเกมจะไม่ถูกย่อย)', onclick: () => openSalvage() }, `🔨 ย่อยของ (${gearCount()})`),
      el('button', { class: 'ctl', disabled: etcQty && canSell() ? null : '', title: canSell() ? 'ขายของดรอปจากมอน (ETC) ทั้งหมดให้ NPC' : SELL_RULE, onclick: () => {
      cmd('sellEtc', {}); // the confirm step lists every stack
    } }, `🪙 ขาย ETC ทั้งหมด (${num(etcQty)})`),
      el('button', { class: 'ctl', disabled: gearCount() && canSell() ? null : '', title: canSell() ? 'เลือกอุปกรณ์ที่ล้นกระเป๋าขายให้ NPC (ชื่อไทย มี +ตีบวก และออฟชั่นบอกว่าชิ้นไหน · ของล็อกไม่แสดง · ของแพงไม่ติ๊กให้)' : SELL_RULE, onclick: () => openNpcSell() }, `🪙 ขายอุปกรณ์ให้ NPC (${gearCount()})`))),
    tripLine(a),
    a.driver || (a.deaths && a.deaths.perHour >= 5) || (a.bounty && (a.bounty.on || a.bounty.note)) ? el('div', { class: 'ctl-status' }, a.driver ? el('span', { class: 'ctl-chip on', title: 'ระบบที่กำลังคุมตัวละครนี้อยู่ ระบบอื่นที่สำคัญน้อยกว่าจะรอ: Raid > ค่าหัว > ตีบวก > แก้ AUTO ค้าง/คืนแรม' }, `🎮 กำลัง${a.driver}`) : null, a.deaths && a.deaths.perHour >= 5 ? el('span', { class: 'ctl-chip' + (a.deaths.feePerHour > a.deaths.silverPerHour * 0.1 ? ' warn' : ''), title: 'ตายบ่อยในแมพนี้: ทุกครั้งที่ตายเสียเวลาตี และเกิดที่เดิมในแมพฟิลด์เสีย 5,000 G ต่อครั้ง · ถ้าค่าเกิดเกิน 10% ของรายได้ ลองเพิ่ม HP/VIT หรือย้ายไปแมพที่มอนเบาลง' }, `☠ ตาย ${a.deaths.perHour}/ชม. · ค่าเกิด ~${num(a.deaths.feePerHour)} G/ชม.${a.deaths.silverPerHour ? ` (${Math.round(a.deaths.feePerHour / a.deaths.silverPerHour * 100)}% ของรายได้)` : ''}`) : null, a.bounty && (a.bounty.on || a.bounty.note) ? el('span', { class: 'ctl-chip' + (a.bounty.on ? ' on' : ''), title: 'ค่าหัวรายวัน' }, `📜 ${a.bounty.note || a.bounty.phase}${a.bounty.done ? ` · รับแล้ว ${a.bounty.done}` : ''}`) : null) : null,
  ] : [el('span', { class: 'hint' }, a.status === 'closed' ? 'เปิดเกมเพื่อใช้ปุ่มควบคุม' : 'ปุ่มควบคุมใช้ได้เมื่อเข้าเกมแล้ว')]));
}

// ---------- top level ----------
// Draw at most once per animation frame, whatever triggered it
let renderQueued = false;
function render() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; renderNow(); });
}

function renderNow() {
  if (!state || editing) return;
  if (!state.accounts.some((a) => a.id === selected)) selected = state.accounts.length ? state.accounts[0].id : null;
  // account list: rebuild only when something on it changed
  const listKey = JSON.stringify([selected, state.accounts.map((a) => [a.id, a.name, a.status, a.alerts, a.memoryMB, a.compat && a.compat.ok, a.summary && a.summary.rewards, a.summary && [a.summary.name, a.summary.level, a.summary.ping, Math.round(a.summary.expPerHour || 0), Math.round(pct(a.summary.hp, a.summary.maxHp)), Math.round(pct(a.summary.sp, a.summary.maxSp)), Math.round(expPctOf(a.summary)), Math.round((a.summary.goldPerHour || 0) / 10000)]])]);
  rebuild($('#accounts'), listKey, () => state.accounts.map(accountCard));
  $('#add').disabled = state.accounts.length >= state.maxAccounts;

  const live = state.accounts.filter((a) => a.status === 'online' || a.status === 'demo');
  $('#k-online').textContent = `${live.length} / ${state.accounts.length}`;
  const sum = (f) => live.reduce((t, a) => t + (typeof a.summary[f] === 'number' ? a.summary[f] : 0), 0);
  $('#k-silver').textContent = live.length ? num(sum('silver')) : '-';
  $('#k-silver-run').textContent = live.length ? signed(sum('silverToday')) : '-';
  const u = state.update || {};
  renderUpdate(u);
  if (u.current) $('#app-ver').textContent = 'v' + u.current;
  const ub = $('#update-btn');
  ub.hidden = !['available', 'downloading', 'ready', 'installing'].includes(u.status);
  ub.replaceChildren(el('span', {}, '⬆'), el('small', {}, u.status === 'downloading' ? `${u.percent}%` : u.status === 'installing' ? 'ติดตั้ง…' : `v${u.version}`));
  $('#k-income').textContent = live.length ? short(sum('incomePerHour')) : '-';
  const online = Math.max(0, ...state.accounts.map((x) => (x.summary && x.summary.online) || 0));
  $('#k-server').textContent = online ? num(online) : '-';

  const a = state.accounts.find((x) => x.id === selected);
  $('#detail').hidden = !a;
  renderEvents();
  if (typeof studioRender === 'function') studioRender();
  // the character page is built only while it is on screen (the monitor, the logbook ... need none of it)
  if (!charShown() || (typeof sleepOn !== 'undefined' && sleepOn)) return;
  if (a) {
    renderCompat(a);
    renderProfile(a);
    renderControls(a);
    renderLogs();
    renderMap();
    renderBag();
    renderAdvice(); renderHealth();
  }
  renderBosses();
  renderHighValue();
}

async function refreshDetail() {
  if (selected == null) { detail = null; return; }
  const id = selected;
  const d = await dash.invoke('detail', id);
  if (id === selected) { detail = d; render(); }
}

function showBanner(text) {
  const b = $('#banner');
  b.textContent = text;
  b.hidden = false;
  clearTimeout(showBanner.t);
  showBanner.t = setTimeout(() => { b.hidden = true; }, 10000);
}

$('#update-btn').addEventListener('click', () => { updOpen = true; renderUpdate((state && state.update) || {}); });
// ---------- update card ----------
let updOpen = false; // the update card: only when the player opens it
function renderUpdate(u) {
  const box = $('#upd');
  // shown only when the player opens it (the ⬆ button on the rail): no update pops up, downloads or installs by itself
  const show = updOpen && (u.status === 'available' || u.status === 'downloading' || u.status === 'ready' || u.status === 'installing');
  box.hidden = !show;
  if (!show) return;
  $('#upd-cur').textContent = 'v' + (u.current || '');
  $('#upd-new').textContent = 'v' + (u.version || '');
  const notes = (u.notes || '').split(/\n+/).map((x) => x.replace(/^[-*•]\s*/, '').trim()).filter((x) => x && !/^(Co-Authored-By|Claude-Session)/i.test(x) && !/^BinderDash \d/.test(x)).slice(0, 12);
  $('#upd-notes').replaceChildren(...(notes.length ? [el('div', { class: 'upd-sub' }, 'มีอะไรใหม่'), el('ul', {}, ...notes.map((n) => el('li', {}, n)))] : [el('div', { class: 'hint' }, 'ปรับปรุงและแก้ไขข้อผิดพลาด · ดูรายละเอียดบน GitHub')]));
  const busy = u.status === 'downloading' || u.status === 'installing';
  $('#upd-bar').hidden = !busy;
  $('#upd-fill').style.width = (u.status === 'ready' || u.status === 'installing' ? 100 : u.percent || 0) + '%';
  $('#upd-status').textContent = u.status === 'downloading' ? `กำลังดาวน์โหลด ${u.percent || 0}%…` : u.status === 'ready' ? 'ดาวน์โหลดเสร็จแล้ว · กดติดตั้ง: เช็คอีกครั้งว่ามีเวอร์ชันใหม่กว่าไหม ถ้ามีจะโหลดตัวล่าสุดแทนแล้วติดตั้งทีเดียว (โปรแกรมเปิดใหม่ เกมทุกตัวเปิดกลับเองในราว 1 นาที) · ปิด "ภายหลัง" ไว้ก็ได้ ไม่ติดตั้งเอง' : 'กดแล้วโหลดเวอร์ชันล่าสุดทีเดียว (ข้ามเวอร์ชันได้ ไม่ต้องไล่ทีละตัว) ติดตั้งแล้วเปิดใหม่ในราว 1 นาที · บัญชีที่เปิดอยู่จะเปิดกลับให้';
  // clickable while downloading too: the click means "install as soon as the newest one is in" (the program looks once more first)
  $('#upd-go').disabled = u.status === 'installing'; $('#upd-later').disabled = u.status === 'installing';
  $('#upd-go').textContent = u.status === 'ready' ? '🔄 ติดตั้งเวอร์ชันล่าสุดเลย' : u.status === 'downloading' ? '⏩ ติดตั้งทันทีที่โหลดเสร็จ' : u.status === 'installing' ? 'กำลังติดตั้ง…' : 'อัปเดตเป็นเวอร์ชันล่าสุด';
  if (u.manualOnly) { $('#upd-status').textContent = 'macOS: กดแล้วจะเปิดหน้าดาวน์โหลด · โหลดไฟล์ .dmg ใหม่ ปิดโปรแกรม แล้วลาก BinderDash ทับของเดิมในโฟลเดอร์ Applications'; $('#upd-go').textContent = 'ดาวน์โหลด .dmg ใหม่'; }
}
$('#upd-go').addEventListener('click', () => dash.invoke('update-now'));
$('#upd-later').addEventListener('click', () => { updOpen = false; $('#upd').hidden = true; });
$('#upd-notes-link').addEventListener('click', () => dash.invoke('open-release'));
// send chat from the Dashboard
function syncChatTo() { $('#chat-to').hidden = $('#chat-ch').value !== 'whisper'; }
$('#chat-ch').addEventListener('change', syncChatTo);
$('#chat-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('#chat-text').value.trim();
  if (!text) return;
  const r = await cmd('chat', { channel: $('#chat-ch').value, text, to: $('#chat-to').value });
  if (r && r.ok) $('#chat-text').value = '';
});
syncChatTo();
// double-click an account = go to its game (opens it if closed)
$('#accounts').addEventListener('dblclick', (e) => {
  const card = e.target.closest('.acc');
  if (!card || e.target.closest('.acc-name')) return;
  const id = Number(card.dataset.id); const a = state.accounts.find((x) => x.id === id);
  dash.invoke(a && a.status === 'closed' ? 'open' : 'show', id);
});
// Ctrl+1..9: pick an account
addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || !/^[1-9]$/.test(e.key) || !state) return;
  const a = state.accounts[Number(e.key) - 1];
  if (a) { selected = a.id; detail = null; render(); refreshDetail(); e.preventDefault(); }
});
function selectAccount(id) { if (id !== selected) { selected = id; detail = null; render(); refreshDetail(); } }
// select an account on pointerdown (cards are redrawn often)
$('#accounts').addEventListener('pointerdown', (e) => {
  const card = e.target.closest('.acc');
  if (!card || e.target.tagName === 'INPUT') return;
  const id = Number(card.dataset.id);
  if (id !== selected) { selected = id; detail = null; render(); refreshDetail(); }
});
$('#add').addEventListener('click', async () => {
  const id = await dash.invoke('add');
  if (id === false) showBanner('เพิ่มได้สูงสุด 10 บัญชี');
  else { selected = id; refreshDetail(); }
});
// Chat panel can be collapsed to a slim strip (remembered on this PC)
function setChatMin(on) {
  document.querySelector('.logs').classList.toggle('chat-min', on);
  $('#chat-toggle').textContent = on ? '◂ แชท' : 'ย่อ ▸';
  try { localStorage.setItem('chatMin', on ? '1' : ''); } catch { /* storage off */ }
}
$('#chat-toggle').addEventListener('click', (e) => { e.stopPropagation(); setChatMin(!document.querySelector('.logs').classList.contains('chat-min')); });
$('#chat-panel').addEventListener('click', () => { if (document.querySelector('.logs').classList.contains('chat-min')) setChatMin(false); });
try { setChatMin(localStorage.getItem('chatMin') === '1'); } catch { /* storage off */ }





// ---------- real-time market watch ----------
// the bag can take the whole right column (other panels step aside) and come back
{
  let max = false; try { max = localStorage.getItem('bag-max') === '1'; } catch { /* */ }
  const apply = () => { document.querySelector('.rightcol').classList.toggle('bag-max', max); $('#bag-max').textContent = max ? '⤡' : '⤢'; if (max) document.querySelector('.bag').classList.remove('folded'); };
  $('#bag-max').addEventListener('click', (e) => { e.stopPropagation(); max = !max; try { localStorage.setItem('bag-max', max ? '1' : ''); } catch { /* */ } apply(); });
  apply();
}
// right-column panels fold by clicking their title (remembered per panel)
for (const sec of document.querySelectorAll('[data-fold]')) {
  const key = 'fold-' + sec.dataset.fold;
  const h = sec.querySelector('h3');
  const set = (on) => { sec.classList.toggle('folded', on); try { localStorage.setItem(key, on ? '1' : ''); } catch { /* private window */ } };
  let saved = false; try { saved = localStorage.getItem(key) === '1'; } catch { /* ignore */ }
  set(saved);
  h.classList.add('foldable'); h.title = 'คลิกเพื่อย่อ/ขยาย';
  h.addEventListener('click', (e) => { if (e.target.closest('button,input')) return; set(!sec.classList.contains('folded')); });
}

dash.onState((s) => { state = s; render(); if (sleepOn) renderSleep(); });
dash.invoke('state').then((s) => { state = s; render(); refreshDetail(); });
setInterval(() => {
  if (typeof sleepOn !== 'undefined' && sleepOn) return;
  if (!charShown()) return; // only the character page needs the detail every second
  if (!document.hasFocus() && Date.now() - lastDetailAt < 3000) return;
  lastDetailAt = Date.now(); refreshDetail();
}, 1000);

// macOS: shortcuts use Cmd, and "start with Windows" means start at login
if (dash.platform === 'darwin') {
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) if (/Ctrl|พร้อม Windows|มุมขวาล่าง/.test(n.nodeValue)) n.nodeValue = n.nodeValue.replace(/Ctrl\+/g, 'Cmd+').replace(/พร้อม Windows/g, 'ตอนเปิด Mac').replace(/มุมขวาล่าง/g, 'บนแถบเมนูด้านบน');
}

// fold up / down (remembered): the events (damage) log
{
  const fold = (btn, box, cls, key, on, offTxt, onTxt) => { box.classList.toggle(cls, on); btn.textContent = on ? onTxt : offTxt; try { localStorage.setItem(key, on ? '1' : ''); } catch { /* storage off */ } };
  const eb = $('#ev-fold'); const logs = document.querySelector('.logs');
  const eSet = (on) => fold(eb, logs, 'ev-min', 'evMin', on, 'ย่อ ▴', 'ขยาย ▾');
  eb.addEventListener('click', () => eSet(!logs.classList.contains('ev-min')));
  try { eSet(localStorage.getItem('evMin') === '1'); } catch { /* storage off */ }
}

// ---------- sleep view: every account at a glance, like the game's own sleep screen, live ----------
$('#sl-exit').addEventListener('click', () => setSleep(false));
addEventListener('keydown', (e) => { if (e.key === 'Escape' && sleepOn) setSleep(false); });
