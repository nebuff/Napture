'use strict';

// GitHub App authentication with no npm dependencies.
// Signs a short-lived RS256 JWT with the App private key, exchanges it for an
// installation access token, and caches that token in memory until shortly
// before it expires. The private key and the tokens never leave the server.

const crypto = require('node:crypto');
const { GitHubError, baseHeaders, githubRequest } = require('./github');

const APP_JWT_TTL_SECONDS = 9 * 60;
const APP_JWT_IAT_SKEW_SECONDS = 60;
const TOKEN_REFRESH_MARGIN_MS = 5 * 60 * 1000;
const DEFAULT_TOKEN_LIFETIME_MS = 55 * 60 * 1000;

function base64urlJson(value) {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

// GitHub accepts an App JWT for at most 10 minutes. Backdate iat by one minute
// for clock drift, and expire it after 9 minutes.
function createAppJwt({ appId, privateKey, now = Date.now() }) {
  if (!appId) throw new GitHubError('Missing GitHub App id.', 0);
  if (!privateKey) throw new GitHubError('Missing GitHub App private key.', 0);

  const nowSeconds = Math.floor(now / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iat: nowSeconds - APP_JWT_IAT_SKEW_SECONDS,
    exp: nowSeconds + APP_JWT_TTL_SECONDS,
    iss: String(appId)
  };
  const signingInput = `${base64urlJson(header)}.${base64urlJson(payload)}`;

  let signature;
  try {
    signature = crypto.sign('sha256', Buffer.from(signingInput, 'utf8'), privateKey).toString('base64url');
  } catch (error) {
    throw new GitHubError('GitHub App private key could not sign the JWT.', 0);
  }
  return `${signingInput}.${signature}`;
}

// Returns { getToken(), invalidate(token) }.
// getToken() reuses the cached installation token until shortly before expiry.
// invalidate(token) drops the cached token so the next call fetches a new one.
function createGitHubAppAuth(options = {}) {
  const {
    appId,
    privateKey,
    repo,
    apiUrl = 'https://api.github.com',
    fetchImpl = globalThis.fetch,
    now = Date.now
  } = options;
  let installationId = options.installationId ? String(options.installationId) : null;

  let cachedToken = null;
  let refreshAt = 0;
  let pending = null;

  async function resolveInstallationId(jwt) {
    if (installationId) return installationId;
    const data = await githubRequest(
      fetchImpl,
      `${apiUrl}/repos/${repo}/installation`,
      { method: 'GET', headers: baseHeaders(jwt) },
      'installation lookup'
    );
    const id = data && (typeof data.id === 'number' || typeof data.id === 'string') ? String(data.id) : '';
    if (!id) throw new GitHubError('GitHub did not return an installation id.', 0);
    installationId = id;
    return id;
  }

  async function requestToken() {
    const issuedAt = now();
    let jwt = createAppJwt({ appId, privateKey, now: issuedAt });
    const id = await resolveInstallationId(jwt);
    jwt = createAppJwt({ appId, privateKey, now: issuedAt });

    const data = await githubRequest(
      fetchImpl,
      `${apiUrl}/app/installations/${id}/access_tokens`,
      { method: 'POST', headers: baseHeaders(jwt) },
      'installation token'
    );
    const token = data && typeof data.token === 'string' ? data.token : '';
    if (!token) throw new GitHubError('GitHub did not return an installation token.', 0);

    const expiresAt = data.expires_at ? Date.parse(data.expires_at) : NaN;
    const lifetime = Number.isFinite(expiresAt) && expiresAt > issuedAt
      ? expiresAt - issuedAt
      : DEFAULT_TOKEN_LIFETIME_MS;
    const margin = Math.min(TOKEN_REFRESH_MARGIN_MS, lifetime / 10);

    cachedToken = token;
    refreshAt = issuedAt + lifetime - margin;
    return token;
  }

  async function getToken() {
    if (cachedToken && now() < refreshAt) return cachedToken;
    if (!pending) {
      pending = requestToken().finally(() => {
        pending = null;
      });
    }
    return pending;
  }

  function invalidate(token) {
    if (token && cachedToken && token !== cachedToken) return;
    cachedToken = null;
    refreshAt = 0;
  }

  return {
    getToken,
    invalidate,
    get installationId() {
      return installationId;
    }
  };
}

module.exports = {
  APP_JWT_TTL_SECONDS,
  APP_JWT_IAT_SKEW_SECONDS,
  TOKEN_REFRESH_MARGIN_MS,
  createAppJwt,
  createGitHubAppAuth
};
