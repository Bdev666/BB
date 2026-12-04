const HUB = require('../core/hub');

// ---------- moving the character: the few steps every system that sends it somewhere is made of ----------
// AUTO on/off, find a town NPC, walk next to something, warp to the town. These were written out again in each system (AUTO on/off
// 30 times, walk loops 5 times, town warp 3 times, NPC lookup twice), each a little different; one copy each now.

// AUTO to the wanted state (the game has one toggle): looks first, presses only when needed. true = it is in that state now.
HUB.setAuto = async function setAuto(id, on, { unlessSleeping = false } = {}) {
  const ui = await HUB.liveUi(id);
  if (!!ui.auto === !!on) return true;
  if (on && unlessSleeping && ui.sleeping) return false; // the sleep screen is the player's choice
  const r = await HUB.gameCommand(id, 'auto', {});
  return !!(r && r.ok);
};

// a town NPC of the map it stands on, by what it does (act: 'bank', 'repair', 'sell', …) or its kind, with where the character is
const NPC_JS = (act, kind) => `(() => { try { const g = window.__game; const n = (g.npcs() || []).find((x) => ${act ? `x.act === ${JSON.stringify(act)}` : 'false'} || ${kind ? `x.kind === ${JSON.stringify(kind)}` : 'false'}); const me = g.me(); return n ? { id: n.id, x: n.x, y: n.y, me: [me.x, me.y], map: g.mapId() } : null; } catch (e) { return null; } })()`;
HUB.findNpc = (g, { act = '', kind = '' } = {}) => HUB.pageRun(g, NPC_JS(act, kind), `NPC ${act || kind}`);
HUB.talkNpc = (g, npcId) => HUB.pageRun(g, `(() => { try { window.__game.talk(${JSON.stringify(npcId)}); return true; } catch (e) { return false; } })()`, 'talk NPC');

// Walk until within reach. target: {x, y} or an async function giving one (an NPC, a boss: they move / come and go), optionally with
// me: [x, y] (where the character is, read in the same page call) or d (the distance, already measured); null = gone, stop.
// pos: where the character is when the target does not say (default: the game data); map: wait while still on another map (the map
// name and the position lag a moment behind a warp: with the old map's position a walk once ended at once, "78 tiles left").
// Returns { ok, left, target } (left = tiles from it at the end, null when never known).
HUB.walkNear = async function walkNear(id, g, { target, pos = null, within = 2.5, rounds = 30, every = 1500, dx = 0, map = '', stop = null, wait = 1500 }) {
  let left = null; let t = null;
  for (let i = 0; i < rounds; i++) {
    if (stop && stop()) return { ok: false, stopped: true, left, target: t };
    t = typeof target === 'function' ? await target() : target; // eslint-disable-line no-await-in-loop
    if (!t) return { ok: false, gone: true, left, target: t };
    if (t.none) { await HUB.sleep(wait); continue; } // eslint-disable-line no-await-in-loop
    if (map && HUB.mapOf(g) !== map) { await HUB.sleep(wait); continue; } // eslint-disable-line no-await-in-loop
    if (t.d != null) left = t.d;
    else {
      const me = t.me ? { x: t.me[0], y: t.me[1] } : pos ? await pos() : (g.data.world && g.data.world.self) || {}; // eslint-disable-line no-await-in-loop
      if (!me) return { ok: false, gone: true, left, target: t };
      if (me.x == null) { await HUB.sleep(wait); continue; } // eslint-disable-line no-await-in-loop
      left = Math.hypot(me.x - t.x, me.y - t.y);
    }
    if (left <= within) return { ok: true, left, target: t };
    await HUB.sendInput(id, { type: 'moveTo', x: t.x + dx, y: t.y }); // eslint-disable-line no-await-in-loop
    await HUB.sleep(every); // eslint-disable-line no-await-in-loop
  }
  return { ok: left != null && left <= within, left, target: t };
};

// To the town of the map it stands on (warping is free with Premium; never without it: that would cost Gold), AUTO off first (it would
// walk off), after the shared warp cooldown. until: done when it gives something (an NPC there, …); default: on the town map.
// Up to 25 s. Returns { ok, town, found, error }.
HUB.warpToTown = async function warpToTown(id, g, { until = null, stop = null } = {}) {
  const from = HUB.mapOf(g); const town = HUB.townFor ? HUB.townFor(from) : null;
  if (!town) return { ok: false, error: 'ไม่รู้ว่าเมืองของแมพนี้คือที่ไหน' };
  if (!HUB.isPremium(id, g)) return { ok: false, town, error: 'วาร์ปเข้าเมืองต้อง Premium' };
  await HUB.setAuto(id, false);
  if (from !== town) { await HUB.warpGap(g); await HUB.sendInput(id, { type: 'warpTo', mapId: town }); }
  for (let i = 0; i < 25; i++) {
    if (stop && stop()) return { ok: false, town, error: 'หยุดไว้ก่อน' };
    const found = until ? await until() : HUB.mapOf(g) === town ? true : null; // eslint-disable-line no-await-in-loop
    if (found) return { ok: true, town, found };
    await HUB.sleep(1000); // eslint-disable-line no-await-in-loop
  }
  return { ok: false, town, error: `วาร์ปไป ${HUB.mapName ? HUB.mapName(town) : town} แล้วไม่เห็นผลใน 25 วิ` };
};

// Walk to a town NPC and talk to it (opens its window: the bank, the smith, …); warps to the town first when this map has none.
// Returns { ok, npc, error }.
HUB.goToNpc = async function goToNpc(id, g, { act = '', kind = '', stop = null } = {}) {
  const find = () => HUB.findNpc(g, { act, kind });
  let npc = await find();
  if (!npc) {
    const w = await HUB.warpToTown(id, g, { until: find, stop });
    if (!w.ok) return { ok: false, error: w.error };
    npc = w.found;
  }
  await HUB.setAuto(id, false); // AUTO would wander off from the NPC
  const walk = await HUB.walkNear(id, g, { target: find, within: 2.5, rounds: 30, every: 1500, dx: 1, stop });
  if (walk.stopped) return { ok: false, error: 'หยุดไว้ก่อน' };
  npc = walk.target || npc;
  await HUB.talkNpc(g, npc.id);
  return { ok: true, npc, left: walk.left };
};
