'use strict';

// Shared helpers for tests that start the ReportPage HTTP server.

const { createReportServer } = require('../../ReportPage/server');
const { loadConfig } = require('../../ReportPage/lib/config');
const { listen, close } = require('./http-helper');

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body)
  };
}

function makeFetch(handlers = {}) {
  const calls = [];
  const fetchImpl = jest.fn(async (url, init = {}) => {
    const href = String(url);
    calls.push({ url: href, init });

    if (href.includes('challenges.cloudflare.com/turnstile')) {
      return handlers.turnstile ? handlers.turnstile(href, init) : jsonResponse(200, { success: true });
    }
    if (href.includes('/user-attachments/assets')) {
      return handlers.upload
        ? handlers.upload(href, init)
        : jsonResponse(201, { url: 'https://github.com/user-attachments/assets/abc-123' });
    }
    if (href.endsWith('/installation')) {
      return handlers.installation ? handlers.installation(href, init) : jsonResponse(200, { id: 777 });
    }
    if (href.includes('/app/installations/') && href.endsWith('/access_tokens')) {
      return handlers.token
        ? handlers.token(href, init)
        : jsonResponse(201, {
          token: 'installation-token-abc',
          expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString()
        });
    }
    if (href.endsWith('/issues')) {
      return handlers.issue
        ? handlers.issue(href, init)
        : jsonResponse(201, { html_url: 'https://github.com/nebuff/Napture/issues/101', number: 101 });
    }
    if (href.includes('/repos/')) {
      return handlers.repo ? handlers.repo(href, init) : jsonResponse(200, { id: 555 });
    }
    return jsonResponse(404, { message: `Unexpected request in test: ${href}` });
  });
  return { fetchImpl, calls };
}

async function startServer(options = {}) {
  const env = {
    GITHUB_TOKEN: 'secret-token',
    GITHUB_REPO: 'nebuff/Napture',
    GITHUB_API_URL: 'https://api.github.test',
    GITHUB_UPLOADS_URL: 'https://uploads.github.test',
    ...(options.env || {})
  };
  const config = loadConfig(env);
  const logger = options.logger || { log: jest.fn(), error: jest.fn() };
  const gitHub = options.fetchImpl
    ? { fetchImpl: options.fetchImpl, calls: [] }
    : makeFetch(options.handlers || {});

  const server = createReportServer({
    config,
    fetchImpl: gitHub.fetchImpl,
    logger,
    ...(options.serverOptions || {})
  });
  const port = await listen(server);

  return {
    server,
    port,
    config,
    logger,
    calls: gitHub.calls,
    fetchImpl: gitHub.fetchImpl,
    close: () => close(server)
  };
}

module.exports = { jsonResponse, makeFetch, startServer };
