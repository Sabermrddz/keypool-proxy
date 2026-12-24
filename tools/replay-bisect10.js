// bisect10: the message-dimension test.
// F1: C4's PASSING tool set (core11 + dsh27, core-first) with RAW incoming
//     messages (no CLI SYSTEM_PROMPT prepend) -> if FAIL, the prompt prepend
//     is a hard requirement and E1/E2/E3 were killed by messages, not tools.
// F2: C4's tool set with prompt-prepended incoming messages (= C4 rerun,
//     sanity check that C4 still passes right now).
const fs = require('fs');
const { buildUpstreamBody, buildCliHeaders } = require('../src/cli-envelope');
const cap = JSON.parse(fs.readFileSync('log/bodies/1798147237493-2-upstream.json', 'utf8'));
const URL = cap.url;
const envTxt = fs.readFileSync('.env', 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1].trim();
const BASE_BODY = typeof cap.body === 'string' ? JSON.parse(cap.body) : cap.body;
const CORE = BASE_BODY.tools.slice(0, 11);
const DSH = BASE_BODY.tools.slice(11);
const coreNames = new Set(CORE.map((t) => t.function.name));
const dsh27 = DSH.filter((t) => t.function.name !== 'subagent_fork' && !coreNames.has(t.function.name));
const c4Tools = CORE.concat(dsh27); // the proven-passing C4 set

const inc = JSON.parse(fs.readFileSync('log/bodies/1798147237484-1-incoming.json', 'utf8'));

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
  // F2 first: reproduce C4 (prompt-prepended via buildUpstreamBody, then override tools with c4Tools)
  const vb = buildUpstreamBody(inc, inc.model || 'deepseek-v4.1-flash-free', { maxTools: 0 });
  const f2 = await send('F2 C4 rerun (prompt + c4Tools)', hH, Object.assign({}, vb, { tools: c4Tools }));
  // F1: same tools + messages, but strip the CLI SYSTEM_PROMPT from the system message
  const rawMsgs = vb.messages.map((m) => {
    if (m.role !== 'system') return m;
    const { SYSTEM_PROMPT } = require('../src/cli-envelope');
    let text = typeof m.content === 'string' ? m.content : '';
    if (text.startsWith(SYSTEM_PROMPT)) text = text.slice(SYSTEM_PROMPT.length).replace(/^\n+/, '');
    return Object.assign({}, m, { content: text });
  });
  const f1 = await send('F1 C4 tools + RAW inc messages', hH, Object.assign({}, vb, { tools: c4Tools, messages: rawMsgs }));
  console.log('\nsummary:', JSON.stringify({ f1, f2 }));
})();
