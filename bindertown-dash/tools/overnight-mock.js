// Writes a mock "last night" journal for 3 accounts (no game, no real account), to try the 🌙 page:
//   node tools/overnight-mock.js <userData folder>      (the folder ⚙ ตั้งค่า -> "เปิดโฟลเดอร์ข้อมูล" opens)
// then in BinderDash: accounts 1, 2, 3 exist -> press 🌙 เมื่อคืน.
//   account 1: online all night, Gold from kills + NPC sales, junk in the bag
//   account 2: dropped by the server 01:10-01:25, came back by itself, one market collect (fee paid)
//   account 3: nothing written 23:00-06:00 (as if the app was closed) -> "ไม่มีข้อมูล" for those hours, not 0
// Lines already there are kept; running it twice writes the same lines again and the page still counts them once.
const fs = require('fs');
const path = require('path');
const { nightWindow, dayFile } = require('../src/features/overnight');

const dir = process.argv[2];
if (!dir) { console.error('usage: node tools/overnight-mock.js <userData folder>'); process.exit(2); }
const w = nightWindow(Date.now(), '22:00', '08:00');
const at = (hoursAfterStart) => w.from + Math.round(hoursAfterStart * 3600000);
const MIN = 60000;
const files = new Map();
for (let t = w.from - 30 * MIN; t <= Math.min(w.to + 30 * MIN, Date.now()); t += MIN) {
  const a = {};
  a[1] = { s: 'online', g: { kill: 12, npc: (t / MIN) % 10 === 0 ? 4800 : 0 }, uv: 20000 + Math.round((t - w.from) / MIN) * 30 };
  const down = t >= at(3 + 10 / 60) && t < at(3 + 25 / 60);
  a[2] = { s: down ? (t < at(3 + 13 / 60) ? 'disconnected' : 'reconnecting') : 'online', uv: 5400 };
  if (t === at(5)) { a[2].g = { market: 1250000 }; a[2].fee = 12500; }
  if (!(t > at(1) && t < at(8))) a[3] = { s: t >= at(8) && t < at(8) + 3 * MIN ? 'loading' : 'online', g: { salvage: 35 } };
  const f = dayFile(t);
  files.set(f, (files.get(f) || '') + JSON.stringify({ t, a }) + '\n');
}
const out = path.join(dir, 'journal');
fs.mkdirSync(out, { recursive: true });
for (const [f, text] of files) fs.appendFileSync(path.join(out, f), text);
console.log(`mock night ${new Date(w.from).toLocaleString()} -> ${new Date(w.to).toLocaleString()} written to ${out} (${[...files.keys()].join(', ')})`);
