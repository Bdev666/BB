// The one confirm step (src/features/approvals.js) end to end with fake accounts: what happens AFTER "ยืนยัน", not only how words are read.
// Nothing here touches a game or Telegram: the game commands are recorded instead of sent.
const assert = require('assert');
const path = require('path');
const HUB = require(path.join(__dirname, '..', 'src', 'core', 'hub'));
const src = (f) => path.join(__dirname, '..', 'src', 'features', f);
HUB.store = { data: { accounts: [], settings: { notify: {}, telegram: {} } }, save() {} };
HUB.log = { info() {}, warn() {}, error() {} };
HUB.pushState = () => {};
HUB.telegram = require(path.join(__dirname, '..', 'src', 'telegram'));
require(src('bag')); require(src('by-name')); require(src('telegram-remote')); require(src('assistant')); require(src('approvals'));

// three accounts; the game is a recorder
let sent = []; let claims = 0; let restarted = 0;
const mk = (name, inv, extra = {}) => ({ inGame: true, status: 'online', alerts: new Set(), win: { isDestroyed: () => false },
  adapter: { inv: new Map(inv), locks: new Set(), bound: new Set() }, data: { stats: { name, weightPct: 50 }, itemPrices: new Map(), log() {}, rates: () => ({}), events: [] }, ...extra });
function world() {
  sent = []; claims = 0; restarted = 0; HUB.approvalReset();
  HUB.store.data.accounts = [{ id: 'acc-a', name: 'A' }, { id: 'acc-b', name: 'B' }, { id: 'acc-c', name: 'C' }];
  HUB.store.data.settings.keepNames = [];
  HUB.games = new Map([
    ['acc-a', mk('Alpha', [['ring_t3#1', 1], ['ring_t3#2', 1], ['boots_t3#3', 1], ['drop_sprout', 40]])],
    ['acc-b', mk('Bravo', [['ring_t3#4', 1], ['drop_sprout', 5]])],
    ['acc-c', mk('Charlie', [['ring_t3#5', 1]])],
  ]);
  HUB.rt = (id) => HUB.games.get(id);
  HUB.openGames = () => [...HUB.games];
  HUB.account = (id) => HUB.store.data.accounts.find((a) => a.id === id);
  HUB.isPremium = () => true;
  HUB.driverOf = () => null; HUB.guardDoneToday = () => ({ salvaged: [] });
  HUB.sleep = async () => {};
  HUB.itemLabel = (k) => String(k).split('#')[0];
  HUB.gameCommand = async (id, cmd, arg) => { sent.push([id, cmd, arg.itemIds || arg.items || arg.itemId]); const g = HUB.games.get(id); for (const k of arg.itemIds || []) g.adapter.inv.delete(k); return { ok: true }; };
  HUB.runCommand = HUB.gameCommand;
  HUB.sendInput = async (id, m) => { sent.push([id, m.type, m.itemId || m.id]); if (m.type === 'sell') { const g = HUB.games.get(id); g.adapter.inv.set(m.itemId, (g.adapter.inv.get(m.itemId) || 0) - m.qty); } return true; };
  HUB.claimRewards = async () => { claims++; return { ok: true, mail: 1 }; };
  HUB.restartApp = () => { restarted++; };
  HUB.guardScan = (g) => ({ items: [...g.adapter.inv.keys()].filter((k) => k.includes('#')).map((k) => ({ id: k, label: k.split('#')[0], action: 'salvage', why: ['Normal'] })) });
}
const tg = { channel: 'telegram' }; const app = { channel: 'app' };
const say = async (text, ctx) => { const r = await HUB.remoteCommand(text, ctx); return typeof r === 'string' ? { text: r } : r; };
const codeOf = (r) => { const m = /ยืนยัน (\d{4})/.exec(r.text); assert.ok(m, `no code in: ${r.text}`); return m[1]; };
const salvaged = () => sent.filter((x) => x[1] === 'salvage');

const tests = [];
const t = (name, fn) => tests.push([name, fn]);

