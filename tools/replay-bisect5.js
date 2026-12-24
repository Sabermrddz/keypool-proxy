// bisect5: which individual suspect tool poisons the request?
// Each test: core-11 + ONE tool. Control first, then the 6 suspects.
const fs = require('fs');
const cap = JSON.parse(fs.readFileSync('log/bodies/1798147237493-2-upstream.json', 'utf8'));
const URL = cap.url;
const envTxt = fs.readFileSync('.env', 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1].trim();
const BASE_HEADERS = Object.assign({}, cap.headers, { Authorization: 'Bearer ' + KEY });
const BASE_BODY = typeof cap.body === 'string' ? JSON.parse(cap.body) : cap.body;
const CORE = BASE_BODY.tools.slice(0, 11);
const DSH = BASE_BODY.tools.slice(11);
const SUSPECTS = DSH.slice(22).map((t) => t.function.name); // subagent_fork..workflow
const byName = Object.fromEntries(DSH.map((t) => [t.function.name, t]));

async function send(label, tools) {
  const h = Object.assign({}, BASE_HEADERS);
  h['x-opencode-request'] = 'msg_' + Math.random().toString(36).slice(2).repeat(2).slice(0, 24);
  const body = Object.assign({}, BASE_BODY, { tools });
  const t0 = Date.now();
  const r = await fetch(URL, { method: 'POST', headers: h, body: JSON.stringify(body) });
  const txt = await r.text();
  const pass = r.status === 200 && !/"error"|FreeUsage/i.test(txt);
  console.log(`${label}: HTTP ${r.status} ${pass ? 'PASS' : 'FAIL'} in ${Date.now() - t0}ms`);
  await new Promise((res) => setTimeout(res, 1200));
  return pass;
}

(async () => {
  const results = {};
  results.control = await send('CONTROL core11+apply_patch ', CORE.concat([byName.apply_patch]));
  for (const name of SUSPECTS) {
    results[name] = await send(`SUSPECT  core11+${name.padEnd(14)}`, CORE.concat([byName[name]]));
  }
  console.log('\nsummary:', JSON.stringify(results));
})();
