'use strict';

// A link can belong to another application on the machine instead of being a page
// the browser can render: a desktop client's login callback (riotclient://,
// steam://, slack://), a mail client (mailto:), a phone app (tel:, sms:) and so
// on. A browser cannot display those, so it hands them to the operating system
// instead of failing the navigation.
//
// Chromium and Firefox do that on their own. Electron does not, so without this a
// browser-based login that ends on such a URL stops at an error page and the
// desktop app that started the flow never receives the result (issue #98: the
// League client waits for its callback and the browser never passes it back).

// Pages Napture renders itself, or content that would execute or expose the
// machine if a page could hand it to the OS. A link to one of these must never
// leave the browser.
const WEB_SCHEMES = new Set(['http', 'https']);
const BLOCKED_SCHEMES = new Set([
  'about',
  'blob',
  'chrome',
  'chrome-extension',
  'data',
  'devtools',
  'file',
  'filesystem',
  'javascript',
  'napture',
  'ne',
  'vbscript',
  'view-source',
  'ws',
  'wss'
]);

const SCHEME_PATTERN = /^[a-z][a-z0-9+.-]*$/;

// Returns the lowercased scheme of a URL, or '' when it has none.
function getScheme(rawUrl) {
  if (typeof rawUrl !== 'string') return '';
  const match = /^\s*([a-z][a-z0-9+.-]*):/i.exec(rawUrl);
  return match ? match[1].toLowerCase() : '';
}

// Returns { scheme, url } when the URL belongs to another application and must be
// handed to the OS, or null when Napture should load it itself.
function parseExternalProtocol(rawUrl) {
  if (typeof rawUrl !== 'string') return null;
  const url = rawUrl.trim();
  if (!url) return null;

  const scheme = getScheme(url);
  if (!scheme || !SCHEME_PATTERN.test(scheme)) return null;
  if (WEB_SCHEMES.has(scheme) || BLOCKED_SCHEMES.has(scheme)) return null;

  return { scheme, url };
}

module.exports = {
  getScheme,
  parseExternalProtocol,
  WEB_SCHEMES,
  BLOCKED_SCHEMES
};
