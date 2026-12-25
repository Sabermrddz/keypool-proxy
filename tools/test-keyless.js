// Test: does the gateway accept CLI-identity requests WITHOUT a Bearer key?
// A) valid shape + key + session (control)  B) valid shape, no key  C) no key, no session headers
const fs = require('fs');
const path = require('path');
const { buildUpstreamBody, buildCliHeaders } = require('../src/cli-envelope');

const body = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'log', 'bodies', '1798147237484-1-incoming.json'), 'utf8'));
const upstream = buildUpstreamBody(body, body.model || 'deepseek-v4.1-flash-free', { maxTools: 0 });
console.log('upstream tools:', upstream.tools.length, '| model:', upstream.model);

const envTxt = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1].trim();

async function probe(label, withKey, withSession) {
  const headers = buildCliHeaders(withSession ? { sessionId: 'ses_d5c88de14ffePZYE2Z5OpahjVO' } : {});
  headers['Content-Type'] = 'application/json';
  if (withKey) headers['Authorization'] = 'Bearer ' + KEY;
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
  await probe('A. shape+key+session ', true, true);   await new Promise(r => setTimeout(r, 2000));
  await probe('B. shape, NO key     ', false, true);  await new Promise(r => setTimeout(r, 2000));
  await probe('C. NO key, NO session', false, false);
})();