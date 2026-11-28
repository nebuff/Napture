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
    .brand-text { display: flex; flex-direction: column; gap: 1px; }
    .brand-title { font-size: 14px; font-weight: 600; line-height: 1.2; }
    .brand-author { font-size: 10px; font-weight: 500; color: var(--nb-text-muted); }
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
    .updater-footer {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 10px 20px 12px;
      border-top: 1px solid var(--nb-border-subtle);
      font-size: 10px;
      color: var(--nb-text-muted);
    }
    .footer-text { flex: 1; min-width: 0; }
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
    .status-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--nb-success); flex: none; }
  </style>
</head>
<body>
  <div class="updater-shell" id="updater-shell">
    <header class="updater-header">
      {{LOGO_PLACEHOLDER}}
      <div class="brand-text">
        <span class="brand-title">Napture</span>
        <span class="brand-author">By nebuff</span>
      </div>
      {{VERSION_PLACEHOLDER}}
    </header>
    <main class="updater-body">
      <div class="status-title" id="status-title">Preparing update</div>
      <div class="status-subtitle" id="status-subtitle">Getting the update package ready...</div>
      <div class="progress-track"><div class="progress-fill" id="progress-bar"></div></div>
      <div class="metrics-row"><span id="speed-val">Starting...</span><span id="time-val"></span></div>
    </main>
    <footer class="updater-footer">
      <span class="status-dot"></span>
      <span class="footer-text" id="footnote">Bookmarks, history and settings stay untouched.</span>
      <button type="button" class="cancel-btn" id="cancel-btn">Cancel</button>
    </footer>
  </div>
  <script>
    const shell = document.getElementById('updater-shell');
    const pb = document.getElementById('progress-bar');
    const st = document.getElementById('status-title');
    const ss = document.getElementById('status-subtitle');
    const speed = document.getElementById('speed-val');
    const time = document.getElementById('time-val');
    const footnote = document.getElementById('footnote');
    const cancelBtn = document.getElementById('cancel-btn');
    function fmtSpeed(bps) {
      const v = Number(bps) || 0;
      if (v >= 1024 * 1024) return (v / (1024 * 1024)).toFixed(1) + ' MB/s';
      if (v >= 1024) return Math.round(v / 1024) + ' KB/s';
      return Math.max(0, Math.round(v)) + ' B/s';
    }
    function fmtBytes(bytes) {
      const value = Number(bytes) || 0;
      if (value >= 1024 * 1024 * 1024) return (value / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
      if (value >= 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + ' MB';
      if (value >= 1024) return Math.round(value / 1024) + ' KB';
      return Math.round(value) + ' B';
    }
    function fmtTime(sec) {
      if (sec === undefined || sec === null || !isFinite(Number(sec)) || sec < 0) return 'Estimating time...';
      const total = Math.round(Number(sec));
      if (total === 0) return 'Almost done';
      if (total < 60) return '~' + total + 's left';
      return '~' + Math.floor(total / 60) + 'm ' + (total % 60) + 's left';
    }
    if (window.naptureAPI && window.naptureAPI.onUpdateDownloadProgress) {
      window.naptureAPI.onUpdateDownloadProgress((data) => {
        if (!data) return;
        if (data.isExtracting) {
          const text = data.status || 'Applying the update...';
          shell.classList.remove('is-error');
          if (cancelBtn) cancelBtn.style.display = 'none';
          st.textContent = /^restarting\b/i.test(text) ? 'Restarting Napture' : 'Installing update';
          ss.textContent = text;
          pb.style.width = '100%';
          speed.textContent = 'Finishing up';
          time.textContent = 'Please wait...';
          footnote.textContent = 'Napture reopens with the tabs you had open.';
          return;
        }
        const pct = Math.min(100, Math.max(0, Number(data.percent) || 0));
        const resumedFrom = Math.max(0, Number(data.resumedFromBytes) || 0);
        shell.classList.remove('is-error');
        if (cancelBtn) cancelBtn.style.display = '';
        pb.style.width = pct + '%';
        st.textContent = pct >= 100 ? 'Download complete' : (resumedFrom > 0 ? 'Resuming update' : 'Downloading update');
        ss.textContent = pct >= 100
          ? 'Applying the new version of Napture...'
          : (resumedFrom > 0
            ? 'Resuming from ' + fmtBytes(resumedFrom) + ' already downloaded.'
            : 'Downloading the Napture update package...');
        speed.textContent = pct >= 100 ? 'Download complete' : fmtSpeed(data.speedBps) + ' \\u00b7 ' + Math.round(pct) + '%';
        time.textContent = pct >= 100 ? 'Finishing up...' : fmtTime(data.remainingSeconds);
      });
    }
    if (window.naptureAPI && window.naptureAPI.onUpdateDownloadError) {
      window.naptureAPI.onUpdateDownloadError((data) => {
        shell.classList.add('is-error');
        if (cancelBtn) cancelBtn.style.display = 'none';
        st.textContent = 'Update failed';
        ss.textContent = (data && data.error) || 'An error occurred during the update.';
        pb.style.width = '100%';
        speed.textContent = 'Update stopped';
        time.textContent = 'Closing shortly...';
        footnote.textContent = 'You can close this window and try again.';
      });
    }
    if (cancelBtn) {
      if (!window.naptureAPI || !window.naptureAPI.cancelUpdate) {
        cancelBtn.style.display = 'none';
      } else {
        cancelBtn.addEventListener('click', () => {
          cancelBtn.disabled = true;
          cancelBtn.textContent = 'Cancelling...';
          window.naptureAPI.cancelUpdate().then((res) => {
            if (!res || !res.cancelled) cancelBtn.style.display = 'none';
          }).catch(() => {
            cancelBtn.disabled = false;
            cancelBtn.textContent = 'Cancel';
          });
        });
      }
    }
    if (window.naptureAPI && window.naptureAPI.onUpdateDownloadCancelled) {
      window.naptureAPI.onUpdateDownloadCancelled(() => {
        if (cancelBtn) { cancelBtn.style.display = 'none'; cancelBtn.disabled = true; }
        st.textContent = 'Update cancelled';
        ss.textContent = 'Nothing was changed. Your download will resume when you try again.';
        pb.style.width = '0%';
        speed.textContent = '';
        time.textContent = 'Closing...';
      });
    }
  </script>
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

function getUpdaterHtml(logoBase64, version) {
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
  return html
    .replace('{{TOKENS}}', toCssRootBlock())
    .replace('{{LOGO_PLACEHOLDER}}', logoHtml)
    .replace('{{VERSION_PLACEHOLDER}}', buildVersionChip(version));
}

module.exports = { getUpdaterHtml };
