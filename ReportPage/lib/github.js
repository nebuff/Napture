'use strict';

// Minimal GitHub REST client. Creates one issue in the configured repository
// and, when the report has a screenshot, uploads it as a GitHub attachment
// first. The token stays on the server and never appears in an error message.

const { buildIssuePayload, SecurityReportError } = require('./payload');

const USER_AGENT = 'napture-report-site/1.0 (+https://report.napture.xyz)';
const API_VERSION = '2022-11-28';
const REQUEST_TIMEOUT_MS = 15000;
const ASSET_URL_PATTERN = /^https:\/\/github\.com\/user-attachments\/assets\/[A-Za-z0-9-]+$/;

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

// Uploads a PNG/JPG to GitHub's user-attachments store and returns the asset
// URL. This endpoint needs write access to the repository; a read-only token
// gets a 404. GitHub App installation tokens are not accepted by it; callers
// treat every upload failure as non-fatal and create the issue anyway.
async function uploadScreenshot(options) {
  const { token, repo, screenshot, fetchImpl, apiUrl, uploadsUrl } = options;

  const repoData = await githubRequest(
    fetchImpl,
    `${apiUrl}/repos/${repo}`,
    { method: 'GET', headers: baseHeaders(token) },
    'repository lookup'
  );
  const repositoryId = repoData && repoData.id;
  if (typeof repositoryId !== 'number' && typeof repositoryId !== 'string') {
    throw new GitHubError('GitHub did not return a repository id.', 0);
  }

  const query = new URLSearchParams({
    name: screenshot.name,
    content_type: screenshot.contentType,
    repository_id: String(repositoryId)
  });

  const data = await githubRequest(
    fetchImpl,
    `${uploadsUrl}/user-attachments/assets?${query.toString()}`,
    {
      method: 'POST',
      headers: baseHeaders(token, {
        'Content-Type': 'application/octet-stream',
        Accept: 'application/vnd.github+json'
      }),
      body: screenshot.bytes
    },
    'screenshot upload'
  );

  const assetUrl = data && data.url;
  if (typeof assetUrl !== 'string' || !ASSET_URL_PATTERN.test(assetUrl)) {
    throw new GitHubError('GitHub returned an unexpected attachment URL.', 0);
  }
  return assetUrl;
}

async function createGitHubIssue(options = {}) {
  const {
    token: fixedToken,
    tokenProvider,
    repo,
    report,
    fetchImpl,
    apiUrl = 'https://api.github.com',
    uploadsUrl = 'https://uploads.github.com'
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
  buildIssuePayload(report);

  let screenshotUrl = null;
  let screenshotUnavailable = false;
  if (report.screenshot) {
    try {
      screenshotUrl = await uploadScreenshot({
        token,
        repo,
        screenshot: report.screenshot,
        fetchImpl: doFetch,
        apiUrl,
        uploadsUrl
      });
    } catch (error) {
      // A refused upload must not lose the report. The issue notes it instead.
      // GitHub also rejects attachment uploads from App installation tokens.
      screenshotUnavailable = true;
    }
  }

  const payload = buildIssuePayload(report, { screenshotUrl, screenshotUnavailable });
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
    issueNumber: typeof data.number === 'number' ? data.number : null,
    screenshotUploaded: Boolean(screenshotUrl)
  };
}

module.exports = {
  GitHubError,
  SecurityReportError,
  ASSET_URL_PATTERN,
  baseHeaders,
  githubRequest,
  uploadScreenshot,
  createGitHubIssue
};
