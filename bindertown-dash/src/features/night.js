const HUB = require('../core/hub');

// ---------- 🌙 night care: the program looks after the game while the player sleeps, like a person would ----------
// 16 Dec, the player: "a system that looks after the game while I sleep, like a real person".
// What a careful person does for a sleeping friend, and nothing more:
//   · keeps every character farming where the player left it (the watcher, the keeper, reconnect, respawn: all already on duty)
//   · keeps quiet: no buzzing for things the program handles itself; the phone only rings for what needs the player
//     (the game's human check, logged in elsewhere, a login needed, reconnect gave up, a 🙋 from the watcher)
//   · hides the game windows (less GPU / heat for a PC running all night)
//   · walks round every hour and notes what it saw (the timeline)
//   · in the morning: one report - Silver, levels, deaths, sales, fixes, what still needs the player
// It never does what the player's rules forbid: no walking, no diamonds, no chat as the player, nothing locked touched, no human check.
const URGENT = new Set(['human', 'elsewhere', 'login', 'reconnectLimit', 'staff']);
const N = () => HUB.store.data.night || (HUB.store.data.night = { on: false });
HUB.nightOn = () => !!N().on;

const snap = () => {
  const out = {};
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo) continue;
    const st = g.data.stats || {};
    out[id] = { name: HUB.charName(id, g), silver: Number(st.silver) || 0, level: Number(st.level) || 0, exp: st.maxExp ? (Number(st.exp) || 0) / Number(st.maxExp) * 100 : null, sold: (g.myListings && g.myListings.soldToday) || 0 };
  }
  return out;
};

HUB.nightStart = function nightStart(why = 'ปุ่ม', until = 0) {
  const n = N(); if (n.on) return n;
  const s = HUB.store.data.settings;
  Object.assign(n, { on: true, since: Date.now(), until: until || 0, why, start: snap(), counts: {}, needs: [], rounds: 0 });
  HUB.store.save();
  HUB.log.info(`night care on (${why})`);
  if (s.nightHide !== false && HUB.hideAllGames) HUB.hideAllGames();
  if (HUB.botSay) HUB.botSay('watcher', `🌙 เริ่มดูแลตอนนอน (${why})${n.until ? ` ถึง ${new Date(n.until).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}` : ''} · เงียบไว้ แจ้งเฉพาะเรื่องที่ต้องใช้คน · เช้ามีสรุปให้`);
  HUB.pushState && HUB.pushState();
  return n;
};

HUB.nightEnd = function nightEnd(why = 'ปุ่ม') {
  const n = N(); if (!n.on) return null;
  const report = HUB.nightReport();
  Object.assign(n, { on: false, last: { at: Date.now(), since: n.since, text: report }, skipUntil: windowEnd() }); // woken by hand inside the window: not put to sleep again until it ends
  HUB.store.save();
  HUB.log.info(`night care off (${why})`);
  if (HUB.botSay) HUB.botSay('watcher', report);
  const s = HUB.store.data.settings;
  if (HUB.telegram && s.telegram && s.telegram.token && s.telegram.chatId) HUB.telegram.send(s.telegram.token, s.telegram.chatId, report).catch(() => {});
  HUB.pushState && HUB.pushState();
  return report;
};

// HUB.notify asks here first: true = send it now
HUB.nightLets = function nightLets(id, kind, text) {
  const n = N(); if (!n.on) return true;
  const c = n.counts[id == null ? 'world' : id] || (n.counts[id == null ? 'world' : id] = {});
  c[kind] = (c[kind] || 0) + 1;
  const urgent = URGENT.has(kind) || /^🙋/.test(String(text));
  if (urgent && n.needs.length < 50) n.needs.push({ at: Date.now(), acc: id, text: String(text).slice(0, 200) });
  return urgent;
};

