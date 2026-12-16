const HUB = require('../core/hub');
const MARKS = require('../item-marks');
const { rarityOf, marketQuote } = require('../game-adapter');

// ---------- the price checker: one piece, read part by part, priced from the market's own data ----------
// What the market really knows (game code, build 20261212 + live 16 Dec):
//   * sales history (marketGuide / the board) is kept per KIND + GRADE only ("boots_t12|magic"): an Inscription, a Region Set, the affix
//     rows, a refine are NOT in it. A boots_t12 Magic with Breakthrough and a plain one share one history.
//   * listings carry the FULL id, and the market search finds them by an Inscription / Set name (marketQuery q + mark, sort 'asc' =
//     cheapest first). So for a mark, all there is are the ASKS of the pieces with the same mark - never proof that one sold.
// So a report gives each number with what it is: a real sale of the kind, or what sellers ask for the same Inscription / Set.

const RAR_TH = { normal: 'Normal', magic: 'Magic', rare: 'Rare', epic: 'Epic' };
const G = (n) => Math.round(n || 0).toLocaleString('en-US');
const median = (a) => { if (!a.length) return 0; const b = [...a].sort((x, y) => x - y); const h = b.length >> 1; return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2; };

// every part of an item id (grammar from the game's parser): base[~q][*][$][&N][@sign][!set][%pact][^ins][=wear][+refine]|affixes|...#uuid
HUB.describeItem = function describeItem(itemId) {
  const id = String(itemId).replace(/^cash:/, '');
  const core = id.split('#')[0]; const parts = core.split('|'); const head = parts[0];
  const base = head.split(/[~*$&@!%^=+]/)[0];
  const num = (re) => { const m = re.exec(head); return m ? Number(m[1]) : 0; };
  const set = (/!(set_[a-z_]+)/.exec(head) || [])[1] || '';
  const ins = (/\^(ins_[a-z_]+)/.exec(head) || [])[1] || '';
  const rows = (parts[1] || '').split(',').filter((r) => /^[a-z_]+:\d+:\d+$/.test(r)).map((r) => { const [k, t, v] = r.split(':'); return { key: k, name: MARKS.affix[k] || k, tier: +t, value: +v }; });
  const refineM = head.match(/\+(\d+)/g); const refine = refineM ? +refineM[refineM.length - 1].slice(1) : 0;
  const d = {
    id: itemId, base, name: HUB.pretty ? HUB.pretty(base) : base, gear: id.includes('#') || rows.length > 0,
    grade: rarityOf(itemId), tier: +((/_t(\d+)/.exec(base) || [])[1] || (/_r(\d+)/.exec(base) || [])[1] || 0),
    quality: num(/~(\d)/), masterwork: /\*/.test(head), star: /\$/.test(head), seal: num(/&(\d+)/), sign: /@/.test(head),
    set, setName: set ? (MARKS.sets[set] || {}).name || set : '', setRegion: set ? (MARKS.sets[set] || {}).region || '' : '',
    pact: /%/.test(head), ins, insName: ins ? (MARKS.ins[ins] || {}).name || ins : '', insJob: ins ? (MARKS.ins[ins] || {}).job || '' : '',
    refine, tide: /_tide\b|_tide_/.test(base), rows,
  };
  d.invested = d.refine >= 7 || d.seal > 0 || d.star || d.masterwork || d.pact;
  d.kind = `${base}|${d.grade}`;
  return d;
};
// the parts in Thai, one line each
HUB.describeText = function describeText(d) {
  const L = [`${d.name} · ${RAR_TH[d.grade] || d.grade}${d.tier ? ` · Tier ${d.tier}` : ''}`];
  if (d.insName) L.push(`📜 Inscription: ${d.insName}${d.insJob ? ` (${d.insJob})` : ''}`);
  if (d.setName) L.push(`🧩 Region Set: ${d.setName}`);
  const extra = [d.refine && `ตีบวก +${d.refine}`, d.seal && `ผนึกวิญญาณ ${d.seal}`, d.star && 'Binder Star', d.masterwork && 'Masterwork', d.pact && 'Pact', d.quality && (d.quality === 2 ? 'Pristine' : 'Fine'), d.sign && 'ลายเซ็นช่าง', d.tide && 'Tidebound'].filter(Boolean);
  if (extra.length) L.push(`✨ ${extra.join(' · ')}`);
  if (d.rows.length) L.push(`Affix: ${d.rows.map((r) => `${r.name} T${r.tier} (${r.value})`).join(' · ')}`);
  return L;
};

