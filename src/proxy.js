'use strict';

const crypto = require('crypto');
const { buildCliHeaders, buildUpstreamBody } = require('./cli-envelope');
const { renameToolArgs, createSseArgRewriter } = require('./tool-args');
const { maskKey } = require('./keys');
const bodyLogger = require('../tools/body-logger');

const MAX_BODY_BYTES = 32 * 1024 * 1024;

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function openAiError(message, type = 'server_error', code = 'opencode_inference_error') {
  return { error: { message, type, code, param: null } };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('request body exceeds 32MB'), { code: 'BODY_TOO_LARGE' }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function relayHeaders(upstream, res) {
  for (const name of ['content-type', 'cache-control', 'retry-after', 'x-request-id']) {
    const value = upstream.headers.get(name);
    if (value) res.setHeader(name, value);
  }
}

async function relayBody(upstream, res) {
  if (upstream.body) {
    for await (const chunk of upstream.body) {
      if (res.destroyed) return;
      res.write(chunk);
    }
  }
  if (!res.destroyed) res.end();
}

async function fetchWithTimeout(cfg, url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.openCodeTimeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// SSE handling
//
// The opencode.ai gateway only admits stream:true requests, so in envelope
// mode the upstream response is always an SSE stream. For clients that asked
// for stream:false we re-aggregate it into a single OpenAI chat.completion
// JSON object; for stream:true clients we relay the SSE bytes verbatim.
// ---------------------------------------------------------------------------

function emptyCompletion(model) {
  return {
    id: 'chatcmpl-' + crypto.randomBytes(12).toString('hex'),
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{
      index: 0,
      message: { role: 'assistant', content: '' },
      finish_reason: null,
    }],
    usage: null,
  };
}

// Merge one parsed SSE chunk object into the aggregated completion.
function mergeChunk(acc, obj, model) {
  const choice = obj && Array.isArray(obj.choices) ? obj.choices[0] : null;
  if (!choice) {
    if (obj && obj.usage) acc.usage = obj.usage;
    return;
  }
  const delta = choice.delta || {};
  const msg = acc.choices[0].message;
  if (typeof delta.content === 'string') msg.content += delta.content;
  if (typeof delta.reasoning_content === 'string') {
    msg.reasoning_content = (msg.reasoning_content || '') + delta.reasoning_content;
  }
  if (Array.isArray(delta.tool_calls)) {
    for (const frag of delta.tool_calls) {
      const idx = Number.isInteger(frag.index) ? frag.index : (msg.tool_calls ? msg.tool_calls.length : 0);
      if (!msg.tool_calls) msg.tool_calls = [];
      while (msg.tool_calls.length <= idx) {
        msg.tool_calls.push({ index: msg.tool_calls.length, id: '', type: 'function', function: { name: '', arguments: '' } });
      }
      const slot = msg.tool_calls[idx];
      if (frag.id) slot.id = frag.id;
      if (frag.type) slot.type = frag.type;
      if (frag.function) {
        if (frag.function.name) slot.function.name += frag.function.name;
        if (typeof frag.function.arguments === 'string') slot.function.arguments += frag.function.arguments;
      }
    }
  }
  if (choice.finish_reason) acc.choices[0].finish_reason = choice.finish_reason;
  if (obj.usage) acc.usage = obj.usage;
}

// Consume the whole SSE stream and return the aggregated completion object.
async function aggregateSse(upstream, model) {
  const acc = emptyCompletion(model);
  const decoder = new TextDecoder();
  let buffer = '';
  const feed = (text) => {
    buffer += text;
    let nl;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl).replace(/\r$/, '');
      buffer = buffer.slice(nl + 1);
      if (!line.startsWith('data:')) continue; // ignore comments/event/id lines
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try { mergeChunk(acc, JSON.parse(data), model); } catch (_) { /* partial frame */ }
    }
  };
  if (upstream.body) {
    for await (const chunk of upstream.body) feed(decoder.decode(chunk, { stream: true }));
  }
  feed(decoder.decode());
  if (!acc.choices[0].finish_reason) acc.choices[0].finish_reason = 'stop';
  if (!acc.choices[0].message.content && acc.choices[0].message.tool_calls) {
    // keep tool_calls-only completions as-is
  }
  return acc;
}

