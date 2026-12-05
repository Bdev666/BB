const HUB = require('../core/hub');

// ---------- remote control from Telegram (owner's chat only, off by default) ----------
const remote = new HUB.telegram.Remote({
  onCommand: (text) => remoteCommand(text),
  onIgnored: (m) => HUB.log.warn(`telegram: ignored a message from another chat (${m.chat && m.chat.id})`),
  onError: (err) => HUB.log.once('tg-remote', 60000, 'warn', 'telegram remote:', err.message || err),
});
HUB.stopRemote = () => { if (remote.running) remote.stop(); };
HUB.syncRemote = HUB.syncRemote = function syncRemote() {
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
// /set: the automations worth switching from a phone: [setting, what it does]
const SWITCH = {
  ขาย: ['autoSell', 'ขายอุปกรณ์ราคาถูกให้ร้าน NPC ตอนกระเป๋าเต็ม'], ตลาด: ['autoList', 'ลงตลาดอุปกรณ์ราคาสูงตอนกระเป๋าเต็ม'],
  คลัง: ['bankTrip', 'ฝากของเข้าคลังตอนกระเป๋าเต็ม'], ซื้อคลัง: ['bankBuyVault', 'เปิดคลัง 2-5 ด้วย Gold เมื่อคลังเต็ม'],
  ย้ายแมพ: ['deathAutoMove', 'ตายบ่อยแล้วย้ายแมพเอง'], อัปเดต: ['autoUpdateAway', 'ติดตั้งอัปเดตเองตอนไม่อยู่จอ'],
  บอสโลก: ['worldBossAuto', 'ส่งทุกบัญชีไปตีบอสโลก'], ต่อใหม่: ['autoReconnect', 'หลุดแล้วต่อใหม่เอง'], แก้ค้าง: ['stuckFix', 'แก้ AUTO ค้าง'],
};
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
  '/bag all — กระเป๋า / คลัง',
  '/pc — เครื่อง, RAM, เซิร์ฟเกม, อัปเดต',
  '',
  '🎮 สั่งงาน',
  '/auto on|off [1 2|all] — เปิด/ปิด AUTO',
  '/sleep [all] — พักจอ',
  '/bank 1 — ขาย/ลงตลาด/ฝากคลัง ตอนนี้',
  '/maps 1 — แมพที่เคยฟาร์ม (เรียงตามเงิน)',
  '/go 1 2 — บัญชี 1 ไปแมพที่ 2 ในรายการ',
  '/claim all — รับของ Pass / จดหมาย',
  '/reload 1 · /open 1 · /close 1 · /show 1 — หน้าเกม',
  '',
  'ℹ ข้อมูลเกม',
  '/daily — ของรอรับ · /bosses — บอส · /events — อีเวนต์',
  '',
  '⚙ ตั้งค่า',
  '/set — สวิตช์ระบบอัตโนมัติ (เปิด/ปิดจากมือถือ)',
  '/update — เช็ค/ติดตั้งอัปเดต',
].join('\n');
// the "/" menu in Telegram
const MENU = [['status', 'ทุกบัญชีแบบสั้น'], ['acc', 'ละเอียดบัญชี เช่น /acc 1'], ['money', 'รายได้'], ['alerts', 'ปัญหาที่ค้างอยู่'], ['shot', 'ภาพหน้าจอเกม เช่น /shot 1'],
  ['bag', 'กระเป๋า/คลัง'], ['log', 'เหตุการณ์ล่าสุด เช่น /log 1'], ['auto', '/auto on all หรือ /auto off 2'], ['bank', 'ขาย/ลงตลาด/ฝาก เช่น /bank 1'], ['maps', 'แมพที่เคยฟาร์ม'],
  ['go', 'ย้ายแมพ เช่น /go 1 2'], ['claim', 'รับของ /claim all'], ['reload', 'โหลดหน้าเกมใหม่ เช่น /reload 1'], ['pc', 'เครื่องและโปรแกรม'], ['daily', 'ของรอรับ'],
  ['bosses', 'บอส'], ['events', 'อีเวนต์'], ['set', 'สวิตช์ระบบอัตโนมัติ'], ['update', 'อัปเดตโปรแกรม'], ['help', 'คำสั่งทั้งหมด']].map(([command, description]) => ({ command, description }));
HUB.remoteCommand = (text) => remoteCommand(text);

