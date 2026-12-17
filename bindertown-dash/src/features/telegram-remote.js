const HUB = require('../core/hub');

// ---------- remote control from Telegram (owner's chat only, off by default) ----------
const remote = new HUB.telegram.Remote({
  onCommand: (text) => remoteCommand(text),
  onIgnored: (m) => HUB.log.warn(`telegram: ignored a message from another chat (${m.chat && m.chat.id})`),
  onError: (err) => HUB.log.once('tg-remote', 60000, 'warn', 'telegram remote:', err.message || err),
});
HUB.stopRemote = () => { if (remote.running) remote.stop(); };
HUB.syncRemote = function syncRemote() {
  const s = HUB.store.data.settings;
  if (s.telegramRemote && s.telegram.token && s.telegram.chatId) { const was = remote.running; remote.start(s.telegram.token, s.telegram.chatId); if (!was) { HUB.log.info('telegram remote: on'); HUB.telegram.setCommands(s.telegram.token, MENU).catch(() => {}); } }
  else if (remote.running) { remote.stop(); HUB.log.info('telegram remote: off'); }
};;

const pctText = (cur, max) => (max ? `${Math.round((cur / max) * 100)}%` : '-');
const shortNum = (n) => (typeof n !== 'number' ? '-' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(1) + 'K' : String(Math.round(n)));
const mins = (ms) => { const m = Math.max(0, Math.round(ms / 60000)); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };

// "all" or account numbers as shown in the Dashboard list (1 = top)
function pickAccounts(arg) {
  const list = HUB.store.data.accounts;
  if (!arg || arg === 'all' || arg === 'ทั้งหมด') return list.map((a) => a.id);
  return String(arg).split(/[ ,]+/).map(Number).filter((n) => n >= 1 && n <= list.length).map((n) => list[n - 1].id);
}

const appVersion = () => { try { return require('electron').app.getVersion(); } catch { return '?'; } };
const clock = (t) => new Date(t).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
const pickNo = (id) => HUB.store.data.accounts.findIndex((a) => a.id === id) + 1;
const farmHere = (id, g) => { try { return HUB.farmSummary(id, g.data.stats.level || 0, Math.floor(Date.now() / 60000) - 60).find((x) => x.map === HUB.mapOf(g)); } catch { return null; } };
const ALERT_TH = { disconnect: 'หลุดจากเซิร์ฟเวอร์', reconnectLimit: 'หลุดนาน กำลังลองต่อ', idle: 'AUTO ไม่ทำงาน', death: 'ตาย', potion: 'ยาใกล้หมด', item: 'ของใกล้หมด', weight: 'กระเป๋าหนัก', weightFull: 'กระเป๋าเต็ม', premium: 'Premium ใกล้หมด', login: 'ต้องล็อกอินใหม่', elsewhere: 'ถูกเปิดที่อื่น', staff: 'ถูกทีมงานตัดการเชื่อมต่อ', maintenance: 'เกมปิดปรับปรุง', crash: 'หน้าเกมค้าง/ดับ', uiMissing: 'ปุ่มเกมบางปุ่มหาไม่เจอ' };
// the market bot's own numbers (market-bot.js): asks sent vs answered from an earlier answer of the same kind + grade
const botLine = () => { if (!HUB.marketBotStats) return ''; const b = HUB.marketBotStats(); return `\n🤖 บอทตลาด: ถามตลาด ${b.asked} ครั้ง · ใช้คำตอบเดิมของชนิด+เกรดเดียวกัน ${b.served + b.shared} ชิ้น · ลงขายเอง ${b.listed} ชิ้น (ตั้งแต่ ${clock(b.since)})`; };
// /set: the automations worth switching from a phone: [setting, what it does]
const SWITCH = {
  เฝ้าจอ: ['watcher', 'ผู้เฝ้าจอ: ดูตลาดทุก 5 นาที บอกเมื่อขายได้/โดนตัดราคา'], สรุปรายชั่วโมง: ['watcherHourly', 'ผู้เฝ้าจอ: ส่งสรุปทุกชั่วโมงเข้า Telegram'],
  ตั้งราคาใหม่: ['autoReprice', 'ประกาศที่ขายไม่ออก: ถอนแล้วตั้งใหม่ตามราคาตลาด (รวมที่ลงเอง)'], บอทตลาด: ['marketBot', 'บอทตลาด: ถามราคา/แชร์ราคาแทนทุกบัญชี'], ผู้คุม: ['keeper', 'ผู้คุมตัวละคร (ทั้งหมด)'],
  ผู้คุมเกิด: ['keeperRespawn', 'ผู้คุม: กดเกิดเมื่อตายค้าง'], ผู้คุมรีเซ็ต: ['keeperKick', 'ผู้คุม: รีเซ็ต AUTO เมื่อฟาร์มช้า'],
  ผู้คุมแจ้ง: ['keeperTell', 'ผู้คุม: แจ้งเตือน'], ตรวจย้อน: ['auditReview', 'ผู้ตรวจ: ตรวจย้อนทุก 10 นาที'],
  จัดกระเป๋า: ['bagAuto', 'จัดกระเป๋าตรงจุดที่ยืนเมื่อกระเป๋าหนัก'], ไม่เก็บอุปกรณ์ขาว: ['lootGearOff', 'AUTO ไม่เก็บอุปกรณ์ Normal / Magic'], ขายขยะ: ['autoJunk', 'ขายขยะมอนให้ร้าน NPC (Premium)'], แยกชิ้น: ['autoSalvage', 'ย่อยอุปกรณ์ที่ขายไม่ได้'], ตลาด: ['autoList', 'ลงตลาดอุปกรณ์ที่ขายออกจริง'],
  ลงตลาด: ['autoList', 'ลงตลาดของที่ขายออกชัวร์อัตโนมัติ (Premium)'], ย่อย: ['autoSalvage', 'ย่อยอุปกรณ์ไร้ค่าอัตโนมัติ'],
  ต่อใหม่: ['autoReconnect', 'หลุดแล้วต่อใหม่เอง'], แก้ค้าง: ['stuckFix', 'แก้ AUTO ค้าง'],
  เปิดต่อ: ['autoResume', 'เปิด AUTO ให้เองหลังเกิด/ต่อใหม่'], วนตาย: ['deathLoopGuard', 'กันตายวนซ้ำ'], รับค่าหัว: ['bountyAutoClaim', 'รับรางวัลค่าหัวที่ทำเสร็จเอง'],
  ตีเฉพาะเป้า: ['bountyOnlyTarget', 'ทำค่าหัวแล้วตีเฉพาะมอนเป้าหมาย'], ซื้อยา: ['autoBuy', 'ซื้อยาเองตอนใกล้หมด'],
  เกิดที่เดิม: ['autoRespawnHere', 'ตายแล้วเกิดที่เดิม (เสีย Gold)'], แรม: ['autoRam', 'คืนแรมเองตอนหน้าเกมกินแรมเกิน'], สรุปเช้า: ['guardDigest', 'สรุปของในกระเป๋าทุกเช้า'],
  สถิติ: ['statsLog', 'บันทึกสถิติทุก 10 นาที'], หยุดยาหมด: ['stopNoPotion', 'ยาหมดแล้วหยุด AUTO'], เปิดกับวินโดวส์: ['startWithWindows', 'เปิดโปรแกรมเองตอนเปิดคอม'],
};
// /set with a number: [setting, what it is, unit]
const NUMS = {
  ลงตลาดตั้งแต่: ['listMin', 'ลงตลาดเมื่อเคยขายจริงตั้งแต่', 'G'], จัดกระเป๋าที่: ['bagAt', 'จัดกระเป๋าเมื่อหนักถึง', '%'], แยกชิ้นครั้งละ: ['bagSalvageCap', 'แยกชิ้นอย่างมากต่อรอบ', 'ชิ้น'],
  ค้างนาที: ['idleMinutes', 'AUTO ไม่ทำงานกี่นาทีถึงเตือน', 'นาที'],
  ต่อใหม่นาที: ['reconnectMinutes', 'หลุดแล้วรอกี่นาทีก่อนต่อใหม่', 'นาที'], แรมสูงสุด: ['ramLimitMB', 'หน้าเกมกินแรมเกินเท่านี้แล้วคืนแรม', 'MB'], ยาเหลือ: ['potionMinutes', 'เตือนเมื่อยาเหลือใช้ไม่ถึง', 'นาที'],
  บอสล่วงหน้า: ['bossLeadMinutes', 'เตือนบอสล่วงหน้า', 'นาที'],
};
// /notify: Telegram / Windows notices by kind
const NOTIFY_TH = { disconnect: 'หลุด', death: 'ตาย', idle: 'AUTO ไม่ทำงาน', whisper: 'กระซิบ', party: 'ปาร์ตี้', itemLow: 'ของใกล้หมด', crash: 'หน้าเกมค้าง', maintenance: 'ปิดปรับปรุง/อัปเดตเกม',
  card: 'ได้การ์ด', valuable: 'ได้ของมีค่า', rareDrop: 'ดรอปหายาก', potion: 'ยาใกล้หมด', weight: 'กระเป๋าหนัก', premium: 'Premium ใกล้หมด', levelUp: 'เลเวลอัป',
  fieldBoss: 'บอสสนาม', worldBoss: 'บอสโลก', event: 'อีเวนต์', daily: 'ของรายวัน', marketWatch: 'ราคาตลาดที่ติดตาม', deathRate: 'ตายบ่อย' };
