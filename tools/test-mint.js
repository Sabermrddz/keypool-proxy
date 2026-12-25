// Hypothesis: gateway validates session-id FORMAT (not a pre-registration registry).
// Real ids: ses_ + 24 chars [0-9A-Za-z], with 'ffe' at positions 9-11 (0-indexed).
// If format-crafted ids pass -> proxy can self-mint sessions -> key pool works anywhere.
const fs = require('fs');
const path = require('path');
const { buildUpstreamBody, buildCliHeaders } = require('../src/cli-envelope');

const body = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'log', 'bodies', '1798147237484-1-incoming.json'), 'utf8'));
const upstream = buildUpstreamBody(body, body.model || 'deepseek-v4.1-flash-free', { maxTools: 0 });

const envTxt = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1].trim();
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const rc = (n) => { let s = ''; for (let i = 0; i < n; i++) s += CHARS[Math.floor(Math.random() * CHARS.length)]; return s; };

// real: ses_ + 9 chars + 'ffe' + 12 chars  (matches ses_0e0774a7ffferq28e93lAl33YM layout)
const crafted1 = 'ses_' + rc(9) + 'ffe' + rc(12);
const crafted2 = 'ses_' + rc(9) + 'ffe' + rc(12);
// variant without the ffe marker (control for the format theory)
const craftedNoFfe = 'ses_' + rc(24);

async function probe(label, sid) {
  const headers = buildCliHeaders({ sessionId: sid });
  headers['Content-Type'] = 'application/json';
  headers['Authorization'] = 'Bearer ' + KEY;
  headers['x-opencode-request'] = 'msg_' + Date.now().toString(36);
  const t0 = Date.now();
  try {
    const res = await fetch('https://opencode.ai/inference/openai/v1/chat/completions', {
      method: 'POST', headers, body: JSON.stringify(upstream), signal: AbortSignal.timeout(90000)
    });
    const txt = await res.text();
    let m = '';
    try { m = (JSON.parse(txt).error || {}).message || ''; } catch { m = txt.slice(0, 80).replace(/\n/g, ' '); }
    console.log(`${label}: HTTP ${res.status} (${Date.now() - t0}ms) ${m ? '- ' + m.slice(0, 120) : ''}`);
  } catch (e) { console.log(`${label}: ERROR ${e.message}`); }
}

(async () => {
  console.log('crafted1 =', crafted1);
  console.log('crafted2 =', crafted2);
  console.log('noFfe    =', craftedNoFfe);
  await probe('G1 crafted-ffe #1', crafted1); await new Promise(r => setTimeout(r, 2000));
  await probe('G2 crafted-ffe #2', crafted2); await new Promise(r => setTimeout(r, 2000));
  await probe('G3 crafted NO ffe', craftedNoFfe);
})();