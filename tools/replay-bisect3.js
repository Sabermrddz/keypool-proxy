// Find exact tool-count cap: test 34 and 35 total tools (and re-confirm 33).
const fs = require('fs');
const cap = JSON.parse(fs.readFileSync('log/bodies/1798147237493-2-upstream.json', 'utf8'));
const URL = cap.url;
const envTxt = fs.readFileSync('.env', 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1];
const BASE_HEADERS = Object.assign({}, cap.headers, { Authorization: 'Bearer ' + KEY.trim() });
const BASE_BODY = typeof cap.body === 'string' ? JSON.parse(cap.body) : cap.body;
const CORE_N = 11;
const DSH_TOOLS = BASE_BODY.tools.slice(CORE_N);

async function send(label, total) {
  const h = Object.assign({}, BASE_HEADERS);
  h['x-opencode-request'] = 'msg_' + Math.random().toString(36).slice(2).repeat(2).slice(0, 24);
  const body = Object.assign({}, BASE_BODY, { tools: BASE_BODY.tools.slice(0, CORE_N).concat(DSH_TOOLS.slice(0, total - CORE_N)) });
  const t0 = Date.now();
  const r = await fetch(URL, { method: 'POST', headers: h, body: JSON.stringify(body) });
  const txt = await r.text();
  const pass = r.status === 200 && !/"error"|FreeUsage/i.test(txt);
  console.log(`${label}: HTTP ${r.status} ${pass ? 'PASS' : 'FAIL'} in ${Date.now() - t0}ms`);
  await new Promise((res) => setTimeout(res, 1200));
  return pass;
}

(async () => {
  const r33 = await send('total=33 (reconfirm) ', 33);
  const r34 = await send('total=34             ', 34);
  const r35 = await send('total=35             ', 35);
  const r36 = await send('total=36 (reconfirm) ', 36);
  console.log('\ncap is between:', r33 && r34 && r35 && !r36 ? '35 (36 fails)' : r33 && r34 && !r35 ? '34 (35 fails)' : r33 && !r34 ? '33 (34 fails)' : 'inconclusive: ' + JSON.stringify({ r33, r34, r35, r36 }));
})();
