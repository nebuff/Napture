// One content policy for Napture's own pages, so the rules do not drift apart
// between the Settings, History, Downloads, Grimoire, onboarding and updater
// pages. Pages that talk to the main process only need their own files: the
// bridge is an IPC bridge, not a network fetch.
//
// `napture:` pages get their script from napture://pages/<name>.js, which is a
// different host from napture://settings, so the scheme is allowed for scripts.
// Pages written to userData (updater, onboarding, What's New) load a sibling
// file and use `'self'` only.
const PAGE_CSS = "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com";
const PAGE_FONTS = "font-src 'self' https://fonts.gstatic.com data:";
const PAGE_TAIL = "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";

function napturePageCsp() {
  return [
    "default-src 'self'",
    "script-src 'self' napture:",
    PAGE_CSS,
    PAGE_FONTS,
    "img-src 'self' data: https: napture:",
    "connect-src 'self'",
    PAGE_TAIL
  ].join('; ');
}

function filePageCsp(options) {
  const noWebFonts = options && options.googleFonts === false;
  return [
    "default-src 'self'",
    "script-src 'self'",
    noWebFonts ? "style-src 'self' 'unsafe-inline'" : PAGE_CSS,
    noWebFonts ? "font-src 'self'" : PAGE_FONTS,
    "img-src 'self' data: https:",
    "connect-src 'none'",
    PAGE_TAIL
  ].join('; ');
}

function cspMeta(value) {
  return `<meta http-equiv="Content-Security-Policy" content="${value}">`;
}

module.exports = {
  napturePageCsp,
  filePageCsp,
  cspMeta
};
