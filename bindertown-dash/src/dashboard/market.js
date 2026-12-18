// real-time market watch.
// Loaded before dashboard.js: only declarations here; they run when dashboard.js calls them.

let mwTimer = null;

function spark(points) {
  // lowest listing over time (falls back to last sale), as a small line
  const ys = points.map((p) => p[1] || p[2]).filter((v) => v > 0);
  if (ys.length < 2) return el('span', { class: 'hint' }, ys.length ? '·' : '');
  const W = 110; const H = 26; const mn = Math.min(...ys); const mx = Math.max(...ys); const span = mx - mn || 1;
  const pts = ys.map((v, i) => `${(i / (ys.length - 1) * (W - 2) + 1).toFixed(1)},${(H - 2 - (v - mn) / span * (H - 4)).toFixed(1)}`).join(' ');
  const up = ys[ys.length - 1] >= ys[0];
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('class', 'spark');
  const pl = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
  pl.setAttribute('points', pts); pl.setAttribute('fill', 'none'); pl.setAttribute('stroke', up ? '#3ccf91' : '#ff6b81'); pl.setAttribute('stroke-width', '1.8');
  svg.append(pl); return svg;
}

// list a watched item for sale from whichever account holds it (one piece / one stack per press)
function sellCell(w, v, list) {
  if (!list.length) return el('span', { class: 'hint' }, '-');
  const total = list.reduce((t, x) => t + x.qty, 0);
  const pick = list[0];
  // the quote's ask (median of the real sales, 1% under a cheaper realistic listing) - the price the bag run would list at
  const suggest = v && v.ask ? v.ask : v && v.last && v.low ? Math.min(v.last, v.low) : v ? v.low || v.last || 0 : 0;
  const price = el('input', { type: 'number', min: '1', value: suggest ? String(suggest) : '', placeholder: 'ราคา/ชิ้น', style: 'width:96px' });
  const qty = el('input', { type: 'number', min: '1', max: String(pick.qty), value: String(pick.qty), style: 'width:56px', title: 'จำนวน (ของซ้อนได้)' });
  const res = el('small', {});
  const go = el('button', { class: 'tiny', onclick: async () => {
    const unit = Math.floor(+price.value || 0); const n = Math.max(1, Math.min(pick.qty, Math.floor(+qty.value || 1)));
    if (unit < 1) { res.textContent = ' ใส่ราคาก่อน'; return; }
    go.disabled = true; res.textContent = ' รอยืนยัน…';
    const r = await approve('game', { id: pick.acc, cmd: 'marketList', arg: { itemId: pick.itemId, qty: n, unitPrice: unit } }); // the piece, price and fee first
    res.textContent = r && r.ok ? ' ✔ ส่งลงขายแล้ว (ขึ้นตลาดใน ~5 นาที)' : ` ✖ ${(r && r.error) || 'ไม่สำเร็จ'}`;
    go.disabled = false;
  } }, 'ขาย');
  return el('div', { class: 'mw-sell' }, el('div', { class: 'hint' }, `${num(total)} ชิ้น · ${[...new Set(list.map((x) => x.name))].join(', ')}`), price, pick.itemId.includes('#') ? null : qty, go, res);
}

