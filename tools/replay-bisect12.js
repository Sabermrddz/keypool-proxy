// bisect12: find the best PASSING shape that preserves DSH schemas if possible.
// H1: core-first, but the 6 shadow slots use DSH schemas + other 27 client tools (38 tools)
// H2: core-first + ALL 33 client tools with duplicate names allowed (44 tools)
// H3: control = C4 shape rerun (core-11 CLI schemas + 27 client, 38 tools)
const fs = require('fs');
const { buildUpstreamBody, buildCliHeaders } = require('../src/cli-envelope');
const cap = JSON.parse(fs.readFileSync('log/bodies/1798147237493-2-upstream.json', 'utf8'));
const URL = cap.url;
const envTxt = fs.readFileSync('.env', 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1].trim();
const BASE_BODY = typeof cap.body === 'string' ? JSON.parse(cap.body) : cap.body;
const CORE = BASE_BODY.tools.slice(0, 11);
const coreNames = new Set(CORE.map((t) => t.function.name));

const inc = JSON.parse(fs.readFileSync('log/bodies/1798147237484-1-incoming.json', 'utf8'));
const vb = buildUpstreamBody(inc, inc.model || 'deepseek-v4.1-flash-free', { maxTools: 0 }); // prompt-prepended msgs
const clientTools = (inc.tools || []).filter((t) => t.function.name !== 'subagent_fork'); // 33
const clientByName = Object.fromEntries(clientTools.map((t) => [t.function.name, t]));
const clientNonShadow = clientTools.filter((t) => !coreNames.has(t.function.name)); // 27

const h1Tools = CORE.map((c) => clientByName[c.function.name] || c).concat(clientNonShadow); // 11 + 27 = 38
const h2Tools = CORE.concat(clientTools); // 11 + 33 = 44 with 6 dup names
const h3Tools = CORE.concat(clientNonShadow); // C4 shape = 38

async function send(label, headers, body) {
  const h = Object.assign({}, headers);
  h['x-opencode-request'] = 'msg_' + Math.random().toString(36).slice(2).repeat(2).slice(0, 24);
  const t0 = Date.now();
  const r = await fetch(URL, { method: 'POST', headers: h, body: JSON.stringify(body) });
  const txt = await r.text();
  const pass = r.status === 200 && !/"error"|FreeUsage/i.test(txt);
  console.log(`${label}: HTTP ${r.status} ${pass ? 'PASS' : 'FAIL'} in ${Date.now() - t0}ms`);
  if (!pass) console.log('   body:', txt.slice(0, 200));
  await new Promise((res) => setTimeout(res, 1200));
  return pass;
}
const hH = buildCliHeaders({ sessionId: cap.headers['x-opencode-session'] });
hH.Authorization = 'Bearer ' + KEY;

(async () => {
  const h1 = await send('H1 core-first DSH-shadow sch', hH, Object.assign({}, vb, { tools: h1Tools }));
  const h2 = await send('H2 core-first + dups (44)   ', hH, Object.assign({}, vb, { tools: h2Tools }));
  const h3 = await send('H3 C4-shape control rerun   ', hH, Object.assign({}, vb, { tools: h3Tools }));
  console.log('\nsummary:', JSON.stringify({ h1, h2, h3 }), '| h1:', h1Tools.length, 'h2:', h2Tools.length, 'h3:', h3Tools.length);
})();
