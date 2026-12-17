const HUB = require('../core/hub');

// ---------- the 🤖 assistant as a real AI (17 Dec, the player: "talk about anything, give orders like any AI today") ----------
// Claude (the player's own API key, kept on this PC only) answers in plain Thai, about anything. To act in the game it uses the same
// commands as Telegram (HUB.remoteCommand), so every existing safety rule still holds:
//   · salvage / scrap / recall / restart only show a preview; they run when the PLAYER types "ยืนยัน" (the AI cannot confirm for them)
//   · commands the player must type themselves: chatting to other players (/say), refine (/refine), skill spam (/spam)
//   · locks, marks, diamonds, walking: the program's own guards (guard.js, auditor.js) refuse whatever the command
// The loop runs here (the tools are this PC's game windows); the conversation is kept in memory, append-only, the last turns only.
const MODEL = 'claude-opus-5-5';
const MAX_TURNS = 24; // user turns kept (each with its tool calls)
const MAX_STEPS = 8; // tool rounds per question
const CONFIRM = /^\/(salvage|scrap|restart|recall)\b/i;
const PLAYER_ONLY = /^\/(say|refine|spam)\b/i;

let client = null; let clientKey = '';
let history = []; // Anthropic MessageParam[], append-only
let busy = false;

function sdk() {
  const key = String(HUB.store.data.settings.aiKey || '').trim();
  if (!key) return null;
  if (!client || clientKey !== key) {
    const A = require('@anthropic-ai/sdk'); const Anthropic = A.default || A;
    client = new Anthropic({ apiKey: key, timeout: 120000, maxRetries: 2 });
    clientKey = key;
  }
  return client;
}
HUB.aiReady = () => HUB.store.data.settings.aiChat !== false && !!String(HUB.store.data.settings.aiKey || '').trim();
HUB.aiBusy = () => busy;
HUB.aiReset = () => { history = []; return 'เริ่มบทสนทนาใหม่แล้ว'; };

const SYSTEM = () => [
  'คุณคือ "ผู้ช่วย" ในโปรแกรม BinderDash: โปรแกรมคุมหลายบัญชีของเกม Binder Town (เกม MMORPG บนเว็บ) ที่ผู้เล่นเปิดไว้บนคอมของเขา',
  'คุยกับผู้เล่นเป็นภาษาไทย สั้น กระชับ เป็นกันเอง คุยได้ทุกเรื่องเหมือน AI ทั่วไป (ถามความรู้ทั่วไป ช่วยคิด ช่วยเขียน ฯลฯ)',
  'เมื่อผู้เล่นถามเรื่องตัวละคร/เกม/ตลาด ให้ดูข้อมูลจริงด้วยเครื่องมือ game_command ก่อนตอบ อย่าเดาตัวเลข',
  'เมื่อผู้เล่นสั่งงาน ให้ทำด้วย game_command ได้หลายคำสั่งต่อกัน แล้วสรุปผลสั้นๆ ว่าทำอะไรไปและได้ผลอะไร',
  'คำสั่งที่ต้องยืนยัน (ย่อย/ถอนตลาด/เปิดโปรแกรมใหม่) จะได้แค่รายการให้ดู: บอกผู้เล่นว่าจะเกิดอะไร แล้วให้เขาพิมพ์ "ยืนยัน" เอง',
  'กฎที่ห้ามฝ่าเด็ดขาด: ห้ามใช้เพชรหรือเงินจริง · ห้ามปลดล็อก ขาย ย่อย หรือลงตลาดของที่ล็อก/มีเครื่องหมาย · ห้ามพิมพ์แชทคุยกับผู้เล่นคนอื่นแทนผู้เล่น',
  'โปรแกรมไม่เดินตัวละครไปไหนเอง (ผู้เล่นเลือกจุดฟาร์มเอง) · ไม่ตอบระบบเช็คคนจริงของเกมแทน',
  '',
  'คำสั่งที่ใช้ได้ (ใส่ใน game_command; เลขบัญชี = ลำดับบน Dashboard, all = ทุกบัญชี; ถ้าไม่ใส่ "/" จะตีความเป็นภาษาพูดแบบ Telegram):',
  HUB.remoteHelp ? HUB.remoteHelp() : '/status · /acc 1 · /money · /bag all · /listings all · /auto on|off all',
  '/scrap <บัญชี> | <ชื่อของ> — ย่อยของตามชื่อ (ดูก่อน แล้วผู้เล่นยืนยัน) · /keep add <ชื่อ> | /keep del <ชื่อ> | /keep — รายการของที่สั่งเก็บ',
].join('\n');

const TOOLS = [{
  name: 'game_command',
  description: 'Run one BinderDash command on the player\'s game accounts and get its text result (Thai). Use it to read live state (status, bag, money, listings, market prices, alerts) and to act (AUTO on/off, respawn, claim, junk, clean bag, settings, salvage previews). One command per call; call it several times for several steps.',
  input_schema: { type: 'object', properties: { command: { type: 'string', description: 'A slash command from the list in the system prompt, e.g. "/status" or "/auto on 1 2"' } }, required: ['command'], additionalProperties: false },
  strict: true,
}];

