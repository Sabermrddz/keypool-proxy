// Fixed search: chunk-p901gcr4 def site, base62 alphabet literals, time-encoding sites.
const fs = require('fs');
const buf = fs.readFileSync('C:/Users/sober/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe');
console.log('exe size:', buf.length);
const s = buf.toString('latin1');
console.log('loaded', s.length);

function findAll(needle, from, to) {
  const out = [];
  let i = from || 0;
  while (true) {
    const j = s.indexOf(needle, i);
    if (j === -1 || (to && j > to)) break;
    out.push(j);
    i = j + 1;
    if (out.length > 50) break;
  }
  return out;
}

// 1) chunk def sites for p901gcr4
const hits = findAll('chunk-p901gcr4', 0);
console.log('p901gcr4 mentions:', hits.length);
for (const h of hits.slice(0, 8)) {
  const ctx = s.slice(h - 30, h + 60).replace(/[^\x20-\x7e]/g, '.');
  console.log('  @' + h, JSON.stringify(ctx));
}

// 2) exact-62 alphanumeric string literals (potential base62 alphabets)
const re62 = /["']([0-9A-Za-z]{62})["']/g;
let m, n62 = 0;
while ((m = re62.exec(s)) !== null && n62 < 10) {
  n62++;
  console.log('ALPHABET? @' + m.index, JSON.stringify(m[1]));
}
console.log('62-literal hits:', n62);

// 3) Date.now() within 300 chars of toString(16)
const reDN = /Date\.now\(\)/g;
let near = 0;
while ((m = reDN.exec(s)) !== null && near < 10) {
  const win = s.slice(Math.max(0, m.index - 300), m.index + 300);
  if (win.includes('toString(16)') || win.includes('toString(36)')) {
    near++;
    console.log('Date.now near toString @' + m.index);
    console.log(s.slice(m.index - 250, m.index + 250).replace(/[^\x20-\x7e\n]/g, '.'));
    console.log('---');
  }
}
console.log('done');