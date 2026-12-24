// bisect7: isolate session vs body as the remaining killer.
// A: verify body (38 tools, client-first, appended system) + HEALTHY session (cap headers)
// B: T1-proven body (BASE_BODY, 36 tools) + FALLBACK session ses_d5c88
const fs = require('fs');
const { buildUpstreamBody, buildCliHeaders } = require('../src/cli-envelope');
const cap = JSON.parse(fs.readFileSync('log/bodies/1798147237493-2-upstream.json', 'utf8'));
const URL = cap.url;
const envTxt = fs.readFileSync('.env', 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1].trim();
const BASE_HEADERS = Object.assign({}, cap.headers, { Authorization: 'Bearer ' + KEY });
const BASE_BODY = typeof cap.body === 'string' ? JSON.parse(cap.body) : cap.body;
const CORE = BASE_BODY.tools.slice(0, 11);
const DSH = BASE_BODY.tools.slice(11);
const byName = Object.fromEntries(DSH.map((t) => [t.function.name, t]));
const HEALTHY = cap.headers['x-opencode-session'];
const DEAD = 'ses_d5c88de14ffePZYE2Z5OpahjVO';

const inc = JSON.parse(fs.readFileSync('log/bodies/1798147237484-1-incoming.json', 'utf8'));
const verifyBody = buildUpstreamBody(inc, inc.model || 'deepseek-v4.1-flash-free', { maxTools: 0 });

async function send(label, headers, body) {
  const h = Object.assign({}, headers);
  h['x-opencode-request'] = 'msg_' + Math.random().toString(36).slice(2).repeat(2).slice(0, 24);
  const t0 = Date.now();
  const r = await fetch(URL, { method: 'POST', headers: h, body: JSON.stringify(body) });
  const txt = await r.text();
  const pass = r.status === 200 && !/"error"|FreeUsage/i.test(txt);
  console.log(`${label}: HTTP ${r.status} ${pass ? 'PASS' : 'FAIL'} in ${Date.now() - t0}ms`);
  await new Promise((res) => setTimeout(res, 1200));
  return pass;
}

(async () => {
  // A: exact production body, healthy session
  const hA = buildCliHeaders({ sessionId: HEALTHY });
  hA.Authorization = 'Bearer ' + KEY;
  const a = await send('A verify-body + healthy session', hA, verifyBody);
  // B: proven-good body shape, dead fallback session
  const hB = buildCliHeaders({ sessionId: DEAD });
  hB.Authorization = 'Bearer ' + KEY;
  const t1Tools = CORE.concat(DSH.slice(0, 22), [byName.todo_write, byName.update_goal, byName.wait_agent]);
  const b = await send('B T1-body + dead fallback sess ', hB, Object.assign({}, BASE_BODY, { tools: t1Tools }));
  console.log('\nsummary:', JSON.stringify({ a, b }), '| healthy:', HEALTHY, '| dead:', DEAD);
})();
