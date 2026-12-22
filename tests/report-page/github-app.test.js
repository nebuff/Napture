'use strict';

const crypto = require('node:crypto');
const {
  APP_JWT_TTL_SECONDS,
  APP_JWT_IAT_SKEW_SECONDS,
  createAppJwt,
  createGitHubAppAuth
} = require('../../ReportPage/lib/github-app');
const { createGitHubIssue, GitHubError } = require('../../ReportPage/lib/github');
const { normalizedBugReport, pngScreenshot } = require('./fixtures');

const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const PRIVATE_KEY_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' });

const API = 'https://api.github.test';
const UPLOADS = 'https://uploads.github.test';
const ASSET_URL = 'https://github.com/user-attachments/assets/abc-123';

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body)
  };
}

function createAuthFetch(handlers = {}) {
  const calls = [];
  let tokenCount = 0;
  const fetchImpl = jest.fn(async (url, init = {}) => {
    const href = String(url);
    calls.push({ url: href, init });

    if (href.endsWith('/repos/nebuff/Napture/installation')) {
      return handlers.installation
        ? handlers.installation(href, init)
        : jsonResponse(200, { id: 777 });
    }
    if (href.includes('/app/installations/') && href.endsWith('/access_tokens')) {
      if (handlers.token) return handlers.token(href, init);
      tokenCount += 1;
      return jsonResponse(201, {
        token: `ghs_token_${tokenCount}`,
        expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString()
      });
    }
    throw new Error(`Unexpected request: ${href}`);
  });
  return { fetchImpl, calls };
}

function makeAuth(fetchImpl, overrides = {}) {
  return createGitHubAppAuth({
    appId: '12345',
    privateKey: PRIVATE_KEY_PEM,
    repo: 'nebuff/Napture',
    apiUrl: API,
    fetchImpl,
    ...overrides
  });
}

