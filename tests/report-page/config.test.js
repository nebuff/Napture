'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConfig, parseEnvFile, loadEnvFile } = require('../../ReportPage/lib/config');

describe('ReportPage config', () => {
  test('uses safe defaults when nothing is set', () => {
    const config = loadConfig({});

    expect(config).toMatchObject({
      host: '0.0.0.0',
      port: 8787,
      repo: 'nebuff/Napture',
      githubToken: null,
      turnstileEnabled: false,
      turnstileSiteKey: null,
      turnstileSecretKey: null,
      rateLimitMax: 5,
      rateLimitWindowMs: 600000,
      securityUrl: 'https://github.com/nebuff/Napture/security/advisories/new',
      maxScreenshotBytes: 5 * 1024 * 1024
    });
  });

  test('enables Turnstile only when both keys are set', () => {
    const onlySite = loadConfig({ TURNSTILE_SITE_KEY: 'site-key' });
    expect(onlySite.turnstileEnabled).toBe(false);
    expect(onlySite.turnstileSiteKey).toBeNull();

    const onlySecret = loadConfig({ TURNSTILE_SECRET_KEY: 'secret-key' });
    expect(onlySecret.turnstileEnabled).toBe(false);
    expect(onlySecret.turnstileSecretKey).toBeNull();

    const both = loadConfig({ TURNSTILE_SITE_KEY: ' site-key ', TURNSTILE_SECRET_KEY: ' secret-key ' });
    expect(both.turnstileEnabled).toBe(true);
    expect(both.turnstileSiteKey).toBe('site-key');
    expect(both.turnstileSecretKey).toBe('secret-key');
  });

  test('validates GITHUB_REPO, PORT and limits', () => {
    expect(loadConfig({ GITHUB_REPO: 'someone/else' }).repo).toBe('someone/else');
    expect(loadConfig({ GITHUB_REPO: 'not a repo' }).repo).toBe('nebuff/Napture');
    expect(loadConfig({ GITHUB_REPO: '' }).repo).toBe('nebuff/Napture');

    expect(loadConfig({ PORT: '9000' }).port).toBe(9000);
    expect(loadConfig({ PORT: 'nope' }).port).toBe(8787);
    expect(loadConfig({ PORT: '70000' }).port).toBe(8787);

    expect(loadConfig({ RATE_LIMIT_MAX: '7', RATE_LIMIT_WINDOW_MS: '2000' })).toMatchObject({
      rateLimitMax: 7,
      rateLimitWindowMs: 2000
    });
    expect(loadConfig({ RATE_LIMIT_MAX: '-1' }).rateLimitMax).toBe(5);
  });

  test('parses a .env file without overriding existing variables', () => {
    const parsed = parseEnvFile([
      '# comment',
      '',
      'GITHUB_TOKEN=github_pat_abc',
      'GITHUB_REPO="nebuff/Napture"',
      "TURNSTILE_SITE_KEY='site key'",
      '  EMPTY=',
      'WITH_COMMENT=value # trailing note',
      'export EXPORTED=yes',
      'not a pair',
      '1INVALID=ignored',
      '# GITHUB_TOKEN=commented-out'
    ].join('\n'));

    expect(parsed).toEqual({
      GITHUB_TOKEN: 'github_pat_abc',
      GITHUB_REPO: 'nebuff/Napture',
      TURNSTILE_SITE_KEY: 'site key',
      EMPTY: '',
      WITH_COMMENT: 'value',
      EXPORTED: 'yes'
    });

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-report-env-'));
    const file = path.join(dir, '.env');
    fs.writeFileSync(file, 'GITHUB_TOKEN=from-file\nGITHUB_REPO=from/File\n');

    const target = { GITHUB_REPO: 'from-env/Override' };
    expect(loadEnvFile(file, target)).toBe(true);
    expect(target.GITHUB_TOKEN).toBe('from-file');
    expect(target.GITHUB_REPO).toBe('from-env/Override');

    fs.rmSync(dir, { recursive: true, force: true });
    expect(loadEnvFile(path.join(dir, 'missing.env'), {})).toBe(false);
  });
});
