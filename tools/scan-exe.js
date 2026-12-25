// Grep the compiled opencode.exe (JS embedded as text) for session machinery.
const fs = require('fs');
const buf = fs.readFileSync('C:/Users/sober/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe');
console.log('exe MB:', (buf.length / 1048576).toFixed(1));
function scan(lit, label, limit = 3, win = 130) {
  let idx = 0, n = 0, out = [];
  while (out.length < limit) {
    idx = buf.indexOf(lit, idx); if (idx < 0) break; n++;
    const s = buf.slice(Math.max(0, idx - win), idx + lit.length + win).toString('latin1').replace(/[^\x20-\x7e]/g, '.');
    out.push('@' + idx + ' ' + s); idx += lit.length;
  }
  console.log('== ' + label + ' (' + lit + ') shown=' + out.length);
  for (const o of out) console.log('  ' + o);
}
scan('sessionID:', 'sessionID assign');
scan('Identifier', 'Identifier');
scan('descending', 'descending');
scan('createSession', 'createSession', 2);
scan('/v1/', 'v1 paths', 6);
scan('sessions', 'sessions word', 6);
scan('session.affected', 'session.affected');
scan('x-session-affinity', 'affinity hdr');