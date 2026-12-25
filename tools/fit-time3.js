// Authoritative fit: session/message id 36-bit fields vs time_created from opencode.db
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('C:/Users/sober/.local/share/opencode/opencode.db', { readOnly: true });

function upper36(id) {
  const p = id.split('_')[0];
  const K = id.slice(p.length + 1, p.length + 13);
  if (!/^[0-9a-fA-F]{12}$/.test(K)) return null;
  return Number(BigInt('0x' + K) / BigInt(4096));
}
function marker(id) {
  const K = id.slice(id.indexOf('_') + 1, id.indexOf('_') + 13);
  return /^[0-9a-fA-F]{12}$/.test(K) ? K.slice(9) : null;
}

function fit(table, idCol, timeCol, limit) {
  const rows = db.prepare(`SELECT ${idCol} id, ${timeCol} t FROM ${table} WHERE ${idCol} LIKE '${idCol.split('_')[0].startsWith('ses') ? 'ses_' : 'msg_'}%' AND ${timeCol} IS NOT NULL ORDER BY ${timeCol} ASC LIMIT ${limit}`).all();
  const samples = [];
  for (const r of rows) {
    const f = upper36(r.id);
    if (f === null) continue;
    let t = r.t;
    if (typeof t === 'string') t = Date.parse(t);
    if (Number.isFinite(t)) samples.push({ id: r.id, t, f, m: marker(r.id) });
  }
  console.log(`=== ${table}: ${samples.length} samples ===`);
  if (samples.length < 3) return;
  console.log('first:', new Date(samples[0].t).toISOString(), samples[0].id, samples[0].f);
  console.log('last: ', new Date(samples[samples.length - 1].t).toISOString(), samples[samples.length - 1].id, samples[samples.length - 1].f);
  const markers = [...new Set(samples.map(s => s.m))];
  console.log('markers seen:', markers.join(','));
  const n = samples.length;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const s of samples) { sx += s.t; sy += s.f; sxx += s.t * s.t; sxy += s.t * s.f; }
  const a = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const b = (sy - a * sx) / n;
  let worst = 0;
  for (const s of samples) worst = Math.max(worst, Math.abs(s.f - (a * s.t + b)));
  console.log(`linear fit: field = ${a.toExponential(6)} * t_ms + ${b.toExponential(6)}   max|resid| = ${worst.toFixed(0)}`);
  console.log(`  slope per second: ${(a * 1000).toFixed(3)}   zero-crossing t: ${new Date(-b / a).toISOString()}`);
  // also check monotonic direction
  let inc = 0, dec = 0;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i].t > samples[i - 1].t) {
      if (samples[i].f > samples[i - 1].f) inc++; else if (samples[i].f < samples[i - 1].f) dec++;
    }
  }
  console.log(`  direction: ${inc} increasing pairs, ${dec} decreasing pairs`);
}

fit('session', 'id', 'time_created', 2000);
fit('message', 'id', 'time_created', 2000);