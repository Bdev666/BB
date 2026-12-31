/* global dash */
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);
let info = null;

// ---------- tabs ----------
// "deposit:<account id>" (the farm plan's advanced rules): the general page with that panel open on that account
let depositFor = null;
function showTab(tab) {
  const deposit = /^deposit(?::(\d+))?$/.exec(tab || '');
  if (!document.querySelector(`[data-page="${tab}"]`)) tab = 'general';
  for (const p of $$('[data-page]')) p.hidden = p.dataset.page !== tab;
  for (const a of $$('[data-tab]')) a.classList.toggle('on', a.dataset.tab === tab);
  if (deposit) { depositFor = deposit[1] || ''; openDepositRules(); }
}
function openDepositRules() {
  const select = $('#deposit-account');
  if (depositFor === null || !select.options.length) return; // the accounts are not here yet: render() comes back
  if (depositFor) { select.value = depositFor; select.onchange(); }
  depositFor = null;
  $('#deposit-panel').open = true;
  $('#deposit-panel').scrollIntoView();
}
for (const a of $$('[data-tab]')) {
  a.addEventListener('click', (e) => { e.preventDefault(); showTab(a.dataset.tab); });
}
dash.onTab(showTab);
showTab(location.hash.slice(1));

// ---------- state -> controls ----------
function render(state) {
  renderBossAccounts(state.accounts);
  renderDepositAccounts(state.accounts);
  openDepositRules();
  const s = state.settings;
  const typing = document.activeElement && document.activeElement.tagName === 'INPUT' && document.activeElement.type !== 'checkbox';
  for (const box of $$('[data-set]')) box.checked = !!s[box.dataset.set];
  $('#legacy-bank').hidden = !s.materialBank; // the old all-accounts switch shows only while it is still on
  for (const box of $$('[data-notify]')) box.checked = !!s.notify[box.dataset.notify];
  if (!typing) {
    $('#idleMinutes').value = s.idleMinutes;
    $('#disconnectSeconds').value = s.disconnectSeconds;
    $('#ramLimitMB').value = s.ramLimitMB;
    $('#valuableMinGold').value = s.valuableMinGold;
    $('#highValueGold').value = s.highValueGold;
    $('#potionMinutes').value = s.potionMinutes;
    $('#bossLeadMinutes').value = s.bossLeadMinutes;
    $('#reconnectMinutes').value = s.reconnectMinutes;
    $('#weightFullPct').value = s.weightFullPct;
    $('#weightCriticalPct').value = s.weightCriticalPct;
    $('#guardMode').value = s.guardMode === 'observe' ? 'observe' : 'lock';
    $('#bagAt').value = s.bagAt ?? 60;
    if (info) $('#gameUrl').value = s.gameUrl || info.defaultGameUrl;
  }
  $('#tg-on').hidden = !s.telegram.connected;
  $('#tg-warn').hidden = !(s.telegram.notSaved || s.telegram.lost);
  $('#tg-warn').textContent = s.telegram.lost ? 'อ่าน KEY ที่บันทึกไว้ไม่ได้ (ย้ายเครื่องหรือผู้ใช้ Windows?) ใส่ KEY แล้วเชื่อมต่อใหม่' : 'เครื่องนี้เข้ารหัส KEY ไม่ได้ (ระบบปฏิบัติการไม่มีที่เก็บรหัส) · KEY จะไม่ถูกบันทึกลงไฟล์ ใช้ได้จนปิดโปรแกรม เปิดใหม่ต้องเชื่อมต่ออีกครั้ง';
  if (state.update) $('#upd-status').textContent = updateText(state.update);
  $('#tg-off').hidden = s.telegram.connected;
}

