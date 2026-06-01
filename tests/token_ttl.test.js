'use strict';

const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { mock } = require('node:test');

const { TokenManager, DEFAULT_TTL_MS, REFRESH_BUFFER_MS } = require('../token_ttl');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeFetcher(tokens = ['tok-a', 'tok-b', 'tok-c', 'tok-d', 'tok-e']) {
  let idx = 0;
  const calls = [];
  async function fetcher() {
    const token = tokens[idx % tokens.length];
    idx++;
    calls.push({ at: Date.now(), token });
    return { status: 200, token };
  }
  fetcher.calls = calls;
  return fetcher;
}

// ---------------------------------------------------------------------------

describe('TokenManager — token-TTL fix (no 401 churn past 120 s)', () => {
  describe('initial fetch', () => {
    it('fetches a token on first getToken() call', async () => {
      const fetcher = makeFetcher();
      const mgr = new TokenManager(fetcher);
      const tok = await mgr.getToken();
      assert.equal(tok, 'tok-a');
      assert.equal(fetcher.calls.length, 1);
      mgr.destroy();
    });

    it('reuses the token on a second call within TTL', async () => {
      const fetcher = makeFetcher();
      const mgr = new TokenManager(fetcher);
      const t1 = await mgr.getToken();
      const t2 = await mgr.getToken();
      assert.equal(t1, t2);
      assert.equal(fetcher.calls.length, 1); // only one fetch
      mgr.destroy();
    });
  });

  describe('proactive refresh — no churn', () => {
    it('proactively refreshes before TTL expires so churnCount stays 0', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });

      const fetcher = makeFetcher();
      const TTL = 120_000;
      const BUFFER = 15_000;
      const mgr = new TokenManager(fetcher, { ttl: TTL, buffer: BUFFER });

      // Bootstrap: fetch the first token.
      const first = await mgr.getToken();
      assert.equal(first, 'tok-a');
      assert.equal(fetcher.calls.length, 1);

      // Advance to just before the proactive-refresh window (104 999 ms).
      t.mock.timers.tick(TTL - BUFFER - 1);
      assert.equal(fetcher.calls.length, 1, 'no extra fetch yet');

      // Advance past the refresh trigger (105 000 ms == TTL - BUFFER).
      t.mock.timers.tick(1);
      // Allow the microtask queue to settle.
      await Promise.resolve();
      await Promise.resolve();

      assert.equal(fetcher.calls.length, 2, 'proactive refresh fired');
      assert.equal(mgr.churnCount, 0, 'no 401 churn');

      // Advance past the original TTL (120 000 ms total). Token is still valid.
      t.mock.timers.tick(BUFFER); // now at 120 000 ms
      const second = await mgr.getToken();
      assert.equal(second, 'tok-b'); // refreshed token, not expired one
      assert.equal(mgr.churnCount, 0, 'still no 401 churn past 120 s');

      mgr.destroy();
    });

    it('keeps churnCount at 0 across multiple TTL cycles beyond 120 s', async (t) => {
      t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });

      const fetcher = makeFetcher();
      const TTL = 120_000;
      const BUFFER = 15_000;
      const mgr = new TokenManager(fetcher, { ttl: TTL, buffer: BUFFER });

      await mgr.getToken(); // first fetch

      // Simulate 3 full TTL cycles (360 s total).
      for (let cycle = 0; cycle < 3; cycle++) {
        t.mock.timers.tick(TTL - BUFFER); // trigger proactive refresh
        await Promise.resolve();
        await Promise.resolve();
        t.mock.timers.tick(BUFFER);       // complete the cycle
        await mgr.getToken();
      }

      assert.equal(mgr.churnCount, 0, `no churn after ${3 * TTL / 1000} s`);
      assert.equal(fetcher.calls.length, 4, '1 initial + 3 proactive refreshes');

      mgr.destroy();
    });
  });

  describe('recordResponse — reactive 401 tracking', () => {
    it('increments churnCount when caller records a 401 response', async () => {
      const fetcher = makeFetcher();
      const mgr = new TokenManager(fetcher);
      await mgr.getToken();

      mgr.recordResponse(200);
      mgr.recordResponse(200);
      mgr.recordResponse(401);
      mgr.recordResponse(200);

      assert.equal(mgr.churnCount, 1);
      mgr.destroy();
    });

    it('churnCount is 0 when all responses are 200', async () => {
      const fetcher = makeFetcher();
      const mgr = new TokenManager(fetcher);
      await mgr.getToken();
      for (let i = 0; i < 50; i++) mgr.recordResponse(200);
      assert.equal(mgr.churnCount, 0);
      mgr.destroy();
    });
  });

  describe('error handling', () => {
    it('counts a 401 from the fetcher itself and throws', async () => {
      const badFetcher = async () => ({ status: 401, token: null });
      const mgr = new TokenManager(badFetcher);
      await assert.rejects(() => mgr.getToken(), /401/);
      assert.equal(mgr.churnCount, 1);
      mgr.destroy();
    });
  });
});
