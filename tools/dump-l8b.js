// Find the chunk-local L8 used by I8 (@~102512442) — search definitions near the Identifier chunk.
const fs = require('fs');
const buf = fs.readFileSync('C:/Users/sober/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe');
const s = buf.toString('latin1');
const lo = 102300000, hi = 102600000;
const win = s.slice(lo, hi);
const re = /L8\s*=/g;
let m;
while ((m = re.exec(win)) !== null) {
  const abs = lo + m.index;
  const ctx = s.slice(abs - 80, abs + 700).replace(/[^\x20-\x7e\n]/g, '.');
  console.log('--- L8= @' + abs);
  console.log(ctx);
  console.log('');
}
// also search for the alphabet/encoding hints in that chunk: 'toString(36)', 'toString(16)', charCodeAt tables
for (const hint of ['toString(36)', 'toString(16)', 'fromCharCode', 'charCodeAt']) {
  let i = lo, n = 0;
  while (n < 3) {
    i = s.indexOf(hint, i); if (i < 0 || i > hi) break; n++;
    console.log('~~~ ' + hint + ' @' + i + ' ' + s.slice(i - 60, i + 100).replace(/[^\x20-\x7e\n]/g, '.'));
    i += hint.length;
  }
}