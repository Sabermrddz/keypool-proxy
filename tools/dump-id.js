// Find the Identifier implementation (k6/w6/I8/S6) near @102512015 and any base62 alphabet literal.
const fs = require('fs');
const buf = fs.readFileSync('C:/Users/sober/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe');
const s = buf.toString('latin1');

// 1) context around the module export map
const anchor = 'descending:()=>k6';
const ai = s.indexOf(anchor);
console.log('anchor @', ai);
if (ai >= 0) {
  // definitions usually precede the export map in the same chunk; scan a 30KB window before it
  const win = s.slice(Math.max(0, ai - 30000), ai + 500);
  for (const name of ['k6', 'w6', 'I8', 'S6']) {
    let i = -1, n = 0;
    const re = new RegExp('(function ' + name + '\\b|' + name + '=\\(|' + name + '=function|' + name + ':\\(|const ' + name + '=|let ' + name + '=|var ' + name + '=)', 'g');
    let m;
    while (n < 4 && (m = re.exec(win)) !== null) {
      n++;
      const abs = Math.max(0, ai - 30000) + m.index;
      console.log('--- ' + name + ' @' + abs);
      console.log(s.slice(abs - 100, abs + 400).replace(/[^\x20-\x7e\n]/g, '.'));
    }
    if (n === 0) console.log('--- ' + name + ' def not found in window');
  }
}

// 2) base62-ish alphabet literals (long strings mixing digits+letters)
console.log('=== alphabet candidates ===');
const re2 = /["']([0-9A-Za-z_\-]{40,90})["']/g;
let m2, seen = 0;
while ((m2 = re2.exec(s)) !== null && seen < 20) {
  const v = m2[1];
  const hasD = /[0-9]/.test(v), hasU = /[A-Z]/.test(v), hasL = /[a-z]/.test(v);
  if (hasD && hasU && hasL) { console.log('@' + m2.index + ' ' + v); seen++; }
}
if (!seen) console.log('(none)');