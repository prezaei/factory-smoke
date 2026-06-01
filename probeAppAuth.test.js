'use strict';

const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { probe, makeJwt } = require('./probeAppAuth');

// ── helpers ───────────────────────────────────────────────────────────────────

function generateRsaKeyPair() {
  return crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding:  { type: 'spki',  format: 'pem' },
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });
}

function b64urlDecode(s) {
  const padded = s + '='.repeat((4 - (s.length % 4)) % 4);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
}

/**
 * Returns a mock for https.request that serves `responses` in order.
 * Pass `{ error: new Error(...) }` to simulate a network-level failure.
 */
function makeHttpsMock(responses) {
  let idx = 0;
  return {
    request(_opts, cb) {
      const resp = responses[idx++] || { status: 500, headers: {}, body: '{}' };
      const req = new EventEmitter();
      req.write = () => {};
      req.end = () => {
        process.nextTick(() => {
          if (resp.error) {
            req.emit('error', resp.error);
            return;
          }
          const res = new EventEmitter();
          res.statusCode = resp.status;
          res.headers    = resp.headers || {};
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

/** Run `fn` with https.request temporarily replaced by `mock.request`. */
async function withHttpsMock(mock, fn) {
  const httpsModule = require('https');
  const orig = httpsModule.request.bind(httpsModule);
  httpsModule.request = mock.request.bind(mock);
  try {
    return await fn();
  } finally {
    httpsModule.request = orig;
  }
}

// ── makeJwt ───────────────────────────────────────────────────────────────────

describe('makeJwt', () => {
  test('produces a three-part JWT', () => {
    const { privateKey } = generateRsaKeyPair();
    assert.equal(makeJwt('42', privateKey).split('.').length, 3);
  });

  test('header declares RS256 algorithm', () => {
    const { privateKey } = generateRsaKeyPair();
    const header = b64urlDecode(makeJwt('42', privateKey).split('.')[0]);
    assert.equal(header.alg, 'RS256');
    assert.equal(header.typ, 'JWT');
  });

  test('payload contains correct iss / iat / exp', () => {
    const { privateKey } = generateRsaKeyPair();
    const now     = Math.floor(Date.now() / 1000);
    const payload = b64urlDecode(makeJwt('99', privateKey, now).split('.')[1]);
    assert.equal(payload.iss, '99');
    assert.equal(payload.iat, now - 60);
    assert.equal(payload.exp, now + 600);
  });

  test('throws on an invalid private key', () => {
    assert.throws(() => makeJwt('1', 'not-a-pem'), /error/i);
  });
});

// ── probe() ───────────────────────────────────────────────────────────────────

describe('probe()', () => {
  test('stops after jwt_build on invalid key', async () => {
    const results = await probe({ appId: '1', privateKeyPem: 'bad_pem', installationId: '99' });
    assert.equal(results.length, 1);
    assert.equal(results[0].step, 'jwt_build');
    assert.equal(results[0].success, false);
    assert.ok(results[0].error);
  });

  test('all three steps succeed on happy path', async () => {
    const { privateKey } = generateRsaKeyPair();
    const mock = makeHttpsMock([
      { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 1, name: 'test-app' }) },
      { status: 201, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'ghs_xxx' }) },
    ]);
    const results = await withHttpsMock(mock, () =>
      probe({ appId: '1', privateKeyPem: privateKey, installationId: '42' })
    );
    assert.equal(results.length, 3);
    assert.deepEqual(results.map(r => r.step), ['jwt_build', 'app_info', 'access_token']);
    assert.ok(results.every(r => r.success));
  });

  test('app_info 401 captured with status, body, and error string', async () => {
    const { privateKey } = generateRsaKeyPair();
    const errBody = JSON.stringify({ message: 'Bad credentials', documentation_url: 'https://docs.github.com' });
    const mock = makeHttpsMock([
      { status: 401, headers: {}, body: errBody },
      { status: 201, headers: {}, body: '{}' },
    ]);
    const results = await withHttpsMock(mock, () =>
      probe({ appId: '1', privateKeyPem: privateKey, installationId: '42' })
    );
    const appInfo = results[1];
    assert.equal(appInfo.step, 'app_info');
    assert.equal(appInfo.success, false);
    assert.equal(appInfo.statusCode, 401);
    assert.ok(appInfo.responseBody.includes('Bad credentials'));
    assert.equal(appInfo.error, 'HTTP 401');
  });

  test('access_token 404 captured with status, body, and response headers', async () => {
    const { privateKey } = generateRsaKeyPair();
    const respHeaders = { 'x-github-request-id': 'abc-123', 'x-ratelimit-remaining': '0' };
    const mock = makeHttpsMock([
      { status: 200, headers: {}, body: JSON.stringify({ id: 1 }) },
      { status: 404, headers: respHeaders, body: JSON.stringify({ message: 'Not Found' }) },
    ]);
    const results = await withHttpsMock(mock, () =>
      probe({ appId: '1', privateKeyPem: privateKey, installationId: '99999' })
    );
    const tok = results[2];
    assert.equal(tok.step, 'access_token');
    assert.equal(tok.success, false);
    assert.equal(tok.statusCode, 404);
    assert.ok(tok.responseBody.includes('Not Found'));
    assert.equal(tok.responseHeaders['x-github-request-id'], 'abc-123');
  });

  test('response headers captured on successful app_info', async () => {
    const { privateKey } = generateRsaKeyPair();
    const respHeaders = { 'x-github-request-id': 'xyz-789', 'x-ratelimit-remaining': '59' };
    const mock = makeHttpsMock([
      { status: 200, headers: respHeaders, body: '{"id":1}' },
      { status: 201, headers: {}, body: '{"token":"ghs_xxx"}' },
    ]);
    const results = await withHttpsMock(mock, () =>
      probe({ appId: '1', privateKeyPem: privateKey, installationId: '42' })
    );
    assert.equal(results[1].responseHeaders['x-github-request-id'], 'xyz-789');
  });

  test('network error on app_info is captured without throwing', async () => {
    const { privateKey } = generateRsaKeyPair();
    const netErr = new Error('ECONNREFUSED 127.0.0.1:443');
    const mock = makeHttpsMock([{ error: netErr }]);
    const results = await withHttpsMock(mock, () =>
      probe({ appId: '1', privateKeyPem: privateKey, installationId: '42' })
    );
    const appInfo = results[1];
    assert.equal(appInfo.step, 'app_info');
    assert.equal(appInfo.success, false);
    assert.equal(appInfo.statusCode, 0);
    assert.ok(appInfo.responseBody.includes('ECONNREFUSED'));
  });
});