t('sell named gear through chat after confirmation; exclude locked copies', async () => {
  world();
  HUB.games.get('acc-a').adapter.locks.add('ring_t3#2');
  const preview = await say('ขาย ring_t3 จอ 1', {channel:'app'});
  assert.equal(sent.length,0);
  const result = await HUB.approvalConfirm('app',codeOf(preview));
  assert.ok(result.ok,result.text);
  assert.deepStrictEqual(sent,[['acc-a','sellNpc',[{itemId:'ring_t3#1',qty:1}]]]);
});
t('a verified worthless piece runs immediately, a valuable one is routed to the market', async () => {
  world();
  const old = [HUB.noMarketValue,HUB.guardRules,HUB.listNow];
  try {
    HUB.noMarketValue = (g,key) => key === 'ring_t3#1';
    HUB.guardRules = (g,key) => key.endsWith('#1') ? {action:'salvage'} : {action:'list',price:1500000};
    let listings;
    HUB.listNow = async (id,only) => { listings = [...only]; return {ok:true,listed:[only.keys().next().value]}; };
    const result = await HUB.approvalAsk('app','scrap',{accounts:['acc-a'],q:'ring_t3'});
    assert(result.completed && !result.code);
    assert.deepStrictEqual(listings,[['ring_t3#2',1500000]]);
    assert.deepStrictEqual(salvaged()[0][2],['ring_t3#1']);
  } finally { [HUB.noMarketValue,HUB.guardRules,HUB.listNow] = old; }
});
t('the preview names the account, every piece and the code; nothing is done before the approval', async () => {
  world();
  const r = await say('ย่อย แหวน จอ 1', tg);
  assert.ok(/Alpha \(จอ 1\)/.test(r.text) && /แหวน/.test(r.text) && /2 รายการ/.test(r.text), r.text);
  assert.ok(!/Bravo|Charlie/.test(r.text), 'only the account named');
  codeOf(r); assert.strictEqual(sent.length, 0);
});
t('an approval from the other channel is refused, and the right channel can still use it', async () => {
  world();
  const code = codeOf(await say('ย่อย แหวน จอ 1', tg));
  const x = await say(`ยืนยัน ${code}`, app);
  assert.ok(/อีกช่องทาง/.test(x.text), x.text); assert.strictEqual(sent.length, 0);
  const y = await say(`ยืนยัน ${code}`, tg);
  assert.ok(/ย่อยแล้ว 2\/2 ชิ้น/.test(y.text), y.text); assert.deepStrictEqual(salvaged().map((s) => s[2]), [['ring_t3#1', 'ring_t3#2']]);
});
t('ok / ใช่ / ได้ / ตกลง / เอา never run a waiting approval; a bare "ยืนยัน" asks for the code', async () => {
  world();
  await say('ย่อย แหวน จอ 1', tg);
  for (const w of ['ok', 'ใช่', 'ได้', 'ตกลง', 'เอา', 'จัดไป', 'ทำเลย', 'ยืนยัน', 'ยืนยันครับ']) {
    const r = await say(w, tg);
    assert.strictEqual(sent.length, 0, `"${w}" ran it`); assert.ok(/ยืนยัน \d{4}/.test(r.text), `"${w}": ${r.text}`);
  }
});
t('the same code twice (in a row, or two taps at once) does it once', async () => {
  world();
  const code = codeOf(await say('ย่อย แหวน จอ 1', tg));
  const [a, b] = await Promise.all([say(`ยืนยัน ${code}`, tg), say(`ยืนยัน ${code}`, tg)]);
  assert.strictEqual(salvaged().length, 1, 'one salvage');
  assert.ok([a.text, b.text].some((x) => /ทำไปแล้ว|ไม่มีรายการ/.test(x)), `${a.text} / ${b.text}`);
  const c = await say(`ยืนยัน ${code}`, tg);
  assert.ok(/ไม่มีรายการ|ทำไปแล้ว/.test(c.text)); assert.strictEqual(salvaged().length, 1);
});
t('a piece locked after the preview is never touched: nothing is done and a new preview comes back', async () => {
  world();
  const code = codeOf(await say('ย่อย แหวน จอ 1', tg));
  HUB.games.get('acc-a').adapter.locks.add('ring_t3#2'); // the player locks it in the game meanwhile
  const r = await say(`ยืนยัน ${code}`, tg);
  assert.ok(/รายการเปลี่ยน/.test(r.text) && /ยังไม่ได้ทำ/.test(r.text), r.text);
  assert.strictEqual(sent.length, 0);
  const code2 = codeOf(r); assert.notStrictEqual(code2, code);
  assert.ok(/1 รายการ/.test(r.text) && /ล็อกอยู่/.test(r.text), 'the new preview shows it as not touched');
  await say(`ยืนยัน ${code2}`, tg);
  assert.deepStrictEqual(salvaged().map((s) => s[2]), [['ring_t3#1']], 'the locked piece stayed');
  assert.ok(HUB.games.get('acc-a').adapter.inv.has('ring_t3#2'));
});
t('a piece locked in the moment between the check and the send is still skipped (the last gate)', async () => {
  world();
  const code = codeOf(await say('ย่อย แหวน จอ 1', tg));
  // the lock lands right after the fresh preview matched ("approved"), before the batch goes out
  const keepLog = HUB.log.info; HUB.log.info = (m) => { if (/approved/.test(m)) HUB.games.get('acc-a').adapter.locks.add('ring_t3#1'); };
  try { await say(`ยืนยัน ${code}`, tg); } finally { HUB.log.info = keepLog; }
  assert.deepStrictEqual(salvaged().map((x) => x[2]), [['ring_t3#2']]);
  assert.ok(!salvaged().some((s) => s[2].includes('ring_t3#1')), JSON.stringify(sent));
});
t('a piece that is gone / sold since the preview stops it too', async () => {
  world();
  const code = codeOf(await say('ย่อย แหวน จอ 1', tg));
  HUB.games.get('acc-a').adapter.inv.delete('ring_t3#1');
  const r = await say(`ยืนยัน ${code}`, tg);
  assert.ok(/รายการเปลี่ยน/.test(r.text)); assert.strictEqual(sent.length, 0);
});
t('an approval runs out after 2 minutes', async () => {
  world();
  const real = Date.now; const t0 = real();
  const code = codeOf(await say('ย่อย แหวน จอ 1', tg));
  Date.now = () => t0 + 121000;
  try { const r = await say(`ยืนยัน ${code}`, tg); assert.ok(/หมดเวลา/.test(r.text), r.text); } finally { Date.now = real; }
  assert.strictEqual(sent.length, 0);
});
t('no account named (3 accounts): it asks which, never "all"; a missing number stops it', async () => {
  world();
  for (const w of ['ย่อยของ', 'ขายขยะ', 'จัดกระเป๋า', 'ถอนของจากตลาด', 'ย่อย แหวน', '/salvage', '/junk']) {
    const r = await say(w, tg);
    assert.ok(/บัญชีไหน/.test(r.text), `${w}: ${r.text}`); assert.ok(!HUB.approvalWaiting('telegram'), `${w} left an approval`);
  }
  const r = await say('/salvage 7', tg); assert.ok(/ไม่มีบัญชี/.test(r.text), r.text);
  const r2 = await say('/scrap 1 9 | แหวน', tg); assert.ok(/ไม่มีบัญชี/.test(r2.text), r2.text);
  assert.strictEqual(sent.length, 0);
});
t('"ทุกจอ" said out loud covers every account; one account alone needs no number', async () => {
  world();
  const r = await say('ย่อย แหวน ทุกจอ', tg);
  assert.ok(/Alpha/.test(r.text) && /Bravo/.test(r.text) && /Charlie/.test(r.text), r.text);
  world(); HUB.store.data.accounts = [{ id: 'acc-a', name: 'A' }];
  const s = await say('ย่อย แหวน', tg); assert.ok(/Alpha/.test(s.text) && /ยืนยัน \d{4}/.test(s.text), s.text);
});
t('accounts are kept by id: the list order changing after the preview does not move the action', async () => {
  world();
  const code = codeOf(await say('ย่อย แหวน จอ 2', tg)); // จอ 2 = acc-b (Bravo)
  HUB.store.data.accounts.reverse(); // now จอ 2 is still acc-b but จอ 1 is acc-c: the order moved
  HUB.store.data.accounts = [{ id: 'acc-c', name: 'C' }, { id: 'acc-a', name: 'A' }, { id: 'acc-b', name: 'B' }];
  const r = await say(`ยืนยัน ${code}`, tg);
  // the screen number in the preview text changed, the pieces did not: same account by id
  assert.ok(/รายการเปลี่ยน/.test(r.text) || /ย่อยแล้ว/.test(r.text), r.text);
  for (const s of salvaged()) assert.strictEqual(s[0], 'acc-b');
  const lone = HUB.approvalWaiting('telegram'); if (lone) await say(`ยืนยัน ${lone.code}`, tg);
  assert.deepStrictEqual(salvaged().map((s) => [s[0], s[2]]), [['acc-b', ['ring_t3#4']]]);
  assert.ok(HUB.games.get('acc-a').adapter.inv.has('ring_t3#1') && HUB.games.get('acc-c').adapter.inv.has('ring_t3#5'));
});
t('an account removed after the preview stops it', async () => {
  world();
  const code = codeOf(await say('ย่อย แหวน จอ 2', tg));
  HUB.store.data.accounts = HUB.store.data.accounts.filter((a) => a.id !== 'acc-b');
  const r = await say(`ยืนยัน ${code}`, tg);
  assert.ok(/หยุด/.test(r.text) && /ยังไม่ได้ทำ/.test(r.text), r.text); assert.strictEqual(sent.length, 0);
});
t('several steps stop at the one waiting for approval; the rest runs only after it', async () => {
  world();
  const r = await say('ย่อย แหวน จอ 1 แล้วรับของ', tg);
  assert.strictEqual(claims, 0, 'claim waits'); assert.ok(/หยุดรอยืนยัน/.test(r.text) && /claim/.test(r.text), r.text);
  const done = await say(`ยืนยัน ${codeOf(r)}`, tg);
  assert.strictEqual(salvaged().length, 1); assert.ok(claims > 0, done.text);
});
t('"ยกเลิก" drops the approval and the steps after it', async () => {
  world();
  const r = await say('ย่อย แหวน จอ 1 แล้วรับของ', tg);
  await say('ยกเลิก', tg);
  const x = await say(`ยืนยัน ${codeOf(r)}`, tg);
  assert.ok(/ไม่มีรายการ/.test(x.text)); assert.strictEqual(sent.length, 0); assert.strictEqual(claims, 0);
});
t('a new preview replaces the old one in the same channel', async () => {
  world();
  const a = codeOf(await say('ย่อย แหวน จอ 1', tg));
  const b = codeOf(await say('ย่อย แหวน จอ 3', tg));
  assert.ok(/ไม่มีรายการ/.test((await say(`ยืนยัน ${a}`, tg)).text)); assert.strictEqual(sent.length, 0);
  await say(`ยืนยัน ${b}`, tg); assert.deepStrictEqual(salvaged().map((s) => s[0]), ['acc-c']);
});
t('"ใช่" to a guess only plans the guessed words: a guessed salvage still waits for its code', async () => {
  world();
  const g = await say('ยอ่ยของ', tg); // a typo -> "ย่อยของทุกจอ"?
  assert.ok(/หมายถึง "ย่อยของทุกจอ"/.test(g.text), g.text);
  const r = await say('ใช่', tg);
  assert.ok(/ยืนยัน \d{4}/.test(r.text) && HUB.approvalWaiting('telegram'), r.text);
  assert.strictEqual(sent.length, 0, 'accepting the guess made the preview only');
  assert.ok(/ยังไม่ใช่การยืนยัน/.test((await say('ใช่', tg)).text)); assert.strictEqual(sent.length, 0);
  assert.strictEqual(sent.length, 0);
});
t('junk: the preview shows the stacks with qty and NPC price; farming more meanwhile does not break it, and no more than shown is sold', async () => {
  world();
  const r = await say('ขายขยะจอ 1', tg);
  assert.ok(/drop_sprout x40/.test(r.text), r.text);
  HUB.games.get('acc-a').adapter.inv.set('drop_sprout', 55); // AUTO kept killing
  await say(`ยืนยัน ${codeOf(r)}`, tg);
  const sells = sent.filter((x) => x[1] === 'sell'); assert.strictEqual(sells.length, 1, JSON.stringify(sent));
  assert.strictEqual(HUB.games.get('acc-a').adapter.inv.get('drop_sprout'), 15, 'sold 40, kept the 15 that came after');
});
t('keep list and marked pieces are never in a salvage list', async () => {
  world();
  HUB.games.get('acc-a').adapter.inv.set('ring_t3^ins#9', 1);
  HUB.store.data.settings.keepNames = ['boots'];
  const r = await say('ย่อย t3 จอ 1', tg);
  assert.ok(!/boots|\^ins/.test(r.text.split('ไม่แตะ')[0]), r.text); assert.ok(/ไม่แตะ/.test(r.text));
  await say(`ยืนยัน ${codeOf(r)}`, tg);
  const all = salvaged().flatMap((s) => s[2]); assert.ok(!all.includes('boots_t3#3') && !all.includes('ring_t3^ins#9'), all.join());
});
t('restart asks first, from the app as well, and runs once', async () => {
  world();
  const r = await say('รีสตาร์ท', app);
  assert.strictEqual(restarted, 0);
  const realSet = global.setTimeout; global.setTimeout = (fn) => fn();
  try { await say(`ยืนยัน ${codeOf(r)}`, app); await say(`ยืนยัน ${codeOf(r)}`, app); } finally { global.setTimeout = realSet; }
  assert.strictEqual(restarted, 1);
});
t('no channel, no approval: an internal call cannot make one', async () => {
  world();
  const r = await HUB.approvalAsk('', 'restart', {}); assert.ok(!r.ok);
});
t('app buttons: market listing shows the price and fee; a locked piece is left out; recall of one listing names it', async () => {
  world();
  const a = await HUB.approvalAsk('app', 'game', { id: 'acc-a', cmd: 'marketList', arg: { items: [{ itemId: 'ring_t3#1', qty: 1, unitPrice: 250000 }] } });
  assert.ok(a.ok && /250,000 G/.test(a.text) && /ค่าธรรมเนียมตลาด ~2,500 G/.test(a.text), a.text);
  HUB.games.get('acc-a').adapter.locks.add('ring_t3#1');
  const b = await HUB.approvalConfirm('app', a.code);
  assert.ok(!b.ok && b.changed, JSON.stringify(b)); assert.strictEqual(sent.length, 0);
  const c = await HUB.approvalAsk('app', 'game', { id: 'acc-a', cmd: 'sellNpc', arg: { items: [{ itemId: 'ring_t3#1', qty: 1 }, { itemId: 'ring_t3#2', qty: 1 }] } });
  assert.ok(/1 รายการ/.test(c.text) && /ไม่แตะ 1 ชิ้น: ล็อกอยู่/.test(c.text), c.text);
  HUB.games.get('acc-b').myListings = { at: Date.now(), list: [{ id: 77, itemId: 'ring_t3#8', qty: 1, price: 90000 }, { id: 78, itemId: 'amulet_t3#9', qty: 1, price: 5000 }] };
  const d = await HUB.approvalAsk('app', 'game', { id: 'acc-b', cmd: 'marketCancel', arg: { listingId: 77 } });
  assert.ok(/ring_t3/.test(d.text) && !/amulet/.test(d.text) && /90,000 G/.test(d.text) && /ไม่คืน/.test(d.text), d.text);
  await HUB.approvalConfirm('app', d.code);
  assert.deepStrictEqual(sent.filter((x) => x[1] === 'marketCancel').map((x) => x[2]), [77]);
});
t('every-account buttons (ETC sell) go through the same step', async () => {
  world();
  const r = await HUB.approvalAsk('app', 'gameAll', { cmd: 'sellEtc' });
  assert.ok(/Alpha/.test(r.text) && /Bravo/.test(r.text) && !/Charlie \(จอ 3\): 1/.test(r.text), r.text);
  assert.ok(!(await HUB.approvalConfirm('telegram', r.code)).ok, 'not from Telegram');
  await HUB.approvalConfirm('app', r.code);
  assert.strictEqual(sent.filter((x) => x[1] === 'sell').length, 2);
});

