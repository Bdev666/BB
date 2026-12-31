const HUB = require('../core/hub');
require('./auto-window');

// ---------- skill keys: repeat the chosen hotbar keys (1-9), or play a macro (slots in order, each with its own wait), one per account ----------
// Real key presses (they reach a hidden window too: tested). Only the skill keys: AUTO is never switched on, no target is picked, nobody walks.
// The game's cooldown is the game's business. A pause never queues presses: when it ends, the next step goes once and waits its own time.
// It waits while: offline, dead, asleep, a "are you human" check, travelling or depositing, a text box or a key-taking window in the game.
// Permission to press belongs to the game window it was started for: closing that window ends it (the keys stay saved).
// The page is asked right before every press; an answer for an older run, character or window is dropped.
// Settings saved before 2.1.13 have no `free` mark and keep the old rule (press only while AUTO fights) until the player presses เปิด again.
const DEFAULT = { on: false, mode: 'repeat', slots: [], everyMs: 300, steps: [], loop: true, free: false, char: '' };
const MAX_STEPS = 30;
const slotOk = (n) => Number.isInteger(n) && n >= 1 && n <= 9;
HUB.spamCfg = (id) => ({ ...DEFAULT, ...(((HUB.store.data.spam || {})[id]) || {}) });
const charOf = (g) => String(g?.data?.stats?.name || '');
HUB.spamSet = (id, cfg) => {
  const all = HUB.store.data.spam || (HUB.store.data.spam = {});
  const old = HUB.spamCfg(id); const g = HUB.games?.get(id);
  const c = {
    on: !!cfg.on,
    mode: (cfg.mode || old.mode) === 'macro' ? 'macro' : 'repeat',
    slots: [...new Set((cfg.slots ?? old.slots ?? []).map(Number).filter(slotOk))].sort((a, b) => a - b),
    everyMs: Math.max(150, Math.min(2000, Number(cfg.everyMs ?? old.everyMs) || 300)),
    steps: (cfg.steps ?? old.steps ?? []).map((s) => ({ slot: Number(s && s.slot), waitMs: Math.max(150, Math.min(60000, Number(s && s.waitMs) || 1000)) })).filter((s) => slotOk(s.slot)).slice(0, MAX_STEPS),
    loop: (cfg.loop ?? old.loop) !== false,
  };
  if (c.on && c.mode === 'repeat' && !c.slots.length) return { ok: false, error: 'เลือกปุ่มสกิลอย่างน้อยหนึ่งช่องก่อนเปิด' };
  if (c.on && c.mode === 'macro' && !c.steps.length) return { ok: false, error: 'เพิ่มขั้นในมาโครอย่างน้อยหนึ่งขั้นก่อนเปิด' };
  c.free = c.on; c.char = c.on ? charOf(g) : '';
  all[id] = c; HUB.store.save();
  if (g) {
    g.spamRun = null; g.spamAsk = null; g.spamState = '';
    g.spamGrant = c.on && g.win && !g.win.isDestroyed?.() ? true : null; // in memory only, never saved
  }
  HUB.log.info(`acc ${id}: skill ${c.mode === 'macro' ? `macro ${c.on ? 'on' : 'off'} · ${c.steps.map((s) => s.slot).join('>') || '-'}${c.loop ? ' (loop)' : ''}` : `spam ${c.on ? 'on' : 'off'} · keys ${c.slots.join(',') || '-'} · every ${c.everyMs} ms`}`);
  HUB.pushState();
  // a success is the settings themselves (a refusal is { ok: false, error }); the macro fields only when there is a macro
  return { on: c.on, slots: c.slots, everyMs: c.everyMs, ...(c.mode === 'macro' || c.steps.length ? { mode: c.mode, steps: c.steps, loop: c.loop } : {}) };
};
// the game window is gone: whatever was running there needs a new press of เปิด
HUB.spamEnd = (id) => {
  const c = (HUB.store.data.spam || {})[id];
  if (!c?.on) return;
  HUB.store.data.spam[id] = { ...c, on: false, free: false, char: '' }; HUB.store.save();
};
// what is on each slot of the skill bar: the game's own AUTO settings list the hotbar skills with their slot number
// (the panel is opened and put back the way it was)
const OLD_SKILL_SLOTS_JS = `(async () => { const win = document.getElementById('autoopts'); const open = document.getElementById('autoopt'); if (!win || !open) return null;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const was = win.style.display === 'block'; if (!was) open.click(); await wait(300);
  const out = [...document.querySelectorAll('#autoopts .auskill')].map((b) => { const img = b.querySelector('img'); const m = /skill\\/([\\w-]+)\\.png/.exec((img && img.getAttribute('src')) || '');
    return { slot: Number(((b.querySelector('.auslot') || {}).textContent || '').trim()) || 0, sid: m ? m[1] : '', name: ((b.querySelector('small') || {}).textContent || '').trim(), auto: b.classList.contains('on') }; });
  if (!was) win.style.display = 'none';
  return out; })()`;
// five-page layout: the skill page's bar is [data-awskill] with its slot number; class "n" = AUTO never uses it
const SKILL_SLOTS_JS = HUB.autoWindowJS('skill', `
  return [...win.querySelectorAll('.awpane [data-awskill]')].map((b) => ({ slot: Number(((b.querySelector('i') || {}).textContent || '').trim()) || 0,
    sid: b.dataset.awskill, name: ((b.querySelector('span') || {}).textContent || '').trim(), auto: !b.classList.contains('n') })).filter((x) => x.slot);`, OLD_SKILL_SLOTS_JS);
