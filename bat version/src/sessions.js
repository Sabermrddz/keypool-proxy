'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { mintSession } = require('./mint');

// SessionPool hands out OpenCode session ids the opencode.ai gateway accepts.
//
// Empirics (probed live against the real gateway, Dec 2026 — see
// tools/probe-mint.js and tools/probe-mint2.js):
//
//   - The gateway keeps NO registry of known sessions. Freshly minted ids
//     are accepted with 200. The old "persistent account-scoped registry"
//     hypothesis is disproven.
//   - BUT the gateway validates the id's internal structure: session ids
//     must use opencode's DESCENDING mint format
//       ses_ + hex12 + base62(14),  hex12 = (~(ms*4096 + 1)) & (2^48 - 1)
//     so hex12 positions 9-11 are always "ffe" (counter 1). A prefix-valid
//     but structurally random id earns the same misleading 429
//     FreeUsageLimitError as a real quota error.
//   - The embedded timestamp must be plausible: ids minted "now" or "30 days
//     ago" pass; "400 days ago" is rejected. That — not a registry — is why
//     old harvested log sessions were once refused while recent ones worked.
//
// So the default mode MINTS a fresh session per pick (src/mint.js replicates
// the algorithm recovered from opencode v1.19.3). Pinned SESSION_IDS still
// win when set, and minting continues once they are exhausted. Log harvesting
// and the fallback id remain as a legacy mode for SESSION_MINT=false.
//
// Sources, in order of preference:
//   1. cfg.sessionIds        — explicitly pinned ids (SESSION_IDS).
//   2. mintSession()         — fresh id per pick (SESSION_MINT, default on).
//   3. Recent-log scan + cfg.fallbackSessionId — legacy harvest mode.
const SESSION_RE = /message=created id=(ses_[0-9A-Za-z]+)/g;
const SCAN_BYTES = 4 * 1024 * 1024; // tail of each log file to scan
const DEFAULT_MAX_AGE_DAYS = 7;

class SessionPool {
  constructor(cfg, logger) {
    this.cfg = cfg;
    this.logger = logger;
    this.mintEnabled = cfg.sessionMint !== false;
    this.mintedCount = 0;
    this.pinned = (cfg.sessionIds || []).filter(Boolean);
    // Harvesting only runs in legacy mode (mint disabled, nothing pinned).
    this.scanned = (!this.mintEnabled && this.pinned.length === 0 && cfg.sessionScan !== false)
      ? this._scan()
      : [];
    this.lastScan = Date.now();
    this.logger.info(
      this.pinned.length
        ? `session pool: ${this.pinned.length} pinned` +
          (this.mintEnabled ? ', mint armed after exhaustion' : '')
        : this.mintEnabled
          ? 'session pool: minting fresh session ids per request (opencode v1.19.3 algorithm)'
          : `session pool: ${this.scanned.length} discovered ` +
            `(newest first; fallback: ${cfg.fallbackSessionId || 'none'})`
    );
  }

  // Newest-first ordered list of session ids from recent log files.
  _scan() {
    const ids = [];
    const seen = new Set();
    const base = path.join(os.homedir(), '.local', 'share', 'opencode', 'log');
    const maxAgeMs = (this.cfg.sessionScanMaxAgeDays == null ? DEFAULT_MAX_AGE_DAYS : Number(this.cfg.sessionScanMaxAgeDays)) * 86400e3;
    let files = [];
    try {
      const now = Date.now();
      for (const f of fs.readdirSync(base)) {
        if (!f.endsWith('.log')) continue;
        const fp = path.join(base, f);
        try {
          const st = fs.statSync(fp);
          if (now - st.mtimeMs <= maxAgeMs) files.push({ fp, mtimeMs: st.mtimeMs });
        } catch (_) { /* skip unreadable */ }
      }
    } catch (_) { return ids; }
    files.sort((a, b) => b.mtimeMs - a.mtimeMs); // newest file first
    for (const { fp } of files) {
      let fd;
      try {
        const size = fs.statSync(fp).size;
        const from = Math.max(0, size - SCAN_BYTES);
        const buf = Buffer.allocUnsafe(size - from);
        fd = fs.openSync(fp, 'r');
        fs.readSync(fd, buf, 0, buf.length, from);
        const found = [];
        for (const m of buf.toString('utf8').matchAll(SESSION_RE)) found.push(m[1]);
        // Within a file, later entries are newer: prepend in reverse so the
        // globally newest sessions end up at the front of the list.
        for (let i = found.length - 1; i >= 0; i--) {
          if (!seen.has(found[i])) { seen.add(found[i]); ids.push(found[i]); }
        }
      } catch (_) { /* unreadable file */ } finally {
        if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {}
      }
    }
    return ids;
  }

  // Rescan periodically so new CLI sessions get picked up without a restart.
  // Only meaningful in legacy harvest mode.
  refresh() {
    if (this.mintEnabled || this.pinned.length || this.cfg.sessionScan === false) return;
    const everyMs = (this.cfg.sessionScanMinutes || 10) * 60 * 1000;
    if (Date.now() - this.lastScan < everyMs) return;
    this.lastScan = Date.now();
    const next = this._scan();
    if (next.length > 0) {
      if (next.length !== this.scanned.length) {
        this.logger.info(`session pool rescanned: ${this.scanned.length} -> ${next.length} sessions`);
      }
      this.scanned = next;
    }
  }

  all() {
    return this.pinned.length ? this.pinned.slice() : this.scanned.slice();
  }

  // Next session id for an upstream attempt. Pinned ids first (skipping ones
  // already tried in this request), then a freshly minted id — minted ids are
  // always new, so they never collide with `exclude` and rotation on 429/5xx
  // naturally gets a different session. Legacy harvest mode falls back to
  // scanned ids, then the configured fallback.
  pick(exclude) {
    const tried = exclude instanceof Set ? exclude : null;
    for (const id of this.pinned) if (!tried || !tried.has(id)) return id;
    if (this.mintEnabled) {
      this.mintedCount++;
      return mintSession();
    }
    this.refresh();
    for (const id of this.scanned) if (!tried || !tried.has(id)) return id;
    const fb = this.cfg.fallbackSessionId;
    if (fb && (!tried || !tried.has(fb))) return fb;
    if (this.scanned.length) return this.scanned[0];
    return fb || null;
  }

  snapshot() {
    return {
      mode: this.pinned.length ? 'pinned' : (this.mintEnabled ? 'mint' : 'harvest'),
      pinned: this.pinned.length,
      discovered: this.scanned.length,
      minted: this.mintedCount,
    };
  }
}

module.exports = { SessionPool };