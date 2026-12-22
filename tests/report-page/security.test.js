'use strict';

const { validateReport } = require('../../ReportPage/lib/validation');
const { SECURITY_ADVISORY_URL } = require('../../ReportPage/lib/payload');
const { validBugReport } = require('./fixtures');
const { request } = require('./http-helper');
const { startServer } = require('./server-helper');

describe('ReportPage security redirect', () => {
  test('validation redirects yes answers to private vulnerability reporting', () => {
    for (const isSecurity of [true, 'true', 1, '1']) {
      const result = validateReport(validBugReport({ isSecurity }));

      expect(result.ok).toBe(false);
      expect(result.code).toBe('SECURITY_REDIRECT');
      expect(result.securityUrl).toBe(SECURITY_ADVISORY_URL);
      expect(result.securityUrl).toBe('https://github.com/nebuff/Napture/security/advisories/new');
      expect(result.message).toMatch(/privately/i);
      expect(result.report).toBeUndefined();
    }
  });

  test('redirects even when every other field is missing', () => {
    const result = validateReport({ isSecurity: true });
    expect(result.code).toBe('SECURITY_REDIRECT');
    expect(result.securityUrl).toBe('https://github.com/nebuff/Napture/security/advisories/new');
  });

  test('honours a configured security URL', () => {
    const result = validateReport(validBugReport({ isSecurity: true }), {
      securityUrl: 'https://example.test/report'
    });
    expect(result.securityUrl).toBe('https://example.test/report');
  });

  test('rejects a security answer that is not yes or no', () => {
    const result = validateReport(validBugReport({ isSecurity: 'maybe' }));
    expect(result.ok).toBe(false);
    expect(result.code).toBe('INVALID_SECURITY_ANSWER');
    expect(result.field).toBe('isSecurity');
  });

  test('POST /api/report never opens a public issue for a security report', async () => {
    const ctx = await startServer();

    try {
      const res = await request(ctx.port, {
        method: 'POST',
        path: '/api/report',
        headers: { 'CF-Connecting-IP': '198.51.100.20' },
        body: validBugReport({ isSecurity: true })
      });

      expect(res.status).toBe(422);
      expect(res.json).toEqual({
        ok: false,
        code: 'SECURITY_REDIRECT',
        message: expect.stringMatching(/privately/i),
        securityUrl: 'https://github.com/nebuff/Napture/security/advisories/new'
      });
      expect(ctx.calls).toHaveLength(0);

      // A string "true" is treated the same way and is not misread as "no".
      const stringTrue = await request(ctx.port, {
        method: 'POST',
        path: '/api/report',
        headers: { 'CF-Connecting-IP': '198.51.100.21' },
        body: { ...validBugReport(), isSecurity: 'true' }
      });

      expect(stringTrue.status).toBe(422);
      expect(stringTrue.json.code).toBe('SECURITY_REDIRECT');
      expect(ctx.calls).toHaveLength(0);
    } finally {
      await ctx.close();
    }
  });
});
