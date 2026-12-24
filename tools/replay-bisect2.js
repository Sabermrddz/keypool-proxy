// Bisect #2: count cap vs toxic schema among DSH's 28 appended tools.
const fs = require('fs');
const cap = JSON.parse(fs.readFileSync('log/bodies/1798147237493-2-upstream.json', 'utf8'));
const URL = cap.url;
const envTxt = fs.readFileSync('.env', 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1];
const BASE_HEADERS = Object.assign({}, cap.headers, { Authorization: 'Bearer ' + KEY.trim() });
const BASE_BODY = typeof cap.body === 'string' ? JSON.parse(cap.body) : cap.body;
const CORE_N = 11;
const DSH_TOOLS = BASE_BODY.tools.slice(CORE_N); // 28 DSH tools
console.log(`DSH tools (${DSH_TOOLS.length}):`, DSH_TOOLS.map((t) => t.function.name).join(','));

async function send(label, body) {
  const h = Object.assign({}, BASE_HEADERS);
  h['x-opencode-request'] = 'msg_' + Math.random().toString(36).slice(2).repeat(2).slice(0, 24);
  const t0 = Date.now();
  const r = await fetch(URL, { method: 'POST', headers: h, body: JSON.stringify(body) });
  const txt = await r.text();
  const dt = Date.now() - t0;
  const verdict = r.status === 200 && !/"error"|FreeUsage/i.test(txt) ? 'PASS' : 'FAIL';
  console.log(`${label}: HTTP ${r.status} ${verdict} in ${dt}ms${verdict === 'FAIL' ? ' :: ' + txt.slice(0, 120).replace(/\n/g, ' ') : ''}`);
  await new Promise((res) => setTimeout(res, 1200));
  return verdict === 'PASS';
}

const withTools = (tools) => Object.assign({}, BASE_BODY, { tools });
const minimal = (t) => Object.assign({}, t, { function: Object.assign({}, t.function, { parameters: { type: 'object', properties: {} } }) });
const noDesc = (t) => Object.assign({}, t, { function: Object.assign({}, t.function, { description: 'x' }) });

(async () => {
  const core = BASE_BODY.tools.slice(0, CORE_N);
  // W1: 28 total (11 core + first 17 DSH), original schemas
  const w1 = await send('W1 core+17 DSH (28 tot)      ', withTools(core.concat(DSH_TOOLS.slice(0, 17))));
  // W2: 33 total (11 core + 22 DSH), original schemas
  const w2 = await send('W2 core+22 DSH (33 tot)      ', withTools(core.concat(DSH_TOOLS.slice(0, 22))));
  // W3: 36 total (11 core + 25 DSH)
  const w3 = await send('W3 core+25 DSH (36 tot)      ', withTools(core.concat(DSH_TOOLS.slice(0, 25))));
  // W4: 39 total but ALL DSH tools minimal-schema (count same as failing, schema clean)
  const w4 = await send('W4 core+28 DSH MINIMAL schema', withTools(core.concat(DSH_TOOLS.map(minimal))));
  // W5: 39 total, DSH descriptions truncated (schema structure kept)
  const w5 = await send('W5 core+28 DSH desc=truncated', withTools(core.concat(DSH_TOOLS.map(noDesc))));
  // W6: 39 total, LAST 28... same as V0 basically; instead test single suspicious tools alone:
  // W6: core + ONE DSH tool: the biggest schema (find max-size tool)
  let biggest = DSH_TOOLS[0];
  for (const t of DSH_TOOLS) if (JSON.stringify(t).length > JSON.stringify(biggest).length) biggest = t;
  console.log(`biggest DSH tool: ${biggest.function.name} (${JSON.stringify(biggest).length} bytes)`);
  const w6 = await send(`W6 core+1 ("${biggest.function.name}")    `, withTools(core.concat([biggest])));
  // W7: core + 28 DSH but each with parameters REMOVED entirely
  const noParams = (t) => Object.assign({}, t, { function: Object.assign({}, t.function, { parameters: undefined }) });
  const w7 = await send('W7 core+28 DSH no-parameters ', withTools(core.concat(DSH_TOOLS.map(noParams))));

  console.log('\nsummary:', JSON.stringify({ w1, w2, w3, w4, w5, w6, w7 }));
})();