describe('ReportPage GitHub App auth', () => {
  describe('App JWT', () => {
    test('has the RS256 header, iss/iat/exp claims and a valid signature', () => {
      const now = Date.UTC(2026, 5, 1, 12, 0, 0);
      const jwt = createAppJwt({ appId: '12345', privateKey: PRIVATE_KEY_PEM, now });

      const parts = jwt.split('.');
      expect(parts).toHaveLength(3);
      expect(parts[0]).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(parts[1]).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(parts[2]).toMatch(/^[A-Za-z0-9_-]+$/);

      const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      expect(header).toEqual({ alg: 'RS256', typ: 'JWT' });

      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      const nowSeconds = Math.floor(now / 1000);
      expect(payload).toEqual({
        iat: nowSeconds - APP_JWT_IAT_SKEW_SECONDS,
        exp: nowSeconds + APP_JWT_TTL_SECONDS,
        iss: '12345'
      });
      expect(payload.exp - payload.iat).toBeLessThanOrEqual(600);

      const signature = Buffer.from(parts[2], 'base64url');
      const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
      expect(crypto.verify('sha256', signingInput, publicKey, signature)).toBe(true);
      expect(crypto.verify('sha256', Buffer.from(`${parts[0]}.${parts[1]}x`), publicKey, signature)).toBe(false);
    });

    test('rejects a missing id, a missing key or a broken key without leaking it', () => {
      expect(() => createAppJwt({ appId: '', privateKey: PRIVATE_KEY_PEM })).toThrow(GitHubError);
      expect(() => createAppJwt({ appId: '12345', privateKey: '' })).toThrow(GitHubError);

      let caught = null;
      const badKey = '-----BEGIN PRIVATE KEY-----\nnot-a-key\n-----END PRIVATE KEY-----';
      try {
        createAppJwt({ appId: '12345', privateKey: badKey });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(GitHubError);
      expect(caught.message).toContain('could not sign');
      expect(caught.message).not.toContain('not-a-key');
      expect(caught.message).not.toContain('PRIVATE KEY');
    });
  });

  describe('installation token exchange', () => {
    test('finds the installation, exchanges the JWT and caches the token', async () => {
      const { fetchImpl, calls } = createAuthFetch();
      const auth = makeAuth(fetchImpl);

      await expect(auth.getToken()).resolves.toBe('ghs_token_1');
      await expect(auth.getToken()).resolves.toBe('ghs_token_1');

      expect(calls).toHaveLength(2);
      expect(calls[0].url).toBe(`${API}/repos/nebuff/Napture/installation`);
      expect(calls[0].init.method).toBe('GET');
      expect(calls[0].init.headers.Authorization).toMatch(/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
      expect(calls[0].init.headers['X-GitHub-Api-Version']).toBe('2022-11-28');

      expect(calls[1].url).toBe(`${API}/app/installations/777/access_tokens`);
      expect(calls[1].init.method).toBe('POST');
      expect(calls[1].init.headers.Authorization).toMatch(/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
      expect(auth.installationId).toBe('777');
    });

    test('skips the installation lookup when GITHUB_INSTALLATION_ID is set', async () => {
      const { fetchImpl, calls } = createAuthFetch();
      const auth = makeAuth(fetchImpl, { installationId: '777' });

      await expect(auth.getToken()).resolves.toBe('ghs_token_1');
      expect(calls.map((call) => call.url)).toEqual([
        `${API}/app/installations/777/access_tokens`
      ]);
    });

    test('refreshes the installation token shortly before it expires', async () => {
      let clock = Date.UTC(2026, 5, 1, 12, 0, 0);
      const issuedAt = new Date(clock);
      const expires = new Date(issuedAt.getTime() + 60 * 60 * 1000);
      let exchangeCount = 0;
      const { fetchImpl, calls } = createAuthFetch({
        token: () => {
          exchangeCount += 1;
          return jsonResponse(201, {
            token: `ghs_token_${exchangeCount}`,
            expires_at: expires.toISOString()
          });
        }
      });
      const auth = makeAuth(fetchImpl, { installationId: '777', now: () => clock });

      await expect(auth.getToken()).resolves.toBe('ghs_token_1');
      clock = expires.getTime() - 6 * 60 * 1000;
      await expect(auth.getToken()).resolves.toBe('ghs_token_1');
      expect(calls).toHaveLength(1);

      // Less than 5 minutes left: a new token is exchanged.
      clock = expires.getTime() - 4 * 60 * 1000;
      await expect(auth.getToken()).resolves.toBe('ghs_token_2');
      expect(calls).toHaveLength(2);
    });

    test('invalidate forces a new token exchange', async () => {
      const { fetchImpl, calls } = createAuthFetch();
      const auth = makeAuth(fetchImpl, { installationId: '777' });

      const first = await auth.getToken();
      auth.invalidate(first);
      const second = await auth.getToken();

      expect(first).toBe('ghs_token_1');
      expect(second).toBe('ghs_token_2');
      expect(calls).toHaveLength(2);
    });

    test('deduplicates concurrent token requests', async () => {
      const { fetchImpl, calls } = createAuthFetch();
      const auth = makeAuth(fetchImpl, { installationId: '777' });

      const tokens = await Promise.all([auth.getToken(), auth.getToken(), auth.getToken()]);
      expect(tokens).toEqual(['ghs_token_1', 'ghs_token_1', 'ghs_token_1']);
      expect(calls).toHaveLength(1);
    });

    test('reports GitHub errors without leaking the key', async () => {
      const { fetchImpl } = createAuthFetch({
        installation: () => jsonResponse(404, { message: 'Not Found' })
      });
      const auth = makeAuth(fetchImpl);

      let caught = null;
      try {
        await auth.getToken();
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(GitHubError);
      expect(caught.upstreamStatus).toBe(404);
      expect(caught.message).toContain('installation lookup');
      expect(caught.message).not.toContain('PRIVATE KEY');
    });

    test('rejects a token response without a token', async () => {
      const { fetchImpl } = createAuthFetch({
        token: () => jsonResponse(201, { expires_at: new Date().toISOString() })
      });
      const auth = makeAuth(fetchImpl, { installationId: '777' });
      await expect(auth.getToken()).rejects.toBeInstanceOf(GitHubError);
    });
  });

  describe('issue creation with an App token provider', () => {
    test('uses the installation token, refreshes on 401 and retries once', async () => {
      const calls = [];
      let issueAttempts = 0;
      let tokenCount = 0;
      const fetchImpl = jest.fn(async (url, init = {}) => {
        const href = String(url);
        calls.push({ url: href, init });
        if (href.endsWith('/access_tokens')) {
          tokenCount += 1;
          return jsonResponse(201, {
            token: `ghs_token_${tokenCount}`,
            expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString()
          });
        }
        if (href.endsWith('/issues')) {
          issueAttempts += 1;
          if (issueAttempts === 1) return jsonResponse(401, { message: 'Bad credentials' });
          return jsonResponse(201, { html_url: 'https://github.com/nebuff/Napture/issues/7', number: 7 });
        }
        throw new Error(`Unexpected request: ${href}`);
      });
      const auth = makeAuth(fetchImpl, { installationId: '777' });

      const result = await createGitHubIssue({
        tokenProvider: auth,
        repo: 'nebuff/Napture',
        report: normalizedBugReport(),
        fetchImpl,
        apiUrl: API,
        uploadsUrl: UPLOADS
      });

      expect(result).toEqual({
        issueUrl: 'https://github.com/nebuff/Napture/issues/7',
        issueNumber: 7,
        screenshotUploaded: false
      });
      const issueCalls = calls.filter((call) => call.url.endsWith('/issues'));
      expect(issueCalls).toHaveLength(2);
      expect(issueCalls[0].init.headers.Authorization).toBe('Bearer ghs_token_1');
      expect(issueCalls[1].init.headers.Authorization).toBe('Bearer ghs_token_2');
      expect(tokenCount).toBe(2);
    });

    test('gives up after one retry when the refreshed token also gets 401', async () => {
      let tokenCount = 0;
      const fetchImpl = jest.fn(async (url) => {
        const href = String(url);
        if (href.endsWith('/access_tokens')) {
          tokenCount += 1;
          return jsonResponse(201, {
            token: `ghs_token_${tokenCount}`,
            expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString()
          });
        }
        if (href.endsWith('/issues')) return jsonResponse(401, { message: 'Bad credentials' });
        throw new Error(`Unexpected request: ${href}`);
      });
      const auth = makeAuth(fetchImpl, { installationId: '777' });

      let caught = null;
      try {
        await createGitHubIssue({
          tokenProvider: auth,
          repo: 'nebuff/Napture',
          report: normalizedBugReport(),
          fetchImpl,
          apiUrl: API,
          uploadsUrl: UPLOADS
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(GitHubError);
      expect(caught.upstreamStatus).toBe(401);
      expect(tokenCount).toBe(2);
    });

    test('creates the issue with a note when an App token screenshot upload is refused', async () => {
      const calls = [];
      const fetchImpl = jest.fn(async (url) => {
        const href = String(url);
        calls.push(href);
        if (href.endsWith('/access_tokens')) {
          return jsonResponse(201, {
            token: 'ghs_token_1',
            expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString()
          });
        }
        if (href.includes('/user-attachments/assets')) {
          return jsonResponse(403, { message: 'Resource not accessible by integration' });
        }
        if (href.endsWith('/repos/nebuff/Napture')) return jsonResponse(200, { id: 555 });
        if (href.endsWith('/issues')) {
          return jsonResponse(201, { html_url: 'https://github.com/nebuff/Napture/issues/8', number: 8 });
        }
        throw new Error(`Unexpected request: ${href}`);
      });
      const auth = makeAuth(fetchImpl, { installationId: '777' });

      const result = await createGitHubIssue({
        token: 'unused-fallback-token',
        tokenProvider: auth,
        repo: 'nebuff/Napture',
        report: normalizedBugReport({ screenshot: pngScreenshot() }),
        fetchImpl,
        apiUrl: API,
        uploadsUrl: UPLOADS
      });

      expect(result.screenshotUploaded).toBe(false);
      expect(result.issueUrl).toBe('https://github.com/nebuff/Napture/issues/8');
      const issueCall = calls.findIndex((url) => url.endsWith('/issues'));
      expect(issueCall).toBeGreaterThan(-1);
      const issueInit = fetchImpl.mock.calls[issueCall][1];
      expect(issueInit.headers.Authorization).toBe('Bearer ghs_token_1');
      const body = JSON.parse(issueInit.body);
      expect(body.body).toContain('## Screenshot');
      expect(body.body).toContain('could not be attached automatically');
      expect(body.body).not.toContain('![');
      expect(body.body).toContain('report.napture.xyz');
    });
  });

  describe('fallback to GITHUB_TOKEN', () => {
    test('uses the plain token and makes no App requests when no provider is given', async () => {
      const fetchImpl = jest.fn(async (url, init = {}) => {
        const href = String(url);
        if (href.endsWith('/issues')) {
          return jsonResponse(201, { html_url: 'https://github.com/nebuff/Napture/issues/9', number: 9 });
        }
        throw new Error(`Unexpected request: ${href}`);
      });

      const result = await createGitHubIssue({
        token: 'github_pat_plain',
        repo: 'nebuff/Napture',
        report: normalizedBugReport(),
        fetchImpl,
        apiUrl: API,
        uploadsUrl: UPLOADS
      });

      expect(result.issueNumber).toBe(9);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      expect(fetchImpl.mock.calls[0][1].headers.Authorization).toBe('Bearer github_pat_plain');
    });
  });
});
