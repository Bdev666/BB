const HUB = require('../core/hub');
// what a piece really sells for: the market quote's ask when the market is real (game-adapter marketQuote), never one odd sale (16 Dec:
// boots_t10 "last sold 70,000,000" in a market of 20k-195k sales)
const realPrice = (p) => (!p ? 0 : p.q ? (p.q.sellable ? p.q.ask : 0) : p.basis === 'last' && p.last && p.low ? Math.min(p.last, p.low) : 0);

// ---------- what this character should do next: FACTS ONLY ----------
// Every advice line comes from what the game itself says (the character, the bag, the hotbar, the market's last sale) or from the game's
// own data (the wiki build-data, built from the game code), or from what this app measured on this character. No estimate, no formula
// guess: the Build Lab's predictions are NOT advice here (they are shown in the Lab, marked as estimates). Each line names its source.
const EQUIP = require('../item-equip'); const USE = require('../item-use');
const SRC = { game: 'เกม', data: 'ข้อมูลเกม', market: 'ตลาด (ขายจริง)', measured: 'วัดจากตัวละครนี้' };
const tierOf = (base) => +((/_t(\d+)/.exec(base) || [])[1] || 0);
const famOf = (base) => { const m = /^(.*)_t\d+(.*)$/.exec(base); return m ? [m[1], m[2]] : null; }; // "robe_t9" -> ["robe", ""], "sword_t10_tide" -> ["sword", "_tide"]
const fmt = (n) => Math.round(n).toLocaleString('en-US');
// the level a piece is WORN at, as the game's item card computes it (game code, switch DEEP_WEAR_LEVEL_LIVE on since 22 Nov): plain
// T10 / T11 / T12 at 80 / 108 / 115, an edition piece (Tidebound) at its item level; the wiki data holds the item level (85 / 113 / 120)
const WEAR = { 10: 80, 11: 108, 12: 115 };
const wearLv = (bid, e) => (/_tide$/.test(bid) ? e[1] : Math.min(e[1], WEAR[tierOf(bid)] || e[1]));
HUB.wearLevel = (bid) => (EQUIP[bid] ? wearLv(bid, EQUIP[bid]) : 0);

