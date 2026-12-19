const HUB = require('../core/hub');

// ---------- the 🤖 assistant, all inside the program (17 Dec, the player: "no API: ask it, tell it, talk to it, ask it nicely") ----------
// No AI service, no key, no cost: plain Thai is read here.
//   1) polite words are taken out ("ช่วย...หน่อยได้ไหมครับ" = the order itself)
//   2) small talk gets a reply; questions about the characters are answered from the live game data (who earns most, who is dead, levels,
//      maps, Gold, bags, sales today, how many are online, the time)
//   3) orders go to the same commands as Telegram (every rule and confirmation stays); "A แล้ว B" runs both
//   4) not understood: the closest thing it knows is offered ("หมายถึง ... ใช่ไหม?" - "ใช่" runs it)
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const G = (n) => { n = Math.round(Number(n) || 0); const a = Math.abs(n); return a >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : a >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : a >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n); };

// 1) "ช่วยเปิดออโต้ทุกจอหน่อยได้ไหมครับ" -> "เปิดออโต้ทุกจอ"
HUB.politeStrip = function politeStrip(text) {
  let t = ` ${String(text || '').trim()} `;
  t = t.replace(/[?？!！~]+/g, ' ');
  t = t.replace(/\s(?:ช่วย(?!เหลือ)|รบกวน|ขอ(?=ให้|ความกรุณา)|อยากให้|อยากจะให้|ฝาก(?!ของ)|กรุณา|please|plz|pls)(?:ให้)?/gi, ' ');
  t = t.replace(/(?:ให้)?หน่อย(?:นะ|ดิ|สิ|ซิ)?|ได้(?:ไหม|มั้ย|มั๊ย|ป่ะ|ปะ|รึเปล่า|หรือเปล่า|หรือไม่|ไม๊)|ด้วย(?:นะ)?(?=\s)|เถอะ/g, ' ');
  // the short particles only at a word's end, never inside a word that ends the same way (สถานะ, หน้า, ชนะ)
  t = t.replace(/(?:ครับ|ค่ะ|คะ|คับ|ครัช|จ้า|จ้ะ|จ๊ะ|ฮะ|ฮับ|งับ|(?<!สถา|คณ|ลักษณ|ชน|ภาร|ธ)นะ(?:คะ|ครับ|คับ|จ๊ะ|จ้ะ)?|(?<!ห)น้า|ป่ะ|ปะ|สิ|ดิ|ซิ)(?=\s)/g, ' ');
  return t.replace(/\s+/g, ' ').trim();
};

const chars = () => (HUB.store.data.accounts || []).map((a, i) => ({ no: i + 1, a, g: HUB.rt(a.id) })).filter((x) => x.g && x.g.inGame && !x.g.demo);
const nameOf = (x) => (x.g.data.stats && x.g.data.stats.name) || x.a.name || `จอ ${x.no}`;
const rate = (x) => { try { return x.g.data.rates(Date.now()); } catch { return {}; } };
const mapOf = (x) => { try { return HUB.mapName(HUB.mapOf(x.g)); } catch { return '?'; } };
const only = (t) => { const acc = HUB.accountsIn ? HUB.accountsIn(t) : ''; const all = chars(); if (!acc || acc === 'all') return all; const want = acc.split(' ').map(Number); return all.filter((x) => want.includes(x.no)); };
const none = 'ยังไม่มีตัวไหนอยู่ในเกม (เปิดเกมก่อน เช่น "เปิดเกมทุกจอ")';
const oneLine = () => { const c = chars(); if (!c.length) return 'ตอนนี้ยังไม่มีตัวไหนเข้าเกม'; const auto = c.filter((x) => x.g.data.stats.auto).length; const dead = c.filter((x) => x.g.data.stats.dead).length; return `ตอนนี้ออน ${c.length} ตัว · AUTO ${auto} ตัว${dead ? ` · 💀 ตาย ${dead} ตัว` : ''}`; };

