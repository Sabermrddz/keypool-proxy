// Verify: marker12 == (4095 - counter) for descending, counter for ascending; correlate with time_created ms digit.
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('C:/Users/sober/.local/share/opencode/opencode.db', { readOnly: true });

function parts(id) {
  const u = id.indexOf('_');
  const K = id.slice(u + 1, u + 13);
  const Y = BigInt('0x' + K);
  return { field: Y / 4096n, counter: Y % 4096n, hex: K };
}

// sessions (descending)
const sess = db.prepare('SELECT id, time_created t FROM session ORDER BY t ASC').all();
let ok = 0, bad = 0; const rows = [];
for (const r of sess) {
  const p = parts(r.id);
  const tMod = BigInt(r.t) % (1n << 36n);
  const expectField = (1n << 36n) - 1n - tMod; // descending
  const match = p.field === expectField;
  match ? ok++ : bad++;
  rows.push({ t: r.t, ms: r.t % 1000, counter: Number(p.counter), fieldMatch: match, id: r.id.slice(0, 20) });
}
console.log(`sessions: field-match ${ok}/${sess.length}, mismatch ${bad}`);
for (const r of rows.slice(0, 12)) console.log(JSON.stringify(r));
// counter distribution
const cd = {};
for (const r of rows) cd[r.counter] = (cd[r.counter] || 0) + 1;
console.log('counter distribution:', JSON.stringify(cd));

// messages (ascending)
const msgs = db.prepare('SELECT id, time_created t FROM message ORDER BY t ASC').all();
let ok2 = 0, bad2 = 0; const cd2 = {}; const mism = [];
for (const r of msgs) {
  const p = parts(r.id);
  const tMod = BigInt(r.t) % (1n << 36n);
  const match = p.field === tMod;
  match ? ok2++ : bad2++;
  if (!match && mism.length < 8) mism.push({ t: r.t, idField: String(p.field), tMod: String(tMod), counter: Number(p.counter) });
  cd2[Number(p.counter)] = (cd2[Number(p.counter)] || 0) + 1;
}
console.log(`messages: field-match ${ok2}/${msgs.length}, mismatch ${bad2}`);
console.log('msg counter distribution:', JSON.stringify(cd2));
if (mism.length) console.log('mismatches:', JSON.stringify(mism, null, 1));