// ---------- the result says what really happened (ok / partial / failed); only a full success lets the next step run ----------
t('the game command throws: "failed", nothing claimed as done, the next step is held', async () => {
  world();
  HUB.gameCommand = async () => { throw new Error('socket closed'); };
  const r = await say('ย่อย แหวน จอ 1 แล้วรับของ', tg);
  const x = await HUB.approvalConfirm('telegram', codeOf(r));
  assert.strictEqual(x.status, 'failed'); assert.ok(!x.ok);
  assert.ok(/ย่อยแล้ว 0\/2/.test(x.text) && /socket closed/.test(x.text) && /ไม่สำเร็จ/.test(x.text), x.text);
  assert.deepStrictEqual(x.notDone, ['Alpha']); assert.deepStrictEqual(x.done, []);
  assert.strictEqual(x.rest, null); assert.ok(x.held && x.held.length === 1 && /หยุดคำสั่งที่เหลือ/.test(x.text), x.text);
  assert.strictEqual(claims, 0, 'the claim after it never ran');
});
t('the game answers "not ok": failed, and the step after it does not run (through the chat path too)', async () => {
  world();
  HUB.gameCommand = async (id, cmd) => { sent.push([id, cmd]); return { ok: false, error: 'เกมปฏิเสธ' }; };
  const r = await say('ย่อย แหวน จอ 1 แล้วรับของ', tg);
  const x = await say(`ยืนยัน ${codeOf(r)}`, tg);
  assert.ok(/ไม่สำเร็จ/.test(x.text) && /เกมปฏิเสธ/.test(x.text) && /หยุดคำสั่งที่เหลือ/.test(x.text), x.text);
  assert.strictEqual(claims, 0);
});
t('partial: the first batch goes, the second is refused -> "partial", done / not done named, the next step held', async () => {
  world();
  const g = HUB.games.get('acc-a');
  for (let i = 10; i < 22; i++) g.adapter.inv.set(`ring_t3#${i}`, 1);
  let calls = 0;
  HUB.gameCommand = async (id, cmd, arg) => { calls++; sent.push([id, cmd, arg.itemIds]); if (calls > 1) return { ok: false, error: 'กระเป๋าไม่ตอบ' }; for (const k of arg.itemIds) g.adapter.inv.delete(k); return { ok: true }; };
  const r = await say('ย่อย แหวน จอ 1 แล้วรับของ', tg);
  const x = await HUB.approvalConfirm('telegram', codeOf(r));
  assert.strictEqual(x.status, 'partial', x.text); assert.ok(!x.ok);
  assert.ok(/ย่อยแล้ว 10\/14/.test(x.text) && /สำเร็จบางส่วน/.test(x.text), x.text);
  assert.deepStrictEqual(x.done, ['Alpha (บางส่วน)']); assert.deepStrictEqual(x.notDone, ['Alpha (ส่วนที่เหลือ)']);
  assert.strictEqual(x.rest, null); assert.strictEqual(claims, 0);
});
t('two accounts, one fails: partial, the good one is "done", the failed one "not done"', async () => {
  world();
  HUB.gameCommand = async (id, cmd, arg) => { sent.push([id, cmd]); if (id === 'acc-b') return { ok: false, error: 'หลุด' }; for (const k of arg.itemIds || []) HUB.games.get(id).adapter.inv.delete(k); return { ok: true }; };
  const r = await say('ย่อย แหวน จอ 1 และ 2', tg);
  const x = await HUB.approvalConfirm('telegram', codeOf(r));
  assert.strictEqual(x.status, 'partial', x.text); assert.deepStrictEqual(x.done, ['Alpha']); assert.deepStrictEqual(x.notDone, ['Bravo']);
});
t('full success: ok, and only then the next step runs; confirming again does nothing more', async () => {
  world();
  const r = await say('ย่อย แหวน จอ 1 แล้วรับของ', tg);
  const code = codeOf(r);
  const x = await say(`ยืนยัน ${code}`, tg);
  assert.ok(claims > 0, x.text); const n = claims;
  const again = await HUB.approvalConfirm('telegram', code);
  assert.ok(!again.ok && /ไม่มีรายการ|ทำไปแล้ว/.test(again.text), again.text); assert.strictEqual(claims, n); assert.strictEqual(salvaged().length, 1);
});
t('the list changed: nothing done, a new preview (still bound to the channel, account id and one use)', async () => {
  world();
  const a = await HUB.approvalAsk('telegram', 'scrap', { accounts: ['acc-a'], q: 'แหวน' });
  HUB.games.get('acc-a').adapter.inv.delete('ring_t3#2');
  const b = await HUB.approvalConfirm('telegram', a.code);
  assert.ok(b.changed && !b.ok && b.pending && b.pending !== a.code); assert.strictEqual(sent.length, 0);
  assert.ok(!(await HUB.approvalConfirm('app', b.pending)).ok, 'other channel');
  const c = await HUB.approvalConfirm('telegram', b.pending);
  assert.strictEqual(c.status, 'ok'); assert.deepStrictEqual(salvaged().map((x) => x[2]), [['ring_t3#1']]);
});
t('the dashboard market list: one of two refused -> partial with per-item results', async () => {
  world();
  HUB.gameCommand = async (id, cmd, arg) => (arg.itemId === 'ring_t3#2' ? { ok: false, error: 'ราคาต่ำเกิน' } : { ok: true });
  const a = await HUB.approvalAsk('app', 'game', { id: 'acc-a', cmd: 'marketList', arg: { items: [{ itemId: 'ring_t3#1', qty: 1, unitPrice: 9000 }, { itemId: 'ring_t3#2', qty: 1, unitPrice: 9000 }] } });
  const b = await HUB.approvalConfirm('app', a.code);
  assert.strictEqual(b.status, 'partial'); assert.ok(/1\/2/.test(b.text) && /ราคาต่ำเกิน/.test(b.text), b.text);
  assert.deepStrictEqual(b.results.map((x) => [x.itemId, x.ok]), [['ring_t3#1', true], ['ring_t3#2', false]]);
});

