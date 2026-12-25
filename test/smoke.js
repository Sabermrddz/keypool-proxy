'use strict';

// Smoke test for the opencode-client-mode proxy.
//
// Stands up a mock opencode.ai gateway (SSE inference + model list) and a
// fresh proxy instance wired to it, then checks:
//   1. health / auth / model list routes
//   2. envelope mode: CLI identity headers + CLI envelope body upstream,
//      stream forced to true, client system prompt appended, SSE re-aggregated
//      into a JSON completion for stream:false clients
//   3. session rotation: a 429 backs off, retries the same session, then rotates
//   4. quota preservation: when every session is refused, the real gateway
//      error is relayed (not swallowed)
//   5. stream:true clients get the raw SSE relayed
//   6. mint mode: with no pinned/harvested ids the proxy mints fresh
//      opencode-format session ids (and message request ids) locally
//   7. N-key rotation: quota 429s cool the current key and rotate the Bearer
//      key (and session) across OPENCODE_API_KEYS; /status reports the pool

const http = require('http');
const assert = require('assert');
const { SYSTEM_PROMPT } = require('../src/cli-envelope');

// --- point the proxy at the mock gateway BEFORE the server loads config ---
process.env.PORT = '0';
process.env.HOST = '127.0.0.1';
process.env.LOG_FILE = '';
process.env.PROXY_API_KEY = 'smoke-test-key';
process.env.OPENCODE_CLIENT_MODE = 'envelope';
process.env.DEFAULT_MODEL = 'deepseek-v4.1-flash-free';
process.env.OPENCODE_API_KEY = '';
process.env.SESSION_IDS = 'ses_bad,ses_good';
process.env.SESSION_SCAN = 'false';
// Sections 1-5 run in legacy pinned mode (mint off) so "every session refused"
// stays deterministic; section 6 flips minting on.
process.env.SESSION_MINT = 'false';
process.env.FALLBACK_SESSION_ID = 'ses_fallback';
process.env.SESSION_ROTATE_RETRIES = '3';
process.env.MODELS_CACHE_SECONDS = '300';
// N-key pool for section 7 (sections 1-6 run keyless: envelope auth is off,
// so these keys are never sent there).
process.env.OPENCODE_API_KEYS = 'key_alpha,key_beta,key_gamma';

const AUTH = { Authorization: 'Bearer smoke-test-key' };
const state = { rejectSessions: new Set(), rejectFirstN: 0, calls: [] };

function json(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function sseFrame(obj) {
  return `data: ${JSON.stringify(obj)}\n\n`;
}

async function startMockGateway() {
  const server = http.createServer(async (req, res) => {
    const url = (req.url || '').split('?')[0];

    if (req.method === 'GET' && url === '/inference/v1/models') {
      return json(res, 200, {
        object: 'list',
        data: [
          { id: 'deepseek-v4.1-flash-free', object: 'model', owned_by: 'opencode' },
          { id: 'some-paid-model', object: 'model', owned_by: 'opencode' },
        ],
      });
    }

    if (req.method === 'POST' && url === '/inference/openai/v1/chat/completions') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const call = { headers: req.headers, body };
      state.calls.push(call);

      // Refuse the next N chat calls unconditionally (session-agnostic 429):
      // used to exercise session rotation without knowing the minted ids.
      if (state.rejectFirstN > 0) {
        state.rejectFirstN--;
        return json(res, 429, { _tag: 'FreeUsageLimitError', error: { type: 'FreeUsageLimitError', message: 'free usage limit reached' } });
      }

      // The real gateway only admits streaming calls.
      if (body.stream !== true) {
        return json(res, 400, { error: { message: 'stream is required', type: 'invalid_request_error' } });
      }
      // Refuse requests whose session is on the reject list (identity error).
      const session = req.headers['x-opencode-session'];
      if (session && state.rejectSessions.has(session)) {
        return json(res, 429, { _tag: 'FreeUsageLimitError', error: { type: 'FreeUsageLimitError', message: 'free usage limit reached for this session' } });
      }

      // Happy path: a small SSE completion.
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.write(sseFrame({ id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: 'Hello' }, finish_reason: null }] }));
      res.write(sseFrame({ id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: { content: ' from mock' }, finish_reason: null }] }));
      res.write(sseFrame({ id: 'c1', object: 'chat.completion.chunk', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } }));
      res.write('data: [DONE]\n\n');
      return res.end();
    }

    return json(res, 404, { message: 'mock route not found' });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server;
}

