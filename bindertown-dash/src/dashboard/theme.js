// Theme first, before anything is drawn (no white / dark flash): "ตามระบบ" (default) / "สว่าง" / "มืด".
// Remembered on this PC (localStorage, shared by the Dashboard and the settings window) and in the app's settings (main.js picks the
// window background from it). Only "ตามระบบ" follows the OS when it changes. The game's own pictures are never recoloured.
(function theme() {
  const KEY = 'binderdash-theme';
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const read = () => { try { const v = localStorage.getItem(KEY); return ['system', 'light', 'dark'].includes(v) ? v : 'system'; } catch { return 'system'; } };
  let pref = read();
  const apply = () => {
    const r = pref === 'system' ? (media.matches ? 'dark' : 'light') : pref;
    document.documentElement.dataset.theme = r; document.documentElement.style.colorScheme = r;
  };
  const listeners = new Set();
  const set = (v, fromOther) => {
    if (!['system', 'light', 'dark'].includes(v)) return;
    pref = v;
    if (!fromOther) { try { localStorage.setItem(KEY, v); } catch { /* private / blocked: still applies now */ } }
    apply();
    if (!fromOther && window.dash) window.dash.invoke('ui-theme', v).catch(() => {});
    for (const f of listeners) f(pref);
  };
  media.addEventListener('change', () => { if (pref === 'system') apply(); });
  window.addEventListener('storage', (e) => { if (e.key === KEY) set(read(), true); }); // the other window changed it
  apply();
  window.bdTheme = { get: () => pref, set, onChange: (f) => listeners.add(f), OPTIONS: [['system', 'ตามระบบ'], ['light', 'สว่าง'], ['dark', 'มืด']] };
}());
