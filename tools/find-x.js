// Locate $x (the L8 encoder) exported from chunk-p901gcr4.js — find its export-map entry and function body.
const fs = require('fs');
const buf = fs.readFileSync('C:/Users/sober/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe');
const s = buf.toString('latin1');

// export maps look like: v0(NAME,{...,$x:()=>LOCALFN,...})
const re = /\$x:\(\)=>([A-Za-z0-9_$]+)/g;
let m;
const found = [];
while ((m = re.exec(s)) !== null) {
  found.push({ at: m.index, fn: m[1] });
}
console.log('$x export entries:', found.length);
for (const f of found.slice(0, 10)) {
  console.log('--- @' + f.at, 'fn=' + f.fn);
  console.log(s.slice(f.at - 200, f.at + 100).replace(/[^\x20-\x7e\n]/g, '.'));
}