// "1.5m", "200k", "1,000,000" -> number
const parseNum = (t) => { const m = /^([\d.,]+)\s*([km]?)$/i.exec(String(t || '').trim()); if (!m) return null; const n = Number(m[1].replace(/,/g, '')) * ({ k: 1e3, m: 1e6 }[m[2].toLowerCase()] || 1); return Number.isFinite(n) ? n : null; };
// every change goes through the settings page's own path (limits, Windows start-up, live sync); tests have no main process
const applySettings = (patch) => { if (HUB.applySettings) HUB.applySettings(patch); else { const st = HUB.store.data.settings; for (const [k, v] of Object.entries(patch)) { if (k === 'notify') Object.assign(st.notify, v); else st[k] = v; } HUB.store.save(); } };
function accDetail(id) {
  const g = HUB.rt(id); const a = HUB.account(id); const st = g.data.stats; const now = Date.now();
  if (!g.win || g.win.isDestroyed()) return `${pickNo(id)}. ${a.name} — ปิดอยู่ (/open ${pickNo(id)})`;
  if (!g.inGame) return `${pickNo(id)}. ${a.name} — ${g.status}`;
  const r = g.data.rates(now); const f = farmHere(id, g); const deaths = (g.deathLog || []).filter((t) => now - t < 3600000).length;
  const dr = HUB.driverOf(g);
  return [`👤 ${pickNo(id)}. ${st.name || a.name} ${st.job || ''} Lv${st.level ?? '?'} ${HUB.isPremium(id, g) ? '⭐Premium' : ''}`,
    `📍 ${HUB.mapName(HUB.mapOf(g))} · ${st.dead ? '💀 ตาย' : st.auto ? '▶ AUTO' : '■ หยุด'}${dr ? ` · กำลัง${HUB.DRIVE_TH[dr] || dr}` : ''}`,
    `❤ HP ${pctText(st.hp, st.maxHp)} · EXP ${typeof st.expPct === 'number' ? st.expPct.toFixed(1) + '%' : '-'}${r.levelEtaMs ? ` · เลเวลถัดไป ~${mins(r.levelEtaMs)}` : ''}`,
    `💰 ~${shortNum(f ? f.netHr : r.incomePerHour)}/ชม. · ฆ่า ${Math.round(r.killsPerHour)}/ชม. · DPS ${shortNum(r.dpsNow)} · ตาย ${deaths} ครั้ง/ชม.`,
    `🎒 กระเป๋า ${Math.round(Number(st.weightPct) || 0)}% · Gold ${shortNum(st.silver)} · หน้าเกม ${g.memoryMB || '-'}MB · ping ${(g.data.net && g.data.net.ping) || '-'}ms`,
    g.alerts.size ? `⚠ ${[...g.alerts].map((k) => ALERT_TH[k.replace(/:.*/, '')] || k).join(', ')}` : '✅ ไม่มีปัญหา'].join('\n');
}
const HELP = [
  'BinderDash รีโมต 🎮 (เลขบัญชี = ลำดับบน Dashboard, all = ทุกบัญชี)',
  '',
  '📊 ดูสถานะ',
  '/status — ทุกบัญชีแบบสั้น',
  '/acc 1 — ละเอียดบัญชีเดียว',
  '/money — รายได้ต่อชั่วโมง / ตั้งแต่เปิด',
  '/alerts — ปัญหาที่ค้างอยู่',
  '/log 1 — เหตุการณ์ล่าสุดของบัญชี',
  '/shot 1 — ภาพหน้าจอเกม',
  '/bag all — กระเป๋า',
  '/pc — เครื่อง, RAM, เซิร์ฟเกม, อัปเดต',
  '',
  '🎮 สั่งงาน',
  '/auto on|off [1 2|all] — เปิด/ปิด AUTO',
  '/sleep [all] — พักจอ',
  '/clean 1 — จัดกระเป๋าตรงที่ยืนตอนนี้ (ขายขยะ/แยกชิ้น/ลงตลาด)',
  '/maps 1 — แมพที่เคยฟาร์ม (เรียงตามเงิน)',
  '/claim all — รับของ Pass / จดหมาย',
  '/junk all — ขายขยะมอนให้ NPC ตอนนี้ (Premium ขายตรงจุดที่ยืน)',
  '/reload 1 · /open 1 · /close 1 · /show 1 — หน้าเกม',
  '',
  'ℹ ข้อมูลเกม',
  '/daily — ของรอรับ · /bosses — บอส · /events — อีเวนต์',
  '',
  '/respawn all — เกิดใหม่บัญชีที่ตาย',
  '/salvage all — ย่อยของไร้ค่า (ดูก่อน แล้วยืนยัน)',
  '/recall 1 — ถอนของทุกชิ้นที่วางขายในตลาดกลับเข้ากระเป๋า (ดูก่อน แล้วยืนยัน, Premium)',
  '/price [ชื่อ|เลข] — เช็คราคาละเอียดทีละชิ้น: Inscription / Set / Affix + ราคาขายจริง + ราคาตั้งของชิ้นแบบเดียวกัน (หรือพิมพ์ "เช็คราคา breakthrough")',
  '/buy 1 — ซื้อยาร้าน NPC (ไม่ใส่เลข = ดูรายการ)',
  '/bounty on|off all — ค่าหัวรายวัน',
  '/spam 1 on 1,2,3 300 — กดสกิลเอง',
  '/refine 1 — ตีบวกของที่ใส่',
  '/say 1 [party] ข้อความ — พิมพ์แชทในเกม',
  '/windows hide|show — ซ่อน/แสดงหน้าเกม',
  '/restart — เปิดโปรแกรมใหม่',
  '',
  '💹 ของ / ตลาด',
  '/guard — ของในกระเป๋าจะไปไหน (ล็อก/ลงตลาด/แยกชิ้น)',
  '/watch — ราคาตลาดที่ติดตาม (/watch find ชื่อ)',
  '/listings all — ของที่ลงขายอยู่',
  '/review — ผู้ตรวจโปรแกรม: วันนี้โปรแกรมทำอะไรกับของ กันคำสั่งผิดกฎอะไรไว้',
  '/eyes — ผู้เฝ้าจอ: จอของแต่ละตัวตอนนี้ (หลุด/ตาย/AUTO/ยา/กระเป๋า/ต้องการคนไหม)',
  '/keeper — ผู้คุมตัวละคร: แต่ละตัวฟาร์มปกติไหม เรียนรู้อะไร แก้อะไรไป',
  '/report 7 — รายได้เฉลี่ยย้อนหลัง',
  '/advice — คำแนะนำ',
  '',
  '⚙ ตั้งค่า',
  '/set — สวิตช์และตัวเลขระบบอัตโนมัติทั้งหมด',
  '/notify — เลือกแจ้งเตือน · /mute 2h — งดแจ้งเตือนชั่วคราว',
  '/premium — ตั้งว่าบัญชีไหนมี Premium',
  '/update — เช็ค/ติดตั้งอัปเดต',
].join('\n');
// the "/" menu in Telegram
const MENU = [['status', 'ทุกบัญชีแบบสั้น'], ['acc', 'ละเอียดบัญชี เช่น /acc 1'], ['money', 'รายได้'], ['alerts', 'ปัญหาที่ค้างอยู่'], ['shot', 'ภาพหน้าจอเกม เช่น /shot 1'],
  ['bag', 'กระเป๋า'], ['eyes', 'ผู้เฝ้าจอ: ดูจอทุกตัว'], ['keeper', 'ผู้คุมตัวละคร'], ['review', 'ผู้ตรวจโปรแกรม'], ['log', 'เหตุการณ์ล่าสุด เช่น /log 1'], ['auto', '/auto on all หรือ /auto off 2'], ['clean', 'จัดกระเป๋าตรงที่ยืน /clean 1'], ['maps', 'แมพที่เคยฟาร์ม'],
  ['claim', 'รับของ /claim all'], ['junk', 'ขายขยะมอน /junk all'], ['reload', 'โหลดหน้าเกมใหม่ เช่น /reload 1'], ['pc', 'เครื่องและโปรแกรม'], ['daily', 'ของรอรับ'],
  ['bosses', 'บอส'], ['events', 'อีเวนต์'],
  ['respawn', 'เกิดใหม่ /respawn all'], ['salvage', 'ย่อยของไร้ค่า /salvage all'], ['buy', 'ซื้อยา /buy 1'], ['bounty', 'ค่าหัว /bounty on all'], ['spam', 'กดสกิลเอง /spam 1 on 1,2'],
  ['refine', 'ตีบวก /refine 1'], ['say', 'แชทในเกม /say 1 ข้อความ'], ['guard', 'ของในกระเป๋าจะไปไหน'], ['watch', 'ราคาตลาดที่ติดตาม'], ['price', 'เช็คราคาละเอียดทีละชิ้น'], ['listings', 'ของที่ลงขาย'], ['report', 'รายได้ย้อนหลัง /report 7'],
  ['advice', 'คำแนะนำ'], ['set', 'สวิตช์/ตัวเลขระบบอัตโนมัติ'], ['notify', 'เลือกแจ้งเตือน'], ['mute', 'งดแจ้งเตือน /mute 2h'], ['premium', 'Premium รายบัญชี'], ['windows', 'ซ่อน/แสดงหน้าเกม'],
  ['restart', 'เปิดโปรแกรมใหม่'], ['open', 'เปิดบัญชี /open 1'], ['close', 'ปิดบัญชี /close 1'], ['update', 'อัปเดตโปรแกรม'], ['help', 'คำสั่งทั้งหมด']].map(([command, description]) => ({ command, description }));
