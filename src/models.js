'use strict';

// Caches the upstream model list (https://opencode.ai/inference/v1/models)
// and refreshes it in the background every modelsCacheSeconds.
// When freeOnly is enabled, only ids ending in freePattern (default '-free')
// are exposed to clients.
class ModelsCache {
  constructor(cfg, logger) {
    this.cfg = cfg;
    this.logger = logger;
    this.models = [];
    this.fetchedAt = 0;
    this.lastError = null;
    this._timer = null;
  }

  start() {
    const tick = () => {
      this.refresh().catch((err) => {
        this.lastError = err.message;
        this.logger.warn(`model list refresh failed: ${err.message}`);
      });
    };
    tick();
    const intervalMs = Math.max(30, this.cfg.modelsCacheSeconds) * 1000;
    this._timer = setInterval(tick, intervalMs);
    if (this._timer.unref) this._timer.unref();
  }

  stop() {
    if (this._timer) { clearInterval(this._timer); this._timer = null; }
  }

  async refresh() {
    const res = await fetch(this.cfg.modelsUrl, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`upstream models endpoint returned HTTP ${res.status}`);
    const body = await res.json();
    let list = Array.isArray(body) ? body : (body.data || body.models || []);
    list = list
      .map((m) => (typeof m === 'string' ? { id: m, object: 'model' } : m))
      .filter((m) => m && m.id);
    const pat = this.cfg.freePattern.toLowerCase();
    if (this.cfg.freeOnly) {
      list = list.filter((m) => String(m.id).toLowerCase().endsWith(pat));
    }
    this.models = list;
    this.fetchedAt = Date.now();
    this.lastError = null;
    this.logger.info(`model list cached: ${list.length} models${this.cfg.freeOnly ? ` (free-only, suffix "${pat}")` : ''}`);
  }

  // Returns the cached list; forces a synchronous refresh if it was never loaded.
  async get() {
    if (this.models.length === 0 && Date.now() - this.fetchedAt > this.cfg.modelsCacheSeconds * 1000) {
      try { await this.refresh(); } catch (_) { /* serve stale/empty */ }
    }
    return {
      object: 'list',
      data: this.models.map((m) => ({
        ...m,
        created: m.created || Math.floor(this.fetchedAt / 1000) || Math.floor(Date.now() / 1000),
      })),
    };
  }
}

module.exports = { ModelsCache };