// the scheduled window (settings nightFrom - nightTo): its end when `now` is inside it, else 0
function windowEnd(now = new Date()) {
  const s = HUB.store.data.settings; const mins = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
  const cur = now.getHours() * 60 + now.getMinutes(); const from = mins(s.nightFrom || '00:00'); const to = mins(s.nightTo || '08:00');
  const inside = from <= to ? cur >= from && cur < to : cur >= from || cur < to; if (!inside) return 0;
  const end = new Date(now); end.setHours(Math.floor(to / 60), to % 60, 0, 0); if (end <= now) end.setDate(end.getDate() + 1);
  return end.getTime();
}
// every minute (main.js): the schedule, and the hourly round
HUB.nightTick = function nightTick(now = new Date()) {
  const s = HUB.store.data.settings; const n = N(); const end = windowEnd(now);
  if (s.nightAuto && end && !n.on && !(n.skipUntil && now.getTime() < n.skipUntil)) HUB.nightStart('ตามเวลาที่ตั้ง', end);
  else if (n.on && n.until && now.getTime() >= n.until) HUB.nightEnd('ถึงเวลาตื่น');
  if (n.on && now.getTime() - (n.roundAt || n.since) >= 3600000) {
    n.roundAt = now.getTime(); n.rounds = (n.rounds || 0) + 1;
    const games = HUB.openGames().filter(([, g]) => g.inGame && !g.demo);
    const bad = games.filter(([, g]) => Object.values((g.watch && g.watch.keys) || {}).some((x) => x.level === 'warn' || x.level === 'need'));
    if (HUB.botSay) HUB.botSay('watcher', `🌙 เดินดูรอบที่ ${n.rounds}: ออนไลน์ ${games.filter(([, g]) => g.status === 'online').length}/${games.length} ตัว${bad.length ? ` · มีเรื่อง: ${bad.map(([i, g]) => HUB.charName(i, g)).join(', ')}` : ' · ทุกตัวปกติ'}`);
  }
};

// the morning report
HUB.nightReport = function nightReport() {
  const n = N(); const now = snap(); const G = (x) => Math.round(x).toLocaleString('en-US');
  const hours = ((Date.now() - (n.since || Date.now())) / 3600000);
  const lines = [`☀ สรุปตอนนอน ${hours.toFixed(1)} ชม. (${new Date(n.since || Date.now()).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} - ${new Date().toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })})`];
  let total = 0;
  for (const [id, e] of Object.entries(now)) {
    const b = (n.start || {})[id] || e; const c = (n.counts || {})[id] || {};
    const silver = e.silver - b.silver; total += silver;
    const lv = e.level > b.level ? ` · เลเวล ${b.level} → ${e.level}` : e.exp != null && b.exp != null && e.level === b.level ? ` · EXP +${(e.exp - b.exp).toFixed(1)}%` : '';
    const g = HUB.games.get(Number(id)) || HUB.games.get(id);
    const fixes = g && g.keeper ? g.keeper.fixes.filter((f) => f.at >= (n.since || 0)).length : 0;
    const sold = e.sold >= b.sold ? e.sold - b.sold : e.sold; // the game's count starts again at midnight
    lines.push(`• ${e.name}: Silver ${silver >= 0 ? '+' : ''}${G(silver)}${lv}${c.death ? ` · ตาย ${c.death}` : ''}${sold ? ` · ขายในตลาด ${sold} ชิ้น` : ''}${c.disconnect ? ` · หลุด ${c.disconnect} ครั้ง` : ''}${fixes ? ` · ผู้คุมแก้ ${fixes} ครั้ง` : ''}`);
  }
  if (!Object.keys(now).length) lines.push('ไม่มีบัญชีอยู่ในเกม');
  lines.push(`รวม Silver ${total >= 0 ? '+' : ''}${G(total)} (~${G(total / Math.max(0.1, hours))}/ชม.)`);
  const needs = n.needs || [];
  lines.push(needs.length ? `🙋 เรื่องที่ต้องดู (${needs.length}):\n${needs.slice(-8).map((x) => `   ${new Date(x.at).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} ${x.text}`).join('\n')}` : '✅ ไม่มีเรื่องที่ต้องให้คนดู');
  return lines.join('\n');
};
