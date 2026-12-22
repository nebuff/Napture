'use strict';

// Minimal GitHub REST client. Creates one issue in the configured repository.
// The token stays on the server and never appears in an error message.

const { buildIssuePayload, SecurityReportError } = require('./payload');

const USER_AGENT = 'napture-report-site/1.0 (+https://report.napture.xyz)';
const API_VERSION = '2022-11-28';
const REQUEST_TIMEOUT_MS = 15000;

class GitHubError extends Error {
  constructor(message, upstreamStatus) {
    super(message);
    this.name = 'GitHubError';
    this.code = 'GITHUB_ERROR';
    if (upstreamStatus) this.upstreamStatus = upstreamStatus;
  }
}

function baseHeaders(token, extra) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': API_VERSION,
    'User-Agent': USER_AGENT,
    ...(extra || {})
  };
}

async function githubRequest(fetchImpl, url, init, label) {
  let response;
  try {
    response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    throw new GitHubError(`GitHub request failed (${label}): network error.`, 0);
  }

  let text = '';
  try {
    text = await response.text();
  } catch (error) {
    text = '';
  }

  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch (error) {
      data = null;
    }
  }

  if (!response.ok) {
    const detail = data && typeof data.message === 'string' ? data.message.slice(0, 200) : `HTTP ${response.status}`;
    throw new GitHubError(`GitHub request failed (${label}, status ${response.status}): ${detail}`, response.status);
  }

  return data;
}

async function createGitHubIssue(options = {}) {
  const {
    token: fixedToken,
    tokenProvider,
    repo,
    report,
    fetchImpl,
    apiUrl = 'https://api.github.com'
  } = options;
  const doFetch = fetchImpl || globalThis.fetch;

  // A GitHub App token provider takes priority. A plain token is the fallback
  // when no App is configured.
  let token = null;
  if (tokenProvider && typeof tokenProvider.getToken === 'function') {
    token = await tokenProvider.getToken();
  } else {
    token = fixedToken;
  }
  if (!token) throw new GitHubError('Missing GitHub token.', 0);

  // Throws SecurityReportError before any network call.
  const payload = buildIssuePayload(report);

  const postIssue = (accessToken) => githubRequest(
    doFetch,
    `${apiUrl}/repos/${repo}/issues`,
    {
      method: 'POST',
      headers: baseHeaders(accessToken, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload)
    },
    'issue creation'
  );

  let data;
  try {
    data = await postIssue(token);
  } catch (error) {
    // An expired or revoked installation token gets one refresh and one retry.
    if (
      error instanceof GitHubError &&
      error.upstreamStatus === 401 &&
      tokenProvider &&
      typeof tokenProvider.invalidate === 'function' &&
      typeof tokenProvider.getToken === 'function'
    ) {
      tokenProvider.invalidate(token);
      token = await tokenProvider.getToken();
      if (!token) throw new GitHubError('Missing GitHub token.', 0);
      data = await postIssue(token);
    } else {
      throw error;
    }
  }

  const issueUrl = data && data.html_url;
  if (typeof issueUrl !== 'string' || !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/issues\/\d+$/.test(issueUrl)) {
    throw new GitHubError('GitHub did not return an issue link.', 0);
  }

  return {
    issueUrl,
    issueNumber: typeof data.number === 'number' ? data.number : null
  };
}

module.exports = {
  GitHubError,
  SecurityReportError,
  baseHeaders,
  githubRequest,
  createGitHubIssue
};
