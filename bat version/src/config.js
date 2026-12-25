'use strict';
const fs = require('fs');
const path = require('path');

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match || process.env[match[1]] !== undefined) continue;
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    process.env[match[1]] = value;
  }
}

function loadConfig(rootDir) {
  loadDotEnv(path.join(rootDir, '.env'));

  const configFile = path.join(rootDir, 'config.json');
  let fileConfig = {};
  if (fs.existsSync(configFile)) {
    try { fileConfig = JSON.parse(fs.readFileSync(configFile, 'utf8')); }
    catch (err) { throw new Error(`config.json is not valid JSON: ${err.message}`); }
  }

  const pick = (envName, fileName, fallback) => {
    const fromEnv = process.env[envName];
    if (fromEnv !== undefined && fromEnv !== '') return fromEnv;
    const fromFile = fileConfig[fileName];
    return fromFile !== undefined && fromFile !== null ? fromFile : fallback;
  };
  const csvList = (value) => String(value || '').split(',').map((s) => s.trim()).filter(Boolean);
  const openCodeInferenceUrl = String(pick(
    'OPENCODE_INFERENCE_URL',
    'openCodeInferenceUrl',
    'https://opencode.ai/inference/openai/v1/chat/completions'
  )).replace(/\/+$/, '');
  const defaultModel = String(pick('DEFAULT_MODEL', 'defaultModel', ''));
  const clientMode = String(pick('OPENCODE_CLIENT_MODE', 'clientMode', 'envelope')).toLowerCase();
  const openCodeApiKey = String(pick('OPENCODE_API_KEY', 'openCodeApiKey', ''));
  // N-key pool: OPENCODE_API_KEYS=k1,k2,k3 (comma-separated). Falls back to
  // the single OPENCODE_API_KEY, so one-key setups keep working unchanged.
  // Quota errors (FreeUsageLimitError 429) rotate through the pool; see
  // src/keys.js.
  const apiKeysRaw = csvList(pick('OPENCODE_API_KEYS', 'apiKeys', ''));
  const apiKeys = apiKeysRaw.length ? apiKeysRaw : (openCodeApiKey ? [openCodeApiKey] : []);

  return {
    rootDir,
    port: Number(pick('PORT', 'port', 8787)),
    host: String(pick('HOST', 'host', '127.0.0.1')),
    openCodeInferenceUrl,
    openCodeModelsUrl: String(pick(
      'OPENCODE_MODELS_URL',
      'openCodeModelsUrl',
      'https://opencode.ai/inference/v1/models'
    )).replace(/\/+$/, ''),
    openCodeApiKey,
    apiKeys,
    // Default quota cooldown for a key when the gateway sends no Retry-After.
    keyCooldownMs: Math.max(5, Number(pick('OPENCODE_KEY_COOLDOWN_MS', 'keyCooldownMs', 60)) || 60) * 1000,
    defaultModel,
    openCodeTimeoutMs: Math.max(1000, Number(pick('OPENCODE_TIMEOUT_MS', 'openCodeTimeoutMs', 180000))),
    proxyApiKey: String(pick('PROXY_API_KEY', 'proxyApiKey', '')),
    logFile: pick('LOG_FILE', 'logFile', null) || null,

    // --- OpenCode client (CLI envelope) emulation --------------------------
    // 'envelope'    — wrap every request in the captured opencode CLI envelope
    //                 (default; free-tier models work for any downstream client)
    // 'passthrough' — plain forward with Bearer API key (old v4 behavior)
    clientMode: clientMode === 'passthrough' ? 'passthrough' : 'envelope',
    envelopeAuth: String(pick('OPENCODE_ENVELOPE_AUTH', 'envelopeAuth', 'false')).toLowerCase() === 'true',
    appendClientSystem: String(pick('APPEND_CLIENT_SYSTEM', 'appendClientSystem', 'true')).toLowerCase() !== 'false',
    sessionRotateRetries: Math.max(0, Number(pick('SESSION_ROTATE_RETRIES', 'sessionRotateRetries', 3)) || 0),
    // The opencode free tier allows ~1 concurrent generation per account;
    // parallel requests get 429 "FreeUsageLimitError". The proxy serializes
    // gateway calls through a slot queue (0 disables queuing).
    gatewayMaxConcurrency: (() => {
      const v = Number(pick('GATEWAY_MAX_CONCURRENT', 'gatewayMaxConcurrency', 1));
      return Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 1;
    })(),
    // Safety valve for the upstream tools array (0 = no cap, the default).
    // The gateway showed no count limit of its own (36 tools pass); the real
    // free-tier trap is the `subagent_fork` tool name, handled in cli-envelope.
    maxTools: (() => {
      const v = Number(pick('OPENCODE_MAX_TOOLS', 'maxTools', 0));
      return Number.isFinite(v) ? Math.max(0, Math.floor(v)) : 0;
    })(),
    // Mint session ids locally with opencode's exact algorithm (src/mint.js).
    // Probed live (Dec 2026): the gateway accepts freshly minted session ids
    // with 200 — no registry, no CLI run needed. Set SESSION_MINT=false to
    // fall back to the legacy log-harvest mode (SESSION_IDS / SESSION_SCAN /
    // FALLBACK_SESSION_ID below).
    sessionMint: String(pick('SESSION_MINT', 'sessionMint', 'true')).toLowerCase() !== 'false',
    sessionIds: csvList(pick('SESSION_IDS', 'sessionIds', '')),
    sessionScan: String(pick('SESSION_SCAN', 'sessionScan', 'true')).toLowerCase() !== 'false',
    sessionScanMaxAgeDays: Number(pick('SESSION_SCAN_MAX_AGE_DAYS', 'sessionScanMaxAgeDays', 7)),
    sessionScanMinutes: Math.max(1, Number(pick('SESSION_SCAN_MINUTES', 'sessionScanMinutes', 10))),
    fallbackSessionId: String(pick('FALLBACK_SESSION_ID', 'fallbackSessionId', '')).trim(),
    modelsCacheSeconds: Math.max(30, Number(pick('MODELS_CACHE_SECONDS', 'modelsCacheSeconds', 300))),
    freeOnly: String(pick('FREE_ONLY', 'freeOnly', 'false')).toLowerCase() === 'true',
    freePattern: String(pick('FREE_PATTERN', 'freePattern', '-free')),
    trustedUaPatterns: String(pick('TRUSTED_UA_PATTERNS', 'trustedUaPatterns', '')),
    rejectMessage: String(pick(
      'REJECT_MESSAGE',
      'rejectMessage',
      'You have reached your opencode free usage limit. The limit resets automatically.'
    )),
    rejectRetryAfter: Number(pick('REJECT_RETRY_AFTER', 'rejectRetryAfter', 3600)),
  };
}

module.exports = { loadConfig };
