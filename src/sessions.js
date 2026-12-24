'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

// SessionPool holds OpenCode session ids that the opencode.ai gateway will
// accept. Empirically (K-round, Dec 2026) the gateway keeps a persistent,
// account-scoped registry of sessions and rejects ids it does not recognise
// with a misleading "FreeUsageLimitError" 429 (and sometimes a 401).
//
// What works (probed live, Dec 2026):
//   - sessions created by the CURRENT opencode account -> accepted;
//   - sessions from old logs (different account era / evicted) -> rejected.
// So we only scan log files modified recently (default: 7 days) and hand out
// the NEWEST sessions first, rotating down the list on quota/auth errors.
//
// Sources, in order of preference:
//   1. cfg.sessionIds          — explicitly pinned ids (SESSION_IDS).
//   2. Recent-log scan         — ~/.local/share/opencode/log/*.log, newest
//                                file first, sessions in reverse-creation order.
//   3. cfg.fallbackSessionId   — a known-good captured session, last resort.
const SESSION_RE = /message=created id=(ses_[0-9A-Za-z]+)/g;
const SCAN_BYTES = 4 * 1024 * 1024; // tail of each log file to scan
const DEFAULT_MAX_AGE_DAYS = 7;

class SessionPool {
  constructor(cfg, logger) {
    this.cfg = cfg;
    this.logger = logger;
    this.pinned = (cfg.sessionIds || []).filter(Boolean);
    this.scanned = this.pinned.length === 0 && cfg.sessionScan !== false ? this._scan() : [];
    this.lastScan = Date.now();
    this.logger.info(
      `session pool: ${this.pinned.length} pinned, ${this.scanned.length} discovered ` +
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
  refresh() {
    if (this.pinned.length || this.cfg.sessionScan === false) return;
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

  // Newest real session id, skipping ones already tried in this request.
  // Falls back to the configured fallback session, then to the oldest known.
  pick(exclude) {
    this.refresh();
    const all = this.all();
    for (const id of all) if (!(exclude && exclude.has(id))) return id;
    const fb = this.cfg.fallbackSessionId;
    if (fb && !(exclude && exclude.has(fb))) return fb;
    if (all.length) return all[0];
    return fb || null;
  }

  snapshot() {
    return { pinned: this.pinned.length, discovered: this.scanned.length };
  }
}

module.exports = { SessionPool };
