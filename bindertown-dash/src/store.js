// Simple JSON config stored in %APPDATA%/BinderDash/config.json
const fs = require('fs');
const path = require('path');

const STATS_KEYS = ['fights', 'calib', 'farm', 'marketHist', 'worldLen', 'marketLedger', 'waitSince'];
const DEFAULTS = {
  accounts: [{ id: 1, name: 'บัญชี 1' }],
  nextId: 2,
  settings: {
    gearWishlist: [],
    // general
    openDashboardOnStart: true,
    openAllOnStart: false,
    openHidden: false,
    autoReconnect: true,     // reload the game page when it's cut off / stuck / crashed (see main.js)
    reconnectMinutes: 3,     // ... after being disconnected this long
    startWithWindows: true,       // open games without showing their window (lighter on the PC)
    gameUrl: '',             // empty = default server; takes effect after restart
    gpuBoost: true,          // use the graphics card fully (GPU switches at start; takes effect after a restart)
    lowFpsHidden: false,     // off: every game runs at full speed even hidden/minimized (the player's choice: 4 fps made a minimized game sluggish)
    guardMode: 'lock',    // item guard: 'observe' (report only) | 'lock' (lock what the player invested in: refine +7, seal, star, MW, pact)
    guardLockCap: 30,
    bagAuto: true, bagAt: 60, lootGearOff: false, // lootGearOff: the game's AUTO loot filter skips Normal / Magic gear (off: pick up everything)
    materialBank: false, materialWalk: true,
    autoJunk: true,          // ... monster junk (the kills' Gold since 10 Dec) to the NPC through the HUD (Premium)
    marketFloor216: true,
    listMin: 1000000, waitMaxHours: 24,     // ... gear with a real market sale at or over this: the central market (Premium)
    autoReprice: true,       // ... a listing that will not sell (the player's own too): taken down and listed again at the market's real price
    // the in-app bots (the 🤖 panel): each can be switched off; the program reviewer's gate (diamonds, locks, prices) is always on
    watcher: true, watcherHourly: false, marketBot: true, keeper: true, keeperRespawn: true, keeperKick: true, keeperTell: true, auditReview: true,
    autoResume: true,        // AUTO found off on a farm map with nobody at the game window for 10 min: put back on
    stopNoPotion: false,     // opt-in: AUTO off when the HP potions are gone, can not be bought and the character keeps dying; back on when potions are there
    autoRam: false,          // restart a game page whose memory passes ramLimitMB: off (it costs farming time); pages are restarted only when frozen or cut off
    ramLimitMB: 2500,
    // notifications
    idleMinutes: 5,          // no hits (or no data) for this long -> warn
    disconnectSeconds: 60,   // socket closed this long -> warn
    notify: {
      disconnect: true, death: true, idle: true, whisper: true, party: true, itemLow: true,
      crash: true, maintenance: true, sound: true,
      card: true, valuable: true, rareDrop: true, wishFound: false, potion: true, weight: true, premium: true, levelUp: false,
      fieldBoss: true, worldBoss: true, event: true, daily: true, marketWatch: true, deathRate: true,
    },
    statsLog: true, // numbers every 10 minutes into logs/stats (stays on this PC)
    autoBuy: { on: false, below: 50, rounds: 3, keepSilver: 5000 }, // buy potions by themselves when about to run out (rounds x 99)
    autoRespawnHere: false, // spends Gold in fields (5,000 G a death): new users switch it on themselves
    stuckFix: true, // AUTO on but no hit for 3 minutes: AUTO off and on again (free)
    bountyOnlyTarget: true, // while on a bounty, AUTO hits only that monster (the game's own target switches)
    bountyAutoClaim: true, // claim finished daily bounties by themselves (free)
    deathLoopGuard: false, // 4 deaths in 2 minutes = respawn in place off for 10 minutes    // tick the game's Auto Respawn (respawn in place, Premium) + press respawn for hidden dead characters
    marketWatchMin: 2,        // refresh each watched market item every N minutes
    highValueGold: 5000000, // the dashboard's "high-value gear" panel shows pieces worth at least this
    valuableMinGold: 1000000, // notify drops whose central-market value is at least this (Gold)
    potionMinutes: 30,
    bossLeadMinutes: 5,      // heads-up this many minutes before a boss spawns / starts       // warn when supplies run out within this many minutes
    weightFullPct: 90,       // warn when the bag is this full
    weightCriticalPct: 95,   // ... and again when it's (almost) full
    itemWatch: {},           // item name -> warn when count drops below this
    telegram: { token: '', chatId: '' },
    telegramRemote: false,   // accept commands from the owner's Telegram chat
    debugCapture: false,     // save raw game messages to a local file (to map the game's data)
    demo: false,             // fake data to preview the dashboard
  },
};

