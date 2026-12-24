// Verify the tool-cap fix: run the REAL captured DSH request through the
// patched buildUpstreamBody and send the result to the gateway. Expect 200.
const fs = require('fs');
const { buildUpstreamBody, buildCliHeaders } = require('../src/cli-envelope');

const body = JSON.parse(fs.readFileSync('log/bodies/1798147237484-1-incoming.json', 'utf8'));
console.log('DSH incoming tools:', body.tools.length);

const upstream = buildUpstreamBody(body, body.model || 'deepseek-v4.1-flash-free', { maxTools: 0 });
console.log('assembled upstream tools:', upstream.tools.length, '->', upstream.tools.map((t) => t.function.name).join(','));

const envTxt = fs.readFileSync('.env', 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1].trim();
const headers = buildCliHeaders({ sessionId: 'ses_d5c88de14ffePZYE2Z5OpahjVO' });
headers['Content-Type'] = 'application/json';
headers.Authorization = 'Bearer ' + KEY;

const URL = 'https://opencode.ai/inference/openai/v1/chat/completions';
const t0 = Date.now();
fetch(URL, { method: 'POST', headers, body: JSON.stringify(upstream) }).then(async (r) => {
  const txt = await r.text();
  const pass = r.status === 200 && !/"error"|FreeUsage/i.test(txt);
  console.log(`\nRESULT: HTTP ${r.status} ${pass ? 'PASS ✅' : 'FAIL ❌'} in ${Date.now() - t0}ms`);
  if (!pass) console.log(txt.slice(0, 300));
  else console.log('first 160 chars of SSE:', txt.slice(0, 160).replace(/\n/g, ' '));
});
