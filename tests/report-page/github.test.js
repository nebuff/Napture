'use strict';

const { createGitHubIssue, GitHubError } = require('../../ReportPage/lib/github');
const { SecurityReportError } = require('../../ReportPage/lib/payload');
const {
  normalizedBugReport,
  normalizedFeatureReport,
  pngScreenshot,
  PNG_BYTES
} = require('./fixtures');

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

function createFetch(handlers = {}) {
  return jest.fn(async (url, init = {}) => {
    const href = String(url);
    if (href.includes('/user-attachments/assets')) {
      return handlers.upload ? handlers.upload(href, init) : jsonResponse(201, { url: ASSET_URL });
    }
    if (href.endsWith('/issues')) {
      return handlers.issue
        ? handlers.issue(href, init)
        : jsonResponse(201, { html_url: 'https://github.com/nebuff/Napture/issues/42', number: 42 });
    }
    if (href.startsWith(`${API}/repos/`)) {
      return handlers.repo ? handlers.repo(href, init) : jsonResponse(200, { id: 555 });
    }
    throw new Error(`Unexpected request: ${href}`);
  });
}

const common = { token: 'secret-token', repo: 'nebuff/Napture', apiUrl: API, uploadsUrl: UPLOADS };

describe('ReportPage GitHub client', () => {
  test('creates an issue with the token, labels and escaped body', async () => {
    const fetchMock = createFetch();
    const result = await createGitHubIssue({
      ...common,
      report: normalizedBugReport(),
      fetchImpl: fetchMock
    });

    expect(result).toEqual({
      issueUrl: 'https://github.com/nebuff/Napture/issues/42',
      issueNumber: 42,
      screenshotUploaded: false
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API}/repos/nebuff/Napture/issues`);
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer secret-token');
    expect(init.headers.Accept).toBe('application/vnd.github+json');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.headers['X-GitHub-Api-Version']).toBe('2022-11-28');
    expect(init.headers['User-Agent']).toContain('napture-report-site');

    const body = JSON.parse(init.body);
    expect(body.title).toBe('[Bug] Tabs freeze after opening a video');
    expect(body.labels).toEqual(['bug', 'reported-by-web']);
    expect(body.body).toContain('<!-- napture-report-site:v1 -->');
    expect(body.body).toContain('report.napture.xyz');
  });

  test('uses the enhancement label for feature ideas', async () => {
    const fetchMock = createFetch();
    await createGitHubIssue({ ...common, report: normalizedFeatureReport(), fetchImpl: fetchMock });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.title).toBe('[Feature] Mute the current tab');
    expect(body.labels).toEqual(['enhancement', 'reported-by-web']);
  });

  test('uploads a screenshot first and embeds the returned asset URL', async () => {
    const fetchMock = createFetch();
    const report = normalizedBugReport({ screenshot: pngScreenshot() });

    const result = await createGitHubIssue({ ...common, report, fetchImpl: fetchMock });

    expect(result).toEqual({
      issueUrl: 'https://github.com/nebuff/Napture/issues/42',
      issueNumber: 42,
      screenshotUploaded: true
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const [repoUrl, repoInit] = fetchMock.mock.calls[0];
    expect(repoUrl).toBe(`${API}/repos/nebuff/Napture`);
    expect(repoInit.method).toBe('GET');
    expect(repoInit.headers.Authorization).toBe('Bearer secret-token');

    const [uploadUrl, uploadInit] = fetchMock.mock.calls[1];
    const parsed = new URL(uploadUrl);
    expect(parsed.origin).toBe(UPLOADS);
    expect(parsed.pathname).toBe('/user-attachments/assets');
    expect(parsed.searchParams.get('name')).toBe('shot.png');
    expect(parsed.searchParams.get('content_type')).toBe('image/png');
    expect(parsed.searchParams.get('repository_id')).toBe('555');
    expect(uploadInit.method).toBe('POST');
    expect(uploadInit.headers.Authorization).toBe('Bearer secret-token');
    expect(uploadInit.headers['Content-Type']).toBe('application/octet-stream');
    expect(Buffer.compare(Buffer.from(uploadInit.body), PNG_BYTES)).toBe(0);

    const [issueUrl, issueInit] = fetchMock.mock.calls[2];
    expect(issueUrl).toBe(`${API}/repos/nebuff/Napture/issues`);
    const body = JSON.parse(issueInit.body);
    expect(body.body).toContain(`## Screenshot\n\n![Screenshot of the issue](${ASSET_URL})`);
  });

  test('still creates the issue when the screenshot upload is refused', async () => {
    const fetchMock = createFetch({
      upload: () => jsonResponse(404, { message: 'Not Found' })
    });
    const report = normalizedBugReport({ screenshot: pngScreenshot() });

    const result = await createGitHubIssue({ ...common, report, fetchImpl: fetchMock });

    expect(result.screenshotUploaded).toBe(false);
    expect(result.issueUrl).toBe('https://github.com/nebuff/Napture/issues/42');
    expect(fetchMock).toHaveBeenCalledTimes(3);

    const body = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(body.body).toContain('## Screenshot');
    expect(body.body).toContain('could not be attached automatically');
    expect(body.body).not.toContain('![');
  });

  test('ignores an attachment URL from an unexpected host', async () => {
    const fetchMock = createFetch({
      upload: () => jsonResponse(201, { url: 'https://evil.example/user-attachments/assets/abc' })
    });
    const report = normalizedBugReport({ screenshot: pngScreenshot() });

    const result = await createGitHubIssue({ ...common, report, fetchImpl: fetchMock });

    expect(result.screenshotUploaded).toBe(false);
    const body = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(body.body).not.toContain('evil.example');
    expect(body.body).toContain('could not be attached automatically');
  });

  test('still creates the issue when the repository lookup fails', async () => {
    const fetchMock = createFetch({
      repo: () => jsonResponse(403, { message: 'Resource not accessible' })
    });
    const report = normalizedBugReport({ screenshot: pngScreenshot() });

    const result = await createGitHubIssue({ ...common, report, fetchImpl: fetchMock });

    expect(result.screenshotUploaded).toBe(false);
    expect(result.issueUrl).toBe('https://github.com/nebuff/Napture/issues/42');
    // Repository lookup failed, so there were only two calls: lookup and issue.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const body = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(body.body).toContain('could not be attached automatically');
  });

  test('throws GitHubError when GitHub refuses the issue, without leaking the token', async () => {
    const fetchMock = createFetch({
      issue: () => jsonResponse(500, { message: 'Server error' })
    });

    let caught = null;
    try {
      await createGitHubIssue({ ...common, report: normalizedBugReport(), fetchImpl: fetchMock });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(GitHubError);
    expect(caught.upstreamStatus).toBe(500);
    expect(caught.message).not.toContain('secret-token');
  });

  test('throws when the issue response has no usable link', async () => {
    const fetchMock = createFetch({
      issue: () => jsonResponse(201, { id: 1 })
    });

    await expect(
      createGitHubIssue({ ...common, report: normalizedBugReport(), fetchImpl: fetchMock })
    ).rejects.toBeInstanceOf(GitHubError);
  });

  test('throws when the network fails', async () => {
    const fetchImpl = jest.fn(async () => {
      throw new Error('socket hang up');
    });

    let caught = null;
    try {
      await createGitHubIssue({ ...common, report: normalizedBugReport(), fetchImpl });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(GitHubError);
    expect(caught.message).toContain('network error');
  });

  test('throws when the token is missing', async () => {
    const fetchMock = jest.fn();
    await expect(
      createGitHubIssue({ ...common, token: '', report: normalizedBugReport(), fetchImpl: fetchMock })
    ).rejects.toBeInstanceOf(GitHubError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('refuses security reports before making any request', async () => {
    const fetchMock = jest.fn();
    await expect(
      createGitHubIssue({ ...common, report: normalizedBugReport({ isSecurity: true }), fetchImpl: fetchMock })
    ).rejects.toBeInstanceOf(SecurityReportError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
