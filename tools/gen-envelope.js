'use strict';
// Generates src/cli-envelope.js from the captured real OpenCode CLI v1.19.3
// request (oc-capture-full.json) + system prompt file.
const fs = require('fs');
const os = require('os');
const path = require('path');

const promptPath = path.join(__dirname, 'oc-system-prompt.txt');
const capPath = path.join(__dirname, 'oc-capture-full.json');
const prompt = fs.readFileSync(promptPath, 'utf8');
const cap = JSON.parse(fs.readFileSync(capPath, 'utf8'));
const entry = cap.find((e) => e.url.includes('chat/completions'));
if (!entry) throw new Error('no chat/completions entry in capture');
const full = JSON.parse(entry.body);

const CORE = ['bash', 'edit', 'glob', 'grep', 'read', 'write', 'skill', 'task', 'todowrite', 'webfetch', 'websearch'];
const tools = full.tools.filter((t) => t && t.function && CORE.includes(t.function.name));
if (tools.length !== 11) throw new Error(`expected 11 core tools, got ${tools.length}`);

const sys = full.messages.find((m) => m.role === 'system');
const sysText = typeof sys.content === 'string' ? sys.content : (sys.content || []).map((p) => (p && p.text) || '').join('');
if (sysText.length < 11000) throw new Error(`system prompt too short: ${sysText.length}`);

const mod = `'use strict';
const crypto = require('crypto');

// ---------------------------------------------------------------------------
// CLI envelope: the exact request shape the opencode.ai gateway admits.
//
// Generated empirically (J/K rounds, Dec 2026): the gateway only serves
// free-tier models requests that look like a REAL OpenCode CLI agent call.
// The session id must use opencode's mint format (see sessions.js / mint.js:
// descending ses_ ids with a plausible embedded timestamp); structurally
// invalid ids earn a misleading "FreeUsageLimitError" 429. Freshly minted
// ids are accepted — there is no per-account session registry (probed live).
//
// v2.0: KEYLESS. Live probe (Dec 2026) confirmed the gateway authenticates
// by client identity only — a keyless request with these headers + a real
// session id reaches the quota check (429 FreeUsageLimitError with
// Retry-After, never a 401). So no Authorization header is emitted.
//
// DATA below is generated from a captured CLI v1.19.3 request:
//   - SYSTEM_PROMPT: the agent system prompt the CLI sends (verbatim).
//   - CORE_TOOLS:    the 11 core agent tool schemas (verbatim).
// Regenerate with: node tools/gen-envelope.js   (if the CLI version changes).
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = ${JSON.stringify(sysText)};

const CORE_TOOLS = ${JSON.stringify(tools)};

const CLI_VERSION = '1.19.3';

const HEX = '0123456789abcdef';
const B62 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
function rand(set, n) {
  const out = new Array(n);
  const bytes = crypto.randomBytes(n);
  for (let i = 0; i < n; i++) out[i] = set[bytes[i] % set.length];
  return out.join('');
}

// Headers that make the request indistinguishable from a real CLI call.
// project id and request id are proven to accept fresh random values per
// request; the session id must be a real CLI-created session (see sessions.js).
// No Authorization: the gateway does not consume API keys (keyless v2.0).
function buildCliHeaders({ sessionId }) {
  return {
    'Content-Type': 'application/json',
    'Accept': '*/*',
    'User-Agent': 'opencode/' + CLI_VERSION,
    'x-opencode-client': 'cli',
    'x-opencode-project': rand(HEX, 40),
    'x-opencode-request': 'msg_' + rand(B62, 24),
    'x-opencode-session': sessionId,
    'x-opencode-session-id': sessionId,
  };
}

function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((p) => (typeof p === 'string' ? p : (p && p.type === 'text' ? (p.text || '') : ''))).join('');
  }
  return '';
}

// Build the upstream body from a client OpenAI-style request:
//  - exactly ONE system message = captured agent prompt (+ client's system
//    text appended after it, when opts.appendClientSystem is not false),
//  - the 11 core tool schemas verbatim; client tools with new names appended,
//  - stream forced to true (the gateway only admits streaming calls); the
//    proxy re-aggregates SSE back into a JSON completion when the client
//    asked for stream:false,
//  - other client fields (model, max_tokens, tool_choice) are preserved.
function buildUpstreamBody(clientBody, model, opts) {
  const o = opts || {};
  const msgs = Array.isArray(clientBody.messages) ? clientBody.messages : [];
  const clientSystem = msgs
    .filter((m) => m && (m.role === 'system' || m.role === 'developer'))
    .map((m) => textOf(m.content))
    .filter(Boolean)
    .join('\\n');
  const rest = msgs.filter((m) => m && m.role !== 'system' && m.role !== 'developer');
  let systemContent = SYSTEM_PROMPT;
  if (o.appendClientSystem !== false && clientSystem) systemContent += '\\n\\n' + clientSystem;

  const out = {
    model: model,
    messages: [{ role: 'system', content: systemContent }].concat(rest),
    tools: CORE_TOOLS.slice(),
    tool_choice: clientBody.tool_choice || 'auto',
    max_tokens: Number.isFinite(clientBody.max_tokens) ? clientBody.max_tokens : 32000,
    stream: true,
  };

  const seen = new Set(CORE_TOOLS.map((t) => t.function && t.function.name));
  const clientTools = Array.isArray(clientBody.tools) ? clientBody.tools : [];
  for (const t of clientTools) {
    const name = t && t.function && t.function.name;
    if (name && !seen.has(name)) { seen.add(name); out.tools.push(t); }
  }
  return out;
}

module.exports = { SYSTEM_PROMPT, CORE_TOOLS, CLI_VERSION, buildCliHeaders, buildUpstreamBody };
`;

const outPath = 'C:/Users/sober/Desktop/hermes/keypool-proxy/src/cli-envelope.js';
fs.writeFileSync(outPath, mod);
console.log('wrote', outPath, mod.length, 'bytes; prompt len', sysText.length, '; tools', tools.length);
