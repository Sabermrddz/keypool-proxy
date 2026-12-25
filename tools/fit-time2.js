// Clean fit: session storage files have exact creation times; correlate with 36-bit fields.
const fs = require('fs');
const path = require('path');

const dir = 'C:/Users/sober/.local/share/opencode/storage/session';
const files = fs.readdirSync(dir).filter(f => /^ses_.+\.json$/.test(f));
console.log('session files:', files.length);

function upper36(id) {
  const K = id.slice(4, 16);
  return Number(BigInt('0x' + K) / BigInt(4096));
}

const samples = [];
for (const f of files) {
  const id = f.replace(/\.json$/, '');
  let t = null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    // try common shapes
    t = j.time?.created ?? j.created ?? j.info?.time?.created ?? null;
    if (typeof t === 'string') t = Date.parse(t);
  } catch {}
  if (t && /^ses_[0-9a-f]{12}/.test(id)) samples.push({ id, t, f: upper36(id) });
}
console.log('samples:', samples.length);
samples.sort((a, b) => a.t - b.t);
for (const s of samples.slice(0, 6)) console.log(new Date(s.t).toISOString(), s.id, s.f);
console.log('...');
for (const s of samples.slice(-6)) console.log(new Date(s.t).toISOString(), s.id, s.f);

if (samples.length >= 4) {
  const n = samples.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const s of samples) { sx += s.t; sy += s.f; sxx += s.t * s.t; sxy += s.t * s.f; }
  const a = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const b = (sy - a * sx) / n;
  console.log('FIT: field =', a.toExponential(6), '* t_ms +', b.toExponential(6));
  console.log('  epoch (field=0):', new Date(-b / a).toISOString(), ' slope*1000:', a * 1000);
  let worst = 0;
  for (const s of samples) {
    const pred = a * s.t + b;
    worst = Math.max(worst, Math.abs(s.f - pred));
  }
  console.log('  max abs residual:', worst);
  // also try: field = C - t (descending) and field = (t0 - t)/k
  const a2 = -a, b2 = 0; // placeholder
  // descending hypothesis: field = C - t_ms  => fit with x = -t
  let sx2 = 0, sy2 = 0, sxx2 = 0, sxy2 = 0;
  for (const s of samples) { const x = -s.t; sx2 += x; sy2 += s.f; sxx2 += x * x; sxy2 += x * s.f; }
  const a3 = (n * sxy2 - sx2 * sy2) / (n * sxx2 - sx2 * sx2);
  const b3 = (sy2 - a3 * sx2) / n;
  let worst3 = 0;
  for (const s of samples) worst3 = Math.max(worst3, Math.abs(s.f - (a3 * -s.t + b3)));
  console.log('DESC fit: field =', a3.toExponential(6), '* (-t_ms) +', b3.toExponential(6), ' maxres', worst3);
}