// ---------- controls -> settings ----------
for (const box of $$('[data-set]')) {
  box.addEventListener('change', () => dash.invoke('settings', { [box.dataset.set]: box.checked }));
}
for (const box of $$('[data-notify]')) {
  box.addEventListener('change', () => dash.invoke('settings', { notify: { [box.dataset.notify]: box.checked } }));
}
for (const id of ['idleMinutes', 'disconnectSeconds', 'ramLimitMB', 'valuableMinGold', 'highValueGold', 'potionMinutes', 'weightFullPct', 'weightCriticalPct', 'bossLeadMinutes', 'reconnectMinutes', 'bagAt']) {
  $('#' + id).addEventListener('change', (e) => dash.invoke('settings', { [id]: e.target.value }));
}
$('#guardMode').addEventListener('change', (e) => {
  dash.invoke('settings', { guardMode: e.target.value });
});
function urlNote(saved) {
  const pending = info && saved !== info.activeGameUrl;
  $('#url-active').textContent = pending ? 'บันทึกแล้ว เปิดโปรแกรมใหม่เพื่อใช้' : `ตอนนี้ใช้ ${info ? info.activeGameUrl : ''}`;
}
$('#url-save').addEventListener('click', async () => {
  await dash.invoke('settings', { gameUrl: $('#gameUrl').value });
  const st = await dash.invoke('state');
  const saved = st.settings.gameUrl || info.defaultGameUrl;
  $('#gameUrl').value = saved;
  urlNote(saved);
});
$('#url-default').addEventListener('click', async () => {
  await dash.invoke('settings', { gameUrl: '' });
  $('#gameUrl').value = info.defaultGameUrl;
  urlNote(info.defaultGameUrl);
});
$('#clear-cookies').addEventListener('click', async () => {
  if (!confirm('ล้างคุกกี้? ทุกบัญชีจะออกจากระบบเกม ต้องเข้าสู่ระบบใหม่')) return;
  await dash.invoke('clear-cookies');
  alert('ล้างคุกกี้แล้ว');
});
$('#clear-cache').addEventListener('click', async () => {
  await dash.invoke('clear-cache');
  alert('ล้างแคชแล้ว หน้าเกมที่เปิดอยู่กำลังโหลดใหม่');
});
$('#loot-restore').addEventListener('click', async () => {
  const r = await dash.invoke('loot-restore');
  $('#loot-restore-msg').textContent = r && r.ok ? `คืนค่าแล้ว ${r.done} บัญชี${r.failed ? ` · ไม่สำเร็จ ${r.failed}` : ''}` : (r && r.error) || 'ไม่สำเร็จ';
});
$('#test-notify').addEventListener('click', () => dash.invoke('test-notify'));
$('#tg-connect').addEventListener('click', async () => {
  const btn = $('#tg-connect'); btn.disabled = true;
  $('#tg-msg').textContent = 'กำลังตรวจ KEY...';
  const b = await dash.invoke('telegram-bot', $('#tg-token').value);
  if (!b.ok) { $('#tg-msg').textContent = b.error; btn.disabled = false; return; }
  $('#tg-msg').textContent = `KEY ถูกต้อง: บอท @${b.username} · เปิด Telegram ค้นหา @${b.username} แล้วพิมพ์อะไรก็ได้ (เช่น hi) ส่งไปตอนนี้ · รอได้ 2 นาที...`;
  const r = await dash.invoke('telegram-connect', $('#tg-token').value);
  btn.disabled = false;
  $('#tg-msg').textContent = r.ok ? `เชื่อมต่อแล้ว บอทส่งข้อความทักทายไปแล้ว${r.notSaved ? ' · เครื่องนี้เข้ารหัส KEY ไม่ได้: KEY ใช้ได้จนปิดโปรแกรม ไม่ถูกบันทึกลงเครื่อง เปิดใหม่ต้องเชื่อมต่ออีกครั้ง' : ''}` : r.error;
  if (r.ok) $('#tg-token').value = '';
});
$('#tg-disconnect').addEventListener('click', () => { dash.invoke('telegram-disconnect'); $('#tg-msg').textContent = ''; });
$('#open-userdata').addEventListener('click', () => dash.invoke('open-userdata'));
$('#open-logs').addEventListener('click', () => dash.invoke('open-logs'));
$('#make-report').addEventListener('click', async () => { await dash.invoke('make-report'); alert('สร้างรายงานแล้ว · ไฟล์อยู่ในโฟลเดอร์ที่เปิดขึ้นมา ส่งให้ผู้พัฒนาได้เลย'); });
$('#open-captures').addEventListener('click', () => dash.invoke('open-captures'));

