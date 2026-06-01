'use strict';

/**
 * Probe GitHub App authentication with debug telemetry to surface real errors.
 *
 * Usage (CLI):
 *   APP_ID=<id> PRIVATE_KEY_PATH=<path> INSTALLATION_ID=<id> node probeAppAuth.js
 *
 * Usage (module):
 *   const { probe } = require('./probeAppAuth');
 *   const results = await probe({ appId, privateKeyPem, installationId });
 */

const https = require('https');
const crypto = require('crypto');
const fs = require('fs');
const { promisify } = require('util');

// ---------------------------------------------------------------------------
// Debug logger — writes to stderr so stdout stays clean for JSON output
// ---------------------------------------------------------------------------

let debugEnabled = false;

function enableDebug() {
  debugEnabled = true;
}

function log(level, ...args) {
  const ts = new Date().toISOString();
  process.stderr.write(`${ts} ${level} probe_app_auth: ${args.join(' ')}\n`);
}

function debug(...args) { if (debugEnabled) log('DEBUG', ...args); }
function info(...args)  { log('INFO ', ...args); }
function error(...args) { log('ERROR', ...args); }

// ---------------------------------------------------------------------------
// JWT building (RS256, stdlib crypto only)
// ---------------------------------------------------------------------------

function b64url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

/**
 * Build a GitHub App JWT.
 * @param {string} appId
 * @param {string} privateKeyPem
 * @param {number} [now] - Unix timestamp (defaults to Date.now()/1000)
 * @returns {string} signed JWT
 */
function makeJwt(appId, privateKeyPem, now = Math.floor(Date.now() / 1000)) {
  const header  = b64url(Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const payload = b64url(Buffer.from(JSON.stringify({
    iat: now - 60,   // 60 s back-date to handle clock skew
    exp: now + 600,  // 10 min (GitHub max)
    iss: String(appId),
  })));

  const signingInput = `${header}.${payload}`;
  const sign = crypto.createSign('RSA-SHA256');
  sign.update(signingInput);
  const sig = b64url(sign.sign(privateKeyPem));
  return `${signingInput}.${sig}`;
}

// ---------------------------------------------------------------------------
// HTTP helpers (stdlib https, with full debug logging)
// ---------------------------------------------------------------------------

/**
 * @typedef {{ status: number, headers: Object<string,string>, body: string }} HttpResponse
 */

/**
 * Make an HTTPS request and return status + headers + body.
 * Always resolves (never rejects) so probe steps can record any HTTP error.
 * @param {{ method: string, url: string, headers: Object<string,string>, body?: string }} opts
 * @returns {Promise<HttpResponse>}
 */
function httpRequest({ method, url, headers = {}, body = '' }) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const reqHeaders = { ...headers };
    const bodyBuf = Buffer.from(body);

    if (bodyBuf.length > 0) {
      reqHeaders['Content-Length'] = String(bodyBuf.length);
    }

    debug(`${method} ${url}  headers=[${Object.keys(reqHeaders).join(', ')}]`);

    const req = https.request({
      hostname: u.hostname,
      port: u.port || 443,
      path: u.pathname + u.search,
      method,
      headers: reqHeaders,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const respBody = Buffer.concat(chunks).toString('utf8');
        const respHeaders = { ...res.headers };
        debug(`Response ${res.statusCode}  headers=[${Object.keys(respHeaders).join(', ')}]`);
        debug(`Body: ${respBody.slice(0, 500)}`);
        resolve({ status: res.statusCode, headers: respHeaders, body: respBody });
      });
    });

    req.on('error', (err) => {
      error(`Network error: ${err.message}`);
      resolve({ status: 0, headers: {}, body: err.message });
    });

    if (bodyBuf.length > 0) req.write(bodyBuf);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// ProbeResult
// ---------------------------------------------------------------------------

/**
 * @typedef {{
 *   step: string,
 *   success: boolean,
 *   statusCode: number|null,
 *   responseHeaders: Object<string,string>,
 *   responseBody: string|null,
 *   error: string|null
 * }} ProbeResult
 */

function makeResult(step, success, { statusCode = null, responseHeaders = {}, responseBody = null, err = null } = {}) {
  return { step, success, statusCode, responseHeaders, responseBody, error: err };
}

// ---------------------------------------------------------------------------
// Main probe
// ---------------------------------------------------------------------------

const GITHUB_API = 'https://api.github.com';

