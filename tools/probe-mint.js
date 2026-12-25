'use strict';
// ---------------------------------------------------------------------------
// Decisive gateway probe for src/mint.js (the question sessions.js has been
// asking since the K-round: does the gateway actually keep an account-scoped
// registry of session ids, or only check the request shape?).
//
// Probe matrix (sequential, ~2s apart, each request aborted after the first
// SSE event so acceptance = HTTP 200 + first stream chunk):
//   B0  known-good  — newest session id from ~/.local/share/opencode/opencode.db
//                     (created by the current account's CLI; control for
//                     "is the gateway/account/shape healthy right now?")
//   M1  minted #1   — fresh id from src/mint.js (exact opencode algorithm,
//                     descending, counter=1 -> hex tail "ffe")
//   M2  minted #2   — second fresh mint (reproducibility)
//   C1  format-only — ses_ + 24 random base62 chars (old format theory,
//                     no time/counter structure)
//
// Interpretation:
//   B0 pass, M1/M2 pass        -> minting works; registry theory dead;
//                                 proxy can self-mint (ship mint-first pool)
//   B0 pass, M1/M2 429, C1 ?   -> gateway really does bind ids to a registry;
//                                 keep harvesting, minting is decorative
//   B0 fail (429 for all)      -> account/quota/shape issue right now:
//                                 INCONCLUSIVE, rerun later
// ---------------------------------------------------------------------------
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { mintSession, mintMessage, idTimeMs } = require('../src/mint');
const { buildUpstreamBody, buildCliHeaders } = require('../src/cli-envelope');

const ROOT = path.join(__dirname, '..');
const DB = path.join(process.env.USERPROFILE || process.env.HOME, '.local', 'share', 'opencode', 'opencode.db');
const BODY_FILE = path.join(ROOT, 'log', 'bodies', '1798147237484-1-incoming.json');
const GATEWAY = 'https://opencode.ai/inference/openai/v1/chat/completions';
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function knownGoodSession() {
  try {
    const db = new DatabaseSync(DB, { readOnly: true });
    const row = db.prepare('SELECT id FROM session ORDER BY time_created DESC LIMIT 1').get();
    db.close();
    return row ? row.id : null;
  } catch (e) { return null; }
}

function formatOnlySession() {
  let s = '';
  const b = require('crypto').randomBytes(24);
  for (let i = 0; i < 24; i++) s += CHARS[b[i] % 62];
  return 'ses_' + s;
}

async function probe(label, sid, upstream) {
  const headers = buildCliHeaders({ sessionId: sid });
  headers['x-opencode-request'] = mintMessage(); // real msg id, like the CLI sends
  const envTxt = fs.readFileSync(path.join(ROOT, '.env'), 'utf8');
  const key = (envTxt.match(/^OPENCODE_API_KEY=(.+)$/m) || [])[1];
  if (key && key.trim()) headers['Authorization'] = 'Bearer ' + key.trim();

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 60000);
  const t0 = Date.now();
  try {
    const res = await fetch(GATEWAY, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
      body: JSON.stringify(upstream),
      signal: ac.signal,
    });
    let verdict = '';
    if (res.ok) {
      // Acceptance = 200 + first SSE data event; then abort to save quota.
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const nl = buf.indexOf('\n');
          if (nl !== -1) {
            const line = buf.slice(0, nl);
            if (line.startsWith('data:') && line.slice(5).trim() && line.slice(5).trim() !== '[DONE]') { verdict = 'first sse event received'; break; }
          }
        }
      } catch (_) { /* aborted */ } finally { try { await reader.cancel(); } catch (_) {} }
      clearTimeout(timer);
      console.log(`${label}: HTTP ${res.status} (${Date.now() - t0}ms) PASS ${verdict ? '- ' + verdict : '(200, stream closed before first event)'}`);
      return res.status;
    }
    const txt = await res.text();
    clearTimeout(timer);
    let m = '';
    try { m = (JSON.parse(txt).error || {}).message || txt.slice(0, 100); } catch { m = txt.slice(0, 100); }
    console.log(`${label}: HTTP ${res.status} (${Date.now() - t0}ms) FAIL - ${String(m).replace(/\s+/g, ' ').slice(0, 140)}`);
    return res.status;
  } catch (e) {
    clearTimeout(timer);
    console.log(`${label}: ERROR ${e.message}`);
    return 0;
  }
}

(async () => {
  // 0. sanity: minted ids must be structurally real and time-decodable
  const s1 = mintSession();
  const decoded = idTimeMs(s1);
  const nowMod = Date.now() % 68719476736;
  console.log('mint sanity:', s1, '/ pattern', /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/.test(s1), '/ decoded field ms-mod-2^36 =', decoded, '(now mod =', nowMod, ', drift', decoded == null ? '?' : nowMod - decoded, 'ms)');
  if (!/^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/.test(s1)) { console.log('ABORT: mint output malformed'); process.exit(1); }

  const body = JSON.parse(fs.readFileSync(BODY_FILE, 'utf8'));
  const upstream = buildUpstreamBody(body, body.model || 'deepseek-v4.1-flash-free', { maxTools: 0 });

  const b0 = knownGoodSession();
  console.log('B0 known-good session:', b0 || '(db unreadable)');
  console.log('M1 minted #1:', s1);
  console.log('M2 minted #2:', mintSession());
  console.log('C1 format-only:', formatOnlySession());
  console.log('---');

  const results = {};
  if (b0) { results.B0 = await probe('B0 known-good ', b0, upstream); await sleep(2000); }
  results.M1 = await probe('M1 minted #1  ', s1, upstream); await sleep(2000);
  results.M2 = await probe('M2 minted #2  ', mintSession(), upstream); await sleep(2000);
  results.C1 = await probe('C1 format-only', formatOnlySession(), upstream);
  console.log('---');
  console.log('summary:', JSON.stringify(results));
  if (results.B0 && results.B0 !== 200) {
    console.log('VERDICT: INCONCLUSIVE - control (known-good session) also failed; account/quota/shape issue right now. Rerun later.');
  } else if (results.M1 === 200 && results.M2 === 200) {
    console.log('VERDICT: MINT WORKS - freshly minted session ids are accepted; no registry binding. Ship mint-first.');
  } else {
    console.log('VERDICT: MINTED REJECTED while known-good passed - gateway binds ids to a registry. Keep harvesting.');
  }
  process.exit(0);
})();