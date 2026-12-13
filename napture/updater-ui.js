const { cspMeta, filePageCsp } = require('./internal-page-csp');
const fs = require('fs');
const path = require('path');
const { toCssRootBlock } = require('./styles/design-tokens');

const FALLBACK_HTML = `<!DOCTYPE html>
<html lang="en" data-nb-surface="chrome">
<head>
  <meta charset="UTF-8">
  <title>Napture updating</title>
  <style>
    {{TOKENS}}
    * { box-sizing: border-box; }
    html, body { margin: 0; height: 100%; }
    body {
      padding: 10px;
      background: transparent;
      color: var(--nb-text-primary);
      font-family: var(--nb-font-sans);
      user-select: none;
      overflow: hidden;
      -webkit-app-region: drag;
    }
    .updater-shell {
      height: 100%;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      background: linear-gradient(180deg, var(--nb-bg-panel-solid) 0%, var(--nb-bg-app) 100%);
      border: 1px solid var(--nb-border);
      border-radius: var(--nb-radius-3xl);
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.45);
    }
    .updater-header {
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
    .updater-body {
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
      transition: width 200ms ease;
    }
    .metrics-row {
      display: flex;
      justify-content: space-between;
      gap: 16px;
      margin-top: 10px;
      font-size: 10px;
      color: var(--nb-text-muted);
    }
    .actions-row {
      display: flex;
      justify-content: flex-end;
      margin-top: 10px;
    }
    .actions-row:has(.cancel-btn[hidden]) { display: none; }
    .cancel-btn {
      flex: none;
      appearance: none;
      -webkit-appearance: none;
      padding: 4px 10px;
      border: 1px solid var(--nb-border);
      border-radius: 9999px;
      background: var(--nb-bg-input-soft);
      color: var(--nb-text-secondary);
      font-family: inherit;
      font-size: 10px;
      font-weight: 600;
      cursor: pointer;
      -webkit-app-region: no-drag;
    }
    .cancel-btn:hover:not(:disabled) { background: var(--nb-bg-hover); color: var(--nb-text-primary); }
    .cancel-btn:disabled { opacity: 0.55; cursor: default; }
  </style>
</head>
<body>
  <div class="updater-shell" id="updater-shell">
    <header class="updater-header">
      {{LOGO_PLACEHOLDER}}
      <span class="brand-title">Napture</span>
      {{VERSION_PLACEHOLDER}}
    </header>
    <main class="updater-body">
      <div class="status-title" id="status-title">Preparing update</div>
      <div class="status-subtitle" id="status-subtitle">Getting the update package ready...</div>
      <div class="progress-track"><div class="progress-fill" id="progress-bar"></div></div>
      <div class="metrics-row"><span id="speed-val">Starting...</span><span id="time-val"></span></div>
      <div class="actions-row"><button type="button" class="cancel-btn" id="cancel-btn">Cancel</button></div>
    </main>
  </div>
  <script src="updater-fallback-page.js"></script>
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

function getUpdaterHtml(logoBase64, version, lang = 'en-US') {
  let html = FALLBACK_HTML;
  try {
    const templatePath = path.join(__dirname, 'updater-ui.html');
    if (fs.existsSync(templatePath)) {
      html = fs.readFileSync(templatePath, 'utf8');
    }
  } catch (e) {
    console.error('Failed to read updater-ui.html for updater:', e);
  }

  const logoHtml = logoBase64
    ? `<img src="data:image/png;base64,${logoBase64}" class="brand-logo" alt="Napture Logo" onerror="this.style.display='none'">`
    : '';

  // The document is written to userData, away from styles/, so tokens are
  // inlined; design-tokens.js keeps them in sync with design-system.css.
  let localeScript = '';
  try {
    localeScript = require('./i18n').clientLocaleTag();
  } catch (e) {
    localeScript = '';
  }

  return html
    .replace('{{TOKENS}}', toCssRootBlock())
    .replace('{{LOCALE_SCRIPT}}', localeScript)
    .replace('{{LOGO_PLACEHOLDER}}', logoHtml)
    .replace('{{VERSION_PLACEHOLDER}}', buildVersionChip(version));
}

module.exports = { getUpdaterHtml };
