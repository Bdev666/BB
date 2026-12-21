// Exercise the actual Dashboard and IPC with an isolated profile and local, inert game windows.
const { _electron } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-studio-'));
const profile = path.join(temp, 'profile');
const launcher = path.join(temp, 'launch.cjs');
let electron;

async function main() {
  fs.mkdirSync(profile);
  const legacy = { '1:field': { k: 1.25 } };
  fs.writeFileSync(path.join(profile, 'config.json'), JSON.stringify({
    accounts: [],
    settings: { openDashboardOnStart: true, openAllOnStart: false, openHidden: true, startWithWindows: false, unattended7d: true },
  }));
  fs.writeFileSync(path.join(profile, 'stats.json'), JSON.stringify({ calib: legacy }));
  fs.writeFileSync(launcher, [
    "const { app } = require('electron');",
    'app.setPath("userData", ' + JSON.stringify(profile) + ');',
    'require(' + JSON.stringify(path.join(root, 'src/main.js')) + ');',
  ].join('\n'));

  electron = await _electron.launch({
    executablePath: require('electron'),
    args: [launcher],
    env: { ...process.env, BD_DEBUG: '1' },
  });
  const win = await electron.firstWindow({ timeout: 10000 });
  const pageErrors = [];
  win.on('pageerror', (error) => pageErrors.push(error.message));
  const nav = (page) => win.locator('#nav [data-page="' + page + '"]');
  const card = (id) => win.locator('#ov-grid [data-id="' + id + '"]');
  const action = (id) => card(id).locator('.ov-main');
  const visible = async (selector) => win.locator(selector).waitFor({ state: 'visible' });
  const states = () => electron.evaluate(() => [1, 2, 3].map((id) => globalThis.__HUB.windowState(globalThis.__HUB.games.get(id))));
  const expectStates = async (expected) => assert.deepEqual(await states(), expected);
  const waitButton = (id, label) => action(id).and(win.getByRole('button', { name: label, exact: true })).waitFor();

  await visible('#ov-grid .ov-empty');
  assert.equal(await nav('watch').getAttribute('aria-current'), 'page');
  assert.equal(await win.locator('#ov-show-all').isDisabled(), true);
  assert.equal(await win.locator('#ov-hide-all').isDisabled(), true);
  assert.deepEqual(await electron.evaluate(() => globalThis.__HUB.store.data.calib), legacy);

  // Replace only the actual launch command. All other window actions use production IPC.
  await electron.evaluate(({ ipcMain }) => {
    globalThis.smoke = { opens: [], capturePage: 0, subscribe: 0, input: 0, destroyed: 0, reloaded: 0 };
    ipcMain.removeHandler('dash:open');
    ipcMain.handle('dash:open', (_event, id) => {
      globalThis.smoke.opens.push(id);
      return { warnFreeLimit: true };
    });
  });
  await electron.evaluate(() => {
    const hub = globalThis.__HUB;
    hub.store.data.accounts = [{ id: 1, name: 'บัญชีทดสอบ A' }];
    hub.pushState();
  });
  await waitButton(1, 'เปิดเกม');
  assert.equal(await win.locator('#ov-grid .ov-card').count(), 1);
  assert.equal(await card(1).locator('.f-hp').textContent(), 'ไม่มีข้อมูล');
  await action(1).evaluate((button) => { button.click(); button.click(); });
  await electron.evaluate(() => new Promise((resolve) => setImmediate(resolve)));
  assert.deepEqual(await electron.evaluate(() => globalThis.smoke.opens), [1]);
  await win.getByText(/เปิดเกิน 3 ตัวแล้ว/).waitFor({ state: 'visible' });

  await win.evaluate(() => { localStorage.setItem('studio-start', 'watch'); });
  await win.reload();
  await waitButton(1, 'เปิดเกม');
  assert.equal(await nav('watch').getAttribute('aria-current'), 'page');

  await electron.evaluate(async ({ BrowserWindow }) => {
    const hub = globalThis.__HUB;
    hub.store.data.accounts.push({ id: 2, name: 'บัญชีทดสอบ B' }, { id: 3, name: 'บัญชีทดสอบ C' });
    for (const id of [1, 2]) {
      const game = hub.rt(id);
      const w = new BrowserWindow({ show: false, width: 480, height: 360 });
      await w.loadURL('about:blank');
      game.win = w;
      game.userPlaced = true;
      game.status = 'online';
      Object.assign(game.data.stats, { name: 'ตัวละคร ' + id, hp: 800, maxHp: 1000, sp: 45, maxSp: 50, weightPct: 72, map: 'test_field' });
      const count = (key, target, method) => {
        const original = target[method].bind(target);
        target[method] = (...args) => { globalThis.smoke[key]++; return original(...args); };
      };
      count('capturePage', w.webContents, 'capturePage');
      count('subscribe', w.webContents, 'beginFrameSubscription');
      count('input', w.webContents, 'sendInputEvent');
      count('destroyed', w, 'destroy');
      count('reloaded', w.webContents, 'reload');
      for (const event of ['show', 'hide', 'minimize', 'restore']) w.on(event, () => hub.pushState());
    }
    hub.rt(1).win.showInactive();
    hub.rt(2).win.showInactive();
    hub.rt(2).win.minimize();
    hub.setAlert(1, 'weight', true, 'กระเป๋าทดสอบใกล้เต็ม', true);
    hub.dashboard.focus();
    hub.pushState();
  });
  await waitButton(1, 'ซ่อนหน้าต่างเกม');
  await waitButton(2, 'แสดงหน้าต่างเกม');
  await waitButton(3, 'เปิดเกม');
  await expectStates(['visible', 'minimized', 'closed']);
  assert.equal(await win.locator('#ov-grid .ov-card').count(), 3);
  assert.equal(await card(1).locator('.f-w').textContent(), '72%');
  assert.equal(await card(1).locator('.f-hp').textContent(), '800 / 1,000');
  await card(1).getByText('กระเป๋าทดสอบใกล้เต็ม', { exact: true }).waitFor();

  await action(1).click();
  await waitButton(1, 'แสดงหน้าต่างเกม');
  await expectStates(['hidden', 'minimized', 'closed']);
  await win.locator('#ov-show-all').click();
  await waitButton(2, 'ซ่อนหน้าต่างเกม');
  await expectStates(['visible', 'visible', 'closed']);
  await win.locator('#ov-hide-all').click();
  await waitButton(1, 'แสดงหน้าต่างเกม');
  await expectStates(['hidden', 'hidden', 'closed']);
  await action(2).click();
  await waitButton(2, 'ซ่อนหน้าต่างเกม');
  await expectStates(['hidden', 'visible', 'closed']);

  await nav('log').click();
  await visible('#pg-log');
  await nav('setup').click();
  await visible('#pg-setup');
  await nav('tools').click();
  assert.equal(await win.getByText('Build Lab', { exact: true }).count(), 0);
  for (const [label, key] of [['Farm Lab', 'farmlab'], ['Market Ledger', 'ledger'], ['กระเป๋าและตัวละคร', 'character']]) {
    await win.getByText(label, { exact: true }).click();
    await visible(key === 'character' ? '#tool-character' : '[data-tool="' + key + '"]');
    if (key === 'character') {
      await win.locator('#d-controls .ctl-group').first().waitFor({ state: 'visible' });
      assert.equal(await win.locator('#d-controls .ctl-group').count(), 2);
      assert.equal(await win.getByText('🧪 วิเคราะห์บิลด์', { exact: true }).count(), 0);
    }
    await win.locator('#tool-back').click();
  }
  await win.getByText('ภาพรวมทุกบัญชี (พักจอ)', { exact: true }).click();
  await visible('#sleep');
  await expectStates(['hidden', 'hidden', 'closed']);
  await win.keyboard.press('Escape');
  await win.locator('#sleep').waitFor({ state: 'hidden' });
  await expectStates(['hidden', 'visible', 'closed']);

  for (const theme of ['dark', 'light']) {
    await win.evaluate((value) => window.bdTheme.set(value), theme);
    assert.equal(await win.locator('html').getAttribute('data-theme'), theme);
    for (const page of ['watch', 'log', 'tools', 'setup']) {
      await nav(page).click();
      const overflow = await win.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok(overflow <= 1, page + ' overflows at ' + theme);
    }
  }

  await nav('watch').click();
  await electron.evaluate(() => {
    const dashboard = globalThis.__HUB.dashboard;
    dashboard.minimize();
    dashboard.restore();
  });
  await waitButton(2, 'ซ่อนหน้าต่างเกม');
  assert.deepEqual(await electron.evaluate(() => globalThis.smoke), {
    opens: [1], capturePage: 0, subscribe: 0, input: 0, destroyed: 0, reloaded: 0,
  });
  assert.deepEqual(pageErrors, []);
  console.log('Studio smoke passed: 0/1/3 accounts, window commands, legacy profile, tools, sleep and zero capture/input/reload/destroy.');
}

(async () => {
  try {
    await main();
  } finally {
    try {
      if (electron) await electron.close();
    } finally {
      fs.rmSync(temp, { recursive: true, force: true });
    }
  }
})().catch((error) => {
  console.error('Studio smoke:', error);
  process.exitCode = 1;
});