async function runTool(name, input) {
  if (name !== 'game_command') return { text: `ไม่รู้จักเครื่องมือ ${name}`, error: true };
  let cmd = String((input && input.command) || '').trim().slice(0, 300);
  if (!cmd) return { text: 'ไม่มีคำสั่ง', error: true };
  if (PLAYER_ONLY.test(cmd)) return { text: 'คำสั่งนี้ผู้เล่นต้องพิมพ์เอง (ขึ้นต้นด้วย /) ผู้ช่วยสั่งแทนไม่ได้', error: true };
  if (/^(ยืนยัน|ตกลง|ok|yes|ใช่|เอา|จัดไป|ได้)\s*$/i.test(cmd)) return { text: 'การยืนยันต้องให้ผู้เล่นพิมพ์เอง', error: true };
  const needsYes = CONFIRM.test(cmd);
  if (needsYes) cmd = cmd.replace(/\s+yes\s*$/i, ''); // only a preview: the player confirms
  let res;
  try { res = await HUB.remoteCommand(cmd); } catch (e) { return { text: `ทำไม่ได้: ${e.message}`, error: true }; }
  const text = typeof res === 'string' ? res : (res && (res.text || res.caption)) || 'ทำแล้ว';
  if (needsYes && /ยืนยัน/.test(text)) HUB.tgPending = { cmd, at: Date.now() };
  HUB.log.info(`ai: ${cmd.slice(0, 40)}`);
  return { text: text.slice(0, 6000) };
}

// the conversation is never edited (the model checks that earlier turns are unchanged): past MAX_TURNS questions it starts afresh
const turns = () => history.filter((m) => m.role === 'user' && typeof m.content === 'string').length;

HUB.aiAsk = async function aiAsk(text) {
  const c = sdk(); if (!c) return null;
  if (busy) return 'กำลังคิดคำถามก่อนหน้าอยู่ รอสักครู่';
  busy = true;
  if (turns() >= MAX_TURNS) history = [];
  const start = history.length;
  history.push({ role: 'user', content: text });
  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const r = await c.beta.messages.create({ // eslint-disable-line no-await-in-loop
        model: MODEL, max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default',
        output_config: { effort: 'low' }, // chat: fast answers
        system: [{ type: 'text', text: SYSTEM(), cache_control: { type: 'ephemeral' } }],
        tools: TOOLS, messages: history,
      });
      history.push({ role: 'assistant', content: r.content });
      const said = r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      if (r.stop_reason === 'refusal') return said || 'ขอโทษ เรื่องนี้ตอบไม่ได้';
      if (r.stop_reason !== 'tool_use') return said || (r.stop_reason === 'max_tokens' ? 'คำตอบยาวเกิน ลองถามให้แคบลง' : 'ทำแล้ว');
      const results = [];
      for (const b of r.content.filter((x) => x.type === 'tool_use')) {
        if (said) HUB.botSay('app', said);
        const out = await runTool(b.name, b.input); // eslint-disable-line no-await-in-loop
        results.push({ type: 'tool_result', tool_use_id: b.id, content: out.text, ...(out.error ? { is_error: true } : {}) });
      }
      history.push({ role: 'user', content: results });
    }
    return 'ใช้หลายขั้นตอนเกินไป ลองสั่งทีละเรื่อง';
  } catch (e) {
    history = history.slice(0, start); // a failed turn leaves no half conversation behind
    const A = require('@anthropic-ai/sdk'); const Anthropic = A.default || A;
    if (e instanceof Anthropic.AuthenticationError) return '❌ คีย์ AI ใช้ไม่ได้ ตรวจที่ ⚙ ตั้งค่า › ผู้ช่วย AI';
    if (e instanceof Anthropic.PermissionDeniedError) return '❌ คีย์นี้ไม่มีสิทธิ์ใช้โมเดลนี้';
    if (e instanceof Anthropic.RateLimitError) return '⏳ ใช้ AI ถี่เกินไป รอสักครู่แล้วลองใหม่';
    if (e instanceof Anthropic.APIConnectionError) return '📡 ต่อ AI ไม่ได้ (เน็ต?) ลองใหม่อีกครั้ง';
    if (e instanceof Anthropic.APIError) return `AI ตอบไม่ได้ (${e.status || '?'}) ลองใหม่อีกครั้ง`;
    HUB.log.warn(`ai: ${e.message}`);
    return `ทำไม่ได้: ${e.message}`;
  } finally { busy = false; }
};
HUB.aiAsk.__runTool = runTool; // for the tests
HUB.aiAsk.__history = () => history;
HUB.aiAsk.__setClient = (c, key = 'test') => { client = c; clientKey = key; };
