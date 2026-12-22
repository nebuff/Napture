'use strict';

const {
  REPORT_MARKER,
  REPORT_SITE_URL,
  SecurityReportError,
  buildIssueTitle,
  buildIssueLabels,
  buildIssueBody,
  buildIssuePayload
} = require('../../ReportPage/lib/payload');
const { createGitHubIssue, GitHubError } = require('../../ReportPage/lib/github');
const { normalizedBugReport, normalizedFeatureReport, pngScreenshot } = require('./fixtures');

const ASSET_URL = 'https://github.com/user-attachments/assets/abc-123';

describe('ReportPage issue payload', () => {
  test('builds a bug issue with labels, marker and the report.napture.xyz note', () => {
    const payload = buildIssuePayload(normalizedBugReport({ name: 'Neru', contact: 'neru@example.com' }));

    expect(payload.title).toBe('[Bug] Tabs freeze after opening a video');
    expect(payload.labels).toEqual(['bug', 'reported-by-web']);

    const lines = payload.body.split('\n');
    expect(lines[0]).toBe(REPORT_MARKER);
    expect(payload.body).toContain(`> This report came from [report.napture.xyz](${REPORT_SITE_URL}).`);
    expect(payload.body).toContain('*This issue was created from report.napture.xyz.*');

    expect(payload.body).toContain('## What is affected\n\nNapture browser itself');
    expect(payload.body).toContain('## What happened');
    expect(payload.body).toContain('### What you did\n\nOpen a new tab and press play\\.');
    expect(payload.body).toContain('### What you expected\n\nThe video plays\\.');
    expect(payload.body).toContain('### What happened instead\n\nThe tab freezes\\.');
    expect(payload.body).toContain('- **Napture version:** 0\\.28\\.0');
    expect(payload.body).toContain('- **Operating system:** Fedora 45');
    expect(payload.body).toContain('## Reporter');
    expect(payload.body).toContain('- **Name or handle:** Neru');
    expect(payload.body).toContain('- **Contact:** neru&#64;example\\.com');
  });

  test('builds a feature issue with enhancement label and its own headings', () => {
    const payload = buildIssuePayload(normalizedFeatureReport());

    expect(payload.title).toBe('[Feature] Mute the current tab');
    expect(payload.labels).toEqual(['enhancement', 'reported-by-web']);
    expect(payload.body).toContain('## What you want\n\nA mute shortcut for the current tab\\.');
    expect(payload.body).toContain('## Why\n\nI join calls all day\\.');
    expect(payload.body).not.toContain('### What you did');
    expect(payload.body).not.toContain('## Reporter');
  });

  test('describes "something else" and an unknown version', () => {
    const payload = buildIssuePayload(normalizedBugReport({
      affected: 'other',
      affectedOther: 'the install script',
      version: { unsure: true, value: '' }
    }));

    expect(payload.body).toContain('Something else: the install script');
    expect(payload.body).toContain('- **Napture version:** Not sure');
  });

  test('omits the screenshot section when there is no screenshot', () => {
    const body = buildIssueBody(normalizedBugReport());
    expect(body).not.toContain('## Screenshot');
    expect(body).not.toContain('![');
  });

  test('embeds an uploaded screenshot as markdown', () => {
    const body = buildIssueBody(normalizedBugReport(), { screenshotUrl: ASSET_URL });
    expect(body).toContain(`## Screenshot\n\n![Screenshot of the issue](${ASSET_URL})`);
  });

  test('explains a screenshot that could not be uploaded, without embedding anything', () => {
    const body = buildIssueBody(normalizedBugReport(), { screenshotUnavailable: true });
    expect(body).toContain('## Screenshot');
    expect(body).toContain('could not be attached automatically');
    expect(body).not.toContain('![');
  });

  test('escapes hostile input as plain markdown, never raw HTML', () => {
    const hostile = '<img src=x onerror=alert(1)><script>alert(2)</script>';
    const report = normalizedBugReport({
      title: 'Broken <b>page</b>',
      affected: 'other',
      affectedOther: hostile,
      details: { steps: hostile, expected: '**expected**', actual: '[link](javascript:alert(1))' },
      os: hostile,
      name: hostile,
      contact: '@maintainer'
    });
    const payload = buildIssuePayload(report);

    expect(payload.body).not.toMatch(/<img|<script|<b>/i);
    expect(payload.body).not.toContain('javascript:alert(1)');
    expect(payload.body).toContain('&lt;img src=x onerror=alert\\(1\\)&gt;');
    expect(payload.body).toContain('\\*\\*expected\\*\\*');
    expect(payload.body).toContain('&#64;maintainer');

    // Titles are plain text on GitHub, but still flattened to one line.
    expect(payload.title).toBe('[Bug] Broken <b>page</b>');
  });

  test('rejects security reports in every builder', () => {
    const securityReport = normalizedBugReport({ isSecurity: true });

    expect(() => buildIssueTitle(securityReport)).toThrow(SecurityReportError);
    expect(() => buildIssueLabels(securityReport)).toThrow(SecurityReportError);
    expect(() => buildIssueBody(securityReport)).toThrow(SecurityReportError);
    expect(() => buildIssuePayload(securityReport)).toThrow(SecurityReportError);

    // String and numeric truthy values are rejected too.
    expect(() => buildIssuePayload(normalizedBugReport({ isSecurity: 'true' }))).toThrow(SecurityReportError);
    expect(() => buildIssuePayload(normalizedBugReport({ isSecurity: 1 }))).toThrow(SecurityReportError);
  });

  test('never calls GitHub for a security report', async () => {
    const fetchMock = jest.fn();
    const report = normalizedBugReport({ isSecurity: true, screenshot: pngScreenshot() });

    await expect(createGitHubIssue({
      token: 'secret-token',
      repo: 'nebuff/Napture',
      report,
      fetchImpl: fetchMock
    })).rejects.toBeInstanceOf(SecurityReportError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('GitHub errors do not include the token', async () => {
    const fetchMock = jest.fn(async () => ({ ok: false, status: 500, text: async () => JSON.stringify({ message: 'Server error' }) }));

    let caught = null;
    try {
      await createGitHubIssue({
        token: 'very-secret-token',
        repo: 'nebuff/Napture',
        report: normalizedBugReport(),
        fetchImpl: fetchMock
      });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(GitHubError);
    expect(caught.message).not.toContain('very-secret-token');
    expect(caught.upstreamStatus).toBe(500);
  });
});
