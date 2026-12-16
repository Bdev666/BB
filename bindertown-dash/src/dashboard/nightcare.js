// 🌙 night care on the dashboard: the moon button, the strip under the header, the window with the schedule and the morning report
// (the work itself is src/features/night.js; uses dashboard.js helpers)
const tm = (t) => (t ? new Date(t).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' }) : '');
const seenKey = 'night-seen';
const seenAt = () => { try { return Number(localStorage.getItem(seenKey)) || 0; } catch { return 0; } };
const markSeen = (t) => { try { localStorage.setItem(seenKey, String(t)); } catch { /* storage off */ } };

function renderNight() {
  const n = (state && state.night) || {}; const bar = $('#night-bar'); const btn = $('#night-btn');
  btn.textContent = n.on ? '☀ ตื่นแล้ว' : '🌙 โหมดนอน'; btn.classList.toggle('on', !!n.on);
  const fresh = n.last && !n.on && Date.now() - n.last.at < 12 * 3600000 && seenAt() < n.last.at;
  const key = JSON.stringify([n.on, n.since, n.until, fresh && n.last.at, state && state.accounts.map((a) => [a.status, (a.screen || []).filter((x) => x.level === 'need' || x.level === 'warn').length])]);
  if (bar.dataset.key === key) return; bar.dataset.key = key;
  if (n.on) {
    const live = state.accounts.filter((a) => a.status === 'online');
    const trouble = state.accounts.filter((a) => (a.screen || []).some((x) => x.level === 'need' || x.level === 'warn'));
    bar.replaceChildren(el('span', { class: 'nb-moon' }, '🌙'),
      el('div', { class: 'nb-text' }, el('b', {}, 'กำลังดูแลเกมตอนนอน'),
        el('span', {}, ` ตั้งแต่ ${tm(n.since)}${n.until ? ` · ปลุก ${tm(n.until)}` : ''} · ออนไลน์ ${live.length}/${state.accounts.length}`),
        el('span', { class: trouble.length ? 'nb-warn' : 'nb-ok' }, trouble.length ? ` · มีเรื่อง: ${trouble.map((a) => (a.summary && a.summary.name) || a.name).join(', ')}` : ' · ทุกตัวปกติ')),
      el('button', { class: 'primary', onclick: wakeUp }, '☀ ตื่นแล้ว · ดูสรุป'));
    bar.hidden = false;
  } else if (fresh) {
    bar.replaceChildren(el('span', { class: 'nb-moon' }, '☀'), el('div', { class: 'nb-text' }, el('b', {}, 'สรุปตอนนอนพร้อมแล้ว'), el('span', {}, ` (${tm(n.last.since)} - ${tm(n.last.at)})`)),
      el('button', { class: 'primary', onclick: () => { markSeen(n.last.at); showReport(n.last.text); render(); } }, 'ดูสรุป'),
      el('button', { onclick: () => { markSeen(n.last.at); render(); } }, 'ปิด'));
    bar.hidden = false;
  } else bar.hidden = true;
}

function showReport(text) {
  openModal('☀ สรุปตอนนอน', [el('pre', { class: 'night-report' }, text || 'ไม่มีข้อมูล')]);
}
async function wakeUp() {
  const r = await dash.invoke('night', false).catch(() => null);
  if (r && r.report) { markSeen(Date.now()); showReport(r.report); }
}

function openNight() {
  const n = (state && state.night) || {}; const s = (state && state.settings) || {};
  if (n.on) { wakeUp(); return; }
  const set = (patch) => dash.invoke('settings', patch);
  const time = (key, def) => el('input', { type: 'time', value: s[key] || def, onchange: (e) => set({ [key]: e.target.value }) });
  const box = (key, text, def = false) => el('label', {}, el('input', { type: 'checkbox', ...((s[key] ?? def) ? { checked: '' } : {}), onchange: (e) => set({ [key]: e.target.checked }) }), text);
  openModal('🌙 โหมดนอน · ฝากโปรแกรมดูแลเกม', [
    el('p', { class: 'night-lead' }, 'ตอนคุณนอน โปรแกรมดูแลทุกตัวเหมือนมีคนนั่งเฝ้า แล้วเช้ามาสรุปให้'),
    el('ul', { class: 'night-list' },
      el('li', {}, '👁 ดูจอทุกตัวทุก 1 นาที: หลุดต่อใหม่ · ตายเกิดที่เดิม · AUTO ปิดเปิดคืน · ฟาร์มช้ารีเซ็ต · กระเป๋าเต็มจัดให้ · ดูตลาดทุก 5 นาที'),
      el('li', {}, '🔕 เงียบ: ไม่ส่งแจ้งเตือนเรื่องที่โปรแกรมแก้เองได้ · ส่งเฉพาะเรื่องที่ต้องใช้คน (เกมถามยืนยันตัวตน · ถูกเข้าจากที่อื่น · ต่อใหม่ไม่ติด · อยู่นอกแมพฟาร์มนาน)'),
      el('li', {}, '🕐 เดินดูทุกชั่วโมงแล้วจดไว้ · ☀ ตื่นมามีสรุป: Silver ที่ได้ เลเวล ตาย ขายได้ สิ่งที่แก้ไป และเรื่องที่ต้องดู (ส่ง Telegram ด้วย)'),
      el('li', {}, '🚫 ไม่เดินย้ายแมพ ไม่ใช้เพชร ไม่แชทแทนคุณ ไม่แตะของล็อก ไม่ตอบคำถามยืนยันตัวตนแทน')),
    el('div', { class: 'night-start' }, el('button', { class: 'primary big', onclick: async () => { await dash.invoke('night', true); closeModal(); } }, '🌙 เริ่มดูแลตอนนี้')),
    el('h4', {}, 'ตั้งเวลา'),
    box('nightAuto', 'เข้าโหมดนอนเองทุกวัน'),
    el('div', { class: 'night-times' }, 'ตั้งแต่ ', time('nightFrom', '00:00'), ' ถึง ', time('nightTo', '08:00'), el('span', { class: 'hint' }, ' (ถึงเวลาปลุกจะออกเองและส่งสรุป)')),
    box('nightHide', 'ซ่อนหน้าต่างเกมตอนนอน (เครื่องเย็นลง ไฟไม่สว่างทั้งคืน)', true),
    n.last ? el('details', { class: 'night-last' }, el('summary', {}, `สรุปครั้งล่าสุด (${tm(n.last.since)} - ${tm(n.last.at)})`), el('pre', { class: 'night-report' }, n.last.text)) : null,
  ]);
}
