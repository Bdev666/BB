// Connecting the Telegram bot: the chat is found from a message sent WHILE the program waits (the old one looked once at what was
// already there: a START pressed more than a day before, or none, gave "ไม่เจอแชท"). Runs src/telegram.js against a fake Bot API.
const assert = require('assert');
const http = require('http');
let webhook = 'https://other.example/hook'; let msgAt = 0; let deleted = false;
function fakeApi(req, res) {
  let body = ''; req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const m = req.url.split('/').pop(); const b = body ? JSON.parse(body) : {};
    const ok = (result) => res.end(JSON.stringify({ ok: true, result }));
    if (req.url.includes('/botBAD')) { res.statusCode = 401; return res.end(JSON.stringify({ ok: false, description: 'Unauthorized' })); }
    if (m === 'getMe') return ok({ username: 'my_farm_bot', first_name: 'Farm' });
    if (m === 'getWebhookInfo') return ok({ url: webhook });
    if (m === 'deleteWebhook') { webhook = ''; deleted = true; return ok(true); }
    if (m === 'getUpdates') {
      if (webhook) { res.statusCode = 409; return res.end(JSON.stringify({ ok: false, description: 'Conflict: can\'t use getUpdates method while webhook is active' })); }
      const ready = msgAt && Date.now() >= msgAt;
      if (ready && !(b.offset > 7)) return ok([{ update_id: 7, message: { chat: { id: 4242, type: 'private' }, text: 'hi' } }]);
      if (!b.timeout) return ok([]);
      return setTimeout(() => ok(Date.now() >= msgAt && !(b.offset > 7) ? [{ update_id: 7, message: { chat: { id: 4242, type: 'private' }, text: 'hi' } }] : []), Math.min(300, b.timeout * 1000));
    }
    return ok(true);
  });
}

// Keep the real HTTP test by default. Sandboxed runs can exercise the same handler without opening a port.
if (process.env.BINDERDASH_TEST_IN_MEMORY === '1') {
  console.log('Telegram test transport: in memory (HTTP socket not tested)');
  global.fetch = (url, options) => new Promise((resolve) => {
    const req = new (require('node:events').EventEmitter)();
    req.url = new URL(url).pathname;
    fakeApi(req, { statusCode: 200, end(body) { resolve(new Response(body, { status: this.statusCode })); } });
    req.emit('data', options.body);
    req.emit('end');
  });
  run('http://127.0.0.1');
} else {
  const srv = http.createServer(fakeApi);
  srv.listen(0, '127.0.0.1', () => run(`http://127.0.0.1:${srv.address().port}`));
}

async function run(api) {
  process.env.BINDERDASH_TG_API = api;
  const tg = require('../src/telegram');
  try {
    assert.deepStrictEqual(await tg.botInfo('1:AAA'), { username: 'my_farm_bot', name: 'Farm' });
    await assert.rejects(tg.botInfo('BAD'), /Unauthorized/);
    assert.strictEqual(await tg.findChatId('1:AAA', 0), null, 'nothing sent yet, no wait: not found');
    assert.ok(deleted, 'a webhook from another program is removed (it hides every message)');
    msgAt = Date.now() + 500; // the player types "hi" half a second later
    assert.strictEqual(await tg.findChatId('1:AAA', 5000), '4242');
    console.log('telegram tests passed');
    process.exit(0);
  } catch (e) { console.error(e); process.exit(1); }
}
