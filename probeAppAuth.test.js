'use strict';

const assert = require('assert/strict');
const crypto = require('crypto');
const { probe, makeJwt } = require('./probeAppAuth');

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function generateRsaKeyPair() {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });
}

/** Decode a base64url segment without padding. */
function b64urlDecode(s) {
  const padded = s + '='.repeat((4 - (s.length % 4)) % 4);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
}

// ---------------------------------------------------------------------------
// makeJwt
// ---------------------------------------------------------------------------

function testJwtHasThreeParts() {
  const { privateKey } = generateRsaKeyPair();
  const token = makeJwt('42', privateKey);
  const parts = token.split('.');
  assert.equal(parts.length, 3, 'JWT must have header.payload.signature');
  console.log('  PASS testJwtHasThreeParts');
}

function testJwtHeaderAlgorithm() {
  const { privateKey } = generateRsaKeyPair();
  const token = makeJwt('42', privateKey);
  const header = b64urlDecode(token.split('.')[0]);
  assert.equal(header.alg, 'RS256');
  assert.equal(header.typ, 'JWT');
  console.log('  PASS testJwtHeaderAlgorithm');
}

function testJwtPayloadClaims() {
  const { privateKey } = generateRsaKeyPair();
  const now = Math.floor(Date.now() / 1000);
  const token = makeJwt('99', privateKey, now);
  const payload = b64urlDecode(token.split('.')[1]);
  assert.equal(payload.iss, '99');
  assert.equal(payload.iat, now - 60);
  assert.equal(payload.exp, now + 600);
  console.log('  PASS testJwtPayloadClaims');
}

function testJwtInvalidKeyThrows() {
  assert.throws(() => makeJwt('1', 'not-a-pem'), /error/i);
  console.log('  PASS testJwtInvalidKeyThrows');
}

// ---------------------------------------------------------------------------
// probe() — JWT failure stops early
// ---------------------------------------------------------------------------

async function testProbeStopsOnJwtFailure() {
  // Override makeJwt indirectly by injecting a bad key — no monkey-patching needed
  const results = await probe({ appId: '1', privateKeyPem: 'bad_pem', installationId: '99' });
  assert.equal(results.length, 1);
  assert.equal(results[0].step, 'jwt_build');
  assert.equal(results[0].success, false);
  assert.ok(results[0].error, 'error field should be set');
  console.log('  PASS testProbeStopsOnJwtFailure');
}

// ---------------------------------------------------------------------------
// probe() — mock httpRequest via module replacement trick
// ---------------------------------------------------------------------------

/**
 * We need to mock `httpRequest` which is not exported.
 * Strategy: pass a custom fetch-like function by temporarily patching
 * the module's https.request. We use a simpler approach: export a thin
 * wrapper called _httpRequest and patch require cache.
 *
 * Since httpRequest is not exported we test probe() end-to-end by
 * intercepting the real https.request with a custom Agent override.
 * For simplicity we use the module re-require trick with an in-process mock.
 */

function makeHttpsMock(responses) {
  // responses: array of { status, headers, body } consumed in order
  let idx = 0;
  return {
    request(_opts, cb) {
      const resp = responses[idx++] || { status: 500, headers: {}, body: '{}' };
      // Build a fake IncomingMessage
      const { EventEmitter } = require('events');
      const res = new EventEmitter();
      res.statusCode = resp.status;
      res.headers = resp.headers || {};

      const req = new EventEmitter();
      req.write = () => {};
      req.end = () => {
        process.nextTick(() => {
          cb(res);
          process.nextTick(() => {
            res.emit('data', Buffer.from(resp.body || ''));
            res.emit('end');
          });
        });
      };
      return req;
    },
  };
}

async function testProbeFullSuccess() {
  const { privateKey } = generateRsaKeyPair();

  // Temporarily replace the https module used by probeAppAuth
  const mod = require('./probeAppAuth');
  const httpsModule = require('https');

  const origRequest = httpsModule.request.bind(httpsModule);
  const mock = makeHttpsMock([
    { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 1, name: 'test-app' }) },
    { status: 201, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'ghs_xxx' }) },
  ]);
  httpsModule.request = mock.request.bind(mock);

  try {
    const results = await probe({ appId: '1', privateKeyPem: privateKey, installationId: '42' });
    assert.equal(results.length, 3);
    assert.deepEqual(results.map((r) => r.step), ['jwt_build', 'app_info', 'access_token']);
    assert.ok(results.every((r) => r.success), 'all steps should succeed');
    console.log('  PASS testProbeFullSuccess');
  } finally {
    httpsModule.request = origRequest;
  }
}

