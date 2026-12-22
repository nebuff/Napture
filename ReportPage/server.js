'use strict';

// Napture report page server.
// Plain Node.js, no npm dependencies. Serves the onboarding page from ./public
// and creates GitHub issues through POST /api/report.
//
// Environment variables (see README.md):
//   GITHUB_APP_ID                GitHub App id (recommended)
//   GITHUB_APP_PRIVATE_KEY_PATH  path to the App .pem key file
//   GITHUB_APP_PRIVATE_KEY       inline App private key (instead of the path)
//   GITHUB_INSTALLATION_ID       optional; found through the repo if missing
//   GITHUB_TOKEN                 fallback bot token when no App is set
//   GITHUB_REPO                  default: nebuff/Napture
//   TURNSTILE_SITE_KEY    optional; both Turnstile keys must be set to enable
//   TURNSTILE_SECRET_KEY  optional
//   HOST / PORT           default: 0.0.0.0 / 8787
//   RATE_LIMIT_MAX        default: 5 reports per window per IP
//   RATE_LIMIT_WINDOW_MS  default: 600000 (10 minutes)

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const { loadConfig, loadEnvFile, PUBLIC_DIR } = require('./lib/config');
const { validateReport } = require('./lib/validation');
const { createGitHubIssue, GitHubError } = require('./lib/github');
const { createGitHubAppAuth } = require('./lib/github-app');
const { SecurityReportError } = require('./lib/payload');
const { verifyTurnstile } = require('./lib/turnstile');
const { createRateLimiter } = require('./lib/rate-limit');

// A 5 MB screenshot becomes about 6.7 MB of base64. Leave room for the rest.
const MAX_JSON_BYTES = 8 * 1024 * 1024;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8'
};

function contentSecurityPolicy(config) {
  const turnstileScript = config.turnstileEnabled ? ' https://challenges.cloudflare.com' : '';
  const turnstileFrame = config.turnstileEnabled ? 'https://challenges.cloudflare.com' : "'none'";
  return [
    "default-src 'self'",
    `script-src 'self'${turnstileScript}`,
    `frame-src ${turnstileFrame}`,
    "style-src 'self'",
    "img-src 'self' data: blob: https://api.producthunt.com",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; ');
}

function setSecurityHeaders(res, config) {
  res.setHeader('Content-Security-Policy', contentSecurityPolicy(config));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
}

function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Length', Buffer.byteLength(payload));
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  res.end(payload);
}

function sendMethodNotAllowed(res, allow) {
  sendJson(res, 405, { ok: false, code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed.' }, { Allow: allow });
}

function formatWait(seconds) {
  if (seconds >= 90) {
    const minutes = Math.ceil(seconds / 60);
    return `${minutes} minutes`;
  }
  if (seconds >= 60) return 'about a minute';
  return `${seconds} seconds`;
}

// Reads the request body, stopping as soon as it passes the limit.
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        settled = true;
        const error = new Error('Payload too large');
        error.code = 'PAYLOAD_TOO_LARGE';
        reject(error);
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks));
    });
    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function normalizeIp(value) {
  let ip = typeof value === 'string' ? value.trim() : '';
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (ip.startsWith('[') && ip.includes(']')) ip = ip.slice(1, ip.indexOf(']'));
  ip = ip.split('%')[0];
  return ip.slice(0, 64);
}

// Cloudflare sets CF-Connecting-IP on every request through the tunnel. Fall
// back to the usual proxy header, then to the socket address for local use.
function clientIp(req) {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim()) return normalizeIp(cf) || 'unknown';
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) return normalizeIp(forwarded.split(',')[0]) || 'unknown';
  return normalizeIp(req.socket && req.socket.remoteAddress) || 'unknown';
}