async function openMarketWatch() {
  const q = el('input', { type: 'text', placeholder: 'ค้นชื่อไอเทม (ไทย/อังกฤษ) เช่น ไฮโพชั่น, robe_t10, sky_sentinel', style: 'width:440px;max-width:60vw' });
  const grade = el('select', {}, ...[['normal', 'Normal'], ['magic', 'Magic'], ['rare', 'Rare'], ['epic', 'Epic'], ['stack', 'ของซ้อนได้ / การ์ด']].map(([v, l]) => el('option', { value: v }, l)));
  const found = el('div', { class: 'mw-found' });
  const checkOut = el('div', { class: 'mw-check' });
  const table = el('div', {});
  const every = el('input', { type: 'number', min: '1', max: '60', style: 'width:52px' });
  const status = el('small', { class: 'hint' });
  const G = (n) => (n ? num(Math.round(n)) : '-');
  const add = async (it) => { const r = await dash.invoke('mw-add', { id: it.id, name: it.name, grade: grade.value === 'stack' ? 'normal' : grade.value, gear: grade.value !== 'stack' }); if (r && !r.ok && r.error) showBanner(r.error); load(); };
  const check = async (it) => {
    checkOut.replaceChildren(el('p', { class: 'hint' }, `กำลังเช็คราคา ${it.name}…`));
    const r = await dash.invoke('mw-check', { id: it.id, grade: grade.value === 'stack' ? 'normal' : grade.value, gear: grade.value !== 'stack' });
    checkOut.replaceChildren(r && r.ok
      ? el('div', { class: 'lab-row' }, el('b', {}, it.name + ' '), el('span', { class: 'chip' }, `${r.key || ''}`), el('span', { class: 'chip' }, `ถูกสุดตอนนี้ ${r.basis === 'listed' ? G(r.price) : '-'}`), el('span', { class: 'chip' }, `ขายล่าสุด ${G(r.last)}`), el('span', { class: 'chip' }, `วางขาย ${num(r.stock || 0)}`), el('span', { class: 'chip' }, `ขาย 7 วัน ${num(r.vol7 || 0)}`), el('button', { class: 'tiny', onclick: () => add(it) }, '+ ติดตาม'))
      : el('p', {}, '✖ ' + ((r && r.error) || 'เช็คไม่ได้')));
  };
  let tq = null;
  q.addEventListener('input', () => { clearTimeout(tq); tq = setTimeout(async () => {
    const list = await dash.invoke('mw-search', q.value);
    found.replaceChildren(...list.map((it) => el('span', { class: 'chip mw-item' }, it.name, el('small', { class: 'hint' }, ' ' + it.id), el('button', { class: 'tiny', onclick: () => check(it) }, 'เช็คราคา'), el('button', { class: 'tiny', onclick: () => add(it) }, '+ ติดตาม'))));
  }, 250); });
  // quick add from the selected character's bag (gear keeps its grade)
  const bagGear = tradableGear().slice(0, 12);
  const fromBag = bagGear.length ? el('div', { class: 'lab-row' }, el('small', { class: 'hint' }, 'จากกระเป๋า: '), ...bagGear.map((g) => el('button', { class: 'tiny', onclick: async () => { const r = await dash.invoke('mw-add', { id: g.id, name: g.name, grade: g.rarity || 'normal', gear: true }); if (r && !r.ok && r.error) showBanner(r.error); load(); } }, `${g.name} (${(RARITIES.find((x) => x[0] === (g.rarity || 'normal')) || RARITIES[0])[1]})`))) : null;
  const load = async () => {
    const d = await dash.invoke('mw-list');
    let holders = {}; try { holders = await dash.invoke('mw-holders'); } catch { /* none */ }
    if (document.activeElement !== every) every.value = String(d.every);
    status.textContent = d.online ? `อัปเดตทุก ${d.every} นาที ทีละรายการ ผ่านบัญชีที่ออนไลน์` : '⚠ ไม่มีบัญชีออนไลน์ ราคาจะไม่อัปเดตจนกว่าจะเปิดเกมอย่างน้อย 1 บัญชี';
    if (!d.watch.length) { table.replaceChildren(el('p', { class: 'hint' }, 'ยังไม่ได้ติดตามอะไร · ค้นชื่อไอเทมด้านบนแล้วกด "+ ติดตาม"')); return; }
    const active = document.activeElement && document.activeElement.closest && document.activeElement.closest('.mw-table');
    if (active) return; // don't rebuild while typing a price
    table.replaceChildren(el('table', { class: 'lab-maps mw-table' },
      el('tr', {}, ...['ไอเทม', 'ถูกสุดตอนนี้', 'เปลี่ยน', 'ขายล่าสุด', 'วางขาย', 'ขาย 7 วัน', 'กราฟ', 'เตือนเมื่อ ≤', 'เตือนเมื่อ ≥', 'ในกระเป๋า', 'อัปเดต', ''].map((h) => el('th', {}, h))),
      ...d.watch.map((w) => {
        const k = w.key || w.itemId; const v = d.live[k]; const h = d.hist[k] || [];
        const prev = h.length > 1 ? h[h.length - 2] : null;
        const nowP = v ? (v.low || v.last) : 0; const prevP = prev ? (prev[1] || prev[2]) : 0;
        const ch = nowP && prevP ? (nowP / prevP - 1) * 100 : null;
        const below = el('input', { type: 'number', min: '0', value: w.below ? String(w.below) : '', placeholder: '-', style: 'width:96px' });
        const above = el('input', { type: 'number', min: '0', value: w.above ? String(w.above) : '', placeholder: '-', style: 'width:96px' });
        below.addEventListener('change', () => dash.invoke('mw-set', w.itemId, { below: +below.value || 0 }));
        above.addEventListener('change', () => dash.invoke('mw-set', w.itemId, { above: +above.value || 0 }));
        const ago = v ? Math.round((Date.now() - v.at) / 1000) : null;
        return el('tr', {},
          el('td', {}, w.name, el('div', { class: 'hint' }, k)),
          el('td', { class: 'gold' }, v ? (v.low ? G(v.low) : 'ไม่มีคนวางขาย') : '…'),
          el('td', { class: ch == null ? '' : ch > 0 ? 'pos' : ch < 0 ? 'neg' : '' }, ch == null ? '-' : `${ch > 0 ? '▲' : ch < 0 ? '▼' : '='} ${Math.abs(ch).toFixed(1)}%`),
          el('td', {}, v ? G(v.last) : '…', v && v.fair ? el('div', { class: 'hint', title: 'ราคากลางจากการขายจริง 14 วัน (ตัดราคาผิดปกติออก)' }, `กลาง ${G(v.fair)}${v.sellable ? '' : ' · ขายช้า'}`) : null), el('td', {}, v ? num(v.stock) : '…'), el('td', {}, v ? num(v.vol7) : '…'),
          el('td', {}, spark(h.slice(-60))), el('td', {}, below), el('td', {}, above),
          el('td', {}, sellCell(w, v, holders[w.itemId] || [])),
          el('td', { class: 'hint' }, ago == null ? 'รอ' : ago < 60 ? `${ago} วิ` : `${Math.round(ago / 60)} นาที`),
          el('td', {}, el('button', { class: 'tiny', title: 'อัปเดตตอนนี้', onclick: () => { dash.invoke('mw-now', w.itemId); } }, '⟳'), el('button', { class: 'tiny', title: 'เลิกติดตาม', onclick: async () => { await dash.invoke('mw-remove', w.itemId); load(); } }, '✕')));
      })));
  };
  every.addEventListener('change', async () => { await dash.invoke('mw-every', +every.value || 2); load(); });
  openPanel('market', 'ตลาดกลางเรียลไทม์', [
    el('div', { class: 'lab-row' }, q, el('small', { class: 'hint' }, ' เกรด '), grade),
    found, checkOut, fromBag,
    el('div', { class: 'lab-row' }, el('small', {}, 'อัปเดตทุก '), every, el('small', {}, ' นาที · '), status),
    table,
    el('p', { class: 'hint' }, 'ราคาตามชนิด + เกรด เหมือนตารางตลาดในเกม · ถูกสุดตอนนี้ = ประกาศที่ถูกที่สุด · ขายล่าสุด = ราคาที่ขายได้จริงครั้งล่าสุด · แจ้งเตือนผ่าน Windows และ Telegram (ถ้าเปิดไว้) เมื่อราคาข้ามเส้นที่ตั้ง'),
  ]);
  load();
  clearInterval(mwTimer);
  mwTimer = setInterval(() => { if (!document.querySelector('.mw-table, .mw-found')) { clearInterval(mwTimer); return; } if (panelOn('market')) load(); }, 3000);
}

