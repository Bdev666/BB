// Simple JSON config stored in %APPDATA%/BinderDash/config.json
const fs = require('fs');
const path = require('path');

const STATS_KEYS = ['fights', 'calib', 'farm', 'marketHist', 'worldLen', 'bossTowns'];
const DEFAULTS = {
  accounts: [{ id: 1, name: 'บัญชี 1' }],
  nextId: 2,
  settings: {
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
    guardMode: 'lock',    // item guard: 'observe' (report only) | 'lock' (also lock valuables) | 'full' (also salvage proven junk when heavy)
    guardSalvageAt: 90, guardSalvageTo: 75, guardLockCap: 30, guardSalvageCap: 40,
    guardDigest: true,       // the morning summary: where each account's gear goes (lock / market / shop / bank / salvage)
    guardDigestHour: 8,
    bankTrip: true,          // bag at bankAt % while farming unattended: put the valuable gear into the bank (town keeper), back to the spot
    bankAt: 95, bankTo: 70,
    autoJunk: true, junkSellAt: 60, // since 10 Dec a kill pays in junk: sell it to the NPC (Premium: where it stands from junkSellAt %; else on the bag-full trip)
    autoSell: true, sellBelow: 100000, // bag full: gear with a known market price under this goes to the NPC shop first
    autoList: true, listMin: 1000000,   // ... gear at or over this goes on the central market at its known price (Premium)
    bankBuyVault: true, goldKeep: 500000, // ... every vault full: vaults 2-5 for Gold (30k-60k), never below goldKeep in hand
    autoUpdateAway: true,               // an update downloaded: install it once the PC has been idle 20 minutes (accounts reopen)
    deathAutoMove: true,                // 20+ deaths an hour on a map: move to the better map the ledger knows (unattended)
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
      card: true, valuable: true, rareDrop: true, potion: true, weight: true, premium: true, levelUp: false,
      fieldBoss: true, worldBoss: true, event: true, daily: true, marketWatch: true, deathRate: true,
    },
    statsLog: true, // numbers every 10 minutes into logs/stats (stays on this PC)
    autoBuy: { on: false, below: 50, rounds: 3, keepSilver: 5000 }, // buy potions by themselves when about to run out (rounds x 99)
    autoRespawnHere: false, // spends Gold in fields (5,000 G a death): new users switch it on themselves
    stuckFix: true, // AUTO on but no hit for 3 minutes: AUTO off and on again (free)
    farmTrialMinutes: 10, // "find the best farm": minutes on each map tried
    crowdSwitch: false, crowdPlayers: 3, crowdMinutes: 2, // crowded spot: quietest channel of the same map
    bountyOnlyTarget: true, // while on a bounty, AUTO hits only that monster (the game's own target switches)
    bountyAutoClaim: true, // claim finished daily bounties by themselves (free)
    worldBossAuto: false, // send every online account to the world boss when it starts
    worldBossReturn: true, // and take them back when it ends
    deathLoopGuard: false, // 4 deaths in 2 minutes = respawn in place off for 10 minutes    // tick the game's Auto Respawn (respawn in place, Premium) + press respawn for hidden dead characters
    marketWatchMin: 2,        // refresh each watched market item every N minutes
    salvageByPrice: true,     // salvage only gear the central market says is worth little
    salvageMaxPrice: 1000000, // ... under this many Gold (or no price at all)
    salvageKeepVol: 3,        // ... and never what sold this many times or more in the last 7 days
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
// made) it is written to config.json encrypted (settings.telegram.tokenEnc) and the plain field stays empty. Without one it stays as
// before. A token saved on another PC / user cannot be read back: it is dropped (tokenLost) and has to be typed again.
class Store {
  static secretCodec = null; // { enc(text) -> base64 | null, dec(base64) -> text | null }
  constructor(dir) {
    this.file = path.join(dir, 'config.json');
    this.data = structuredClone(DEFAULTS);
    // the saved settings, or the backup kept by the last good save (a power cut mid-save must not lose the accounts)
    let saved = null;
    for (const f of [this.file, this.file + '.bak']) {
      let text = null; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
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
    } catch { /* keep defaults */ }
    { const tg = this.data.settings.telegram; const C = Store.secretCodec;
      if (tg.tokenEnc) { let t = null; try { t = C ? C.dec(tg.tokenEnc) : null; } catch { t = null; } if (t) tg.token = t; else if (!tg.token) this.tokenLost = true; }
      delete tg.tokenEnc; } // in memory the token is plain text, as every other module reads it
    if (!Array.isArray(this.data.accounts)) this.data.accounts = structuredClone(DEFAULTS.accounts);
    // what the app learns while it runs (boss fights, Build Lab calibration, farm ledger, market history, event lengths) lives
    // in stats.json: config.json stays small (settings + accounts) and is rewritten only with them; an older config that
    // still holds them hands them over once
    this.statsFile = path.join(path.dirname(this.file), 'stats.json');
    for (const f of [this.statsFile, this.statsFile + '.bak']) {
      let st = null; try { st = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
      if (st && typeof st === 'object') { for (const k of STATS_KEYS) if (st[k] !== undefined) this.data[k] = st[k]; break; }
    }
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const cfg = { ...this.data }; const st = {};
      { const C = Store.secretCodec; const tg = (cfg.settings || {}).telegram;
        if (C && tg && tg.token) { let e = null; try { e = C.enc(tg.token); } catch { e = null; } if (e) cfg.settings = { ...cfg.settings, telegram: { ...tg, token: '', tokenEnc: e } }; } }
      for (const k of STATS_KEYS) if (cfg[k] !== undefined) { st[k] = cfg[k]; delete cfg[k]; }
      const write = (file, text) => {
        const tmp = file + '.tmp';
        fs.writeFileSync(tmp, text);
        try { fs.copyFileSync(file, file + '.bak'); } catch { /* first save */ }
        fs.renameSync(tmp, file);
      };
      const cfgText = JSON.stringify(cfg, null, 2);
      if (cfgText !== this.lastCfg) { write(this.file, cfgText); this.lastCfg = cfgText; }
      const stText = JSON.stringify(st); // compact: it is the big one
      if (this.statsFile && stText !== this.lastStats) { write(this.statsFile, stText); this.lastStats = stText; }
    } catch (err) { console.error('settings save failed:', err.message); } // disk full / no rights: keep running
  }
}

module.exports = { Store, STATS_KEYS };
