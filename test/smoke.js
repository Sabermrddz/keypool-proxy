'use strict';

// Smoke test for the opencode-client-mode proxy.
//
// Stands up a mock opencode.ai gateway (SSE inference + model list) and a
// fresh proxy instance wired to it, then checks:
//   1. health / auth / model list routes
//   2. envelope mode: CLI identity headers + CLI envelope body upstream,
//      stream forced to true, client system prompt appended, SSE re-aggregated
//      into a JSON completion for stream:false clients
//   3. session rotation: a 429 on one session id retries with another
//   4. quota preservation: when every session is refused, the real gateway
//      error is relayed (not swallowed)
//   5. stream:true clients get the raw SSE relayed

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
process.env.FALLBACK_SESSION_ID = 'ses_fallback';
process.env.SESSION_ROTATE_RETRIES = '3';
process.env.MODELS_CACHE_SECONDS = '300';

const AUTH = { Authorization: 'Bearer smoke-test-key' };
const state = { rejectSessions: new Set(), calls: [] };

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
      assert.equal(state.calls.length, 2, 'one refused attempt + one retry');
      assert.equal(state.calls[0].headers['x-opencode-session'], 'ses_bad');
      assert.equal(state.calls[1].headers['x-opencode-session'], 'ses_good');
      ok('429 on a session rotates to another session and retries');

      const call = state.calls[1];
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

    console.log(`\nsmoke: ${passed} checks passed`);
  } finally {
    proxy.server.close();
    gateway.close();
  }
})().catch((err) => {
  console.error('\nsmoke FAILED:', err && err.message ? err.message : err);
  process.exitCode = 1;
});