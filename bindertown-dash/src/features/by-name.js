const HUB = require('../core/hub');
const { pretty, baseOf, rarityOf } = require('../game-adapter');

// ---------- what the player names: "ย่อย แหวนเหล็ก", "เก็บ แหวนผู้คุม" (17 Dec: "the AI does what it is told, by the item's name") ----------
// Matching is on the game's own item name (Thai, game-names.js) and the item id, so "แหวน" finds every ring and "ring_t3" one kind.
// The rules hold whatever is typed: nothing locked, nothing with a mark (Inscription / Set / refine / seal ...) is ever salvaged.
const norm = (t) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim();
HUB.itemName = (itemId) => String(pretty(baseOf(itemId)));
HUB.nameMatches = (itemId, q) => {
  const k = norm(q); if (k.length < 2) return false;
  return norm(HUB.itemName(itemId)).includes(k) || norm(baseOf(itemId)).includes(k) || norm(String(itemId).split('#')[0]).includes(k);
};

// the keep list: a name here is never sold, salvaged or listed by the program (kept with the settings)
HUB.keepNames = () => (HUB.store.data.settings.keepNames || []).map(norm).filter((x) => x.length >= 2);
HUB.isKept = (itemId) => HUB.wantedGear?.(itemId) || HUB.keepNames().some((q) => HUB.nameMatches(itemId, q));
HUB.keepAdd = (q) => { const k = norm(q); if (k.length < 2) return false; const s = HUB.store.data.settings; s.keepNames = [...new Set([...(s.keepNames || []), k])].slice(0, 100); HUB.store.save(); return true; };
HUB.keepDel = (q) => { const k = norm(q); const s = HUB.store.data.settings; const before = (s.keepNames || []).length; s.keepNames = (s.keepNames || []).filter((x) => norm(x) !== k); HUB.store.save(); return s.keepNames.length < before; };

// gear in one account's bag a name points at, split into what may be salvaged and why the rest may not
HUB.findByName = function findByName(g, q) {
  const inv = g.adapter && g.adapter.inv ? [...g.adapter.inv.keys()] : [];
  const hit = inv.filter((x) => x.includes('#') && HUB.nameMatches(x, q));
  const ok = []; const no = [];
  for (const id of hit) {
    const label = `${HUB.itemName(id)}${/\+(\d+)/.exec(String(id).split('#')[0].split('|')[0]) ? ' +' + /\+(\d+)/.exec(String(id).split('#')[0].split('|')[0])[1] : ''} (${rarityOf(id)})`;
    if (g.adapter.locks && g.adapter.locks.has(id)) no.push({ id, label, why: 'ล็อกอยู่' });
    else if (g.adapter.bound?.has(id) || HUB.listingPending?.(g, id)) no.push({ id, label, why: 'ผูกตัวหรือรอตลาดยืนยัน' });
    else if (!HUB.safeToSalvage(id)) no.push({ id, label, why: 'มีของดีติดอยู่ (Inscription/Set/ตีบวก ฯลฯ)' });
    else if (HUB.bossHeld?.(g, id)) no.push({ id, label, why: 'เก็บของบอสหรือรอตรวจที่มาของดรอป' });
    else if (HUB.isKept(id)) no.push({ id, label, why: 'อยู่ในรายการเก็บไว้' });
    else ok.push({ id, label });
  }
  return { ok, no };
};

// salvage what a name points at, in batches of 10 (the game's salvage takes a list); every piece checked again right before
HUB.salvageByName = async function salvageByName(id, q) {
  const g = HUB.games.get(id);
  if (!g || !HUB.playing(g) || !g.adapter || !g.adapter.inv) return { ok: false, error: 'ไม่ได้อยู่ในเกม' };
  if (HUB.driverOf && HUB.driverOf(g)) return { ok: false, error: `รอก่อน กำลัง${(HUB.DRIVE_TH && HUB.DRIVE_TH[HUB.driverOf(g)]) || HUB.driverOf(g)}` };
  const { ok } = HUB.findByName(g, q); let done = 0; const today = HUB.guardDoneToday ? HUB.guardDoneToday(id) : { salvaged: [] };
  for (let i = 0; i < ok.length; i += 10) {
    const batch = ok.slice(i, i + 10).filter((x) => g.adapter.inv.has(x.id) && !g.adapter.locks.has(x.id) && HUB.safeToSalvage(x.id) && !HUB.bossHeld?.(g, x.id) && !HUB.isKept(x.id));
    if (!batch.length) continue;
    const r = await HUB.gameCommand(id, 'salvage', { itemIds: batch.map((x) => x.id) }); // eslint-disable-line no-await-in-loop
    if (!r || !r.ok) break;
    const confirmed = batch.filter(x => r.confirmed ? r.confirmed.includes(x.id) : !g.adapter.inv.has(x.id));
    done += confirmed.length; for (const x of confirmed) today.salvaged.push(`${x.label} (สั่งย่อยตามชื่อ "${q}")`);
    await HUB.sleep(1500); // eslint-disable-line no-await-in-loop
  }
  HUB.log.info(`acc ${id}: salvage by name "${q}": ${done} piece(s)`);
  return { ok: true, done, asked: ok.length };
};
