// the 🤖 assistant window: the watcher, talking to the program, each bot's switches and report (uses dashboard.js helpers)
async function openBots() {
  const body = el('div', { class: 'bots' });
  // 👁 the watcher + talking to the program: built once (the 5-second refresh redraws only the timeline, never what is being typed)
  const feed = el('div', { class: 'bot-feed' }); const screens = el('div', { class: 'bot-screens' }); const wStat = el('span', { class: 'hint' }); const wSws = el('div', { class: 'bot-sws' });
  const ask = el('input', { type: 'text', placeholder: 'พิมพ์คุย/ถาม/สั่งได้ เช่น: ตัวไหนได้เงินเยอะสุด · ย่อยแหวนเหล็กทุกตัว · เก็บ แหวนผู้คุม · เปิดออโต้ทุกจอ' });
  const send = async (text) => { const t = String(text || '').trim(); if (!t) return; const ph = ask.placeholder; ask.value = ''; ask.disabled = true; ask.placeholder = 'กำลังคิด…'; setTimeout(draw, 300); try { await dash.invoke('bot-ask', t); } finally { ask.disabled = false; ask.placeholder = ph; ask.focus(); } draw(); };
  ask.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(ask.value); });
  const quick = [['👁 จอทุกตัว', 'เฝ้าจอ'], ['💰 ราคาของในกระเป๋า', 'ของในกระเป๋าจะไปไหน'], ['🏷 ของที่ลงขาย', 'ของที่ลงขาย'], ['📊 สถานะ', '/status'], ['💵 เงิน', 'เงิน'], ['🛡 ตัวละคร', '/keeper'], ['🔎 ตรวจโปรแกรม', '/review']];
  const chat = el('section', { class: 'bot-card bot-chat' },
    el('h3', {}, '👁 ผู้เฝ้าจอ (เฝ้าเกมแทนคุณ) · คุยกับโปรแกรม ', wStat),
    el('div', { class: 'bot-can' }, el('b', { class: 'bot-lbl' }, 'ทำอะไรได้'), el('ul', {},
      el('li', {}, 'เฝ้าเกมแทนคุณตลอดเวลา รอบละ 1 นาที ดูจอทุกตัวเหมือนคนนั่งดู: หลุดไหม · ตายไหม · อยู่แมพฟาร์มไหม · AUTO ทำงานไหม · ฆ่าได้ปกติไหม · ยา · กระเป๋า · หน้าเกมค้างไหม · เกมถามยืนยันตัวตนไหม'),
      el('li', {}, 'เรื่องที่ระบบแก้เองได้ → บอกในไทม์ไลน์แล้วให้ระบบนั้นแก้ · เรื่องที่ต้องใช้คน (🙋 เช่น เกมถามยืนยันตัวตน อยู่นอกแมพฟาร์ม ยาหมดซื้อไม่ได้) → แจ้งเตือนทันที'),
      el('li', {}, 'ดูตลาดแทนคุณทุก 5 นาทีต่อตัว (Premium): บอกเมื่อขายได้ โดนตัดราคา หรือช่องตลาดเต็ม · ทุกอย่างที่เกมแจ้ง (กระซิบ ปาร์ตี้ ดรอปดี เลเวลอัป) ก็ขึ้นที่นี่'),
      el('li', {}, 'รวมคำพูดของบอททุกตัว (บอทตลาด · ผู้คุม · ผู้ตรวจ · ตรวจประกาศ) ไว้ในไทม์ไลน์เดียวด้านล่าง · สรุปทุกชั่วโมง'),
      el('li', {}, 'พิมพ์คุย ถาม สั่ง หรือขอร้องเป็นภาษาไทยได้เลย (ทำงานในโปรแกรมทั้งหมด ไม่ใช้เน็ต ไม่เสียเงิน) · สั่งต่อกันด้วย "แล้ว" · ย่อย/ถอนตลาดต้องพิมพ์ "ยืนยัน" เอง · ไม่เดินย้ายแมพ ไม่ใช้เพชร ไม่แชทแทนคุณ ไม่แตะของล็อก'))),
    wSws,
    screens,
    el('div', { class: 'bot-quick' }, ...quick.map(([label, cmd]) => el('button', { class: 'tiny', onclick: () => send(cmd) }, label))),
    el('div', { class: 'bot-askrow' }, ask, el('button', { class: 'primary', onclick: () => send(ask.value) }, 'ส่ง')),
    feed);
  const cards = el('div', { class: 'bots' });
  body.append(chat, cards);
  const ago = (t) => { if (!t) return '-'; const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'เมื่อกี้' : m < 60 ? `${m} นาทีที่แล้ว` : `${Math.round(m / 60)} ชม.ที่แล้ว`; };
  const clock = (t) => new Date(t).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' });
  const sw = (info, key, text, tip) => el('label', { class: 'bot-sw', title: tip || '' },
    el('input', { type: 'checkbox', ...(info.switches[key] ? { checked: '' } : {}), onchange: async (e) => { await dash.invoke('settings', { [key]: e.target.checked }); draw(); } }), text);
  const card = (icon, name, on, can, switches, report) => el('section', { class: `bot-card${on ? '' : ' off'}` },
    el('h3', {}, `${icon} ${name} `, el('span', { class: on ? 'pos' : 'neg' }, on ? '● ทำงาน' : '○ ปิด')),
    el('div', { class: 'bot-can' }, el('b', { class: 'bot-lbl' }, 'ทำอะไรได้'), el('ul', {}, ...can.map((c) => el('li', {}, c)))),
    el('div', { class: 'bot-sws' }, el('b', { class: 'bot-lbl' }, 'เปิด/ปิด'), ...switches),
    el('div', { class: 'bot-rep' }, el('b', { class: 'bot-lbl' }, 'รายงานผล'), ...report));
  const ST = { ok: '✅ ปกติ', learn: '📚 เรียนรู้', watch: '👀 เฝ้าดู', fix: '🔧 กำลังแก้', wait: '⏳ รอ', off: '⏸ ปิด' };
  const WHAT = { respawn: 'กดเกิด', autoKick: 'รีเซ็ต AUTO', tell: 'แจ้งเตือน', stuckFix: 'AUTO ค้าง', autoResume: 'เปิด AUTO คืน', reload: 'รีโหลดหน้าเกม' };
  const DONE = { salvage: 'ย่อย', sell: 'ขาย NPC', marketList: 'ลงตลาด', marketCancel: 'ถอนประกาศ', marketCollect: 'รับเงินขาย', lockItem: 'ล็อก', refine: 'ตีบวก', vendorBuy: 'ซื้อยา', mailClaim: 'รับจดหมาย' };
  async function draw() {
    if ($('#modal').hidden || !document.body.contains(body)) return;
    const info = await dash.invoke('bots-info').catch(() => null);
    if (!info) { cards.replaceChildren(el('p', { class: 'hint' }, 'อ่านข้อมูลบอทไม่ได้')); return; }
    const m = info.market; const a = info.audit;
    const market = card('📈', 'บอทตลาด', info.switches.marketBot, [
      'ทุก 2 นาที ถามราคาตลาดกลางแทนทุกบัญชี ครั้งละ ≤4 แบบ (ของชนิด+เกรดเดียวกันถามครั้งเดียว แชร์ราคาให้ทุกกระเป๋า: ไม่ต้องเปิดดูทีละชิ้น)',
      `ลงขายเฉพาะของที่ "ขายออกชัวร์" (ขายจริง ≥3 ครั้งใน 7 วัน มีคนซื้อใน 48 ชม. คิวไม่เกิน 1 วัน ราคา ≥ ${num(info.listMin)} G) · บัญชี Premium เท่านั้น`,
      'ไม่ลงตอนคุณอยู่หน้าเกม ตีบอสโลก หรือลงดัน · ของที่ล็อก/ของมีเครื่องหมายไม่แตะ',
    ], [
      sw(info, 'marketBot', 'บอทตลาด (ถามราคา + แชร์ราคา)'),
      sw(info, 'autoList', 'ลงขายตลาดอัตโนมัติ', 'ปิด = ถามราคาอย่างเดียว ไม่ลงขาย'),
    ], [
      el('div', { class: 'bot-kpi' }, `ถามตลาด ${num(m.asked)} ครั้ง · ใช้ราคาเดิมแทนการถาม ${num(m.served)} · แชร์ให้ชิ้นอื่น ${num(m.shared)} · ลงขาย ${num(m.listed)} ชิ้น · รู้ราคา ${num(m.kinds)} แบบ`),
      el('div', { class: 'hint' }, `รอบล่าสุด ${m.lastAt ? ago(m.lastAt) : 'ยังไม่เริ่ม (รอบแรก ~1.5 นาทีหลังเปิดโปรแกรม)'} · นับตั้งแต่เปิดโปรแกรม ${clock(m.since)}`),
      m.events && m.events.length ? el('ul', { class: 'bot-log' }, ...m.events.slice().reverse().map((e) => el('li', {}, `${clock(e.at)} ${e.text}`))) : el('p', { class: 'hint' }, 'ยังไม่มีงาน (ทุกชิ้นมีราคาสดอยู่แล้ว หรือไม่มีบัญชีออนไลน์)'),
    ]);
    const keeper = card('🛡', 'ผู้คุมตัวละคร', info.switches.keeper, [
      'เรียนรู้ความเร็วฟาร์มปกติของแต่ละตัวในแต่ละแมพ (ตัว/นาที จากสถิติ 30 นาทีขึ้นไป)',
      'ตายค้างเกิน 1 นาที: กดเกิดให้ (เกิดที่เดิมเสมอ)',
      'ฆ่าต่ำกว่า 35% ของปกตินาน 10 นาที: ปิด/เปิด AUTO ใหม่ (ไม่เกินครั้งละ 30 นาที) · ยังช้าอีก 15 นาที: แจ้งเตือน',
      'ตาย ≥6 ครั้งใน 30 นาที: แจ้งเตือน · ไม่แตะตอนคุณอยู่หน้าเกม ตกปลา/เก็บของ หรือระบบอื่นคุมอยู่ · ไม่เดินย้ายแมพ',
    ], [
      sw(info, 'keeper', 'ผู้คุมตัวละคร (ทั้งหมด)'),
      sw(info, 'keeperRespawn', 'กดเกิดเมื่อตายค้าง'),
      sw(info, 'keeperKick', 'รีเซ็ต AUTO เมื่อฟาร์มช้า'),
      sw(info, 'keeperTell', 'แจ้งเตือน (Telegram/หน้านี้)'),
    ], info.chars.length ? info.chars.map((c) => el('div', { class: 'bot-char' },
      el('div', {}, el('b', {}, c.name), ` · ${ST[c.state] || c.state} · ${c.map}${c.premium ? '' : ' · ไม่ใช่ Premium'}`),
      el('div', { class: 'hint' }, `${c.note}${c.learned ? ` · ปกติ ~${c.learned.kpm} ตัว/นาที (${c.learned.minutes} นาที)` : ''}${c.home ? ` · แมพประจำ ${c.home}` : ''}`),
      c.fixes.length ? el('ul', { class: 'bot-log' }, ...c.fixes.map((f) => el('li', {}, `${clock(f.at)} ${WHAT[f.what] || f.what}: ${f.text}`))) : el('div', { class: 'hint' }, 'ยังไม่ต้องแก้อะไรใน 6 ชม.'),
    )) : [el('p', { class: 'hint' }, 'ไม่มีบัญชีที่อยู่ในเกม')]);
    const done = Object.entries(a.done || {}).map(([k, v]) => `${DONE[k] || k} ${num(v)}`).join(' · ') || 'ยังไม่มี';
    const audit = card('🔎', 'ผู้ตรวจโปรแกรม', true, [
      'ด่านตรวจ (เปิดตลอด ปิดไม่ได้): ทุกคำสั่งที่โปรแกรมส่งเข้าเกมต้องผ่านก่อน · บล็อกทุกอย่างที่ใช้เพชร · ห้ามปลดล็อก · ห้ามย่อย/ขาย/ลงตลาดของที่ล็อกหรือมีเครื่องหมาย',
      'บล็อกการลงตลาดต่ำกว่าครึ่งราคาจริง สูงเกิน 3 เท่า หรือเกินเพดานของเกม · จำกัดจำนวนต่อชั่วโมง (ย่อย 300 · ลงตลาด 40 · ขาย 800)',
      'ทุก 10 นาที ตรวจย้อน: ของที่เคยล็อกถูกปลด · ประกาศแพง/ถูกผิดปกติ (ที่โปรแกรมลงเองถอนให้) · ผู้คุมต้องแก้บ่อยเกิน · งานที่พังซ้ำ',
    ], [
      el('label', { class: 'bot-sw', title: 'ด่านตรวจเป็นตัวกันเพชร/ของล็อก: ปิดไม่ได้' }, el('input', { type: 'checkbox', checked: '', disabled: '' }), '🔒 ด่านตรวจคำสั่ง (เปิดตลอด)'),
      sw(info, 'auditReview', 'ตรวจย้อนทุก 10 นาที + ถอนประกาศผิดราคา'),
    ], [
      el('div', { class: 'bot-kpi' }, `วันนี้โปรแกรมทำกับของ: ${done}`),
      el('div', { class: 'hint' }, `ตรวจย้อนล่าสุด ${a.reviewAt ? ago(a.reviewAt) : 'ยังไม่ถึงรอบ (ทุก 10 นาที)'} · บล็อกไป ${num((a.blocked || []).length)} ครั้ง · พบเรื่อง ${num((a.findings || []).length)} เรื่อง`),
      (a.blocked || []).length ? el('div', {}, el('b', { class: 'bot-lbl' }, '⛔ ที่บล็อกไว้'), el('ul', { class: 'bot-log' }, ...a.blocked.slice(-10).reverse().map((b) => el('li', {}, `${b.at ? clock(b.at) + ' ' : ''}${DONE[b.type] || b.type}${b.item ? ` ${b.item}` : ''}: ${b.why}${b.n > 1 ? ` (×${b.n})` : ''}`)))) : null,
      (a.findings || []).length ? el('div', {}, el('b', { class: 'bot-lbl' }, '⚠ ที่ตรวจพบ'), el('ul', { class: 'bot-log' }, ...a.findings.slice(-10).reverse().map((f) => el('li', {}, `${f.at ? clock(f.at) + ' ' : ''}${f.text}`)))) : el('p', { class: 'hint' }, '✅ วันนี้ยังไม่พบอะไรผิดปกติ'),
    ]);
    // 🏷 the listings check: of what is on the market, what really sells (listing-check.js)
    const VI = { sell: ['✅', 'ขายออก'], slow: ['🕒', 'ช้า'], no: ['❌', 'ไม่ออก'], unknown: ['❔', 'ยังไม่รู้'] };
    const checkBtn = el('button', { class: 'tiny', onclick: async (e) => { e.target.disabled = true; e.target.textContent = 'กำลังตรวจ…'; await dash.invoke('listing-check').catch(() => null); draw(); } }, '🔍 ตรวจตอนนี้');
    const lists = info.chars.filter((c) => c.listings);
    const listing = el('section', { class: 'bot-card' },
      el('h3', {}, '🏷 ตรวจประกาศในตลาด ', checkBtn),
      el('div', { class: 'bot-sws' }, el('b', { class: 'bot-lbl' }, 'เปิด/ปิด'), sw(info, 'autoReprice', 'ถอนแล้วตั้งราคาใหม่ตามตลาด (รวมที่ลงเอง)', 'ปิด = ชิ้นที่คุณลงเองแค่รายงาน')),
      el('div', { class: 'bot-can' }, el('b', { class: 'bot-lbl' }, 'ทำอะไรได้'), el('ul', {},
        el('li', {}, 'ทุก 10 นาที ดูประกาศที่ลงอยู่ทุกชิ้น เทียบกับประวัติขายจริงของชนิด+เกรดเดียวกัน (ถามตลาดเอง ไม่ต้องมีของในกระเป๋า)'),
        el('li', {}, '✅ ขายออก = คิวที่ถูกกว่า/เท่าเราหมดภายใน 1 วัน มีคนซื้อใน 48 ชม. · 🕒 ช้า = น่าจะออกก่อนหมดเวลา · ❌ ไม่ออก = 7 วันไม่มีคนซื้อ / แพงเกินราคาจริง 1.5 เท่า / คิวยาวเกินเวลาที่เหลือ'),
        el('li', {}, '❌ ไม่ออก หรือโดนตัดราคา → ถอนแล้วตั้งใหม่ทันทีที่ราคาที่ขายได้จริงตอนนี้ (ชิ้นถูกสุด -1% ไม่ต่ำกว่า 70% ของราคาขายจริง) ทั้งที่โปรแกรมลงและที่คุณลงเอง · ไม่มีตลาดจริง → ถอนคืนช่อง (ที่โปรแกรมลงกลับมาย่อย ที่คุณลงกลับเข้ากระเป๋า) · ของมีเครื่องหมาย/ตีบวก/สั่งเก็บไม่แตะ · ชิ้นเดียวกันตั้งใหม่ไม่เกินทุก 6 ชม.'))),
      el('div', { class: 'bot-rep' }, el('b', { class: 'bot-lbl' }, 'รายงานผล'), ...(lists.length ? lists.map((c) => {
        const L = c.listings;
        return el('div', { class: 'bot-char' },
          el('div', {}, el('b', {}, c.name), ` · ช่อง ${L.used}/${L.max} · ✅ ${L.sell} · 🕒 ${L.slow} · ❌ ${L.no}${L.unknown ? ` · ❔ ${L.unknown}` : ''}${L.taken ? ` · ถอนให้แล้ว ${L.taken}` : ''}${L.repriced ? ` · ตั้งราคาใหม่ ${L.repriced}` : ''}`, el('span', { class: 'hint' }, ` · ตรวจ ${ago(L.at)}`)),
          el('table', { class: 'bot-tbl' }, ...L.rows.filter((r) => !r.taken).map((r) => el('tr', { class: `v-${r.verdict}` },
            el('td', {}, `${VI[r.verdict][0]} ${VI[r.verdict][1]}`),
            el('td', { title: r.itemId }, `${r.label} (${r.rarity})${r.qty > 1 ? ` ×${r.qty}` : ''}`),
            el('td', { class: 'num' }, r.repriced ? `${num(r.unit)} → ${num(r.repriced)} G` : `${num(r.unit)} G`),
            el('td', { class: 'hint' }, `${r.repriced ? '🔁 ตั้งใหม่ตามตลาดแล้ว · เดิม: ' : ''}${r.why}${r.own ? ' · 🤖 โปรแกรมลง' : ' · ลงเอง'}`),
            el('td', {}, r.verdict === 'sell' && !r.cheap ? '' : el('button', { class: 'tiny', title: 'ถอนประกาศนี้กลับเข้ากระเป๋า', onclick: async (e) => { e.target.disabled = true; const x = await approve('game', { id: c.id, cmd: 'marketCancel', arg: { listingId: r.id } }).catch((er) => ({ ok: false, error: er.message })); if (!x || !x.ok) { e.target.disabled = false; e.target.textContent = x && x.cancelled ? 'ถอน' : (x && x.error) || 'ไม่สำเร็จ'; } else draw(); } }, 'ถอน'))))));
      }) : [el('p', { class: 'hint' }, 'ยังไม่ได้ตรวจ (ตรวจเองทุก 10 นาทีสำหรับบัญชี Premium หรือกด "ตรวจตอนนี้")')])));
    const WW = info.watcher || {};
    wStat.textContent = info.switches.watcher ? `● ทำงาน · ${num(WW.rounds)} รอบ · ดูตลาด ${num(WW.looks)} ครั้ง · ล่าสุด ${WW.lastAt ? ago(WW.lastAt) : 'ยังไม่เริ่ม (~2.5 นาทีหลังเปิด)'}` : '○ ปิด';
    wStat.className = info.switches.watcher ? 'pos' : 'neg';
    wSws.replaceChildren(el('b', { class: 'bot-lbl' }, 'เปิด/ปิด'), sw(info, 'watcher', 'ผู้เฝ้าจอ (ทำงานตลอด)'), sw(info, 'watcherHourly', 'ส่งสรุปทุกชั่วโมงเข้า Telegram'));
    const SI = { ok: '✅', info: 'ℹ️', warn: '⚠️', need: '🙋' }; const SL = { ok: 0, info: 1, warn: 2, need: 3 };
    screens.replaceChildren(...info.chars.map((c) => {
      const worst = (c.screen || []).reduce((m, x) => Math.max(m, SL[x.level]), 0);
      return el('div', { class: `bot-screen lv${worst}` },
        el('div', { class: 'bot-screen-h' }, `${['✅', 'ℹ️', '⚠️', '🙋'][worst]} ${c.name}`, el('span', { class: 'hint' }, worst === 3 ? ' · ต้องการคน' : worst === 2 ? ' · มีเรื่อง ระบบกำลังแก้' : ' · ปกติ')),
        ...(c.screen || []).map((x) => el('div', { class: `bot-line l-${x.level}` }, `${SI[x.level]} ${x.text}`)));
    }));
    const WHO = { game: '🎮 เกม', market: '📈 บอทตลาด', keeper: '🛡 ผู้คุม', audit: '🔎 ผู้ตรวจ', listing: '🏷 ตรวจประกาศ', watcher: '👁 ผู้เฝ้าจอ', you: '🙂 คุณ', app: '💻 โปรแกรม' };
    feed.replaceChildren(...(info.timeline.length ? info.timeline.map((x) => el('div', { class: `bot-msg who-${x.who}` }, el('span', { class: 'bot-who' }, `${clock(x.at)} ${WHO[x.who] || x.who}`), el('div', { class: 'bot-txt' }, x.text))) : [el('p', { class: 'hint' }, 'ยังเงียบอยู่ บอทจะพูดเมื่อมีอะไรเกิดขึ้น หรือพิมพ์ถามด้านบนได้เลย')]));
    cards.replaceChildren(market, listing, keeper, audit, el('p', { class: 'hint' }, 'อัปเดตเองทุก 5 วินาที · ดูผ่าน Telegram ได้ด้วย: /keeper, /review, /listings'));
  }
  $('#modal').classList.add('wide');
  openModal('🤖 บอท AI ในโปรแกรม', [body]);
  await draw();
  const t = setInterval(() => { if ($('#modal').hidden || !document.body.contains(body)) clearInterval(t); else draw(); }, 5000);
}
