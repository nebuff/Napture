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

  test('reads GitHub App settings from a key file or an inline key', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-report-key-'));
    const keyFile = path.join(dir, 'app.pem');
    const keyText = '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----';
    fs.writeFileSync(keyFile, `${keyText}\n`);

    try {
      const fromFile = loadConfig({
        GITHUB_APP_ID: ' 12345 ',
        GITHUB_APP_PRIVATE_KEY_PATH: keyFile,
        GITHUB_INSTALLATION_ID: ' 99 '
      });
      expect(fromFile.githubAppId).toBe('12345');
      expect(fromFile.githubAppPrivateKey).toBe(keyText);
      expect(fromFile.githubAppPrivateKeyPath).toBe(keyFile);
      expect(fromFile.githubInstallationId).toBe('99');
      expect(fromFile.githubAppEnabled).toBe(true);
      expect(fromFile.githubEnabled).toBe(true);
      expect(fromFile.repo).toBe('nebuff/Napture');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }

    const inline = loadConfig({
      GITHUB_APP_ID: '12345',
      GITHUB_APP_PRIVATE_KEY: 'line1\\nline2'
    });
    expect(inline.githubAppPrivateKey).toBe('line1\nline2');
    expect(inline.githubAppEnabled).toBe(true);
    expect(inline.githubInstallationId).toBeNull();
  });

  test('keeps GITHUB_TOKEN as fallback and ignores a broken App setup', () => {
    const tokenOnly = loadConfig({ GITHUB_TOKEN: ' github_pat_abc ' });
    expect(tokenOnly.githubToken).toBe('github_pat_abc');
    expect(tokenOnly.githubAppEnabled).toBe(false);
    expect(tokenOnly.githubEnabled).toBe(true);

    const missingKey = loadConfig({
      GITHUB_APP_ID: '12345',
      GITHUB_APP_PRIVATE_KEY_PATH: '/definitely/missing/key.pem'
    });
    expect(missingKey.githubAppEnabled).toBe(false);
    expect(missingKey.githubAppPrivateKey).toBeNull();
    expect(missingKey.githubEnabled).toBe(false);

    const missingKeyWithToken = loadConfig({
      GITHUB_APP_ID: '12345',
      GITHUB_APP_PRIVATE_KEY_PATH: '/definitely/missing/key.pem',
      GITHUB_TOKEN: 'github_pat_fallback'
    });
    expect(missingKeyWithToken.githubAppEnabled).toBe(false);
    expect(missingKeyWithToken.githubEnabled).toBe(true);

    const badAppId = loadConfig({ GITHUB_APP_ID: 'not-a-number', GITHUB_APP_PRIVATE_KEY: 'key' });
    expect(badAppId.githubAppId).toBeNull();
    expect(badAppId.githubAppEnabled).toBe(false);

    const appWins = loadConfig({
      GITHUB_APP_ID: '12345',
      GITHUB_APP_PRIVATE_KEY: 'key',
      GITHUB_TOKEN: 'github_pat_abc'
    });
    expect(appWins.githubAppEnabled).toBe(true);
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
