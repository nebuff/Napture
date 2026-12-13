// The thank-you window shown when the tour is finished. It is the same
// transparent 460×296 shell as the updater and importer windows: the card is
// the only painted surface, and the page script owns the confetti and Done
// button. Kept separate from main.js so the HTML can be tested without
// launching Electron.

const { cspMeta, filePageCsp } = require('./internal-page-csp');
const { getSharedThemeCss } = require('./src/components/shared-ui');

function buildTourThanksPage(logoBase64) {
  const logo = logoBase64
    ? `<img src="data:image/png;base64,${logoBase64}" class="brand-logo" alt="Napture Logo">`
    : '';

  return `<!DOCTYPE html>
<html lang="en" data-nb-surface="chrome">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${cspMeta(filePageCsp())}
  <title>Thanks for installing Napture</title>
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

    .thanks-shell {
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

    #confetti {
      position: absolute;
      inset: 0;
      z-index: 2;
      width: 100%;
      height: 100%;
      pointer-events: none;
    }

    .thanks-header {
      position: relative;
      z-index: 3;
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

    .thanks-body {
      position: relative;
      z-index: 3;
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 6px 28px 10px;
      text-align: center;
    }

    .thanks-badge {
      display: grid;
      place-items: center;
      width: 38px;
      height: 38px;
      margin-bottom: 10px;
      border: 1px solid var(--nb-accent-ring);
      border-radius: var(--nb-radius-full);
      background: var(--nb-accent-soft);
      color: var(--nb-accent);
      box-shadow: 0 0 18px var(--nb-accent-glow);
    }

    .thanks-title {
      margin: 0;
      font-family: var(--nb-font-display);
      font-size: var(--nb-text-xl);
      font-weight: 600;
      line-height: 1.15;
      letter-spacing: var(--nb-tracking-tight);
      color: var(--nb-text-primary);
    }

    .thanks-subtitle {
      margin: 6px 0 0;
      font-size: var(--nb-text-sm);
      line-height: 1.45;
      color: var(--nb-text-secondary);
    }

    .thanks-actions {
      position: relative;
      z-index: 3;
      display: flex;
      justify-content: flex-end;
      padding: 0 var(--nb-space-8) 18px;
    }

    .thanks-actions .nb-btn {
      min-width: 88px;
      -webkit-app-region: no-drag;
    }
  </style>
</head>
<body>
  <div class="thanks-shell">
    <canvas id="confetti" aria-hidden="true"></canvas>

    <header class="thanks-header">
      ${logo}
      <span class="brand-title">Napture</span>
    </header>

    <main class="thanks-body">
      <div class="thanks-badge" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="20 6 9 17 4 12"></polyline>
        </svg>
      </div>
      <h1 class="thanks-title">Thanks for installing Napture</h1>
      <p class="thanks-subtitle">You're all set. Enjoy the browser.</p>
    </main>

    <footer class="thanks-actions">
      <button type="button" class="nb-btn nb-btn--primary" id="thanks-done">Done</button>
    </footer>
  </div>

  <script src="./tour-thanks-page.js"></script>
</body>
</html>`;
}

module.exports = { buildTourThanksPage };
