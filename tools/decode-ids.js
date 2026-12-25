// Empirical: decode 60-bit fields of real ids vs known creation times; inspect msg_ id bodies.
const fs = require('fs');
const path = require('path');

function field(id) {
  const p = id.split('_')[0];
  const K = id.slice(p.length + 1, p.length + 13);
  if (!/^[0-9a-fA-F]{12}$/.test(K)) return { K, hex: false };
  const Y = BigInt('0x' + K);
  return { K, hex: true, Y: Y.toString(), ms: Number(Y / BigInt(4096)), low12: Number(Y % BigInt(4096)) };
}

// 1) msg_ ids from log bodies (captured request ids are msg_...?) and from db-ish sources:
//    scan the newest log file for msg_ ids
const logDir = 'C:/Users/sober/.local/share/opencode/log';
const files = fs.readdirSync(logDir).filter(f => f.endsWith('.log')).map(f => ({ f, t: fs.statSync(path.join(logDir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
console.log('newest logs:', files.slice(0, 3).map(x => x.f).join(', '));
const txt = fs.readFileSync(path.join(logDir, files[0].f), 'utf8');
const msgIds = [...new Set((txt.match(/msg_[0-9A-Za-z]{20,30}/g) || []))].slice(0, 5);
console.log('msg ids found:', msgIds.length);
for (const id of msgIds) console.log(' ', id, JSON.stringify(field(id)));

// 2) session ids with known creation times (from earlier log forensics)
const known = [
  ['ses_0e0774a7ffferq28e93lAl33YM', Date.parse('2026-07-01T21:14:40Z')],
  ['ses_0e074f437ffeN0LXB22kiOzIOw', Date.parse('2026-07-01T21:17:14Z')],
];
console.log('=== session field decode vs creation time ===');
for (const [id, t] of known) {
  const f = field(id);
  console.log(id, 'created', new Date(t).toISOString());
  console.log('  K=', f.K, 'ms(field)=', f.ms, 'low12=', f.low12);
  if (f.hex) {
    console.log('  T0 = t + field_ms =', t + f.ms, new Date(t + f.ms).toISOString());
    console.log('  t - field_ms      =', t - f.ms, new Date(t - f.ms).toISOString());
  }
}
// third: d5c88 (old fallback session)
console.log('ses_d5c88de14ffePZYE2Z5OpahjVO', JSON.stringify(field('ses_d5c88de14ffePZYE2Z5OpahjVO')));
console.log('ses_10759a57effe00000000000000', JSON.stringify(field('ses_10759a57effe00000000000000')));