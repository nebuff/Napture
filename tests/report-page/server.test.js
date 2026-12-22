'use strict';

const crypto = require('node:crypto');
const { clientIp, normalizeIp, resolveStaticPath } = require('../../ReportPage/server');
const {
  validBugReport,
  validFeatureReport,
  screenshotPayload,
  PNG_BYTES
} = require('./fixtures');
const { request } = require('./http-helper');
const { jsonResponse, startServer } = require('./server-helper');

function issueBodyFromCall(call) {
  return JSON.parse(call.init.body);
}

describe('ReportPage server', () => {
  describe('static files, headers and config', () => {
    test('serves the report page with security headers and no secrets', async () => {
      const ctx = await startServer();
      try {
        const res = await request(ctx.port, { path: '/' });

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
        expect(res.headers['cache-control']).toBe('no-cache');
        expect(res.headers['x-content-type-options']).toBe('nosniff');
        expect(res.headers['x-frame-options']).toBe('DENY');
        expect(res.headers['referrer-policy']).toBe('no-referrer');

        const csp = res.headers['content-security-policy'];
        expect(csp).toContain("default-src 'self'");
        expect(csp).toContain("frame-src 'none'");
        expect(csp).toContain("object-src 'none'");
        expect(csp).not.toContain('unsafe-inline');
        expect(csp).not.toContain('challenges.cloudflare.com');

        expect(res.text).toContain('id="report-form"');
        expect(res.text).toContain('data-field="affected"');
        expect(res.text).toContain('data-field="isSecurity"');
        expect(res.text).toContain('data-field="kind"');
        expect(res.text).toContain('napture://about/');
        expect(res.text).toContain('Copy from Napture');
        expect(res.text).toContain('https://github.com/nebuff/Napture/security/advisories/new');
        expect(res.text).not.toContain('secret-token');
        expect(res.text).not.toContain('turnstile-secret');
        expect(res.headers['set-cookie']).toBeUndefined();
      } finally {
        await ctx.close();
      }
    });

    test('serves static assets, health check and blocks traversal', async () => {
      const ctx = await startServer();
      try {
        const css = await request(ctx.port, { path: '/styles.css' });
        expect(css.status).toBe(200);
        expect(css.headers['content-type']).toBe('text/css; charset=utf-8');
        expect(css.text).toContain('--accent: #7f8cff');

        const js = await request(ctx.port, { path: '/app.js' });
        expect(js.status).toBe(200);
        expect(js.headers['content-type']).toBe('text/javascript; charset=utf-8');

        const logo = await request(ctx.port, { path: '/assets/logo.png' });
        expect(logo.status).toBe(200);
        expect(logo.headers['content-type']).toBe('image/png');

        const head = await request(ctx.port, { method: 'HEAD', path: '/' });
        expect(head.status).toBe(200);
        expect(head.text).toBe('');

        const health = await request(ctx.port, { path: '/healthz' });
        expect(health.status).toBe(200);
        expect(health.json).toEqual({ ok: true });

        const missing = await request(ctx.port, { path: '/nope.html' });
        expect(missing.status).toBe(404);

        const traversal = await request(ctx.port, { path: '/assets/%2e%2e/%2e%2e/server.js' });
        expect(traversal.status).toBe(404);
        expect(traversal.text).not.toContain('createReportServer');

        const apiMissing = await request(ctx.port, { path: '/api/unknown' });
        expect(apiMissing.status).toBe(404);
        expect(apiMissing.json.code).toBe('NOT_FOUND');

        const wrongMethod = await request(ctx.port, { path: '/api/report' });
        expect(wrongMethod.status).toBe(405);
        expect(wrongMethod.headers.allow).toBe('POST');

        const configPost = await request(ctx.port, { method: 'POST', path: '/api/config', body: {} });
        expect(configPost.status).toBe(405);

        const healthPost = await request(ctx.port, { method: 'POST', path: '/healthz', body: {} });
        expect(healthPost.status).toBe(405);

        const deletePage = await request(ctx.port, { method: 'DELETE', path: '/' });
        expect(deletePage.status).toBe(405);
      } finally {
        await ctx.close();
      }
    });

    test('resolveStaticPath keeps every path inside the public folder', () => {
      const publicDir = '/srv/report/public';
      expect(resolveStaticPath(publicDir, '/')).toBe('/srv/report/public/index.html');
      expect(resolveStaticPath(publicDir, '/assets/logo.png')).toBe('/srv/report/public/assets/logo.png');
      expect(resolveStaticPath(publicDir, '/assets/../../server.js')).toBe('/srv/report/public/server.js');
      expect(resolveStaticPath(publicDir, '/%2e%2e/%2e%2e/etc/passwd')).toBe('/srv/report/public/etc/passwd');
      expect(resolveStaticPath(publicDir, '/bad%00name')).toBeNull();
      expect(resolveStaticPath(publicDir, '/%E0%A4%A')).toBeNull();
    });

    test('GET /api/config returns public settings only', async () => {
      const ctx = await startServer();
      try {
        const res = await request(ctx.port, { path: '/api/config' });
        expect(res.status).toBe(200);
        expect(res.json).toEqual({
          reportEnabled: true,
          turnstileEnabled: false,
          turnstileSiteKey: null,
          securityUrl: 'https://github.com/nebuff/Napture/security/advisories/new',
          maxScreenshotBytes: 5 * 1024 * 1024
        });
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.text).not.toContain('secret-token');
      } finally {
        await ctx.close();
      }
    });

    test('GET /api/config exposes the Turnstile site key and updates the CSP when enabled', async () => {
      const ctx = await startServer({
        env: { TURNSTILE_SITE_KEY: 'site-key-public', TURNSTILE_SECRET_KEY: 'turnstile-secret' }
      });
      try {
        const configRes = await request(ctx.port, { path: '/api/config' });
        expect(configRes.json.turnstileEnabled).toBe(true);
        expect(configRes.json.turnstileSiteKey).toBe('site-key-public');
        expect(configRes.text).not.toContain('turnstile-secret');

        const page = await request(ctx.port, { path: '/' });
        expect(page.headers['content-security-policy']).toContain('https://challenges.cloudflare.com');
        expect(page.text).not.toContain('turnstile-secret');
      } finally {
        await ctx.close();
      }
    });

    test('reports when the server has no GitHub token', async () => {
      const ctx = await startServer({ env: { GITHUB_TOKEN: '' } });
      try {
        const configRes = await request(ctx.port, { path: '/api/config' });
        expect(configRes.json.reportEnabled).toBe(false);

        const res = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '198.51.100.50' },
          body: validBugReport()
        });
        expect(res.status).toBe(503);
        expect(res.json.code).toBe('NOT_CONFIGURED');
        expect(ctx.calls).toHaveLength(0);
      } finally {
        await ctx.close();
      }
    });
  });

  describe('POST /api/report', () => {
    test('creates a bug issue and returns the new issue link', async () => {
      const ctx = await startServer();
      try {
        const res = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '203.0.113.5' },
          body: validBugReport()
        });

        expect(res.status).toBe(201);
        expect(res.json).toEqual({
          ok: true,
          issueUrl: 'https://github.com/nebuff/Napture/issues/101',
          issueNumber: 101,
          screenshotUploaded: false
        });
        expect(ctx.calls).toHaveLength(1);
        expect(ctx.calls[0].url).toBe('https://api.github.test/repos/nebuff/Napture/issues');
        expect(ctx.calls[0].init.headers.Authorization).toBe('Bearer secret-token');
        expect(ctx.calls[0].init.body).not.toContain('secret-token');

        const issue = issueBodyFromCall(ctx.calls[0]);
        expect(issue.title).toBe('[Bug] Tabs freeze after opening a video');
        expect(issue.labels).toEqual(['bug', 'reported-by-web']);
        expect(issue.body).toContain('<!-- napture-report-site:v1 -->');
        expect(issue.body).toContain('report.napture.xyz');

        expect(res.text).not.toContain('secret-token');
        const logged = ctx.logger.log.mock.calls.flat().join(' ');
        expect(logged).not.toContain('secret-token');
        expect(logged).toContain('POST /api/report 201');
      } finally {
        await ctx.close();
      }
    });

    test('creates a feature issue with an attached screenshot', async () => {
      const ctx = await startServer();
      try {
        const res = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '203.0.113.6' },
          body: validFeatureReport({ screenshot: screenshotPayload(), turnstileToken: '' })
        });

        expect(res.status).toBe(201);
        expect(res.json.screenshotUploaded).toBe(true);
        expect(ctx.calls.map((call) => call.url)).toEqual([
          'https://api.github.test/repos/nebuff/Napture',
          'https://uploads.github.test/user-attachments/assets?name=shot.png&content_type=image%2Fpng&repository_id=555',
          'https://api.github.test/repos/nebuff/Napture/issues'
        ]);

        const uploadInit = ctx.calls[1].init;
        expect(uploadInit.headers['Content-Type']).toBe('application/octet-stream');
        expect(Buffer.compare(Buffer.from(uploadInit.body), PNG_BYTES)).toBe(0);

        const issue = issueBodyFromCall(ctx.calls[2]);
        expect(issue.title).toBe('[Feature] Mute the current tab with a shortcut');
        expect(issue.labels).toEqual(['enhancement', 'reported-by-web']);
        expect(issue.body).toContain('![Screenshot of the issue](https://github.com/user-attachments/assets/abc-123)');
      } finally {
        await ctx.close();
      }
    });

    test('still creates the issue when the screenshot upload is refused', async () => {
      const ctx = await startServer({
        handlers: { upload: () => jsonResponse(404, { message: 'Not Found' }) }
      });
      try {
        const res = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '203.0.113.7' },
          body: validBugReport({ screenshot: screenshotPayload() })
        });

        expect(res.status).toBe(201);
        expect(res.json.screenshotUploaded).toBe(false);
        const issue = issueBodyFromCall(ctx.calls[2]);
        expect(issue.body).toContain('could not be attached automatically');
      } finally {
        await ctx.close();
      }
    });

    test('rejects empty, invalid and oversized fields without calling GitHub', async () => {
      const ctx = await startServer();
      try {
        const base = validBugReport();
        const cases = [
          [{}, 400, 'INVALID_AFFECTED', 'affected'],
          [{ ...base, affected: 'other', affectedOther: '' }, 400, 'INVALID_AFFECTED_OTHER', 'affectedOther'],
          [{ ...base, kind: 'question' }, 400, 'INVALID_KIND', 'kind'],
          [{ ...base, title: '' }, 400, 'INVALID_TITLE', 'title'],
          [{ ...base, title: 'x'.repeat(121) }, 400, 'INVALID_TITLE', 'title'],
          [{ ...base, details: { ...base.details, steps: '' } }, 400, 'INVALID_DETAILS', 'details.steps'],
          [{ ...base, details: { ...base.details, actual: '   ' } }, 400, 'INVALID_DETAILS', 'details.actual'],
          [{ ...base, version: '', versionUnsure: false }, 400, 'INVALID_VERSION', 'version'],
          [{ ...base, os: '' }, 400, 'INVALID_OS', 'os'],
          [{ ...base, name: 'n'.repeat(81) }, 400, 'INVALID_NAME', 'name'],
          [{ ...base, contact: 'c'.repeat(161) }, 400, 'INVALID_CONTACT', 'contact'],
          [{ ...base, isSecurity: 'maybe' }, 400, 'INVALID_SECURITY_ANSWER', 'isSecurity'],
          [{ ...base, screenshot: screenshotPayload(Buffer.from('<html>not an image</html>')) }, 400, 'INVALID_SCREENSHOT', 'screenshot']
        ];

        let requestNumber = 0;
        for (const [body, status, code, field] of cases) {
          requestNumber += 1;
          const res = await request(ctx.port, {
            method: 'POST',
            path: '/api/report',
            headers: { 'CF-Connecting-IP': `198.51.100.${100 + requestNumber}` },
            body
          });
          expect(res.status).toBe(status);
          expect(res.json.ok).toBe(false);
          expect(res.json.code).toBe(code);
          expect(res.json.field).toBe(field);
        }

        expect(ctx.calls).toHaveLength(0);
      } finally {
        await ctx.close();
      }
    });

    test('rejects malformed JSON, wrong content types and oversized bodies', async () => {
      const ctx = await startServer();
      try {
        const malformed = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '198.51.100.60', 'Content-Type': 'application/json' },
          body: '{not json'
        });
        expect(malformed.status).toBe(400);
        expect(malformed.json.code).toBe('INVALID_JSON');

        const arrayBody = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '198.51.100.61' },
          body: '[1, 2, 3]'
        });
        expect(arrayBody.status).toBe(400);
        expect(arrayBody.json.code).toBe('INVALID_JSON');

        const wrongType = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '198.51.100.62', 'Content-Type': 'text/plain' },
          body: JSON.stringify(validBugReport())
        });
        expect(wrongType.status).toBe(415);
        expect(wrongType.json.code).toBe('UNSUPPORTED_MEDIA_TYPE');

        const tooBig = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: {
            'CF-Connecting-IP': '198.51.100.63',
            'Content-Type': 'application/json',
            'Content-Length': '9000000'
          },
          body: '{}'
        });
        expect(tooBig.status).toBe(413);
        expect(tooBig.json.code).toBe('PAYLOAD_TOO_LARGE');

        expect(ctx.calls).toHaveLength(0);
      } finally {
        await ctx.close();
      }
    });

    test('creates issues as the GitHub App bot when an App key is configured', async () => {
      const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
      const env = {
        GITHUB_TOKEN: '',
        GITHUB_APP_ID: '12345',
        GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' })
      };
      const ctx = await startServer({ env });
      try {
        const configRes = await request(ctx.port, { path: '/api/config' });
        expect(configRes.json.reportEnabled).toBe(true);

        const res = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '198.51.100.90' },
          body: validBugReport()
        });

        expect(res.status).toBe(201);
        expect(res.json.issueUrl).toBe('https://github.com/nebuff/Napture/issues/101');
        expect(ctx.calls.map((call) => call.url)).toEqual([
          'https://api.github.test/repos/nebuff/Napture/installation',
          'https://api.github.test/app/installations/777/access_tokens',
          'https://api.github.test/repos/nebuff/Napture/issues'
        ]);
        expect(ctx.calls[0].init.headers.Authorization).toMatch(/^Bearer [A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
        expect(ctx.calls[2].init.headers.Authorization).toBe('Bearer installation-token-abc');
        expect(res.text).not.toContain('installation-token-abc');
        const logged = [...ctx.logger.log.mock.calls, ...ctx.logger.error.mock.calls].flat().join(' ');
        expect(logged).not.toContain('installation-token-abc');
        expect(logged).not.toContain('PRIVATE KEY');
      } finally {
        await ctx.close();
      }
    });

    test('keeps the report when an App token screenshot upload is refused', async () => {
      const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
      const env = {
        GITHUB_TOKEN: '',
        GITHUB_APP_ID: '12345',
        GITHUB_APP_PRIVATE_KEY: privateKey.export({ type: 'pkcs8', format: 'pem' })
      };
      const ctx = await startServer({
        env,
        handlers: { upload: () => jsonResponse(403, { message: 'Resource not accessible by integration' }) }
      });
      try {
        const res = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '198.51.100.91' },
          body: validBugReport({ screenshot: screenshotPayload() })
        });

        expect(res.status).toBe(201);
        expect(res.json).toEqual({
          ok: true,
          issueUrl: 'https://github.com/nebuff/Napture/issues/101',
          issueNumber: 101,
          screenshotUploaded: false
        });
        const issueCall = ctx.calls.find((call) => call.url.endsWith('/issues'));
        expect(issueCall.init.headers.Authorization).toBe('Bearer installation-token-abc');
        const issue = issueBodyFromCall(issueCall);
        expect(issue.body).toContain('## Screenshot');
        expect(issue.body).toContain('could not be attached automatically');
        expect(issue.body).not.toContain('![');
      } finally {
        await ctx.close();
      }
    });

    test('returns a generic error when GitHub refuses the issue', async () => {
      const ctx = await startServer({
        handlers: { issue: () => jsonResponse(500, { message: 'boom' }) }
      });
      try {
        const res = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '198.51.100.70' },
          body: validBugReport()
        });

        expect(res.status).toBe(502);
        expect(res.json).toEqual({
          ok: false,
          code: 'GITHUB_ERROR',
          message: 'GitHub did not accept the report. Please try again later.'
        });
        expect(res.text).not.toContain('secret-token');
        expect(ctx.logger.error).toHaveBeenCalled();
        const logged = [...ctx.logger.log.mock.calls, ...ctx.logger.error.mock.calls].flat().join(' ');
        expect(logged).not.toContain('secret-token');
      } finally {
        await ctx.close();
      }
    });

    test('rate limits a single IP and leaves other IPs alone', async () => {
      const ctx = await startServer();
      try {
        for (let i = 0; i < 5; i += 1) {
          const res = await request(ctx.port, {
            method: 'POST',
            path: '/api/report',
            headers: { 'CF-Connecting-IP': '203.0.113.99' },
            body: {}
          });
          expect(res.status).toBe(400);
        }

        const blocked = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '203.0.113.99' },
          body: validBugReport()
        });
        expect(blocked.status).toBe(429);
        expect(blocked.json.code).toBe('RATE_LIMITED');
        expect(blocked.json.message).toMatch(/Too many reports/);
        expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
        expect(ctx.calls).toHaveLength(0);

        const otherIp = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '203.0.113.100' },
          body: validBugReport()
        });
        expect(otherIp.status).toBe(201);
        expect(ctx.calls).toHaveLength(1);
      } finally {
        await ctx.close();
      }
    });

    test('falls back to X-Forwarded-For when CF-Connecting-IP is absent', async () => {
      const ctx = await startServer({ env: { RATE_LIMIT_MAX: '1' } });
      try {
        const first = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'X-Forwarded-For': '198.51.100.77, 10.0.0.1' },
          body: {}
        });
        expect(first.status).toBe(400);

        const second = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'X-Forwarded-For': '198.51.100.77, 10.0.0.2' },
          body: {}
        });
        expect(second.status).toBe(429);
      } finally {
        await ctx.close();
      }
    });
  });

  describe('Turnstile', () => {
    const turnstileEnv = {
      TURNSTILE_SITE_KEY: 'site-key-public',
      TURNSTILE_SECRET_KEY: 'turnstile-secret'
    };

    test('requires a token when Turnstile is enabled', async () => {
      const ctx = await startServer({ env: turnstileEnv });
      try {
        const missing = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '198.51.100.80' },
          body: validBugReport()
        });
        expect(missing.status).toBe(400);
        expect(missing.json.code).toBe('TURNSTILE_FAILED');
        expect(ctx.calls).toHaveLength(0);
      } finally {
        await ctx.close();
      }
    });

    test('verifies the token with the secret and remote IP before creating the issue', async () => {
      const ctx = await startServer({
        env: turnstileEnv,
        handlers: { turnstile: () => jsonResponse(200, { success: true }) }
      });
      try {
        const res = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '198.51.100.81' },
          body: { ...validBugReport(), turnstileToken: 'token-abc' }
        });

        expect(res.status).toBe(201);
        expect(ctx.calls.map((call) => call.url)).toEqual([
          'https://challenges.cloudflare.com/turnstile/v0/siteverify',
          'https://api.github.test/repos/nebuff/Napture/issues'
        ]);

        const verifyInit = ctx.calls[0].init;
        expect(verifyInit.method).toBe('POST');
        expect(verifyInit.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
        const params = new URLSearchParams(verifyInit.body);
        expect(params.get('secret')).toBe('turnstile-secret');
        expect(params.get('response')).toBe('token-abc');
        expect(params.get('remoteip')).toBe('198.51.100.81');

        expect(res.text).not.toContain('turnstile-secret');
        const logged = [...ctx.logger.log.mock.calls, ...ctx.logger.error.mock.calls].flat().join(' ');
        expect(logged).not.toContain('turnstile-secret');
      } finally {
        await ctx.close();
      }
    });

    test('does not create an issue when the check fails', async () => {
      const ctx = await startServer({
        env: turnstileEnv,
        handlers: {
          turnstile: () => jsonResponse(200, { success: false, 'error-codes': ['invalid-input-response'] })
        }
      });
      try {
        const res = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '198.51.100.82' },
          body: { ...validBugReport(), turnstileToken: 'bad-token' }
        });

        expect(res.status).toBe(400);
        expect(res.json.code).toBe('TURNSTILE_FAILED');
        expect(ctx.calls).toHaveLength(1);
        expect(ctx.calls[0].url).toContain('siteverify');
      } finally {
        await ctx.close();
      }
    });

    test('fails closed when the Turnstile service is unreachable', async () => {
      const fetchImpl = jest.fn(async (url) => {
        if (String(url).includes('turnstile')) throw new Error('offline');
        return jsonResponse(201, { html_url: 'https://github.com/nebuff/Napture/issues/1', number: 1 });
      });
      const ctx = await startServer({ env: turnstileEnv, fetchImpl });
      try {
        const res = await request(ctx.port, {
          method: 'POST',
          path: '/api/report',
          headers: { 'CF-Connecting-IP': '198.51.100.83' },
          body: { ...validBugReport(), turnstileToken: 'token-abc' }
        });

        expect(res.status).toBe(400);
        expect(res.json.code).toBe('TURNSTILE_FAILED');
        expect(fetchImpl).toHaveBeenCalledTimes(1);
      } finally {
        await ctx.close();
      }
    });
  });

  describe('client IP helpers', () => {
    test('prefers CF-Connecting-IP, then X-Forwarded-For, then the socket', () => {
      expect(clientIp({
        headers: { 'cf-connecting-ip': ' 203.0.113.9 ' },
        socket: { remoteAddress: '127.0.0.1' }
      })).toBe('203.0.113.9');

      expect(clientIp({
        headers: { 'x-forwarded-for': '198.51.100.7, 10.0.0.1' },
        socket: { remoteAddress: '127.0.0.1' }
      })).toBe('198.51.100.7');

      expect(clientIp({
        headers: {},
        socket: { remoteAddress: '::ffff:127.0.0.1' }
      })).toBe('127.0.0.1');

      expect(clientIp({ headers: {}, socket: {} })).toBe('unknown');
    });

    test('normalizeIp strips brackets, zones and the IPv4-mapped prefix', () => {
      expect(normalizeIp('::ffff:192.0.2.5')).toBe('192.0.2.5');
      expect(normalizeIp('[2001:db8::1]')).toBe('2001:db8::1');
      expect(normalizeIp('fe80::1%eth0')).toBe('fe80::1');
      expect(normalizeIp('')).toBe('');
      expect(normalizeIp(undefined)).toBe('');
    });
  });
});
