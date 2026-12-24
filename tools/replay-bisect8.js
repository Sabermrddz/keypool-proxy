// bisect8: isolate WHICH body dimension poisons the production-shaped request.
// C1: verify body, NO appended client system (tools identical)  -> message dim
// C2: T1's proven 36 tools, REORDERED client-first              -> order dim
// C3: T1's 36 + web_fetch + workflow = 38, core-first           -> count dim
// C4: verify body's exact 38 tools, REORDERED core-first        -> order dim on failing set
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
const coreNames = new Set(CORE.map((t) => t.function.name));

const inc = JSON.parse(fs.readFileSync('log/bodies/1798147237484-1-incoming.json', 'utf8'));
const verifyBody = buildUpstreamBody(inc, inc.model || 'deepseek-v4.1-flash-free', { maxTools: 0 });
const verifyNoSys = buildUpstreamBody(inc, inc.model || 'deepseek-v4.1-flash-free', { maxTools: 0, appendClientSystem: false });

const t1Dsh = DSH.slice(0, 22).concat([byName.todo_write, byName.update_goal, byName.wait_agent]); // 25, no subagent_fork
const t1Tools = CORE.concat(t1Dsh); // proven 36, core-first
const c2Tools = t1Dsh.concat(CORE); // same 36, client-first
const c3Tools = t1Tools.concat([byName.web_fetch, byName.workflow]); // 38, core-first
const c4Tools = CORE.filter((c) => verifyBody.tools.some((v) => v.function.name === c.function.name))
  .concat(verifyBody.tools.filter((v) => !coreNames.has(v.function.name))); // verify's 38, core-first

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
  const c1 = await send('C1 verify body, no appended sys', hH, verifyNoSys);
  const c2 = await send('C2 T1-36 reordered client-first', hH, Object.assign({}, BASE_BODY, { tools: c2Tools }));
  const c3 = await send('C3 T1-36 +2 more = 38 core-1st', hH, Object.assign({}, BASE_BODY, { tools: c3Tools }));
  const c4 = await send('C4 verify-38 reordered core-1st', hH, Object.assign({}, verifyBody, { tools: c4Tools }));
  console.log('\nsummary:', JSON.stringify({ c1, c2, c3, c4 }));
  console.log('c1 tools:', verifyNoSys.tools.length, '| c2:', c2Tools.length, '| c3:', c3Tools.length, '| c4:', c4Tools.length);
})();
