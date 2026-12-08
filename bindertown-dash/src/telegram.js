// Telegram (bot made with @BotFather): notifications out, and — when switched on in
// Settings — commands in from the owner's chat only (remote control from a phone).
// BINDERDASH_TG_API can point at a stand-in server for testing; normally it's Telegram.
const API = (process.env.BINDERDASH_TG_API || 'https://api.telegram.org').replace(/\/+$/, '') + '/bot';

async function call(token, method, body, signal) {
  const res = await fetch(`${API}${token}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
    signal,
  });
  const json = await res.json().catch(() => ({}));
  if (!json.ok) throw new Error(json.description || `HTTP ${res.status}`);
  return json.result;
}

// The bot behind a KEY (its @name, so the player knows which chat to open); null = wrong KEY
async function botInfo(token) {
  const me = await call(token, 'getMe', {});
  return me ? { username: me.username || '', name: me.first_name || '' } : null;
}

// Find the chat of whoever messages the bot. Looks at what is waiting first, then waits up to waitMs for a new message.
// Telegram keeps a message only 24 hours and the START button shows only the first time, so "pressed START yesterday" found nothing:
// now any message sent while this waits counts. A webhook (set by another program) would hide every message: removed first.
const chatOf = (u) => { const m = u.message || u.edited_message || u.my_chat_member || (u.callback_query && u.callback_query.message); return m && m.chat && m.chat.type === 'private' ? String(m.chat.id) : m && m.chat ? String(m.chat.id) : null; };
async function findChatId(token, waitMs = 0) {
  try { const wh = await call(token, 'getWebhookInfo', {}); if (wh && wh.url) await call(token, 'deleteWebhook', {}); } catch { /* the poll below says what is wrong */ }
  let updates = await call(token, 'getUpdates', { timeout: 0 });
  for (let i = updates.length - 1; i >= 0; i--) { const c = chatOf(updates[i]); if (c) return c; }
  let offset = updates.length ? updates[updates.length - 1].update_id + 1 : 0;
  const end = Date.now() + waitMs;
  while (Date.now() < end) {
    const left = Math.max(1, Math.min(20, Math.round((end - Date.now()) / 1000)));
    updates = await call(token, 'getUpdates', { offset, timeout: left }); // eslint-disable-line no-await-in-loop
    for (const u of updates) { offset = u.update_id + 1; const c = chatOf(u); if (c) return c; }
  }
  return null;
}

// markup: buttons under the chat box (a reply keyboard), so the phone can tap instead of type
async function send(token, chatId, text, markup) {
  if (!token || !chatId) return;
  await call(token, 'sendMessage', { chat_id: chatId, text: String(text).slice(0, 4000), ...(markup ? { reply_markup: markup } : {}) });
}

// a picture (the game screen) with a caption
async function sendPhoto(token, chatId, jpeg, caption = '') {
  const form = new FormData();
  form.append('chat_id', String(chatId)); if (caption) form.append('caption', String(caption).slice(0, 1000));
  form.append('photo', new Blob([jpeg], { type: 'image/jpeg' }), 'game.jpg');
  const res = await fetch(`${API}${token}/sendPhoto`, { method: 'POST', body: form });
  const json = await res.json().catch(() => ({}));
  if (!json.ok) throw new Error(json.description || `HTTP ${res.status}`);
  return json.result;
}
// the "/" menu in the Telegram app
const setCommands = (token, commands) => call(token, 'setMyCommands', { commands });

// Long-polls the bot for messages. Only messages from `chatId` reach `onCommand`;
// anything else is ignored (and reported through `onIgnored`, for the log).
class Remote {
  constructor({ onCommand, onIgnored, onError }) {
    this.onCommand = onCommand;
    this.onIgnored = onIgnored || (() => {});
    this.onError = onError || (() => {});
    this.running = false;
    this.offset = 0;
    this.abort = null;
  }

  start(token, chatId) {
    if (this.running && this.token === token && this.chatId === chatId) return;
    this.stop();
    this.token = token;
    this.chatId = String(chatId);
    this.running = true;
    this.loop();
  }

  stop() {
    this.running = false;
    if (this.abort) this.abort.abort();
    this.abort = null;
  }

  async loop() {
    // skip whatever was sent while BinderDash was closed: old commands shouldn't run now
    try {
      const old = await call(this.token, 'getUpdates', { offset: -1, timeout: 0 });
      if (old.length) this.offset = old[old.length - 1].update_id + 1;
    } catch (err) { this.onError(err); }
    while (this.running) {
      this.abort = new AbortController();
      try {
        // eslint-disable-next-line no-await-in-loop
        const updates = await call(this.token, 'getUpdates', { offset: this.offset, timeout: 25, allowed_updates: ['message'] }, this.abort.signal);
        for (const u of updates) {
          this.offset = u.update_id + 1;
          const m = u.message;
          if (!m || typeof m.text !== 'string') continue;
          if (String(m.chat && m.chat.id) !== this.chatId) { this.onIgnored(m); continue; }
          let reply;
          // eslint-disable-next-line no-await-in-loop
          try { reply = await this.onCommand(m.text.trim()); } catch (err) { reply = `ทำไม่สำเร็จ: ${err.message || err}`; }
          // eslint-disable-next-line no-await-in-loop
          if (reply) await send(this.token, this.chatId, typeof reply === 'object' ? reply.text : reply, typeof reply === 'object' ? reply.markup : undefined).catch((err) => this.onError(err));
        }
      } catch (err) {
        if (!this.running) break;
        this.onError(err);
        // eslint-disable-next-line no-await-in-loop
        await new Promise((r) => setTimeout(r, 5000));
      }
    }
  }
}

module.exports = { findChatId, botInfo, send, sendPhoto, setCommands, Remote };