HUB.adviseFor = function adviseFor(id, g) {
  if (!g || !g.inGame || g.demo) return [];
  const out = []; const add = (key, prio, title, detail, src) => out.push({ key, prio, title, detail, src: SRC[src] || src });
  const me = g.adviseMe; const st = g.data.stats; const lv = Number((me && me.level) || st.level) || 0; const now = Date.now();
  const s = HUB.store.data.settings;
  // 1) points left unspent (the character's own numbers)
  if (me) {
    if (me.statPoints > 0) add('statPoints', 1, `แต้มสเตตัสค้าง ${me.statPoints} แต้ม`, 'ยังไม่ได้ลง: ลงในหน้าสถานะของเกม', 'game');
    if (me.skillPoints > 0) add('skillPoints', 1, `แต้มสกิลค้าง ${me.skillPoints} แต้ม`, 'ยังไม่ได้ลง: ลงในหน้าสกิลของเกม', 'game');
    if (me.c2info && me.c2info.path && me.c2info.points > 0) add('c2Points', 1, `แต้มสกิลคลาส 2 ค้าง ${me.c2info.points} แต้ม`, `สาย ${me.c2info.path}: ลงในแท็บคลาส 2 ของหน้าสกิล`, 'game');
  }
  // 2) rewards waiting
  const rw = g.data.rewardsWaiting();
  if (rw.total > 0) add('rewards', 1, `มีของรอรับ ${rw.total} รายการ`, `${rw.pass ? `ภารกิจ Pass ${rw.pass}` : ''}${rw.pass && rw.mail ? ' · ' : ''}${rw.mail ? `จดหมายมีของ ${rw.mail}` : ''} · กด 🎁 รับของทั้งหมด`, 'game');
  // 3) worn gear: the same family has a higher Tier this character can wear (numbers at +0 from the game data; refine / lines not judged)
  const worn = me && me.loadout && me.loadout.equip ? me.loadout.equip : (g.adapter.loadout && g.adapter.loadout.equip) || {};
  const job = (me && me.job) || st.jobId || '';
  const hasC2 = !!(me && me.c2info && me.c2info.path);
  for (const [slot, itemId] of Object.entries(worn)) {
    const base = HUB.baseOf(itemId); const cur = EQUIP[base]; const fam = famOf(base); if (!cur || !fam) continue;
    const t0 = tierOf(base); let best = null;
    for (const [bid, e] of Object.entries(EQUIP)) {
      const f = famOf(bid); if (!f || f[0] !== fam[0] || f[1] !== fam[1]) continue;
      const t = tierOf(bid); if (t <= t0 || wearLv(bid, e) > lv) continue;
      if (t >= 11 && !hasC2) continue; // Tier 11+ is class 2 gear (game code: the item card's "เฉพาะคลาส 2" is tier > 10)
      if (e[5] && job && !e[5].split(',').includes(job)) continue;
      if (!best || t > best.t) best = { id: bid, t, e };
    }
    if (!best) continue;
    const ref = /\+(\d+)/.exec(String(itemId).split('#')[0].split('|')[0]);
    const diff = [['ATK', 2], ['MATK', 3], ['DEF', 4]].map(([n, i]) => [n, best.e[i] - cur[i]]).filter(([, d]) => d).map(([n, d]) => `${n} ${d > 0 ? '+' : ''}${d}`).join(', ');
    add(`gear:${slot}:${best.id}`, 2, `${cur[0]}: ใส่ ${HUB.pretty(best.id)} (Tier ${best.t}) ได้แล้ว`, `ตอนนี้ใส่ ${HUB.pretty(base)} Tier ${t0}${ref ? ' +' + ref[1] : ''} (ใส่ที่ Lv ${wearLv(base, cur)}) · ชิ้น Tier ${best.t} ใส่ได้ที่ Lv ${wearLv(best.id, best.e)}${best.t >= 11 ? ' (ได้จากแมพตะวันตก หรือตีขึ้น Tier ที่ช่างตีเหล็ก)' : ''} · ค่าพื้นฐานที่ +0: ${diff || 'เท่ากัน'}${ref ? ' · ชิ้นเดิมตีบวกอยู่ ค่าจริงอาจสูงกว่านี้' : ''} · ออฟชั่น/ตีบวกไม่ได้นับ`, 'data');
  }
  // 4) potions on the hotbar below what the shop already sells at this level
  const belt = (g.belt || []).map((b) => HUB.POTIONS.find((p) => p.id === b)).filter(Boolean);
  for (const kind of ['hp', 'mp']) {
    const mine = belt.filter((p) => p.kind === kind); if (!mine.length) continue;
    const top = mine.reduce((a, b) => (b.lv > a.lv ? b : a));
    const shop = HUB.POTIONS.filter((p) => p.kind === kind && p.shop !== false && p.lv <= lv).reduce((a, b) => (!a || b.lv > a.lv ? b : a), null);
    if (shop && shop.lv > top.lv) add(`potion:${kind}`, 2, `ร้านขาย ${shop.name} ให้คุณแล้ว`, `ช่องลัดใช้ ${top.name} (${USE[top.id] || '-'}) · ${shop.name}: ${USE[shop.id] || '-'} · ขายตั้งแต่ Lv ${shop.lv}`, 'data');
  }
  // 5) Premium about to end
  if (g.data.premiumUntil && g.data.premiumUntil > now && g.data.premiumUntil - now < 24 * 3600000) add('premium', 1, `Premium หมดในอีก ${Math.ceil((g.data.premiumUntil - now) / 3600000)} ชม.`, 'หมดแล้วเสีย: ซื้อยาจาก HUD, วาร์ปฟรี, เกิดที่เดิมอัตโนมัติ, ขายอัตโนมัติ, EXP/เงิน +25%', 'game');
  // 6) the bag
  if (Number.isFinite(Number(st.weightPct)) && st.weightPct >= (s.weightFullPct || 90)) {
    // what fills it: gear pieces (each weighs 30-100 in the game's table) and what they last sold for
    const gear = g.adapter.inv ? [...g.adapter.inv.keys()].filter((x) => x.includes('#')) : [];
    const sellable = gear.filter((x) => !g.adapter.bound.has(x) && !g.adapter.locks.has(x));
    const val = sellable.reduce((t, x) => t + realPrice(g.data.itemPrices.get(x)), 0);
    add('weight', 1, `กระเป๋าหนัก ${Math.round(st.weightPct)}%`, `อุปกรณ์ในกระเป๋า ${gear.length} ชิ้น (ล็อก ${gear.filter((x) => g.adapter.locks.has(x)).length}, ขายได้ ${sellable.length}${val ? ` ขายออกจริงรวม ~${fmt(val)} G` : ''}) · เต็มแล้วเกมเก็บของเพิ่มไม่ได้และซื้อยาได้ไม่ครบ: โปรแกรมขายขยะ / แยกชิ้น / ลงตลาดให้ตรงที่ยืนเมื่อถึง ${s.bagAt ?? 60}% (ตั้งค่า › จัดกระเป๋า)`, 'game');
  }
  // the game's FAQ (build 20261212): "หลายตัวจากเน็ตเดียวกันเกิน 3 ตัว ตัวที่เกินได้รางวัลลดลง" - more than 3 characters on one connection
  // get reduced rewards for the extras. Every account here shares this PC's connection.
  const online = HUB.openGames ? HUB.openGames().filter(([, x]) => x.inGame && !x.demo).length : 0;
  if (online > 3) add('perNet', 1, `เปิด ${online} ตัวจากเน็ตเดียวกัน (เกมให้เต็มที่ 3 ตัว)`, 'กฎของเกม: หลายตัวจากเน็ตเดียวกันเกิน 3 ตัว ตัวที่เกินได้รางวัลลดลง · ปิดตัวที่ 4 ขึ้นไป หรือย้ายไปเล่นจากเน็ตอื่นที่เป็นของคุณจริง (เช่นอีกบ้าน/อีกเครื่อง)', 'game');
  // Premium and the game's own AUTO sell off: monster junk (the kills' Gold) weighs on the bag until the next bag run
  if (HUB.isPremium && HUB.isPremium(id, g) && g.gameSell && g.gameSell.saved !== undefined && !g.gameSell.on) add('gameSellOff', 2, 'มี Premium แต่ปิด "ขายอัตโนมัติ" ของเกมอยู่', 'เปิดในเกม: AUTO Settings › ขายอัตโนมัติ แล้วติ๊กชิ้นส่วนมอน → ขยะมอนขายทันทีที่เก็บ ไม่กินน้ำหนักเลย (ตอนนี้โปรแกรมขายให้เมื่อกระเป๋าถึงเกณฑ์อยู่แล้ว แต่ระหว่างนั้นขยะกินน้ำหนัก)', 'game');
  // since the 10 Dec patch the Gold of a kill is its junk; the game gives a Guest and the 4th+ character of one address no junk for some
  // kills (patch note). Measured: a Guest got 20 junk from 62 Sprout kills (expected ~1 each, wiki)
  const dj = g.data; if (dj.junkKills >= 150 && dj.junkGot / dj.junkKills < 0.6) add('junkLow', 1, `ได้ขยะมอนแค่ ${Math.round(dj.junkGot / dj.junkKills * 100)}% ของตัวที่ฆ่า`, `ฆ่า ${fmt(dj.junkKills)} ตัว ได้ขยะ ${fmt(dj.junkGot)} ชิ้น (ปกติ ~1 ชิ้นต่อตัว) · แพตช์ 10 ธ.ค.: มอนไม่ดรอป Gold แล้ว Gold อยู่ในขยะ · Guest และตัวที่ 4 ขึ้นไปจากที่อยู่ (เน็ต) เดียวกัน ฆ่ามอนบางตัวไม่ได้ขยะ → ผูกบัญชี Guest กับ Google / Discord หรือเปิดไม่เกิน 3 ตัวต่อเน็ตเดียว · ตีเป็นปาร์ตี้ ขยะแบ่งตามดาเมจ`, 'measured');
  const rich = [];
  for (const [itemId, p] of g.data.itemPrices) { const pr = realPrice(p); if (pr >= (s.highValueGold || 5000000) && g.adapter.inv && g.adapter.inv.has(itemId) && !g.adapter.bound.has(itemId)) rich.push([itemId, pr]); }
  rich.sort((a, b) => b[1] - a[1]);
  if (rich.length) add('rich', 2, `ของในกระเป๋าขายได้ราคาสูง ${rich.length} ชิ้น`, rich.slice(0, 3).map(([x, pr]) => `${HUB.pretty(HUB.baseOf(x))} ขายได้จริง ~${fmt(pr)} G`).join(' · ') + (rich.some(([x]) => g.adapter.locks.has(x)) ? ' · (ชิ้นที่ล็อกไว้ต้องปลดล็อกก่อนลงขาย)' : ''), 'market');
  // 7) dying a lot on this map (measured) and the map's monster levels against this character (game data)
  const map = HUB.mapOf(g); const info = HUB.mapInfo ? HUB.mapInfo(map) : null;
  const dead = (g.deathLog || []).filter((t) => now - t < 3600000).length;
  if (dead >= 20 && info && info.kind === 'field') add('deaths', 1, `ตาย ${dead} ครั้งในชั่วโมงที่แล้วที่ ${info.name}`, `ค่าเกิดที่เดิม ~${fmt(dead * 5000)} G/ชม. (5,000 G ต่อครั้ง)${info.min && info.min > lv + 5 ? ` · มอนแมพนี้ Lv ${info.min}–${info.max} สูงกว่าคุณเกิน 5 เลเวล (เกมทำให้มอนโหดขึ้นเมื่อห่างเกิน 5: แพตช์ 19 พ.ย.)` : ''}`, 'measured');
  else if (info && info.kind === 'field' && info.min && info.min > lv + 5) add('mapHigh', 2, `มอน ${info.name} สูงกว่าคุณเกิน 5 เลเวล`, `มอน Lv ${info.min}–${info.max} · คุณ Lv ${lv} · เกมทำให้มอนโหดขึ้นเมื่อห่างเกิน 5 (แพตช์ 19 พ.ย.)`, 'data');
  // monster junk piling up on an account the app cannot sell for (no Premium: no HUD sell and no warp to the merchant)
  if (HUB.isPremium && !HUB.isPremium(id, g) && HUB.junkStacks && s.autoJunk !== false && Number(st.weightPct) >= 70) {
    const j = HUB.junkStacks(g); const n = j.reduce((t, x) => t + x.qty, 0);
    if (n >= 100) add('junkManual', 1, `ขยะมอนค้างในกระเป๋า ${fmt(n)} ชิ้น (กระเป๋า ${Math.round(Number(st.weightPct))}%)`, 'ไม่มี Premium: เกมไม่ให้ขายจากที่ไหนก็ได้และวาร์ปเข้าเมืองไม่ได้ โปรแกรมจึงขายให้ไม่ได้ · เดินไปขายที่ร้านค้าในเมืองเอง (กระเป๋าเต็ม = เก็บขยะเพิ่มไม่ได้ = รายได้หยุด) หรือเปิด Premium แล้วโปรแกรมจะขายให้เองตรงจุดที่ยืน', 'game');
  }
  // the game's own AUTO sell would sell Rare / Epic pieces with an Inscription (patch 10 Dec), which this app's guard keeps
  if (HUB.gameSellRisk(g.gameSell)) add('gameSellIns', 1, 'AUTO ขายของเกมจะขายของ Rare/Epic ที่มี Inscription ทิ้ง', `ตั้งขาย ${g.gameSell.equip.join(' / ')} ไว้ แต่ "เก็บไว้เสมอ" ไม่ได้ติ๊ก "มี Inscription" · ตั้งแต่ 10 ธ.ค. เกมขายชิ้น Rare/Epic ที่มี Inscription ด้วย → หน้า AUTO ของเกม › ขายอัตโนมัติ › เก็บไว้เสมอ › ติ๊ก "มี Inscription"`, 'game');
  // what the player hid stays hidden (7 days)
  const hidden = (HUB.account(id) || {}).adviceHidden || {};
  return out.filter((a) => !(hidden[a.key] && hidden[a.key] > now)).sort((a, b) => a.prio - b.prio).slice(0, 8);
};
// the game's own AUTO sell settings (its "auto" window, saved in the page's localStorage as <slot>.pref.autoCfg; none saved = the
// game's defaults: AUTO sell off). Game code, build 20261212: sellFilter.equip = the rarities it sells, sellFilter.keep = "always keep"
// chips, default ["edition", "look"]: Inscription ("ins") is NOT kept by default, and since 10 Dec a Rare / Epic piece with an
// Inscription is sold when Rare / Epic is ticked.
const GAME_SELL_JS = `(() => { try { const k = Object.keys(localStorage).find((x) => /\\.pref\\.autoCfg$/.test(x)); if (!k) return { saved: false };
  const c = JSON.parse(localStorage.getItem(k) || '{}'); const f = c.sellFilter || {};
  return { saved: true, on: !!c.autoSell, equip: Array.isArray(f.equip) ? f.equip : [], keep: Array.isArray(f.keep) ? f.keep : null }; } catch (e) { return null; } })()`;