// one online account to ask the market through
function asker(prefer) {
  const ok = (g) => g && g.inGame && !g.demo && g.status === 'online';
  if (prefer != null && ok(HUB.games.get(prefer))) return [prefer, HUB.games.get(prefer)];
  for (const [id, g] of HUB.games) if (ok(g)) return [id, g];
  return [null, null];
}
async function waitFor(fn, ms = 5000) { for (let t = 0; t < ms; t += 200) { const v = fn(); if (v) return v; await HUB.sleep(200); } return fn(); } // eslint-disable-line no-await-in-loop
// the market search (the game's own marketQuery), cheapest first; up to `pages` pages. The market's answers carry no tag of the ask
// (live 16 Dec: the first "Last Word" page that came back was another query's - 9,279 listings, 2 with Last Word - and the 100 cheapest
// were missed): only an answer for the asked page whose listings mostly carry the mark counts; else asked again (twice).
async function search(id, g, filter, pages = 2, tag = '') {
  const out = []; let total = 0;
  const fits = (r, off) => r.off === off && (!tag || !(r.listings || []).length || (r.listings || []).filter((l) => String(l.itemId).includes(tag)).length >= (r.listings || []).length * 0.5);
  for (let p = 0; p < pages; p++) {
    const off = out.length; let r = null;
    for (let tryN = 0; tryN < 3 && !r; tryN++) {
      const t0 = Date.now();
      await HUB.sendInput(id, { ...HUB.MARKET_FILTER, ...filter, type: 'marketQuery', sort: 'asc', off }); // eslint-disable-line no-await-in-loop
      r = await waitFor(() => (g.adapter.marketAnswers || []).find((a) => a.at >= t0 && fits(a, off)) || null, 4000); // eslint-disable-line no-await-in-loop
    }
    if (!r) return { listings: out, total, partial: true };
    total = r.total || 0; const got = r.listings || []; out.push(...got);
    if (!got.length || out.length >= total) break;
    await HUB.sleep(400); // eslint-disable-line no-await-in-loop
  }
  return { listings: out, total };
}
// asks for one mark: every listing with it, and the "clean" ones (not refined +7 / sealed / starred: a +15 Starred piece asks for the work)
function askStats(listings, want) {
  const rows = listings.filter((l) => want(String(l.itemId))).map((l) => ({ itemId: String(l.itemId), unit: Math.ceil((l.price || 0) / Math.max(1, l.qty || 1)), at: l.at, d: HUB.describeItem(l.itemId) }));
  const clean = rows.filter((r) => !r.d.invested);
  const st = (a) => ({ n: a.length, low: a.length ? Math.min(...a.map((r) => r.unit)) : 0, mid: Math.round(median(a.map((r) => r.unit))) });
  return { all: st(rows), clean: st(clean), sample: rows.slice(0, 6).map((r) => ({ itemId: r.itemId, unit: r.unit, label: `${r.d.name} ${RAR_TH[r.d.grade] || ''}${r.d.refine ? ' +' + r.d.refine : ''}${r.d.star ? ' ★' : ''}${r.d.setName ? ' · ' + r.d.setName : ''}` })) };
}

