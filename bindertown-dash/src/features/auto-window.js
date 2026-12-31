const HUB = require('../core/hub');

// ---------- the game's AUTO window, five pages (build 20261231-093355, uilook-BNHKvk-w.js) ----------
// #autoopt opens / closes #autowin; .awtabs [data-awtab=target|skill|heal|drop|more] picks the page; only the chosen page
// is drawn into .awpane. One shared way in: open if closed, go to the page, run `body`, then put the page and the window
// back as they were. Two jobs of BinderDash never work in it at once. `body` sees win, wait() and click(selector).
// `old` is the expression for the layout before this build (#autoopts), used when there is no #autowin.
HUB.autoWindowJS = (tab, body, old = 'null') => `(async () => {
  const win = document.getElementById('autowin'); const open = document.getElementById('autoopt');
  if (!win || !open || !win.querySelector('.awtabs')) return ${old};
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const click = async (sel) => { const b = win.querySelector(sel); if (!b || b.disabled) return false; b.click(); await wait(60); return true; };
  const before = window.__bdAutoLock || Promise.resolve(); let release; window.__bdAutoLock = new Promise((r) => { release = r; });
  await before;
  try {
    const was = win.style.display === 'block'; if (!was) open.click(); await wait(300);
    const chosen = win.querySelector('.awtabs [data-awtab][aria-selected="true"]'); const prevTab = chosen && chosen.dataset.awtab;
    try {
      if (!await click('.awtabs [data-awtab="${tab}"]')) return null;
      return await (async () => { ${body} })();
    } finally {
      if (prevTab && prevTab !== '${tab}') await click('.awtabs [data-awtab="' + prevTab + '"]');
      if (!was) win.style.display = 'none';
    }
  } finally { release(); }
})()`;
