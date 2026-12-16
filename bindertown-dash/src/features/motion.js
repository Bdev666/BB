const HUB = require('../core/hub');

// ---------- AUTO on/off and the NPC next to the character ----------
// 16 Dec: the walking helpers (walk next to something, warp to the town, walk to an NPC) are gone with the systems that used them.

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