// 2a) questions answered from the live data
function question(t) {
  const asks = /ไหน|ใคร|เท่าไ|กี่|ไหม|มั้ย|หรือยัง|รึยัง|ยัง\s*ไง|ยัง$|อะไร|ตอนนี้$|แต่ละตัว|\?/.test(t);
  if (/กี่โมง|เวลาเท่าไ|ตอนนี้เวลา|วันที่เท่าไ|วันนี้วันอะไร|วันนี้วันที่/.test(t) && !/บอส|อีเว|event|เกิด|รีเซ็ต/i.test(t)) {
    const d = new Date(); return `🕒 ตอนนี้ ${d.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })} · ${d.toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`;
  }
  if (!asks) return null;
  const c = only(t);
  if (/(เงิน|รายได้|ฟาร์ม|gold|โกลด์).*(เยอะ|มาก|ดี|เก่ง|เร็ว|น้อย|แย่|ช้า)\s*(สุด|ที่สุด)|(ตัวไหน|ใคร).*(หาเงิน|ได้เงิน|ฟาร์ม)|(ตัวไหน|ใคร)\s*ได้\s*(เยอะ|มาก|น้อย)\s*(สุด|ที่สุด)/.test(t) && !/แมพ|map/i.test(t)) {
    if (!c.length) return none;
    const low = /น้อย|แย่|ช้า/.test(t);
    const rows = c.map((x) => ({ x, hr: Number(rate(x).incomePerHour) || 0 })).sort((p, q) => (low ? p.hr - q.hr : q.hr - p.hr));
    const top = rows[0];
    if (!rows.some((r) => r.hr > 0)) return `💰 ยังไม่มีข้อมูลรายได้ (เพิ่งเปิด/ยังไม่ได้ฟาร์ม) · ถามใหม่อีกสักพัก · ${oneLine()}`;
    return `💰 ${low ? 'ได้น้อยสุด' : 'ได้เยอะสุด'}: ${nameOf(top.x)} (จอ ${top.x.no}) ~${G(top.hr)}/ชม. ที่ ${mapOf(top.x)}\n${rows.map((r, i) => `${i + 1}. ${nameOf(r.x)} ~${G(r.hr)}/ชม.`).join('\n')}`;
  }
  if (/(เวล|exp|ประสบการณ์|อัพเลเวล|อัปเลเวล).*(เร็ว|เยอะ|มาก|ช้า)\s*(สุด|ที่สุด)/i.test(t)) {
    if (!c.length) return none;
    const rows = c.map((x) => ({ x, e: Number(rate(x).expPerHour) || 0 })).sort((p, q) => q.e - p.e);
    return `📈 EXP เร็วสุด: ${nameOf(rows[0].x)} ~${G(rows[0].e)}/ชม.\n${rows.map((r, i) => `${i + 1}. ${nameOf(r.x)} ~${G(r.e)} EXP/ชม.`).join('\n')}`;
  }
  if (/ตาย/.test(t)) {
    if (!c.length) return none;
    const dead = c.filter((x) => x.g.data.stats.dead);
    return dead.length ? `💀 ตายอยู่ ${dead.length} ตัว: ${dead.map(nameOf).join(', ')} · พิมพ์ "เกิดใหม่ทุกจอ" ให้เกิดที่เดิม` : '✅ ไม่มีตัวไหนตาย';
  }
  if (!/ตาย|(?<!เ)ปิด|หยุด/.test(t) && /(ออน|เล่น|เปิด)(อยู่)?\s*กี่|กี่\s*(ตัว|จอ)/.test(t)) return `👥 ${oneLine()}`;
  if (/(ออโต้|auto).*(ปิด|หยุด|ไม่)|(ปิด|หยุด|ไม่ได้).*(ออโต้|auto)|(ตัวไหน|ใคร)\s*(หยุด|ไม่ตี|ยืนเฉย|ไม่ได้ตี|ไม่ฟาร์ม)/i.test(t)) {
    if (!c.length) return none;
    const off = c.filter((x) => !x.g.data.stats.auto);
    return off.length ? `■ AUTO ปิดอยู่ ${off.length} ตัว: ${off.map(nameOf).join(', ')} · พิมพ์ "ตีมอนทุกจอ" เพื่อเปิด` : '▶ ทุกตัวเปิด AUTO อยู่';
  }
  if (/เลเวล|เลเวิล|เวลเท่า|เวลกี่|\blv\b|ระดับ/i.test(t)) {
    if (!c.length) return none;
    return `⭐ เลเวล\n${c.map((x) => { const s = x.g.data.stats; return `${x.no}. ${nameOf(x)} Lv${s.level ?? '?'}${typeof s.expPct === 'number' ? ` (${s.expPct.toFixed(1)}%)` : ''}`; }).join('\n')}`;
  }
  if (/(อยู่|ฟาร์ม|ตี)(แมพ|ที่|ตรง)?\s*ไหน|แมพอะไร|แมพไหน/.test(t) && !/เงิน|คุ้ม|ดี|เร็ว|exp|เวล/i.test(t)) {
    if (!c.length) return none;
    return `🗺 อยู่ที่\n${c.map((x) => `${x.no}. ${nameOf(x)}: ${mapOf(x)}`).join('\n')}`;
  }
  if (/(เงิน|gold|โกลด์|ซิลเวอร์).*(เหลือ|มี|ทั้งหมด|รวม).*(เท่าไ|กี่)|มีเงิน(เท่าไ|กี่)|เงินเหลือ|เหลือเงิน/i.test(t)) {
    if (!c.length) return none;
    const rows = c.map((x) => ({ x, v: Number(x.g.data.stats.silver) || 0 }));
    return `🪙 Gold ในตัว\n${rows.map((r) => `${r.x.no}. ${nameOf(r.x)}: ${G(r.v)}`).join('\n')}\nรวม ${G(rows.reduce((s, r) => s + r.v, 0))}`;
  }
  if (/กระเป๋า.*(เต็ม|หนัก|เหลือ|กี่)|(เต็ม|หนัก).*กระเป๋า/.test(t)) {
    if (!c.length) return none;
    const rows = c.map((x) => ({ x, w: Number(x.g.data.stats.weightPct) })).sort((p, q) => (q.w || 0) - (p.w || 0));
    const full = rows.filter((r) => r.w >= 90);
    return `🎒 กระเป๋า${full.length ? ` (เกือบเต็ม ${full.length} ตัว · พิมพ์ "จัดกระเป๋าทุกจอ")` : ''}\n${rows.map((r) => `${r.x.no}. ${nameOf(r.x)}: ${Number.isFinite(r.w) ? Math.round(r.w) + '%' : '?'}`).join('\n')}`;
  }
  if (/ขาย(ได้|ออก).*(กี่|เท่าไ|ยัง|ไหม)|วันนี้ขาย/.test(t)) {
    if (!c.length) return none;
    const rows = c.filter((x) => x.g.myListings).map((x) => `${x.no}. ${nameOf(x)}: ขายออก ${x.g.myListings.soldToday || 0} ชิ้น · ประกาศ ${(x.g.myListings.list || []).length}/40`);
    return rows.length ? `🏷 วันนี้ในตลาด\n${rows.join('\n')}` : 'ยังไม่ได้ดูตลาด (ต้องมี Premium) · พิมพ์ "ของที่ลงขาย"';
  }
  return null;
}