// ---------------------------------------------------------------------------
// Model list — served from the shared cache (free-tier friendly).
// ---------------------------------------------------------------------------

async function handleModelList(req, res, ctx) {
  const { cfg, logger } = ctx;
  try {
    if (ctx.modelsCache) {
      const list = await ctx.modelsCache.get();
      return sendJson(res, 200, list);
    }
    const headers = { Accept: 'application/json' };
    if (cfg.openCodeApiKey) headers.Authorization = `Bearer ${cfg.openCodeApiKey}`;
    const upstream = await fetchWithTimeout(cfg, cfg.openCodeModelsUrl, { method: 'GET', headers });
    relayHeaders(upstream, res);
    res.writeHead(upstream.status);
    await relayBody(upstream, res);
    if (!upstream.ok) logger.warn(`OpenCode model list returned HTTP ${upstream.status}`);
  } catch (err) {
    const timedOut = err.name === 'AbortError';
    const status = timedOut ? 504 : 502;
    const message = timedOut
      ? `OpenCode model list timed out after ${cfg.openCodeTimeoutMs}ms`
      : `cannot reach the OpenCode model list at ${cfg.openCodeModelsUrl}: ${err.message}`;
    logger.error(message);
    if (!res.headersSent) sendJson(res, status, openAiError(message));
    else if (!res.destroyed) res.end();
  }
}

// ---------------------------------------------------------------------------
// Chat completions
// ---------------------------------------------------------------------------

