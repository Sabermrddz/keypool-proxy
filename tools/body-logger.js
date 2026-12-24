// Log the FULL request bodies DSH sends to the gateway, so we can see exactly
// what differs from our passing probes. Set PROXY_LOG_BODIES=true in .env.
// Appends one JSON line per request to log/bodies/<ts>-<n>.json (raw incoming)
// and log/bodies/<ts>-<n>-upstream.json (what we actually send to opencode.ai).
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'log', 'bodies');
let seq = 0;

function save(tag, obj) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    const file = path.join(DIR, `${Date.now()}-${++seq}-${tag}.json`);
    fs.writeFileSync(file, JSON.stringify(obj, null, 2));
    return file;
  } catch {
    return null;
  }
}

module.exports = {
  enabled: () => String(process.env.PROXY_LOG_BODIES || 'false').toLowerCase() === 'true',
  saveIncoming: (payload) => (module.exports.enabled() ? save('incoming', payload) : null),
  saveUpstream: (url, body, headers) => {
    if (!module.exports.enabled()) return null;
    const masked = { ...(headers || {}) };
    if (masked.Authorization) masked.Authorization = 'Bearer ***';
    return save('upstream', { url, headers: masked, body });
  },
};
