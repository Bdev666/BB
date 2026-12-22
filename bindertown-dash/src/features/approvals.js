const HUB = require('../core/hub');

// ---------- one confirm step for everything that cannot be undone: salvage, sell (NPC / market), take listings down, restart ----------
// The same path for the 🤖 panel, the dashboard buttons and Telegram:
//   1) ask   -> a preview (account name, every piece, quantity, price / fee) and a 4-digit code
//   2) "ยืนยัน <code>" from the SAME channel within 2 minutes -> the preview is built again; if anything moved (a piece locked, sold,
//      gone, a price changed, an account gone) nothing is done and a new preview is shown; else exactly the shown pieces are done,
//      each one checked again right before it goes (still in the bag, not locked, nothing on it, not on the keep list)
// A code works once. A plain "ok / ใช่ / ได้" never runs anything (it only accepts a "did you mean ...?" guess, telegram-remote.js).
// Accounts are kept by their id (not by the screen number), and nothing ever defaults to "every account".
const TTL = 2 * 60000;
const waiting = new Map(); // code -> approval
const byChannel = new Map(); // channel -> code (one waiting preview per channel: a new one replaces the old)
const KINDS = {};

const now = () => Date.now();
const G = (n) => Math.round(n || 0).toLocaleString('en-US');
const nameOf = (id) => { const g = HUB.games && HUB.games.get(id); return (g && g.data && g.data.stats && g.data.stats.name) || (HUB.account(id) || {}).name || String(id); };
const numOf = (id) => HUB.store.data.accounts.findIndex((a) => a.id === id) + 1;
const ready = (g) => !!(g && g.inGame && !g.demo && g.status === 'online' && g.adapter && g.adapter.inv);
const blockedWhy = require('./item-protection');
const labelOf = (k) => { try { return HUB.itemLabel ? HUB.itemLabel(k) : HUB.itemName ? HUB.itemName(k) : HUB.pretty(HUB.baseOf(k)); } catch { return String(k).split(/[#|]/)[0]; } };
const npcUnit = (k) => { try { return require('../item-sell')[HUB.baseOf ? HUB.baseOf(k) : String(k).split(/[#|]/)[0]] || 0; } catch { return 0; } };
const stillOk = (g, k, o) => ready(g) && !blockedWhy(g, k, o);
// what the market says about a gear piece right now: shown in the preview and part of the fingerprint, so a price that moves while
// the player waits (or data that arrives) makes the confirm show a new preview instead of dumping a valuable piece on the NPC
function marketNote(g, key) {
  if (!String(key).includes('#') || !HUB.guardRules) return '';
  try {
    const v = HUB.guardRules(g, key);
    if (v.action === 'list') return `⚠ ตลาดลงขายได้ ~${G(v.price)} G`;
    if (v.unknown) return 'ยังไม่มีราคาตลาดล่าสุด';
  } catch { /* no verdict -> no note */ }
  return '';
}

// a preview: { ok, error?, title, verb, accounts: [{ id, name, no, items: [{ key, label, qty, price?, act?, loose? }], skip: [why], note? }],
//   fee?, footer?, empty?, noItems? }. "loose" items (monster junk) count by kind only: the stack grows while farming.
function fingerprint(p) {
  return JSON.stringify((p.accounts || []).map((a) => [a.id, a.items.map((i) => (i.loose ? [i.act || '', i.key] : [i.act || '', i.key, i.qty || 1, Math.round(i.price || 0), i.mkt || ''])).map(String).sort()]));
}
function render(p, code, channel) {
  const lines = [`${p.title} · รหัส ${code}`];
  let n = 0; let gold = 0;
  for (const a of p.accounts || []) {
    const head = `• ${a.name} (จอ ${a.no})`;
    if (a.note && !a.items.length) { lines.push(`${head}: ${a.note}`); continue; }
    if (!a.items.length) { if (a.skip && a.skip.length) lines.push(`${head}: ไม่มีชิ้นที่ทำได้`); }
    else lines.push(`${head}: ${a.items.length} รายการ`);
    for (const i of a.items.slice(0, 12)) {
      const q = i.qty && i.qty > 1 ? ` x${G(i.qty)}` : '';
      const pr = i.price ? ` · ${i.act === 'list' || p.kind === 'recall' ? 'ราคา' : '~'}${G(i.price)} G${i.qty > 1 ? '/ชิ้น' : ''}` : '';
      lines.push(`   ${i.act ? `${ACT_TH[i.act]} ` : ''}${i.label}${q}${pr}${i.mkt ? ` · ${i.mkt}` : ''}`);
      n += i.loose ? 1 : 1; gold += (i.price || 0) * (i.qty || 1);
    }
    if (a.items.length > 12) lines.push(`   … อีก ${a.items.length - 12} รายการ`);
    if (a.skip && a.skip.length) lines.push(`   ไม่แตะ ${a.skip.length} ชิ้น: ${[...new Set(a.skip)].join(' · ')}`);
  }
  if (p.text) lines.push(p.text);
  if (p.fee) lines.push(`ค่าธรรมเนียมตลาด ~${G(p.fee)} G (1% ขั้นต่ำ 100 G ต่อรายการ)`);
  if (p.footer) lines.push(p.footer);
  lines.push(`พิมพ์ "ยืนยัน ${code}" ภายใน 2 นาทีเพื่อ${p.verb} · "ยกเลิก" เพื่อไม่ทำ · รหัสใช้ได้ครั้งเดียว และเฉพาะ${channel === 'app' ? 'ในโปรแกรม' : 'ใน Telegram'}`);
  return lines.join('\n');
}
const ACT_TH = { junk: '🪙 ขาย NPC', list: '🏷 ลงตลาด', salvage: '🔨 แยกชิ้น' };

function newCode() { let c; do c = String(1000 + Math.floor(Math.random() * 9000)); while (waiting.has(c)); return c; }
function sweep() { const t = now(); for (const [c, a] of waiting) if (t - a.at > TTL * 5) waiting.delete(c); }

HUB.approvalAsk = async function approvalAsk(channel, kind, args = {}, opts = {}) {
  if (!channel) return { ok: false, text: 'คำสั่งนี้ต้องสั่งจากในโปรแกรมหรือ Telegram' };
  const K = KINDS[kind]; if (!K) return { ok: false, text: 'ไม่รู้จักคำสั่ง' };
  let p;
  try { p = await K.preview(args); } catch (e) { return { ok: false, text: `ดูรายการไม่ได้: ${e.message}` }; }
  if (!p.ok) return { ok: false, text: p.error };
  p.kind = kind; let lead = '';
  if (!p.noItems && !(p.accounts || []).some((a) => a.items.length)) {
    const why = (p.accounts || []).map((a) => (a.note ? `• ${a.name}: ${a.note}` : a.skip && a.skip.length ? `• ${a.name}: ไม่แตะ ${a.skip.length} ชิ้น (${[...new Set(a.skip)].join(' · ')})` : '')).filter(Boolean);
    return { ok: false, empty: true, text: [p.emptyText || 'ไม่มีอะไรต้องทำ', ...why].join('\n') };
  }
  const action = ['salvage','scrap'].includes(kind) ? 'salvage' :
    ['sellname','junk'].includes(kind) ? 'sellNpc' :
    kind === 'game' && ['salvage','sell','sellNpc','sellEtc'].includes(args.cmd) ?
      (args.cmd === 'salvage' ? 'salvage' : 'sellNpc') : null;
  if (action && HUB.noMarketValue && !opts.reviewOnly) {
    const reports = [];
    let held = 0, complete = true;
    for (const account of p.accounts) {
      const g = HUB.games.get(account.id);
      if (!ready(g) || !account.items.length) continue;
      const busy = g.immediateBusy ? 'มีคำสั่งขาย/ย่อยอีกชุดกำลังทำอยู่'
        : g.bagBusy ? 'กำลังจัดกระเป๋าอยู่'
        : HUB.driverOf?.(g) ? 'กำลัง' + ((HUB.DRIVE_TH && HUB.DRIVE_TH[HUB.driverOf(g)]) || HUB.driverOf(g)) : '';
      if (busy) { held += account.items.length; complete = false; reports.push(account.name + ' · รอก่อน ' + busy + ' (ยังไม่ได้ทำ ' + account.items.length + ' รายการ)'); continue; }
      g.immediateBusy = true;
      try {
      const list = new Map(), cheap = [];
      for (const item of account.items) {
        if (blockedWhy(g, item.key)) continue;
        const verdict = item.key.includes('#') && HUB.guardRules(g, item.key);
        if (verdict.action === 'list' && verdict.price >= 1000000) list.set(item.key, verdict.price);
        else if ((HUB.noMarketValue(g, item.key) || (action === 'salvage' && HUB.cheapForSalvage?.(g,item.key))) && (!verdict || verdict.action === 'salvage')) cheap.push(item);
        else held++;
      }
      if (list.size) {
        const r = await HUB.listNow(account.id, list, 1000000);
        if (r.listed?.length !== list.size) complete = false;
        reports.push(account.name + ' · ลงตลาด ' + (r.listed?.length || 0) + '/' + list.size + (r.skipped?.length ? ' · รอตลาดตอบหรือข้าม ' + r.skipped.length + ' (ยังไม่นับว่าลงสำเร็จ)' : '') + (r.error ? ' · ' + r.error : ''));
      }
      if (cheap.length) {
        const r = await HUB.gameCommand(account.id, action, { onlyWorthless:true, automatic:action === 'salvage',
          items:cheap.map(i => ({itemId:i.key,qty:i.qty})), itemIds:cheap.map(i=>i.key) });
        const n = action === 'salvage' ? r.confirmed?.length : r.n;
        if (n !== cheap.length) complete = false;
        reports.push(account.name + (action === 'salvage' ? ' · ย่อย ' : ' · ขาย NPC ') + (n || 0) + '/' + cheap.length + (r.error ? ' · ' + r.error : ''));
      }
      } finally { g.immediateBusy = false; }
    }
    if (reports.length) {
      // the rest (market data missing / expired / priced) still gets the normal preview + code, with what was done already on top
      let rest = null;
      if (held) { try { const p2 = await K.preview(args); if (p2.ok && (p2.noItems || (p2.accounts || []).some((a) => a.items.length))) { p2.kind = kind; rest = p2; } } catch { /* nothing more to show */ } }
      if (!rest) {
        HUB.approvalCancel(channel);
        if (held) reports.push('เก็บรายการที่เหลือไว้ ' + held + ' รายการ (ไม่ทำโดยไม่ถามรหัส)');
        return { ok:complete && held === 0, completed:true, text:reports.join('\n') };
      }
      p = rest; lead = '✅ ทำแล้วโดยไม่ต้องยืนยัน (ไม่มีราคาตลาด / ตั้งขายได้ตั้งแต่ 1,000,000 G):\n' + reports.join('\n') + '\n\nที่เหลือ ' + held + ' รายการต้องยืนยัน:\n\n';
    }
  }
  sweep();
  HUB.approvalCancel(channel); // one waiting preview per channel
  const code = newCode();
  waiting.set(code, { code, channel, kind, args, fp: fingerprint(p), preview: p, at: now(), used: false, rest: opts.rest || null });
  byChannel.set(channel, code);
  HUB.log.info(`approval ${code} (${channel}): ${kind} asked`);
  return { ok: true, pending: code, code, text: lead + render(p, code, channel), preview: p, ttlMs: TTL };
};
HUB.approvalRest = (code, rest) => { const a = waiting.get(String(code)); if (a && !a.used) a.rest = rest && rest.length ? rest : null; };
HUB.approvalWaiting = (channel) => { const a = waiting.get(byChannel.get(channel)); return a && !a.used && now() - a.at <= TTL ? { code: a.code, title: a.preview.title } : null; };
HUB.approvalCancel = (channel) => { const c = byChannel.get(channel); const a = waiting.get(c); byChannel.delete(channel); if (a && !a.used) { waiting.delete(c); return true; } return false; };

HUB.approvalConfirm = async function approvalConfirm(channel, code) {
  const a = waiting.get(String(code || ''));
  if (!a) return { ok: false, text: 'ไม่มีรายการรอยืนยันรหัสนี้ (หมดอายุ ถูกแทนที่ด้วยรายการใหม่ หรือยกเลิกแล้ว)' };
  if (a.channel !== channel) { HUB.log.warn(`approval ${a.code}: confirm from ${channel} refused (asked in ${a.channel})`); return { ok: false, text: 'รหัสนี้ขอมาจากอีกช่องทาง ยืนยันได้เฉพาะช่องทางที่สั่ง' }; }
  if (a.used) return { ok: false, text: 'รายการนี้ทำไปแล้ว ไม่ทำซ้ำ' };
  a.used = true; // before anything else: a second "ยืนยัน" (double tap, two windows) finds it used
  if (byChannel.get(channel) === a.code) byChannel.delete(channel);
  if (now() - a.at > TTL) return { ok: false, text: 'หมดเวลา 2 นาทีแล้ว ยังไม่ได้ทำอะไร · สั่งใหม่อีกครั้ง' };
  const K = KINDS[a.kind];
  let p;
  try { p = await K.preview(a.args); } catch (e) { return { ok: false, text: `หยุด: ดูรายการใหม่ไม่ได้ (${e.message}) ยังไม่ได้ทำอะไร` }; }
  if (!p.ok) return { ok: false, text: `หยุด: ${p.error} · ยังไม่ได้ทำอะไร` };
  if (fingerprint(p) !== a.fp) {
    HUB.log.info(`approval ${a.code}: the list changed since the preview -> not done, new preview`);
    const n = await HUB.approvalAsk(channel, a.kind, a.args, { rest: a.rest, reviewOnly:true });
    return { ok: false, changed: true, pending: n.pending, preview: n.preview, ttlMs: TTL, text: `⚠ รายการเปลี่ยนไปจากที่แสดง (ของถูกล็อก/ขาย/หายไป หรือราคาเปลี่ยน) · ยังไม่ได้ทำอะไร\n\n${n.text}` };
  }
  HUB.log.info(`approval ${a.code} (${channel}): ${a.kind} approved`);
  let out;
  try { out = outcome(await K.run(a.preview, a.args)); } catch (e) { out = outcome({ status: 'failed', text: `✖ ทำไม่สำเร็จ: ${e.message}` }); }
  HUB.log.info(`approval ${a.code}: ${out.status}${out.notDone.length ? ` (not done: ${out.notDone.join(', ')})` : ''}`);
  // the rest of a multi-step order goes on only after a full success: a partial / failed step stops it (the player decides)
  const held = out.status !== 'ok' && a.rest && a.rest.length ? a.rest : null;
  const tail = out.status === 'ok' ? '' : out.status === 'partial'
    ? `\n⚠ สำเร็จบางส่วน${out.done.length ? ` · ทำแล้ว: ${out.done.join(', ')}` : ''}${out.notDone.length ? ` · ยังไม่ทำ/ไม่ครบ: ${out.notDone.join(', ')}` : ''}`
    : `\n✖ ไม่สำเร็จ${out.notDone.length ? ` · ยังไม่ทำ: ${out.notDone.join(', ')}` : ''}`;
  const heldText = held ? `\nหยุดคำสั่งที่เหลือ ${held.length} ขั้นไว้ ยังไม่ทำต่อ: ${held.join(' · ')}` : '';
  return { ok: out.status === 'ok', status: out.status, text: out.text + tail + heldText, done: out.done, notDone: out.notDone, results: out.results, rest: out.status === 'ok' ? a.rest : null, held };
};

// what a run returns -> { status: ok | partial | failed, text, done: [names], notDone: [names] }
// a run gives either one account's result { status, name?, text } or many { rows: [...] }; anything else (a bare string, ok:true
// without status) is not trusted as "done": only an explicit status counts
function outcome(r) {
  const rows = r && Array.isArray(r.rows) ? r.rows : [r];
  const st = (x) => (x && ['ok', 'partial', 'failed'].includes(x.status) ? x.status : 'failed');
  const done = []; const notDone = [];
  for (const x of rows) { const n = (x && x.name) || ''; if (st(x) === 'ok') { if (n) done.push(n); } else if (st(x) === 'partial') { if (n) { done.push(`${n} (บางส่วน)`); notDone.push(`${n} (ส่วนที่เหลือ)`); } } else if (n) notDone.push(n); }
  const all = rows.map(st);
  const status = !rows.length ? 'failed' : all.every((x) => x === 'ok') ? 'ok' : all.every((x) => x === 'failed') ? 'failed' : 'partial';
  const text = rows.map((x) => (x && (x.text || x.error)) || '✖ ไม่มีผลลัพธ์').join('\n');
  const results = rows.flatMap((x) => (x && x.results) || []);
  return { status, text, done, notDone, results };
}
const res = (name, status, text, extra) => ({ name, status, text, ...extra });
const byCount = (done, want) => (done >= want && want > 0 ? 'ok' : done > 0 ? 'partial' : 'failed');

// ---------- what each kind shows and does ----------
const accountList = (ids) => (ids || []).filter((id) => HUB.account(id));
const accRow = (id, g) => ({ id, name: nameOf(id), no: numOf(id), items: [], skip: [], g });
const strip = (p) => { for (const a of p.accounts || []) delete a.g; return p; };
const needAccounts = (ids) => (accountList(ids).length === ids.length && ids.length ? null : { ok: false, error: 'บัญชีที่เลือกไม่มีแล้ว หรือไม่ได้ระบุบัญชี' });

// salvage, pieces as given: the last gate (still there, not locked, nothing on it, not kept) right before each batch of 10
async function salvageItems(id, items, why, automatic = false) {
  const g = HUB.games.get(id); if (!ready(g)) return res(nameOf(id), 'failed', `– ${nameOf(id)}: ไม่ได้อยู่ในเกม`);
  if (HUB.driverOf && HUB.driverOf(g)) return res(nameOf(id), 'failed', `– ${nameOf(id)}: รอก่อน กำลัง${(HUB.DRIVE_TH && HUB.DRIVE_TH[HUB.driverOf(g)]) || HUB.driverOf(g)}`);
  let done = 0; let left = 0; let fail = ''; const today = HUB.guardDoneToday ? HUB.guardDoneToday(id) : { salvaged: [] };
  for (let i = 0; i < items.length; i += 10) {
    const batch = items.slice(i, i + 10).filter((x) => stillOk(g, x.key)); left += Math.min(10, items.length - i) - batch.length;
    if (!batch.length) continue;
    let r; try { r = await HUB.gameCommand(id, 'salvage', { automatic, itemIds: batch.map((x) => x.key) }); } catch (e) { r = { ok: false, error: e.message }; } // eslint-disable-line no-await-in-loop
    if (!r || !r.ok) { fail = (r && r.error) || 'เกมไม่รับคำสั่ง'; break; }
    const confirmed = batch.filter(x => r.confirmed ? r.confirmed.includes(x.key) : !g.adapter.inv.has(x.key));
    done += confirmed.length; left += batch.length - confirmed.length; for (const x of confirmed) today.salvaged.push(`${x.label} (${why})`);
    await HUB.sleep(1500); // eslint-disable-line no-await-in-loop
  }
  HUB.log.info(`acc ${id}: approved salvage ${done} piece(s)${left ? `, ${left} left alone (changed)` : ''}`);
  const st = byCount(done, items.length);
  return res(nameOf(id), st, `${st === 'ok' ? '✔' : st === 'partial' ? '⚠' : '✖'} ${nameOf(id)}: ย่อยแล้ว ${done}/${items.length} ชิ้น${left ? ` · ข้าม ${left} ชิ้นที่เปลี่ยนไป` : ''}${fail ? ` · หยุด: ${fail}` : ''}`, { n: done });
}
// one account after another; one that throws is "failed" (the others still report what they did)
const runEach = async (p, fn) => {
  const rows = [];
  for (const a of p.accounts) {
    if (!a.items.length) continue;
    try { rows.push(await fn(a)); } catch (e) { rows.push(res(a.name, 'failed', `✖ ${a.name}: ${e.message}`)); } // eslint-disable-line no-await-in-loop
  }
  return { rows };
};

// junk the guard calls worthless (Telegram /salvage, "ย่อยของ")
KINDS.salvage = {
  async preview({ accounts }) {
    const bad = needAccounts(accounts); if (bad) return bad;
    const rows = accounts.map((id) => {
      const g = HUB.games.get(id); const r = accRow(id, g);
      if (!ready(g)) { r.note = 'ไม่ได้อยู่ในเกม'; return r; }
      const marketOk = [...g.data.itemPrices.values()].some((pr) => pr && pr.at && now() - pr.at < 60 * 60000);
      for (const x of HUB.guardScan(g).items.filter((y) => y.action === 'salvage' && (marketOk || !y.unknown))) {
        const why = blockedWhy(g, x.id); if (why) r.skip.push(why); else r.items.push({ key: x.id, label: x.label, qty: 1, why: x.why && x.why[0] });
      }
      return r;
    });
    return strip({ ok: true, title: '🔨 ย่อยของไร้ค่า (Normal/Magic Tier ต่ำที่ไม่มีราคาตลาด)', verb: 'ย่อย', accounts: rows, emptyText: 'ไม่มีของที่ควรย่อย', footer: 'ย่อยแล้วเอาคืนไม่ได้' });
  },
  run: (p) => runEach(p, (a) => salvageItems(a.id, a.items, 'สั่งย่อย', true)),
};
// by name ("ย่อย แหวนเหล็ก")
KINDS.scrap = {
  async preview({ accounts, q }) {
    const bad = needAccounts(accounts); if (bad) return bad;
    const rows = accounts.map((id) => {
      const g = HUB.games.get(id); const r = accRow(id, g);
      if (!ready(g)) { r.note = 'ไม่ได้อยู่ในเกม'; return r; }
      const { ok, no } = HUB.findByName(g, q);
      for (const x of ok) { const why = blockedWhy(g, x.id); if (why) r.skip.push(why); else r.items.push({ key: x.id, label: x.label, qty: 1, mkt: marketNote(g, x.id) }); }
      for (const x of no) r.skip.push(x.why);
      return r;
    });
    return strip({ ok: true, title: `🔨 ย่อย "${q}"`, verb: 'ย่อย', accounts: rows, emptyText: `ไม่เจอ "${q}" ที่ย่อยได้`, footer: 'ย่อยแล้วเอาคืนไม่ได้' });
  },
  run: (p, { q }) => runEach(p, (a) => salvageItems(a.id, a.items, `สั่งย่อยตามชื่อ "${q}"`)),
};
KINDS.sellname = {
  async preview({ accounts, q }) {
    const bad = needAccounts(accounts); if (bad) return bad;
    const rows = accounts.map(id => {
      const g = HUB.games.get(id), row = accRow(id, g);
      if (!ready(g)) { row.note = 'ไม่ได้อยู่ในเกม'; return row; }
      for (const [key, qty] of g.adapter.inv) {
        if (!HUB.nameMatches(key, q)) continue;
        const why = blockedWhy(g, key);
        if (why) row.skip.push(why);
        else row.items.push({ key, qty, label: labelOf(key), price: npcUnit(key) || undefined, mkt: marketNote(g, key) });
      }
      return row;
    });
    return strip({ ok: true, title: 'ขายให้ NPC ตามชื่อ ' + q, verb: 'ขาย', accounts: rows, emptyText: 'ไม่มีของตรงชื่อที่ขายได้' });
  },
  run: p => runEach(p, a => KINDS.game.run({accounts:[a]}, {id:a.id, cmd:'sellNpc'})),
};
// monster junk to the NPC (Premium, where it stands)
const junkRows = (g, r) => { for (const x of HUB.junkStacks(g)) r.items.push({ key: x.id, label: labelOf(x.id), qty: x.qty, price: npcUnit(x.id) || undefined, loose: true }); };
KINDS.junk = {
  async preview({ accounts }) {
    const bad = needAccounts(accounts); if (bad) return bad;
    const rows = accounts.map((id) => {
      const g = HUB.games.get(id); const r = accRow(id, g);
      if (!ready(g)) r.note = 'ไม่ได้อยู่ในเกม';
      else if (!HUB.isPremium(id, g)) r.note = 'ไม่มี Premium: ขายจากที่ยืนไม่ได้';
      else junkRows(g, r);
      return r;
    });
    return strip({ ok: true, title: '🪙 ขายขยะมอนให้ NPC', verb: 'ขาย', accounts: rows, emptyText: 'ไม่มีขยะมอนให้ขาย', footer: 'ราคา NPC ตามข้อมูลเกม (จำนวนอาจมากขึ้นระหว่างรอ: ขายไม่เกินจำนวนที่แสดง)' });
  },
  run: (p) => runEach(p, async (a) => {
    const r = await HUB.sellStacks(a.id, new Map(a.items.map((i) => [i.key, i.qty])));
    const want = a.items.length; const kinds = r.kinds != null ? r.kinds : r.ok ? want : 0;
    const st = r.ok && !r.error ? byCount(kinds, want) : r.n > 0 ? 'partial' : 'failed';
    return res(a.name, st, `${st === 'ok' ? '🪙' : st === 'partial' ? '⚠' : '✖'} ${a.name}: ${r.n ? `ขายขยะ ${r.n} ชิ้น ได้ ${G(r.gold)} G` : ''}${r.error ? `${r.n ? ' · หยุด: ' : ''}${r.error}` : ''}${st === 'partial' && !r.error ? ` · ขายได้ ${kinds}/${want} ชนิด` : ''}`);
  }),
};
// the whole bag run, shown first: junk -> NPC, a piece that sells -> the market, the rest -> salvaged
KINDS.clean = {
  async preview({ accounts }) {
    const bad = needAccounts(accounts); if (bad) return bad;
    const s = HUB.store.data.settings; let fee = 0;
    const rows = accounts.map((id) => {
      const g = HUB.games.get(id); const r = accRow(id, g);
      if (!ready(g)) { r.note = 'ไม่ได้อยู่ในเกม'; return r; }
      const premium = HUB.isPremium(id, g);
      if (premium && s.autoJunk !== false) { junkRows(g, r); for (const i of r.items) i.act = 'junk'; }
      if (premium && s.autoList !== false) {
        for (const x of HUB.listCandidates(g).slice(0, 5)) {
          const why = blockedWhy(g, x.id); if (why) { r.skip.push(why); continue; }
          r.items.push({ key: x.id, label: x.label, qty: x.qty || 1, price: Math.round(x.price), act: 'list' }); fee += HUB.listingFee(Math.round(x.price) * (x.qty || 1));
        }
      }
      if (s.autoSalvage !== false) {
        for (const x of HUB.salvageCandidates(g).slice(0, Math.max(1, Math.min(100, s.bagSalvageCap ?? 40)))) {
          const why = blockedWhy(g, x.id); if (why) r.skip.push(why); else r.items.push({ key: x.id, label: x.label, qty: 1, act: 'salvage' });
        }
      }
      if (!premium && !r.items.length) r.note = 'ไม่มี Premium: ขายขยะ/ลงตลาดจากที่ยืนไม่ได้ และไม่มีของให้แยกชิ้น';
      return r;
    });
    return strip({ ok: true, title: '🎒 จัดกระเป๋าตอนนี้ (ตรงที่ยืน ไม่เดินไปไหน)', verb: 'ทำตามรายการ', accounts: rows, fee, emptyText: 'ไม่มีขยะมอน/อุปกรณ์ที่ควรแยกชิ้นหรือลงตลาด',
      footer: 'ลงตลาดเฉพาะชิ้นที่ราคาตอนลงห่างจากที่แสดงไม่เกิน 5% · แยกชิ้นแล้วเอาคืนไม่ได้' });
  },
  run: (p) => runEach(p, async (a) => {
    const plan = { junk: new Map(), list: new Map(), salvage: new Set() };
    for (const i of a.items) if (i.act === 'junk') plan.junk.set(i.key, i.qty); else if (i.act === 'list') plan.list.set(i.key, i.price); else plan.salvage.add(i.key);
    const r = await HUB.bagRun(a.id, 'ยืนยัน', plan);
    const g = HUB.games.get(a.id);
    if (!r.ok) return res(a.name, 'failed', `✖ ${a.name}: ${r.error}`);
    const want = plan.junk.size + plan.list.size + plan.salvage.size; const got = (r.junkKinds ?? (r.junk ? plan.junk.size : 0)) + (r.listed || 0) + (r.salvaged || 0);
    const st = byCount(got, want);
    return res(a.name, st, `${st === 'ok' ? '✔' : '⚠'} ${a.name}: ${g && g.sysBag ? g.sysBag.why : 'เสร็จ'}${st !== 'ok' ? ` · ทำได้ ${got}/${want} รายการ` : ''}`);
  }),
};
// listings back into the bag: every listing of the accounts, or the ones named (the 🤖 panel's "ถอน")
KINDS.recall = {
  async preview({ accounts, listingIds }) {
    const bad = needAccounts(accounts); if (bad) return bad;
    const rows = [];
    for (const id of accounts) {
      const g = HUB.games.get(id); const r = accRow(id, g); rows.push(r);
      if (!g || !g.inGame || g.status !== 'online') { r.note = 'ไม่ได้อยู่ในเกม'; continue; }
      let list;
      if (listingIds) list = (g.myListings && g.myListings.list) || []; // the panel's rows, as the player saw them
      else { const m = await HUB.myListingsNow(id, g); if (!m.ok) { r.note = m.error; continue; } list = m.list; } // eslint-disable-line no-await-in-loop
      const want = listingIds ? new Set(listingIds.map(String)) : null;
      for (const x of list) if (!want || want.has(String(x.id))) r.items.push({ key: String(x.id), label: labelOf(x.itemId), qty: x.qty || 1, price: x.unit || (x.price && x.qty ? Math.round(x.price / x.qty) : x.price) || undefined });
      if (want && !r.items.length) r.note = 'ไม่พบประกาศนี้แล้ว (อาจขายไปแล้ว)';
    }
    return strip({ ok: true, title: '🏷 ถอนของจากตลาดกลับเข้ากระเป๋า', verb: 'ถอน', accounts: rows, emptyText: 'ไม่มีของวางขาย', footer: 'ค่าธรรมเนียมลงขายที่จ่ายไปแล้วไม่คืน' });
  },
  run: (p) => runEach(p, async (a) => {
    const g = HUB.games.get(a.id); if (!g || !g.inGame) return res(a.name, 'failed', `✖ ${a.name}: ไม่ได้อยู่ในเกม`);
    const r = await HUB.cancelListings(a.id, g, a.items.map((i) => i.key));
    const st = r.ok ? byCount(r.n, a.items.length) : 'failed';
    return res(a.name, st, `${st === 'ok' ? '✔' : st === 'partial' ? '⚠' : '✖'} ${a.name}: ถอนกลับกระเป๋าแล้ว ${r.n || 0}/${a.items.length} ชิ้น${r.error ? ` · ${r.error}` : ''}`);
  }),
};
KINDS.restart = {
  async preview() { return { ok: true, noItems: true, title: '♻ เปิดโปรแกรมใหม่', verb: 'เปิดใหม่', accounts: [], text: 'จะปิดโปรแกรมแล้วเปิดใหม่ บัญชีที่เปิดอยู่จะเปิดกลับมาเอง (~1 นาที)' }; },
  async run() { setTimeout(() => HUB.restartApp(), 2500); return res('', 'ok', '♻ กำลังเปิดโปรแกรมใหม่ · ประมาณ 1 นาทีลอง /status'); },
};
// the dashboard's own buttons, one account: salvage / NPC sell / ETC sell / market list / market take-down
const GAME_TH = { salvage: ['🔨 ย่อยของที่เลือก', 'ย่อย'], sell: ['🪙 ขายให้ NPC', 'ขาย'], sellNpc: ['🪙 ขายอุปกรณ์ให้ NPC', 'ขาย'], sellEtc: ['🪙 ขายของดรอป (ETC) ให้ NPC', 'ขาย'], marketList: ['🏷 ลงขายตลาดกลาง', 'ลงขาย'] };
KINDS.game = {
  async preview({ id, cmd, arg = {} }) {
    if (cmd === 'marketCancel') return KINDS.recall.preview({ accounts: [id], listingIds: [arg.listingId] });
    const bad = needAccounts([id]); if (bad) return bad;
    if (!GAME_TH[cmd]) return { ok: false, error: 'คำสั่งนี้ไม่ต้องยืนยัน' };
    const g = HUB.games.get(id); const r = accRow(id, g); let fee = 0;
    if (!ready(g)) r.note = 'ไม่ได้อยู่ในเกม';
    else if (cmd === 'sellEtc') junkRows(g, r);
    else {
      const want = cmd === 'salvage' ? (arg.itemIds || [arg.itemId]).map((k) => ({ itemId: k, qty: 1 }))
        : cmd === 'sellNpc' || (cmd === 'marketList' && arg.items) ? (arg.items || []) : [{ itemId: arg.itemId, qty: arg.qty, unitPrice: arg.unitPrice }];
      for (const w of want) {
        const k = String(w.itemId || ''); const have = g.adapter.inv.get(k) || 0;
        const why = blockedWhy(g, k);
        if (why) { r.skip.push(why); continue; }
        const qty = Math.max(1, Math.min(have, Math.floor(Number(w.qty) || 1)));
        const price = cmd === 'marketList' ? Math.floor(Number(w.unitPrice) || 0) : cmd === 'salvage' ? 0 : npcUnit(k);
        if (cmd === 'marketList') { if (price < 1) return { ok: false, error: 'ใส่ราคาก่อน' }; fee += HUB.listingFee(price * qty); }
        r.items.push({ key: k, label: labelOf(k), qty, price: price || undefined, act: cmd === 'marketList' ? 'list' : undefined });
      }
    }
    return strip({ ok: true, title: GAME_TH[cmd][0], verb: GAME_TH[cmd][1], accounts: [r], fee, emptyText: 'ไม่มีชิ้นที่ทำได้', footer: cmd === 'salvage' ? 'ย่อยแล้วเอาคืนไม่ได้' : '' });
  },
  async run(p, { id, cmd, arg = {} }) {
    if (cmd === 'marketCancel') return KINDS.recall.run(p);
    const g = HUB.games.get(id); const a = p.accounts[0];
    const items = a.items.filter((i) => stillOk(g, i.key));
    const skipped = a.items.length - items.length;
    if (!items.length) return res(a.name, 'failed', `✖ ${a.name}: ของที่เลือกเปลี่ยนไปแล้ว (ล็อก/หายไป) ไม่ได้ทำอะไร`);
    const part = (st) => (st === 'ok' && skipped ? 'partial' : st); // a piece left out because it changed = not everything shown was done
    let r;
    if (cmd === 'salvage') { const x = await salvageItems(id, items, 'กดย่อยในโปรแกรม'); return { ...x, status: part(x.status) }; }
    if (cmd === 'marketList') {
      const results = [];
      for (const i of items) {
        const r = await HUB.gameCommand(id, 'marketList', { itemId: i.key, qty: i.qty, unitPrice: i.price }); // eslint-disable-line no-await-in-loop
        if (r && r.ok && HUB.earn) HUB.earn(g, 'fee', HUB.listingFee(i.price * i.qty));
        results.push({ itemId: i.key, ...r });
      }
      const n = results.filter((x) => x.ok).length; const st = part(byCount(n, items.length));
      const err = n < items.length ? ((results.find((x) => !x.ok) || {}).error || 'ลงขายไม่สำเร็จ') : '';
      return res(a.name, st, `${st === 'ok' ? '🏷' : st === 'partial' ? '⚠' : '✖'} ${a.name}: ส่งลงขายแล้ว ${n}/${items.length} รายการ${skipped ? ` · ข้าม ${skipped} ที่เปลี่ยนไป` : ''}${err ? ` · ${err}` : ''}`, { results });
    }
    r = await HUB.gameCommand(id, 'sellNpc', { items: items.map((i) => ({ itemId: i.key, qty: Math.min(i.qty, g.adapter.inv.get(i.key) || 0) })) });
    if (!r || !r.ok) return res(a.name, 'failed', `✖ ${a.name}: ${(r && r.error) || 'ขายไม่สำเร็จ'}`);
    const n = r.n ?? items.length;
    const st = part(byCount(n, items.length));
    return res(a.name, st, `${st === 'ok' ? '✔' : '⚠'} ${a.name}: ${GAME_TH[cmd][1]}แล้ว ${n}/${items.length} รายการ${skipped ? ` · ข้าม ${skipped} ที่เปลี่ยนไป` : ''}`);
  },
};
// the dashboard's "every account" buttons
KINDS.gameAll = {
  async preview({ cmd, arg = {} }) {
    const ids = HUB.openGames().filter(([, g]) => g.inGame && !g.demo).map(([id]) => id);
    if (!ids.length) return { ok: false, error: 'ไม่มีบัญชีในเกม' };
    if (cmd === 'sellEtc') return KINDS.junk.preview({ accounts: ids });
    if (cmd !== 'salvageAll') return { ok: false, error: 'คำสั่งนี้ไม่ต้องยืนยัน' };
    const rows = [];
    for (const id of ids) {
      const g = HUB.games.get(id); const r = accRow(id, g); rows.push(r);
      const plan = await HUB.salvagePlan(id, arg.rarities); // eslint-disable-line no-await-in-loop
      for (const k of plan.ok) { const why = blockedWhy(g, k); if (why) r.skip.push(why); else r.items.push({ key: k, label: labelOf(k), qty: 1 }); }
      if (plan.kept) r.skip.push(...Array(plan.kept).fill('ขายได้จริง / รอราคา'));
    }
    return strip({ ok: true, title: `🔨 ย่อยของทุกบัญชี (${(arg.rarities || []).join(' + ')})`, verb: 'ย่อย', accounts: rows, emptyText: 'ไม่มีอุปกรณ์ที่ควรย่อย', footer: 'กฎเดียวกับระบบกระเป๋า: ไม่ย่อยของล็อก ของมีของติด และของที่ขายได้จริง · ย่อยแล้วเอาคืนไม่ได้' });
  },
  run: (p, { cmd }) => (cmd === 'sellEtc' ? KINDS.junk.run(p) : runEach(p, (a) => salvageItems(a.id, a.items, 'กดย่อยทุกบัญชี', true))),
};
HUB.approvalKinds = KINDS;
HUB.approvalReset = () => { waiting.clear(); byChannel.clear(); }; // the tests