// 2b) small talk
const HOUR = () => new Date().getHours();
function smallTalk(t) {
  const s = t.toLowerCase().trim();
  if (/^(สวัสดี|หวัดดี|ดีจ้า|ดีครับ|ดีค่ะ|ดีคับ|ดี$|ทัก|อรุณสวัสดิ์|hello|hi\b|hey|yo\b|เฮ้|มอนิ่ง|morning)/.test(s)) {
    const h = HOUR(); const hello = h < 11 ? 'อรุณสวัสดิ์' : h < 17 ? 'สวัสดีตอนบ่าย' : h < 21 ? 'สวัสดีตอนเย็น' : 'ดึกแล้วนะ สวัสดี';
    return `${hello} 👋 ${oneLine()}\nถามหรือสั่งได้เลย เช่น "ตัวไหนได้เงินเยอะสุด" · "ตีมอนทุกจอ" · "ย่อยแหวนเหล็กทุกตัว" (พิมพ์ "ทำอะไรได้" ดูทั้งหมด)`;
  }
  if (/ขอบคุณ|ขอบใจ|แต๊งกิ้ว|แต้งกิ้ว|thank|thx|\bty\b|ขอบคุน/.test(s)) return pick(['ยินดีครับ 😊', 'ด้วยความยินดี มีอะไรเรียกได้ตลอด', 'ไม่เป็นไรครับ เฝ้าให้อยู่นะ 👀']);
  if (/^(เก่ง|ดีมาก|สุดยอด|เยี่ยม|เจ๋ง|เทพ|เริ่ด|เลิศ|โคตรดี|good|nice|great)/.test(s) || /เก่งมาก|ทำดีมาก/.test(s)) return pick(['ขอบคุณครับ 😄', 'เย้ 🎉 มีอะไรให้ทำต่อบอกได้เลย', 'ดีใจที่ช่วยได้ครับ']);
  if ((/สบายดี(ไหม|มั้ย|ป่ะ)|^เป็น(ไง|ยังไง)(บ้าง)?$|^(นาย|เธอ|คุณ)เป็น(ไง|ยังไง)(บ้าง)?$|เหนื่อยไหม|เหนื่อยมั้ย/.test(s))) return `สบายดีครับ ไม่เคยเหนื่อย 💪 ${oneLine()}`;
  if (/(นาย|เธอ|คุณ|แก|มึง|เอ็ง|ตัวเอง)?\s*(เป็น|คือ)\s*ใคร|ชื่ออะไร|ชื่อไร/.test(s)) return 'ผมคือผู้ช่วยของ BinderDash 🤖 ทำงานในโปรแกรมนี้ทั้งหมด (ไม่ต่อเน็ตไปที่ไหน) · เฝ้าเกมแทนคุณ ตอบเรื่องตัวละคร และสั่งงานแทนได้ พิมพ์ "ทำอะไรได้" ดูทั้งหมด';
  if (/เหนื่อย|ง่วง|เพลีย/.test(s)) return `พักเถอะครับ เดี๋ยวผมเฝ้าให้ 😴 ${oneLine()} · มีอะไรสำคัญจะแจ้งทันที`;
  if (/เบื่อ|เซ็ง|เหงา/.test(s)) return pick(['มาฟาร์มด้วยกัน 😆 ลองพิมพ์ "ตัวไหนได้เงินเยอะสุด" ดูไหม', 'เล่ามุกให้ฟังไหม? พิมพ์ "เล่ามุก"', `ไม่เหงานะ ผมอยู่ตรงนี้ 🙂 ${oneLine()}`]);
  if (/ฝันดี|ไปนอน|นอนแล้ว|นอนก่อน|ราตรีสวัสดิ์|good ?night|\bgn\b/.test(s)) return `ฝันดีครับ 🌙 ${oneLine()} · ตายจะเกิดที่เดิมให้ หลุดจะต่อใหม่ให้ เรื่องที่ต้องใช้คนจะแจ้งเข้า Telegram`;
  if (/ตื่นแล้ว|มาแล้ว|กลับมาแล้ว/.test(s)) return `ยินดีต้อนรับกลับ 👋 ${oneLine()} · พิมพ์ "ปัญหา" ดูเรื่องที่ค้าง หรือ "รายได้" ดูเงิน`;
  if (/มุก|ตลก|ขำ|เล่าเรื่อง|joke/.test(s)) return pick([
    'ทำไมสไลม์ไม่เคยสอบตก? เพราะมันยืดหยุ่นทุกวิชา 🟢',
    'กระเป๋าผมไม่เคยเต็ม... เพราะผมย่อยมันก่อน 😎',
    'มอนถามนักผจญภัย: "ทำไมตีเราทุกวัน?" — "ก็ AUTO มันเปิดไว้" 🤷',
    'ทองไม่ได้งอกบนต้นไม้ แต่ดรอปจากมอน ฟาร์มต่อไป! 💰',
    'ผมไม่กลัวบอส ผมกลัวเน็ตหลุด 📡',
  ]);
  if (/รัก|ชอบนาย|ชอบเธอ|ชอบคุณ|love/.test(s)) return pick(['ผมก็รักการฟาร์มให้คุณครับ 💙', 'เขินนะ 😳 ไปฟาร์มต่อดีกว่า']);
  if (/โง่|ควาย|กาก|ห่วย|เหี้ย|สัส|ไอ้บ้า|stupid|dumb/.test(s)) return 'ขอโทษครับ 🙏 ถ้าผมเข้าใจผิด ลองพิมพ์สั้นๆ เช่น "ตีมอนจอ 2" หรือพิมพ์ "ทำอะไรได้" ดูคำที่ผมรู้จัก';
  if (/^ขอโทษ|^sorry|^โทษที/.test(s)) return 'ไม่เป็นไรเลยครับ 🙂';
  if (/^(โอเค|ok|okay|อืม|อือ|รับทราบ|เข้าใจแล้ว|ได้เลย|จ้า|555|ฮ่า|haha|lol|👍)/.test(s)) return pick(['👍', 'โอเคครับ', 'รับทราบ']);
  if (/^(บาย|bye|ไปละ|ไปก่อน|แล้วเจอกัน)/.test(s)) return `บายครับ 👋 เฝ้าให้ต่อนะ · ${oneLine()}`;
  return null;
}
HUB.assistantReply = (t) => smallTalk(t) || question(t);

