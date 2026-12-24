// bisect9: E1/E2/E3 — final disambiguation + ideal-fix candidate.
// E1: C4's exact set (CLI core 11 + DSH 27) REORDERED client-first -> position dim
// E2: C1's exact order (DSH 33 + core 5) but the 6 shadow entries swapped to CLI
//     core schemas, positions kept -> schema-content dim
// E3: IDEAL FIX CANDIDATE: 5 non-colliding core tools first + all 33 DSH tools
//     (DSH schemas win for edit/glob/grep/read/skill/write) -> if pass, this is it
const fs = require('fs');
const { buildCliHeaders } = require('../src/cli-envelope');
const cap = JSON.parse(fs.readFileSync('log/bodies/1798147237493-2-upstream.json', 'utf8'));
const URL = cap.url;
const envTxt = fs.readFileSync('.env', 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1].trim();
const BASE_HEADERS = Object.assign({}, cap.headers, { Authorization: 'Bearer ' + KEY });
const BASE_BODY = typeof cap.body === 'string' ? JSON.parse(cap.body) : cap.body;
const CORE = BASE_BODY.tools.slice(0, 11);
const DSH = BASE_BODY.tools.slice(11);
const byName = Object.fromEntries(DSH.map((t) => [t.function.name, t]));
const coreByName = Object.fromEntries(CORE.map((t) => [t.function.name, t]));
const coreNames = new Set(CORE.map((t) => t.function.name));
const SHADOWS = ['edit', 'glob', 'grep', 'read', 'skill', 'write'];
const dsh33 = DSH.filter((t) => t.function.name !== 'subagent_fork'); // 33
const dsh27 = dsh33.filter((t) => !coreNames.has(t.function.name)); // 27
const core5 = CORE.filter((t) => !DSH.some((d) => d.function.name === t.function.name)); // 5

const inc = JSON.parse(fs.readFileSync('log/bodies/1798147237484-1-incoming.json', 'utf8'));
const msgs = inc.messages; // reuse incoming messages (same as production)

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
const baseMsgs = Object.assign({}, BASE_BODY, { messages: msgs, stream: true, tool_choice: 'auto', max_tokens: 32000 });

(async () => {
  // E1: C4 set (core11 + dsh27), client-first order
  const e1 = await send('E1 core11+dsh27 client-first ', hH, Object.assign({}, baseMsgs, { tools: dsh27.concat(CORE) }));
  // E2: C1 order (dsh33 + core5), shadows swapped to CLI schemas
  const e2Tools = dsh33.map((t) => (coreNames.has(t.function.name) ? coreByName[t.function.name] : t)).concat(core5);
  const e2 = await send('E2 dsh33+core5, CLI shadows  ', hH, Object.assign({}, baseMsgs, { tools: e2Tools }));
  // E3: core5 first + dsh33 (DSH schemas for shadows) — ideal fix candidate
  const e3 = await send('E3 core5-first + dsh33 DSH   ', hH, Object.assign({}, baseMsgs, { tools: core5.concat(dsh33) }));
  console.log('\nsummary:', JSON.stringify({ e1, e2, e3 }));
})();
