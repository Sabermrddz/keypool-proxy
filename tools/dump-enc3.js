// Dump full encoder functions (all three copies) + prefix map + which module is live.
const fs = require('fs');
const buf = fs.readFileSync('C:/Users/sober/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe');
const s = buf.toString('latin1');

function dumpAt(anchor, back, fwd, label) {
  const i = s.indexOf(anchor);
  console.log(`=== ${label} @${i} ===`);
  console.log(s.slice(i - back, i + fwd).replace(/[^\x20-\x7e\n]/g, '.'));
  console.log();
}

// copy 1: bun-compiled near Identifier chunk (@109495286 region)
dumpAt('descending:()=>o8,create:()=>t8', 100, 1400, 'COPY-A (bun, near 109.49M)');
// copy 2: source-form @155477384
dumpAt('function sR(e,t,n)', 700, 1600, 'COPY-B (source-form, 155.47M)');
// copy 3: @155482489
dumpAt('const Yje=26', 200, 1200, 'COPY-C (155.48M)');