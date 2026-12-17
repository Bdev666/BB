const HUB = require('../core/hub');

// ---------- 👁 the watcher: the bots talk to the program, all the time ----------
// 16 Dec, the player: "a bot working all the time, telling the program what to do - selling, telling market prices - like a real person who
// keeps checking the market and watches the screen". One minute rounds, per character:
//   · the market like a person at the board: own listings looked at every 5 minutes (listing-check.js: what sells / what will not,
//     BinderDash's own that will not sell come down), a sale or an undercut said the moment it is seen
//   · every bot's word in one timeline (market bot, keeper, reviewer, listings check, the watcher itself), and the player can ask
//     in the 🤖 panel in plain Thai - the same words Telegram understands ("ราคา แหวน", "ของที่ลงขาย", "เงิน")
// It never does what the rules forbid: no walking, no diamonds, no chat as the player, nothing locked or marked touched, no human check.
const LOOK_MS = 5 * 60000;      // own listings looked at this often
const timeline = [];            // { at, who, acc, text }
const WHO = { game: '🎮 เกม', market: '📈 บอทตลาด', keeper: '🛡 ผู้คุมตัวละคร', audit: '🔎 ผู้ตรวจ', listing: '🏷 ตรวจประกาศ', watcher: '👁 ผู้เฝ้าจอ', you: '🙂 คุณ', app: '💻 โปรแกรม' };
HUB.BOT_WHO = WHO;
HUB.botSay = function botSay(who, text, acc = null) {
  timeline.push({ at: Date.now(), who, acc, text: String(text).slice(0, 1500) });
  if (timeline.length > 300) timeline.splice(0, timeline.length - 300);
};
HUB.botTimeline = (n = 60) => timeline.slice(-n).reverse();

const nameOf = HUB.charName;
const G = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');

// what changed on the board since the last look: sold, undercut, back to "sells"
function compare(id, g, before, after) {
  const name = nameOf(id, g);
  const prev = new Map((before.rows || []).map((r) => [r.id, r]));
  const now = new Map((after.rows || []).map((r) => [r.id, r]));
  let sold = Math.max(0, ((g.myListings && g.myListings.soldToday) || 0) - (before.soldToday || 0)); // the game counts today's sales
  for (const [lid, r] of prev) {
    if (now.has(lid) || r.taken || sold <= 0) continue;
    sold--; HUB.botSay('watcher', `${name}: ${r.label} (${r.rarity}) หายจากตลาด — ขายได้แล้ว ${G(r.unit * (r.qty || 1))} G 💰`, id);
  }
  for (const [lid, r] of now) {
    const p = prev.get(lid); if (!p || p.verdict === r.verdict) continue;
    if (p.verdict === 'sell' && r.verdict !== 'sell') HUB.botSay('watcher', `${name}: ${r.label} ${G(r.unit)} G เปลี่ยนจาก "ขายออก" เป็น "${r.verdict === 'no' ? 'ไม่ออก' : 'ช้า'}" · ${r.why}${r.own ? '' : ' (ประกาศที่คุณลงเอง: ไม่แตะ ลองตั้งราคาใหม่)'}`, id);
    else if (r.verdict === 'sell' && p.verdict !== 'sell') HUB.botSay('watcher', `${name}: ${r.label} ${G(r.unit)} G กลับมา "ขายออก" แล้ว · ${r.why}`, id);
  }
}

