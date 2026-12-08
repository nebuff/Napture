// Standalone "What's new" window document. It is written to userData before
// load, so the design tokens and logo are inlined instead of linked.
'use strict';

const { toCssRootBlock } = require('./styles/design-tokens');
const { getLogoDataUrl } = require('./shared-utils');
const i18n = require('./i18n');

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function fill(template, token, value) {
  return template.split(token).join(String(value == null ? '' : value));
}

const PAGE_TEMPLATE = `<!DOCTYPE html>
<html lang="en" data-nb-surface="chrome">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src https: data:; font-src data:;">
  <title>{{TITLE}}</title>
  <style>
    {{TOKENS}}

    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    html, body { margin: 0; height: 100%; }
    body {
      background: var(--nb-bg-app);
      color: var(--nb-text-primary);
      font-family: var(--nb-font-sans);
      -webkit-font-smoothing: antialiased;
      overflow: hidden;
    }

    .wn-shell {
      height: 100%;
      display: flex;
      flex-direction: column;
      background:
        radial-gradient(120% 90% at 0% -20%, var(--nb-accent-soft) 0%, rgba(127, 140, 255, 0) 55%),
        linear-gradient(180deg, var(--nb-bg-panel-solid) 0%, var(--nb-bg-app) 100%);
    }

    .wn-header {
      flex: none;
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 14px 18px;
      border-bottom: 1px solid var(--nb-border-subtle);
      -webkit-app-region: drag;
    }

    .wn-brand {
      display: flex;
      align-items: center;
      gap: 9px;
      min-width: 0;
    }

    .wn-logo {
      width: 24px;
      height: 24px;
      object-fit: contain;
      filter: drop-shadow(0 2px 6px var(--nb-accent-glow));
    }

    .wn-brand-name {
      font-family: var(--nb-font-display);
      font-size: var(--nb-text-sm);
      font-weight: 600;
      letter-spacing: -0.01em;
    }

    .wn-version {
      padding: 2px 7px;
      border: 1px solid var(--nb-border);
      border-radius: var(--nb-radius-full);
      background: var(--nb-bg-input-soft);
      color: var(--nb-text-secondary);
      font-size: var(--nb-text-2xs);
      font-weight: 600;
      letter-spacing: 0.02em;
      white-space: nowrap;
    }

    .wn-header-spacer { flex: 1; }

    .wn-close {
      flex: none;
      width: 30px;
      height: 30px;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      border: 1px solid transparent;
      border-radius: var(--nb-radius-full);
      background: transparent;
      color: var(--nb-text-secondary);
      cursor: pointer;
      -webkit-app-region: no-drag;
      transition: background 120ms ease, color 120ms ease, border-color 120ms ease;
    }

    .wn-close:hover {
      background: var(--nb-bg-hover);
      border-color: var(--nb-border);
      color: var(--nb-text-primary);
    }

    .wn-close:focus-visible,
    .wn-primary:focus-visible { outline: 2px solid var(--nb-accent); outline-offset: 2px; }

    .wn-body {
      flex: 1;
      overflow-y: auto;
      overscroll-behavior: contain;
      padding: 26px 22px 32px;
    }

    .wn-body::-webkit-scrollbar { width: 10px; }
    .wn-body::-webkit-scrollbar-thumb {
      background: var(--nb-bg-hover);
      border: 3px solid transparent;
      border-radius: 999px;
      background-clip: padding-box;
    }

    .wn-kicker {
      margin: 0 0 6px;
      font-size: var(--nb-text-2xs);
      font-weight: 700;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: var(--nb-accent);
    }

    .wn-title {
      margin: 0 0 6px;
      font-family: var(--nb-font-display);
      font-size: 26px;
      font-weight: 700;
      line-height: 1.18;
      letter-spacing: -0.025em;
    }

    .wn-subtitle {
      margin: 0 0 26px;
      font-size: var(--nb-text-sm);
      line-height: 1.55;
      color: var(--nb-text-secondary);
    }

    .wn-markdown {
      max-width: 760px;
      font-size: 13.5px;
      line-height: 1.62;
      color: var(--nb-text-primary);
    }

    .wn-markdown > :first-child { margin-top: 0; }
    .wn-markdown h1,
    .wn-markdown h2,
    .wn-markdown h3,
    .wn-markdown h4,
    .wn-markdown h5,
    .wn-markdown h6 {
      margin: 26px 0 8px;
      font-family: var(--nb-font-display);
      font-weight: 650;
      line-height: 1.25;
      letter-spacing: -0.015em;
    }
    .wn-markdown h1 { font-size: 24px; }
    .wn-markdown h2 { font-size: 20px; }
    .wn-markdown h3 { font-size: 17px; }
    .wn-markdown h4 { font-size: 15px; }
    .wn-markdown h5,
    .wn-markdown h6 { font-size: 13.5px; }
    .wn-markdown p { margin: 9px 0; }
    .wn-markdown ul,
    .wn-markdown ol { margin: 9px 0; padding-left: 22px; }
    .wn-markdown li { margin: 5px 0; }
    .wn-markdown a {
      color: var(--nb-accent);
      text-decoration: none;
      border-bottom: 1px solid transparent;
    }
    .wn-markdown a:hover { border-bottom-color: currentColor; }
    .wn-markdown strong { color: var(--nb-text-primary); }
    .wn-markdown code {
      padding: 1px 5px;
      border: 1px solid var(--nb-border-subtle);
      border-radius: 5px;
      background: var(--nb-bg-input-soft);
      font-family: var(--nb-font-mono);
      font-size: 0.92em;
    }
    .wn-markdown pre {
      margin: 12px 0;
      padding: 12px 14px;
      overflow-x: auto;
      border: 1px solid var(--nb-border-subtle);
      border-radius: var(--nb-radius-lg);
      background: var(--nb-bg-input);
    }
    .wn-markdown pre code {
      padding: 0;
      border: 0;
      background: transparent;
      font-size: 12px;
    }
    .wn-markdown blockquote {
      margin: 12px 0;
      padding: 2px 0 2px 13px;
      border-left: 3px solid var(--nb-accent);
      color: var(--nb-text-secondary);
    }
    .wn-markdown hr {
      margin: 22px 0;
      border: 0;
      border-top: 1px solid var(--nb-border-subtle);
    }
    .wn-markdown img,
    .wn-markdown .release-notes-image {
      display: block;
      max-width: 100%;
      height: auto;
      margin: 14px 0;
      border: 1px solid var(--nb-border);
      border-radius: var(--nb-radius-xl);
      background: var(--nb-bg-panel-solid);
    }

    .wn-markdown .release-chart {
      margin: 16px 0;
      padding: 12px;
      border: 1px solid var(--nb-border-subtle);
      border-radius: var(--nb-radius-xl);
      background: var(--nb-bg-panel-solid);
    }
    .wn-markdown .release-chart-title {
      margin: 0 0 8px;
      font-size: 12px;
      font-weight: 600;
      color: var(--nb-text-secondary);
    }
    .wn-markdown .release-chart-svg { display: block; width: 100%; height: auto; }
    .wn-markdown .release-chart-bar { fill: var(--nb-accent); }
    .wn-markdown .release-chart-line { fill: none; stroke: var(--nb-accent); stroke-width: 2; }
    .wn-markdown .release-chart-point { fill: var(--nb-accent); }
    .wn-markdown .release-chart-grid { stroke: var(--nb-border-subtle); stroke-width: 1; }
    .wn-markdown .release-chart-axis { stroke: var(--nb-border); stroke-width: 1; }
    .wn-markdown .release-chart-value,
    .wn-markdown .release-chart-label {
      font-family: var(--nb-font-sans);
      font-size: 10px;
      fill: var(--nb-text-muted);
    }
    .wn-markdown .release-chart-table { width: 100%; border-collapse: collapse; font-size: 12px; }
    .wn-markdown .release-chart-table th,
    .wn-markdown .release-chart-table td {
      padding: 5px 8px;
      border-bottom: 1px solid var(--nb-border-subtle);
      text-align: left;
    }
    .wn-markdown .release-chart-note { font-size: 11px; color: var(--nb-text-muted); }

    .wn-empty {
      padding: 18px;
      border: 1px dashed var(--nb-border);
      border-radius: var(--nb-radius-lg);
      color: var(--nb-text-secondary);
    }

    .wn-footer {
      flex: none;
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      padding: 14px 20px;
      border-top: 1px solid var(--nb-border-subtle);
      background: color-mix(in srgb, var(--nb-bg-panel-solid) 82%, transparent);
    }

    .wn-primary {
      appearance: none;
      -webkit-appearance: none;
      min-width: 104px;
      padding: 9px 18px;
      border: 0;
      border-radius: var(--nb-radius-full);
      background: linear-gradient(90deg, var(--nb-accent-hover), var(--nb-accent));
      color: #fff;
      font-family: inherit;
      font-size: 12.5px;
      font-weight: 650;
      cursor: pointer;
      box-shadow: 0 6px 18px var(--nb-accent-glow);
      transition: filter 120ms ease, transform 120ms ease;
      -webkit-app-region: no-drag;
    }
    .wn-primary:hover { filter: brightness(1.08); }
    .wn-primary:active { transform: translateY(1px); }

    @media (max-width: 560px) {
      .wn-body { padding: 22px 18px 26px; }
      .wn-footer { padding: 12px 18px; }
    }

    @media (prefers-reduced-motion: reduce) {
      * { transition: none !important; }
    }
  </style>
</head>
<body>
  <div class="wn-shell">
    <header class="wn-header">
      <div class="wn-brand">
        {{LOGO}}
        <span class="wn-brand-name">Napture</span>
      </div>
      <span class="wn-version">v{{VERSION}}</span>
      <div class="wn-header-spacer"></div>
      <button type="button" class="wn-close" id="wn-close" title="{{CLOSE}}" aria-label="{{CLOSE}}">
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18"></line>
          <line x1="6" y1="6" x2="18" y2="18"></line>
        </svg>
      </button>
    </header>

    <main class="wn-body">
      <p class="wn-kicker">{{KICKER}}</p>
      <h1 class="wn-title">{{HEADING}}</h1>
      <p class="wn-subtitle">{{SUBTITLE}}</p>
      <div class="wn-markdown release-notes">{{CONTENT}}</div>
    </main>

    <footer class="wn-footer">
      <button type="button" class="wn-primary" id="wn-got-it">{{GOT_IT}}</button>
    </footer>
  </div>

  <script>
    (function () {
      var api = window.naptureWhatsNew;
      function close(acknowledged) {
        if (api && typeof api.close === 'function') {
          api.close({ acknowledged: !!acknowledged });
        } else {
          window.close();
        }
      }
      function acknowledge() {
        close(true);
      }
      var closeBtn = document.getElementById('wn-close');
      var gotItBtn = document.getElementById('wn-got-it');
      if (closeBtn) closeBtn.addEventListener('click', function () { close(false); });
      if (gotItBtn) gotItBtn.addEventListener('click', acknowledge);
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape') close(false);
      });
      document.addEventListener('click', function (event) {
        var link = event.target && event.target.closest ? event.target.closest('a[data-external-url]') : null;
        if (!link) return;
        event.preventDefault();
        var url = link.getAttribute('data-external-url');
        if (!url) return;
        if (api && typeof api.openExternal === 'function') {
          api.openExternal(url);
        } else {
          window.location.href = url;
        }
      });
    })();
  </script>
</body>
</html>`;

