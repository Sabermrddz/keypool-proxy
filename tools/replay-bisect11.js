// bisect11: clean tool-dimension tests, ALL with prompt-prepended messages.
// G1: core5-first + DSH33 (DSH schemas for shadows)  [= E3 + prompt]
// G2: DSH33 + core5 (C1 exact set/order)             [control, expect fail]
// G3: DSH33 with 6 shadows swapped to CLI schemas + core5 (C1 positions)
const fs = require('fs');
const { buildUpstreamBody, buildCliHeaders } = require('../src/cli-envelope');
const cap = JSON.parse(fs.readFileSync('log/bodies/1798147237493-2-upstream.json', 'utf8'));
const URL = cap.url;
const envTxt = fs.readFileSync('.env', 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1].trim();
const BASE_BODY = typeof cap.body === 'string' ? JSON.parse(cap.body) : cap.body;
const CORE = BASE_BODY.tools.slice(0, 11);
const DSH = BASE_BODY.tools.slice(11);
const coreByName = Object.fromEntries(CORE.map((t) => [t.function.name, t]));
const coreNames = new Set(CORE.map((t) => t.function.name));
const dsh33 = DSH.filter((t) => t.function.name !== 'subagent_fork');
const core5b = CORE.filter((t) => !DSH.some((d) => d.function.name === t.function.name));

const inc = JSON.parse(fs.readFileSync('log/bodies/1798147237484-1-incoming.json', 'utf8'));
const vb = buildUpstreamBody(inc, inc.model || 'deepseek-v4.1-flash-free', { maxTools: 0 }); // prompt-prepended msgs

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
const hH = buildCliHeaders({ sessionId: cap.headers['x-opencode-session'] });
hH.Authorization = 'Bearer ' + KEY;

(async () => {
  const g1 = await send('G1 core5-first + DSH33 DSHsch', hH, Object.assign({}, vb, { tools: core5b.concat(dsh33) }));
  const g2 = await send('G2 DSH33 + core5 (C1 exact) ', hH, Object.assign({}, vb, { tools: dsh33.concat(core5b) }));
  const g3Tools = dsh33.map((t) => (coreNames.has(t.function.name) ? coreByName[t.function.name] : t)).concat(core5b);
  const g3 = await send('G3 C1 order, CLI shadow sch ', hH, Object.assign({}, vb, { tools: g3Tools }));
  console.log('\nsummary:', JSON.stringify({ g1, g2, g3 }), '| core5b:', core5b.map((t) => t.function.name).join(','));
})();