// ---------- what a person at the screen would see, per character ----------
// level: ok | info | warn (a fixer is on it, said) | need (only a person can do it: said, then notified if it stays 5 minutes)
const LV = { ok: 0, info: 1, warn: 2, need: 3 };
HUB.watchScreen = function watchScreen(id, g, now = Date.now()) {
  const st = g.data.stats || {}; const W = g.watch || (g.watch = { keys: {}, offFieldSince: 0, autoOffSince: 0, needSaidAt: {} });
  const out = []; const add = (key, level, text) => out.push({ key, level, text });
  const alert = (k) => [...(g.alerts || [])].find((a) => a === k || a.startsWith(`${k}:`));
  const alertText = (k) => { const a = alert(k); return a && g.alertTexts && g.alertTexts.get(a); };
  // 1) connected
  if (alert('elsewhere')) add('conn', 'need', 'บัญชีนี้ถูกเข้าจากที่อื่น: ต้องให้คนดู');
  else if (alert('login')) add('conn', 'need', alertText('login') || 'ต้องล็อกอินใหม่');
  else if (alert('reconnectLimit')) add('conn', 'need', 'ต่อใหม่หลายครั้งแล้วไม่ติด: ต้องให้คนดู');
  else if (g.status === 'maintenance' || alert('maintenance')) add('conn', 'info', 'เซิร์ฟปิดปรับปรุง (ระบบรอแล้วเข้าใหม่เอง)');
  else if (g.status !== 'online') add('conn', 'warn', `หลุด (${g.status || '?'}) · ระบบต่อใหม่ดูแลอยู่`);
  else add('conn', 'ok', 'ออนไลน์');
  if (g.status !== 'online') return out;
  // 2) the game's "are you human" check: never answered by the program
  if (g.humanCheck || alert('human')) add('human', 'need', 'เกมถามยืนยันว่าเป็นคน: ต้องให้คนตอบเอง (โปรแกรมไม่ตอบแทน)');
  // 3) alive
  const deaths30 = (g.deathLog || []).filter((t) => now - t < 30 * 60000).length;
  if (st.dead) add('life', 'warn', 'ตายอยู่ · ผู้คุมกดเกิดให้ (เกิดที่เดิม)');
  else if (deaths30 >= 6) add('life', 'warn', `ตาย ${deaths30} ครั้งใน 30 นาที · ลองดูของ/แมพ`);
  else add('life', 'ok', deaths30 ? `มีชีวิต · ตาย ${deaths30} ครั้งใน 30 นาที` : 'มีชีวิต');
  // 4) where it is: the program never walks (the player's rule), so off the farm map for long = a person
  const map = HUB.mapOf(g); const field = HUB.isFieldMap ? HUB.isFieldMap(map) : true;
  const special = (HUB.WORLD_ARENAS && HUB.WORLD_ARENAS.has(map)) || (HUB.inRaid && HUB.inRaid(g)); const driver = HUB.driverOf ? HUB.driverOf(g) : null;
  if (field || special || driver) W.offFieldSince = 0; else if (!W.offFieldSince) W.offFieldSince = now;
  const offMin = W.offFieldSince ? Math.floor((now - W.offFieldSince) / 60000) : 0;
  if (driver) add('place', 'info', `${HUB.mapName(map)} · กำลัง${(HUB.DRIVE_TH && HUB.DRIVE_TH[driver]) || driver}`);
  else if (special) add('place', 'info', `${HUB.mapName(map)} (บอสโลก/ดัน)`);
  else if (!field) add('place', offMin >= 10 ? 'need' : 'info', `${HUB.mapName(map)} ไม่ใช่แมพฟาร์ม${offMin ? ` มา ${offMin} นาที` : ''}${offMin >= 10 ? ' · โปรแกรมไม่เดินให้ ต้องให้คนพาไปแมพฟาร์ม' : ''}`);
  else add('place', 'ok', HUB.mapName(map));
  // 5) AUTO on a farm map
  if (field && !driver && !st.dead && !st.auto) { if (!W.autoOffSince) W.autoOffSince = now; } else W.autoOffSince = 0;
  const autoMin = W.autoOffSince ? Math.floor((now - W.autoOffSince) / 60000) : 0;
  if (W.autoOffSince) add('auto', autoMin >= 5 ? 'need' : 'warn', `AUTO ปิดอยู่ ${autoMin} นาที${autoMin >= 5 ? ' · เปิดคืนเองไม่สำเร็จ ต้องให้คนดู' : ' · เปิดคืนให้'}`);
  else if (field && !driver) add('auto', 'ok', 'AUTO ทำงาน');
  // 6) farming like it normally does (the keeper's learned rate)
  const k = g.keeper;
  if (k && (k.state === 'watch' || k.state === 'fix') && field) add('farm', 'warn', k.note);
  else if (k && k.note && field && !driver) add('farm', 'ok', k.note.split(' · ').slice(0, 2).join(' · '));
  // 7) potions, bag, the page
  const pot = [...(g.alerts || [])].filter((a) => a.startsWith('potion:'));
  if (g.potionStopped) add('potion', 'need', 'ยาหมด ซื้อเองไม่ได้: หยุด AUTO ไว้ ต้องให้คนเติมยา');
  else if (pot.length) add('potion', 'warn', pot.map((a) => (g.alertTexts && g.alertTexts.get(a)) || 'ยาใกล้หมด').join(' · '));
  const w = Number(st.weightPct);
  if (alert('weightFull')) add('bag', 'warn', `กระเป๋าเต็ม ${Number.isFinite(w) ? Math.round(w) + '%' : ''} · ระบบจัดกระเป๋าดูแล`);
  else if (Number.isFinite(w)) add('bag', w >= 90 ? 'warn' : 'ok', `กระเป๋า ${Math.round(w)}%`);
  if (alert('crash') || alert('uiMissing')) add('page', 'warn', 'หน้าเกมค้าง/หน้าจอผิดปกติ · ระบบโหลดใหม่ให้');
  if (alert('idle')) add('idle', 'warn', alertText('idle') || 'AUTO ไม่ทำงาน · ระบบแก้ค้างดูแล');
  if (alert('premium')) add('premium', 'info', alertText('premium') || 'Premium หมด: ตลาด/ขายผ่าน HUD ใช้ไม่ได้');
  return out;
};
// look at one character: say what changed, notify what needs a person and stays
function lookAt(id, g, now = Date.now()) {
  const items = HUB.watchScreen(id, g, now); const W = g.watch; const name = nameOf(id, g);
  const was = W.keys || {}; const nowKeys = {};
  for (const x of items) {
    nowKeys[x.key] = { level: x.level, text: x.text, since: was[x.key] && was[x.key].level === x.level ? was[x.key].since : now };
    const p = was[x.key];
    if (!p && LV[x.level] < 2) continue; // first look: only trouble is worth a word
    if (p && p.level === x.level) continue;
    if (LV[x.level] >= 2) HUB.botSay('watcher', `${name}: ${x.level === 'need' ? '🙋 ' : '⚠ '}${x.text}`, id);
    else if (p && LV[p.level] >= 2) HUB.botSay('watcher', `${name}: ✅ ${x.text} (กลับมาปกติ)`, id);
  }
  for (const [key, p] of Object.entries(was)) if (!nowKeys[key] && LV[p.level] >= 2) HUB.botSay('watcher', `${name}: ✅ เรื่อง "${p.text}" หายไปแล้ว`, id);
  W.keys = nowKeys; W.at = now;
  // needs a person: told at once (no waiting, no "is anybody there" guessing), again at most every 30 minutes per thing
  for (const [key, p] of Object.entries(nowKeys)) {
    if (p.level !== 'need' || (W.needSaidAt[key] && now - W.needSaidAt[key] < 30 * 60000)) continue;
    W.needSaidAt[key] = now; HUB.notify(id, 'event', `🙋 ผู้เฝ้าจอ: ${name} ต้องการคนดู — ${p.text}`);
  }
  return items;
}
HUB.watchLook = lookAt;