HUB.gameSellRisk = (gs) => !!(gs && gs.on && gs.equip.some((r) => r === 'rare' || r === 'epic') && !(gs.keep || ['edition', 'look']).includes('ins'));
// every 5 minutes: refresh the advice; the character sheet (a page read) at most every 30 minutes
HUB.adviseTick = async function adviseTick() {
  let askedBeacon = false;
  for (const [id, g] of HUB.openGames()) {
    if (!g.inGame || g.demo || g.status !== 'online') continue;
    // the server-wide Beacon buff: ask once every 6 h (one account is enough: it is the same for everyone)
    if (!askedBeacon && (!HUB.beacon || Date.now() - HUB.beacon.at > 6 * 3600000) && (!HUB.beaconAskedAt || Date.now() - HUB.beaconAskedAt > 10 * 60000)) { askedBeacon = true; HUB.beaconAskedAt = Date.now(); HUB.sendInput(id, { type: 'beaconQuery' }); }
    if ((!g.adviseMeAt || Date.now() - g.adviseMeAt > 30 * 60000) && HUB.labMeRef) {
      g.adviseMeAt = Date.now(); try { g.adviseMe = await HUB.labMeRef(id); } catch { /* keep the last one */ } // eslint-disable-line no-await-in-loop
      try { g.gameSell = await HUB.pageRun(g, GAME_SELL_JS, 'GAME_SELL_JS'); } catch { /* keep the last one */ } // eslint-disable-line no-await-in-loop
    }
    try { g.advice = HUB.adviseFor(id, g); } catch (e) { HUB.log.warn(`acc ${id}: advice: ${e.message}`); }
  }
  HUB.pushState();
};
HUB.adviseHide = function adviseHide(id, key, days = 7) {
  const a = HUB.account(id); if (!a) return { ok: false };
  a.adviceHidden = Object.fromEntries(Object.entries(a.adviceHidden || {}).filter(([, t]) => t > Date.now()));
  a.adviceHidden[key] = Date.now() + days * 864e5; HUB.store.save();
  const g = HUB.games.get(id); if (g) g.advice = HUB.adviseFor(id, g);
  HUB.pushState(); return { ok: true };
};