function getWhatsNewHtml(payload, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const lang = opts.lang || 'en-US';
  const content = payload && typeof payload === 'object' ? payload : {};
  const version = escapeHtml(content.version || '');
  const translate = (key, params) => {
    try {
      return i18n.t(key, lang, params);
    } catch (e) {
      return key;
    }
  };
  const logo = getLogoDataUrl();
  const heading = escapeHtml(translate('whats_new_heading', { version: content.version || '' }));
  const html = content.html || `<p class="wn-empty">${escapeHtml(translate('whats_new_unavailable'))}</p>`;

  let page = PAGE_TEMPLATE;
  page = fill(page, '{{TOKENS}}', toCssRootBlock());
  page = fill(page, '{{TITLE}}', escapeHtml(translate('whats_new_title') + ' — Napture'));
  page = fill(page, '{{LOGO}}', logo ? `<img class="wn-logo" src="${logo}" alt="">` : '');
  page = fill(page, '{{VERSION}}', version);
  page = fill(page, '{{CLOSE}}', escapeHtml(translate('whats_new_close')));
  page = fill(page, '{{KICKER}}', escapeHtml(translate('whats_new_title')));
  page = fill(page, '{{HEADING}}', heading);
  page = fill(page, '{{SUBTITLE}}', escapeHtml(translate('whats_new_subtitle')));
  page = fill(page, '{{CONTENT}}', html);
  page = fill(page, '{{GOT_IT}}', escapeHtml(translate('whats_new_got_it')));
  return page;
}

module.exports = { getWhatsNewHtml };