async function testProbeAppInfo401Captured() {
  const { privateKey } = generateRsaKeyPair();
  const httpsModule = require('https');
  const origRequest = httpsModule.request.bind(httpsModule);

  const errBody = JSON.stringify({ message: 'Bad credentials', documentation_url: 'https://docs.github.com' });
  const mock = makeHttpsMock([
    { status: 401, headers: {}, body: errBody },
    { status: 201, headers: {}, body: '{}' },
  ]);
  httpsModule.request = mock.request.bind(mock);

  try {
    const results = await probe({ appId: '1', privateKeyPem: privateKey, installationId: '42' });
    const appInfo = results[1];
    assert.equal(appInfo.step, 'app_info');
    assert.equal(appInfo.success, false);
    assert.equal(appInfo.statusCode, 401);
    assert.ok(appInfo.responseBody.includes('Bad credentials'));
    assert.equal(appInfo.error, 'HTTP 401');
    console.log('  PASS testProbeAppInfo401Captured');
  } finally {
    httpsModule.request = origRequest;
  }
}

async function testProbeAccessToken404Captured() {
  const { privateKey } = generateRsaKeyPair();
  const httpsModule = require('https');
  const origRequest = httpsModule.request.bind(httpsModule);

  const okApp = JSON.stringify({ id: 1 });
  const errBody = JSON.stringify({ message: 'Not Found' });
  const respHeaders = { 'x-github-request-id': 'abc-123', 'x-ratelimit-remaining': '0' };

  const mock = makeHttpsMock([
    { status: 200, headers: {}, body: okApp },
    { status: 404, headers: respHeaders, body: errBody },
  ]);
  httpsModule.request = mock.request.bind(mock);

  try {
    const results = await probe({ appId: '1', privateKeyPem: privateKey, installationId: '99999' });
    const tokenResult = results[2];
    assert.equal(tokenResult.step, 'access_token');
    assert.equal(tokenResult.success, false);
    assert.equal(tokenResult.statusCode, 404);
    assert.ok(tokenResult.responseBody.includes('Not Found'));
    assert.equal(tokenResult.responseHeaders['x-github-request-id'], 'abc-123');
    console.log('  PASS testProbeAccessToken404Captured');
  } finally {
    httpsModule.request = origRequest;
  }
}

async function testProbeResponseHeadersCaptured() {
  const { privateKey } = generateRsaKeyPair();
  const httpsModule = require('https');
  const origRequest = httpsModule.request.bind(httpsModule);

  const respHeaders = { 'x-github-request-id': 'xyz-789', 'x-ratelimit-remaining': '59' };
  const mock = makeHttpsMock([
    { status: 200, headers: respHeaders, body: '{"id":1}' },
    { status: 201, headers: {}, body: '{"token":"ghs_xxx"}' },
  ]);
  httpsModule.request = mock.request.bind(mock);

  try {
    const results = await probe({ appId: '1', privateKeyPem: privateKey, installationId: '42' });
    const appInfo = results[1];
    assert.equal(appInfo.responseHeaders['x-github-request-id'], 'xyz-789');
    console.log('  PASS testProbeResponseHeadersCaptured');
  } finally {
    httpsModule.request = origRequest;
  }
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

async function run() {
  const suite = [
    ['JWT', [testJwtHasThreeParts, testJwtHeaderAlgorithm, testJwtPayloadClaims, testJwtInvalidKeyThrows]],
    ['probe()', [testProbeStopsOnJwtFailure, testProbeFullSuccess, testProbeAppInfo401Captured, testProbeAccessToken404Captured, testProbeResponseHeadersCaptured]],
  ];

  let passed = 0;
  let failed = 0;

  for (const [groupName, tests] of suite) {
    console.log(`\n${groupName}`);
    for (const t of tests) {
      try {
        await t();
        passed++;
      } catch (e) {
        failed++;
        console.error(`  FAIL ${t.name}: ${e.message}`);
        if (process.env.VERBOSE) console.error(e.stack);
      }
    }
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

run();
