'use strict';

const DEFAULT_TTL_MS = 120_000;   // token lifetime
const REFRESH_BUFFER_MS = 15_000; // refresh this many ms before expiry

class TokenManager {
  #token = null;
  #expiresAt = 0;
  #churnCount = 0;
  #refreshTimer = null;
  #fetcher;
  #ttl;
  #buffer;

  constructor(fetcher, { ttl = DEFAULT_TTL_MS, buffer = REFRESH_BUFFER_MS } = {}) {
    this.#fetcher = fetcher;
    this.#ttl = ttl;
    this.#buffer = buffer;
  }

  get churnCount() { return this.#churnCount; }

  // Returns the current token, refreshing proactively if needed.
  async getToken() {
    if (!this.#token || Date.now() >= this.#expiresAt) {
      await this.#doRefresh();
    }
    return this.#token;
  }

  // Call this for every outbound response so reactive 401s are counted too.
  recordResponse(status) {
    if (status === 401) this.#churnCount++;
  }

  destroy() {
    if (this.#refreshTimer) {
      clearTimeout(this.#refreshTimer);
      this.#refreshTimer = null;
    }
  }

  async #doRefresh() {
    const result = await this.#fetcher();
    if (result.status === 401) {
      this.#churnCount++;
      throw new Error('token fetch returned 401');
    }
    this.#token = result.token;
    this.#expiresAt = Date.now() + this.#ttl;
    this.#scheduleNext();
  }

  #scheduleNext() {
    if (this.#refreshTimer) clearTimeout(this.#refreshTimer);
    const delay = Math.max(0, this.#ttl - this.#buffer);
    this.#refreshTimer = setTimeout(() => this.#doRefresh(), delay);
    if (this.#refreshTimer.unref) this.#refreshTimer.unref();
  }
}

module.exports = { TokenManager, DEFAULT_TTL_MS, REFRESH_BUFFER_MS };
