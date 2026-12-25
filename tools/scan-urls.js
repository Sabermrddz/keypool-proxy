// Extract every http(s)/ws URL embedded in the opencode.exe JS bundle.
const fs = require('fs');
const buf = fs.readFileSync('C:/Users/sober/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe');
const s = buf.toString('latin1');
const urls = new Set();
const re = /(?:https?|wss?):\/\/[A-Za-z0-9.\-]+(?::\d+)?(?:\/[A-Za-z0-9_\-\.%\/~:?=&#,+]*)?/g;
let m;
while ((m = re.exec(s)) !== null) urls.add(m[0]);
const all = [...urls].sort();
console.log('total unique urls:', all.length);
console.log('--- opencode-related ---');
for (const u of all) if (/opencode/i.test(u)) console.log(u);
console.log('--- other (first 60) ---');
let n = 0;
for (const u of all) { if (!/opencode/i.test(u) && n < 60) { console.log(u); n++; } }