async function remoteCommand(text) {
  const [cmdRaw, ...rest] = text.split(/\s+/);
  const cmd = cmdRaw.toLowerCase().replace(/@.*$/, '');
  const arg = rest.join(' ');
  HUB.log.info(`telegram command: ${cmd}${arg ? ' ' + arg.slice(0, 20) : ''}`);
  const list = HUB.store.data.accounts;
  switch (cmd) {
    case '/start':
    case '/help':
      return HELP;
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
      const now = Date.now(); let tot = 0; let totHr = 0;
      const lines = list.map((a, i) => {
        const g = HUB.rt(a.id); if (!g.inGame) return `${i + 1}. ${a.name} — ไม่ได้อยู่ในเกม`;
        const r = g.data.rates(now); const f = farmHere(a.id, g);
        const net = f ? f.netHr : r.incomePerHour; totHr += net || 0; tot += r.session.gold || 0;
        return `${i + 1}. ${g.data.stats.name || a.name}: ~${shortNum(net)}/ชม. · ตั้งแต่เปิด ${mins(r.playMs)} ได้ ${shortNum(r.session.gold)} Gold · Gold ในมือ ${shortNum(g.data.stats.silver)}`;
      });
      return `💰 รายได้\n${lines.join('\n')}\nรวม ~${shortNum(totHr)}/ชม. · ตั้งแต่เปิด ${shortNum(tot)} Gold`;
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
        const b = g.adapter.bank; const left = b && b.vaults ? b.vaults.reduce((t, v) => t + Math.max(0, 100 - v.length), 0) : null;
        const sell = HUB.sellCandidates ? HUB.sellCandidates(g) : []; const lst = HUB.listCandidates ? HUB.listCandidates(g) : []; const bank = HUB.bankCandidates ? HUB.bankCandidates(g) : [];
        const last = g.sysBank ? `\n   ล่าสุด ${clock(g.sysBank.at)}: ${g.sysBank.why}` : '';
        return `🎒 ${name}: กระเป๋า ${Math.round(Number(g.data.stats.weightPct) || 0)}% · คลัง ${b ? `${b.vaults.length} คลัง เหลือ ${left} ช่อง` : 'ยังไม่รู้'}\n   รอขาย NPC ${sell.length} · รอลงตลาด ${lst.length} · รอฝาก ${bank.length}${last}`;
      }).join('\n') || 'ไม่มีบัญชีที่เลือก';
    }
    case '/bank': {
      if (!arg) return 'ใช้แบบนี้: /bank 1 (หรือ /bank all) · ขายของถูก → ลงตลาดของแพง → ฝากคลัง ตอนนี้เลย แล้วกลับจุดฟาร์ม';
      const out = [];
      for (const id of pickAccounts(arg)) {
        const g = HUB.rt(id); const name = g.data.stats.name || HUB.account(id).name;
        const r = await HUB.bankTrip(id, 'telegram'); // eslint-disable-line no-await-in-loop
        out.push(r.ok ? `✔ ${name}: ${g.sysBank ? g.sysBank.why : 'เสร็จ'}` : `✖ ${name}: ${r.error}`);
      }
      return out.join('\n');
    }
    case '/maps': {
      const id = pickAccounts(arg || '1')[0]; const g = id && HUB.rt(id); if (!g || !g.inGame) return 'บัญชีนี้ไม่ได้อยู่ในเกม';
      const rows = HUB.farmSummary(id, g.data.stats.level || 0).filter((x) => !HUB.WORLD_ARENAS.has(x.map)).sort((x, y) => (y.netHr || 0) - (x.netHr || 0)).slice(0, 8);
      g.tgMaps = rows.map((x) => x.map);
      return rows.length ? `🗺 ${g.data.stats.name || HUB.account(id).name} (อยู่ที่ ${HUB.mapName(HUB.mapOf(g))})\n${rows.map((x, i) => `${i + 1}) ${x.name || HUB.mapName(x.map)} ~${shortNum(x.netHr)}/ชม.${x.deathsHr != null ? ` · ตาย ${Math.round(x.deathsHr)}/ชม.` : ''}${x.map === HUB.mapOf(g) ? ' ◀' : ''}`).join('\n')}\nย้าย: /go ${pickNo(id)} <เลขแมพ>` : 'ยังไม่มีข้อมูลแมพที่เคยฟาร์ม';
    }
    case '/go': {
      const [n, m] = arg.split(/\s+/); const id = pickAccounts(n || '')[0]; const g = id && HUB.rt(id);
      if (!g || !m) return 'ใช้แบบนี้: /maps 1 ดูรายชื่อก่อน แล้ว /go 1 2 (บัญชี 1 ไปแมพที่ 2 ในรายการ)';
      const map = /^\d+$/.test(m) ? (g.tgMaps || [])[Number(m) - 1] : m;
      if (!map) return 'ไม่มีแมพเลขนี้ · พิมพ์ /maps ' + n + ' ก่อน';
      const r = await HUB.farmGo(id, map);
      return r.ok ? `✔ กำลังไปฟาร์มที่ ${HUB.mapName(map)}` : `✖ ${r.error}`;
    }
    case '/claim': {
      const out = [];
      for (const id of pickAccounts(arg)) {
        const g = HUB.rt(id); if (!g.inGame) continue;
        const r = await HUB.claimRewards(id); // eslint-disable-line no-await-in-loop
        const got = r && r.ok ? [r.mail && `จดหมาย ${r.mail}`, r.daily && `รายวัน ${r.daily}`, r.weekly && `รายสัปดาห์ ${r.weekly}`, r.tiers && 'ขั้น Pass'].filter(Boolean) : [];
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
      const [k, v] = arg.split(/\s+/); const key = SWITCH[k] ? k : Object.keys(SWITCH).find((x) => SWITCH[x][0] === k);
      if (!k || !key) return `⚙ สวิตช์ (เปลี่ยน: /set ชื่อ on|off)\n${Object.entries(SWITCH).map(([n, [prop, th]]) => `${st[prop] === false || (st[prop] == null && prop === 'worldBossAuto') ? '⬜' : '✅'} ${n} — ${th}`).join('\n')}`;
      if (!/^(on|off|เปิด|ปิด)$/i.test(v || '')) return `ใช้แบบนี้: /set ${key} on หรือ /set ${key} off`;
      const on = /^(on|เปิด)$/i.test(v); st[SWITCH[key][0]] = on; HUB.store.save(); HUB.pushState();
      HUB.log.info(`telegram: ${SWITCH[key][0]} -> ${on}`);
      return `${on ? '✅ เปิด' : '⬜ ปิด'} ${SWITCH[key][1]}แล้ว`;
    }
    default:
      return 'ไม่รู้จักคำสั่งนี้ พิมพ์ /help ดูคำสั่งทั้งหมด';
  }
}
