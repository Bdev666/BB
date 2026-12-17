// Studio regression in the real Electron app (needs a display, e.g. xvfb-run): mock accounts only, no game login.
// Checks: watching sends nothing; page/account switch sends nothing; keys reach the game only from inside the armed screen;
// Tab stays in the app; Esc closes the review dialog first, then stops control, and is never sent; theme survives a restart
// without a light flash; no horizontal scroll at 1280x720 / 1440x900 / 125 %.   Run: npm run smoke:studio [-- outDir]
const { _electron } = require('playwright');
const fs = require('fs'); const path = require('path'); const os = require('os'); const assert = require('assert');
const ROOT = path.join(__dirname, '..'); const OUT = process.argv[2];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-studio-'));
const launch = () => _electron.launch({ executablePath: require(path.join(ROOT, 'node_modules/electron')), args: ['--no-sandbox', ROOT],
  env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), APPDATA: path.join(home, 'AppData'), BD_DEBUG: '1' } });
let pass = 0; const ok = (n) => { pass++; console.log('✓', n); };
(async () => {
  let app = await launch(); let win = await app.firstWindow(); const errs = [];
  win.on('pageerror', (e) => errs.push(String(e)));
  await wait(3500);
  await app.evaluate(() => { const H = globalThis.__HUB; H.store.data.accounts = [{ id: 1, name: 'ทดสอบ A' }, { id: 2, name: 'ทดสอบ B' }]; H.store.data.nextId = 3; H.store.save(); });
  // every renderer -> main message is recorded in main, so nothing can slip past a page-side wrapper
  await app.evaluate(({ ipcMain }) => { globalThis.__sent = []; const o = ipcMain.handle.bind(ipcMain);
    for (const ch of ['screen-input', 'open', 'show', 'close', 'claim-market', 'approval-confirm']) { try { ipcMain.removeHandler('dash:' + ch); } catch (e) {} o('dash:' + ch, (_e, ...a) => { globalThis.__sent.push([ch, ...a]); return null; }); } });
  const sent = () => app.evaluate(() => globalThis.__sent.splice(0));
  await win.reload(); await wait(2000);
  for (const p of ['watch', 'log', 'tools', 'setup', 'watch']) { await win.click(`#nav [data-page=${p}]`); await wait(150); }
  await win.click('#film [data-id="2"]'); await win.click('#film [data-id="1"]'); await win.keyboard.press('ArrowRight'); await win.keyboard.type('abc');
  assert.deepStrictEqual(await sent(), []); ok('switching pages and accounts and typing while watching sends nothing');
  // pretend account 1 has a picture so it can be armed
  await app.evaluate(() => { globalThis.__HUB.rt(1).status = 'online'; }); await win.evaluate(() => { state.accounts.find((a) => a.id === 1).status = 'online'; scrPick(1); scrLast.set(1, Date.now()); });
  await win.evaluate(() => { scrControl = 1; renderScreens(); document.querySelector('.scr-tile[data-id="1"] .scr-view').focus(); });
  await win.keyboard.press('x'); let s = await sent();
  assert.ok(s.some(([c, id, ev]) => c === 'screen-input' && id === 1 && ev.key === 'x')); ok('armed + focus in the screen: the key reaches that screen only');
  await win.keyboard.press('Tab'); assert.deepStrictEqual(await sent(), []); ok('Tab moves focus in the app, not to the game');
  await win.keyboard.press('y'); assert.deepStrictEqual(await sent(), []); ok('focus outside the armed screen: nothing sent');
  await win.evaluate(() => document.querySelector('.scr-tile[data-id="1"] .scr-view').focus());
  const rv = win.evaluate(() => reviewConfirm('ทดสอบ', ['บัญชี: ทดสอบ A'], 'ตกลง')); await wait(200);
  assert.strictEqual(await win.evaluate(() => document.activeElement.id), 'rv-cancel'); ok('review dialog opens with focus on ยกเลิก');
  await win.keyboard.press('Escape'); assert.strictEqual(await rv, false);
  assert.strictEqual(await win.evaluate(() => scrControl), 1); ok('Esc closes the dialog first and leaves control as it was');
  await win.keyboard.press('Escape'); assert.strictEqual(await win.evaluate(() => scrControl), null);
  assert.ok(!(await sent()).some(([c, , ev]) => c === 'screen-input' && /Esc/.test(ev && ev.key))); ok('Esc with no dialog stops control and is never sent');
  await win.evaluate(() => { scrControl = 1; renderScreens(); }); await win.click('#nav [data-page=log]'); await win.click('#nav [data-page=watch]');
  assert.strictEqual(await win.evaluate(() => scrControl), null); ok('leaving the page stops control');
  // theme: set dark on the setup page, page/account stay; restart keeps it with no light first paint
  await win.click('#nav [data-page=setup]'); const before = await win.evaluate(() => [document.querySelector('#nav [aria-current]').dataset.page, selected]);
  await win.selectOption('#theme-top', 'dark'); await wait(200);
  assert.deepStrictEqual(await win.evaluate(() => [document.querySelector('#nav [aria-current]').dataset.page, selected]), before);
  assert.strictEqual(await win.evaluate(() => document.querySelector('#theme-setup').value), 'dark'); ok('theme change keeps page and account; both pickers agree');
  for (const [w, h, z] of [[1280, 720, 1], [1440, 900, 1], [1280, 720, 1.25]]) {
    await win.setViewportSize({ width: w, height: h }); await app.evaluate(({ BrowserWindow }, z) => BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(z), z);
    for (const th of ['light', 'dark']) { await win.evaluate((t) => window.bdTheme.set(t), th);
      for (const p of ['watch', 'log', 'tools', 'setup']) { await win.click(`#nav [data-page=${p}]`); await wait(p === 'log' ? 500 : 120);
        const x = await win.evaluate(() => Math.max(document.querySelector('#stage').scrollWidth - document.querySelector('#stage').clientWidth, document.documentElement.scrollWidth - innerWidth));
        assert.ok(x <= 1, `${p} ${th} ${w}x${h}@${z} scrolls sideways by ${x}px`);
        if (OUT) await win.screenshot({ path: path.join(OUT, `${p}-${th}-${w}x${h}${z !== 1 ? '-125' : ''}.png`) }); } } }
  ok('no sideways scroll on 4 pages x 2 themes at 1280x720, 1440x900, 125 %');
  await win.evaluate(() => window.bdTheme.set('dark')); await win.click('#nav [data-page=log]'); await wait(300); await app.close();
  app = await launch(); const bg = await app.evaluate(({ BrowserWindow }) => new Promise((r) => { const w = BrowserWindow.getAllWindows()[0]; r(w ? w.getBackgroundColor() : null); }));
  win = await app.firstWindow(); await win.waitForLoadState('domcontentloaded');
  const first = await win.evaluate(() => [document.documentElement.dataset.theme, getComputedStyle(document.body).backgroundColor]);
  assert.strictEqual(first[0], 'dark'); assert.ok(/#171d19/i.test(bg || '') || first[1] === 'rgb(23, 29, 25)', `bg ${bg} ${first[1]}`);
  await wait(1500); assert.strictEqual(await win.evaluate(() => document.querySelector('#nav [aria-current]').dataset.page), 'log');
  ok('after restart: dark from the first paint, same page');
  assert.deepStrictEqual(errs, []); await app.close(); fs.rmSync(home, { recursive: true, force: true });
  console.log(`studio smoke passed (${pass})`);
})().catch(async (e) => { console.error('✗ studio smoke:', e.message); process.exit(1); });
