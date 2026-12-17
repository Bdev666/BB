// Renders the app icons from the SVG masters (dev only: needs Playwright's Chromium, not shipped):
//   node tools/make-icons.js
// src/assets/logo.svg (BinderDash Studio: a cut-corner binder tab and three feed lines) -> build/icon.png 1024 (electron-builder makes the
// .ico / .icns from it), src/assets/icon.png 256 (windows, notifications), src/assets/logo-64.png (in-app);
// src/assets/tray.svg (the same mark, two lines thicker for 16-24 px) -> src/icons.js (tray: normal / with the red "needs a look" dot)
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const A = path.join(__dirname, '..', 'src', 'assets');
const svg = (f) => fs.readFileSync(path.join(A, f), 'utf8');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const png = async (markup, size) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0;background:transparent">${markup.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
    return page.locator('svg').screenshot({ omitBackground: true });
  };
  fs.writeFileSync(path.join(__dirname, '..', 'build', 'icon.png'), await png(svg('logo.svg'), 1024));
  fs.writeFileSync(path.join(A, 'icon.png'), await png(svg('logo.svg'), 256));
  fs.writeFileSync(path.join(A, 'logo-64.png'), await png(svg('logo.svg'), 64));
  const tray = svg('tray.svg');
  const alert = tray.replace('</svg>', '<circle cx="51" cy="13" r="11" fill="#d22d2d" stroke="#fff" stroke-width="3"/></svg>');
  const url = async (m) => `data:image/png;base64,${(await png(m, 32)).toString('base64')}`;
  fs.writeFileSync(path.join(__dirname, '..', 'src', 'icons.js'), `// tray icons rendered from assets/tray.svg (normal / needs attention: red dot) by tools/make-icons.js\nmodule.exports = {\n  normal: '${await url(tray)}',\n  alert: '${await url(alert)}',\n};\n`);
  // a contact sheet to check the small sizes on light and dark (not shipped)
  const sizes = [16, 24, 32, 48, 64];
  const cell = (m, s) => `<span style="display:inline-block;margin:6px">${m.replace('<svg ', `<svg width="${s}" height="${s}" `)}</span>`;
  const row = (bg, m) => `<div style="background:${bg};padding:8px">${sizes.map((s) => cell(m, s)).join('')}</div>`;
  await page.setViewportSize({ width: 420, height: 260 });
  await page.setContent(`<body style="margin:0">${row('#f8f4ec', svg('logo.svg'))}${row('#171d19', svg('logo.svg'))}${row('#ffffff', tray)}${row('#202020', tray)}</body>`);
  if (process.argv[2]) await page.screenshot({ path: process.argv[2] });
  await browser.close();
  console.log('icons written');
})().catch((e) => { console.error(e); process.exit(1); });
