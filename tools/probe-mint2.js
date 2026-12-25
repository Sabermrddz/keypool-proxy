'use strict';
// Follow-up probe: WHAT does the gateway actually validate inside a session id?
// probe-mint.js showed: exact-algorithm minted ids -> 200; random 24-char
// ids -> 429. Candidate checks: (a) hex12 field must be valid lowercase hex,
// (b) counter marker (descending sessions show "ffe"), (c) embedded timestamp
// plausibility (would explain "old log sessions rejected, recent accepted").
//
//   T1 age-30d   : exact mint but timestamp = now - 30 days (descending)
//   T2 age-400d  : exact mint but timestamp = now - 400 days (descending)
//   T3 ascending : exact mint but ASCENDING (hex tail "001", not "ffe")
//   T4 future    : exact mint but timestamp = now + 1 day (descending)
//
// All keep valid hex12 + base62 tail; only one property varies each time.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { buildUpstreamBody, buildCliHeaders } = require('../src/cli-envelope');

const ROOT = path.join(__dirname, '..');
const GATEWAY = 'https://opencode.ai/inference/openai/v1/chat/completions';
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const MASK48 = (1n << 48n) - 1n;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function mintAt(kind, descending, atMs) {
  const prefix = kind === 'session' ? 'ses' : 'msg';
  let v = BigInt(atMs) * 4096n + 1n; // counter = 1
  if (descending) v = ~v;
  v &= MASK48;
  const bytes = crypto.randomBytes(14);
  let s = '';
  for (let i = 0; i < 14; i++) s += ALPHABET[bytes[i] % 62];
  return prefix + '_' + v.toString(16).padStart(12, '0') + s;
}

async function probe(label, sid, upstream) {
  const headers = buildCliHeaders({ sessionId: sid });
  headers['x-opencode-request'] = mintAt('message', false, Date.now()); // well-formed msg id
  const envTxt = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
  const key = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1];
  if (key && key.trim()) headers['Authorization'] = 'Bearer ' + key.trim();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 60000);
  const t0 = Date.now();
  try {
    const res = await fetch(GATEWAY, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers), body: JSON.stringify(upstream), signal: ac.signal });
    if (res.ok) {
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const nl = buf.indexOf('\n');
          if (nl !== -1 && buf.slice(0, nl).startsWith('data:') && buf.slice(0, nl).slice(5).trim() && buf.slice(0, nl).slice(5).trim() !== '[DONE]') break;
        }
      } catch (_) {} finally { try { await reader.cancel(); } catch (_) {} }
      clearTimeout(timer);
      console.log(`${label}: HTTP ${res.status} (${Date.now() - t0}ms) PASS`);
      return 200;
    }
    const txt = await res.text();
    clearTimeout(timer);
    let m = '';
    try { m = (JSON.parse(txt).error || {}).message || ''; } catch { m = txt.slice(0, 80); }
    console.log(`${label}: HTTP ${res.status} (${Date.now() - t0}ms) FAIL - ${String(m).replace(/\s+/g, ' ').slice(0, 100)}`);
    return res.status;
  } catch (e) { clearTimeout(timer); console.log(`${label}: ERROR ${e.message}`); return 0; }
}

(async () => {
  const body = JSON.parse(fs.readFileSync(path.join(ROOT, 'log', 'bodies', '1798147237484-1-incoming.json'), 'utf8'));
  const upstream = buildUpstreamBody(body, body.model || 'deepseek-v4.1-flash-free', { maxTools: 0 });
  const now = Date.now();
  const DAY = 86400e3;
  const tests = [
    ['T1 age-30d  ', mintAt('session', true, now - 30 * DAY)],
    ['T2 age-400d ', mintAt('session', true, now - 400 * DAY)],
    ['T3 ascending ', mintAt('session', false, now)],
    ['T4 future+1d ', mintAt('session', true, now + DAY)],
  ];
  const out = {};
  for (const [label, sid] of tests) {
    console.log(label, '=', sid);
    out[label.trim()] = await probe(label, sid, upstream);
    await sleep(2000);
  }
  console.log('---');
  console.log('summary:', JSON.stringify(out));
  const pass = (v) => v === 200;
  if (pass(out['T1 age-30d']) && pass(out['T2 age-400d']) && pass(out['T3 ascending']) && pass(out['T4 future+1d'])) {
    console.log('VERDICT: gateway checks id STRUCTURE only (valid hex + charset); no timestamp window, no direction marker.');
  } else if (!pass(out['T1 age-30d']) && !pass(out['T2 age-400d'])) {
    console.log('VERDICT: TIME WINDOW enforced - old timestamps rejected (explains old-log rejections). Mint with current time.');
  } else if (!pass(out['T3 ascending'])) {
    console.log('VERDICT: DIRECTION marker enforced - sessions must be descending (ffe). Mint descending only.');
  } else {
    console.log('VERDICT: mixed/partial enforcement - inspect individual results above.');
  }
  process.exit(0);
})();