// the price checker: every account's gear (locked too: looking touches nothing), one piece read part by part and priced
async function openPriceCheck() {
  const q = el('input', { type: 'text', placeholder: 'กรอง: ชื่อ, Inscription, Set เช่น breakthrough, tinker, boots', style: 'width:420px;max-width:60vw' });
  const onlyMarked = el('input', { type: 'checkbox', checked: true });
  const list = el('div', { class: 'pc-list' }); const out = el('div', { class: 'pc-out' });
  let bag = [];
  const draw = () => {
    const f = q.value.trim().toLowerCase();
    const rows = bag.filter((x) => (!onlyMarked.checked || x.marks || f) && (!f || `${x.label} ${x.marks} ${x.itemId}`.toLowerCase().includes(f))).slice(0, 80);
    markBtn(f);
    list.replaceChildren(rows.length ? el('div', { class: 'lab-row' }, ...rows.map((x) => el('button', { class: 'tiny', title: x.itemId, onclick: () => check(x) },
      `${x.label}${x.marks ? ` [${x.marks}]` : ''}${x.locked ? ' 🔒' : ''} · ${x.accName}`))) : el('p', { class: 'hint' }, bag.length ? 'ไม่มีชิ้นที่ตรง' : 'ไม่มีอุปกรณ์ในกระเป๋า (หรือยังไม่มีบัญชีเข้าเกม)'));
  };
  const check = async (x) => {
    out.replaceChildren(el('p', { class: 'hint' }, `กำลังเช็ค ${x.label}… (ถามตลาด: ราคาขายจริง + ค้นประกาศที่มี Inscription / Set เดียวกัน ราว 5-15 วินาที)`));
    const r = await dash.invoke('price-check', x.itemId, x.acc);
    out.replaceChildren(el('div', { class: 'pc-report' }, el('div', { class: 'hint' }, x.itemId),
      ...((r && r.text) || []).map((line) => (line ? el('div', {}, line) : el('br'))),
      r && !r.ok ? el('p', {}, '✖ ' + (r.error || 'เช็คไม่ได้')) : null,
      ...(r && r.ins && r.ins.sample && r.ins.sample.length ? [el('div', { class: 'hint' }, 'ประกาศที่มี Inscription เดียวกัน (ถูก → แพง):'), ...r.ins.sample.map((s) => el('div', { class: 'hint' }, `· ${s.label} — ${num(s.unit)} G`))] : []),
      ...(r && r.set && r.set.sample && r.set.sample.length ? [el('div', { class: 'hint' }, 'ประกาศที่มี Set เดียวกัน (ถูก → แพง):'), ...r.set.sample.map((s) => el('div', { class: 'hint' }, `· ${s.label} — ${num(s.unit)} G`))] : [])));
  };
  // a name of an Inscription / Region Set: its asks on the market, no piece needed
  const markRow = el('div', { class: 'lab-row' }); let markT = null;
  const markBtn = (f) => { clearTimeout(markT); markT = setTimeout(async () => {
    const m = f.length >= 3 ? await dash.invoke('price-find-mark', f) : null;
    markRow.replaceChildren(m ? el('button', { class: 'tiny', onclick: async () => {
      out.replaceChildren(el('p', { class: 'hint' }, `กำลังค้นตลาด ${m.name}…`));
      const r = await dash.invoke('price-mark', m.name);
      out.replaceChildren(el('div', { class: 'pc-report' }, ...((r && r.text) || []).map((line) => el('div', {}, line)), r && !r.ok ? el('p', {}, '✖ ' + (r.error || 'ค้นไม่ได้')) : null));
    } }, `🔎 ค้นตลาด: ${m.kind === 'ins' ? 'Inscription' : 'Set'} ${m.name}`) : '');
  }, 250); };
  q.addEventListener('input', draw); onlyMarked.addEventListener('change', draw);
  openPanel('price', 'เช็คราคาละเอียด', [
    el('div', { class: 'lab-row' }, q, el('label', { class: 'hint' }, onlyMarked, ' เฉพาะชิ้นที่มี Inscription / Set / งานที่ลงไป')), markRow,
    list, out,
    el('p', { class: 'hint' }, 'ราคาขายจริงของเกมเก็บแยกแค่ "ชนิด + เกรด" · ราคาของ Inscription / Set มาจากราคาที่คนตั้งขายชิ้นที่มีแบบเดียวกัน (ยังไม่ใช่ราคาที่ขายออก) · เช็คราคาไม่แตะของในกระเป๋า'),
  ]);
  try { bag = await dash.invoke('price-bag'); } catch { bag = []; }
  draw();
}