// 3) "เปิดออโต้ทุกจอแล้วรับของ" -> two orders (each must make sense alone)
HUB.assistantSplit = function assistantSplit(t) {
  const parts = t.split(/\s*(?:แล้วก็|แล้วค่อย|แล้ว|จากนั้น|ต่อด้วย|และ(?!\s*\d)|,|\n)\s*/).map((x) => x.trim()).filter((x) => x.length >= 2);
  return parts.length >= 2 ? parts : null;
};

// 4) the closest thing it knows (simple letter-pair likeness, no service)
const EXAMPLES = [
  'ตีมอนทุกจอ', 'หยุดทุกจอ', 'สถานะ', 'รายได้', 'ปัญหา', 'กระเป๋า', 'ภาพจอ 1', 'เกิดใหม่ทุกจอ', 'รับของทุกจอ', 'ขายขยะทุกจอ',
  'จัดกระเป๋าทุกจอ', 'ย่อยของทุกจอ', 'ของที่ลงขาย', 'ราคาตลาด', 'บอส', 'อีเวนต์', 'ภารกิจรายวัน', 'พักจอทุกจอ', 'ซ่อนจอ', 'แสดงจอ',
  'เปิดเกมทุกจอ', 'รีโหลดทุกจอ', 'คำแนะนำ', 'สรุป 7 วัน', 'เฝ้าจอ', 'ตั้งค่า', 'คอม', 'อัปเดต', 'รายการเก็บ', 'ของในกระเป๋าจะไปไหน',
  'ตัวไหนได้เงินเยอะสุด', 'ตัวไหนตาย', 'เลเวลเท่าไหร่', 'อยู่แมพไหน', 'เงินเหลือเท่าไหร่', 'กระเป๋าเต็มไหม', 'ออนอยู่กี่ตัว', 'ค่าหัวทุกจอ',
];
const pairs = (s) => { const x = String(s).replace(/\s+/g, ''); const out = new Map(); for (let i = 0; i < x.length - 1; i++) { const k = x.slice(i, i + 2); out.set(k, (out.get(k) || 0) + 1); } return out; };
const like = (a, b) => { const A = pairs(a); const B = pairs(b); let both = 0; let n = 0; for (const [k, v] of A) { n += v; both += Math.min(v, B.get(k) || 0); } for (const [, v] of B) n += v; return n ? (2 * both) / n : 0; };
HUB.assistantGuess = function assistantGuess(t) {
  let best = null; let score = 0;
  for (const e of EXAMPLES) { const v = like(t, e); if (v > score) { score = v; best = e; } }
  return score >= 0.34 ? best : null;
};

