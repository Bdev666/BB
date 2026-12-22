// Each account runs its own sequence: a slow job for one account never holds up another (HUB.perAccount).
const assert = require('assert');
const HUB = require('../src/core/hub');
HUB.log = { warn() {}, info() {} };
(async () => {
  const slow = {}; const fast = {}; const order = [];
  let release; const gate = new Promise((r) => { release = r; });
  const slowDone = HUB.perAccount('bag', 1, slow, async () => { await gate; order.push('slow'); }); assert.ok(slowDone);
  assert.ok(HUB.perAccount('bag', 2, fast, async () => { order.push('fast'); }), 'second account starts while the first is still busy');
  assert.strictEqual(HUB.perAccount('bag', 1, slow, async () => order.push('dup')), null, 'same job twice for one account is not stacked');
  assert.ok(HUB.perAccount('keeper', 1, slow, async () => order.push('keeper')), 'a different job for the busy account is independent');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(order, ['fast', 'keeper'], 'others finished before the slow one');
  release(); await slowDone;
  assert.deepStrictEqual(order, ['fast', 'keeper', 'slow']);
  assert.ok(HUB.perAccount('bag', 1, slow, async () => {}), 'free again after it ends'); await new Promise((r) => setTimeout(r, 5));
  let warned = ''; HUB.log.warn = (m) => { warned = m; };
  await HUB.perAccount('bag', 3, {}, async () => { throw new Error('boom'); });
  assert.ok(/acc 3: bag: boom/.test(warned), 'a failing job is logged and does not throw');
  // P2: bag / market upkeep / loot of one account never start inside each other (shared group); the keeper stays free
  { const g = {}; let rel; const gate2 = new Promise((r) => { rel = r; }); const started = [];
    const a = HUB.perAccount('marketUpkeep', 1, g, async () => { started.push('market'); await gate2; }, 'bagwork'); assert.ok(a);
    assert.strictEqual(HUB.perAccount('bag', 1, g, async () => started.push('bag'), 'bagwork'), null, 'bag waits while market upkeep runs');
    assert.strictEqual(HUB.perAccount('loot', 1, g, async () => started.push('loot'), 'bagwork'), null, 'loot waits too');
    assert.ok(HUB.perAccount('keeper', 1, g, async () => started.push('keeper')), 'keeper is not blocked by the bag group');
    assert.ok(HUB.perAccount('bag', 2, {}, async () => started.push('bag2'), 'bagwork'), 'another account is not blocked');
    await new Promise((r) => setTimeout(r, 10)); rel(); await a;
    assert.deepStrictEqual(started, ['market', 'keeper', 'bag2']); }
  // P1: through a scheduler shaped like main.js (120 s guard) a detached tick lets B run every round while A is stuck
  { const fakeNow = { t: 0 }; const realNow = Date.now; Date.now = () => fakeNow.t;
    try {
      const A = {}; const B = {}; const games = [[1, A], [2, B]]; const ran = { 1: 0, 2: 0 }; let relA; const gA = new Promise((r) => { relA = r; });
      const tick = () => Promise.all(games.map(([id, g]) => HUB.perAccount('keeper', id, g, async () => { ran[id]++; if (id === 1) await gA; })));
      const detach = (t) => () => { Promise.resolve().then(t).catch(() => {}); };
      let running = 0; const fn = detach(tick);
      const run = () => { if (running && Date.now() - running < 120000) return; running = Date.now(); const r = fn(); if (r && typeof r.then === 'function') r.then(() => { running = 0; }); else running = 0; };
      for (const t of [1000, 61000, 121000]) { fakeNow.t = t; run(); await new Promise((r) => setImmediate(r)); }
      assert.strictEqual(ran[2], 3, 'B ran at 0, 60 and 120 s while A was stuck'); assert.strictEqual(ran[1], 1, 'A was not stacked on itself');
      relA(); await new Promise((r) => setImmediate(r));
    } finally { Date.now = realNow; } }
  require('../src/features/bounty');
  {
    const current = { id: 'b_first', name: 'First', map: 'field', prog: 39, need: 40 };
    const next = { id: 'b_next', name: 'Next', map: 'field', prog: 0, need: 40 };
    const game = () => ({
      inGame: true, status: 'online', win: { isDestroyed: () => false },
      data: { stats: { level: 50 } }, bounty: { on: true, phase: 'hunt', cur: { ...current }, skip: [] }
    });
    const games = new Map([[1, game()], [2, game()], [3, game()]]);
    let releaseFirst;
    const blocked = new Promise((resolve) => { releaseFirst = resolve; });
    const sent = [], hunted = [];
    let rejectThirdClaim = true;
    let firstReadingWindow = false;
    Object.assign(HUB, {
      games, store: { data: { settings: { bountyOnlyTarget: false } } },
      mayAct: () => true, mapOf: () => 'field', mapName: (map) => map, pushState() {},
      farmDirty() {}, selftest: { count() {} }, sleep: async () => {},
      setFarmRange: async () => null, setAuto: async (id) => { hunted.push(id); },
      pageRun: async (g) => {
        if (g !== games.get(1)) return [{ ...current }, { ...next }];
        firstReadingWindow = true;
        return blocked;
      },
      sendInput: async (id, message) => {
        sent.push([id, message.type, message.id]);
        return !(id === 3 && message.type === 'bountyClaim' && rejectThirdClaim);
      }
    });
    const hunt = (id, progress, claimedIds = []) => {
      const g = games.get(id);
      HUB.bountyOnHunt(id, g, { day: '2026-12-22', progById: { [current.id]: progress }, claimedIds });
    };
    try {
      hunt(1, 40); // Account 1 finishes, but the game has not confirmed its claim.
      hunt(3, 39); // Account 3 is not finished.
      hunt(2, 40);
      hunt(2, 40); // Duplicate snapshots must not claim twice.
      await new Promise(setImmediate);
      assert.deepStrictEqual(sent.filter(([, type]) => type === 'bountyClaim'), [[1, 'bountyClaim', current.id], [2, 'bountyClaim', current.id]]);
      assert(firstReadingWindow, 'account 1 is blocked on its own game window');
      assert.strictEqual(games.get(2).bounty.cur.id, current.id, 'a sent claim alone cannot start the next bounty');
      hunt(2, 40, [current.id]);
      await new Promise(setImmediate);
      assert.strictEqual(games.get(2).bounty.cur.id, next.id, 'account 2 starts the next bounty before accounts 1 and 3');
      assert.deepStrictEqual(new Set(hunted), new Set([2]));
    } finally {
      releaseFirst([{ ...current, claimed: true }, { ...next }]);
    }
    await new Promise(setImmediate);
    assert.deepStrictEqual(sent.filter(([, type]) => type === 'bountyClaim'), [[1, 'bountyClaim', current.id], [2, 'bountyClaim', current.id]]);
    assert.strictEqual(games.get(1).bounty.cur.id, next.id, 'the game window can confirm a claim when the server event is late');
    assert.strictEqual(games.get(1).bounty.claimedN, 1);
    const realNow = Date.now;
    const realTimer = global.setTimeout;
    const afterCooldown = Date.now() + 11 * 60000;
    try {
      HUB.games = new Map([[1, games.get(1)]]);
      Date.now = () => afterCooldown;
      global.setTimeout = callback => callback();
      HUB.bountyTick();
      await new Promise(setImmediate);
      assert.strictEqual(sent.filter(([id, type]) => id === 1 && type === 'bountyClaim').length, 1,
        'the same-day reward confirmed by the window is not resent after the retry cooldown');
    } finally {
      HUB.games = games;
      Date.now = realNow;
      global.setTimeout = realTimer;
    }
    assert.strictEqual(games.get(3).bounty.cur.id, current.id);
    await HUB.bountyOnKill(3, games.get(3), { target: 'Other' });
    assert.deepStrictEqual(sent.filter(([id]) => id === 3), []);
    await HUB.bountyOnKill(3, games.get(3), { target: current.name });
    assert.deepStrictEqual(sent.filter(([id]) => id === 3), [[3, 'huntQuery', undefined]], 'a matching kill queries only that account');
    hunt(3, 40);
    await new Promise(setImmediate);
    assert.deepStrictEqual(sent.filter(([id, type]) => id === 3 && type === 'bountyClaim'), [[3, 'bountyClaim', current.id]]);
    assert.strictEqual(games.get(3).bounty.cur.id, current.id, 'a failed claim leaves the current bounty in place');
    rejectThirdClaim = false;
    const realSetTimeout = global.setTimeout;
    try {
      global.setTimeout = callback => callback();
      HUB.bountyTick();
    } finally { global.setTimeout = realSetTimeout; }
    await new Promise(setImmediate);
    assert.strictEqual(sent.filter(([id, type]) => id === 3 && type === 'bountyClaim').length, 2, 'the fallback can retry a failed send once');
    hunt(3, 40, [current.id]);
    await new Promise(setImmediate);
    assert.strictEqual(games.get(3).bounty.cur.id, next.id);

    const stopped = game();
    games.set(4, stopped);
    HUB.store.data.settings.bountyAutoClaim = false;
    let releaseSend;
    const sending = new Promise((resolve) => { releaseSend = resolve; });
    const sendInput = HUB.sendInput;
    HUB.sendInput = async (id, message) => {
      if (id !== 4) return sendInput(id, message);
      sent.push([id, message.type, message.id]);
      return sending;
    };
    try {
      HUB.bountyOnHunt(4, stopped, { progById: { [current.id]: 40, 'b_second_completed': 40 } });
      assert.deepStrictEqual(sent.filter(([id]) => id === 4), [[4, 'bountyClaim', current.id]]);
      await HUB.bountyStart(4, false);
    } finally { releaseSend(true); }
    await new Promise(setImmediate);
    assert.deepStrictEqual(sent.filter(([id]) => id === 4), [[4, 'bountyClaim', current.id]], 'stopping cancels remaining sends');

    games.set(5, game());
    const started = games.get(5);
    started.bounty.cur = null;
    started.bounty.phase = 'start';
    hunt(5, 40);
    await new Promise(setImmediate);
    assert.strictEqual(started.bounty.cur, null, 'starting with a completed bounty waits for the claim');
    assert.strictEqual(HUB.bountyStatus(started).done, 0, 'a send does not count as a reward');
    hunt(5, 40, [current.id]);
    await new Promise(setImmediate);
    assert.strictEqual(started.bounty.cur.id, next.id);
    assert.strictEqual(HUB.bountyStatus(started).done, 1);

    const passive = game();
    passive.bounty = null;
    passive.huntAskAt = Date.now();
    games.clear();
    games.set(6, passive);
    HUB.store.data.settings.bountyAutoClaim = true;
    let passiveAttempts = 0;
    HUB.sendInput = async (_id, message) => message.type !== 'bountyClaim' || ++passiveAttempts > 1;
    hunt(6, 40);
    await new Promise(setImmediate);
    assert.strictEqual(passiveAttempts, 1);
    HUB.bountyTick();
    await new Promise(setImmediate);
    assert.strictEqual(passiveAttempts, 2, 'the passive fallback retries the same snapshot after a failed send');
  }
  console.log('per-account ok');
})().catch((e) => { console.error(e); process.exit(1); });