HUB.watcherTick = async function watcherTick() {
  const s = HUB.store.data.settings; if (s.watcher === false) return;
  const W = HUB.watcherState || (HUB.watcherState = { rounds: 0, looks: 0, since: Date.now(), lastAt: 0, hourAt: Date.now() });
  W.rounds++; W.lastAt = Date.now();
  // 1) the screen of every character, like a person looking at each window in turn
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo) continue;
    try { lookAt(id, g); } catch (e) { HUB.log.warn(`acc ${id}: watcher: ${e.message}`); }
  }
  // 2) the market board
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online' || g.data.stats.dead || g.bagBusy) continue;
    if (!HUB.isPremium(id, g)) continue; // the market from the HUD is Premium (a query over the wire: nothing on the player's screen moves)
    if (HUB.inEvent(g)) continue;
    const c0 = g.listingCheck; if (c0 && Date.now() - c0.at < LOOK_MS) continue;
    const before = c0 ? { rows: c0.rows, soldToday: g.myListings ? g.myListings.soldToday : 0 } : null;
    const r = await HUB.listingCheckNow(id).catch((e) => ({ ok: false, error: e.message })); // eslint-disable-line no-await-in-loop
    if (!r || !r.ok || !r.check) continue;
    W.looks++;
    if (before) compare(id, g, before, r.check);
    // a full market with a piece that sells waiting in the bag: said once an hour
    if (r.check.used >= HUB.MARKET_SLOTS && HUB.listCandidates && HUB.listCandidates(g).length && (!g.fullSaidAt || Date.now() - g.fullSaidAt > 3600000)) {
      g.fullSaidAt = Date.now();
      HUB.botSay('watcher', `${nameOf(id, g)}: ช่องตลาดเต็ม ${r.check.used}/${r.check.max} แต่มีของขายออกรออยู่ในกระเป๋า ${HUB.listCandidates(g).length} ชิ้น · ประกาศที่ "ไม่ออก" ของคุณเอง ${r.check.rows.filter((x) => !x.own && x.verdict === 'no').length} ชิ้น (กด "ถอน" ได้ที่การ์ดตรวจประกาศ)`, id);
    }
    await HUB.sleep(1000); // eslint-disable-line no-await-in-loop
  }
  // once an hour: what happened, in a few lines (Telegram too when chosen)
  if (Date.now() - W.hourAt >= 3600000) { W.hourAt = Date.now(); const t = HUB.watcherSummary(); HUB.botSay('watcher', t); if (s.watcherHourly) HUB.notify(null, 'event', t); }
};

