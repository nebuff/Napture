'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { SECURITY_ADVISORY_URL } = require('./payload');
const { MAX_SCREENSHOT_BYTES } = require('./validation');

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

const DEFAULTS = {
  host: '0.0.0.0',
  port: 8787,
  repo: 'nebuff/Napture',
  apiUrl: 'https://api.github.com',
  uploadsUrl: 'https://uploads.github.com',
  turnstileVerifyUrl: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  rateLimitMax: 5,
  rateLimitWindowMs: 10 * 60 * 1000,
  securityUrl: SECURITY_ADVISORY_URL
};

function parsePositiveInt(value, fallback, max = Number.MAX_SAFE_INTEGER) {
  const number = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(number) || number <= 0 || number > max) return fallback;
  return number;
}

function trimTrailingSlash(value, fallback) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return fallback;
  return text.replace(/\/+$/, '');
}

// Reads the GitHub App private key from an inline variable (with literal \n
// escapes turned into real newlines) or from a mounted key file.
function readAppPrivateKey(env) {
  const inline = typeof env.GITHUB_APP_PRIVATE_KEY === 'string' ? env.GITHUB_APP_PRIVATE_KEY.trim() : '';
  if (inline) return inline.replace(/\\n/g, '\n');

  const filePath = typeof env.GITHUB_APP_PRIVATE_KEY_PATH === 'string'
    ? env.GITHUB_APP_PRIVATE_KEY_PATH.trim()
    : '';
  if (!filePath) return null;
  try {
    const key = fs.readFileSync(filePath, 'utf8').trim();
    return key || null;
  } catch (error) {
    return null;
  }
}

function loadConfig(env = process.env) {
  const repo = typeof env.GITHUB_REPO === 'string' && REPO_PATTERN.test(env.GITHUB_REPO.trim())
    ? env.GITHUB_REPO.trim()
    : DEFAULTS.repo;

  const turnstileSiteKey = typeof env.TURNSTILE_SITE_KEY === 'string' ? env.TURNSTILE_SITE_KEY.trim() : '';
  const turnstileSecretKey = typeof env.TURNSTILE_SECRET_KEY === 'string' ? env.TURNSTILE_SECRET_KEY.trim() : '';
  const turnstileEnabled = Boolean(turnstileSiteKey && turnstileSecretKey);

  const githubToken = typeof env.GITHUB_TOKEN === 'string' ? env.GITHUB_TOKEN.trim() : '';

  const appIdRaw = typeof env.GITHUB_APP_ID === 'string' ? env.GITHUB_APP_ID.trim() : '';
  const githubAppId = /^\d+$/.test(appIdRaw) ? appIdRaw : null;
  const githubAppPrivateKeyPath = typeof env.GITHUB_APP_PRIVATE_KEY_PATH === 'string'
    ? env.GITHUB_APP_PRIVATE_KEY_PATH.trim()
    : '';
  const githubAppPrivateKey = githubAppId ? readAppPrivateKey(env) : null;
  const githubAppEnabled = Boolean(githubAppId && githubAppPrivateKey);

  const installationRaw = typeof env.GITHUB_INSTALLATION_ID === 'string' ? env.GITHUB_INSTALLATION_ID.trim() : '';
  const githubInstallationId = /^\d+$/.test(installationRaw) ? installationRaw : null;

  return {
    host: typeof env.HOST === 'string' && env.HOST.trim() ? env.HOST.trim() : DEFAULTS.host,
    port: parsePositiveInt(env.PORT, DEFAULTS.port, 65535),
    repo,
    githubToken: githubToken || null,
    githubAppId,
    githubAppPrivateKey,
    githubAppPrivateKeyPath: githubAppPrivateKeyPath || null,
    githubInstallationId,
    githubAppEnabled,
    githubEnabled: githubAppEnabled || Boolean(githubToken),
    apiUrl: trimTrailingSlash(env.GITHUB_API_URL, DEFAULTS.apiUrl),
    uploadsUrl: trimTrailingSlash(env.GITHUB_UPLOADS_URL, DEFAULTS.uploadsUrl),
    turnstileSiteKey: turnstileEnabled ? turnstileSiteKey : null,
    turnstileSecretKey: turnstileEnabled ? turnstileSecretKey : null,
    turnstileEnabled,
    turnstileVerifyUrl: trimTrailingSlash(env.TURNSTILE_VERIFY_URL, DEFAULTS.turnstileVerifyUrl),
    rateLimitMax: parsePositiveInt(env.RATE_LIMIT_MAX, DEFAULTS.rateLimitMax, 1000),
    rateLimitWindowMs: parsePositiveInt(env.RATE_LIMIT_WINDOW_MS, DEFAULTS.rateLimitWindowMs, 24 * 60 * 60 * 1000),
    securityUrl: trimTrailingSlash(env.SECURITY_ADVISORY_URL, DEFAULTS.securityUrl),
    maxScreenshotBytes: MAX_SCREENSHOT_BYTES
  };
}

// Minimal .env reader for local runs (Docker Compose passes env directly).
// Existing environment variables win, so the process can always override.
function parseEnvFile(contents) {
  const result = {};
  for (const rawLine of String(contents || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    result[key] = value;
  }
  return result;
}

function loadEnvFile(filePath, target = process.env) {
  try {
    const contents = fs.readFileSync(filePath, 'utf8');
    const parsed = parseEnvFile(contents);
    for (const [key, value] of Object.entries(parsed)) {
      if (target[key] === undefined || target[key] === '') target[key] = value;
    }
    return true;
  } catch (error) {
    return false;
  }
}

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

module.exports = {
  DEFAULTS,
  PUBLIC_DIR,
  REPO_PATTERN,
  loadConfig,
  parseEnvFile,
  loadEnvFile,
  readAppPrivateKey
};