HUB.assistantHelp = () => [
  '🤖 ผู้ช่วยในโปรแกรม: พิมพ์คุย ถาม สั่ง หรือขอร้องเป็นภาษาไทยได้เลย (ไม่ต้องมี / ไม่ใช้เน็ต ไม่เสียเงิน)',
  '',
  '❓ ถาม: ตัวไหนได้เงินเยอะสุด · ตัวไหนตาย · ตัวไหนปิดออโต้ · เลเวลเท่าไหร่ · อยู่แมพไหน · เงินเหลือเท่าไหร่ · กระเป๋าเต็มไหม · วันนี้ขายได้กี่ชิ้น · ออนอยู่กี่ตัว · กี่โมงแล้ว',
  '🎮 สั่ง: ตีมอนทุกจอ · หยุดจอ 2 · เกิดใหม่ทุกจอ · รับของทุกจอ · ขายขยะ · จัดกระเป๋าจอ 1 · ภาพจอ 1 · พักจอ · รีโหลดจอ 2',
  '🎒 ของ: ย่อย แหวนเหล็ก ทุกตัว · ขาย แหวนเหล็ก จอ 1 · เก็บ แหวนผู้คุม · เลิกเก็บ ... · รายการเก็บ · ของที่ลงขาย · เช็คราคา ชื่อของ',
  '🙏 ขอร้องได้: "ช่วยเปิดออโต้ทุกจอหน่อยครับ" · "รบกวนรับของให้หน่อย"',
  '🔗 สั่งต่อกัน: "เปิดออโต้ทุกจอ แล้ว รับของ แล้ว สรุปรายได้"',
  '💬 คุยเล่น: สวัสดี · ขอบคุณ · เล่ามุก · ไปนอนแล้ว',
  '',
  'ของที่ตรวจตลาดแล้วไม่มีราคา ย่อยหรือขายตามคำสั่งได้ทันที ของหลักล้านที่มีคนซื้อให้ลงตลาด ส่วนรายการที่ต้องยืนยันจะแสดงก่อน ต้องพิมพ์ "ยืนยัน <รหัส>" · คำสั่ง / ยังใช้ได้ (/help)',
].join('\n');