function resolveStaticPath(publicDir, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch (error) {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const relative = decoded === '/' ? '/index.html' : decoded;
  const normalized = path.posix.normalize(relative);
  if (!normalized.startsWith('/') || normalized.includes('..')) return null;

  const root = path.resolve(publicDir);
  const target = path.resolve(root, `.${normalized}`);
  if (target !== root && !target.startsWith(root + path.sep)) return null;
  return target;
}

async function serveStatic(req, res, publicDir, pathname) {
  const target = resolveStaticPath(publicDir, pathname);
  if (!target) return false;

  let stat;
  try {
    stat = await fs.promises.stat(target);
  } catch (error) {
    return false;
  }
  if (!stat.isFile()) return false;

  const ext = path.extname(target).toLowerCase();
  const type = CONTENT_TYPES[ext];
  if (!type) return false;

  res.statusCode = 200;
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Length', stat.size);
  res.setHeader('Cache-Control', ext === '.html' ? 'no-cache' : 'public, max-age=300');

  if (req.method === 'HEAD') {
    res.end();
    return true;
  }

  await new Promise((resolve) => {
    const stream = fs.createReadStream(target);
    stream.on('error', () => {
      if (!res.headersSent) res.statusCode = 500;
      res.end();
      resolve();
    });
    res.on('finish', resolve);
    stream.pipe(res);
  });
  return true;
}

function createReportServer(options = {}) {
  const config = options.config || loadConfig(options.env || process.env);
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const publicDir = options.publicDir || PUBLIC_DIR;
  const logger = options.logger || console;
  const limiter = options.limiter || createRateLimiter({
    max: config.rateLimitMax,
    windowMs: config.rateLimitWindowMs
  });
  const verifyTurnstileFn = options.verifyTurnstile || verifyTurnstile;
  const createIssueFn = options.createIssue || createGitHubIssue;
  const githubApp = options.githubApp !== undefined
    ? options.githubApp
    : (config.githubAppId && config.githubAppPrivateKey
      ? createGitHubAppAuth({
        appId: config.githubAppId,
        privateKey: config.githubAppPrivateKey,
        installationId: config.githubInstallationId,
        repo: config.repo,
        apiUrl: config.apiUrl,
        fetchImpl
      })
      : null);

  async function handleReport(req, res) {
    const contentType = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    if (contentType !== 'application/json') {
      sendJson(res, 415, {
        ok: false,
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Send the report as JSON.'
      });
      return;
    }

    const declaredLength = Number.parseInt(String(req.headers['content-length'] || ''), 10);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_JSON_BYTES) {
      sendJson(res, 413, {
        ok: false,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'The report is too large. Screenshots must be 5 MB or smaller.'
      }, { Connection: 'close' });
      return;
    }

    const ip = clientIp(req);
    const rate = limiter.check(ip);
    if (!rate.allowed) {
      sendJson(res, 429, {
        ok: false,
        code: 'RATE_LIMITED',
        message: `Too many reports from this connection. Please try again in ${formatWait(rate.retryAfterSeconds)}.`
      }, { 'Retry-After': String(rate.retryAfterSeconds) });
      return;
    }

    if (!config.githubEnabled) {
      sendJson(res, 503, {
        ok: false,
        code: 'NOT_CONFIGURED',
        message: 'Reporting is not available right now. Please try again later.'
      });
      return;
    }

    let raw;
    try {
      raw = await readBody(req, MAX_JSON_BYTES);
    } catch (error) {
      if (error && error.code === 'PAYLOAD_TOO_LARGE') {
        sendJson(res, 413, {
          ok: false,
          code: 'PAYLOAD_TOO_LARGE',
          message: 'The report is too large. Screenshots must be 5 MB or smaller.'
        }, { Connection: 'close' });
      } else {
        sendJson(res, 400, {
          ok: false,
          code: 'INVALID_BODY',
          message: 'The report could not be read.'
        });
      }
      return;
    }

    let body;
    try {
      body = JSON.parse(raw.toString('utf8'));
    } catch (error) {
      body = null;
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendJson(res, 400, {
        ok: false,
        code: 'INVALID_JSON',
        message: 'The report could not be read.'
      });
      return;
    }

    const validation = validateReport(body, { securityUrl: config.securityUrl });
    if (!validation.ok) {
      if (validation.code === 'SECURITY_REDIRECT') {
        sendJson(res, 422, {
          ok: false,
          code: 'SECURITY_REDIRECT',
          message: validation.message,
          securityUrl: validation.securityUrl
        });
        return;
      }
      sendJson(res, 400, {
        ok: false,
        code: validation.code,
        message: validation.message,
        field: validation.field || null
      });
      return;
    }

    if (config.turnstileEnabled) {
      const turnstileToken = typeof body.turnstileToken === 'string' ? body.turnstileToken : '';
      let check;
      try {
        check = await verifyTurnstileFn({
          token: turnstileToken,
          secret: config.turnstileSecretKey,
          remoteIp: ip === 'unknown' ? undefined : ip,
          fetchImpl,
          verifyUrl: config.turnstileVerifyUrl
        });
      } catch (error) {
        check = { ok: false, errorCodes: ['verification-failed'] };
      }
      if (!check.ok) {
        sendJson(res, 400, {
          ok: false,
          code: 'TURNSTILE_FAILED',
          message: 'The spam check did not pass. Please try again.'
        });
        return;
      }
    }

    try {
      const issue = await createIssueFn({
        token: githubApp ? null : config.githubToken,
        tokenProvider: githubApp,
        repo: config.repo,
        report: validation.report,
        fetchImpl,
        apiUrl: config.apiUrl,
        uploadsUrl: config.uploadsUrl
      });
      sendJson(res, 201, {
        ok: true,
        issueUrl: issue.issueUrl,
        issueNumber: issue.issueNumber,
        screenshotUploaded: Boolean(issue.screenshotUploaded)
      });
    } catch (error) {
      if (error instanceof SecurityReportError || (error && error.code === 'SECURITY_REDIRECT')) {
        sendJson(res, 422, {
          ok: false,
          code: 'SECURITY_REDIRECT',
          message: 'Security issues are handled privately. Do not submit them through this public form.',
          securityUrl: config.securityUrl
        });
        return;
      }
      if (error instanceof GitHubError || (error && error.code === 'GITHUB_ERROR')) {
        logger.error('GitHub issue creation failed:', error.message);
        sendJson(res, 502, {
          ok: false,
          code: 'GITHUB_ERROR',
          message: 'GitHub did not accept the report. Please try again later.'
        });
        return;
      }
      throw error;
    }
  }

  const server = http.createServer((req, res) => {
    const startedAt = Date.now();
    const method = (req.method || 'GET').toUpperCase();
    let pathname = '/';
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch (error) {
      pathname = '/';
    }

    setSecurityHeaders(res, config);

    // One line per request: method, path, status, time. No headers, no body,
    // no IP address, no token.
    res.on('finish', () => {
      logger.log(`${method} ${pathname} ${res.statusCode} ${Date.now() - startedAt}ms`);
    });

    const handle = async () => {
      if (pathname === '/healthz') {
        if (method !== 'GET' && method !== 'HEAD') return sendMethodNotAllowed(res, 'GET, HEAD');
        sendJson(res, 200, { ok: true });
        return;
      }

      if (pathname === '/api/config') {
        if (method !== 'GET') return sendMethodNotAllowed(res, 'GET');
        sendJson(res, 200, {
          reportEnabled: Boolean(config.githubEnabled),
          turnstileEnabled: config.turnstileEnabled,
          turnstileSiteKey: config.turnstileSiteKey,
          securityUrl: config.securityUrl,
          maxScreenshotBytes: config.maxScreenshotBytes
        });
        return;
      }

      if (pathname === '/api/report') {
        if (method !== 'POST') return sendMethodNotAllowed(res, 'POST');
        await handleReport(req, res);
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { ok: false, code: 'NOT_FOUND', message: 'Not found.' });
        return;
      }

      if (method === 'GET' || method === 'HEAD') {
        const served = await serveStatic(req, res, publicDir, pathname);
        if (served) return;
        res.statusCode = 404;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        if (method === 'HEAD') res.end();
        else res.end('Not found');
        return;
      }

      sendMethodNotAllowed(res, 'GET, HEAD');
    };

    handle().catch((error) => {
      logger.error('Request failed:', error && error.message ? error.message : 'unknown error');
      if (!res.headersSent) {
        sendJson(res, 500, {
          ok: false,
          code: 'SERVER_ERROR',
          message: 'Something went wrong. Please try again later.'
        });
      } else {
        res.end();
      }
    });
  });

  return server;
}

if (require.main === module) {
  loadEnvFile(path.join(__dirname, '.env'));
  const config = loadConfig(process.env);
  const server = createReportServer({ config });

  server.listen(config.port, config.host, () => {
    // Never print a token or a key, only which auth mode is active.
    const authMode = config.githubAppEnabled
      ? 'GitHub App'
      : (config.githubToken ? 'token (fallback)' : 'missing');
    console.log(`Napture report page listening on http://${config.host}:${config.port}`);
    console.log(`Repository: ${config.repo} | GitHub auth: ${authMode} | Turnstile: ${config.turnstileEnabled ? 'on' : 'off'}`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
    // Do not wait forever for keep-alive connections on a restart.
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

module.exports = {
  createReportServer,
  clientIp,
  normalizeIp,
  resolveStaticPath,
  contentSecurityPolicy,
  MAX_JSON_BYTES
};