function updateText(u) {
  const when = u.checkedAt ? ` · ตรวจล่าสุด ${new Date(u.checkedAt).toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit' })}` : '';
  switch (u.status) {
    case 'checking': return 'กำลังตรวจ...';
    case 'latest': return `เป็นเวอร์ชันล่าสุดแล้ว (v${u.current})${when}`;
    case 'available': return `มีเวอร์ชันใหม่ v${u.version}${when}`;
    case 'downloading': return `กำลังดาวน์โหลด v${u.version} ${u.percent}%`;
    case 'ready': return `ดาวน์โหลด v${u.version} แล้ว · กดอัปเดตเพื่อติดตั้ง (เช็คเวอร์ชันล่าสุดอีกรอบก่อนติดตั้ง)`;
    case 'installing': return 'กำลังติดตั้งและเปิดใหม่...';
    case 'dev': return 'โหมดพัฒนา (ยังไม่ได้ติดตั้ง) ไม่ตรวจอัปเดต';
    case 'error': return `ตรวจไม่สำเร็จ: ${u.error}${when}`;
    default: return `v${u.current}`;
  }
}
$('#upd-check').addEventListener('click', () => dash.invoke('update-now'));

// ---------- start ----------
dash.onState(render);
(async () => {
  info = await dash.invoke('app-info');
  $('#userData').value = info.userData;
  $('#version').textContent = 'v' + info.version;
  $('#author').textContent = info.author ? `ผู้พัฒนาโปรแกรม: ${info.author}` : '';
  urlNote(info.activeGameUrl);
  render(await dash.invoke('state'));
})();

const gh = document.getElementById('open-gh'); if (gh) gh.addEventListener('click', () => dash.invoke('open-release'));

{ const ar = document.getElementById('autoRespawnHere');
  if (ar) { dash.invoke('state').then((st) => { ar.checked = st.settings.autoRespawnHere !== false; }).catch(() => {}); ar.addEventListener('change', () => dash.invoke('settings', { autoRespawnHere: ar.checked })); } }

{ const on = document.getElementById('autoBuyOn'); const rd = document.getElementById('autoBuyRounds'); const kp = document.getElementById('autoBuyKeep'); const bl = document.getElementById('autoBuyBelow');
  if (on && rd) {
    dash.invoke('state').then((st) => { const ab = st.settings.autoBuy || {}; on.checked = !!ab.on; rd.value = ab.rounds || 3; if (kp) kp.value = ab.keepSilver ?? 5000; if (bl) bl.value = ab.below || 50; }).catch(() => {});
    const save = () => dash.invoke('settings', { autoBuy: { on: on.checked, rounds: Number(rd.value) || 3, keepSilver: kp ? Number(kp.value) || 0 : 5000, below: bl ? Number(bl.value) || 50 : 50 } });
    on.addEventListener('change', save); rd.addEventListener('change', save); if (kp) kp.addEventListener('change', save); if (bl) bl.addEventListener('change', save);
  } }

