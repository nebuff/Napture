// Small "update available" popup shown after the background download finishes.
// The card is the only painted surface (the window is transparent), and the
// page only offers "Later" and "Restart and Update". Installing always waits
// for the user to press that button.

const { cspMeta, filePageCsp } = require('./internal-page-csp');
const { getSharedThemeCss } = require('./src/components/shared-ui');
const { clientLocaleTag } = require('./i18n');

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

function getUpdatePromptHtml(logoBase64, version) {
  const logo = logoBase64
    ? `<img src="data:image/png;base64,${logoBase64}" class="brand-logo" alt="Napture Logo">`
    : '';

  return `<!DOCTYPE html>
<html lang="en" data-nb-surface="chrome">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${cspMeta(filePageCsp())}
  <title>Update available</title>
  <style>
    /* Tokens and components: napture/styles/design-system.css */
    ${getSharedThemeCss()}

    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    html, body { margin: 0; height: 100%; }
    body {
      padding: 10px;
      background: transparent;
      color: var(--nb-text-primary);
      font-family: var(--nb-font-sans);
      user-select: none;
      overflow: hidden;
      -webkit-font-smoothing: antialiased;
      -webkit-app-region: drag;
    }

    .update-prompt-shell {
      position: relative;
      height: 100%;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      background:
        radial-gradient(130% 110% at 0% -30%, var(--nb-accent-soft) 0%, rgba(127, 140, 255, 0) 60%),
        linear-gradient(180deg, var(--nb-bg-panel-solid) 0%, var(--nb-bg-app) 100%);
      border: 1px solid var(--nb-border);
      border-radius: var(--nb-radius-3xl);
      box-shadow:
        0 10px 28px rgba(0, 0, 0, 0.45),
        inset 0 1px 0 rgba(255, 255, 255, 0.06);
    }

    .update-prompt-header {
      display: flex;
      align-items: center;
      gap: var(--nb-space-5);
      padding: 18px var(--nb-space-8) 14px;
      border-bottom: 1px solid var(--nb-border-subtle);
    }

    .brand-logo {
      width: 30px;
      height: 30px;
      flex: none;
      object-fit: contain;
      filter: drop-shadow(0 3px 8px var(--nb-accent-glow));
    }

    .brand-title {
      font-family: var(--nb-font-display);
      font-size: var(--nb-text-md);
      font-weight: 600;
      line-height: 1.2;
      letter-spacing: -0.01em;
      color: var(--nb-text-primary);
    }

    .version-chip {
      margin-left: auto;
      padding: 3px 8px;
      border: 1px solid var(--nb-border);
      border-radius: var(--nb-radius-full);
      background: var(--nb-bg-input-soft);
      color: var(--nb-text-secondary);
      font-size: var(--nb-text-2xs);
      font-weight: 600;
      letter-spacing: 0.02em;
      white-space: nowrap;
    }

    .update-prompt-body {
      flex: 1;
      display: flex;
      flex-direction: column;
      justify-content: center;
      padding: 14px var(--nb-space-8);
    }

    .update-prompt-title {
      margin: 0;
      font-family: var(--nb-font-display);
      font-size: var(--nb-text-xl);
      font-weight: 600;
      line-height: 1.2;
      letter-spacing: var(--nb-tracking-tight);
      color: var(--nb-text-primary);
    }

    .update-prompt-subtitle {
      margin: 6px 0 0;
      font-size: var(--nb-text-sm);
      line-height: 1.45;
      color: var(--nb-text-secondary);
    }

    .update-prompt-error {
      margin: 8px 0 0;
      font-size: 11px;
      line-height: 1.4;
      color: var(--nb-danger);
    }

    .update-prompt-error[hidden] { display: none; }

    .update-prompt-actions {
      display: flex;
      justify-content: flex-end;
      gap: 8px;
      padding: 0 var(--nb-space-8) 18px;
    }

    .update-prompt-actions .nb-btn {
      min-width: 88px;
      -webkit-app-region: no-drag;
    }

    .update-prompt-actions .nb-btn:disabled {
      opacity: 0.55;
      cursor: default;
    }
  </style>
  ${clientLocaleTag()}
</head>
<body>
  <div class="update-prompt-shell">
    <header class="update-prompt-header">
      ${logo}
      <span class="brand-title">Napture</span>
      ${buildVersionChip(version)}
    </header>

    <main class="update-prompt-body">
      <h1 class="update-prompt-title" id="prompt-title">Update available</h1>
      <p class="update-prompt-subtitle" id="prompt-subtitle">A new version of Napture has been downloaded. Restart Napture to install it.</p>
      <p class="update-prompt-error" id="prompt-error" hidden></p>
    </main>

    <footer class="update-prompt-actions">
      <button type="button" class="nb-btn" id="update-later-btn">Later</button>
      <button type="button" class="nb-btn nb-btn--primary" id="update-install-btn">Restart and Update</button>
    </footer>
  </div>

  <script src="update-prompt-page.js"></script>
</body>
</html>`;
}

module.exports = { getUpdatePromptHtml };
