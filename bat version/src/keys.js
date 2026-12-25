'use strict';

// KeyPool rotates OpenCode account API keys (Bearer) across attempts.
//
// Why: the free-tier quota ("FreeUsageLimitError" 429s) is charged PER
// ACCOUNT, and accounts are identified by the API key. Session-id rotation
// (src/sessions.js) cannot beat a real quota wall — we proved the gateway has
// no session registry, but quota follows the key. So when a key hits the
// real limit, the proxy marks it cooling down (honouring the gateway's
// Retry-After when present) and moves to the next key, minting a fresh
// session for the new key (keys and session ids are independent).
//
// Selection policy (pick):
//   pass 1 — healthy keys (not bad, not cooling), skipping ones already
//            tried in this request;
//   pass 2 — if everything healthy is already tried: any non-bad key,
//            ignoring the request-scoped tried set (this is the loop-back
//            when the last key is reached), still skipping hard-bad keys;
//   pass 3 — if every key is cooling: the key whose cooldown expires
//            soonest (a cooled key beats a hard 503 — waiting beats failing);
//   null   — only when every key is marked bad (401/403), so the caller can
//            relay an honest "all keys rejected" error.
//
// Cooldowns are time-based and expire on their own, so the pool recovers
// without a restart: when a cooled window passes, its key is eligible again
// and the pool naturally cycles 1..N..1.

const DEFAULT_COOLDOWN_MS = 60 * 1000; // no Retry-After from the gateway
const MAX_COOLDOWN_MS = 60 * 60 * 1000; // never cool a key out longer than 1h

function maskKey(key) {
  const s = String(key || '');
  if (s.length <= 12) return s ? s[0] + '***' : '(none)';
  return s.slice(0, 8) + '***' + s.slice(-4);
}

// Parse a Retry-After header value (delta-seconds or HTTP-date) into a
// cooldown in ms, clamped to [0, MAX_COOLDOWN_MS].
function parseRetryAfter(value, now = Date.now()) {
  if (value == null) return 0;
  const raw = String(value).trim();
  if (!raw) return 0;
  if (/^\d+$/.test(raw)) return Math.min(MAX_COOLDOWN_MS, Math.max(0, Number(raw) * 1000));
  const when = Date.parse(raw);
  if (Number.isFinite(when)) return Math.min(MAX_COOLDOWN_MS, Math.max(0, when - now));
  return 0;
}

class KeyPool {
  constructor(cfg, logger) {
    this.logger = logger;
    const list = (cfg.apiKeys || []).map((k) => String(k || '').trim()).filter(Boolean);
    // De-duplicate while preserving order.
    this.keys = [...new Set(list)];
    this.bad = new Set();          // hard-rejected keys (401/403): skipped unless all keys are bad
    this.cooldownUntil = new Map(); // key -> epoch ms until which the key is quota-cooled
    this.swaps = 0;                // how many times we rotated to a different key
    this.uses = new Map();         // key -> successful-ish usage count (observability)
    for (const k of this.keys) this.uses.set(k, 0);
    this.defaultCooldownMs = Number.isFinite(Number(cfg.keyCooldownMs)) && Number(cfg.keyCooldownMs) > 0
      ? Number(cfg.keyCooldownMs)
      : DEFAULT_COOLDOWN_MS;
    this.logger.info(
      this.keys.length
        ? `key pool: ${this.keys.length} opencode api key(s) [${this.keys.map(maskKey).join(', ')}]; ` +
          `quota errors rotate keys (cooldown default ${Math.round(this.defaultCooldownMs / 1000)}s, Retry-After honoured)`
        : 'key pool: empty — no Bearer sent upstream (keyless envelope mode)'
    );
  }

  get size() { return this.keys.length; }

  // Cooldown a key after a quota error. retryAfterHeader is the raw gateway
  // header value (may be null); falls back to the configured default.
  coolDown(key, retryAfterHeader) {
    if (!key || !this.uses.has(key)) return;
    const parsed = parseRetryAfter(retryAfterHeader);
    const ms = Math.min(MAX_COOLDOWN_MS, Math.max(parsed, this.defaultCooldownMs));
    const until = Date.now() + ms;
    const prev = this.cooldownUntil.get(key) || 0;
    if (until > prev) this.cooldownUntil.set(key, until);
    this.logger.warn(
      `key pool: ${maskKey(key)} quota-cooled for ${Math.round(ms / 1000)}s` +
      (parsed ? ' (gateway Retry-After)' : ' (default cooldown)')
    );
  }

  // Mark a key hard-bad (gateway answered 401/403: revoked or typo).
  markBad(key, status) {
    if (!key || !this.uses.has(key) || this.bad.has(key)) return;
    this.bad.add(key);
    this.logger.error(`key pool: ${maskKey(key)} rejected by gateway with HTTP ${status} — marked bad, skipped from now on`);
  }

  noteUsed(key) {
    if (key && this.uses.has(key)) this.uses.set(key, (this.uses.get(key) || 0) + 1);
  }

  // Called by the proxy when an attempt moves to a different key than the
  // previous one (observability only).
  noteSwap() { this.swaps++; }

  _healthy(key, now) {
    return !this.bad.has(key) && (this.cooldownUntil.get(key) || 0) <= now;
  }

  // Next key for an upstream attempt. `exclude` is the set of keys already
  // tried in THIS request (rotation should prefer fresh keys first, but may
  // loop back when the pool is smaller than the attempt count). Returns null
  // only when every key is hard-bad.
  pick(exclude) {
    if (!this.keys.length) return null;
    const now = Date.now();
    const tried = exclude instanceof Set ? exclude : null;
    // pass 1: healthy and untried
    for (const k of this.keys) {
      if (this._healthy(k, now) && (!tried || !tried.has(k))) return k;
    }
    // pass 2: loop-back — any untried non-bad key even if cooling
    for (const k of this.keys) {
      if (!this.bad.has(k) && (!tried || !tried.has(k))) return k;
    }
    // pass 3: everything tried — prefer healthy, else soonest-expiring cooldown
    let best = null;
    for (const k of this.keys) {
      if (this.bad.has(k)) continue;
      if (this._healthy(k, now)) return k;
      const until = this.cooldownUntil.get(k) || 0;
      if (best === null || until < (this.cooldownUntil.get(best) || 0)) best = k;
    }
    return best; // null only when every key is bad
  }

  snapshot() {
    const now = Date.now();
    return {
      total: this.keys.length,
      usable: this.keys.filter((k) => this._healthy(k, now)).length,
      cooling: this.keys.filter((k) => !this.bad.has(k) && (this.cooldownUntil.get(k) || 0) > now).length,
      bad: this.bad.size,
      swaps: this.swaps,
      masked: this.keys.map(maskKey),
    };
  }
}

module.exports = { KeyPool, parseRetryAfter, maskKey };
