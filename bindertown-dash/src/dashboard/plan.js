/* global dash */
// แผนฟาร์ม: the picked account's plan (routine farm + mini boss queue). The data comes from farm-plan.js in the app; this page asks
// for it only while it is on screen. Loaded before dashboard.js (declarations only; studio.js calls renderPlan / loadPlan).
const PHASE = { off: ['ยังไม่เริ่ม', 'off'], start: ['กำลังไป', 'ok'], farm: ['ฟาร์มอยู่', 'ok'], wait: ['รอเวลา', 'ok'], going: ['กำลังไป', 'ok'], spawn: ['รอเกิด', 'ok'], returning: ['กำลังกลับ', 'ok'], blocked: ['ติดขัด', 'warn'] };
let planData = null; let planFor = null; let planSeen = ''; let planAt = 0; let planMsg = ''; let planRev = 0;
const planAccount = () => ((state && state.accounts) || []).find((a) => a.id === selected);

async function loadPlan() {
  const id = selected; planAt = Date.now();
  const r = id == null ? null : await dash.invoke('farm-plan', id, 'view').catch(() => ({ ok: false, error: 'อ่านแผนไม่ได้' }));
  if (id !== selected) return;
  planData = r; planFor = id; renderPlan();
}
async function planDo(action, arg) {
  const id = selected;
  const r = await dash.invoke('farm-plan', id, action, arg);
  planMsg = !r || !r.ok ? (r && r.error) || 'ทำไม่สำเร็จ' : r.text || '';
  planRev++; // draw the switches again from what was saved, also after a refusal
  await loadPlan();
}
// keep the keyboard where it was when a part is drawn again (the countdowns change every minute)
function redraw(node, key, build) {
  const held = node.contains(document.activeElement) ? document.activeElement.id : '';
  rebuild(node, key, build);
  if (held) document.getElementById(held)?.focus({ preventScroll: true });
}
function bossWhen(b) {
  if (b.state === 'up') return 'เกิดแล้ว';
  if (b.state === 'waiting') return b.why;
  if (b.state === 'closed') return 'เกมปิดบอสรอบนี้';
  if (b.state === 'done') return 'จบรอบนี้แล้ว';
  const min = Math.max(1, Math.ceil((b.until - Date.now()) / 60000));
  return `อีก ${min} นาที · ${new Date(b.until).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}`;
}
function picker(id, label, value, options, empty, disabled, save) {
  const sel = el('select', { id, disabled: disabled ? '' : null, onchange: (e) => save(e.target.value) },
    el('option', { value: '' }, empty), ...options.map(([v, t]) => el('option', { value: v }, t)));
  sel.value = value;
  return el('div', { class: 'field' }, el('label', { for: id }, label), sel);
}
function planRoutine(d) {
  const lock = d.running;
  return [
    el('h2', {}, 'ฟาร์มประจำ'),
    picker('plan-map', 'แมพ', d.plan.map, d.maps.map((m) => [m.id, m.name]), 'ไม่ตั้ง · ฟาร์มจุดที่ยืนอยู่', lock, (map) => planDo('save', { map })),
    picker('plan-mob', 'มอน', d.plan.mob, d.mobs.map((m) => [m.id, m.lo ? `${m.name} · Lv ${m.lo}${m.hi && m.hi !== m.lo ? `–${m.hi}` : ''}` : m.name]), d.plan.map ? 'เลือกมอน' : 'เลือกแมพก่อน', lock || !d.plan.map, (mob) => planDo('save', { mob })),
    lock ? el('p', { class: 'hint' }, 'หยุดแผนก่อนเปลี่ยนแมพหรือมอน') : null,
    el('div', { class: 'pairline' }, el('div', {}, el('b', {}, 'จุดกลับ'), el('small', {}, d.spot ? `${d.spot.name} · ${d.spot.x}, ${d.spot.y}` : 'ยังไม่มีจุดที่จำไว้')),
      el('button', { id: 'plan-remember', class: 'btn soft', onclick: () => planDo('remember') }, 'จำจุดนี้')),
  ];
}
function planQueue(d) {
  const picked = d.plan.bosses;
  // the list is changed here before the app answers: a second click made in that moment builds on the first
  const save = (bosses) => { d.plan.bosses = bosses; planDo('save', { bosses }); };
  const tick = (mob, on) => save(on ? [...d.plan.bosses.filter((m) => m !== mob), mob] : d.plan.bosses.filter((m) => m !== mob));
  const move = (mob, by) => { const list = [...d.plan.bosses]; const i = list.indexOf(mob); if (i < 0 || !list[i + by]) return; [list[i], list[i + by]] = [list[i + by], list[i]]; save(list); };
  return [
    el('h2', {}, 'คิว Mini Boss'),
    el('p', { class: 'hint' }, 'ออกเดินทางก่อนเกิด 3 นาที ทีละตัว ตัวที่ใกล้เกิดไปก่อน ถ้าเวลาเท่ากันใช้ลำดับบนลงล่าง'),
    ...d.bosses.map((b) => {
      const i = picked.indexOf(b.mob);
      return el('div', { class: `boss-row${b.picked ? ' on' : ''}` },
        el('label', {}, el('input', { id: `boss-${b.mob}`, type: 'checkbox', checked: b.picked ? '' : null, onchange: (e) => tick(b.mob, e.target.checked) }),
          el('span', {}, el('b', {}, b.name), el('small', {}, [b.mapName, bossWhen(b)].filter(Boolean).join(' · ')))),
        b.picked ? el('span', { class: 'boss-order' },
          el('button', { id: `up-${b.mob}`, class: 'btn soft', disabled: i === 0 ? '' : null, 'aria-label': `เลื่อน ${b.name} ขึ้น`, onclick: () => move(b.mob, -1) }, '↑'),
          el('button', { id: `down-${b.mob}`, class: 'btn soft', disabled: i === picked.length - 1 ? '' : null, 'aria-label': `เลื่อน ${b.name} ลง`, onclick: () => move(b.mob, 1) }, '↓')) : null);
    }),
  ];
}
// เก็บทรัพยากร: the state comes with the account (gather.js); a click waits for the app's answer like the switches above
const GATHER_PHASE = { off: ['ปิดอยู่', 'off'], wait: ['รอ', 'ok'], collecting: ['กำลังเก็บ', 'ok'], banking: ['กำลังฝาก', 'ok'], blocked: ['ติดขัด', 'warn'] };
async function depositDo(action, arg) {
  const id = selected;
  const r = await dash.invoke('deposit', id, action, arg).catch(() => ({ ok: false, error: 'ทำไม่สำเร็จ' }));
  planMsg = !r || !r.ok ? (r && r.error) || 'ทำไม่สำเร็จ' : r.text || '';
  planRev++; renderPlan();
}
async function worldBossDo(action, arg) {
  const id = selected;
  const r = await dash.invoke('world-boss', id, action, arg).catch(() => ({ ok: false, error: 'ทำไม่สำเร็จ' }));
  planMsg = !r || !r.ok ? (r && r.error) || 'ทำไม่สำเร็จ' : '';
  planRev++; renderPlan();
}
// World Boss: one opt-in switch; its daily rounds show once it is on
function planWorldBoss(a) {
  const w = a.worldBoss || { on: false, rounds: [], all: [], note: '', live: [], fight: '', active: false };
  const note = w.note || (w.on ? ['เตือนก่อนรอบ 3 นาที · ออกเดินทางเมื่อเกมเปิดบอสจริง', w.live.length ? `เกมแจ้ง: ${w.live.join(' · ')}` : ''].filter(Boolean).join(' · ') : 'ปิดอยู่ · แอปพาไปและกลับเท่านั้น คุณตีบอสเอง');
  return [
    el('div', { class: 'pairline pvp-row' }, planSwitch('plan-wb', 'ไป World Boss แล้วกลับ', note, w.on, false, (on) => worldBossDo('set', { on })),
      w.active ? el('button', { id: 'plan-wb-return', class: 'btn soft', onclick: () => worldBossDo('return') }, 'กลับตอนนี้') : null),
    w.on || w.active ? el('fieldset', { class: 'wb-rounds' }, el('legend', {}, 'รอบที่ไป (เวลาไทย)'),
      ...w.all.map((r) => el('label', {}, el('input', { id: `wb-round-${r.id}`, type: 'checkbox', checked: w.rounds.includes(r.id) ? '' : null,
        onchange: (e) => worldBossDo('set', { rounds: e.target.checked ? [...w.rounds, r.id] : w.rounds.filter((x) => x !== r.id) }) }),
        el('span', {}, el('b', {}, r.id), el('small', {}, `${r.name}${r.level > 1 ? ` · Lv ${r.level}+` : ''}`)))),
      el('p', { class: 'hint' }, `${w.fight} · รอบ 22:00 เป็นเวลาเตรียมตัว เกมประกาศ Pearlheart 22:30`)) : null,
  ];
}
async function gatherDo(action, arg) {
  const id = selected;
  const r = await dash.invoke('gather', id, action, arg).catch(() => ({ ok: false, error: 'ทำไม่สำเร็จ' }));
  planMsg = !r || !r.ok ? (r && r.error) || 'ทำไม่สำเร็จ' : r.text || '';
  planRev++; renderPlan();
}
function planGather(a) {
  const gt = a.gather || { on: false, activity: '', phase: 'off', note: '', spot: null, activities: [] };
  const [label, tone] = GATHER_PHASE[gt.phase] || GATHER_PHASE.off;
  const usable = gt.activities.filter((x) => x.ok); const off = gt.activities.filter((x) => !x.ok);
  const sel = el('select', { id: 'gather-activity', disabled: gt.on ? '' : null, onchange: (e) => gatherDo('set', { activity: e.target.value }) },
    el('option', { value: '' }, 'เลือกกิจกรรม'), ...usable.map((x) => el('option', { value: x.id }, x.label)));
  sel.value = gt.activity;
  return [
    el('h2', {}, 'เก็บทรัพยากร'),
    el('p', { class: 'hint' }, 'ตั้งโหมดเก็บของหรือตกปลาและเลือกเป้าหมายในเกมเอง แล้วกด "จำจุดนี้" ขณะที่กำลังเก็บอยู่ โปรแกรมจะดูแลเฉพาะตอนกระเป๋าถึงเกณฑ์: ฝากวัตถุดิบหนึ่งรอบ แล้วกลับจุดเดิมและเก็บต่อ ไม่ย่อย ไม่ขาย ไม่ลงตลาด'),
    el('div', { class: 'plan-head' }, el('span', { class: `status ${tone}` }, label), el('p', { role: 'status', id: 'gather-note' }, [gt.note, planMsg].filter(Boolean).join(' · '))),
    el('div', { class: 'pairline pvp-row' }, planSwitch('gather-toggle', 'เก็บทรัพยากรอัตโนมัติ',
      gt.on ? 'เปิดอยู่ · ปิดแล้วโปรแกรมไม่เปิด AUTO คืนให้' : !gt.activity ? 'ปิดอยู่ · เลือกกิจกรรมก่อน' : !gt.spot ? 'ปิดอยู่ · กด "จำจุดนี้" ก่อนเปิด' : 'ปิดอยู่',
      gt.on, !gt.on && (!gt.activity || !gt.spot), (on) => gatherDo('set', { on }))),
    el('div', { class: 'field' }, el('label', { for: 'gather-activity' }, 'กิจกรรม'), sel),
    off.length ? el('p', { class: 'hint' }, off.map((x) => `${x.label}: ใช้ไม่ได้ · ${x.why}`).join(' / ')) : null,
    el('div', { class: 'pairline' }, el('div', {}, el('b', {}, 'จุดเก็บ'), el('small', {}, gt.spot ? `${gt.spot.name} · ${gt.spot.x}, ${gt.spot.y}` : 'ยังไม่มีจุดที่จำไว้')),
      el('span', {}, el('button', { id: 'gather-mark', class: 'btn soft', disabled: gt.activity ? null : '', onclick: () => gatherDo('mark') }, 'จำจุดนี้'),
        gt.spot ? el('button', { id: 'gather-return', class: 'btn soft', disabled: gt.phase === 'banking' ? '' : null, onclick: () => gatherDo('return') }, 'กลับจุดเก็บ') : null)),
  ];
}
const pvpLine = (a) => (a.pvp && (a.pvp.note || a.pvp.active) ? a.pvp.note : '');
// one on/off switch of this account. It shows the saved value: a click waits for the app's answer before it moves
function planSwitch(id, title, note, on, disabled, save) {
  return el('label', {}, el('input', { id, type: 'checkbox', role: 'switch', checked: on ? '' : null, disabled: disabled ? '' : null,
    onchange: (e) => { const want = e.target.checked; e.target.checked = on; e.target.disabled = true; save(want); } }),
    el('span', {}, el('b', {}, `${title} · ${on ? 'เปิด' : 'ปิด'}`), el('small', { role: 'status' }, note)));
}
function planSwitches(a, d, run) {
  const ok = !!(d && d.ok); const hunt = ok && !!d.plan.hunt; const p = a.pvp || {};
  const queued = ok ? d.plan.bosses.length : 0;
  const dep = a.deposit || { on: false, chosen: false, text: '', busy: false };
  const last = dep.last;
  return [
    el('div', { class: 'pairline pvp-row' }, planSwitch('plan-toggle', 'ฟาร์มตามแผน', run.running ? 'แผนทำงานอยู่' : 'ปิดอยู่ · ตั้งแผนแล้วเปิดเพื่อเริ่ม',
      run.running, !run.running && !ok, (on) => planDo(on ? 'start' : 'stop'))),
    el('div', { class: 'pairline pvp-row' }, planSwitch('plan-hunt', 'ล่า Mini Boss',
      !ok ? 'เข้าเกมก่อนจึงตั้งค่าได้' : !hunt ? `ปิดอยู่ · จัดคิวไว้ ${queued} ตัว ยังไม่ออกเดินทาง` : !run.running ? 'จะออกล่าเมื่อเปิดฟาร์มตามแผน' : queued ? `ออกล่าตามคิว ${queued} ตัว` : 'ยังไม่ได้ติ๊กบอสในคิว',
      hunt, !ok, (on) => planDo('save', { hunt: on }))),
    el('div', { class: 'pairline pvp-row' }, planSwitch('plan-pvp', 'กลับฟาร์มหลังตายใน CH10',
      pvpLine(a) || (p.on ? 'CH10: เกิดในเมือง → กลับแมพและจุดเดิม → ฟาร์มต่อ' : 'ปิดอยู่ · ใช้การเกิดแบบเดิม'), !!p.on, false, (on) => planDo('pvp', on)),
      p.active ? el('button', { id: 'plan-pvp-stop', class: 'btn danger', onclick: () => planDo('pvpStop') }, 'หยุดกลับ') : null),
    el('div', { class: 'pairline pvp-row' }, planSwitch('plan-deposit', 'ใกล้เต็มให้ฝากแล้วกลับ',
      dep.text || (dep.on ? 'ถึงเกณฑ์น้ำหนัก → เดินไปคลังทางฟรี → ฝากวัตถุดิบ → กลับจุดเดิม' : dep.chosen ? 'ปิดอยู่' : 'ยังไม่ได้เลือก · ใช้การตั้งค่าเดิมของโปรแกรม'),
      dep.on, false, (on) => depositDo('set', on)),
      el('button', { id: 'plan-deposit-now', class: 'btn soft', disabled: dep.busy ? '' : null, onclick: () => depositDo('now') }, dep.busy ? 'กำลังฝาก…' : 'ฝากแล้วกลับตอนนี้')),
    last && !dep.busy ? el('p', { id: 'plan-deposit-last', class: last.ok ? 'hint' : 'hint bad', role: 'status' }, `ผลฝากรอบล่าสุด ${new Date(last.at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} · ${last.text}`) : null,
    ...planWorldBoss(a),
  ];
}
function renderPlan() {
  const accs = (state && state.accounts) || []; const a = planAccount();
  redraw($('#plan-tabs'), JSON.stringify([selected, accs.map((x) => [x.id, acctName(x), x.plan && x.plan.phase])]), () => accs.map((x) => el('button', { id: `plan-acct-${x.id}`, class: 'btn soft', 'aria-pressed': String(x.id === selected), onclick: () => { planMsg = ''; selectAccount(x.id); render(); loadPlan(); } },
    `${acctName(x)} · ${(PHASE[(x.plan && x.plan.phase) || 'off'] || PHASE.off)[0]}`)));
  if (!a) { redraw($('#plan-status'), 'none', () => [el('p', { class: 'muted' }, 'ยังไม่มีบัญชี · เพิ่มได้ที่หน้าตั้งค่า')]); $('#plan-body').hidden = true; return; }
  // something the app said changed: ask again
  const seen = JSON.stringify([a.id, a.status, a.plan, a.farmSpot, a.pvp && a.pvp.phase]);
  if (seen !== planSeen) { planSeen = seen; loadPlan(); }
  const d = planFor === a.id ? planData : null;
  const run = a.plan || { running: false, phase: 'off', note: '' }; const [label, tone] = PHASE[run.phase] || PHASE.off;
  redraw($('#plan-status'), JSON.stringify([a.id, run, a.pvp, a.deposit, a.worldBoss, planMsg, planRev, d && d.ok, d && d.error, d && d.ok && [d.plan.hunt, d.plan.bosses.length]]), () => [
    el('div', { class: 'plan-head' }, el('span', { class: `status ${tone}` }, label), el('p', { role: 'status' }, [run.note, planMsg].filter(Boolean).join(' · '))),
    ...planSwitches(a, d, run),
    d && !d.ok ? el('p', { class: 'hint' }, d.error) : null,
  ]);
  $('#plan-body').hidden = !(d && d.ok);
  if (!d || !d.ok) return;
  redraw($('#plan-routine'), JSON.stringify([a.id, d.running, d.plan.map, d.plan.mob, d.maps.length, d.mobs.map((m) => m.id), d.spot]), () => planRoutine(d));
  redraw($('#plan-queue'), JSON.stringify([a.id, d.plan.bosses, d.bosses.map((b) => [b.mob, b.map, bossWhen(b)])]), () => planQueue(d));
  redraw($('#plan-gather'), JSON.stringify([a.id, a.gather, planMsg, planRev]), () => planGather(a));
}