// ---------- plain Thai messages, no "/" needed: "ย่อยของทุกจอ", "ตั้งตีมอนจอ 2", "ภาพจอ 1", "หยุดทั้งหมด" ----------
// buttons under the chat box: the everyday things one tap away
const KEYBOARD = { keyboard: [['สถานะ', 'ภาพจอ 1', 'รายได้'], ['ตีมอนทุกจอ', 'หยุดทุกจอ', 'เกิดใหม่ทุกจอ'], ['ฝากของทุกจอ', 'ย่อยของทุกจอ', 'รับของทุกจอ'], ['ปัญหา', 'บอส', 'เมนู']].map((r) => r.map((text) => ({ text }))), resize_keyboard: true, is_persistent: true };
const NATURAL_HELP = [
  '💬 พิมพ์ภาษาไทยได้เลย ไม่ต้องมี / (หรือกดปุ่มใต้ช่องพิมพ์)',
  'เลือกจอ: "ทุกจอ" / "ทั้งหมด" · "จอ 2" · "จอ 1 3" · หรือชื่อตัวละคร',
  '',
  'ตีมอนทุกจอ · ตั้งตีมอนจอ 2 · หยุดจอ 1 · พักจอทุกจอ',
  'ภาพจอ 1 · สถานะ · สถานะจอ 2 · รายได้ · ปัญหา · กระเป๋า',
  'ย่อยของทุกจอ (ถามยืนยันก่อน) · ฝากของจอ 1 · รับของทุกจอ',
  'ตามชื่อของ: ย่อย แหวนเหล็ก ทุกตัว · เก็บ แหวนผู้คุม (ไม่ขาย/ไม่ย่อย) · เลิกเก็บ ... · รายการเก็บ',
  'เกิดใหม่ทุกจอ · ไปบอสโลก · บอส · ค่าหัวทุกจอ · ปิดค่าหัว',
  'แมพจอ 1 · ไปแมพ 2 จอ 1 · ตีบวกจอ 1 · ซื้อยา',
  'ซ่อนจอ · แสดงจอ · รีโหลดจอ 2 · เปิดเกมทุกจอ · ปิดเกมจอ 3',
  'เงียบ 2 ชม. · เลิกเงียบ · ตั้งค่า · คอม · อัปเดต · รีสตาร์ท',
  'ราคา ชื่อของ · ของที่ลงขาย · คำแนะนำ · สรุป 7 วัน',
  '',
  'คำสั่งแบบ / ยังใช้ได้เหมือนเดิม: /help',
].join('\n');
// which accounts a message names ('' = none named)
const ACC_MARK = '(?:จอ|ตัว|ไอดี|บัญชี|acc|id|#)\\s*(?:ที่\\s*)?';
const ACC_NUMS = '\\d+(?:\\s*(?:,|และ|กับ|&|\\s)\\s*\\d+)*';
const ACC_RE = () => new RegExp(`${ACC_MARK}(${ACC_NUMS})`, 'gi');
const ALL_RE = /(ทุก|ทั้ง)\s*(จอ|ตัว|ไอดี|บัญชี|id|acc|อัน)|ทั้งหมด|ทุกคน|(?:ให้)?หมดเลย|ให้หมด|\ball\b|everyone/i;
function accountsIn(t) {
  if (ALL_RE.test(t)) return 'all';
  const list = HUB.store.data.accounts; const nums = new Set();
  for (const m of t.matchAll(ACC_RE())) for (const n of m[1].match(/\d+/g)) if (Number(n) >= 1 && Number(n) <= list.length) nums.add(Number(n));
  if (/(จอ|ตัว|ไอดี|บัญชี)(ที่)?แรก/.test(t)) nums.add(1);
  if (/(จอ|ตัว|ไอดี|บัญชี)(ที่)?สุดท้าย/.test(t) && list.length) nums.add(list.length);
  const low = t.toLowerCase();
  list.forEach((a, i) => { const n = String((HUB.rt(a.id).data.stats || {}).name || '').toLowerCase(); if (n.length >= 3 && low.includes(n)) nums.add(i + 1); });
  return [...nums].sort((x, y) => x - y).join(' ');
}
const numsOut = (t) => (t.replace(ACC_RE(), ' ').match(/\d+(?:\.\d+)?/g) || []);
// the item name left in a message once the command word, the accounts and the filler are taken out ('' = none)
function itemWords(t) {
  let q = ` ${t} `.replace(new RegExp(ALL_RE.source, 'gi'), ' ').replace(ACC_RE(), ' ');
  for (const a of HUB.store.data.accounts) { const n = String((HUB.rt(a.id).data.stats || {}).name || ''); if (n.length >= 3) q = q.replace(new RegExp(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), ' '); }
  q = q.replace(/\s(ของ|ให้หน่อย|หน่อย|ที|ด้วย|ให้|ไว้|นะ|ครับ|ค่ะ|คับ|จ้า|ที่มี|ใน|กระเป๋า|ทุกชิ้น|ชิ้น)(?=\s)/g, ' ').replace(/\s+/g, ' ').trim().replace(/^ของ(?=\S)/, '');
  q = q.replace(/(?:ไว้ก่อน|ไว้|แล้ว|ด้วย|นะ|เลย|ทิ้ง|ให้หมด)$/, '').trim();
  q = q.replace(/(?:ของ)?ในกระเป๋า|ตัว(?:แรก|สุดท้าย)/g, ' ').replace(/\s+/g, ' ').trim();
  if (!q || /^(ไร้ค่า|ขยะ|ที่ไม่ใช้|ทั้งหมด|ทุกอย่าง|ทุกชิ้น|ไม่มีค่า|อัตโนมัติ|ของ)$/.test(q)) return '';
  return q.length >= 2 ? q : '';
}
// ---------- settings in words: "ปิดขายขยะอัตโนมัติ", "จัดกระเป๋าที่ 70%", "ปิดแจ้งเตือนตาย", "จอ 2 มีพรีเมียม", "กดสกิล 1 2 3 จอ 1" ----------
const OFF_RE = /(?<!เ)ปิด|ไม่ต้อง|เลิก|หยุด|ไม่เอา|ยกเลิก|\boff\b/i;
const AUTO_WORD = /อัตโนมัติ|เอง|ออโต้|auto|ระบบ|สวิตช์/i;
// [what the player says, the switch, needs "อัตโนมัติ / เอง" (the same words are also an order to do it now)]
const SWITCH_WORDS = [
  [/ตั้งราคาใหม่|รีไพรซ์|reprice/i, 'ตั้งราคาใหม่'], [/บอทตลาด/, 'บอทตลาด'], [/สรุป(ราย)?ชั่วโมง|สรุปทุกชั่วโมง/, 'สรุปรายชั่วโมง'],
  [/สรุป(ตอน)?เช้า/, 'สรุปเช้า'], [/ผู้เฝ้าจอ|เฝ้าจอ|ผู้เฝ้า/, 'เฝ้าจอ'], [/ผู้คุม(ตัวละคร)?เกิด/, 'ผู้คุมเกิด'], [/ผู้คุม(ตัวละคร)?รีเซ็ต/, 'ผู้คุมรีเซ็ต'],
  [/ผู้คุม(ตัวละคร)?แจ้ง/, 'ผู้คุมแจ้ง'], [/ผู้คุม/, 'ผู้คุม'], [/ตรวจย้อน|ผู้ตรวจ/, 'ตรวจย้อน'], [/แก้(ออโต้|auto)?ค้าง/i, 'แก้ค้าง'],
  [/เกิดที่เดิม/, 'เกิดที่เดิม'], [/วินโดวส์|windows|เปิดคอม/i, 'เปิดกับวินโดวส์'], [/รับค่าหัว/, 'รับค่าหัว'], [/ตีเฉพาะ(มอน)?เป้า/, 'ตีเฉพาะเป้า'],
  [/กันตายวน|วนตาย|ตายวน/, 'วนตาย'], [/หยุด(เมื่อ)?ยาหมด|ยาหมดหยุด/, 'หยุดยาหมด'], [/คืนแรม/, 'แรม'], [/บันทึกสถิติ|เก็บสถิติ/, 'สถิติ'],
  [/เปิดออโต้ต่อ|เปิดต่อ(หลัง|เอง)/, 'เปิดต่อ'],
  [/ต่อใหม่|ต่อเน็ตใหม่|reconnect/i, 'ต่อใหม่', true], [/ขายขยะ/, 'ขายขยะ', true], [/จัดกระเป๋า/, 'จัดกระเป๋า', true],
  [/ซื้อยา/, 'ซื้อยา', true], [/ลงตลาด|ลงขาย/, 'ลงตลาด', true], [/ย่อย|แยกชิ้น/, 'ย่อย', true],
];
const NUM_WORDS = [
  [/จัดกระเป๋า.*?(ที่|เมื่อ|ตอน|ถึง)/, 'จัดกระเป๋าที่'], [/(ลงตลาด|ลงขาย).*?(ตั้งแต่|ขั้นต่ำ|อย่างน้อย)|(ขั้นต่ำ|อย่างน้อย).*?(ลงตลาด|ลงขาย)/, 'ลงตลาดตั้งแต่'],
  [/(ย่อย|แยกชิ้น)(ครั้งละ|รอบละ)/, 'แยกชิ้นครั้งละ'], [/บอส.*?ล่วงหน้า|ล่วงหน้า.*?บอส/, 'บอสล่วงหน้า'], [/ต่อใหม่.*?(หลัง|รอ)|หลุด.*?(รอ|หลัง)/, 'ต่อใหม่นาที'],
  [/(ออโต้|auto)?ค้าง.*?(เตือน|นาที)/i, 'ค้างนาที'], [/แรม.*?(สูงสุด|เกิน|ไม่เกิน)/, 'แรมสูงสุด'], [/ยา.*?เหลือ.*?นาที|เตือนยา/, 'ยาเหลือ'],
];
const NOTICE_WORDS = [
  [/ตายบ่อย/, 'deathRate'], [/ตาย/, 'death'], [/หลุด/, 'disconnect'], [/เลเวลอั[ปพ]|เวลอั[ปพ]|level ?up/i, 'levelUp'], [/กระซิบ|whisper/i, 'whisper'],
  [/ปาร์ตี้|party/i, 'party'], [/การ์ด/, 'card'], [/ของมีค่า/, 'valuable'], [/(ดรอป|ของ)หายาก/, 'rareDrop'], [/ยา/, 'potion'], [/กระเป๋า/, 'weight'],
  [/พรีเมี[ยี่]+ม|premium/i, 'premium'], [/บอสสนาม/, 'fieldBoss'], [/บอส/, 'worldBoss'], [/อีเว[นน้]+[ตท]์?|event/i, 'event'], [/รายวัน/, 'daily'],
  [/ราคา/, 'marketWatch'], [/(หน้าเกม)?ค้าง|crash/i, 'crash'], [/ปิดปรับปรุง|อัปเดตเกม|อัพเดทเกม/, 'maintenance'], [/(ออโต้|auto).*ไม่ทำงาน|idle/i, 'idle'], [/ของใกล้หมด/, 'itemLow'],
];
function settingsOrder(t, acc) {
  if (/^(เลิกเก็บ|ไม่ต้องเก็บ|ยกเลิกเก็บ|เก็บ|อย่าขาย|ห้ามขาย|อย่าย่อย|ห้ามย่อย)/.test(t) && !/อุปกรณ์\s*(ขาว|normal|ธรรมดา)/i.test(t)) return null; // the keep list
  const off = OFF_RE.test(t); const on = /เปิด|ด้วย|\bon\b|เอา/i.test(t);
  // AUTO's loot filter: "ไม่เก็บอุปกรณ์ขาว" = the switch on, "เก็บอุปกรณ์ขาวด้วย" = off
  if (/อุปกรณ์\s*(ขาว|normal|ธรรมดา)/i.test(t)) return [`/set ไม่เก็บอุปกรณ์ขาว ${/ไม่เก็บ|อย่าเก็บ|ห้ามเก็บ/.test(t) ? (/(?<!เ)ปิด/.test(t) ? 'off' : 'on') : 'off'}`];
  // notices by kind ("ปิดแจ้งเตือนตาย"): "แจ้งเตือน" alone = the list
  if (/แจ้ง/.test(t)) {
    if (/^แจ้งเตือน(อะไรบ้าง|ทั้งหมด)?$/.test(t)) return ['/notify'];
    const k = NOTICE_WORDS.find(([re]) => re.test(t.replace(/แจ้ง(เตือน)?/, ' ')));
    if (k) return [`/notify ${k[1]} ${off ? 'off' : 'on'}`];
  }
  // a number setting ("จัดกระเป๋าที่ 70%", "ลงตลาดตั้งแต่ 500k")
  const num = /(\d[\d,.]*\s*[kKmM]?)\s*(%|g|gold|โกลด์|นาที|mb|เมก)?/i.exec(t.replace(ACC_RE(), ' '));
  if (num) { const w = NUM_WORDS.find(([re]) => re.test(t)); if (w) return [`/set ${w[1]} ${num[1].replace(/\s+/g, '').replace(/,/g, '')}`]; }
  // Premium: "จอ 2 มีพรีเมียม" / "ตัว 3 ไม่มี premium" / "พรีเมียม"
  if (/พรีเมี[ยี่]+ม|premium/i.test(t)) {
    const mode = /ไม่มี|หมด(อายุ)?|\bno\b/i.test(t) ? 'no' : /ดูเอง|อัตโนมัติ|\bauto\b/i.test(t) ? 'auto' : /มี|\byes\b|ซื้อแล้ว|ต่อแล้ว/i.test(t) && !/ไหน|ใคร|ไหม|มั้ย/.test(t) ? 'yes' : '';
    return [mode && acc ? `/premium ${acc === 'all' ? 'all' : acc} ${mode}` : '/premium'];
  }
  // the program's own skill presser ("กดสกิล 1 2 3 จอ 1")
  if (/กดสกิล|ส[แป]?[ปแ]?ามสกิล|สแปม|สปาม|spam|ย้ำสกิล/i.test(t)) {
    const id = (acc && acc !== 'all' ? acc.split(' ')[0] : '1');
    if (off) return [`/spam ${id} off`];
    const keys = numsOut(t.replace(/\d+\s*(ms|มิล)/gi, ' ')).filter((n) => Number(n) >= 1 && Number(n) <= 12);
    return [`/spam ${id} on${keys.length ? ` ${keys.join(',')}` : ''}`];
  }
  // a switch: "เปิด/ปิด" + its name (the words that are also an order need "อัตโนมัติ / เอง")
  if (off || on) {
    const w = SWITCH_WORDS.find(([re, , needs]) => re.test(t) && (!needs || AUTO_WORD.test(t)));
    if (w && !(w[1] === 'เปิดกับวินโดวส์' && !/พร้อม|กับ|ตอนเปิด|เปิดคอม/.test(t))) return [`/set ${w[1]} ${off ? 'off' : 'on'}`];
  }
  return null;
}
// the player's own chat line ("พิมพ์แชทจอ 1 ว่า ...", "บอกในปาร์ตี้ว่า ..."): read from the raw message (the words after ว่า stay as typed)
function sayOrder(raw) {
  const m = /^(?:ช่วย|รบกวน)?\s*(?:พิมพ์|แชท|บอก|พูด|ส่งข้อความ|ประกาศ|ตะโกน)([^]*?)ว่า\s*([^]+)$/.exec(String(raw || '').trim());
  if (!m) return null;
  const head = m[1]; const acc = accountsIn(head); const id = acc && acc !== 'all' ? acc.split(' ')[0] : '1';
  const room = /ปาร์ตี้|party|ตี้/i.test(head) ? 'party ' : /กิลด์|guild/i.test(head) ? 'guild ' : /โลก|world/i.test(head) ? 'world ' : /เทรด|trade|ซื้อขาย/i.test(head) ? 'trade ' : '';
  return `/say ${id} ${room}${m[2].trim()}`;
}
HUB.sayOrder = sayOrder;

