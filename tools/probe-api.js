// 1) Find code context around api.opencode.ai in the binary (what paths does CLI call?)
// 2) Probe api.opencode.ai with the account key for session endpoints.
const fs = require('fs');
const buf = fs.readFileSync('C:/Users/sober/AppData/Roaming/npm/node_modules/opencode-ai/bin/opencode.exe');
const s = buf.toString('latin1');
console.log('--- binary context around api.opencode.ai ---');
let idx = 0, n = 0;
const lit = 'api.opencode.ai';
while (n < 8) {
  idx = s.indexOf(lit, idx); if (idx < 0) break; n++;
  const ctx = s.slice(Math.max(0, idx - 150), idx + 200).replace(/[^\x20-\x7e]/g, '.');
  console.log('@' + idx + ' ' + ctx);
  idx += lit.length;
}
console.log('--- occurrences of "/session" path-ish strings near fetch/client code ---');
for (const p of ['"/session', '`/session', '"/sessions', '`/sessions', '/session/', 'sessionID:', '.session.create', '.session.list']) {
  let i = s.indexOf(p);
  if (i >= 0) console.log(p + ' @' + i + ' ' + s.slice(i, i + 120).replace(/[^\x20-\x7e]/g, '.'));
  else console.log(p + ' -> not found');
}

// --- HTTP probes ---
const envTxt = fs.readFileSync(__dirname + '/../.env', 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1].trim();
async function hit(method, url, body) {
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Authorization': 'Bearer ' + KEY, 'Content-Type': 'application/json', 'User-Agent': 'opencode/1.17.13' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20000)
    });
    const t = await res.text();
    console.log(`${method} ${url} -> ${res.status} ${t.slice(0, 160).replace(/\n/g, ' ')}`);
  } catch (e) { console.log(`${method} ${url} -> ERR ${e.message}`); }
}
(async () => {
  console.log('--- probing api.opencode.ai ---');
  await hit('GET', 'https://api.opencode.ai/');
  await hit('GET', 'https://api.opencode.ai/v1/sessions');
  await hit('GET', 'https://api.opencode.ai/sessions');
  await hit('GET', 'https://api.opencode.ai/v1/session');
  await hit('GET', 'https://api.opencode.ai/me');
  await hit('GET', 'https://api.opencode.ai/v1/me');
})();