// the whole check of one piece: its parts, the kind's real sales, the asks for its Inscription / Set
HUB.priceCheck = async function priceCheck(itemId, opt = {}) {
  const d = HUB.describeItem(itemId);
  const [id, g] = asker(opt.acc);
  if (!g) return { ok: false, error: 'ไม่มีบัญชีออนไลน์ให้ถามตลาด', d, text: HUB.describeText(d) };
  const r = { ok: true, d, at: Date.now() };
  // 1) the kind + grade: real sales (marketItem + marketGuide), fresh
  const t0 = Date.now();
  await HUB.requestPrice(id, itemId, true);
  const p = await waitFor(() => { const x = g.data.itemPrices.get(itemId); return x && x.at >= t0 && x.q && (x.q.src === 'sales' || !d.gear) ? x : null; }, 6000) || g.data.itemPrices.get(itemId);
  r.kind = p && p.q ? { ...p.q } : null;
  // the same kind on the board with the same marks (its listings carry full ids)
  const view = g.adapter.marketViews && (g.adapter.marketViews.get(d.kind) || [...g.adapter.marketViews.values()].find((v) => v.itemId && HUB.describeItem(v.itemId).kind === d.kind && v.at >= t0));
  if (view && Array.isArray(view.listings)) {
    r.sameKind = askStats(view.listings, (x) => { const o = HUB.describeItem(x); return o.ins === d.ins && o.set === d.set; });
  }
  // 2) the Inscription: every listing with it, whatever the kind
  if (d.ins) { const s = await search(id, g, { q: d.insName, mark: 'ins' }, 3, `^${d.ins}`); r.ins = { ...askStats(s.listings, (x) => x.includes(`^${d.ins}`)), searched: s.listings.length, total: s.total, partial: !!s.partial }; }
  // 3) the Region Set
  if (d.set) { const s = await search(id, g, { q: d.setName, mark: 'set' }, 3, `!${d.set}`); r.set = { ...askStats(s.listings, (x) => x.includes(`!${d.set}`)), searched: s.listings.length, total: s.total, partial: !!s.partial }; }
  r.text = HUB.priceCheckText(r);
  return r;
};

// the verdict, plain: what sold for real, what is only asked, and what the program does with the piece
HUB.priceCheckText = function priceCheckText(r) {
  const d = r.d; const L = HUB.describeText(d); const k = r.kind;
  L.push('');
  if (k && k.fair) L.push(`💰 ${d.name} ${RAR_TH[d.grade] || ''} (ทุกชิ้นของชนิด+เกรดนี้) ขายจริง ${k.sold14} ครั้งใน 14 วัน · ราคากลาง ${G(k.fair)} G${k.outliers ? ` (ตัดราคาผิดปกติ ${k.outliers} ครั้ง)` : ''}${k.sellable ? ` · ตั้งขายที่ขายออกได้ ~${G(k.ask)} G` : ` · ${k.why}`}`);
  else L.push(`💰 ${d.name} ${RAR_TH[d.grade] || ''}: ${k ? k.why || 'ไม่มีการขายจริง' : 'ตลาดไม่ตอบ'}`);
  if (r.sameKind && r.sameKind.all.n && (d.ins || d.set)) L.push(`   ชนิดเดียวกัน + ${d.insName || d.setName} เดียวกัน: ประกาศ ${r.sameKind.all.n} ชิ้น ถูกสุด ${G(r.sameKind.all.low)} G`);
  const markLine = (label, s) => {
    if (!s || !s.all.n) return `${label}: ไม่มีใครประกาศขายตอนนี้ (ค้น ${s ? s.searched : 0} ประกาศ)`;
    const part = (s.partial ? ' (⚠ ตลาดตอบไม่ครบ ลองเช็คใหม่)' : '') + (s.total > s.searched ? ` (ดู ${G(s.searched)} ประกาศที่ถูกที่สุดจาก ${G(s.total)}: ค่ากลางจริงสูงกว่านี้)` : '');
    return `${label}: ประกาศขาย ${s.all.n} ชิ้น${part} · ถูกสุด ${G(s.all.low)} · กลาง ${G(s.all.mid)} G` + (s.clean.n && s.clean.n !== s.all.n ? ` · ไม่ตีบวก/ไม่ Star: ${s.clean.n} ชิ้น ถูกสุด ${G(s.clean.low)} G` : s.clean.n ? '' : ' · ทุกชิ้นตีบวก/ใส่ Star แล้ว (แพงเพราะงานที่ลงไป)');
  };
  if (d.ins) L.push(`📜 ${markLine(d.insName, r.ins)}`);
  if (d.set) L.push(`🧩 ${markLine(d.setName, r.set)}`);
  if (d.ins || d.set) L.push('⚠ ราคา Inscription / Set เป็น "ราคาตั้ง" ของคนขาย: เกมเก็บประวัติขายจริงแยกแค่ชนิด+เกรด ไม่แยก Inscription/Set');
  // what the program does with it
  const mark = d.ins || d.set || d.quality || d.sign || d.tide || d.invested;
  const ref = (k && k.fair) || 0; const askLow = Math.max((r.ins && r.ins.clean.low) || 0, (r.set && r.set.clean.low) || 0);
  if (mark) L.push(`🛡 โปรแกรมไม่ย่อย ไม่ลงขาย ชิ้นนี้เอง (มี${d.insName ? ' Inscription' : ''}${d.setName ? ' Set' : ''}${d.invested ? ' งานที่ลงไป' : ''}${!d.ins && !d.set && !d.invested ? 'เครื่องหมายพิเศษ' : ''})${askLow && ref && askLow >= ref * 3 ? ` · ชิ้นแบบเดียวกันตั้งขาย ≥ ${G(askLow)} G สูงกว่าราคาชนิดนี้ ${Math.floor(askLow / ref)} เท่า: น่าจะมีค่าจาก ${d.insName || d.setName}` : ''}`);
  else if (k && k.sellable && k.ask >= (HUB.store.data.settings.listMin ?? 100000)) L.push(`🏷 ขายออกจริงพอ: โปรแกรมจะลงตลาด ~${G(k.ask)} G (ครั้งเดียว ขายไม่ออกใน 24 ชม. → ย่อย)`);
  else if (k && k.fair >= (HUB.store.data.settings.listMin ?? 100000)) L.push('📦 มีค่าแต่ตอนนี้ขายไม่ออก: โปรแกรมเก็บไว้ก่อน');
  else L.push('🔨 ราคาขายจริงต่ำ: โปรแกรมจะย่อย (Gold + ลุ้น Essence)');
  return L;
};

