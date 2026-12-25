// Fit the 36-bit time field: linear regression of field vs creation time for msg ids (ascending) and session ids (descending).
const fs = require('fs');
const path = require('path');

function upper36(id) {
  const p = id.split('_')[0];
  const K = id.slice(p.length + 1, p.length + 13);
  return Number(BigInt('0x' + K) / BigInt(4096));
}

// msg ids with approximate creation times: scan log lines for their context timestamps
const logDir = 'C:/Users/sober/.local/share/opencode/log';
const txt = fs.readFileSync(path.join(logDir, 'opencode.log'), 'utf8');
// find timestamps near each msg id occurrence
const msgIds = [...new Set((txt.match(/msg_[0-9a-f]{12}[0-9A-Za-z]{12}/g) || []))];
console.log('msg ids:', msgIds.length);
const samples = [];
for (const id of msgIds.slice(0, 40)) {
  const i = txt.indexOf(id);
  // look backwards up to 2000 chars for a time like 2026-07-01T21:14:40.123Z or epoch ms
  const back = txt.slice(Math.max(0, i - 2000), i);
  const mIso = [...back.matchAll(/20\d\d-\d\d-\d\dT([\d:.]+)Z/g)].pop();
  const mMs = [...back.matchAll(/"time":\{"created":(\d{13})/g)].pop();
  const mMs2 = [...back.matchAll(/time=(\d{13})/g)].pop();
  let t = null;
  if (mIso) { const d = new Date('2026-07-01T' + mIso[1]); t = d.getTime(); }
  else if (mMs) t = Number(mMs[1]);
  else if (mMs2) t = Number(mMs2[1]);
  if (t) samples.push({ id, t, f: upper36(id) });
}
console.log('samples with time:', samples.length);
for (const s of samples.slice(0, 10)) console.log(s.id, new Date(s.t).toISOString(), s.f);

if (samples.length >= 3) {
  // linear fit f = a*t + b
  const n = samples.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const s of samples) { sx += s.t; sy += s.f; sxx += s.t * s.t; sxy += s.t * s.f; }
  const a = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const b = (sy - a * sx) / n;
  console.log('fit: field =', a, '* t_ms +', b);
  console.log('  => t_ms = (field -', b, ')/', a);
  console.log('  implied epoch offset:', -b / a, 'ms =', new Date(-b / a).toISOString());
  // residual check
  for (const s of samples.slice(0, 5)) {
    const pred = a * s.t + b;
    console.log(s.id, 'actual', s.f, 'pred', Math.round(pred), 'diff', s.f - pred);
  }
}