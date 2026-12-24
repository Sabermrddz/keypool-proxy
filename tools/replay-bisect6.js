// bisect6: resolve confounds.
// T1: core11 + DSH[0..21] + todo_write,update_goal,wait_agent = 36 tools, NO subagent_fork
//     -> passes = no count cap; fails = cap real (<=33)
// T2: core11 + subagent + subagent_fork = 13 tools -> confirms toxicity in combination
// T3: DSH-33 minus subagent_fork = 32 tools, NO core tools
//     -> passes = core presence irrelevant; fails = core required
const fs = require('fs');
const cap = JSON.parse(fs.readFileSync('log/bodies/1798147237493-2-upstream.json', 'utf8'));
const URL = cap.url;
const envTxt = fs.readFileSync('.env', 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1].trim();
const BASE_HEADERS = Object.assign({}, cap.headers, { Authorization: 'Bearer ' + KEY });
const BASE_BODY = typeof cap.body === 'string' ? JSON.parse(cap.body) : cap.body;
const CORE = BASE_BODY.tools.slice(0, 11);
const DSH = BASE_BODY.tools.slice(11);
const byName = Object.fromEntries(DSH.map((t) => [t.function.name, t]));

async function send(label, tools) {
  const h = Object.assign({}, BASE_HEADERS);
  h['x-opencode-request'] = 'msg_' + Math.random().toString(36).slice(2).repeat(2).slice(0, 24);
  const body = Object.assign({}, BASE_BODY, { tools });
  const t0 = Date.now();
  const r = await fetch(URL, { method: 'POST', headers: h, body: JSON.stringify(body) });
  const txt = await r.text();
  const pass = r.status === 200 && !/"error"|FreeUsage/i.test(txt);
  console.log(`${label}: HTTP ${r.status} ${pass ? 'PASS' : 'FAIL'} in ${Date.now() - t0}ms (${tools.length} tools)`);
  await new Promise((res) => setTimeout(res, 1200));
  return pass;
}

(async () => {
  const t1Tools = CORE.concat(DSH.slice(0, 22), [byName.todo_write, byName.update_goal, byName.wait_agent]);
  const t1 = await send('T1 36 tools no subagent_fork', t1Tools);
  const t2 = await send('T2 core11+subagent+subfork  ', CORE.concat([byName.subagent, byName.subagent_fork]));
  const inc = JSON.parse(fs.readFileSync('log/bodies/1798147237484-1-incoming.json', 'utf8'));
  const t3Tools = inc.tools.filter((t) => t.function.name !== 'subagent_fork').slice(0, 32);
  const t3 = await send('T3 32 DSH tools no core     ', t3Tools);
  console.log('\nsummary:', JSON.stringify({ t1, t2, t3 }));
})();
