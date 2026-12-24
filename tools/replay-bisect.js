// Bisect the 429: replay the exact failing upstream body, swapping ONE element at a time.
const fs = require('fs');
const cap = JSON.parse(fs.readFileSync('log/bodies/1798147237493-2-upstream.json', 'utf8'));
const URL = cap.url;
const BASE_HEADERS = cap.headers;
// captures mask the credential; inject the real one from .env
const envTxt = fs.readFileSync('.env', 'utf8');
const KEY = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1];
BASE_HEADERS['Authorization'] = 'Bearer ' + KEY.trim();
const BASE_BODY = typeof cap.body === 'string' ? JSON.parse(cap.body) : cap.body;
const GOOD_SESSION = 'ses_d5c88de14ffePZYE2Z5OpahjVO'; // from real CLI capture (oc-capture-full.json)
const FAIL_SESSION = BASE_HEADERS['x-opencode-session'];

async function send(label, headers, body) {
  const h = Object.assign({}, BASE_HEADERS, headers);
  h['x-opencode-request'] = 'msg_' + Math.random().toString(36).slice(2).repeat(2).slice(0, 24);
  const t0 = Date.now();
  try {
    const r = await fetch(URL, { method: 'POST', headers: h, body: JSON.stringify(body) });
    const txt = await r.text();
    const dt = Date.now() - t0;
    console.log(`${label}: HTTP ${r.status} in ${dt}ms`);
    if (r.status !== 200) console.log('   err:', txt.slice(0, 300).replace(/\n/g, ' '));
    else {
      // SSE: check for error events or completion
      const errLine = txt.split('\n').find((l) => /"error"|error_code|FreeUsage/i.test(l));
      console.log('   ok, bytes=', txt.length, errLine ? 'BUT error line: ' + errLine.slice(0, 200) : '(clean SSE)');
    }
    return r.status;
  } catch (e) {
    console.log(`${label}: FETCH ERROR ${e.message}`);
    return -1;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  console.log(`fail session: ${FAIL_SESSION}`);
  console.log(`body: ${JSON.stringify(BASE_BODY).length} bytes, ${BASE_BODY.messages.length} msgs, ${BASE_BODY.tools.length} tools\n`);

  // V0: exact replay, same session (reproducibility check)
  await send('V0 as-is (fail session)      ', {}, BASE_BODY);
  await sleep(1500);

  // V1: same body, KNOWN-GOOD session
  await send('V1 good session              ', { 'x-opencode-session': GOOD_SESSION, 'x-opencode-session-id': GOOD_SESSION }, BASE_BODY);
  await sleep(1500);

  // V2: fail session again, confirm still 429 (not time-flaky)
  await send('V2 as-is again (control)     ', {}, BASE_BODY);
  await sleep(1500);

  // V3: good session, messages = [system, last user] only (probe-like shape)
  const msgsTrimmed = [BASE_BODY.messages[0], BASE_BODY.messages[BASE_BODY.messages.length - 1]];
  await send('V3 good sess + trimmed msgs  ', { 'x-opencode-session': GOOD_SESSION, 'x-opencode-session-id': GOOD_SESSION }, Object.assign({}, BASE_BODY, { messages: msgsTrimmed }));
  await sleep(1500);

  // V4: fail session, tools = 11 core only (strip DSH's 28 appended tools)
  const CORE = BASE_BODY.tools.slice(0, 11).map((t) => t.function.name);
  await send('V4 fail sess + core tools    ', {}, Object.assign({}, BASE_BODY, { tools: BASE_BODY.tools.slice(0, 11) }));
  await sleep(1500);

  // V5: fail session, messages = DSH's 6 user msgs but WITHOUT system-reminder ones (just the two "hi")
  const hiOnly = [BASE_BODY.messages[0], BASE_BODY.messages[1], BASE_BODY.messages[5]];
  await send('V5 fail sess + hi-only msgs  ', {}, Object.assign({}, BASE_BODY, { messages: hiOnly }));
  await sleep(1500);

  // V6: good session, full DSH messages + full tools (isolate: only session differs from V0)
  await send('V6 good sess + full body     ', { 'x-opencode-session': GOOD_SESSION, 'x-opencode-session-id': GOOD_SESSION }, BASE_BODY);

  console.log('\ndone');
})();