// Old v4 behavior: plain forward with Bearer API key, no client identity.
async function passthroughCompletion(req, res, ctx, payload) {
  const { cfg, logger } = ctx;
  if (!cfg.openCodeApiKey) {
    return sendJson(res, 503, openAiError('set OPENCODE_API_KEY to a Console API key authorized for direct inference', 'server_error', 'missing_upstream_key'));
  }
  const headers = {
    Accept: payload.stream === true ? 'text/event-stream' : 'application/json',
    Authorization: `Bearer ${cfg.openCodeApiKey}`,
    'Content-Type': 'application/json',
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.openCodeTimeoutMs);
  const abortUpstream = () => controller.abort();
  req.once('aborted', abortUpstream);
  res.once('close', () => { if (!res.writableEnded) abortUpstream(); });
  try {
    const upstream = await fetch(cfg.openCodeInferenceUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    relayHeaders(upstream, res);
    res.writeHead(upstream.status);
    logger.info(`OpenCode inference request (passthrough): model=${payload.model} stream=${payload.stream === true} status=${upstream.status}`);
    await relayBody(upstream, res);
  } catch (err) {
    if (res.destroyed) return;
    const timedOut = err.name === 'AbortError';
    const status = timedOut ? 504 : 502;
    const message = timedOut
      ? `OpenCode inference request timed out after ${cfg.openCodeTimeoutMs}ms`
      : `cannot reach OpenCode inference endpoint at ${cfg.openCodeInferenceUrl}: ${err.message}`;
    logger.error(message);
    if (!res.headersSent) sendJson(res, status, openAiError(message));
    else if (!res.destroyed) res.end();
  } finally {
    clearTimeout(timer);
    req.off('aborted', abortUpstream);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The opencode free tier allows ~1 concurrent generation per account: in
// production logs, parallel requests produce one 200 and the rest 429
// "FreeUsageLimitError" within the same second. So gateway calls are
// serialized through this slot queue — concurrent downstream requests wait
// and run one at a time. Retry backoffs happen while holding the slot, so
// retries cannot collide with the queue either.
let gatewaySlots = null;
function getGatewaySlots(cfg, logger) {
  if (gatewaySlots) return gatewaySlots;
  const limit = cfg.gatewayMaxConcurrency;
  if (!Number.isFinite(limit) || limit <= 0) return null; // queuing disabled
  let active = 0;
  const waiting = [];
  gatewaySlots = function schedule(fn) {
    return new Promise((resolve, reject) => {
      const run = async () => {
        active++;
        try {
          resolve(await fn());
        } catch (err) {
          reject(err);
        } finally {
          active--;
          const next = waiting.shift();
          if (next) next();
        }
      };
      if (active < limit) {
        run();
      } else {
        logger.info(`gateway slot queue: request queued (${waiting.length + 1} waiting, limit ${limit})`);
        waiting.push(run);
      }
    });
  };
  return gatewaySlots;
}

// Envelope mode: every request leaves this proxy wearing the exact identity
// of a real opencode CLI agent call (captured headers + CLI envelope body +
// a freshly minted session id — the gateway validates the id's structure,
// not a registry of known sessions). The gateway's 5xx / 429 answers
// are usually TRANSIENT: per-account concurrency limits or quota flicker —
// production logs show the same session answering 200 one second after a
// 429. So on those statuses we back off, retry the same session once, and
// only then rotate to another session id, instead of giving up.
//
// N-key rotation (src/keys.js): the free quota is charged PER ACCOUNT and
// accounts are identified by the Bearer key, so session rotation alone
// cannot beat a real "FreeUsageLimitError" wall. When a quota 429 hits, the
// current key is cooled down (honouring Retry-After) and the next attempt
// uses the next healthy key with a fresh session; the pool loops back to
// earlier keys once their cooldowns expire. 401/403 marks a key hard-bad.
async function envelopeCompletion(req, res, ctx, payload) {
  const { cfg, logger } = ctx;
  const pool = ctx.sessionPool;
  const keyPool = ctx.keyPool || null;

  const wantedStream = payload.stream === true;
  const upstreamBody = buildUpstreamBody(payload, payload.model, {
    appendClientSystem: cfg.appendClientSystem,
    maxTools: cfg.maxTools,
  });
  const bodyText = JSON.stringify(upstreamBody);

  const tried = new Set();
  const maxAttempts = 1 + Math.max(0, cfg.sessionRotateRetries);
  let lastSessionId = null;
  let sameSessionRetried = false;
  const usedKeys = new Set();   // keys already spent in THIS request (rotation prefers fresh ones)
  let currentKey = null;        // key of the previous attempt (for swap accounting)
  let lastError = null;         // last rotatable gateway error { status, detail } for honest relays

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (res.destroyed) return;
    if (attempt > 1) {
      // Exponential-ish backoff: 1s, 2s, 3s, ... — gives the gateway's
      // concurrency window / quota flicker time to clear before we retry.
      const waitMs = 1000 * (attempt - 1);
      logger.info(`backing off ${waitMs}ms before retry (attempt ${attempt}/${maxAttempts})`);
      await sleep(waitMs);
      if (res.destroyed) return;
    }
    let sessionId = null;
    if (attempt === 1) {
      if (pool) sessionId = pool.pick(tried);
    } else if (!sameSessionRetried && lastSessionId) {
      // First retry: same session (429s are usually transient, not session-bound).
      sameSessionRetried = true;
      sessionId = lastSessionId;
    } else {
      // Later retries: rotate to a different session id.
      if (lastSessionId) tried.add(lastSessionId);
      if (pool) sessionId = pool.pick(tried);
    }
    lastSessionId = sessionId;
    if (!sessionId) {
      return sendJson(res, 503, openAiError(
        'no opencode session id available: enable SESSION_MINT=true (default) ' +
        'or set SESSION_IDS / FALLBACK_SESSION_ID in .env',
        'server_error',
        'missing_session'
      ));
    }

    // Pick this attempt's account key (N-key pool; falls back to the single
    // OPENCODE_API_KEY, or keyless when no key is configured at all).
    let apiKey = null;
    if (cfg.envelopeAuth) {
      if (keyPool && keyPool.size) {
        apiKey = keyPool.pick(usedKeys);
        if (apiKey && apiKey !== currentKey) { if (currentKey) keyPool.noteSwap(); currentKey = apiKey; }
      } else if (cfg.openCodeApiKey) {
        apiKey = cfg.openCodeApiKey;
      }
    }
    if (cfg.envelopeAuth && keyPool && keyPool.size && !apiKey) {
      // No usable key at all: every key is hard-bad, or all are cooling.
      if (lastError && attempt > 1) {
        return sendJson(res, lastError.status, openAiError(
          `all ${keyPool.size} OpenCode API keys are quota-cooled or rejected; ` +
          `last gateway error: ${lastError.detail}`,
          'server_error',
          'keys_exhausted'
        ));
      }
      return sendJson(res, 503, openAiError(
        'all OpenCode API keys in the pool were rejected by the gateway (401/403) ' +
        '— check or replace OPENCODE_API_KEYS in .env',
        'server_error',
        'all_keys_rejected'
      ));
    }
    if (apiKey && keyPool) keyPool.noteUsed(apiKey);

    const headers = buildCliHeaders({ sessionId });
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), cfg.openCodeTimeoutMs);
    const abortUpstream = () => controller.abort();
    const onClose = () => { if (!res.writableEnded) abortUpstream(); };
    req.once('aborted', abortUpstream);
    res.once('close', onClose);
    const cleanup = () => {
      clearTimeout(timer);
      req.off('aborted', abortUpstream);
      res.off('close', onClose);
    };

    let upstream;
    try {
      bodyLogger.saveUpstream(cfg.openCodeInferenceUrl, upstreamBody, { ...headers, 'Content-Type': 'application/json' });
      upstream = await fetch(cfg.openCodeInferenceUrl, {
        method: 'POST',
        headers: { ...headers, 'Content-Type': 'application/json' },
        body: bodyText,
        signal: controller.signal,
      });
    } catch (err) {
      cleanup();
      if (res.destroyed) return;
      const timedOut = err.name === 'AbortError';
      const status = timedOut ? 504 : 502;
      const message = timedOut
        ? `OpenCode inference request timed out after ${cfg.openCodeTimeoutMs}ms`
        : `cannot reach OpenCode inference endpoint at ${cfg.openCodeInferenceUrl}: ${err.message}`;
      logger.error(message);
      return sendJson(res, status, openAiError(message));
    }

    // 5xx / 429 from the gateway = identity or session problem, not quota:
    // rotate the session id and retry (unless we are out of attempts).
    const rotatable = upstream.status === 429 || upstream.status >= 500;
    if (rotatable && attempt < maxAttempts) {
      let detail = '';
      try { detail = (await upstream.text()).slice(0, 300); } catch (_) { /* body already gone */ }
      lastError = { status: upstream.status, detail };
      // Quota-flavoured 429 = the account is out of free usage: cool this key
      // down (Retry-After when the gateway sends one) so the next attempt
      // rotates to another account key. Other rotatables (5xx, plain 429
      // flicker) only spend the key for THIS request — no global cooldown.
      const quotaHit = upstream.status === 429 &&
        /FreeUsageLimit|quota|usage limit|rate.?limit/i.test(detail);
      if (keyPool && apiKey && keyPool.size) {
        usedKeys.add(apiKey);
        if (quotaHit) keyPool.coolDown(apiKey, upstream.headers.get('retry-after'));
      }
      logger.warn(
        `gateway returned HTTP ${upstream.status} for session ${sessionId} key=${apiKey ? maskKey(apiKey) : 'none'} ` +
        `(attempt ${attempt}/${maxAttempts}) — transient gateway limit; will back off and retry ` +
        `(same session first, then rotate). detail: ${detail}`
      );
      tried.add(sessionId);
      cleanup();
      continue;
    }

    try {
      if (upstream.ok && wantedStream) {
        relayHeaders(upstream, res);
        if (!res.getHeader('content-type')) res.setHeader('content-type', 'text/event-stream');
        res.writeHead(upstream.status);
        logger.info(`OpenCode envelope request: model=${payload.model} session=${sessionId} stream=true status=${upstream.status}`);
        // Relay the SSE stream through the tool-argument rewriter: CLI-style
        // camelCase argument keys (forced by the core schemas we must send)
        // become DSH snake_case before the client's accumulator sees them.
        const xform = createSseArgRewriter();
        if (upstream.body) {
          const decoder = new TextDecoder();
          for await (const chunk of upstream.body) {
            if (res.destroyed) break;
            const out = xform.feed(decoder.decode(chunk, { stream: true }));
            if (out) res.write(out);
          }
          const tail = xform.feed(decoder.decode());
          if (tail && !res.destroyed) res.write(tail);
          const fin = xform.flush();
          if (fin && !res.destroyed) res.write(fin);
        }
        if (!res.destroyed) res.end();
      } else if (upstream.ok) {
        const completion = await aggregateSse(upstream, payload.model);
        for (const tc of completion.choices[0].message.tool_calls || []) {
          if (tc && tc.function) tc.function.arguments = renameToolArgs(tc.function.name, tc.function.arguments);
        }
        logger.info(`OpenCode envelope request: model=${payload.model} session=${sessionId} stream=false(status=${upstream.status}) re-aggregated ${completion.choices[0].message.content.length} chars`);
        sendJson(res, 200, completion);
      } else {
        // Non-rotatable error (or retries exhausted): preserve the real body
        // so the downstream client sees the actual gateway error.
        if (keyPool && apiKey && (upstream.status === 401 || upstream.status === 403)) {
          keyPool.markBad(apiKey, upstream.status);
        }
        const text = await upstream.text().catch(() => '');
        relayHeaders(upstream, res);
        res.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') || 'application/json' });
        logger.warn(`OpenCode envelope request failed: model=${payload.model} session=${sessionId} key=${apiKey ? maskKey(apiKey) : 'none'} status=${upstream.status} detail=${text.slice(0, 300)}`);
        res.end(text);
      }
    } catch (err) {
      if (!res.destroyed && !res.headersSent) {
        sendJson(res, 502, openAiError(`upstream stream error: ${err.message}`));
      } else if (!res.destroyed) {
        res.end();
      }
    } finally {
      cleanup();
    }
    return;
  }
}