// ---------- system test ----------
{ const sel = document.getElementById('st-acc'); const out = document.getElementById('st-out'); const run = document.getElementById('st-run');
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const icon = (s) => (s.skipped ? '' : !s.ok ? '' : s.warn ? '' : '');
  const line = (s) => `<div class="st-row"><span>${icon(s)}</span><b>${esc(s.step)}</b><em>${esc(s.detail)}</em><small>${(s.ms / 1000).toFixed(1)} วิ</small></div>`;
  const fill = () => dash.invoke('state').then((st) => {
    const on = (st.accounts || []).filter((a) => a.status === 'online' && !a.demo);
    const keep = sel.value;
    sel.innerHTML = on.length ? on.map((a) => `<option value="${a.id}">${esc((a.stats && a.stats.name) || a.name)}</option>`).join('') : '<option value="">(ไม่มีบัญชีที่เข้าเกมอยู่)</option>';
    if (keep && on.some((a) => String(a.id) === keep)) sel.value = keep;
    run.disabled = !on.length;
  }).catch(() => {});
  if (sel && run) {
    fill(); setInterval(fill, 10000);
    if (dash.onSelftest) dash.onSelftest((s) => { if (run.dataset.busy) out.insertAdjacentHTML('beforeend', line(s)); });
    run.addEventListener('click', async () => {
      const spend = document.getElementById('st-spend').checked;
      if (spend && !confirm('ทดสอบจะซื้อยา 1 ขวดจากร้าน (เสีย Silver เล็กน้อย) ตกลงไหม?')) return;
      run.disabled = true; run.dataset.busy = '1'; out.innerHTML = '<p>กำลังทดสอบ… (ประมาณ 20–40 วิ)</p>';
      try {
        const r = await dash.invoke('selftest', Number(sel.value), { allowSpend: spend });
        if (!r || !r.ok) { out.innerHTML = `<p>${esc(r && r.error || 'ทดสอบไม่ได้')}</p>`; return; }
        const n = (f) => r.steps.filter(f).length;
        out.innerHTML = `<p><b>ผ่าน ${n((s) => s.ok && !s.warn && !s.skipped)}</b> · เตือน ${n((s) => s.warn)} · ไม่ผ่าน ${n((s) => !s.ok)} · ข้าม ${n((s) => s.skipped)} · ${(r.ms / 1000).toFixed(0)} วิ</p>`
          + r.steps.map(line).join('')
          + (r.improve.length ? `<h3>ควรปรับปรุง</h3><ul>${r.improve.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p>ไม่พบเรื่องที่ต้องปรับปรุง</p>')
          + `<p class="mono small">บันทึกที่ ${esc(r.file)}</p>`;
      } catch (err) { out.innerHTML = `<p>${esc(err.message)}</p>`; }
      finally { delete run.dataset.busy; run.disabled = false; stats(); }
    });
    document.getElementById('st-open').addEventListener('click', () => dash.invoke('open-selftest'));
  }
  const box = document.getElementById('st-stats');
  const stats = () => box && dash.invoke('stats-summary', 7).then((s) => {
    if (!s || !s.rows) { box.innerHTML = '<p>ยังไม่มีสถิติ (บันทึกทุก 10 นาทีที่มีตัวละครออนไลน์)</p>'; return; }
    box.innerHTML = `<p>7 วันล่าสุด ${s.rows} บันทึก</p><table class="st-tab"><tr><th>บัญชี</th><th>อาชีพ</th><th>ฆ่า/ชม.</th><th>Silver/ชม.</th><th>รายได้/ชม.</th><th>ราคาไม่ตอบ</th><th>ซื้อยาเอง</th><th>ตาย</th></tr>`
      + s.accounts.map((a) => `<tr><td>${a.acc}</td><td>${esc(a.job)} ${a.level || ''}</td><td>${a.killsH}</td><td>${a.silverH.toLocaleString('en-US')}</td><td>${a.incomeH.toLocaleString('en-US')}</td><td>${a.last.priceMissed || 0}/${a.last.priceAsked || 0}</td><td>${a.last.autoBuy || 0}${a.last.autoBuyFail ? ` (พลาด ${a.last.autoBuyFail})` : ''}</td><td>${a.last.deaths || 0}</td></tr>`).join('') + '</table>';
  }).catch(() => {});
  stats();
  // performance meter (features/perf.js): read-only numbers
  const perfBox = document.getElementById('perf-out'); let perfLast = null;
  const ms = (v) => (v == null ? '-' : `${v} ms`);
  const perf = () => perfBox && !document.hidden && dash.invoke('perf-report').then((r) => {
    if (!r) return; perfLast = r;
    const l = r.loop.last;
    const tasks = r.tasks.slice(0, 6).map((t) => `<tr><td>${esc(t.name.slice(0, 48))}</td><td>${t.runs}</td><td>${ms(t.sync.p95)}</td><td>${ms(t.sync.max)}</td><td>${t.slowSync}</td><td>${ms(t.whole.p95)}</td><td>${t.skipped}</td></tr>`).join('');
    const acc = r.accounts.map((a) => `<tr><td>${a.id} ${esc(a.name)}</td><td>${a.fps ? `${a.fps.avg} / ${a.fps.min}` : '-'}</td><td>${a.fps ? ms(a.fps.worstFrameMs) : '-'}</td><td>${a.pageRead ? ms(a.pageRead.p95) : '-'}</td><td>${a.ramMB == null ? '-' : a.ramMB + ' MB'}</td><td>${a.cpuPct == null ? '-' : a.cpuPct + ' %'}</td></tr>`).join('');
    const mk = Object.entries(r.market).map(([k, m]) => `${esc(k)}: ${m.batches} ชุด · ชุดละ ${ms(m.ms.p50)} (p95 ${ms(m.ms.p95)}) · ถาม ${m.asked} ไม่ตอบ ${m.missed}${m.missedPct == null ? '' : ` (${m.missedPct}%)`}`).join('<br>');
    perfBox.innerHTML = `<p>ความหน่วงโปรแกรม (10 วินาทีล่าสุด): p50 ${ms(l && l.p50)} · p95 ${ms(l && l.p95)} · <b>p99 ${ms(l && l.p99)}</b> · สูงสุด ${ms(l && l.max)} · แย่สุดใน 5 นาที p99 ${ms(r.loop.worstP99)}</p>`
      + `<p>ส่งสถานะ: ${r.push.perSec}/วินาที · ขนาด p95 ${r.push.bytes.p95 == null ? '-' : Math.round(r.push.bytes.p95 / 1024) + ' KB'} · สร้าง p95 ${ms(r.push.build.p95)} · ไม่เปลี่ยน ${r.push.unchanged} ครั้ง · บันทึกไฟล์ p95 ${ms(r.save.p95)} (สูงสุด ${ms(r.save.max)})</p>`
      + `<p>ทั้งโปรแกรม: ${r.process ? `${r.process.totalMB} MB · CPU ${r.process.cpuPct} % (ตัวโปรแกรมเอง ${r.process.mainMB} MB / ${r.process.mainCpuPct} %)` : '-'} · เปิดมา ${Math.round(r.uptimeSec / 60)} นาที</p>`
      + (mk ? `<p>${mk}</p>` : '')
      + `<table class="st-tab"><tr><th>บัญชี</th><th>FPS เฉลี่ย / ต่ำสุด</th><th>เฟรมแย่สุด</th><th>อ่านหน้าเกม p95</th><th>แรม</th><th>CPU</th></tr>${acc || '<tr><td colspan="6">ไม่มีบัญชีออนไลน์</td></tr>'}</table>`
      + `<table class="st-tab"><tr><th>งาน (เรียงตามเวลาที่บล็อกโปรแกรม)</th><th>รอบ</th><th>บล็อก p95</th><th>บล็อกสูงสุด</th><th>เกิน 100 ms</th><th>ทั้งงาน p95</th><th>ข้าม</th></tr>${tasks}</table>`;
  }).catch(() => {});
  perf(); setInterval(perf, 5000);
  const copy = document.getElementById('perf-copy');
  if (copy) copy.addEventListener('click', async () => {
    const out = document.getElementById('perf-copied');
    try { await navigator.clipboard.writeText(JSON.stringify(perfLast || await dash.invoke('perf-report'), null, 2)); out.textContent = ' คัดลอกแล้ว'; } catch { out.textContent = ' คัดลอกไม่ได้'; }
    setTimeout(() => { out.textContent = ''; }, 3000);
  });
}

// macOS: shortcuts use Cmd, and "start with Windows" means start at login
if (dash.platform === 'darwin') {
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) if (/Ctrl|พร้อม Windows|มุมขวาล่าง/.test(n.nodeValue)) n.nodeValue = n.nodeValue.replace(/Ctrl\+/g, 'Cmd+').replace(/พร้อม Windows/g, 'ตอนเปิด Mac').replace(/มุมขวาล่าง/g, 'บนแถบเมนูด้านบน');
}

{ const b = document.getElementById('st-bundle'); const o = document.getElementById('st-bundle-out');
  if (b) b.addEventListener('click', async () => {
    b.disabled = true; o.textContent = 'กำลังรวม log…';
    try { const r = await dash.invoke('log-bundle'); o.textContent = r && r.ok ? `✓ บันทึกแล้ว (${r.kb} KB): ${r.file}${r.gz ? ` · ไฟล์บีบอัดเล็กกว่า (${r.gzKb} KB) ส่งอันนี้ถ้าไฟล์ใหญ่เกินลิมิต: ${r.gz}` : ''}${r.trimmed && r.trimmed.length ? ' · ตัดข้อมูลเก่าสุดออกให้พอดีลิมิต' : ''}` : `${(r && r.error) || 'รวม log ไม่ได้'}`; }
    catch (err) { o.textContent = '' + err.message; } finally { b.disabled = false; }
  }); }