// a message -> one or more "/" commands, or a reply of its own
function naturalToCommands(text) {
  const t = text.trim(); const acc = accountsIn(t); const off = /((?<!เ)ปิด|หยุด|เลิก|off|ไม่ต้อง)/i.test(t);
  const each = (cmd, def = '1') => pickAccounts(acc || def).map((id) => `${cmd} ${pickNo(id)}`);
  if (/^(ช่วย|help|เมนู|menu|คำสั่ง|สั่งอะไรได้|ทำอะไรได้|start(?!\s*(auto|farm))|เริ่มต้น|สวัสดี|hi|hello)/i.test(t)) return { help: true };
  if (/(เก็บ|รับ)(รางวัล|ของรายวัน|จดหมาย)/.test(t)) return [`/claim ${acc || 'all'}`];
  const set = settingsOrder(t, acc); if (set) return set;
  if (/^(เช็ค|เช็ก|ตรวจ|ดู)?ราคา(ตลาด|ในตลาด)$/.test(t)) return ['/watch'];
  if (/^ราคา\s*(.+)/.test(t)) return [`/watch find ${/^ราคา\s*(.+)/.exec(t)[1]}`];
  if (/^(เช็ค|เช็ก|ตรวจ)ราคา/.test(t)) return [`/price ${t.replace(/^(เช็ค|เช็ก|ตรวจ)ราคา\s*/, '')}`.trim()];
  // by the item's name: "เก็บ แหวนผู้คุม" (never sold / salvaged / listed), "เลิกเก็บ ...", "ย่อย แหวนเหล็ก ทุกตัว"
  const named = (re) => itemWords(t.replace(re, ' '));
  if (/^(เลิกเก็บ|ไม่ต้องเก็บ|ยกเลิกเก็บ)/.test(t)) { const q = named(/^(เลิกเก็บ|ไม่ต้องเก็บ|ยกเลิกเก็บ)/); return [q ? `/keep del ${q}` : '/keep']; }
  if (/^(รายการเก็บ|ของที่เก็บ|เก็บอะไรไว้|ของที่สั่งเก็บ)|ของที่(ห้ามขาย|ห้ามย่อย|สั่งเก็บ|เก็บไว้)/.test(t)) return ['/keep'];
  if (/^(เก็บ|อย่าขาย|ห้ามขาย|อย่าย่อย|ห้ามย่อย)/.test(t)) { const q = named(/^(เก็บ(ไว้)?|อย่าขาย|ห้ามขาย|อย่าย่อย|ห้ามย่อย)/); return [q ? `/keep add ${q}` : '/keep']; }
  if (/ย่อย/.test(t)) { const q = named(/ย่อย/); return q ? [`/scrap ${acc || 'all'} | ${q}`] : [`/salvage ${acc || 'all'}`]; }
  if (/รีสตาร์ท|restart|เปิดโปรแกรมใหม่/i.test(t)) return ['/restart'];
  if (/บอส/.test(t)) return ['/bosses'];
  if (/ค่าหัว|bounty/i.test(t)) return [`/bounty ${off ? 'off' : 'on'} ${acc || 'all'}`];
  if (/เกิด|ฟื้น|รีสปอน|respawn|revive|ชุบ/i.test(t)) return [`/respawn ${acc || 'all'}`];
  if (/ซื้อยา|ซื้อโพชั่น/.test(t)) { const n = numsOut(t); return [`/buy ${n.length ? `${(acc || '1').split(' ')[0]} ${n.join(' ')}` : ''}`.trim()]; }
  if (/เลิกเงียบ|ยกเลิกเงียบ|เปิดแจ้งเตือน/.test(t)) return ['/mute off'];
  if (/เงียบ|งดแจ้งเตือน|(?<!เ)ปิดแจ้งเตือน|ไม่ต้องแจ้ง(เตือน)?\s*\d|mute/i.test(t)) { const n = numsOut(t)[0] || '1'; return [`/mute ${n}${/นาที|min|m\b/i.test(t) ? 'm' : 'h'}`]; }
  if (/ซ่อน|(?<!เ)ปิดจอ|(?<!เ)ปิดหน้าจอ/.test(t)) return ['/windows hide']; // the screens only: the games keep playing
  if (/ตีบวก|refine/i.test(t)) return off ? each('/refine', '1').map((c) => c + ' stop') : each('/refine');
  if (/เฝ้าจอ|เฝ้าเกม|ผู้เฝ้า|จอเป็นไง|ตัวละครเป็นไง|ดูจอทุกตัว|ดูทุกจอ|ดูจอทุกจอ|eyes/i.test(t) && !/ปิด|เปิด|สวิตช์|ขอดู|ภาพ|รูป|แคป/.test(t)) return ['/eyes'];
  if (/ภาพ(?!รวม)|รูป|แคป|ถ่าย|ส่อง|screenshot|shot|ขอดูจอ|ดูจอ/i.test(t)) return each('/shot');
  if ((/แสดง|โชว์|show|เปิดจอ|เปิดหน้า/i.test(t) || /จอ.*ขึ้นมา|เอาจอ/.test(t)) && !/สถานะ/.test(t)) return acc && acc !== 'all' ? [`/show ${acc}`] : ['/windows show'];
  if (/พักจอ/.test(t)) return [`/sleep ${acc || 'all'}`];
  if (/รีโหลด|โหลดใหม่|รีเฟรช|reload|\bf5\b/i.test(t)) return acc ? [`/reload ${acc}`] : { text: 'รีโหลดจอไหน? เช่น "รีโหลดจอ 2" หรือ "รีโหลดทุกจอ"' };
  if (/(?<!เ)ปิดเกม|(?<!เ)ปิดไอดี|ออกเกม/.test(t)) return acc ? [`/close ${acc}`] : { text: 'ปิดเกมจอไหน? เช่น "ปิดเกมจอ 3"' };
  if (/เปิดเกม|เปิดไอดี|เข้าเกม/.test(t)) return [`/open ${acc || 'all'}`];
  if (/แมพ|map/i.test(t)) return each('/maps');
  if (/ปลดล็อก|ปลดล็อค|เลิกล็อก|unlock/i.test(t)) return ['/unlock'];
  if (/ตรวจโปรแกรม|รีวิว|review|ผู้ตรวจ|โปรแกรมทำอะไร/i.test(t)) return ['/review'];
  if (/คุมตัวละคร|ผู้คุม|keeper|ตัวละครปกติ/i.test(t)) return ['/keeper'];
  if (/ถอน(ของ)?(จาก|ใน|ที่)?ตลาด|ถอนของที่(ลง)?ขาย|เอาของ(ใน|จาก)?ตลาดคืน|ยกเลิก(การ)?(วาง|ลง)?ขาย/.test(t)) return [`/recall ${acc || 'all'}`];
  if (/ขาย(ของ)?ขยะ|ขายของดรอป|ขายดรอป|junk/i.test(t) && !/ปิด|เปิด|ตั้ง|สวิตช์/.test(t)) return [`/junk ${acc || 'all'}`];
  if ((/จัดกระเป๋า|เคลียร์|ล้างกระเป๋า|แยกชิ้น/.test(t) || /^ขายของ$/.test(t) || /กระเป๋า.*(จัด|เคลียร์|ล้าง)/.test(t)) && !/สวิตช์|ตั้ง/.test(t)) return [`/clean ${acc || 'all'}`];
  if (/รับของ|รับรางวัล|เคลม|claim|จดหมาย|เมล|mail/i.test(t)) return [`/claim ${acc || 'all'}`];
  if (/ของในกระเป๋า|จะไปไหน|คุ้มกัน|guard/i.test(t)) return ['/guard'];
  if (/กระเป๋า|bag/i.test(t)) return [`/bag ${acc || 'all'}`];
  if (/ลงขาย|ที่ขายอยู่|ขาย(อะไร)?อยู่|ของที่ขาย|ที่ลงไว้|listing/i.test(t)) return [`/listings ${acc || 'all'}`];
  if (/^ราคา\s*(.+)/.test(t)) return [`/watch find ${/^ราคา\s*(.+)/.exec(t)[1]}`];
  if (/ติดตามราคา|ตลาด/.test(t)) return ['/watch'];
  if (/สรุป|ย้อนหลัง|report|รายงาน|สัปดาห์|อาทิตย์/i.test(t)) return [`/report ${numsOut(t)[0] || 7}`];
  if (/เงิน|รายได้|กำไร|ได้เท่าไ|money|income|ตัง|ชั่วโมงละ|ต่อชั่วโมง|ต่อชม|ชม\.ละ/i.test(t)) return ['/money'];
  if (/ปัญหา|เตือน|alert|ผิดปกติ|แปลกๆ|มีอะไรไหม/i.test(t)) return ['/alerts'];
  if (/แนะนำ|advice|ควรทำอะไร|ทำอะไรดี|ควรทำไง/i.test(t)) return ['/advice'];
  if (/อัปเดต|อัพเดท|อัพเดต|update|เวอร์ชั่น|เวอร์ชัน|version/i.test(t)) return [/เลย|ติดตั้ง|now/i.test(t) ? '/update now' : '/update'];
  if (/ตั้งค่า|สวิตช์|setting/i.test(t)) return ['/set'];
  if (/คอม|เครื่อง|แรม|ram|\bpc\b/i.test(t)) return ['/pc'];
  if (/log|ล็อก|เหตุการณ์|ประวัติ/i.test(t)) return each('/log');
  if (/อีเวนต์|อีเว้นท์|event/i.test(t)) return ['/events'];
  if (/รายวัน|ภารกิจ|pass|เควส/i.test(t)) return ['/daily'];
  // AUTO last: "ตี" / "ฟาร์ม" are in many phrases above
  if (off && /(ออโต้|auto|ตี|ฟาร์ม|บอท|ทุกจอ|ทั้งหมด|จอ)/i.test(t) || /^(หยุด|stop)|พัก(ฟาร์ม|ตี|ออโต้)|เบรก/i.test(t)) return [`/auto off ${acc || 'all'}`];
  if (/สถานะ|เป็นไง|เป็นยังไง|status|เช็ค|ดู/i.test(t)) return acc && acc !== 'all' ? [`/acc ${acc}`] : ['/status'];
  if (/ออโต้|auto|ตีมอน|ฟาร์ม|\bfarm|ตี|เริ่ม|ลุย|บอท/i.test(t)) return [`/auto on ${acc || 'all'}`];
  if (acc) return acc === 'all' ? ['/status'] : [`/acc ${acc}`];
  return null;
}
// the orders a message became, run one after the other (a salvage / restart only asks; "ยืนยัน" runs it)
async function runOrders(r, t) {
  HUB.log.info(`telegram: "${t.slice(0, 30)}" -> ${r.join(' + ')}`);
  const out = [];
  for (const c of r) {
    const res = await remoteCommand(c); // eslint-disable-line no-await-in-loop
    if (/^\/(salvage|scrap|restart|recall)\b/.test(c) && !/\byes$/.test(c) && /ยืนยัน/.test(res || '')) HUB.tgPending = { cmd: c, at: Date.now() };
    if (res) out.push(typeof res === 'string' ? res : res.text || res.caption || '');
  }
  return out.filter(Boolean).join('\n\n');
}
const helpText = () => (HUB.assistantHelp ? HUB.assistantHelp() : NATURAL_HELP);
const CONFIRM_RE = /^(ยืนยัน|ตกลง|ok|yes|ใช่|เอา|จัดไป|ได้|โอเคเลย|ทำเลย)\s*(ครับ|ค่ะ|คับ|จ้า|เลย)?\s*$/i;
const CANCEL_RE = /^(ยกเลิก|ไม่เอา|ไม่ใช่|ไม่ต้อง|cancel|no|ช่างมัน)\s*(ครับ|ค่ะ|คับ|จ้า|แล้ว)?\s*$/i;
const HELP_RE = /^(ทำอะไรได้|ช่วยอะไรได้|สั่งอะไรได้|ถามอะไรได้|ใช้ยังไง|ใช้งานยังไง|วิธีใช้|ช่วยเหลือ|help|เมนู|menu|คำสั่ง|start(?!\s*(auto|farm))|เริ่มต้น|มีคำสั่งอะไร|พิมพ์อะไรได้|สอนใช้|สอนหน่อย|สอน$)/i;
// what a message means, without doing anything (the tests read every phrase through this):
//   { confirm } · { cancel } · { help } · { reply } · { steps: [{ reply } | { orders }] } · { orders } · { ask } · { guess } · { unknown }
function planMessage(text) {
  const t = String(text || '').trim();
  if (CONFIRM_RE.test(t)) return { confirm: true };
  if (CANCEL_RE.test(t)) return { cancel: true };
  const say = sayOrder(t); if (say) return { orders: [say] }; // the player's own chat line, as typed
  const clean = (HUB.politeStrip && HUB.politeStrip(t)) || t; // "ช่วย...หน่อยครับ" = the order itself
  if (HELP_RE.test(clean) || HELP_RE.test(t)) return { help: true };
  // "A แล้ว B" / "รับของ ขายขยะ แล้วจัดกระเป๋า": each part alone, when every part makes sense alone (else the whole message is one)
  const one = (x) => { const q = HUB.assistantReply && HUB.assistantReply(x); if (q) return { reply: q }; const r = naturalToCommands(x); return Array.isArray(r) ? { orders: r, text: x } : null; };
  const GENERIC = /^(ดู|เช็ค|เช็ก|ขอ|ช่วย|ให้|เอา|เปิด|ปิด|ทำ|จอ|ตัว|ทุกจอ|ทุกตัว|ทั้งหมด|หมดเลย|on|off)$/i;
  // a space list only when every word is an order of its own: never a name, an item, an English word, or an order that takes a name after it
  const ARG_VERB = /^(เก็บ|เลิกเก็บ|ไม่ต้องเก็บ|ยกเลิกเก็บ|อย่าขาย|ห้ามขาย|อย่าย่อย|ห้ามย่อย|ย่อย|เช็คราคา|เช็กราคา|ตรวจราคา|ราคา|ซื้อ|ตีบวก|พิมพ์|บอก)$/;
  const words = (x) => { const w = x.split(/\s+/).filter(Boolean); if (w.length < 2 || ARG_VERB.test(w[0]) || w.some((y) => y.length < 3 || GENERIC.test(y) || /^[a-z0-9.%]+$/i.test(y) || (HUB.accountsIn && HUB.accountsIn(y)))) return null; const each = w.map(one); return each.every((e) => e && e.orders) ? each : null; };
  const parts = HUB.assistantSplit ? HUB.assistantSplit(clean) || [clean] : [clean];
  const steps = []; let split = parts.length > 1;
  for (const x of parts) { const w = words(x); if (w) { steps.push(...w); split = true; } else steps.push(one(x)); }
  if (split && steps.length > 1 && steps.every(Boolean)) {
    const same = steps.every(x => x.orders && JSON.stringify(x.orders) === JSON.stringify(steps[0].orders));
    return same ? { orders: steps[0].orders } : { steps }; }
  const said = HUB.assistantReply && HUB.assistantReply(clean); // small talk, questions about the characters
  if (said) return { reply: said };
  const r = naturalToCommands(clean);
  if (Array.isArray(r)) return { orders: r };
  if (r && r.help) return { help: true };
  if (r && r.text) return { ask: r.text };
  const guess = HUB.assistantGuess && HUB.assistantGuess(clean);
  return guess ? { guess } : { unknown: true };
}
HUB.planMessage = planMessage;
// plain words (Telegram and the 🤖 panel): the in-program assistant (assistant.js) - no AI service, no key, no cost
async function naturalCommand(text) {
  const t = text.trim();
  const fresh = (p) => p && Date.now() - p.at < 120000;
  const plan = planMessage(t);
  // "ยืนยัน" after a question that asked for it (salvage, restart), or "ใช่" to the assistant's "did you mean ...?": within 2 minutes
  if (plan.confirm) {
    const p = HUB.tgPending; HUB.tgPending = null;
    if (fresh(p)) return remoteCommand(`${p.cmd} yes`);
    const q = HUB.asstPending; HUB.asstPending = null;
    if (fresh(q)) return naturalCommand(q.text);
    return 'ไม่มีอะไรรอยืนยัน 👍';
  }
  if (plan.cancel) { HUB.tgPending = null; HUB.asstPending = null; return 'ยกเลิกแล้ว'; }
  if (plan.help) return { text: helpText(), markup: KEYBOARD };
  if (plan.reply) return plan.reply;
  if (plan.ask) return plan.ask;
  if (plan.steps) {
    const out = [];
    for (const x of plan.steps) out.push(x.reply || await runOrders(x.orders, x.text)); // eslint-disable-line no-await-in-loop
    return out.filter(Boolean).join('\n\n');
  }
  if (plan.orders) return runOrders(plan.orders, t);
  if (plan.guess) { HUB.asstPending = { text: plan.guess, at: Date.now() }; return `ไม่แน่ใจ 🤔 หมายถึง "${plan.guess}" ใช่ไหม? พิมพ์ "ใช่" เพื่อทำ · หรือพิมพ์ "ทำอะไรได้" ดูทั้งหมด`; }
  return { text: `ยังไม่เข้าใจ 🤔 ลองพิมพ์สั้นๆ อีกที\n\n${helpText()}`, markup: KEYBOARD };
}
HUB.remoteCommand = (text) => remoteCommand(text);
HUB.accountsIn = (t) => accountsIn(t);
HUB.naturalToCommands = (text) => naturalToCommands(text);