async function startProxy(gatewayPort) {
  process.env.OPENCODE_INFERENCE_URL = `http://127.0.0.1:${gatewayPort}/inference/openai/v1/chat/completions`;
  process.env.OPENCODE_MODELS_URL = `http://127.0.0.1:${gatewayPort}/inference/v1/models`;
  delete require.cache[require.resolve('../src/server')];
  const { main } = require('../src/server');
  const server = main();
  await new Promise((resolve) => server.on('listening', resolve));
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

async function requestJson(base, path, options) {
  const response = await fetch(base + path, options);
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

const chat = (base, payload) => requestJson(base, '/v1/chat/completions', {
  method: 'POST',
  headers: { ...AUTH, 'Content-Type': 'application/json' },
  body: JSON.stringify(payload),
});

(async () => {
  const gateway = await startMockGateway();
  const gatewayPort = gateway.address().port;
  const proxy = await startProxy(gatewayPort);
  const base = proxy.base;
  let passed = 0;
  const ok = (name) => { passed++; console.log('  ok - ' + name); };

  try {
    // 1. basics -------------------------------------------------------------
    {
      const r = await requestJson(base, '/health');
      assert.equal(r.status, 200);
      assert.equal(r.body.ok, true);
      ok('health endpoint');
    }
    {
      const r = await fetch(base + '/v1/models');
      assert.equal(r.status, 401);
      ok('proxy api key required when configured');
    }
    {
      const r = await requestJson(base, '/v1/models', { headers: AUTH });
      assert.equal(r.status, 200);
      const ids = r.body.data.map((m) => m.id);
      assert.ok(ids.includes('deepseek-v4.1-flash-free'), 'free model listed');
      ok('model list served from cache');
    }
    {
      const r = await requestJson(base, '/models', { headers: AUTH });
      assert.equal(r.status, 200);
      ok('bare /models path accepted (no /v1 prefix)');
    }
    {
      const r = await fetch(base + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      assert.equal(r.status, 401);
      ok('bare /chat/completions route exists (auth enforced)');
    }

    // 2. envelope mode, stream:false, session rotation ----------------------
    {
      state.rejectSessions.add('ses_bad');
      state.calls.length = 0;
      const r = await chat(base, {
        model: 'deepseek-v4.1-flash-free',
        stream: false,
        messages: [
          { role: 'system', content: 'Be concise.' },
          { role: 'user', content: 'hi' },
        ],
      });
      assert.equal(r.status, 200, 'rotated past 429 and succeeded: ' + JSON.stringify(r.body));
      assert.equal(r.body.choices[0].message.content, 'Hello from mock');
      assert.equal(r.body.choices[0].finish_reason, 'stop');
      assert.equal(state.calls.length, 3, 'same-session retry then rotation');
      assert.equal(state.calls[0].headers['x-opencode-session'], 'ses_bad');
      assert.equal(state.calls[1].headers['x-opencode-session'], 'ses_bad', 'first retry reuses the same session');
      assert.equal(state.calls[2].headers['x-opencode-session'], 'ses_good', 'then rotates to the next session');
      ok('429 backs off, retries the same session, then rotates and succeeds');

      const call = state.calls[2];
      assert.ok(String(call.headers['user-agent']).startsWith('opencode/'), 'CLI user-agent');
      assert.equal(call.headers['x-opencode-client'], 'cli');
      assert.ok(call.headers['x-opencode-request'].startsWith('msg_'));
      assert.equal(call.body.stream, true, 'stream forced to true upstream');
      assert.equal(call.body.model, 'deepseek-v4.1-flash-free');
      assert.equal(call.body.messages[0].role, 'system');
      assert.ok(call.body.messages[0].content.startsWith(SYSTEM_PROMPT.slice(0, 200)), 'CLI system prompt first');
      assert.ok(call.body.messages[0].content.includes('Be concise.'), 'client system prompt appended');
      assert.equal(call.body.messages.length, 2, 'system + user only');
      assert.ok(Array.isArray(call.body.tools) && call.body.tools.length >= 11, 'core tools injected');
      ok('upstream call wears the opencode CLI envelope');
    }

    // 3. stream:true relay ---------------------------------------------------
    {
      state.rejectSessions.clear();
      const response = await fetch(base + '/v1/chat/completions', {
        method: 'POST',
        headers: { ...AUTH, 'Content-Type': 'application/json' },
        body: JSON.stringify({ stream: true, messages: [{ role: 'user', content: 'hi' }] }),
      });
      assert.equal(response.status, 200);
      assert.ok(String(response.headers.get('content-type')).includes('text/event-stream'));
      const text = await response.text();
      assert.ok(text.includes('data:') && text.includes('Hello') && text.includes('[DONE]'), 'raw SSE relayed');
      ok('stream:true clients receive the SSE stream verbatim');
    }

    // 4. quota preservation: every session refused -> real error relayed ----
    {
      state.rejectSessions.add('ses_bad');
      state.rejectSessions.add('ses_good');
      state.rejectSessions.add('ses_fallback');
      const r = await chat(base, { model: 'deepseek-v4.1-flash-free', stream: false, messages: [{ role: 'user', content: 'hi' }] });
      assert.equal(r.status, 429, 'gateway error preserved');
      assert.equal(r.body.error && r.body.error.type, 'FreeUsageLimitError', 'real gateway error type relayed');
      ok('exhausted sessions relay the real gateway error');
    }

    // 5. validation ----------------------------------------------------------
    {
      const r = await chat(base, { messages: [] });
      assert.equal(r.status, 400);
      ok('invalid requests rejected locally');
    }

    // 6. mint mode: no pinned/harvested ids -> proxy mints ids itself -------
    {
      process.env.SESSION_IDS = '';
      process.env.SESSION_MINT = 'true';
      process.env.SESSION_SCAN = 'false';
      process.env.FALLBACK_SESSION_ID = '';
      delete require.cache[require.resolve('../src/config')];
      const p2 = await startProxy(gatewayPort);
      try {
        // opencode id format: prefix + hex12 + base62(14). The hex12 counter
        // is not asserted: it is a shared per-ms sequence, so an id minted
        // right after another one in the same millisecond carries counter > 1
        // (sessions normally end "ffe", messages "001" — gateway acceptance
        // of the exact counter-1 forms was proven live in tools/probe-mint*.js).
        const sesRe = /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/;
        const msgRe = /^msg_[0-9a-f]{12}[0-9A-Za-z]{14}$/;
        state.calls.length = 0;
        state.rejectFirstN = 2; // refuse first two gateway calls -> same-session retry, then rotate to a NEW minted id
        const r = await chat(p2.base, { model: 'deepseek-v4.1-flash-free', stream: false, messages: [{ role: 'user', content: 'hi' }] });
        assert.equal(r.status, 200, 'minted sessions accepted, rotation succeeded: ' + JSON.stringify(r.body));
        assert.equal(state.calls.length, 3, 'same-session retry then rotation');
        const s0 = state.calls[0].headers['x-opencode-session'];
        const s1 = state.calls[1].headers['x-opencode-session'];
        const s2 = state.calls[2].headers['x-opencode-session'];
        assert.ok(sesRe.test(s0), 'first session id is opencode mint format: ' + s0);
        assert.ok(sesRe.test(s1), 'rotated session id is opencode mint format: ' + s1);
        assert.ok(sesRe.test(s2), 'rotated session id is opencode mint format: ' + s2);
        assert.equal(s1, s0, 'first retry reuses the same minted id');
        assert.notEqual(s2, s0, 'rotation mints a different session id');
        assert.equal(state.calls[0].headers['x-opencode-session-id'], s0, 'session id headers agree');
        assert.ok(msgRe.test(state.calls[0].headers['x-opencode-request']), 'request id is minted msg format: ' + state.calls[0].headers['x-opencode-request']);
        const st = await requestJson(p2.base, '/status');
        assert.equal(st.body.sessions.mode, 'mint', 'pool reports mint mode');
        assert.ok(st.body.sessions.minted >= 2, 'pool counted its mints');
        ok('mint mode: fresh opencode-format session ids + minted request ids + rotate-on-429');
      } finally {
        p2.server.close();
      }
    }

    // ---- 7. N-key rotation: quota 429s rotate Bearer keys + sessions ----
    {
      const { parseRetryAfter } = require('../src/keys');
      assert.equal(parseRetryAfter('120'), 120000, 'Retry-After delta-seconds parsed');
      assert.equal(parseRetryAfter(null), 0, 'missing Retry-After -> 0');
      assert.equal(parseRetryAfter('garbage'), 0, 'unparseable Retry-After -> 0');

      state.rejectSessions.clear();
      state.rejectFirstN = 2; // refuse first two upstream chat calls -> third attempt lands on a fresh key
      state.calls.length = 0;
      // Section 6 emptied the session env for mint mode; restore pinned ids.
      process.env.SESSION_IDS = 'ses_bad,ses_good';
      process.env.FALLBACK_SESSION_ID = 'ses_fallback';
      process.env.SESSION_MINT = 'false'; // deterministic pinned sessions for this section
      process.env.SESSION_SCAN = 'false';
      process.env.OPENCODE_ENVELOPE_AUTH = 'true'; // section 7 runs last: no reset needed
      delete require.cache[require.resolve('../src/config')]; // config is cached across sections
      const p3 = await startProxy(gatewayPort);
      try {
        const r = await chat(p3.base, {
          model: 'deepseek-v4.1-flash-free',
          stream: false,
          messages: [{ role: 'user', content: 'rotate keys' }],
        });
        assert.equal(r.status, 200, 'request eventually succeeds on a fresh key: ' + JSON.stringify(r.body).slice(0, 200));
        const auths = state.calls.map((c) => String(c.headers.authorization || ''));
        const sess = state.calls.map((c) => c.headers['x-opencode-session-id']);
        assert.deepEqual(
          auths,
          ['Bearer key_alpha', 'Bearer key_beta', 'Bearer key_gamma'],
          'quota 429s rotate the Bearer key across the pool; got: ' + JSON.stringify(auths) + ' sessions: ' + JSON.stringify(sess)
        );
        assert.equal(sess[0], sess[1], 'attempt 2 keeps the session (transient-retry policy)');
        assert.notEqual(sess[2], sess[0], 'attempt 3 rotates the session as well');
        const st = await requestJson(p3.base, '/status');
        assert.equal(st.body.apiKeys.total, 3, '/status reports the key pool');
        assert.equal(st.body.apiKeys.bad, 0, 'no key marked bad');
        assert.ok(st.body.apiKeys.cooling >= 1, 'quota-cooled keys are visible');
        ok('N-key rotation: quota 429s cool keys and rotate Bearer + session; /status reports pool');
      } finally {
        p3.server.close();
      }
    }

    console.log(`\nsmoke: ${passed} checks passed`);
  } finally {
    proxy.server.close();
    gateway.close();
  }
})().catch((err) => {
  console.error('\nsmoke FAILED:', err && err.message ? err.message : err);
  process.exitCode = 1;
});