// ---- 2.1.6: review of the immediate path ----
const stubGuard = (fn) => {
  const old = [HUB.noMarketValue, HUB.guardRules, HUB.listNow];
  HUB.noMarketValue = (g, key) => key === 'ring_t3#1';
  HUB.guardRules = fn || ((g, key) => (key === 'ring_t3#1' ? { action: 'salvage' } : { action: 'wait' }));
  return () => { [HUB.noMarketValue, HUB.guardRules, HUB.listNow] = old; };
};
t('a mixed command: the priceless piece goes at once, the rest still gets a preview and a code', async () => {
  world(); const done = stubGuard();
  try {
    const r = await HUB.approvalAsk('app', 'scrap', { accounts: ['acc-a'], q: 'ring_t3' });
    assert.deepStrictEqual(salvaged().map((x) => x[2]), [['ring_t3#1']], 'the priceless one is done at once');
    assert.ok(r.pending && !r.completed, 'the rest waits for a code: ' + r.text);
    assert.ok(/ทำแล้ว/.test(r.text) && /ring_t3#2|ring_t3/.test(r.text) && /ยืนยัน \d{4}/.test(r.text), r.text);
    assert.deepStrictEqual(r.preview.accounts[0].items.map((i) => i.key), ['ring_t3#2']);
    const c = await HUB.approvalConfirm('app', r.code);
    assert.ok(c.ok, c.text); assert.deepStrictEqual(salvaged().map((x) => x[2]), [['ring_t3#1'], ['ring_t3#2']]);
  } finally { done(); }
});
t('another command or a bag run on the account: nothing is sent at once, the player gets a preview instead', async () => {
  for (const mode of ['immediate', 'bag', 'driver']) {
    world(); const done = stubGuard(); const g = HUB.games.get('acc-a');
    try {
      if (mode === 'immediate') g.immediateBusy = true; else if (mode === 'bag') g.bagBusy = true; else HUB.driverOf = () => 'material';
      const r = await HUB.approvalAsk('app', 'scrap', { accounts: ['acc-a'], q: 'ring_t3' });
      assert.strictEqual(salvaged().length, 0, mode); assert.ok(/รอก่อน/.test(r.text), mode + ': ' + r.text);
    } finally { done(); HUB.driverOf = () => null; }
  }
  world(); const done = stubGuard();
  try { // two identical commands at the same moment: the second one cannot see the stack the first is still working on
    HUB.gameCommand = async (id, cmd, arg) => { sent.push([id, cmd, arg.itemIds]); await new Promise((r) => setTimeout(r, 20)); for (const k of arg.itemIds || []) HUB.games.get(id).adapter.inv.delete(k); return { ok: true, confirmed: arg.itemIds }; };
    await Promise.all([1, 2].map(() => HUB.approvalAsk('app', 'scrap', { accounts: ['acc-a'], q: 'ring_t3' })));
    assert.strictEqual(salvaged().filter((x) => x[2].includes('ring_t3#1')).length, 1, 'the same piece is sent once');
    assert.ok(!HUB.games.get('acc-a').immediateBusy, 'the lock is released');
  } finally { done(); }
});
t('market data that arrives while the player waits changes the fingerprint: a valuable piece is not dumped on the NPC', async () => {
  world(); const old = HUB.guardRules;
  try {
    HUB.guardRules = () => ({ action: 'wait', unknown: true });
    const a = await HUB.approvalAsk('app', 'sellname', { accounts: ['acc-a'], q: 'ring_t3' });
    assert.ok(/ยังไม่มีราคาตลาดล่าสุด/.test(a.text), a.text);
    HUB.guardRules = () => ({ action: 'list', price: 8000000 });
    const b = await HUB.approvalConfirm('app', a.code);
    assert.ok(b.changed && !b.ok, b.text); assert.ok(/ตลาดลงขายได้ ~8,000,000/.test(b.text), b.text);
    assert.strictEqual(sent.filter((x) => x[1] === 'sellNpc').length, 0, 'nothing sold');
  } finally { HUB.guardRules = old; }
});
t('a chain stops after a step that did not fully succeed', async () => {
  world(); const done = stubGuard(() => ({ action: 'salvage' }));
  try {
    HUB.noMarketValue = () => true; // two priceless pieces, but the game only takes one
    HUB.gameCommand = async (id, cmd, arg) => { sent.push([id, cmd, arg.itemIds]); HUB.games.get(id).adapter.inv.delete('ring_t3#1'); return { ok: true, confirmed: ['ring_t3#1'] }; };
    const r = await say('ย่อย ring_t3 จอ 1 แล้ว ขายขยะ', { channel: 'app' });
    assert.ok(!r.pending, 'no code was asked'); assert.ok(/ไม่สำเร็จครบ|จึงยังไม่ทำต่อ/.test(r.text), r.text);
    assert.strictEqual(sent.filter((x) => x[1] === 'sellEtc' || x[1] === 'sellNpc').length, 0, 'the next step did not run');
  } finally { done(); }
});

(async () => {
  let failed = 0;
  for (const [name, fn] of tests) {
    try { await fn(); } catch (e) { failed++; console.error(`✖ ${name}\n   ${e.stack.split('\n').slice(0, 3).join('\n   ')}`); }
  }
  if (failed) { console.error(`approvals: ${failed} of ${tests.length} failed`); process.exit(1); }
  console.log(`approval tests passed (${tests.length})`);
})();
