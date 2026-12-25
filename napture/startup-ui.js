const fs = require('fs');
const path = require('path');
const { toCssRootBlock } = require('./styles/design-tokens');
const sitePalette = require('./site-palette');

const FALLBACK_HTML = `<!DOCTYPE html>
<html lang="en" data-nb-surface="chrome">
<head>
  <meta charset="UTF-8">
  <title>Starting Napture</title>
  <style>
    {{TOKENS}}
    * { box-sizing: border-box; }
    html, body { margin: 0; height: 100%; }
    body {
      padding: 10px;
      background: transparent;
      color: var(--nb-text-primary);
      font-family: var(--nb-font-sans);
      overflow: hidden;
      -webkit-app-region: drag;
    }
    .startup-shell {
      position: relative;
      height: 100%;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      background: linear-gradient(180deg, var(--nb-bg-panel-solid) 0%, var(--nb-bg-app) 100%);
      border: 1px solid var(--nb-border);
      border-radius: var(--nb-radius-3xl);
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
    }
    html[data-nb-force-dark="true"] .startup-shell {
      isolation: isolate;
      background: #000000;
    }
    html[data-nb-force-dark="true"] .startup-shell::before {
      content: "";
      position: absolute;
      inset: 0;
      z-index: -1;
      border-radius: inherit;
      background-color: #ffffff;
      filter: invert(1) hue-rotate(180deg);
    }
    .startup-header {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 18px 20px 16px;
      border-bottom: 1px solid var(--nb-border-subtle);
    }
    .brand-logo { width: 30px; height: 30px; object-fit: contain; }
    .brand-title { font-size: 14px; font-weight: 600; line-height: 1.2; }
    .version-chip {
      margin-left: auto;
      padding: 3px 8px;
      border: 1px solid var(--nb-border);
      border-radius: 9999px;
      background: var(--nb-bg-input-soft);
      color: var(--nb-text-secondary);
      font-size: 10px;
      font-weight: 600;
      white-space: nowrap;
    }
    .startup-body {
      flex: 1;
      display: flex;
      flex-direction: column;
      justify-content: center;
      padding: 16px 20px;
    }
    .status-title { font-size: 16px; font-weight: 600; line-height: 1.25; }
    .status-subtitle {
      margin-top: 4px;
      min-height: 30px;
      font-size: 11.5px;
      line-height: 1.45;
      color: var(--nb-text-secondary);
    }
    .progress-track {
      height: 6px;
      margin-top: 14px;
      border-radius: 9999px;
      background: var(--nb-bg-input);
      overflow: hidden;
    }
    .progress-fill {
      height: 100%;
      width: 0;
      border-radius: inherit;
      background: linear-gradient(90deg, var(--nb-accent-hover), var(--nb-indigo-300));
    }
    .metrics-row {
      display: flex;
      justify-content: space-between;
      gap: 16px;
      margin-top: 10px;
      font-size: 10px;
      color: var(--nb-text-muted);
    }
    .startup-actions {
      display: flex;
      justify-content: flex-end;
      min-height: 28px;
      margin-top: 10px;
    }
    .startup-cancel {
      -webkit-app-region: no-drag;
      padding: 5px 14px;
      border-radius: 9999px;
      border: 1px solid var(--nb-border);
      background: var(--nb-bg-input);
      color: var(--nb-text-primary);
      font-family: var(--nb-font-sans);
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .startup-cancel:disabled { opacity: 0.6; cursor: default; }
  </style>
</head>
<body>
  <div class="startup-shell" id="startup-shell">
    <header class="startup-header">
      {{LOGO_PLACEHOLDER}}
      <span class="brand-title">Napture</span>
      {{VERSION_PLACEHOLDER}}
    </header>
    <main class="startup-body">
      <div class="status-title" id="status-title">Starting Napture</div>
      <div class="status-subtitle" id="status-subtitle">Getting your browser ready...</div>
      <div class="progress-track"><div class="progress-fill" id="progress-bar"></div></div>
      <div class="metrics-row"><span id="speed-val">Loading...</span><span id="time-val"></span></div>
      <div class="startup-actions">
        <button class="startup-cancel" id="startup-cancel" type="button" hidden>Cancel</button>
      </div>
    </main>
  </div>
  <script src="startup-page.js"></script>
</body>
</html>`;

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildVersionChip(version) {
  const clean = String(version || '').trim().replace(/^v/i, '');
  if (!clean) return '';
  return `<span class="version-chip">v${escapeHtml(clean)}</span>`;
}

function getStartupHtml(logoBase64, version, options) {
  let html = FALLBACK_HTML;
  try {
    const templatePath = path.join(__dirname, 'startup-ui.html');
    if (fs.existsSync(templatePath)) {
      html = fs.readFileSync(templatePath, 'utf8');
    }
  } catch (e) {
    console.error('Failed to read startup-ui.html for startup:', e);
  }

  const logoHtml = logoBase64
    ? `<img src="data:image/png;base64,${logoBase64}" class="brand-logo" alt="Napture Logo" onerror="this.style.display='none'">`
    : '';

  let localeScript = '';
  try {
    localeScript = require('./i18n').clientLocaleTag();
  } catch (e) {
    localeScript = '';
  }

  const source = options && typeof options === 'object' ? options : {};
  const forceDark = sitePalette.resolveForceDarkEnabled(source.forceDarkMode, source.systemDark);
  if (forceDark) {
    html = html.replace('<html lang="en" data-nb-surface="chrome">', '<html lang="en" data-nb-surface="chrome" data-nb-force-dark="true">');
  }

  return html
    .replace('{{TOKENS}}', toCssRootBlock())
    .replace('{{LOCALE_SCRIPT}}', localeScript)
    .replace('{{LOGO_PLACEHOLDER}}', logoHtml)
    .replace('{{VERSION_PLACEHOLDER}}', buildVersionChip(version));
}

module.exports = { getStartupHtml };
