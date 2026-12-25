// Find chunk-p901gcr4's own region in the bundle and scan it for the id encoder.
const fs = require('fs');
const buf = fs.readFileSync('C:/Users/sober/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe');
const s = buf.toString('latin1');

// chunk definition markers look like:  B:/~BUN/root/chunk-XXXX.js.// @bun
const marker = 'chunk-p901gcr4.js';
let idx = 0; const hits = [];
while ((idx = s.indexOf(marker, idx)) !== null) { hits.push(idx); idx += marker.length; }
console.log('chunk-p901gcr4 mentions:', hits.length, hits.slice(0, 20).join(','));

// The definition site is followed by '.// @bun'
for (const h of hits) {
  const after = s.slice(h, h + 60);
  if (/chunk-p901gcr4\.js\.\/\/@bun|chunk-p901gcr4\.js\./.test(after) || after.startsWith(marker + './/')) {
    console.log('DEFINITION at', h, JSON.stringify(after.slice(0, 40)));
  }
}