// gear in every account's bag, for picking (locked ones too: checking a price touches nothing)
HUB.priceBag = function priceBag() {
  const out = [];
  for (const [acc, g] of HUB.games) {
    if (!g.adapter || !g.adapter.inv) continue;
    const name = (HUB.account(acc) || {}).name || `บัญชี ${acc}`;
    for (const [itemId] of g.adapter.inv) {
      if (!String(itemId).includes('#')) continue;
      const d = HUB.describeItem(itemId);
      out.push({ acc, accName: name, itemId, label: `${d.name} ${RAR_TH[d.grade] || ''}${d.refine ? ' +' + d.refine : ''}`, marks: [d.insName, d.setName, d.star && '★', d.seal && `&${d.seal}`].filter(Boolean).join(' · '), locked: g.adapter.locks.has(itemId) });
    }
  }
  return out.sort((a, b) => (b.marks ? 1 : 0) - (a.marks ? 1 : 0) || a.label.localeCompare(b.label));
};

// an Inscription / Region Set by name (no piece needed): every listing with it, cheapest first, by kind - "how much is Breakthrough?"
HUB.findMark = function findMark(text) {
  const q = String(text || '').trim().toLowerCase().replace(/^(ins_|set_)/, ''); if (q.length < 3) return null;
  for (const [k, v] of Object.entries(MARKS.ins)) if (v.name.toLowerCase() === q || k === `ins_${q.replace(/\s+/g, '_')}`) return { kind: 'ins', id: k, name: v.name };
  for (const [k, v] of Object.entries(MARKS.sets)) if (v.name.toLowerCase() === q || k === `set_${q.replace(/\s+/g, '_')}`) return { kind: 'set', id: k, name: v.name };
  for (const [k, v] of Object.entries(MARKS.ins)) if (v.name.toLowerCase().includes(q)) return { kind: 'ins', id: k, name: v.name };
  for (const [k, v] of Object.entries(MARKS.sets)) if (v.name.toLowerCase().includes(q)) return { kind: 'set', id: k, name: v.name };
  return null;
};
HUB.priceMark = async function priceMark(text, opt = {}) {
  const m = HUB.findMark(text); if (!m) return { ok: false, error: `ไม่รู้จัก Inscription / Set ชื่อ "${text}"`, text: [] };
  const [id, g] = asker(opt.acc); if (!g) return { ok: false, error: 'ไม่มีบัญชีออนไลน์ให้ถามตลาด', text: [] };
  const tag = m.kind === 'ins' ? `^${m.id}` : `!${m.id}`;
  const s = await search(id, g, { q: m.name, mark: m.kind }, 3, tag);
  const st = askStats(s.listings, (x) => x.includes(tag));
  // by kind + grade, the clean ones (no +7 / seal / Star): what the same item asks with and (the kind's real sales) without the mark
  const by = new Map();
  for (const l of s.listings) {
    if (!String(l.itemId).includes(tag)) continue;
    const d = HUB.describeItem(l.itemId); if (d.invested) continue;
    const unit = Math.ceil((l.price || 0) / Math.max(1, l.qty || 1));
    const e = by.get(d.kind) || { kind: d.kind, label: `${d.name} ${RAR_TH[d.grade] || ''}`, n: 0, low: Infinity }; e.n++; e.low = Math.min(e.low, unit); by.set(d.kind, e);
  }
  const kinds = [...by.values()].sort((a, b) => a.low - b.low).slice(0, 8);
  const L = [`${m.kind === 'ins' ? '📜 Inscription' : '🧩 Region Set'}: ${m.name}${m.kind === 'ins' && MARKS.ins[m.id].job ? ` (${MARKS.ins[m.id].job})` : ''}`];
  const part = (s.partial ? ' (⚠ ตลาดตอบไม่ครบ ลองเช็คใหม่)' : '') + (s.total > s.listings.length ? ` (ดู ${G(s.listings.length)} ประกาศที่ถูกที่สุดจาก ${G(s.total)})` : '');
  if (!st.all.n) L.push(`ไม่มีใครประกาศขายตอนนี้${part}`);
  else {
    L.push(`ประกาศขาย ${st.all.n} ชิ้น${part} · ถูกสุด ${G(st.all.low)} · กลาง ${G(st.all.mid)} G`);
    L.push(st.clean.n ? `ไม่ตีบวก/ไม่ Star: ${st.clean.n} ชิ้น · ถูกสุด ${G(st.clean.low)} · กลาง ${G(st.clean.mid)} G` : 'ทุกชิ้นที่ประกาศตีบวก/ใส่ Star แล้ว (แพงเพราะงานที่ลงไปด้วย)');
    if (kinds.length) L.push('ถูกสุดแยกชนิด (ไม่ตีบวก/ไม่ Star):', ...kinds.map((k) => `· ${k.label}: ${G(k.low)} G (${k.n} ประกาศ)`));
  }
  const top = s.listings.filter((l) => String(l.itemId).includes(tag)).map((l) => ({ l, u: Math.ceil((l.price || 0) / Math.max(1, l.qty || 1)) })).sort((a, b) => b.u - a.u).slice(0, 3);
  if (top.length) { L.push('แพงสุดที่ประกาศ:', ...top.map(({ l, u }) => { const d = HUB.describeItem(l.itemId); return `· ${d.name} ${RAR_TH[d.grade] || ''}${d.refine ? ' +' + d.refine : ''}${d.star ? ' ★' : ''}: ${G(u)} G`; })); }
  L.push('⚠ ทั้งหมดเป็น "ราคาตั้ง" ของคนขาย: เกมเก็บราคาขายจริงแยกแค่ชนิด+เกรด ไม่แยก Inscription / Set');
  return { ok: true, mark: m, all: st.all, clean: st.clean, kinds, text: L };
};
