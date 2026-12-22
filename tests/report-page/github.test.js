'use strict';

const { createGitHubIssue, GitHubError } = require('../../ReportPage/lib/github');
const { SecurityReportError } = require('../../ReportPage/lib/payload');
const { normalizedBugReport, normalizedFeatureReport } = require('./fixtures');

const API = 'https://api.github.test';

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
    if (href.endsWith('/issues')) {
      return handlers.issue
        ? handlers.issue(href, init)
        : jsonResponse(201, { html_url: 'https://github.com/nebuff/Napture/issues/42', number: 42 });
    }
    throw new Error(`Unexpected request: ${href}`);
  });
}

const common = { token: 'secret-token', repo: 'nebuff/Napture', apiUrl: API };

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
      issueNumber: 42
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
    expect(body.body).not.toContain('Screenshot');
  });

  test('uses the enhancement label for feature ideas', async () => {
    const fetchMock = createFetch();
    await createGitHubIssue({ ...common, report: normalizedFeatureReport(), fetchImpl: fetchMock });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.title).toBe('[Feature] Mute the current tab');
    expect(body.labels).toEqual(['enhancement', 'reported-by-web']);
  });

  test('ignores a screenshot field on the report and never uploads it', async () => {
    const fetchMock = createFetch();
    const result = await createGitHubIssue({
      ...common,
      report: normalizedBugReport({ screenshot: { bytes: Buffer.from('x'), name: 'shot.png' } }),
      fetchImpl: fetchMock
    });

    expect(result).toEqual({
      issueUrl: 'https://github.com/nebuff/Napture/issues/42',
      issueNumber: 42
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.body).not.toContain('## Screenshot');
    expect(body.body).not.toContain('![');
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
