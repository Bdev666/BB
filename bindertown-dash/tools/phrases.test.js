// Every phrase in tools/phrases.js through the assistant's planner (no game, nothing is done): what would it do?
const path = require('path');
const assert = require('assert');
const HUB = require(path.join(__dirname, '..', 'src', 'core', 'hub'));
const names = ['Dash335622', 'Mira', 'KongZa', 'Zed99'];
const mk = (i) => ({
  inGame: true, status: 'online', alerts: new Set(), win: {}, myListings: null,
  data: { stats: { name: names[i], level: 50 + i, expPct: 10, auto: i !== 2, dead: i === 1, silver: 1000 * (i + 1), weightPct: i === 2 ? 95 : 40 },
    rates: () => ({ incomePerHour: [90000, 50000, 10000, 30000][i], expPerHour: [5000, 1000, 2000, 3000][i] }), events: [] },
});
const games = new Map([1, 2, 3, 4].map((id, i) => [id, mk(i)]));
HUB.store = { data: { accounts: [1, 2, 3, 4].map((id) => ({ id, name: `acc${id}` })), settings: { notify: {}, telegram: {} } }, save() {} };
HUB.rt = (id) => games.get(id);
HUB.games = games;
HUB.account = (id) => HUB.store.data.accounts.find((a) => a.id === id);
HUB.mapName = () => 'Southvale Field'; HUB.mapOf = () => 'southvale';
HUB.log = { info() {}, warn() {}, error() {} };
HUB.telegram = require(path.join(__dirname, '..', 'src', 'telegram'));
require(path.join(__dirname, '..', 'src', 'features', 'telegram-remote'));
require(path.join(__dirname, '..', 'src', 'features', 'assistant'));

const phrases = require('./phrases');
const show = (p) => JSON.stringify(p, (k, v) => (typeof v === 'string' && v.length > 60 ? `${v.slice(0, 60)}…` : v));
const bad = [];
for (const [text, want] of phrases) {
  const p = HUB.planMessage(text);
  let ok;
  if (typeof want === 'string' && want.startsWith('/')) ok = !!p.orders && p.orders.length === 1 && p.orders[0] === want;
  else if (Array.isArray(want)) ok = !!p.orders && JSON.stringify(p.orders) === JSON.stringify(want);
  else if (typeof want === 'string') ok = !!p[want];
  else if (want.reply) ok = !!p.reply && want.reply.test(p.reply);
  else if (want.ask) ok = !!p.ask && want.ask.test(p.ask);
  else if (want.steps) ok = !!p.steps && p.steps.length === want.steps.length && want.steps.every((w, i) => (w instanceof RegExp ? p.steps[i].reply && w.test(p.steps[i].reply) : p.steps[i].orders && p.steps[i].orders[0] === w && p.steps[i].orders.length === 1));
  if (!ok) bad.push(`  "${text}"\n     want ${want instanceof RegExp ? want : show(want)}\n     got  ${show(p)}`);
}
if (bad.length) { console.error(`phrases: ${bad.length} of ${phrases.length} misunderstood\n${bad.join('\n')}`); process.exit(1); }
assert.ok(phrases.length >= 300);
console.log(`phrases: all ${phrases.length} understood`);
