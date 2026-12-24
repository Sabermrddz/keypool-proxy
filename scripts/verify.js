'use strict';

const path = require('path');
const { loadConfig } = require('../src/config');

async function main() {
  const cfg = loadConfig(path.resolve(__dirname, '..'));
  const host = cfg.host === '0.0.0.0' || cfg.host === '::' ? '127.0.0.1' : cfg.host;
  const base = `http://${host}:${cfg.port}`;
  const headers = cfg.proxyApiKey ? { Authorization: `Bearer ${cfg.proxyApiKey}` } : {};

  try {
    const health = await fetch(`${base}/health`);
    if (!health.ok) throw new Error(`/health returned HTTP ${health.status}`);
    console.log(`Adapter is responding at ${base}`);

    const models = await fetch(`${base}/v1/models`, { headers });
    const body = await models.json().catch(() => null);
    if (!models.ok) throw new Error(`/v1/models returned HTTP ${models.status}: ${JSON.stringify(body)}`);
    const ids = (body && body.data || []).map((model) => model.id);
    if (!ids.length) throw new Error('adapter returned no models');
    console.log(`Configured models: ${ids.join(', ')}`);
    console.log(`OpenCode inference endpoint: ${cfg.openCodeInferenceUrl}`);
  } catch (err) {
    console.error(`Verification failed: ${err.message}`);
    process.exitCode = 1;
  }
}

main();