HUB.spamSlots = async (id) => { const g = HUB.games.get(id); if (!g || !g.inGame) return null; return HUB.pageRun(g, SKILL_SLOTS_JS, 'SKILL_SLOTS_JS'); };
// '' = keys may go; 'typing' = a text box has the cursor; 'dialog' = a confirm window of the game is up
const TYPING_JS = `(() => { const a = document.activeElement; if (a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable)) return 'typing';
  const d = document.getElementById('buyconfirm'); return d && d.getClientRects().length ? 'dialog' : ''; })()`;
// why the keys wait right now ('' = press)
HUB.spamPause = function spamPause(g, cfg = null) {
  const st = (g.data && g.data.stats) || {};
  if (!g.inGame || g.demo || g.status !== 'online' || !g.win || (g.win.isDestroyed && g.win.isDestroyed())) return 'เกมไม่ออนไลน์';
  if (st.dead) return 'ตายอยู่';
  if (st.sleeping) return 'พักจออยู่';
  if (g.humanCheck) return 'เกมขอยืนยันว่าเป็นคน';
  if (!cfg?.free && !st.auto) return 'AUTO ปิด';
  if (g.travelling) return 'กำลังเดินทาง';
  const dr = HUB.driverOf ? HUB.driverOf(g) : null;
  if (dr && dr !== 'boss' && dr !== 'bounty') return 'กำลังทำ ' + ((HUB.DRIVE_TH && HUB.DRIVE_TH[dr]) || dr);
  return '';
};
const PAGE_TH = { typing: 'กำลังพิมพ์ในเกม', dialog: 'มีหน้าต่างยืนยันในเกมเปิดอยู่', unread: 'อ่านสถานะหน้าเกมไม่ได้', wait: 'กำลังอ่านสถานะหน้าเกม' };
function press(g, slots) {
  const wc = g.win.webContents; g.synthAt = Date.now(); // the program's own presses: not a hand at the game
  try { for (const n of slots) { const k = String(n); wc.sendInputEvent({ type: 'keyDown', keyCode: k }); wc.sendInputEvent({ type: 'keyUp', keyCode: k }); } } catch { /* window closing */ }
  g.spamPresses = (g.spamPresses || 0) + slots.length;
}
// the next press that is due, or null (the state says why nothing is due)
function due(g, c, now) {
  if (c.mode !== 'macro') return g.spamAt && now - g.spamAt < c.everyMs ? null : { slots: c.slots };
  const run = g.spamRun || (g.spamRun = { step: 0, nextAt: 0 });
  if (now < run.nextAt) { g.spamState = 'กำลังรอ'; return null; }
  if (run.step >= c.steps.length) return { done: true }; // a once-through macro, its last wait over
  return { slots: [c.steps[run.step].slot], run };
}
function fire(g, c, next) {
  const now = Date.now();
  press(g, next.slots); g.spamState = 'กำลังกด';
  if (c.mode !== 'macro') { g.spamAt = now; return; }
  const run = next.run;
  run.nextAt = now + c.steps[run.step].waitMs; run.step += 1;
  if (run.step >= c.steps.length && c.loop) run.step = 0;
}
// look at the page, then press at once: the player may have opened the chat or a confirm window since the last key
function ask(id, g) {
  const req = g.spamAsk = { win: g.win, char: charOf(g) };
  new Promise((ok) => ok(g.win.webContents.executeJavaScript(TYPING_JS, true))).then((t) => t || '', () => 'unread').then((what) => {
    if (g.spamAsk !== req) return; // stopped, restarted or paused meanwhile
    g.spamAsk = null;
    if (HUB.games.get(id) !== g || g.win !== req.win || charOf(g) !== req.char) return;
    const c = HUB.spamCfg(id);
    if (!c.on) return;
    const why = HUB.spamPause(g, c) || PAGE_TH[what];
    if (why) { g.spamState = `พัก: ${why}`; return; }
    const next = due(g, c, Date.now());
    if (next && !next.done) fire(g, c, next);
  });
}
HUB.spamTick = function spamTick() {
  const now = Date.now();
  for (const [id, g] of HUB.games) {
    const c = HUB.spamCfg(id);
    if (!c.on) { g.spamAsk = null; if (g.spamState !== 'จบแล้ว' && !g.spamState?.startsWith('หยุด:')) g.spamState = ''; continue; }
    if (c.mode === 'macro' ? !c.steps.length : !c.slots.length) { g.spamState = ''; continue; }
    // another character on this account: its bar is not the one the player set the keys for
    if (c.char && charOf(g) && charOf(g) !== c.char) { HUB.spamSet(id, { on: false }); g.spamState = 'หยุด: เปลี่ยนตัวละคร'; continue; }
    // started for a window that is gone (the program closed or crashed with it on)
    if (c.free && !g.spamGrant && g.win && !g.win.isDestroyed?.()) { HUB.spamSet(id, { on: false }); g.spamState = 'หยุด: เปิดเกมใหม่ กดเปิดอีกครั้ง'; continue; }
    const why = HUB.spamPause(g, c);
    if (why) { g.spamAsk = null; g.spamState = `พัก: ${why}`; continue; }
    const next = due(g, c, now);
    if (!next) { if (c.mode !== 'macro') g.spamState = 'กำลังกด'; continue; }
    if (next.done) { HUB.spamSet(id, { on: false }); g.spamState = 'จบแล้ว'; continue; }
    if (g.spamAsk) continue;
    if (!g.spamState) g.spamState = `พัก: ${PAGE_TH.wait}`;
    ask(id, g);
  }
};
