// Test: what session ids does the gateway accept? (cloud-portability question)
// All probes carry the VALID Bearer key + full CLI shape. Variables: session only.
//   A  control: real session captured from a CLI run   -> expect 200
//   D  fabricated session id (same ses_+24 format)     -> ?
//   D2 fabricated session id, second random            -> confirms D
//   E  NO session headers at all                       -> ?
//   F  EMPTY-STRING session headers                    -> ?
const fs = require('fs');
const path = require('path');
const { buildUpstreamBody, buildCliHeaders } = require('../src/cli-envelope');

const body = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'log', 'bodies', '1798147237484-1-incoming.json'), 'utf8'));
const upstream = buildUpstreamBody(body, body.model || 'deepseek-v4.1-flash-free', { maxTools: 0 });

const envTxt = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1].trim();
const REAL = 'ses_d5c88de14ffePZYE2Z5OpahjVO';

const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
function fakeSes() { let s = ''; for (let i = 0; i < 24; i++) s += CHARS[Math.floor(Math.random() * CHARS.length)]; return 'ses_' + s; }

async function probe(label, mode) {
  const headers = buildCliHeaders({ sessionId: REAL });
  if (mode === 'fake') { const id = fakeSes(); headers['x-opencode-session'] = id; headers['x-opencode-session-id'] = id; }
  if (mode === 'none') { delete headers['x-opencode-session']; delete headers['x-opencode-session-id']; }
  if (mode === 'empty') { headers['x-opencode-session'] = ''; headers['x-opencode-session-id'] = ''; }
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
    try { m = (JSON.parse(txt).error || {}).message || ''; } catch { m = txt.slice(0, 90).replace(/\n/g, ' '); }
    console.log(`${label}: HTTP ${res.status} (${Date.now() - t0}ms) ${m ? '- ' + m.slice(0, 130) : ''}`);
  } catch (e) {
    console.log(`${label}: ERROR ${e.message}`);
  }
}

(async () => {
  await probe('A  real session      ', 'real'); await new Promise(r => setTimeout(r, 2000));
  await probe('D  fabricated session', 'fake'); await new Promise(r => setTimeout(r, 2000));
  await probe('D2 fabricated again  ', 'fake'); await new Promise(r => setTimeout(r, 2000));
  await probe('E  NO session headers', 'none'); await new Promise(r => setTimeout(r, 2000));
  await probe('F  EMPTY session hdr ', 'empty');
})();