// every second while you use the Dashboard; every 3 s while you play in a game window; not at all in the sleep view
// (each refresh is work for the app while the games run)
let lastDetailAt = 0;

// ---------- Market Ledger: today's market sales after the market tax (maths only: nothing here is sent to a game) ----------
// The numbers come from the main process (core/market-tax.js: the game's own tax steps) over IPC: the page CSP allows no eval.
async function openMarketLedger() {
  const G = (n) => num(n || 0);
  const pct = (r) => `${Math.round(r * 100)}%`;
  const accSel = el('select', {});
  const start = el('input', { type: 'number', min: '0', placeholder: 'ไม่รู้ (เว้นว่าง)', style: 'width:150px', title: 'ยอดที่บัญชีนี้ขายได้ในตลาดวันนี้ก่อนรายการแรกด้านล่าง' });
  const unit = el('input', { type: 'number', min: '1', placeholder: 'ราคา/ชิ้น', style: 'width:120px' });
  const qty = el('input', { type: 'number', min: '1', value: '1', style: 'width:64px', title: 'จำนวน' });
  const prem = el('input', { type: 'checkbox' });
  const fee = el('input', { type: 'checkbox' });
  const note = el('input', { type: 'text', placeholder: 'ชื่อของ (ไม่ใส่ก็ได้)', maxlength: '60', style: 'width:180px' });
  const msg = el('small', { class: 'hint' });
  const head = el('div', {}); const table = el('div', {}); const sum = el('div', {}); const what = el('div', {}); const src = el('div', {});
  const whatAmt = el('input', { type: 'number', min: '1', placeholder: 'ยอดขาย (G)', style: 'width:140px' });
  let data = null; let cur = null; // cur = { id, sheet }

  let preview = 0;
  // Serialize writes for each account. Only publish confirmed sheets to the table.
  const save = (sheet, onSuccess) => {
    const account = cur;
    account.pending = true;
    account.error = '';
    msg.textContent = 'กำลังบันทึก…';
    const run = async () => {
      let r;
      try { r = await dash.invoke('ml-save', account.id, sheet, data.day); }
      catch { r = null; }
      account.pending = false;
      if (r && r.ok) {
        account.sheet = r.sheet;
        account.calc = r.calc;
      } else account.error = r?.error || 'บันทึกไม่ได้';
      if (cur !== account) return;
      msg.textContent = account.error;
      const queued = account.startQueued; account.startQueued = false;
      // never overwrite what the player is typing, or a start value typed while this save was running
      if (!queued && document.activeElement !== start) start.value = String(account.sheet.start);
      if (r && r.ok && onSuccess) onSuccess();
      draw(account.calc);
      drawWhat();
      if (queued && r && r.ok) saveStart();
      else if (queued) msg.textContent = `${account.error} · ยอดเริ่มต้นยังไม่ได้บันทึก`;
    };
    return run();
  };
  const ready = () => {
    if (!cur || cur.pending) return false;
    if (data.day !== new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10)) {
      msg.textContent = 'วันตลาดเปลี่ยนแล้ว กรุณาเปิด Market Ledger ใหม่';
      return false;
    }
    return true;
  };
  const nextBand = (after) => { const b = data.bands.find((x) => x != null && after < x); return b ? b - after : null; };
  const draw = (calc) => {
    const acc = data.accounts.find((x) => x.id === cur.id);
    head.replaceChildren(el('p', { class: 'hint' }, `วันตลาด ${data.day} (เริ่มนับใหม่เที่ยงคืนเวลาไทย) · ${acc.name}: ตอนนี้${acc.premium ? 'เป็น' : 'ไม่ได้เป็น'} Premium · ภาษีใช้ Premium ตอนที่ลงประกาศ ติ๊กเองได้ทีละรายการ`));
    if (!calc.rows.length) table.replaceChildren(el('p', { class: 'hint' }, 'ยังไม่มีรายการ · ใส่ยอดที่ขายได้ตามลำดับที่ขายออก แล้วกด "เพิ่ม"'));
    else table.replaceChildren(el('table', { class: 'lab-maps' },
      el('tr', {}, ...['#', 'ของ', 'ราคา × จำนวน', 'ยอดขาย', 'สะสมก่อนขาย', 'ภาษี (ตามช่วง)', 'ค่าลงขาย', 'เหลือจริง', ''].map((h) => el('th', {}, h))),
      ...calc.rows.map((r, i) => {
        const s = cur.sheet.sales[i];
        return el('tr', {},
          el('td', {}, String(i + 1)), el('td', {}, s.note || '-', s.premium ? el('span', { class: 'chip' }, 'Premium') : null),
          el('td', {}, `${G(s.unit)} × ${G(s.qty)}`), el('td', { class: 'gold' }, G(r.gross)), el('td', { class: 'hint' }, G(r.before)),
          el('td', {}, `${G(r.tax)} `, el('small', { class: 'hint' }, r.parts.map((p) => `${G(p.gross)} @ ${pct(p.rate)}`).join(' + '))),
          el('td', {}, r.fee ? G(r.fee) : '-'), el('td', { class: 'pos' }, G(r.keep)),
          el('td', {}, el('button', { class: 'tiny', title: 'ลบรายการนี้', onclick: () => { if (ready()) save({ ...cur.sheet, sales: cur.sheet.sales.filter((_, j) => j !== i) }); } }, '✕')));
      })));
    const est = calc.estimate ? el('span', { class: 'chip', title: 'ไม่รู้ยอดที่ขายไปก่อนรายการแรก จึงคิดว่าเริ่มจาก 0 · ถ้าขายไปแล้ว ภาษีจริงอาจสูงกว่านี้' }, 'ประมาณการ') : null;
    const left = nextBand(calc.soldAfter);
    sum.replaceChildren(el('div', { class: 'lab-row' }, est,
      el('span', { class: 'chip' }, `ยอดขาย ${G(calc.gross)} G`), el('span', { class: 'chip' }, `ภาษี ${G(calc.tax)} G`),
      el('span', { class: 'chip' }, `ค่าลงขาย ${G(calc.fees)} G`), el('span', { class: 'chip' }, `เหลือจริง ${G(calc.keep)} G`),
      el('span', { class: 'chip' }, `ยอดสะสมวันนี้ ${G(calc.soldAfter)} G${calc.known ? '' : ' (นับจาก 0)'}`)),
    el('p', { class: 'hint' }, left == null ? 'เลย 50M แล้ว: ยอดต่อจากนี้ (ไม่ใช่ Premium) เสีย 12%' : `อีก ${G(left)} G จะขึ้นขั้นถัดไป (${calc.soldAfter < 5e6 ? '8%' : '12%'}) สำหรับรายการที่ไม่ใช่ Premium`));
  };
  const drawWhat = async () => {
    const seq = ++preview;
    if (!cur) return;
    const v = Math.floor(+whatAmt.value || 0);
    if (v < 1) { what.replaceChildren(); return; }
    const base = data.accounts.find((x) => x.id === cur.id).calc;
    const unknown = !base.known; // the day's start not known: counted from 0, so a non-Premium answer is an estimate
    const r = await dash.invoke('ml-calc', { start: unknown && !base.gross ? '' : base.soldAfter, sales: [{ unit: v, qty: 1, premium: prem.checked, fee: fee.checked }] });
    if (seq !== preview) return;
    const row = r.rows[0]; if (!row) return;
    what.replaceChildren(el('div', { class: 'lab-row' }, el('small', {}, `ถ้าขายได้ ${G(v)} G ตอนนี้ (ต่อจากยอดสะสม ${G(row.before)}): `),
      el('span', { class: 'chip' }, `ภาษี ${G(row.tax)}`), row.fee ? el('span', { class: 'chip' }, `ค่าลงขาย ${G(row.fee)}`) : null,
      el('span', { class: 'chip' }, `ได้สุทธิ ${G(row.keep)} G`), unknown && !prem.checked ? el('span', { class: 'chip' }, 'ประมาณการ') : null));
  };
  const pick = () => {
    const a = data.accounts.find((x) => String(x.id) === accSel.value) || data.accounts[0];
    if (cur && cur !== a) cur.startQueued = false; // a start typed for the account being left is not carried to another
    cur = a;
    msg.textContent = a.pending ? 'กำลังบันทึก…' : a.error || '';
    unit.value = ''; qty.value = '1'; note.value = ''; fee.checked = false;
    if (document.activeElement !== start) start.value = a.sheet.start === '' ? '' : String(a.sheet.start);
    prem.checked = a.premium; draw(a.calc); drawWhat();
  };
  const add = () => {
    const u = Math.floor(+unit.value || 0); const n = Math.max(1, Math.floor(+qty.value || 1));
    if (u < 1) { msg.textContent = ' ใส่ราคาก่อน'; return; }
    if (!ready()) return;
    if (cur.sheet.sales.length >= data.maxRows) {
      msg.textContent = `ครบ ${data.maxRows} รายการต่อวันของบัญชีนี้แล้ว ยังไม่ได้เพิ่มรายการ`;
      return;
    }
    const sale = { unit: u, qty: n, premium: prem.checked, fee: fee.checked, note: note.value.trim() };
    save({ ...cur.sheet, sales: [...cur.sheet.sales, sale] }, () => {
      if (+unit.value === u && +qty.value === n && note.value.trim() === sale.note) {
        unit.value = ''; qty.value = '1'; note.value = '';
      }
    });
  };
  accSel.addEventListener('change', pick);
  // A start value typed while a save is running is kept and saved right after it, not reverted.
  function saveStart() {
    if (cur && cur.pending) { cur.startQueued = true; msg.textContent = 'กำลังบันทึก… ยอดเริ่มต้นจะบันทึกต่อเมื่อเสร็จ'; return; }
    const v = start.value.trim() === '' ? '' : +start.value;
    if (cur && v === cur.sheet.start) return;
    if (ready()) save({ ...cur.sheet, start: v });
    else if (cur && !cur.pending && msg.textContent === '') msg.textContent = 'ยอดเริ่มต้นยังไม่ได้บันทึก';
  }
  start.addEventListener('change', saveStart);
  unit.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
  let tw = null; whatAmt.addEventListener('input', () => { clearTimeout(tw); tw = setTimeout(drawWhat, 200); });
  prem.addEventListener('change', drawWhat); fee.addEventListener('change', drawWhat);

  openPanel('ledger', 'Market Ledger · เงินสุทธิหลังหักภาษีตลาด', [
    el('div', { class: 'lab-row' }, el('small', {}, 'บัญชี '), accSel, el('small', {}, ' · ขายไปแล้ววันนี้ก่อนรายการแรก '), start, el('small', { class: 'hint' }, ' G')),
    head,
    el('div', { class: 'lab-row' }, note, unit, el('small', {}, '×'), qty,
      el('label', { class: 'hint', title: 'ภาษีใช้ Premium ตอนลงประกาศ (ไม่ใช่ตอนขายออก)' }, prem, ' ลงตอนเป็น Premium'),
      el('label', { class: 'hint', title: 'นับค่าลงขาย 1% (ขั้นต่ำ 100 G) เข้ากับวันนี้ด้วย' }, fee, ' หักค่าลงขาย'),
      el('button', { class: 'tiny', onclick: add }, 'เพิ่ม'), msg),
    table, sum,
    el('div', { class: 'lab-row' }, el('small', {}, 'ลองคิด: '), whatAmt), what,
    src,
  ]);
  try { data = await dash.invoke('ml-get'); } catch { data = null; }
  if (!data || !data.accounts.length) { table.replaceChildren(el('p', { class: 'hint' }, 'ยังไม่มีบัญชี · เพิ่มบัญชีในหน้าตั้งค่าก่อน')); return; }
  accSel.replaceChildren(...data.accounts.map((a) => el('option', { value: String(a.id) }, a.name)));
  src.replaceChildren(
    el('p', { class: 'hint' }, `ภาษีตลาด (ไม่ใช่ Premium) คิดจากยอดขายสะสมของวัน: 5M แรก 5% · ส่วน 5M–50M 8% · ส่วนเกิน 50M 12% · Premium 1% ทุกยอด · แต่ละช่วงคิดอัตราของตัวเอง (ตามโค้ดเกม build ${data.meta.build}) · หน้านี้คำนวณอย่างเดียว ไม่ส่งอะไรเข้าเกม`),
    ...data.unconfirmed.map((u) => el('p', { class: 'hint' }, `ยังไม่ยืนยัน: ${u.text}`)));
  pick();
}
