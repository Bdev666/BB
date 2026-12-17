// The Telegram KEY on disk (src/store.js) and in the log (src/logger.js): encrypted when the OS can, never written in plain text when it
// cannot, and an older plain token is taken off every file next to config.json. Real files in a temp folder, a fake OS codec.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store, hasPlainToken } = require('../src/store');
const logger = require('../src/logger');

const TOKEN = '1234567890:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw1';
const CODEC = { enc: (t) => Buffer.from(`enc:${t}`).toString('base64'), dec: (b) => { const s = Buffer.from(b, 'base64').toString(); return s.startsWith('enc:') ? s.slice(4) : null; } };
const OTHER_PC = { enc: CODEC.enc, dec: () => { throw new Error('another user'); } };
const dirs = [];
const fresh = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-store-')); dirs.push(d); return d; };
// every file the app keeps next to config.json, as one text
const disk = (d) => fs.readdirSync(d).map((f) => fs.readFileSync(path.join(d, f), 'utf8')).join('\n');
const make = (d, codec) => { Store.secretCodec = codec; return new Store(d); };
const connect = (s) => { s.data.settings.telegram = { token: TOKEN, chatId: '42' }; s.save(); };

let n = 0; const t = (name, fn) => { n++; try { fn(); } catch (e) { console.error(`✖ ${name}`); throw e; } };

t('with the OS codec: written encrypted, read back, never plain (config.json and .bak)', () => {
  const d = fresh(); const s = make(d, CODEC);
  connect(s); s.data.settings.demo = true; s.save(); // a second save makes the .bak
  assert.ok(!disk(d).includes(TOKEN), 'plain token on disk');
  assert.ok(JSON.parse(fs.readFileSync(path.join(d, 'config.json'), 'utf8')).settings.telegram.tokenEnc);
  assert.strictEqual(s.tokenNotSaved, false);
  const back = make(d, CODEC); assert.strictEqual(back.data.settings.telegram.token, TOKEN); assert.strictEqual(back.data.settings.telegram.chatId, '42');
});
t('without a codec: the KEY is not written at all, works in memory, and the program knows to say so', () => {
  const d = fresh(); const s = make(d, null);
  connect(s); s.save();
  assert.ok(!disk(d).includes(TOKEN), 'plain token on disk');
  assert.strictEqual(s.tokenNotSaved, true);
  assert.strictEqual(s.data.settings.telegram.token, TOKEN, 'still usable until the program closes');
  const back = make(d, null); assert.strictEqual(back.data.settings.telegram.token, ''); assert.strictEqual(back.data.settings.telegram.chatId, '42');
});
t('a codec that refuses (encrypt throws / returns nothing) is treated as no codec', () => {
  for (const bad of [{ enc: () => { throw new Error('keychain locked'); }, dec: () => null }, { enc: () => null, dec: () => null }]) {
    const d = fresh(); const s = make(d, bad); connect(s);
    assert.ok(!disk(d).includes(TOKEN)); assert.strictEqual(s.tokenNotSaved, true);
  }
});
// an older version's folder: plain token in config.json, in the backup, in a broken copy and a left-over .tmp
const legacy = () => {
  const d = fresh();
  const cfg = { accounts: [{ id: 1, name: 'A' }], settings: { demo: false, telegram: { token: TOKEN, chatId: '42' } } };
  const text = JSON.stringify(cfg, null, 2);
  for (const f of ['config.json', 'config.json.bak', 'config.json.tmp', 'config.json.broken-1700000000000']) fs.writeFileSync(path.join(d, f), text);
  return d;
};
t('migration with the codec: the old plain token is kept, written encrypted, and every old copy is cleaned', () => {
  const d = legacy(); const s = make(d, CODEC);
  assert.strictEqual(s.data.settings.telegram.token, TOKEN); assert.strictEqual(s.needsScrub, true);
  s.save(); // main.js saves right after loading when needsScrub
  assert.ok(!disk(d).includes(TOKEN), 'a copy still holds the plain token');
  assert.strictEqual(make(d, CODEC).data.settings.telegram.token, TOKEN);
  assert.deepStrictEqual(make(d, CODEC).data.accounts, [{ id: 1, name: 'A' }], 'nothing else lost');
});
t('migration without a codec: the token works this session, and no file keeps it', () => {
  const d = legacy(); const s = make(d, null);
  assert.strictEqual(s.data.settings.telegram.token, TOKEN);
  s.save();
  assert.ok(!disk(d).includes(TOKEN)); assert.strictEqual(s.tokenNotSaved, true);
});
t('only the .bak still plain (config.json already encrypted): cleaned too', () => {
  const d = fresh(); const s = make(d, CODEC); connect(s);
  fs.writeFileSync(path.join(d, 'config.json.bak'), JSON.stringify({ settings: { telegram: { token: TOKEN, chatId: '42' } } }));
  const again = make(d, CODEC); assert.ok(again.needsScrub); again.save();
  assert.ok(!disk(d).includes(TOKEN));
});
t('a KEY saved on another PC / user: dropped (tokenLost), never a crash, never plain', () => {
  const d = fresh(); connect(make(d, CODEC));
  const s = make(d, OTHER_PC); assert.strictEqual(s.tokenLost, true); assert.strictEqual(s.data.settings.telegram.token, '');
  s.save(); assert.ok(!disk(d).includes(TOKEN));
});
t('the last guard looks only at the Telegram KEY: other "token" fields in the file are left alone', () => {
  assert.ok(hasPlainToken(JSON.stringify({ settings: { telegram: { token: 'x', chatId: '1' } } })));
  assert.ok(!hasPlainToken(JSON.stringify({ settings: { telegram: { token: '', chatId: '1' } }, accounts: [{ token: 'game-session' }] })));
  const d = fresh(); const s = make(d, null); s.data.accounts = [{ id: 1, token: 'game-session' }]; connect(s);
  assert.ok(fs.readFileSync(path.join(d, 'config.json'), 'utf8').includes('game-session'), 'the save went through');
});
t('the log never holds a KEY: in an error, a URL, an object', () => {
  const d = fresh(); logger.init(d);
  logger.warn('telegram remote:', new Error(`request to https://api.telegram.org/bot${TOKEN}/getUpdates failed`));
  logger.info({ telegram: { token: TOKEN } }); logger.info(`plain ${TOKEN} text`);
  const text = fs.readdirSync(logger.dir()).filter((f) => /\.log/.test(f)).map((f) => fs.readFileSync(path.join(logger.dir(), f), 'utf8')).join('');
  assert.ok(text.length > 0 && !text.includes(TOKEN), text);
  assert.ok(!logger.tail(50).includes(TOKEN));
  assert.ok(!logger.redactSecrets(`x ${TOKEN} y`).includes(TOKEN));
});

for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
Store.secretCodec = null;
console.log(`token storage tests passed (${n})`);
