'use strict';

// Turns a validated report into the GitHub issue REST payload.
// All user values are escaped as plain Markdown; raw HTML never survives.

const { escapeInline, escapeMarkdown, escapeTitle } = require('./markdown');

const SECURITY_ADVISORY_URL = 'https://github.com/nebuff/Napture/security/advisories/new';
const REPORT_SITE_URL = 'https://report.napture.xyz';
const REPORT_MARKER = '<!-- napture-report-site:v1 -->';

const AFFECTED_LABELS = {
  browser: 'Napture browser itself',
  website: 'Napture website',
  extension: 'An extension',
  other: 'Something else'
};

class SecurityReportError extends Error {
  constructor() {
    super('Security reports must not be created as public issues.');
    this.name = 'SecurityReportError';
    this.code = 'SECURITY_REDIRECT';
  }
}

function isSecurityReport(report) {
  if (!report || typeof report !== 'object') return false;
  const flag = report.isSecurity;
  return flag === true || flag === 'true' || flag === 1 || flag === '1';
}

// Defence in depth: every payload function refuses security reports, even if a
// caller skipped validation.
function assertNotSecurity(report) {
  if (isSecurityReport(report)) throw new SecurityReportError();
}

function buildIssueTitle(report) {
  assertNotSecurity(report);
  const prefix = report.kind === 'feature' ? '[Feature]' : '[Bug]';
  return `${prefix} ${escapeTitle(report.title)}`;
}

function buildIssueLabels(report) {
  assertNotSecurity(report);
  return [report.kind === 'feature' ? 'enhancement' : 'bug', 'reported-by-web'];
}

function buildIssueBody(report, options = {}) {
  assertNotSecurity(report);
  const { screenshotUrl = null, screenshotUnavailable = false } = options;
  const lines = [];

  lines.push(REPORT_MARKER);
  lines.push('');
  lines.push(`> This report came from [report.napture.xyz](${REPORT_SITE_URL}).`);
  lines.push('');

  lines.push('## What is affected');
  lines.push('');
  if (report.affected === 'other' && report.affectedOther) {
    lines.push(`Something else: ${escapeInline(report.affectedOther)}`);
  } else {
    lines.push(AFFECTED_LABELS[report.affected] || 'Not specified');
  }
  lines.push('');

  const details = report.details && typeof report.details === 'object' ? report.details : {};
  if (report.kind === 'feature') {
    lines.push('## What you want');
    lines.push('');
    lines.push(escapeMarkdown(details.want));
    lines.push('');
    lines.push('## Why');
    lines.push('');
    lines.push(escapeMarkdown(details.why));
    lines.push('');
  } else {
    lines.push('## What happened');
    lines.push('');
    lines.push('### What you did');
    lines.push('');
    lines.push(escapeMarkdown(details.steps));
    lines.push('');
    lines.push('### What you expected');
    lines.push('');
    lines.push(escapeMarkdown(details.expected));
    lines.push('');
    lines.push('### What happened instead');
    lines.push('');
    lines.push(escapeMarkdown(details.actual));
    lines.push('');
  }

  lines.push('## Environment');
  lines.push('');
  const version = report.version && report.version.unsure
    ? 'Not sure'
    : escapeInline(report.version && report.version.value);
  lines.push(`- **Napture version:** ${version}`);
  lines.push(`- **Operating system:** ${escapeInline(report.os)}`);
  lines.push('');

  if (screenshotUrl) {
    lines.push('## Screenshot');
    lines.push('');
    lines.push(`![Screenshot of the issue](${screenshotUrl})`);
    lines.push('');
  } else if (screenshotUnavailable) {
    lines.push('## Screenshot');
    lines.push('');
    lines.push('A screenshot was included with the report, but it could not be attached automatically. GitHub did not accept the attachment upload (GitHub App installation tokens cannot upload attachments). Please add the screenshot manually if you still have it.');
    lines.push('');
  }

  if (report.name || report.contact) {
    lines.push('## Reporter');
    lines.push('');
    if (report.name) lines.push(`- **Name or handle:** ${escapeInline(report.name)}`);
    if (report.contact) lines.push(`- **Contact:** ${escapeInline(report.contact)}`);
    lines.push('');
  }

  lines.push('---');
  lines.push('');
  lines.push('*This issue was created from report.napture.xyz.*');
  lines.push('');

  return lines.join('\n');
}

function buildIssuePayload(report, options = {}) {
  assertNotSecurity(report);
  return {
    title: buildIssueTitle(report),
    body: buildIssueBody(report, options),
    labels: buildIssueLabels(report)
  };
}

module.exports = {
  SECURITY_ADVISORY_URL,
  REPORT_SITE_URL,
  REPORT_MARKER,
  AFFECTED_LABELS,
  SecurityReportError,
  isSecurityReport,
  assertNotSecurity,
  buildIssueTitle,
  buildIssueLabels,
  buildIssueBody,
  buildIssuePayload
};
