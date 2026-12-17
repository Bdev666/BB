// Build Lab card check + Mage A/B in the real app, against the game's public calculator (no login, no log). Needs a display and the game site.
// In a sandbox behind a TLS-inspecting proxy, run with BD_PROXY=http://host:port (the proxy CA must be in ~/.pki/nssdb).

const { _electron } = require('playwright'); const fs = require('fs'), path = require('path'), os = require('os');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => { const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-lab-')); if (fs.existsSync(path.join(os.homedir(), '.pki'))) fs.cpSync(path.join(os.homedir(), '.pki'), path.join(home, '.pki'), { recursive: true });
  const app = await _electron.launch({ executablePath: require(path.join(__dirname, '../node_modules/electron')), args: ['--no-sandbox', ...(process.env.BD_PROXY ? ['--proxy-server=' + process.env.BD_PROXY] : []), path.join(__dirname, '..')], env: { ...process.env, DISPLAY: ':99', HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), BD_DEBUG: '1' } });
  const win = await app.firstWindow(); await wait(3000); const errs = []; win.on('pageerror', (e) => errs.push(String(e)));
  const inv = (c, a) => win.evaluate(([c, a]) => window.dash.invoke(c, a), [c, a]);
  const list = await inv('lab-card-list'); console.log('cards in game:', list.length, 'roles', JSON.stringify(list.reduce((o, c) => (o[c.role] = (o[c.role] || 0) + 1, o), {})));
  const by = (r) => list.filter((c) => c.role === r);
  const wisp = list.find((c) => /^wisp$/i.test(c.id)) || by('trash')[0];
  const twelve = [...by('trash').slice(0, 9), by('elite')[0], by('mini-boss')[0], by('boss')[0]].map((c) => ({ id: c.id, star: 5 }));
  for (const lv of [85, 98, 99, 106]) { const r = await inv('lab-card-check', { level: lv, cards: twelve }); console.log(`Lv ${lv}: slots ${r.slots} load ${r.used}/${r.cap} ok=${r.ok} issues=${r.issues.map((x) => x.kind).join(',')} sets on=${r.sets.filter((x) => x.on).map((x) => x.name + '[' + x.memberNames.join('+') + ']').join(' | ')}`); }
  const dup = await inv('lab-card-check', { level: 99, cards: [wisp, wisp, wisp, wisp].map((c) => ({ id: c.id, star: 5 })) });
  console.log('dup wisp x4:', dup.cards.map((c) => c.mult).join('/'), 'issues', dup.issues.map((x) => x.kind).join(','), 'sets', JSON.stringify(dup.sets.map((x) => [x.name, x.count])));
  console.log('unconfirmed:', dup.rules.unconfirmed.length, 'build', dup.rules.build);
  // UI: open Build Lab, check tab, then Mage A/B
  await win.setViewportSize({ width: 1440, height: 900 }); await win.click('#nav [data-page=tools]'); await wait(200);
  await win.evaluate(() => openLab()); await wait(4000);
  await win.click('.lab-tabs [data-k=check]'); await wait(300);
  await win.evaluate((cards) => { const v = [{ name: 'บิลด์เก่า 12 ใบ', level: 98, cards, savedAt: 1, v: 1 }]; localStorage.setItem('lab-card-builds', JSON.stringify(v)); }, twelve);
  await win.evaluate(() => openLab()); await wait(3000); await win.click('.lab-tabs [data-k=check]');
  const pane = await win.$('.lab-tabs ~ .lab-pane:not([hidden])');
  await win.selectOption('.lab-pane:not([hidden]) select[aria-label="บิลด์ที่บันทึกไว้"]', '0'); await win.click('.lab-pane:not([hidden]) button:text-is("เปิด")'); await wait(2500);
  await win.screenshot({ path: path.join(process.argv[2] || os.tmpdir(), 'lab-check.png'), fullPage: false });
  console.log('saved build untouched:', JSON.parse(await win.evaluate(() => localStorage.getItem('lab-card-builds')))[0].cards.length);
  console.log('check text:', (await win.textContent('.lab-pane:not([hidden]) .lab-out')).replace(/\s+/g, ' ').slice(0, 400));
  await win.click('.lab-tabs [data-k=mageab]'); await win.click('.lab-pane:not([hidden]) button:text-is("เทียบสองสาย")');
  await win.waitForFunction(() => document.querySelectorAll('.ab-col').length === 2 && ![...document.querySelectorAll('.ab-col')].some((c) => c.children.length < 3), null, { timeout: 240000 });
  await win.screenshot({ path: path.join(process.argv[2] || os.tmpdir(), 'lab-mageab.png') });
  console.log('mage A/B:', (await win.textContent('.ab-grid')).replace(/\s+/g, ' ').slice(0, 700));
  console.log('errors:', errs.join('\n') || 'none'); await app.close(); })().catch((e) => { console.error('FAIL', e); process.exit(1); });
