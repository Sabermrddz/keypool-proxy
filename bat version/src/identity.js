'use strict';

// ---------------------------------------------------------------------------
// Inbound identity gate.
//
// The opencode.ai gateway only serves free-tier models to real OpenCode
// clients (CLI / desktop app / web app / ACP / server SDK). The check is
// purely header-shape based — there is no cryptographic attestation (see
// how-opencode-works.md §4) — so this proxy enforces the SAME policy on its
// own inbound side:
//
//   * a request that carries the OpenCode client markers is forwarded
//     upstream wrapped in the captured CLI envelope (cli-envelope.js);
//   * anything else is answered with the exact "quota exhausted" error the
//     host shows a real client, so a non-OpenCode client can never tell the
//     difference between "you are not OpenCode" and "quota is used up".
//
// Client markers a real OpenCode client always sends (CLI 1.19.3 observed):
//   User-Agent:          opencode/<version>
//   x-opencode-client:   cli | app | desktop | acp | server
//   x-opencode-session:  ses_...   (plus x-opencode-session-id, same value)
// ---------------------------------------------------------------------------

const OPENCODE_CLIENT_VALUES = ['cli', 'app', 'desktop', 'acp', 'server'];

// Trusted non-OpenCode clients (e.g. the DeepSeek Harness desktop app).
// A case-insensitive User-Agent substring match against cfg.trustedUaPatterns
// (env TRUSTED_UA_PATTERNS, comma-separated). Trusted clients need NO
// OpenCode headers: the proxy wraps their request in the full CLI envelope
// upstream exactly like an OpenCode client's, so the gateway cannot tell the
// difference either. Empty list = feature off (original behavior).
function isTrustedClient(headers, patterns) {
  const list = (Array.isArray(patterns) ? patterns : String(patterns || '').split(',')).map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  if (!list.length) return false;
  const h = {};
  for (const k of Object.keys(headers || {})) h[String(k).toLowerCase()] = headers[k];
  const ua = String(h['user-agent'] || '').toLowerCase();
  if (!ua) return false;
  return list.some((p) => ua.includes(p));
}

// Extract and classify the OpenCode client markers from inbound headers.
function fingerprint(headers) {
  // Normalize header keys to lowercase (Node lowercases inbound headers;
  // direct/in-process calls may not).
  const h = {};
  for (const k of Object.keys(headers || {})) h[String(k).toLowerCase()] = headers[k];
  const ua = String(h['user-agent'] || '').trim();
  const client = String(h['x-opencode-client'] || '').trim().toLowerCase();
  const session = String(h['x-opencode-session'] || h['x-opencode-session-id'] || '').trim();
  return {
    userAgent: ua,
    client,
    session,
    uaOk: /^opencode\/\d+(\.\d+)*$/i.test(ua),
    clientOk: OPENCODE_CLIENT_VALUES.includes(client),
    sessionOk: /^ses_[0-9A-Za-z]+$/.test(session),
  };
}

// mode:
//   strict   — all three markers must be present and well-formed (default;
//              matches what the real CLI/app always sends)
//   standard — User-Agent + x-opencode-client required (session optional)
//   loose    — any single OpenCode marker is enough
function isOpenCodeClient(headers, mode) {
  const fp = fingerprint(headers);
  if (mode === 'loose') return fp.uaOk || fp.clientOk || fp.sessionOk;
  if (mode === 'standard') return fp.uaOk && fp.clientOk;
  return fp.uaOk && fp.clientOk && fp.sessionOk;
}

// The fake quota-exhausted reply. Shape mirrors the host's own error body
// ({"type":"error","error":{...}}) so OpenAI-SDK-style clients read
// error.message, and opencode-style clients see FreeUsageLimitError.
function sendQuotaExhausted(res, cfg, retryAfterSec) {
  const secs = Number(retryAfterSec) > 0 ? Number(retryAfterSec) : Number(cfg.rejectRetryAfter) || 3600;
  const body = JSON.stringify({
    type: 'error',
    error: {
      type: 'FreeUsageLimitError',
      message: cfg.rejectMessage,
      code: 'quota_exhausted',
      param: null,
    },
  });
  res.writeHead(429, {
    'Content-Type': 'application/json; charset=utf-8',
    'Retry-After': String(secs),
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

module.exports = { OPENCODE_CLIENT_VALUES, fingerprint, isOpenCodeClient, isTrustedClient, sendQuotaExhausted };