/**
 * Run the full app-auth probe sequence.
 *
 * Steps:
 *   1. jwt_build    — build the GitHub App JWT using the private key
 *   2. app_info     — GET /app to verify the JWT with GitHub
 *   3. access_token — POST /app/installations/{id}/access_tokens
 *
 * @param {{ appId: string, privateKeyPem: string, installationId: string }} opts
 * @returns {Promise<ProbeResult[]>}
 */
async function probe({ appId, privateKeyPem, installationId }) {
  const results = [];

  // Step 1: build JWT
  info('[step 1/3] Building GitHub App JWT (appId=%s)', appId);
  let jwtToken;
  try {
    jwtToken = makeJwt(appId, privateKeyPem);
    info('[step 1/3] JWT built successfully (length=%d)', jwtToken.length);
    results.push(makeResult('jwt_build', true));
  } catch (e) {
    error('[step 1/3] JWT build failed: %s', e.message);
    results.push(makeResult('jwt_build', false, { err: e.message }));
    return results; // cannot continue without a valid JWT
  }

  const authHeaders = {
    'Authorization': `Bearer ${jwtToken}`,
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'probe-app-auth/1.0',
  };

  // Step 2: verify JWT with GET /app
  info('[step 2/3] GET %s/app', GITHUB_API);
  const appResp = await httpRequest({ method: 'GET', url: `${GITHUB_API}/app`, headers: authHeaders });
  const appOk = appResp.status === 200;
  if (appOk) {
    info('[step 2/3] App info OK (status=%d)', appResp.status);
  } else {
    error('[step 2/3] App info FAILED (status=%d) body=%s', appResp.status, appResp.body);
  }
  results.push(makeResult('app_info', appOk, {
    statusCode: appResp.status,
    responseHeaders: appResp.headers,
    responseBody: appResp.body,
    err: appOk ? null : `HTTP ${appResp.status}`,
  }));

  // Step 3: exchange for installation access token
  const tokenUrl = `${GITHUB_API}/app/installations/${installationId}/access_tokens`;
  info('[step 3/3] POST %s', tokenUrl);
  const tokenResp = await httpRequest({ method: 'POST', url: tokenUrl, headers: authHeaders, body: '{}' });
  const tokenOk = tokenResp.status === 201;
  if (tokenOk) {
    info('[step 3/3] Access token obtained (status=%d)', tokenResp.status);
  } else {
    error('[step 3/3] Access token FAILED (status=%d) body=%s', tokenResp.status, tokenResp.body);
  }
  results.push(makeResult('access_token', tokenOk, {
    statusCode: tokenResp.status,
    responseHeaders: tokenResp.headers,
    responseBody: tokenResp.body,
    err: tokenOk ? null : `HTTP ${tokenResp.status}`,
  }));

  return results;
}

// ---------------------------------------------------------------------------
// CLI entry point
// ---------------------------------------------------------------------------

async function main() {
  enableDebug();

  const appId = process.env.APP_ID;
  const privateKeyPath = process.env.PRIVATE_KEY_PATH;
  const installationId = process.env.INSTALLATION_ID;
  const outputFormat = process.env.OUTPUT_FORMAT || 'text';

  if (!appId || !privateKeyPath || !installationId) {
    process.stderr.write(
      'Required env vars: APP_ID, PRIVATE_KEY_PATH, INSTALLATION_ID\n'
    );
    process.exit(2);
  }

  const privateKeyPem = fs.readFileSync(privateKeyPath, 'utf8');
  const results = await probe({ appId, privateKeyPem, installationId });

  if (outputFormat === 'json') {
    process.stdout.write(JSON.stringify(results, null, 2) + '\n');
  } else {
    for (const r of results) {
      const statusStr = r.statusCode != null ? `  status=${r.statusCode}` : '';
      const errStr = r.error ? `  error=${r.error}` : '';
      const icon = r.success ? 'OK  ' : 'FAIL';
      process.stdout.write(`[${icon}] ${r.step}${statusStr}${errStr}\n`);
      if (!r.success && r.responseBody) {
        try {
          const parsed = JSON.parse(r.responseBody);
          process.stdout.write(`      ${JSON.stringify(parsed, null, 6)}\n`);
        } catch {
          process.stdout.write(`      ${r.responseBody}\n`);
        }
      }
    }
  }

  const failed = results.filter((r) => !r.success);
  process.exit(failed.length > 0 ? 1 : 0);
}

if (require.main === module) {
  main().catch((e) => { error(e.message); process.exit(1); });
}

module.exports = { probe, makeJwt, enableDebug };