async function remoteCommand(text) {
  if (!text.startsWith('/')) return naturalCommand(text);
  const [cmdRaw, ...rest] = text.split(/\s+/);
  const cmd = cmdRaw.toLowerCase().replace(/@.*$/, '');
  const arg = rest.join(' ');
  HUB.log.info(`telegram command: ${cmd}${arg ? ' ' + arg.slice(0, 20) : ''}`);
  const list = HUB.store.data.accounts;
  switch (cmd) {
    case '/start':
    case '/help':
      return { text: `${HELP}\n\n${NATURAL_HELP}`, markup: KEYBOARD };
    case '/status': {
      const now = Date.now();
      const lines = list.map((a, i) => {
        const g = HUB.rt(a.id);
        const s = g.data.stats;
        const r = g.data.rates(now);
        if (!g.win || g.win.isDestroyed()) return `${i + 1}. ${a.name} — ปิดอยู่`;
        if (!g.inGame) return `${i + 1}. ${a.name} — ${g.status === 'maintenance' ? 'ปิดปรับปรุง' : 'ยังไม่เข้าเกม'}`;
        return `${i + 1}. ${s.name || a.name} Lv${s.level ?? '?'} ${s.auto ? '▶AUTO' : '■หยุด'}${s.dead ? ' 💀ตาย' : ''}`
          + `\n   HP ${pctText(s.hp, s.maxHp)} · EXP ${typeof s.expPct === 'number' ? s.expPct.toFixed(1) + '%' : '-'} · ${shortNum(r.expPerHour)} EXP/ชม. · รายได้ ${shortNum(r.incomePerHour)}/ชม.`
          + (g.alerts.size ? `\n   ⚠ ${[...new Set([...g.alerts].map((k) => ALERT_TH[k.replace(/:.*/, '')] || k))].join(', ')}` : '');
      });
      const online = Math.max(0, ...[...HUB.games.values()].map((g) => g.data.net.online || 0));
      return `📊 สถานะ${online ? ` · คนในเซิร์ฟ ${online}` : ''}\n${lines.join('\n') || 'ยังไม่มีบัญชี'}`;
    }
    case '/auto':
    case '/sleep': {
      let target = arg;
      let want = null;
      if (cmd === '/auto') {
        const m = /^(on|off|เปิด|ปิด)\b\s*(.*)$/i.exec(arg);
        if (!m) return 'ใช้แบบนี้: /auto on หรือ /auto off (เติมเลขบัญชีได้ เช่น /auto off 2 3)';
        want = /^(on|เปิด)$/i.test(m[1]);
        target = m[2];
      }
      const ids = pickAccounts(target);
      const out = [];
      for (const id of ids) {
        const g = HUB.rt(id);
        const name = (g.data.stats.name || HUB.account(id).name);
        if (!g.win || g.win.isDestroyed() || !g.inGame) { out.push(`– ${name}: ไม่ได้อยู่ในเกม`); continue; }
        // eslint-disable-next-line no-await-in-loop
        const ui = await HUB.liveUi(id);
        if (cmd === '/auto' && ui.auto === want) { out.push(`✔ ${name}: AUTO ${want ? 'เปิด' : 'ปิด'}อยู่แล้ว`); continue; }
        if (cmd === '/sleep' && ui.sleeping) { out.push(`✔ ${name}: พักจออยู่แล้ว`); continue; }
        // eslint-disable-next-line no-await-in-loop
        const r = await HUB.gameCommand(id, cmd === '/auto' ? 'auto' : 'sleep', {});
        out.push(`${r.ok ? '✔' : '✖'} ${name}${r.ok ? (cmd === '/auto' ? `: AUTO ${want ? 'เปิด' : 'ปิด'}แล้ว` : ': พักจอแล้ว') : `: ${r.error}`}`);
        // eslint-disable-next-line no-await-in-loop
        await HUB.sleep(300);
      }
      return out.join('\n') || 'ไม่มีบัญชีที่เลือก';
    }
    case '/daily': {
      const lines = list.map((a, i) => {
        const g = HUB.rt(a.id);
        const w = g.data.rewardsWaiting();
        const c = g.data.checklist;
        if (!c.pass && !c.mail) return `${i + 1}. ${a.name} — ยังไม่มีข้อมูล`;
        const done = c.pass ? c.pass.daily.filter((x) => x.claimed).length : 0;
        return `${i + 1}. ${g.data.stats.name || a.name} — Pass ${done}/${c.pass ? c.pass.daily.length : 4}${w.pass ? ` · 🎁 รอกดรับ ${w.pass}` : ''}${w.mail ? ` · ✉ จดหมายมีของ ${w.mail}` : ''}`;
      });
      return `📋 รายวัน\n${lines.join('\n')}`;
    }
    case '/bosses': {
      const b = HUB.bossView();
      const up = b.field.filter((f) => f.up).map((f) => `♛ ${f.name} (${HUB.mapName(f.map)}) — เกิดแล้ว`);
      const soon = b.field.filter((f) => !f.up && f.inMs < 30 * 60000).map((f) => `♛ ${f.name} (${HUB.mapName(f.map)}) — อีก ${mins(f.inMs)}`);
      const world = b.world.map((w) => `🌋 ${w.name} — ${w.state === 'live' ? `กำลังสู้ ${w.fighters} คน` : `อีก ${mins(w.inMs)}`}`);
      const all = [...world, ...up, ...soon];
      return all.length ? `บอส\n${all.join('\n')}` : 'ยังไม่มีข้อมูลบอส (ต้องมีบัญชีที่อยู่ในเกม)';
    }
    case '/events': {
      const ev = HUB.eventsView();
      return ev.length ? ev.map((e) => (e.live ? `🔥 ${e.name}${e.perks.length ? ' · ' + e.perks.join(' · ') : ''}${e.endsInMs ? ` · เหลือ ${mins(e.endsInMs)}` : ''}` : `⏳ ${e.name} · เริ่มในอีก ${mins(e.startsInMs)}`)).join('\n') : 'ตอนนี้ไม่มีอีเวนต์';
    }
    case '/acc': {
      const ids = pickAccounts(arg || '1');
      return ids.map((id) => accDetail(id)).join('\n\n') || 'ไม่มีบัญชีที่เลือก';
    }
    case '/money': {
      const now = Date.now(); let tot = 0; let totHr = 0; let junk = 0;
      const lines = list.map((a, i) => {
        const g = HUB.rt(a.id); if (!g.inGame) return `${i + 1}. ${a.name} — ไม่ได้อยู่ในเกม`;
        const r = g.data.rates(now); const f = farmHere(a.id, g);
        const net = f ? f.netHr : r.incomePerHour; totHr += net || 0; tot += r.session.gold || 0; junk += r.dropValue || 0;
        // since the 10 Dec patch kills pay in junk (sold to NPC), not Gold — show both
        return `${i + 1}. ${g.data.stats.name || a.name}: ~${shortNum(net)}/ชม. · ตั้งแต่เปิด ${mins(r.playMs)} ได้ ${shortNum(r.session.gold)} Gold + ขยะมอน ~${shortNum(Math.round(r.dropValue || 0))} G · Gold ในมือ ${shortNum(g.data.stats.silver)}`;
      });
      return `💰 รายได้\n${lines.join('\n')}\nรวม ~${shortNum(totHr)}/ชม. · ตั้งแต่เปิด ${shortNum(tot)} Gold + ขยะมอน ~${shortNum(Math.round(junk))} G`;
    }
    case '/alerts': {
      const out = [];
      list.forEach((a, i) => { const g = HUB.rt(a.id); for (const k of g.alerts) out.push(`${i + 1}. ${g.data.stats.name || a.name}: ${ALERT_TH[k.replace(/:.*/, '')] || k}${k.includes(':') ? ' ' + k.split(':')[1] : ''}`); });
      return out.length ? `⚠ ปัญหาที่ค้างอยู่\n${out.join('\n')}` : '✅ ไม่มีปัญหาค้าง';
    }
    case '/log': {
      const [n, cnt] = arg.split(/\s+/); const id = pickAccounts(n || '1')[0]; if (!id) return 'ใช้แบบนี้: /log 1 (เติมจำนวนได้ เช่น /log 1 20)';
      const g = HUB.rt(id); const k = Math.max(1, Math.min(40, Number(cnt) || 12));
      const ev = g.data.events.filter((e) => e.kind !== 'hit' && e.kind !== 'hurt' && e.kind !== 'exp').slice(-k);
      return ev.length ? `📜 ${g.data.stats.name || HUB.account(id).name} ล่าสุด\n${ev.map((e) => `${clock(e.t)} ${e.text}`).join('\n')}` : 'ยังไม่มีเหตุการณ์';
    }
    case '/pc': {
      const u = HUB.updater ? HUB.updater.state() : {}; const sv = HUB.serverLook || {};
      const pages = HUB.openGames().map(([id, g]) => `${pickNo(id)}:${g.memoryMB || '-'}MB`).join(' ');
      const mem = process.memoryUsage ? Math.round(process.memoryUsage().rss / 1048576) : '-';
      let free = '-'; try { const os = require('os'); free = `${Math.round(os.freemem() / 1073741824 * 10) / 10}/${Math.round(os.totalmem() / 1073741824)} GB`; } catch { /* - */ }
      return [`🖥 BinderDash ${appVersion()} · เปิดมา ${mins(process.uptime() * 1000)}`,
        `RAM เครื่องว่าง ${free} · โปรแกรม ${mem}MB · หน้าเกม ${pages || '-'}`,
        `เซิร์ฟเกม: ${sv.ok == null ? 'ยังไม่ได้เช็ค' : sv.ok ? `ตอบ (build ${sv.build})` : 'ไม่ตอบ'}`,
        `อัปเดต: ${u.status === 'ready' ? `${u.version} โหลดไว้แล้ว (/update เพื่อติดตั้ง)` : u.status === 'latest' ? 'ล่าสุดแล้ว' : u.status || '-'}`].join('\n');
    }
    case '/shot': {
      const id = pickAccounts(arg || '1')[0]; const g = id && HUB.rt(id);
      if (!g || !g.win || g.win.isDestroyed()) return 'บัญชีนี้ปิดอยู่';
      let img; try { img = await g.win.webContents.capturePage(); } catch (e) { return `ถ่ายภาพไม่ได้: ${e.message}`; }
      if (!img || img.isEmpty()) return 'ถ่ายภาพไม่ได้ (หน้าต่างซ่อนอยู่และยังไม่วาดภาพ) · ลอง /show ก่อน';
      const s = HUB.store.data.settings;
      await HUB.telegram.sendPhoto(s.telegram.token, s.telegram.chatId, img.resize({ width: Math.min(1280, img.getSize().width) }).toJPEG(75), `${g.data.stats.name || HUB.account(id).name} · ${HUB.mapName(HUB.mapOf(g))} · ${clock(Date.now())}`);
      return '';
    }
    case '/reload':
    case '/open':
    case '/close':
    case '/show': {
      if (!arg) return `ใช้แบบนี้: ${cmd} 1 (หรือ ${cmd} all)`;
      const out = [];
      for (const id of pickAccounts(arg)) {
        const g = HUB.rt(id); const name = g.data.stats.name || HUB.account(id).name; const open = g.win && !g.win.isDestroyed();
        if (cmd === '/open') { if (open) out.push(`✔ ${name}: เปิดอยู่แล้ว`); else { HUB.openGameWin(id, { hidden: true }); out.push(`✔ ${name}: เปิดแล้ว (ซ่อนหน้าต่าง)`); await HUB.sleep(2000); } continue; } // eslint-disable-line no-await-in-loop
        if (!open) { out.push(`– ${name}: ปิดอยู่`); continue; }
        if (cmd === '/close') { HUB.closeGameWin(id); out.push(`✔ ${name}: ปิดแล้ว`); }
        else if (cmd === '/show') { try { g.win.showInactive(); } catch { /* closed */ } out.push(`✔ ${name}: แสดงหน้าต่างแล้ว`); }
        else { g.win.webContents.reload(); out.push(`✔ ${name}: โหลดหน้าเกมใหม่แล้ว (เข้าเกมเองใน ~20 วิ)`); }
      }
      return out.join('\n') || 'ไม่มีบัญชีที่เลือก';
    }
    case '/bag': {
      return pickAccounts(arg).map((id) => {
        const g = HUB.rt(id); const name = g.data.stats.name || HUB.account(id).name; if (!g.inGame) return `– ${name}: ไม่ได้อยู่ในเกม`;
        const junk = HUB.junkStacks(g).reduce((t, x) => t + x.qty, 0); const salv = HUB.salvageCandidates(g); const lst = HUB.listCandidates(g);
        const last = g.sysBag ? `\n   ล่าสุด ${clock(g.sysBag.at)}: ${g.sysBag.why}` : '';
        const ml = g.myListings; const mk = ml ? `\n   ในตลาด ${ml.list.length} ชิ้น${ml.pending ? ` · เงินรอรับ ${ml.pending.toLocaleString('en-US')} G` : ''}` : '';
        return `🎒 ${name}: กระเป๋า ${Math.round(Number(g.data.stats.weightPct) || 0)}%\n   ขยะมอน ${junk} ชิ้น · รอแยกชิ้น ${salv.length} · รอลงตลาด ${lst.length}${mk}${last}\n   📒 วันนี้: ${HUB.ledgerText(HUB.bagLedger(id))}`;
      }).join('\n') || 'ไม่มีบัญชีที่เลือก';
    }
    case '/bank':
    case '/clean': {
      if (!arg) return 'ใช้แบบนี้: /clean 1 (หรือ /clean all) · ขายขยะมอน → แยกชิ้นอุปกรณ์ไร้ค่า → ลงตลาดของแพง ตรงจุดที่ยืน ไม่เดินไปไหน';
      const out = [];
      for (const id of pickAccounts(arg)) {
        const g = HUB.rt(id); const name = g.data.stats.name || HUB.account(id).name;
        const r = await HUB.bagRun(id, 'telegram'); // eslint-disable-line no-await-in-loop
        out.push(r.ok ? `✔ ${name}: ${g.sysBag ? g.sysBag.why : 'เสร็จ'}` : `✖ ${name}: ${r.error}`);
      }
      return out.join('\n');
    }
    case '/maps': {
      const id = pickAccounts(arg || '1')[0]; const g = id && HUB.rt(id); if (!g || !g.inGame) return 'บัญชีนี้ไม่ได้อยู่ในเกม';
      const rows = HUB.farmSummary(id, g.data.stats.level || 0).filter((x) => !HUB.WORLD_ARENAS.has(x.map)).sort((x, y) => (y.netHr || 0) - (x.netHr || 0)).slice(0, 8);
            return rows.length ? `🗺 ${g.data.stats.name || HUB.account(id).name} (อยู่ที่ ${HUB.mapName(HUB.mapOf(g))})\n${rows.map((x, i) => `${i + 1}) ${x.name || HUB.mapName(x.map)} ~${shortNum(x.netHr)}/ชม.${x.deathsHr != null ? ` · ตาย ${Math.round(x.deathsHr)}/ชม.` : ''}${x.map === HUB.mapOf(g) ? ' ◀' : ''}`).join('\n')}\n(ย้ายแมพเองในเกม: โปรแกรมไม่พาเดินไปไหนแล้ว)` : 'ยังไม่มีข้อมูลแมพที่เคยฟาร์ม';
    }
    case '/review': return HUB.auditText ? HUB.auditText() : 'ยังไม่พร้อม';
    case '/keeper': return HUB.keeperText ? HUB.keeperText() : 'ยังไม่พร้อม';
    case '/unlock':
      // 17 Dec, the player: never touch what is locked
      return '🔒 โปรแกรมไม่ปลดล็อกของเด็ดขาด (ทั้งเองและตามคำสั่ง) · อยากปลดชิ้นไหน ปลดในเกมเอง: กระเป๋า › กดที่ชิ้นนั้น › ปลดล็อก';
    case '/junk': {
      const out = [];
      for (const id of pickAccounts(arg)) {
        const g = HUB.rt(id); if (!g.inGame) continue;
        const r = await HUB.junkSellNow(id); // eslint-disable-line no-await-in-loop
        out.push(`${r.ok ? '🪙' : '–'} ${g.data.stats.name || HUB.account(id).name}: ${r.ok ? `ขายขยะ ${r.n} ชิ้น ได้ ${shortNum(r.gold || 0)} G` : r.error}`);
      }
      return out.join('\n') || 'ไม่มีบัญชีในเกม';
    }
    case '/claim': {
      const out = [];
      for (const id of pickAccounts(arg)) {
        const g = HUB.rt(id); if (!g.inGame) continue;
        const r = await HUB.claimRewards(id); // eslint-disable-line no-await-in-loop
        const got = r && r.ok ? [r.mail && `จดหมาย ${r.mail}`, r.daily && `รายวัน ${r.daily}`, r.weekly && `รายสัปดาห์ ${r.weekly}`, r.tiers && 'ขั้น Pass', r.bonus && `กล่องโบนัส Pass ${r.bonus}`].filter(Boolean) : [];
        out.push(`${r && r.ok ? '✔' : '–'} ${g.data.stats.name || HUB.account(id).name}: ${r && r.ok ? (got.length ? 'รับ ' + got.join(' · ') : 'ไม่มีของให้รับ') : (r && r.error) || 'ไม่สำเร็จ'}`);
      }
      return out.join('\n') || 'ไม่มีบัญชีในเกม';
    }
    case '/update': {
      const u = HUB.updater ? HUB.updater.state() : null; if (!u) return 'ไม่มีระบบอัปเดต';
      if (u.manualOnly) return 'บน Mac ต้องดาวน์โหลดเอง';
      if (/^(now|ติดตั้ง)$/i.test(arg)) { HUB.updater.updateNow(); return '⬆ กำลังเช็คตัวล่าสุดแล้วติดตั้ง · โปรแกรมจะปิดแล้วเปิดใหม่พร้อมบัญชีเดิม (~1 นาที)'; }
      HUB.updater.check(true);
      return `เวอร์ชันนี้ ${appVersion()} · ${u.status === 'ready' ? `${u.version} โหลดไว้แล้ว` : u.status === 'latest' ? 'ล่าสุดแล้ว' : u.status}\nติดตั้งเลย: /update now`;
    }
    case '/set': {
      const st = HUB.store.data.settings;
      const isOn = (prop) => (prop === 'autoBuy' ? !!(st.autoBuy && st.autoBuy.on) : !(st[prop] === false || (st[prop] == null && ['autoRespawnHere'].includes(prop))));
      const [k, v] = arg.split(/\s+/);
      const sw = SWITCH[k] ? k : Object.keys(SWITCH).find((x) => SWITCH[x][0] === k);
      const nm = NUMS[k] ? k : Object.keys(NUMS).find((x) => NUMS[x][0] === k);
      if (!k || (!sw && !nm)) return `⚙ สวิตช์ (เปลี่ยน: /set ชื่อ on|off)\n${Object.entries(SWITCH).map(([n, [prop, th]]) => `${isOn(prop) ? '✅' : '⬜'} ${n} — ${th}`).join('\n')}\n\n🔢 ตัวเลข (เปลี่ยน: /set ชื่อ ค่า เช่น /set ขายต่ำกว่า 150k)\n${Object.entries(NUMS).map(([n, [prop, th, u]]) => `${n} = ${st[prop] != null ? (u === 'G' ? shortNum(st[prop]) : st[prop]) : '-'} ${u} — ${th}`).join('\n')}`;
      if (nm) {
        const n = parseNum(v); if (n == null) return `ใช้แบบนี้: /set ${nm} <ตัวเลข> (ตอนนี้ ${st[NUMS[nm][0]] ?? '-'} ${NUMS[nm][2]})`;
        applySettings({ [NUMS[nm][0]]: n }); HUB.log.info(`telegram: ${NUMS[nm][0]} -> ${st[NUMS[nm][0]]}`);
        return `🔢 ${NUMS[nm][1]}: ${NUMS[nm][2] === 'G' ? shortNum(st[NUMS[nm][0]]) : st[NUMS[nm][0]]} ${NUMS[nm][2]}${st[NUMS[nm][0]] !== n ? ' (ปรับให้อยู่ในช่วงที่ใช้ได้)' : ''}`;
      }
      if (!/^(on|off|เปิด|ปิด)$/i.test(v || '')) return `ใช้แบบนี้: /set ${sw} on หรือ /set ${sw} off`;
      const on = /^(on|เปิด)$/i.test(v); const prop = SWITCH[sw][0];
      applySettings(prop === 'autoBuy' ? { autoBuy: { ...(st.autoBuy || {}), on } } : { [prop]: on });
      HUB.pushState(); HUB.log.info(`telegram: ${prop} -> ${on}`);
      return `${on ? '✅ เปิด' : '⬜ ปิด'} ${SWITCH[sw][1]}แล้ว`;
    }
    case '/salvage': {
      // only what the item guard calls junk: Normal / Magic under Tier 8 with no market price, plus known cheap ones it would salvage;
      // locked pieces never. Shown first, done on "yes"
      const m = /^(.*?)\s*\b(yes)$/i.exec(arg); const go = !!m; const target = go ? m[1] : arg;
      const out = []; let total = 0;
      for (const id of pickAccounts(target)) {
        const g = HUB.rt(id); const name = g.data.stats.name || HUB.account(id).name;
        if (!g.inGame || g.status !== 'online' || !g.adapter || !g.adapter.inv) { out.push(`– ${name}: ไม่ได้อยู่ในเกม`); continue; }
        const marketOk = [...g.data.itemPrices.values()].some((p) => p && p.at && Date.now() - p.at < 60 * 60000);
        const junk = HUB.guardScan(g).items.filter((x) => x.action === 'salvage' && (marketOk || !x.unknown) && HUB.safeToSalvage(x.id));
        total += junk.length;
        if (!go) { out.push(`🔨 ${name}: ย่อยได้ ${junk.length} ชิ้น${junk.length ? ` (${junk.slice(0, 4).map((x) => x.label).join(', ')}${junk.length > 4 ? ' …' : ''})` : ''}`); continue; }
        if (HUB.driverOf(g)) { out.push(`– ${name}: รอก่อน กำลัง${HUB.DRIVE_TH[HUB.driverOf(g)] || HUB.driverOf(g)}`); continue; }
        let done = 0; const today = HUB.guardDoneToday(id);
        for (let i = 0; i < junk.length; i += 10) {
          const batch = junk.slice(i, i + 10).filter((x) => g.adapter.inv.has(x.id) && !g.adapter.locks.has(x.id) && HUB.guardRules(g, x.id).action === 'salvage');
          if (!batch.length) continue;
          const r = await HUB.gameCommand(id, 'salvage', { itemIds: batch.map((x) => x.id) }); // eslint-disable-line no-await-in-loop
          if (!r || !r.ok) break;
          done += batch.length; for (const x of batch) today.salvaged.push(`${x.label} (${x.why[0]}, Telegram)`);
          await HUB.sleep(1500); // eslint-disable-line no-await-in-loop
        }
        HUB.log.info(`acc ${id}: telegram salvage ${done} piece(s)`);
        out.push(`${done ? '✔' : '–'} ${name}: ย่อยแล้ว ${done} ชิ้น · กระเป๋า ${Math.round(Number(g.data.stats.weightPct) || 0)}%`);
      }
      if (!out.length) return 'ไม่มีบัญชีที่เลือก';
      if (!go) return `${out.join('\n')}\n${total ? `ย่อยเฉพาะของ Normal/Magic Tier ต่ำที่ไม่มีราคาตลาด (ของล็อก/มีราคาไม่โดน) · พิมพ์ "ยืนยัน" เพื่อย่อย (หรือ /salvage ${target || 'all'} yes)` : 'ไม่มีของที่ควรย่อย'}`;
      return out.join('\n');
    }
    case '/scrap': {
      // salvage by name: "/scrap 1 2 | แหวนเหล็ก" shows what it would take, "... yes" does it. Locked / marked / kept pieces never.
      const m = /^(.*?)\|\s*(.+?)(\s+yes)?$/i.exec(arg); if (!m) return 'ใช้: /scrap <จอ|all> | <ชื่อของ> เช่น /scrap all | แหวนเหล็ก';
      const q = m[2].trim(); const go = !!m[3]; const out = []; let total = 0;
      for (const id of pickAccounts(m[1].trim() || 'all')) {
        const g = HUB.rt(id); const name = g.data.stats.name || HUB.account(id).name;
        if (!HUB.playing(g) || !g.adapter || !g.adapter.inv) continue;
        if (!go) {
          const { ok, no } = HUB.findByName(g, q); total += ok.length;
          if (ok.length || no.length) out.push(`🔨 ${name}: ย่อย ${ok.length} ชิ้น${ok.length ? ` (${ok.slice(0, 5).map((x) => x.label).join(', ')}${ok.length > 5 ? ' …' : ''})` : ''}${no.length ? `\n   ไม่แตะ ${no.length} ชิ้น: ${[...new Set(no.map((x) => x.why))].join(' · ')}` : ''}`);
          continue;
        }
        const r = await HUB.salvageByName(id, q); // eslint-disable-line no-await-in-loop
        out.push(r.ok ? `${r.done ? '✔' : '–'} ${name}: ย่อย "${q}" แล้ว ${r.done} ชิ้น` : `– ${name}: ${r.error}`);
      }
      if (!out.length) return `ไม่เจอ "${q}" ในกระเป๋าของบัญชีที่อยู่ในเกม`;
      return go ? out.join('\n') : `${out.join('\n')}${total ? `\nพิมพ์ "ยืนยัน" ภายใน 2 นาทีเพื่อย่อย ${total} ชิ้น · "ยกเลิก" เพื่อไม่ทำ` : '\nไม่มีชิ้นที่ย่อยได้'}`;
    }
    case '/keep': {
      // the keep list: names the program never sells, salvages or lists
      const [sub, ...more] = arg.split(/\s+/); const q = more.join(' ').trim();
      if (sub === 'add' && q) { HUB.keepAdd(q); return `📌 เก็บ "${q}" ไว้แล้ว: โปรแกรมจะไม่ขาย ไม่ย่อย ไม่ลงตลาดของที่ชื่อมีคำนี้\nรายการเก็บ: ${HUB.keepNames().join(' · ')}`; }
      if (sub === 'del' && q) return HUB.keepDel(q) ? `เอา "${q}" ออกจากรายการเก็บแล้ว` : `ไม่มี "${q}" ในรายการเก็บ`;
      const k = HUB.keepNames();
      return k.length ? `📌 รายการเก็บ (${k.length}): ${k.join(' · ')}\nเพิ่ม: "เก็บ <ชื่อของ>" · เอาออก: "เลิกเก็บ <ชื่อของ>"` : 'ยังไม่มีรายการเก็บ · พิมพ์ "เก็บ <ชื่อของ>" เช่น "เก็บ แหวนผู้คุม"';
    }
    case '/price': {
      // the price checker: one piece read part by part (Inscription / Set / affixes) and priced from the market's own data
      const bag = HUB.priceBag();
      const pick = (x) => `${x.label}${x.marks ? ` [${x.marks}]` : ''}${x.locked ? ' 🔒' : ''} · ${x.accName}`;
      const n = /^\d+$/.test(arg) ? Number(arg) : 0;
      let hit = null;
      if (n && HUB.tgPriceList && HUB.tgPriceList[n - 1]) hit = HUB.tgPriceList[n - 1];
      else {
        const q = arg.toLowerCase();
        const found = q ? bag.filter((x) => `${x.label} ${x.marks} ${x.itemId}`.toLowerCase().includes(q)) : bag.filter((x) => x.marks);
        if (found.length === 1) hit = found[0];
        else if (!found.length && q && HUB.findMark(q)) { const r = await HUB.priceMark(q); return `🔍 ${r.text.join('\n')}${r.ok ? '' : `\n✖ ${r.error}`}`; }
        else {
          const list = (found.length ? found : bag).slice(0, 15); HUB.tgPriceList = list;
          if (!list.length) return 'ไม่มีอุปกรณ์ในกระเป๋าของบัญชีที่ออนไลน์';
          return `🔍 ${q ? `เจอ ${found.length} ชิ้น` : 'อุปกรณ์ที่มี Inscription / Set / งานที่ลงไป'}\n${list.map((x, i) => `${i + 1}) ${pick(x)}`).join('\n')}\nเช็ค: /price <เลข> หรือ "เช็คราคา ชื่อ" (เช่น เช็คราคา breakthrough)`;
        }
      }
      const r = await HUB.priceCheck(hit.itemId, { acc: hit.acc });
      return `🔍 ${hit.accName}${hit.locked ? ' · 🔒 ล็อกอยู่' : ''}\n${(r.text || []).join('\n')}${r.ok ? '' : `\n✖ ${r.error}`}`;
    }
    case '/recall': {
      // 16 Dec: 1.8.3 listed pieces the player wanted kept; take every listing of the account down (back into the bag)
      const m = /^(.*?)\s*\b(yes)$/i.exec(arg); const go = !!m; const target = go ? m[1] : arg;
      if (!target) return 'ใช้แบบนี้: /recall 1 (หรือ /recall all) · ถอนของทุกชิ้นที่วางขายในตลาดกลับเข้ากระเป๋า';
      const out = []; let total = 0;
      for (const id of pickAccounts(target)) {
        const g = HUB.rt(id); const name = g.data.stats.name || HUB.account(id).name;
        if (!g.inGame || g.status !== 'online') { out.push(`– ${name}: ไม่ได้อยู่ในเกม`); continue; }
        const r = await HUB.marketRecall(id, g, go); // eslint-disable-line no-await-in-loop
        total += r.n || 0;
        out.push(r.ok ? `${go ? (r.n ? '✔' : '–') : '🏷'} ${name}: ${go ? `ถอนกลับกระเป๋าแล้ว ${r.n} ชิ้น` : `วางขายอยู่ ${r.n} ชิ้น${r.names.length ? ` (${r.names.slice(0, 5).join(', ')}${r.n > 5 ? ' …' : ''})` : ''}`}` : `✖ ${name}: ${r.error}`);
      }
      if (!go) return `${out.join('\n')}\n${total ? `พิมพ์ "ยืนยัน" เพื่อถอนทั้งหมดกลับกระเป๋า (หรือ /recall ${target} yes) · ค่าธรรมเนียมลงขายที่จ่ายไปแล้วไม่คืน` : 'ไม่มีของวางขาย'}`;
      return out.join('\n');
    }
    case '/bounty': {
      const m = /^(on|off|เปิด|ปิด)\b\s*(.*)$/i.exec(arg);
      if (!m) return 'ใช้แบบนี้: /bounty on all หรือ /bounty off 2 · ทำค่าหัวรายวันเอง';
      const on = /^(on|เปิด)$/i.test(m[1]); const out = [];
      for (const id of pickAccounts(m[2])) {
        const g = HUB.rt(id); const name = g.data.stats.name || HUB.account(id).name;
        if (!g.inGame) { out.push(`– ${name}: ไม่ได้อยู่ในเกม`); continue; }
        const r = await HUB.bountyStart(id, on); // eslint-disable-line no-await-in-loop
        out.push(r && r.ok ? `✔ ${name}: ค่าหัว${on ? 'เริ่มแล้ว' : 'หยุดแล้ว'}` : `✖ ${name}: ${(r && r.error) || 'ไม่สำเร็จ'}`);
      }
      return out.join('\n') || 'ไม่มีบัญชีที่เลือก';
    }
    case '/spam': {
      const [n, onoff, keys, ms] = arg.split(/\s+/); const id = pickAccounts(n || '')[0];
      const cur = (HUB.store.data.spam || {})[id] || { on: false, slots: [], everyMs: 300 };
      if (!id || !onoff) return `ใช้แบบนี้: /spam 1 on 1,2,3 300 (กดสกิลช่อง 1-3 ทุก 300 ms) · /spam 1 off${id ? `\nตอนนี้: ${cur.on ? 'เปิด' : 'ปิด'} · ช่อง ${cur.slots.join(',') || '-'} · ทุก ${cur.everyMs} ms` : ''}`;
      if (!/^(on|off|เปิด|ปิด)$/i.test(onoff)) return 'ใช้ on หรือ off';
      const on = /^(on|เปิด)$/i.test(onoff);
      const slots = keys ? keys.split(/[,]+/).map(Number) : cur.slots;
      if (on && !slots.filter((x) => x >= 1 && x <= 9).length) return 'บอกช่องสกิลด้วย เช่น /spam 1 on 1,2,3';
      const c = HUB.spamSet(id, { on, slots, everyMs: ms || cur.everyMs });
      return `${c.on ? '✅ กดสกิลเอง' : '⬜ หยุดกดสกิล'} · ${HUB.rt(id).data.stats.name || HUB.account(id).name} · ช่อง ${c.slots.join(',') || '-'} · ทุก ${c.everyMs} ms`;
    }
    case '/refine': {
      const [n, a1, a2, a3] = arg.split(/\s+/); const id = pickAccounts(n || '')[0]; const g = id && HUB.rt(id);
      if (!g) return 'ใช้แบบนี้: /refine 1 ดูของที่ใส่ · /refine 1 <เลขชิ้น> <เป้า+> [กัน] · /refine 1 stop';
      if (/^(stop|หยุด)$/i.test(a1 || '')) { HUB.refineStop(id); return '■ หยุดตีบวกแล้ว'; }
      const worn = g.adapter && g.adapter.loadout ? Object.entries(g.adapter.loadout.equip || {}).filter(([, ref]) => ref) : [];
      const t = g.turbo;
      const st = t ? `${t.running ? '🔨 กำลังตี' : '■ จบแล้ว'} ${HUB.pretty(HUB.baseOf(t.itemId))} ${HUB.refineName(t.level)}/${HUB.refineName(t.target)} · ตี ${t.n} ครั้ง สำเร็จ ${t.ok} พลาด ${t.fail} ลด ${t.drop}${t.why ? ` · ${t.why}` : ''}` : 'ยังไม่ได้ตีบวก';
      if (!a1) return `🔨 ${g.data.stats.name || HUB.account(id).name}: ${st}\n${worn.map(([slot, ref], i) => `${i + 1}) ${HUB.itemLabel ? HUB.itemLabel(ref) : HUB.baseOf(ref)} (${slot})`).join('\n') || 'ไม่มีของที่ใส่อยู่'}\nเริ่ม: /refine ${n} <เลขชิ้น> <เป้า เช่น 10> [กัน = ใช้ของกันแตก] · ขั้น I–V ใส่ 16–20 หรือ I–V (Tier 10+ · ครั้งละ 400k–1M Gold ตามสีกรอบ + หินขั้นลึก)`;
      const pick = worn[Number(a1) - 1]; if (!pick) return `ไม่มีชิ้นเลขนี้ · พิมพ์ /refine ${n} ดูรายการ`;
      const roman = { I: 16, II: 17, III: 18, IV: 19, V: 20 }[String(a2 || '').toUpperCase()];
      const target = roman || Number(String(a2 || '').replace(/^\+/, '')); if (!(target >= 1 && target <= 20)) return 'บอกเป้าด้วย เช่น /refine 1 2 10 (ตีถึง +10) · ขั้น I–V: /refine 1 2 V';
      const keep = 500000; // Gold left in hand after the strikes
      const r = await HUB.refineStart(id, { itemId: pick[1], target, protect: /^(กัน|protect|p)$/i.test(a3 || ''), stopOnDrop: true, keepSilver: keep });
      return r.ok ? `🔨 เริ่มตี ${HUB.pretty(HUB.baseOf(pick[1]))} ถึง ${HUB.refineName(target)} (หยุดเองถ้าลดขั้น หรือ Gold เหลือ ≤ ${shortNum(keep)}) · ดูผล: /refine ${n}` : `✖ ${r.error}`;
    }
    case '/buy': {
      const [n, p, q] = arg.split(/\s+/); const id = pickAccounts(n || '')[0];
      const shop = HUB.POTIONS.filter((x) => x.shop !== false);
      if (!id || !p) return `🧪 ยาร้าน NPC (ใช้: /buy 1 <เลข> <จำนวน>)\n${shop.map((x, i) => `${i + 1}) ${x.name} ${x.price} G · Lv ${x.lv}+`).join('\n')}`;
      const pot = /^\d+$/.test(p) ? shop[Number(p) - 1] : shop.find((x) => x.id === p); if (!pot) return 'ไม่มียาเลขนี้ · พิมพ์ /buy ดูรายการ';
      const qty = Math.max(1, Math.min(999, Number(q) || 99));
      const r = await HUB.gameCommand(id, 'buy', { itemId: pot.id, qty, keepSilver: 5000 });
      return r.ok ? `✔ ซื้อ ${pot.name} ×${qty} (~${shortNum(pot.price * qty)} G)` : `✖ ${r.error}`;
    }
    case '/respawn': {
      const out = [];
      for (const id of pickAccounts(arg)) {
        const g = HUB.rt(id); const name = g.data.stats.name || HUB.account(id).name;
        if (!g.inGame || !g.data.stats.dead) { if (arg && arg !== 'all') out.push(`– ${name}: ไม่ได้ตายอยู่`); continue; }
        const r = await HUB.gameCommand(id, 'respawn', {}); // eslint-disable-line no-await-in-loop
        out.push(`${r.ok ? '✔' : '✖'} ${name}: ${r.ok ? 'เกิดใหม่แล้ว' : r.error}`);
      }
      return out.join('\n') || '✅ ไม่มีบัญชีที่ตายอยู่';
    }
    case '/guard': {
      const [a1, a2] = arg.split(/\s+/);
      const MODE_TH = { observe: 'ดูอย่างเดียว', lock: 'ล็อกของที่ลงทุนแล้ว' };
      if (/^mode$/i.test(a1 || '')) {
        if (!MODE_TH[a2]) return `โหมดตอนนี้: ${MODE_TH[HUB.store.data.settings.guardMode] || '-'}\nเปลี่ยน: /guard mode observe | lock`;
        applySettings({ guardMode: a2 }); return `🛡 โหมดคุ้มกันของ: ${MODE_TH[a2]}`;
      }
      const rep = /^(run|now|ตรวจ)$/i.test(a1 || '') || !HUB.guardLast ? await HUB.guardRun(false) : HUB.guardLast;
      if (!rep.accounts.length) return 'ไม่มีบัญชีที่ออนไลน์';
      const TH = { lock: '🔒ล็อก', list: '🏷ลงตลาด', salvage: '🔨แยกชิ้น', wait: '⏳รอราคา' };
      return `🛡 ของในกระเป๋า (${MODE_TH[rep.mode] || rep.mode} · ตรวจ ${clock(rep.at)})\n${rep.accounts.map((a) => {
        const ex = (a.items || []).filter((x) => x.action !== 'wait').slice(0, 4).map((x) => `   ${TH[x.action] || x.action} ${x.label}${x.why && x.why[0] ? ` — ${x.why[0]}` : ''}`);
        return [`${pickNo(a.id)}. ${a.name}: อุปกรณ์ ${a.gear} · ${TH.lock} ${a.lock} · ${TH.list} ${a.list} · ${TH.salvage} ${a.salvage} · ${TH.wait} ${a.wait}`, ...ex].join('\n');
      }).join('\n')}\nตรวจใหม่: /guard run · โหมด: /guard mode`;
    }
    case '/watch': {
      const [sub, ...more] = arg.split(/\s+/); const w = HUB.mwList();
      const view = (x) => HUB.marketLive.get(x.key || x.itemId);
      if (!sub) return w.length ? `👁 ตลาดที่ติดตาม\n${w.map((x, i) => { const v = view(x); return `${i + 1}) ${x.name}: ${v ? `ขายล่าสุด ${shortNum(v.last)} · ถูกสุด ${shortNum(v.low)} · มีขาย ${v.stock}` : 'รอข้อมูล'}${x.below ? ` · แจ้งเมื่อ ≤ ${shortNum(x.below)}` : ''}${x.above ? ` · ≥ ${shortNum(x.above)}` : ''}`; }).join('\n')}\nเพิ่ม: /watch find ชื่อ · ลบ: /watch del เลข · แจ้งราคา: /watch below|above เลข ราคา` : 'ยังไม่ได้ติดตามอะไร · ค้นหา: /watch find ชื่อของ';
      if (/^(find|หา)$/i.test(sub)) {
        const q = more.join(' ').toLowerCase(); const r = HUB.mwSearch(q).sort((a, b) => Number(!String(a.name).toLowerCase().startsWith(q)) - Number(!String(b.name).toLowerCase().startsWith(q))).slice(0, 10); HUB.tgFound = r;
        return r.length ? `🔎 ผลค้นหา\n${r.map((x, i) => `${i + 1}) ${x.name}`).join('\n')}\nติดตาม: /watch add <เลข> [normal|magic|rare|epic] · ราคาตอนนี้: /watch check <เลข> [เกรด]\n(ไม่ใส่เกรด = ของกองซ้อน เช่น ยา แร่ การ์ด)` : 'ไม่เจอ (พิมพ์อย่างน้อย 2 ตัวอักษร)';
      }
      if (/^(add|check|เพิ่ม|ดู)$/i.test(sub)) {
        const it = (HUB.tgFound || [])[Number(more[0]) - 1]; if (!it) return 'พิมพ์ /watch find ชื่อ ก่อน แล้วเลือกเลข';
        const gr = (more[1] || '').toLowerCase(); const gear = ['normal', 'magic', 'rare', 'epic'].includes(gr); const o = { id: it.id, name: it.name, grade: gear ? gr : 'normal', gear };
        if (/^(add|เพิ่ม)$/i.test(sub)) { const r = HUB.mwAdd(o); return r.ok ? `👁 ติดตาม ${it.name}${o.gear ? ` (${o.grade})` : ''} แล้ว` : `✖ ${r.error || 'ไม่สำเร็จ'}`; }
        const r = await HUB.mwCheck(o);
        return r.ok ? `💹 ${it.name}${o.gear ? ` (${o.grade})` : ''}: ขายล่าสุด ${shortNum(r.last)} · ถูกสุด ${shortNum(r.low)} · มีขาย ${r.stock ?? '-'} · ขายได้ 7 วัน ${r.vol7 ?? '-'}` : `✖ ${r.error}`;
      }
      const x = w[Number(more[0]) - 1];
      if (/^(del|ลบ)$/i.test(sub)) { if (!x) return 'ไม่มีเลขนี้'; HUB.mwRemove(x.itemId); return `🗑 เลิกติดตาม ${x.name}`; }
      if (/^(below|above|ต่ำกว่า|สูงกว่า)$/i.test(sub)) {
        if (!x) return 'ไม่มีเลขนี้'; const price = parseNum(more[1]); if (price == null) return 'ใส่ราคาด้วย เช่น /watch below 1 2.5m (0 = ไม่แจ้ง)';
        const below = /^(below|ต่ำกว่า)$/i.test(sub); HUB.mwSet(x.itemId, below ? { below: price } : { above: price });
        return price ? `🔔 แจ้งเมื่อ ${x.name} ${below ? '≤' : '≥'} ${shortNum(price)} G` : `🔕 เลิกแจ้ง${below ? 'ราคาต่ำ' : 'ราคาสูง'} ${x.name}`;
      }
      return 'ใช้: /watch · /watch find ชื่อ · /watch add เลข [เกรด] · /watch check เลข [เกรด] · /watch del เลข · /watch below|above เลข ราคา';
    }
    case '/eyes': return HUB.watcherScreenText ? HUB.watcherScreenText() : 'ผู้เฝ้าจอยังไม่พร้อม';
    case '/listings': {
      return pickAccounts(arg).map((id) => {
        const g = HUB.rt(id); const name = g.data.stats.name || HUB.account(id).name; const m = g.myListings;
        if (!m) return `– ${name}: ยังไม่รู้ (ระบบจะเช็คเองหลังลงขาย)`;
        const pend = (g.pending || []).filter((p) => p.state === 'waiting').length;
        const lc = HUB.listingLine ? HUB.listingLine(g) : '';
        return `🏷 ${name}: ลงขายอยู่ ${m.list.length} ชิ้น (เช็ค ${clock(m.at)})${pend ? ` · รอขึ้นตลาด ${pend}` : ''}${lc ? `\n   ${lc}` : ''}\n${m.list.slice(0, 10).map((x) => { const r = g.listingCheck && g.listingCheck.rows.find((y) => y.id === x.id); const ic = r ? { sell: '✅', slow: '🕒', no: '❌', unknown: '❔' }[r.verdict] + ' ' : ''; return `   ${ic}${HUB.pretty(HUB.baseOf(x.itemId))}${x.qty > 1 ? ` ×${x.qty}` : ''} — ${shortNum(x.price)} G${r && r.verdict !== 'sell' ? ` (${r.why})` : ''}`; }).join('\n')}${m.list.length > 10 ? `\n   …อีก ${m.list.length - 10}` : ''}`;
      }).join('\n') + botLine() || 'ไม่มีบัญชีที่เลือก';
    }
    case '/premium': {
      const [n, mode] = arg.split(/\s+/); const ids = pickAccounts(n || '');
      const TH = { yes: 'มี', no: 'ไม่มี', auto: 'ให้โปรแกรมดูเอง' };
      if (!n || !mode) return `⭐ Premium (เปลี่ยน: /premium 1 yes|no|auto)\n${list.map((a, i) => `${i + 1}. ${HUB.rt(a.id).data.stats.name || a.name}: ${HUB.isPremium(a.id, HUB.rt(a.id)) ? 'มี' : 'ไม่มี'} (ตั้งไว้: ${TH[a.premium || 'auto']})`).join('\n')}`;
      if (!TH[mode]) return 'ใช้ yes, no หรือ auto';
      for (const id of ids) { HUB.account(id).premium = mode; HUB.log.info(`acc ${id}: Premium set to ${mode} (telegram)`); }
      HUB.store.save(); HUB.pushState(); return `⭐ ตั้ง Premium = ${TH[mode]} ให้ ${ids.length} บัญชีแล้ว`;
    }
    case '/advice': {
      if (/^(now|ใหม่)$/i.test(arg)) await HUB.adviseTick();
      const out = [];
      list.forEach((a, i) => { const g = HUB.rt(a.id); for (const x of (g.advice || []).slice(0, 4)) out.push(`${i + 1}. ${g.data.stats.name || a.name}: ${x.title}${x.detail ? `\n   ${String(x.detail).slice(0, 160)}` : ''}`); });
      return out.length ? `💡 คำแนะนำ\n${out.join('\n')}` : '💡 ตอนนี้ไม่มีคำแนะนำ (/advice now ให้คิดใหม่)';
    }
    case '/report': {
      const days = Math.max(1, Math.min(30, Number(arg) || 1)); const r = HUB.selftest.statsSummary(days);
      if (!r.accounts.length) return 'ยังไม่มีสถิติ (เปิด "บันทึกสถิติ" ไว้ ระบบจดทุก 10 นาที)';
      return `📈 เฉลี่ย ${days} วันล่าสุด\n${r.accounts.map((a) => { const i = pickNo(a.acc); return `${i || '?'}. ${(HUB.account(a.acc) || {}).name || 'acc ' + a.acc} ${a.job || ''} Lv${a.level ?? '?'}: รายได้ ~${shortNum(a.incomeH)}/ชม. · Silver ${shortNum(a.silverH)}/ชม. · ฆ่า ${a.killsH}/ชม. · ~${shortNum(a.incomeH * 24)}/วัน`; }).join('\n')}`;
    }
    case '/notify': {
      const st = HUB.store.data.settings.notify; const [k, v] = arg.split(/\s+/);
      const key = NOTIFY_TH[k] ? k : Object.keys(NOTIFY_TH).find((x) => NOTIFY_TH[x] === k);
      if (!k || !key) return `🔔 แจ้งเตือน (เปลี่ยน: /notify ชื่อ on|off)\n${Object.entries(NOTIFY_TH).filter(([x]) => x in st).map(([x, th]) => `${st[x] ? '✅' : '⬜'} ${x} — ${th}`).join('\n')}${HUB.tgMuteUntil > Date.now() ? `\n🔕 เงียบถึง ${clock(HUB.tgMuteUntil)}` : ''}`;
      if (!/^(on|off|เปิด|ปิด)$/i.test(v || '')) return `ใช้แบบนี้: /notify ${key} on หรือ off`;
      const on = /^(on|เปิด)$/i.test(v); applySettings({ notify: { [key]: on } });
      return `${on ? '✅' : '⬜'} แจ้งเตือน ${NOTIFY_TH[key]}: ${on ? 'เปิด' : 'ปิด'}`;
    }
    case '/mute': {
      if (/^(off|ปิด|0)$/i.test(arg)) { HUB.tgMuteUntil = 0; return '🔔 ส่งแจ้งเตือนเข้า Telegram ตามปกติแล้ว'; }
      const m = /^(\d+(?:\.\d+)?)\s*(m|h|นาที|ชม)?$/i.exec(arg || '1h'); if (!m) return 'ใช้แบบนี้: /mute 2h · /mute 30m · /mute off';
      const ms = Math.min(24 * 3600000, Number(m[1]) * (/^(m|นาที)$/i.test(m[2] || 'h') ? 60000 : 3600000));
      HUB.tgMuteUntil = Date.now() + ms;
      return `🔕 งดส่งแจ้งเตือนเข้า Telegram ถึง ${clock(HUB.tgMuteUntil)} (บนคอมยังเตือนตามปกติ · คำสั่งยังใช้ได้) · ยกเลิก: /mute off`;
    }
    case '/say': {
      const m = /^(\S+)\s+(?:(world|map|party|guild|trade)\s+)?([\s\S]+)$/i.exec(arg);
      const id = m && pickAccounts(m[1])[0];
      if (!id) return 'ใช้แบบนี้: /say 1 ข้อความ (ห้องแมพ) · /say 1 party ข้อความ · ห้อง: world map party guild trade';
      const r = await HUB.gameCommand(id, 'chat', { channel: (m[2] || 'map').toLowerCase(), text: m[3] });
      return r.ok ? '💬 ส่งแล้ว' : `✖ ${r.error}`;
    }
    case '/restart': {
      if (!/^(yes|ok|ยืนยัน)$/i.test(arg)) return 'จะปิดโปรแกรมแล้วเปิดใหม่ (บัญชีที่เปิดอยู่จะเปิดกลับมาเอง ~1 นาที) · พิมพ์ "ยืนยัน" (หรือ /restart yes)';
      setTimeout(() => HUB.restartApp(), 2500);
      return '♻ กำลังเปิดโปรแกรมใหม่ · ประมาณ 1 นาทีลอง /status';
    }
    case '/windows': {
      if (!/^(hide|show|ซ่อน|แสดง)$/i.test(arg)) return 'ใช้แบบนี้: /windows hide (ซ่อนหน้าเกมทั้งหมด เครื่องเย็นลง เกมยังเล่นต่อ) · /windows show';
      HUB.sleepView(/^(hide|ซ่อน)$/i.test(arg));
      return /^(hide|ซ่อน)$/i.test(arg) ? '🌙 ซ่อนหน้าเกมแล้ว (ยังเล่นอยู่)' : '🪟 แสดงหน้าเกมแล้ว';
    }
    default:
      return 'ไม่รู้จักคำสั่งนี้ พิมพ์ /help ดูคำสั่งทั้งหมด';
  }
}
