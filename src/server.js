'use strict';
const http = require('http');
const path = require('path');
const crypto = require('crypto');
const { loadConfig } = require('./config');
const { createLogger } = require('./logger');
const { handleChatCompletion, handleModelList } = require('./proxy');
const { SessionPool } = require('./sessions');
const { KeyPool } = require('./keys');
const { ModelsCache } = require('./models');

const ROOT = path.resolve(__dirname, '..');
const VERSION = '5.3.0';

function matchesApiKey(req, expected) {
  if (!expected) return true;
  const header = String(req.headers.authorization || '');
  const supplied = header.match(/^Bearer\s+(.+)$/i)?.[1] || '';
  const left = Buffer.from(supplied);
  const right = Buffer.from(expected);
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function main() {
  const cfg = loadConfig(ROOT);
  const logger = createLogger(cfg.logFile ? path.resolve(ROOT, cfg.logFile) : null);
  const stats = { startedAt: new Date().toISOString(), requests: 0, failures: 0 };

  // Envelope mode needs a session pool (minted opencode session ids) and a
  // model-list cache. In passthrough mode they are simply unused.
  const sessionPool = cfg.clientMode === 'envelope' ? new SessionPool(cfg, logger) : null;
  // N-key account pool: quota errors rotate Bearer keys (src/keys.js).
  // Passthrough mode stays single-key (v4 behavior).
  const keyPool = cfg.clientMode === 'envelope' ? new KeyPool(cfg, logger) : null;
  const modelsCache = new ModelsCache({ ...cfg, modelsUrl: cfg.openCodeModelsUrl }, logger);
  if (cfg.clientMode === 'envelope') modelsCache.start();

  const ctx = { cfg, logger, sessionPool, keyPool, modelsCache };

  const server = http.createServer(async (req, res) => {
    const url = (req.url || '/').split('?')[0];
    try {
      if (req.method === 'GET' && url === '/health') {
        return sendJson(res, 200, { ok: true, service: 'opencode-inference-proxy', version: VERSION });
      }

      if (req.method === 'GET' && url === '/status') {
        return sendJson(res, 200, {
          ok: true,
          service: 'opencode-inference-proxy',
          version: VERSION,
          startedAt: stats.startedAt,
          clientMode: cfg.clientMode,
          inferenceEndpoint: cfg.openCodeInferenceUrl,
          defaultModel: cfg.defaultModel || null,
          sessions: sessionPool ? sessionPool.snapshot() : null,
          apiKeys: keyPool ? keyPool.snapshot() : null,
          modelsCached: modelsCache.lastError ? null : undefined,
          modelListError: modelsCache.lastError,
          requests: stats.requests,
          failures: stats.failures,
          proxyApiKeyRequired: Boolean(cfg.proxyApiKey),
        });
      }

      // Accept both the canonical /v1/* paths and the bare paths: some
      // clients are configured with the host root as their base URL and
      // then append /chat/completions directly (public ngrok users hit
      // this constantly).
      const isModels = req.method === 'GET' && (url === '/v1/models' || url === '/models');
      const isChat = req.method === 'POST' && (url === '/v1/chat/completions' || url === '/chat/completions');
      if (isModels || isChat) {
        if (!matchesApiKey(req, cfg.proxyApiKey)) {
          return sendJson(res, 401, {
            error: { message: 'invalid proxy API key', type: 'authentication_error', code: 'invalid_api_key', param: null },
          });
        }
        if (req.method === 'GET') return await handleModelList(req, res, ctx);
        stats.requests++;
        const before = res.end;
        res.end = function (...args) {
          if (res.statusCode >= 400) stats.failures++;
          return before.apply(this, args);
        };
        return await handleChatCompletion(req, res, ctx);
      }

      return sendJson(res, 404, {
        error: { message: `no such route: ${req.method} ${url}`, type: 'invalid_request_error', code: 'not_found', param: null },
      });
    } catch (err) {
      logger.error(`unhandled error on ${req.method} ${url}: ${err.stack || err.message}`);
      if (!res.headersSent) return sendJson(res, 500, {
        error: { message: 'internal proxy error', type: 'server_error', code: 'internal', param: null },
      });
      return res.end();
    }
  });

  server.listen(cfg.port, cfg.host, () => {
    logger.info(
      `opencode-inference-proxy v${VERSION} listening on http://${cfg.host}:${cfg.port}; ` +
      `client mode: ${cfg.clientMode}; inference endpoint ${cfg.openCodeInferenceUrl}`
    );
  });

  const shutdown = () => {
    modelsCache.stop();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return server;
}

if (require.main === module) main();

module.exports = { main, matchesApiKey };