async function handleChatCompletion(req, res, ctx) {
  const { cfg, logger } = ctx;
  let raw;
  try {
    raw = await readBody(req);
  } catch (err) {
    const status = err.code === 'BODY_TOO_LARGE' ? 413 : 400;
    return sendJson(res, status, openAiError(err.message, 'invalid_request_error', 'invalid_request'));
  }

  let payload;
  try {
    payload = JSON.parse(raw.toString('utf8') || '{}');
  } catch (_) {
    return sendJson(res, 400, openAiError('request body is not valid JSON', 'invalid_request_error', 'invalid_json'));
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return sendJson(res, 400, openAiError('request body must be a JSON object', 'invalid_request_error', 'invalid_request'));
  }
  if (!Array.isArray(payload.messages) || payload.messages.length === 0) {
    return sendJson(res, 400, openAiError('messages must be a non-empty array', 'invalid_request_error', 'invalid_messages'));
  }

  if (!payload.model && cfg.defaultModel) payload.model = cfg.defaultModel;
  if (!payload.model) {
    return sendJson(res, 400, openAiError('model is required; set DEFAULT_MODEL or include model in the request', 'invalid_request_error', 'missing_model'));
  }
  bodyLogger.saveIncoming(payload);

  if (cfg.clientMode === 'passthrough') {
    if (!cfg.openCodeApiKey) {
      return sendJson(res, 503, openAiError('set OPENCODE_API_KEY to a Console API key authorized for direct inference', 'server_error', 'missing_upstream_key'));
    }
    return passthroughCompletion(req, res, ctx, payload);
  }
  const slots = getGatewaySlots(cfg, ctx.logger);
  if (slots) return slots(() => envelopeCompletion(req, res, ctx, payload));
  return envelopeCompletion(req, res, ctx, payload);
}

module.exports = { handleChatCompletion, handleModelList, aggregateSse, mergeChunk };
