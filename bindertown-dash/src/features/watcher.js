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
const WHO = { market: '📈 บอทตลาด', keeper: '🛡 ผู้คุมตัวละคร', audit: '🔎 ผู้ตรวจ', listing: '🏷 ตรวจประกาศ', watcher: '👁 ผู้เฝ้าจอ', you: '🙂 คุณ', app: '💻 โปรแกรม' };
HUB.BOT_WHO = WHO;
HUB.botSay = function botSay(who, text, acc = null) {
  timeline.push({ at: Date.now(), who, acc, text: String(text).slice(0, 1500) });
  if (timeline.length > 300) timeline.splice(0, timeline.length - 300);
};
HUB.botTimeline = (n = 60) => timeline.slice(-n).reverse();

const nameOf = (id, g) => g.data.stats.name || (HUB.account(id) || {}).name || String(id);
const G = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
const atWindow = (g) => !!(g.win && !g.win.isDestroyed() && g.win.isFocused());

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

HUB.watcherTick = async function watcherTick() {
  const s = HUB.store.data.settings; if (s.watcher === false) return;
  const W = HUB.watcherState || (HUB.watcherState = { rounds: 0, looks: 0, since: Date.now(), lastAt: 0, hourAt: Date.now() });
  W.rounds++; W.lastAt = Date.now();
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online' || g.data.stats.dead || g.bagBusy) continue;
    if (!HUB.isPremium(id, g) || atWindow(g)) continue; // the market from the HUD is Premium; the player at the game is left alone
    if ((HUB.WORLD_ARENAS && HUB.WORLD_ARENAS.has(HUB.mapOf(g))) || (HUB.inRaid && HUB.inRaid(g))) continue;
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
    return `• ${nameOf(id, g)}: ${k.note ? k.note.split(' · ')[0] : 'รอรอบแรก'}${c ? ` · ตลาด ${HUB.listingLine(g)}` : ''}${g.myListings && g.myListings.soldToday ? ` · วันนี้ขายได้ ${g.myListings.soldToday} ชิ้น` : ''}`;
  });
  const m = HUB.marketBotStats ? HUB.marketBotStats() : null; const a = HUB.auditToday ? HUB.auditToday() : null;
  return ['👁 สรุปชั่วโมงนี้', ...(rows.length ? rows : ['ไม่มีบัญชีในเกม']), m ? `บอทตลาด: ถาม ${m.asked} · ลงขาย ${m.listed} ชิ้น` : '', a ? `ผู้ตรวจ: บล็อก ${a.blocked.length} · พบเรื่อง ${a.findings.length}` : ''].filter(Boolean).join('\n');
};

// the player talks to the program (the 🤖 panel): the same plain words Telegram understands
HUB.botAsk = async function botAsk(text) {
  const t = String(text || '').trim().slice(0, 300); if (!t) return '';
  HUB.botSay('you', t);
  let res;
  try { res = await HUB.remoteCommand(t); } catch (e) { res = `ทำไม่ได้: ${e.message}`; }
  const out = typeof res === 'string' ? res : (res && (res.text || res.caption)) || 'ทำแล้ว';
  HUB.botSay('app', out);
  return out;
};