HUB.watcherSummary = function watcherSummary() {
  const rows = HUB.openGames().filter(([, g]) => g.inGame && !g.demo).map(([id, g]) => {
    const c = g.listingCheck; const k = g.keeper || {};
    const bad = Object.values((g.watch && g.watch.keys) || {}).filter((x) => LV[x.level] >= 2).map((x) => x.text);
    return `• ${nameOf(id, g)}: ${bad.length ? `⚠ ${bad.join(' · ')}` : '✅ ปกติ'} · ${k.note ? k.note.split(' · ')[0] : 'รอรอบแรก'}${c ? ` · ตลาด ${HUB.listingLine(g)}` : ''}${g.myListings && g.myListings.soldToday ? ` · วันนี้ขายได้ ${g.myListings.soldToday} ชิ้น` : ''}`;
  });
  const m = HUB.marketBotStats ? HUB.marketBotStats() : null; const a = HUB.auditToday ? HUB.auditToday() : null;
  return ['👁 สรุปชั่วโมงนี้', ...(rows.length ? rows : ['ไม่มีบัญชีในเกม']), m ? `บอทตลาด: ถาม ${m.asked} · ลงขาย ${m.listed} ชิ้น` : '', a ? `ผู้ตรวจ: บล็อก ${a.blocked.length} · พบเรื่อง ${a.findings.length}` : ''].filter(Boolean).join('\n');
};

// the player talks to the program (the 🤖 panel): the same plain words Telegram understands
HUB.botAsk = async function botAsk(text) {
  const t = String(text || '').trim().slice(0, 2000); if (!t) return '';
  HUB.botSay('you', t);
  let res;
  // the AI (a key set in ⚙): any question, any order; "/..." and the player's own "ยืนยัน"/"ยกเลิก" go straight to the program
  const direct = /^\//.test(t) || /^(ยืนยัน|ตกลง|ok|yes|ใช่|เอา|จัดไป|ได้|ยกเลิก|ไม่เอา|cancel|no)\s*$/i.test(t);
  if (/^(เริ่มใหม่|ล้างแชท|reset)\s*$/i.test(t) && HUB.aiReset) res = HUB.aiReset();
  else if (!direct && HUB.aiReady && HUB.aiReady()) { try { res = await HUB.aiAsk(t); } catch (e) { res = `AI ทำไม่ได้: ${e.message}`; } }
  if (res == null) try { res = await HUB.remoteCommand(t); } catch (e) { res = `ทำไม่ได้: ${e.message}`; }
  const out = typeof res === 'string' ? res : (res && (res.text || res.caption)) || 'ทำแล้ว';
  HUB.botSay('app', out);
  return out;
};

// the screens in a few lines (Telegram "ดูจอ", the hourly summary)
HUB.watcherScreenText = function watcherScreenText() {
  const I = { ok: '✅', info: 'ℹ', warn: '⚠', need: '🙋' };
  const rows = HUB.openGames().filter(([, g]) => g.inGame && !g.demo).map(([id, g]) => {
    const items = HUB.watchScreen(id, g); const worst = items.reduce((m, x) => Math.max(m, LV[x.level]), 0);
    return `${['✅', 'ℹ', '⚠', '🙋'][worst]} ${nameOf(id, g)}\n${items.map((x) => `   ${I[x.level]} ${x.text}`).join('\n')}`;
  });
  return ['👁 ผู้เฝ้าจอ: จอของแต่ละตัว', ...(rows.length ? rows : ['ไม่มีบัญชีที่อยู่ในเกม'])].join('\n');
};
