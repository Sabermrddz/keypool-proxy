// Hypothesis: gateway requires core tools present (not just count<=33).
// X1: DSH-33 (no core) retest — confirm 429 is stable, not flaky
// X2: core-11 + DSH-22 (33 tot) — the exact bisect3 winner, retest
// X3: core-11 + first 5 DSH (16 tot)
// X4: core-11 + LAST 22 DSH (33 tot) — different DSH subset, same count as X2
const fs = require('fs');
const cap = JSON.parse(fs.readFileSync('log/bodies/1798147237493-2-upstream.json', 'utf8'));
const URL = cap.url;
const envTxt = fs.readFileSync('.env', 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1].trim();
const BASE_HEADERS = Object.assign({}, cap.headers, { Authorization: 'Bearer ' + KEY });
const BASE_BODY = typeof cap.body === 'string' ? JSON.parse(cap.body) : cap.body;
const CORE = BASE_BODY.tools.slice(0, 11);
const DSH = BASE_BODY.tools.slice(11); // 28

// Build the DSH-33 list exactly like the patched buildUpstreamBody would:
const inc = JSON.parse(fs.readFileSync('log/bodies/1798147237484-1-incoming.json', 'utf8'));
const DSH33 = inc.tools.slice(0, 33); // client-first order, capped
console.log('DSH33 count:', DSH33.length, '| has core names?', ['bash', 'task', 'websearch'].filter((n) => DSH33.some((t) => t.function.name === n)));

async function send(label, tools, bodyOverride) {
  const h = Object.assign({}, BASE_HEADERS);
  h['x-opencode-request'] = 'msg_' + Math.random().toString(36).slice(2).repeat(2).slice(0, 24);
  const body = Object.assign({}, BASE_BODY, bodyOverride || {}, { tools });
  const t0 = Date.now();
  const r = await fetch(URL, { method: 'POST', headers: h, body: JSON.stringify(body) });
  const txt = await r.text();
  const pass = r.status === 200 && !/"error"|FreeUsage/i.test(txt);
  console.log(`${label}: HTTP ${r.status} ${pass ? 'PASS' : 'FAIL'} in ${Date.now() - t0}ms`);
  await new Promise((res) => setTimeout(res, 1200));
  return pass;
}

(async () => {
  const x1 = await send('X1 DSH-33 no core (retest)   ', DSH33);
  const x2 = await send('X2 core11+DSH22 (bisect3 win)', CORE.concat(DSH.slice(0, 22)));
  const x3 = await send('X3 core11+DSH5  (16 tot)     ', CORE.concat(DSH.slice(0, 5)));
  const x4 = await send('X4 core11+DSH-last22 (33 tot)', CORE.concat(DSH.slice(-22)));
  console.log('\nsummary:', JSON.stringify({ x1, x2, x3, x4 }));
})();
