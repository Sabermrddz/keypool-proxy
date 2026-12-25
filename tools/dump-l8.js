// Find L8 (the id-body generator) and verify S6 timestamp decoding against real session ids.
const fs = require('fs');
const buf = fs.readFileSync('C:/Users/sober/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe');
const s = buf.toString('latin1');

// 1) L8 definition
for (const name of ['L8']) {
  const re = new RegExp('(function ' + name + '\\b|' + name + '=\\(|' + name + '=function|const ' + name + '=|let ' + name + '=|var ' + name + '=)', 'g');
  let m, n = 0;
  while (n < 5 && (m = re.exec(s)) !== null) {
    n++;
    console.log('--- ' + name + ' @' + m.index);
    console.log(s.slice(m.index - 50, m.index + 600).replace(/[^\x20-\x7e\n]/g, '.'));
    console.log('');
  }
  if (!n) console.log(name + ' def not found');
}

// 2) decode timestamps of real ids using S6 logic
function s6(id) {
  const p = id.split('_')[0];
  const K = id.slice(p.length + 1, p.length + 13);
  if (!/^[0-9a-fA-F]{12}$/.test(K)) return 'NOT-HEX12:' + K;
  const Y = BigInt('0x' + K);
  return Number(Y / BigInt(4096));
}
const ids = [
  'ses_0e0774a7ffferq28e93lAl33YM',
  'ses_0e074f437ffeN0LXB22kiOzIOw',
  'ses_d5c88de14ffePZYE2Z5OpahjVO',
  'ses_10759a57effeXXXXXXXXXXXXXXX',
];
console.log('=== S6 decode of real ids (ms since epoch) ===');
for (const id of ids) {
  const t = s6(id);
  console.log(id, '->', t, typeof t === 'number' && isFinite(t) ? new Date(t).toISOString() : '');
}