// The Telegram bot token is a password: with a codec (the OS's own store: Windows DPAPI, macOS Keychain; set by main.js before the Store is
// made) it is written to config.json encrypted (settings.telegram.tokenEnc) and the plain field stays empty. WITHOUT one (or when the
// OS refuses to encrypt) it is never written at all: it works until the program closes and the player is told (tokenNotSaved).
// A token saved on another PC / user cannot be read back: it is dropped (tokenLost) and has to be typed again.
// Older versions wrote it in plain text: on load it is kept in memory and every file next to config.json that may still hold it
// (config.json, .bak, .tmp, .broken-*) is rewritten without it on the next save (needsScrub).
// only the token inside "telegram": { ... } (nothing else in the file is touched)
const PLAIN_TOKEN_RE = /("telegram"\s*:\s*\{[^{}]*?"token"\s*:\s*)"[^"]+"/g;
const scrubText = (text) => String(text).replace(PLAIN_TOKEN_RE, '$1""');
const hasPlainToken = (text) => new RegExp(PLAIN_TOKEN_RE.source).test(String(text));
class Store {
  static secretCodec = null; // { enc(text) -> base64 | null, dec(base64) -> text | null }
  constructor(dir) {
    this.file = path.join(dir, 'config.json');
    this.data = structuredClone(DEFAULTS);
    // the saved settings, or the backup kept by the last good save (a power cut mid-save must not lose the accounts)
    let saved = null;
    for (const f of [this.file, this.file + '.bak']) {
      let text = null; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
      if (hasPlainToken(text)) this.needsScrub = true; // a plain token from an older version (or its backup)
      try { saved = JSON.parse(text); this.loadedFrom = f; break; } catch {
        try { fs.copyFileSync(f, f + '.broken-' + Date.now()); } catch { /* keep going */ }
        this.loadError = (this.loadError ? this.loadError + '; ' : '') + path.basename(f) + ' อ่านไม่ได้';
      }
    }
    if (saved && typeof saved === 'object') try {
      this.data = {
        ...this.data,
        ...saved,
        settings: {
          ...DEFAULTS.settings,
          ...saved.settings,
          notify: { ...DEFAULTS.settings.notify, ...(saved.settings || {}).notify },
          telegram: { ...DEFAULTS.settings.telegram, ...(saved.settings || {}).telegram },
          itemWatch: { ...(saved.settings || {}).itemWatch },
        },
      };
      // 0.11: 'valuable drop' alerts start at 1,000,000 Gold (the old 100 / 300 were far too chatty)
      this.data.settings.deathLoopGuard = false; // removed: always respawn at once
      // the player's choice (25 Nov): no restart for memory, only for a frozen or cut-off page (once, for everyone)
      if (!this.data.settings.fullSpeedHidden) { this.data.settings.lowFpsHidden = false; this.data.settings.fullSpeedHidden = true; } // 26 Nov: full speed always
      if (!this.data.settings.ramOff) { this.data.settings.autoRam = false; this.data.settings.ramOff = true; }
      this.data.settings.ram25 = true; // (was: memory restart on for everyone; replaced by ramOff above)
      if (!this.data.settings.hv5m) { // the high-value panel starts at 5M now (the old default was 10M)
        if (this.data.settings.highValueGold === 10000000) this.data.settings.highValueGold = 5000000;
        this.data.settings.hv5m = true;
      }
      // the player's choice (5 Dec): the guard acts now (its new verdicts lock only the special pieces), once for everyone still observing
      if (!this.data.settings.guardReal1) { if ((this.data.settings.guardMode || 'observe') === 'observe') this.data.settings.guardMode = 'lock'; this.data.settings.guardReal1 = true; }
      // the player's choice (5 Dec): 7 days unattended -> the program comes back after a Windows restart by itself (once, for everyone)
      if (!this.data.settings.unattended7d) { this.data.settings.startWithWindows = true; this.data.settings.unattended7d = true; }
      if (!this.data.settings.valuable1m) {
        if (this.data.settings.valuableMinGold < 1000000) this.data.settings.valuableMinGold = 1000000;
        this.data.settings.valuable1m = true;
      }
      // 16 Dec, the player: nothing walks the characters around any more (bank trips, way back, map finder, channel moves, world-boss
      // trips are gone) and the bag is cleared where it stands; the old settings go, once
      if (!this.data.settings.inPlace1) {
        const st = this.data.settings;
        if (Number.isFinite(Number(st.junkSellAt))) st.bagAt = Math.max(20, Math.min(95, Number(st.junkSellAt)));
        if (st.listMin === 1000000) st.listMin = 100000;
        if (st.guardMode === 'full') st.guardMode = 'lock';
        for (const k of ['bankTrip', 'bankAt', 'bankTo', 'junkSellAt', 'autoSell', 'sellBelow', 'bankBuyVault', 'goldKeep', 'deathAutoMove', 'farmTrialMinutes', 'crowdSwitch', 'crowdPlayers', 'crowdMinutes', 'worldBossAuto', 'worldBossReturn', 'guardSalvageAt', 'guardSalvageTo', 'guardSalvageCap']) delete st[k];
        delete this.data.bossTowns;
        st.inPlace1 = true;
      }
      // 16 Dec 14:50, the player's log: 1.8.3 unlocked 96 locked pieces (a one-time "old rules" clean-up that also took the player's own
      // locks) and the bag run then salvaged / listed them. Salvage and listing are off for everyone until the player turns them on again.
      // Restore the requested one-million threshold for the reported ten-million configuration once.
      if (!saved.settings?.marketFloor216) {
        if (this.data.settings.listMin === 10000000) this.data.settings.listMin = 1000000;
        this.data.settings.marketFloor216 = true;
      }
      // 21 Dec, the owner: the central market has only 40 slots, so only a piece worth 1,000,000 G or more that is SURE to sell (marketQuote) is
      // listed; everything under it is salvaged. The old built-in lower values (10k / 100k) move up once; a number the player typed stays.
      if (!this.data.settings.listFloor1m) {
        const st = this.data.settings;
        if ([10000, 100000].includes(st.listMin)) st.listMin = 1000000;
        st.listFloor1m = true;
      }
      // 16 Dec, the player: "pick up everything, salvage it or sell it - skipping the pickup loses income, keep it simple". One rule:
      // locked / marked / invested = never touched; sells for real = the market; the rest = salvaged. Pickup of everything back on.
      if (!this.data.settings.simpleBag1) { const st = this.data.settings; st.lootGearOff = false; st.simpleBag1 = true; }
      // one deposit switch per account: whoever had the old global deposit AND walking on keeps it, with the rule it behaved by.
      // Everyone else stays as they were (nothing is switched on for them); a remote-bank-only setup keeps its old global switch.
      if (!this.data.settings.oneDeposit) {
        const st = this.data.settings;
        if (st.materialBank === true && st.materialWalk !== false && st.bagAuto !== false) {
          for (const a of this.data.accounts || []) if (a.depositAuto === undefined) { a.depositAuto = true; a.materialPolicy ||= { mode: 'existing', items: {} }; }
          st.materialBank = false;
        }
        st.oneDeposit = true;
      }
      // 1.9.1: one salvage rule (the guard's verdict) for the bag run, the buttons and Telegram: the old price-limit settings and the
      // per-account salvage sets were a second, different rule (salvage under 1,000,000 G) and are gone
      for (const k of ['salvageByPrice', 'salvageMaxPrice', 'salvageKeepVol', 'salvageUnknownOk', 'salvageKeepTide']) delete this.data.settings[k];
      for (const a of this.data.accounts || []) delete a.salvage;
      // 2.1.11: salvage and market listing are by hand only; the old switches are dropped whatever they said
      for (const k of ['autoSalvage', 'autoList', 'autoReprice', 'bagSalvageCap']) delete this.data.settings[k];
    } catch { /* keep defaults */ }
    { const tg = this.data.settings.telegram; const C = Store.secretCodec;
      if (tg.tokenEnc) { let t = null; try { t = C ? C.dec(tg.tokenEnc) : null; } catch { t = null; } if (t) tg.token = t; else if (!tg.token) this.tokenLost = true; }
      delete tg.tokenEnc; // in memory the token is plain text, as every other module reads it
      if (!this.needsScrub) { try { const d = path.dirname(this.file); this.needsScrub = fs.readdirSync(d).some((f) => /^config\.json\.(bak|tmp|broken-\d+)$/.test(f) && hasPlainToken(fs.readFileSync(path.join(d, f), 'utf8'))); } catch { /* no folder yet */ } } }
    delete this.data.settings.aiKey; delete this.data.settings.aiKeyEnc; delete this.data.settings.aiChat; // 2.0.6's AI key: gone with the AI
    if (!Array.isArray(this.data.accounts)) this.data.accounts = structuredClone(DEFAULTS.accounts);
    // what the app learns while it runs (boss fights, farm ledger, market history, event lengths) lives
    // in stats.json: config.json stays small (settings + accounts) and is rewritten only with them; an older config that
    // still holds them hands them over once
    this.statsFile = path.join(path.dirname(this.file), 'stats.json');
    for (const f of [this.statsFile, this.statsFile + '.bak']) {
      let st = null; try { st = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
      if (st && typeof st === 'object') { for (const k of STATS_KEYS) if (st[k] !== undefined) this.data[k] = st[k]; break; }
    }
  }
  save() {
    const t0 = process.hrtime.bigint();
    try { return this._save(); } finally { if (Store.onSave) { try { Store.onSave(Number(process.hrtime.bigint() - t0) / 1e6); } catch { /* meter only */ } } }
  }
  _save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const cfg = { ...this.data }; const st = {};
      { const C = Store.secretCodec; const tg = (cfg.settings || {}).telegram;
        if (tg && tg.token) {
          let e = null; try { e = C ? C.enc(tg.token) : null; } catch { e = null; }
          // encrypted, or not written at all: never the plain token
          cfg.settings = { ...cfg.settings, telegram: e ? { ...tg, token: '', tokenEnc: e } : { ...tg, token: '' } };
          this.tokenNotSaved = !e;
        } else this.tokenNotSaved = false; }
      for (const k of STATS_KEYS) if (cfg[k] !== undefined) { st[k] = cfg[k]; delete cfg[k]; }
      const write = (file, text) => {
        const tmp = file + '.tmp';
        fs.writeFileSync(tmp, text);
        // the backup is the last good file, minus any plain token an older version left in it
        try { const prev = fs.readFileSync(file, 'utf8'); if (hasPlainToken(prev)) fs.writeFileSync(file + '.bak', scrubText(prev)); else fs.copyFileSync(file, file + '.bak'); } catch { /* first save */ }
        fs.renameSync(tmp, file);
      };
      const cfgText = JSON.stringify(cfg, null, 2);
      if (hasPlainToken(cfgText)) throw new Error('refusing to write a plain Telegram token'); // the last guard
      if (cfgText !== this.lastCfg || this.needsScrub) { write(this.file, cfgText); this.lastCfg = cfgText; }
      if (this.needsScrub) {
        const d = path.dirname(this.file);
        for (const f of fs.readdirSync(d)) {
          if (!/^config\.json(\.bak|\.tmp|\.broken-\d+)?$/.test(f)) continue;
          const p = path.join(d, f); const text = fs.readFileSync(p, 'utf8');
          if (hasPlainToken(text)) fs.writeFileSync(p, scrubText(text));
        }
        this.needsScrub = false;
      }
      const stText = JSON.stringify(st); // compact: it is the big one
      if (this.statsFile && stText !== this.lastStats) { write(this.statsFile, stText); this.lastStats = stText; }
      return true;
    } catch (err) { console.error('settings save failed:', err.message); return false; } // disk full / no rights: keep running
  }
}

module.exports = { Store, STATS_KEYS, scrubText, hasPlainToken };
