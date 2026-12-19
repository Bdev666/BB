const HUB = require('../core/hub');

// ---------- buy potions by themselves when they are about to run out ----------
// rounds x 99 (the shop sells 99 at a time), at most once every 10 minutes per potion; HUD buying is Premium
// the game's hotbar (belt): base ids per slot, kept by the game page in its local storage
HUB.readBelt = function readBelt(id, g) {
  if (!g.win || g.win.isDestroyed() || (g.beltAt && Date.now() - g.beltAt < 60000)) return;
  g.beltAt = Date.now();
  g.win.webContents.executeJavaScript(`(() => { const out = []; for (const k of Object.keys(localStorage)) if (/\\.pref\\.belt$/.test(k)) { try { for (const x of JSON.parse(localStorage.getItem(k)) || []) if (x && !out.includes(x)) out.push(String(x)); } catch {} } return out; })()`, true)
    .then((b) => { const list = (b || []).map((x) => HUB.baseOf(x)); if (String([...list].sort()) !== String([...(g.belt || [])].sort())) HUB.log.info(`acc ${id}: hotbar ${list.join(', ') || '(empty)'}`); g.belt = list; })
    .catch(() => {});
};
HUB.autoBuyPotion = async function autoBuyPotion(id, g, p) {
  const ab = HUB.store.data.settings.autoBuy || {};
  if (!ab.on || g.demo || !g.inGame || !p) return;
  const pid = p.id;
  if (!HUB.isPremium(id, g)) { // the HUD shop is Premium only: without it the game refuses every try
    if (!g.autoBuyNoPrem) { g.autoBuyNoPrem = true; HUB.notify(id, 'potion', `🧪 ไม่มี Premium: ซื้อ${p.name}ผ่าน HUD ไม่ได้ (กฎของเกม) · ไปซื้อที่ร้าน NPC ในเมือง`); }
    return;
  }
  if (p.shop === false) return; // class 2 potions are made, not sold: the low-stock alert says it, nothing to buy
  if (!pid) return; // a bag row with no shop id (cash scrolls, food, …): only NPC potions can be bought (a log: "auto-buy undefined")
  const row = { name: p.name };
  g.autoBuyAt = g.autoBuyAt || {};
  if (g.autoBuyAt[pid] && Date.now() - g.autoBuyAt[pid] < 10 * 60 * 1000) return;
  g.autoBuyAt[pid] = Date.now();
  const lv = Number(g.data.stats.level) || 0;
  if (p.lv && lv && lv < p.lv) {
    if (!g.autoBuyLvWarned) { g.autoBuyLvWarned = true; HUB.notify(id, 'potion', `🧪 ร้านยังไม่ขาย ${p.name} ที่ Lv ${lv} (ขายตั้งแต่ Lv ${p.lv}) · ยานี้ต้องคราฟต์หรือซื้อจากตลาด`); }
    return;
  }
  const qty = 99 * Math.max(1, Math.min(10, Number(ab.rounds) || 3));
  let r = await HUB.runCommand(id, 'buy', { itemId: pid, qty, keepSilver: Math.max(0, Number(ab.keepSilver ?? 5000)) });
  // A full bag stopped the buying for 5 hours in a log (a Mage with no potions died every 15 s the whole time): monster parts (ETC)
  // weigh 1 each and pile up by the thousand, so sell them to the NPC (they are worth little) and buy again
  const heavy = (x) => /กระเป๋าหนัก/.test(String((x && (x.error || x.note)) || ''));
  if (!g.bagBusy && HUB.store.data.settings.autoJunk !== false && HUB.store.data.settings.bagAuto !== false && heavy(r) && (!r.ok || r.bought < qty)) {
    const drops = HUB.junkStacks(g);
    if (drops.length && (!g.etcReliefAt || Date.now() - g.etcReliefAt > 5 * 60000)) {
      g.etcReliefAt = Date.now();
      let sold;
      g.bagBusy = true;
      try { sold = await HUB.runCommand(id, 'sellEtc', {}); }
      finally { g.bagBusy = false; }
      HUB.log.info(`acc ${id}: auto-buy blocked by the bag weight -> sold ${sold.n || 0} monster-part stack(s) to the NPC (${sold.ok ? 'ok' : sold.error})`);
      if (sold.ok) { await HUB.sleep(4000); const r2 = await HUB.runCommand(id, 'buy', { itemId: pid, qty, keepSilver: Math.max(0, Number(ab.keepSilver ?? 5000)) }); r = { ok: r2.ok || r.ok, bought: (r.bought || 0) + (r2.bought || 0), note: r2.note, error: r2.ok ? undefined : r2.error || r.error }; }
    }
  }
  HUB.log.info(`acc ${id}: auto-buy ${pid} x${qty} -> ${r.ok ? 'got ' + r.bought : r.error}`);
  g.sysAutoBuy = { ok: !!r.ok, why: r.ok ? `ซื้อ ${p.name} ${r.bought} ขวด` : String(r.error || ''), at: Date.now() }; // for the health panel
  HUB.selftest.count(id, r.ok ? 'autoBuy' : 'autoBuyFail'); if (r.ok) HUB.selftest.count(id, 'autoBuyQty', r.bought);
  if (r.ok) { HUB.setAlert(id, 'potion:' + pid, false); HUB.notify(id, 'potion', `🧪 ซื้อ ${row.name} อัตโนมัติ ${r.bought} ขวด${r.note ? ' · ' + r.note : ''}`); }
  else if (!g.autoBuyFailAt || Date.now() - g.autoBuyFailAt > 60 * 60 * 1000) { g.autoBuyFailAt = Date.now(); HUB.notify(id, 'potion', `🧪 ซื้อ ${row.name} อัตโนมัติไม่สำเร็จ: ${r.error}`); } // at most once an hour
};
