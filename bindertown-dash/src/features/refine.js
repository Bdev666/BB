const HUB = require('../core/hub');

// ---------- turbo refine: strike the chosen piece again the moment the last result is in ----------
// The game's own auto refine waits a fixed pause after every result (and a +15 piece takes many strikes). Here the next
// strike goes out as soon as the server's result arrives (the game's own refine message, the same one its button sends),
// until the target level, a refusal (no Gold / material / max), a level lost when "stop on drop" is on, or the player stops it.
// Gold and materials are spent exactly as the game's button would spend them: the player starts it, picks the piece and the target.
// patch 12 Dec (game code, build 20261212): +15 goes on five more steps "I".."V" (+16..+20 in the item id), only for Tier 10+ gear;
// each strike there costs Gold by the piece's frame colour + 1 deep stone (patch 16 Dec, build 20261216: Normal / Magic 400,000 · Rare
// 600,000 · Epic 800,000 · Unique 1,000,000; it was 1,000,000 for all), base chance 5.88 / 3.845 / 3.125 / 1 / 0.15 %. Below Tier 10 the top is +15.
const { tierOf, rarityOf } = require('../game-adapter');
const REFINE_TOP = 15; const REFINE_DEEP_TOP = 20; const DEEP_CHANCE = [5.88, 3.845, 3.125, 1, 0.15];
const DEEP_GOLD_BY = { normal: 400000, magic: 400000, rare: 600000, epic: 800000 };
const deepGold = (ref) => DEEP_GOLD_BY[rarityOf(ref)] || 1000000;
const topFor = (ref) => { const tr = tierOf(ref); return tr && tr < 10 ? REFINE_TOP : REFINE_DEEP_TOP; }; // no tier in the id (rings, uniques…): the game decides
const lvName = (n) => (n > REFINE_TOP ? ['I', 'II', 'III', 'IV', 'V'][Math.min(REFINE_DEEP_TOP, n) - 16] : `+${n}`);
HUB.refineName = lvName; HUB.refineTop = topFor; HUB.refineDeep = { gold: deepGold, chance: DEEP_CHANCE };
const levelOf = (ref) => { const m = /\+(\d+)/.exec(String(ref || '').split('|')[0]); return m ? Number(m[1]) : 0; };
HUB.refineLevelOf = levelOf;
HUB.refineView = (g) => { const t = g && g.turbo; return t ? { running: !!t.running, itemId: t.itemId, level: t.level, target: t.target, n: t.n, ok: t.ok, fail: t.fail, drop: t.drop, why: t.why || '', sec: Math.round(((t.endedAt || Date.now()) - t.startedAt) / 1000), protect: t.protect } : null; };
HUB.refineResult = function refineResult(g, ev) { if (g.turboWait) { const w = g.turboWait; g.turboWait = null; w(ev); } };
HUB.refineStop = function refineStop(id) { const g = HUB.games.get(id); if (g && g.turbo && g.turbo.running) { g.turbo.running = false; g.turbo.why = g.turbo.why || 'หยุดเอง'; g.turbo.endedAt = Date.now(); HUB.pushState(); } return true; };
HUB.refineStart = async function refineStart(id, o) {
  const g = HUB.games.get(id);
  if (!g || !g.inGame || g.demo || g.status !== 'online') return { ok: false, error: 'เกมยังไม่พร้อม' };
  if (g.turbo && g.turbo.running) return { ok: false, error: 'กำลังตีบวกอยู่' };
  const top = topFor(o.itemId); const target = Math.max(1, Math.min(top, Number(o.target) || 15));
  if (Number(o.target) > top) return { ok: false, error: top === REFINE_TOP ? 'ชิ้นนี้ตีได้สูงสุด +15 (ขั้น I–V เฉพาะของ Tier 10 ขึ้นไป)' : 'ตีได้สูงสุดขั้น V (+20)' };
  const t = g.turbo = { itemId: String(o.itemId || ''), level: levelOf(o.itemId), target, protect: !!o.protect, stopOnDrop: o.stopOnDrop !== false, keepSilver: Math.max(0, Number(o.keepSilver) || 0), n: 0, ok: 0, fail: 0, drop: 0, running: true, startedAt: Date.now(), why: '' };
  if (!t.itemId) { g.turbo = null; return { ok: false, error: 'ยังไม่ได้เลือกชิ้น' }; }
  if (t.level >= target) { t.running = false; t.why = `ชิ้นนี้ ${lvName(t.level)} แล้ว`; t.endedAt = Date.now(); return { ok: true }; }
  // the game refines only at the town's blacksmith: nothing walks there any more (16 Dec), the character has to stand next to him
  const smith = await HUB.findNpc(g, { act: 'repair', kind: 'smith' });
  const near = smith && smith.me && Math.hypot(smith.me[0] - smith.x, smith.me[1] - smith.y) <= 3;
  if (!near) { t.running = false; t.why = 'ตีบวกได้ที่ช่างตีเหล็กในเมืองเท่านั้น · พาตัวละครไปยืนข้างช่างก่อน แล้วกดใหม่'; t.endedAt = Date.now(); return { ok: false, error: t.why }; }
  await HUB.talkNpc(g, smith.id);
  await HUB.sleep(700);
  t.why = '';
  HUB.log.info(`acc ${id}: turbo refine start ${t.itemId.split('|')[0]} -> +${target}${t.protect ? ' (protect)' : ''}`);
  (async () => {
    let silent = 0;
    while (t.running) {
      if (!g.win || g.win.isDestroyed() || g.status !== 'online') { t.why = 'เกมหลุด'; break; }
      if (t.level >= target) { t.why = `ถึง ${lvName(target)} แล้ว`; break; }
      const sv = Number(g.data.stats.silver); if (t.keepSilver && Number.isFinite(sv) && sv <= t.keepSilver) { t.why = 'Gold เหลือน้อยกว่าที่ตั้งเก็บไว้'; break; }
      const need = deepGold(t.itemId);
      if (t.level >= REFINE_TOP && Number.isFinite(sv) && sv < need) { t.why = `Gold ไม่ถึง ${need.toLocaleString('en-US')} (ขั้น I–V ของชิ้นนี้ตีครั้งละเท่านี้)`; break; }
      const sentAt = Date.now();
      const reply = new Promise((res) => { g.turboWait = res; setTimeout(() => { if (g.turboWait === res) { g.turboWait = null; res(null); } }, 6000); });
      await HUB.sendInput(id, { type: 'refine', itemId: t.itemId, protect: t.protect }); // eslint-disable-line no-await-in-loop
      const r = await reply; // eslint-disable-line no-await-in-loop
      if (!t.running) break;
      if (!r) { // no refine result: the game may have said why in a notice (e.g. refine works only at the town's blacksmith)
        const nt = g.lastNotice && g.lastNotice.at >= sentAt ? g.lastNotice.text : '';
        if (nt) { t.why = nt; break; }
        if (++silent >= 3) { t.why = 'เกมไม่ตอบ 3 ครั้ง · น่าจะวัตถุดิบหรือ Gold ไม่พอ (เกมไม่ส่งคำตอบเมื่อปุ่มตีบวกกดไม่ได้) หรือชิ้นนี้ตีไม่ได้'; break; }
        continue;
      }
      silent = 0; t.n++;
      const before = t.level;
      if (r.itemId) t.itemId = r.itemId;
      const lv = r.level != null ? r.level : levelOf(r.itemId);
      if (r.reason && !r.ok) { t.why = r.reason; break; } // a refusal (no Gold / material / max), not a failed strike
      t.level = lv;
      if (r.ok) t.ok++; else { t.fail++; if (lv < before) { t.drop++; if (t.stopOnDrop) { t.why = `ตกเหลือ ${lvName(lv)} (หยุดเมื่อตก)`; break; } } }
      HUB.pushState();
      await HUB.sleep(60); // eslint-disable-line no-await-in-loop
    }
    t.running = false; t.endedAt = Date.now(); if (!t.why) t.why = 'หยุด';
    HUB.log.info(`acc ${id}: turbo refine end: +${t.level} after ${t.n} strikes (${t.ok} ok, ${t.fail} fail, ${t.drop} drops) in ${Math.round((t.endedAt - t.startedAt) / 1000)} s · ${t.why}`);
    HUB.notify(id, 'event', `🔨 ตีบวกรัวจบ: ${lvName(t.level)} (${t.n} ครั้ง ${Math.round((t.endedAt - t.startedAt) / 1000)} วิ) · ${t.why}`);
    HUB.pushState();
  })().catch((e) => { t.running = false; t.why = e.message; HUB.log.warn(`acc ${id}: turbo refine: ${e.message}`); });
  return { ok: true };
};
