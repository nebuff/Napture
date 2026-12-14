// Napture Downloads Suite - Full Screen Downloads UI matching Napture Design System
// Manages download item cards, active progress indicators, and system shell actions
const elements = require('./src/components/elements');

let getSetting, i18n;
if (typeof require !== 'undefined') {
  try {
    const hist = require('./db/history');
    getSetting = hist.getSetting;
  } catch (e) {}
  try {
    i18n = require('./i18n');
  } catch (e) {}
}

// The single global design system (napture/styles/design-system.css). The
// shared-ui module owns the cache; keep the local name for the template sites.
function getDesignSystemCss() {
  try {
    return require('./src/components/shared-ui').getSharedThemeCss();
  } catch (e) {
    return '';
  }
}

// Scroll edge fades for the .nb-scroll regions on this page.
function getScrollMaskScript() {
  try {
    return require('./src/components/shared-ui').getSharedScrollMaskScript();
  } catch (e) {
    return '';
  }
}

// Applies the window's dynamic-background tone to this system page.
function getSystemPageThemeScript() {
  try {
    return require('./src/components/shared-ui').getSystemPageThemeScript();
  } catch (e) {
    return '';
  }
}

// Alpha-safe backdrop blur for menus on transparent material.
function getAlphaSafeBlurScript() {
  try {
    return require('./src/components/shared-ui').getAlphaSafeBlurScript();
  } catch (e) {
    return '';
  }
}

const { cspMeta, napturePageCsp } = require('./internal-page-csp');

function buildDownloadsPage() {
  const lang = (typeof getSetting === 'function' ? getSetting('language', 'en-US') : 'en-US') || 'en-US';
  const t = (k) => (i18n ? i18n.t(k, lang) : k);

  const downloadsSidebar = elements.sidebar({
    title: t('sec_downloads'),
    icon: 'downloads',
    ariaLabel: t('sec_downloads'),
    items: [
      { label: t('downloads_all'), icon: 'downloads', active: true, id: 'nav-all', attrs: { 'data-filter': 'all' }, badge: { text: '0', id: 'badge-all' } },
      { label: t('downloads_in_progress'), icon: 'history', id: 'nav-active', attrs: { 'data-filter': 'active' }, badge: { text: '0', id: 'badge-active' } },
      { label: t('downloads_completed'), icon: 'check', id: 'nav-completed', attrs: { 'data-filter': 'completed' }, badge: { text: '0', id: 'badge-completed' } },
      { label: t('downloads_cancelled'), icon: 'x', id: 'nav-cancelled', attrs: { 'data-filter': 'cancelled' } },
      { label: t('open_downloads_folder'), icon: 'folder', id: 'btn-open-folder' },
      { label: t('clear_browsing_data'), icon: 'clear', id: 'btn-clear-completed' }
    ],
    footer: t('downloads_local_note')
  });

  return `<!DOCTYPE html>
<html lang="${lang}" data-nb-surface="page">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${cspMeta(napturePageCsp())}
  <title>${t('downloads_page_title')}</title>
  ${i18n && i18n.clientLocaleScript ? i18n.clientLocaleScript(lang) : ''}
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
    /* Tokens, reset and component library: napture/styles/design-system.css */
    ${getDesignSystemCss()}

    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-track { background: var(--nb-bg-app); }
    ::-webkit-scrollbar-thumb { background: var(--nb-border-strong); border-radius: var(--nb-radius-full); }
    ::-webkit-scrollbar-thumb:hover { background: var(--nb-accent); }

    /* Chrome, the context menus and these pages share the Outfit face. */
    body {
      --nb-font-sans: 'Outfit', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      height: 100vh;
      overflow: hidden;
      user-select: none;
    }

    /* Sticky search header. The input itself is the shared .nb-input-group. */
    .top-bar {
      height: 61px;
      background-color: var(--nb-bg-app);
      border-bottom: 1px solid var(--nb-border-subtle);
      display: flex;
      align-items: center;
      padding: 0 var(--nb-space-10);
      flex-shrink: 0;
    }

    .search-field {
      width: 100%;
      max-width: 460px;
    }

    .view-tabs-header {
      margin-bottom: var(--nb-space-6);
    }

    /* Batch bar: a shared card with shared buttons. */
    .batch-bar {
      display: none;
      flex-direction: row;
      align-items: center;
      justify-content: space-between;
      padding: var(--nb-space-4) var(--nb-space-5);
      margin-bottom: var(--nb-space-6);
      border-color: var(--nb-border-focus);
      box-shadow: var(--nb-shadow-md);
    }

    .batch-bar.active { display: flex; }

    .batch-info {
      display: flex;
      align-items: center;
      gap: var(--nb-space-4);
      font-weight: var(--nb-weight-medium);
    }

    .batch-actions {
      display: flex;
      align-items: center;
      gap: var(--nb-space-3);
    }

    /* Groups use .nb-section + .nb-card--list; rows use .nb-list-item. */
    .group-section {
      margin-bottom: var(--nb-space-8);
      animation: nb-fade-in var(--nb-duration-moderate) ease both;
    }

    .group-section .nb-card {
      overflow: visible;
    }

    /* Date/type headings are list labels, not page section headings. */
    .group-section .nb-section__header {
      margin-bottom: var(--nb-space-4);
    }

    .group-section .nb-section__title {
      margin: 0;
      font-size: var(--nb-text-base);
      font-weight: var(--nb-weight-semibold);
      color: var(--nb-text-secondary);
    }

    .row-check {
      flex: none;
    }

    .download-row,
    .history-row {
      /* The progress line is anchored to its own row, not to the card. */
      position: relative;
      gap: var(--nb-space-5);
      padding: var(--nb-space-4) var(--nb-space-5);
      color: var(--nb-text-primary);
      cursor: default;
    }

    /* A finished file can be dragged out of the page. */
    .download-row[draggable="true"] {
      cursor: grab;
    }

    .download-row[draggable="true"]:active {
      cursor: grabbing;
    }

    .download-row:hover,
    .history-row:hover {
      transform: none;
      background-color: var(--nb-bg-hover);
    }

    .download-row.is-active,
    .history-row.is-active {
      background-color: var(--nb-bg-selected);
    }

    .download-row.popover-open,
    .history-row.popover-open {
      z-index: 100;
    }

    .time-cell {
      width: 70px;
      font-size: var(--nb-text-xs);
      color: var(--nb-text-muted);
      flex-shrink: 0;
    }

    .favicon-cell {
      border-radius: var(--nb-radius-sm);
      background-color: var(--nb-bg-input);
      color: var(--nb-text-secondary);
      overflow: hidden;
    }

    .favicon-cell img {
      width: 100%;
      height: 100%;
      object-fit: contain;
    }

    .info-cell {
      gap: var(--nb-space-1);
      min-width: 0;
      cursor: pointer;
    }

    .info-cell:hover .row-title {
      color: var(--nb-accent);
    }

    .row-title {
      max-width: 100%;
    }

    .row-domain {
      max-width: 100%;
      font-size: var(--nb-text-sm);
    }

    .row-progress-line {
      position: absolute;
      bottom: 0;
      left: 0;
      height: 2px;
      background-color: var(--nb-accent);
      border-radius: var(--nb-radius-full);
    }

    .actions-cell {
      position: relative;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      gap: var(--nb-space-2);
    }

    /* Row actions menu: shared .nb-menu, positioned per row. */
    .row-menu {
      position: absolute;
      right: 0;
      top: calc(100% + var(--nb-space-2));
      z-index: 1000;
      display: none;
      width: 215px;
      flex-direction: column;
    }

    .row-menu.active {
      display: flex;
      animation: nb-pop-in var(--nb-duration-fast) var(--nb-ease-out);
    }


    /* Shared .nb-empty markup; this class only owns the list's hidden state. */
    .empty-state { display: none; }
    .empty-state.active { display: flex; }

    #toast-bar {
      position: fixed;
      bottom: var(--nb-space-7);
      right: var(--nb-space-7);
      background-color: var(--nb-bg-glass-solid);
      border: 1px solid var(--nb-border);
      border-radius: var(--nb-radius-lg);
      color: var(--nb-text-primary);
      padding: var(--nb-space-4) var(--nb-space-7);
      font-weight: var(--nb-weight-medium);
      font-size: var(--nb-text-base);
      display: none;
      z-index: var(--nb-z-toast);
      box-shadow: var(--nb-shadow-popup);
    }

    .clear-option {
      display: flex;
      width: 100%;
      padding: var(--nb-space-3) 0;
    }
  </style>
</head>
<body>
  <div class="nb-app">
    <div class="nb-shell">
      ${downloadsSidebar}

      <main class="nb-main">
        <header class="top-bar">
          ${elements.searchField({ id: 'search-downloads', placeholder: t('search_downloads_placeholder'), className: 'search-field' })}
        </header>

        <div class="nb-page__scroll nb-scroll" id="viewport">
          <div class="nb-content">

            <!-- View Mode Tabs -->
            <div class="view-tabs-header">
              <div class="nb-tabs" role="tablist" aria-label="${t('sec_downloads')}">
                <button class="nb-tab is-active" id="tab-by-date" role="tab" aria-selected="true">${t('view_by_date')}</button>
                <button class="nb-tab" id="tab-by-group" role="tab" aria-selected="false">${t('view_by_type')}</button>
              </div>
            </div>

            <!-- Batch Bar -->
            <div class="nb-card batch-bar" id="batch-bar">
              <div class="batch-info">
                <span id="selected-count">${t('items_selected', { count: 0 })}</span>
              </div>
              <div class="batch-actions">
                ${elements.button({ label: t('cancel'), variant: 'secondary', size: 'sm', id: 'btn-deselect' })}
                ${elements.button({ label: t('delete_selected'), variant: 'danger', size: 'sm', id: 'btn-delete-selected' })}
              </div>
            </div>

            <!-- Dynamic Downloads Content Container -->
            <div id="downloads-content">
              <!-- Populated by JS -->
            </div>

            <!-- Empty State -->
            ${elements.emptyState({ id: 'empty-state', className: 'empty-state', icon: 'downloads', title: t('no_downloads_title'), description: t('no_downloads_desc') })}

          </div>
        </div>
      </main>
    </div>
  </div>

  <!-- Toast Notification -->
  <div id="toast-bar">${t('downloads_updated')}</div>

  <!-- Clear Browsing Data Modal -->
  <div class="nb-modal" id="modal-clear" style="display: none;">
    <div class="nb-modal__dialog" role="dialog" aria-modal="true" aria-labelledby="clear-modal-title">
      <div class="nb-modal__header">
        <div>
          <h3 class="nb-modal__title" id="clear-modal-title">${t('clear_browsing_data')}</h3>
          <p class="nb-modal__desc">${t('clear_browsing_desc')}</p>
        </div>
      </div>

      <div class="nb-modal__body">
        <label class="nb-checkbox clear-option">
          <input type="checkbox" id="chk-history">
          <span>${t('clear_history_option')}</span>
        </label>
        <label class="nb-checkbox clear-option">
          <input type="checkbox" id="chk-cookies">
          <span>${t('clear_cookies_option')}</span>
        </label>
        <label class="nb-checkbox clear-option">
          <input type="checkbox" id="chk-cache">
          <span>${t('clear_cache_option')}</span>
        </label>
        <label class="nb-checkbox clear-option">
          <input type="checkbox" id="chk-downloads" checked>
          <span>${t('clear_downloads_option')}</span>
        </label>
      </div>

      <div class="nb-modal__footer">
        ${elements.button({ label: t('cancel'), variant: 'secondary', id: 'btn-close-modal' })}
        ${elements.button({ label: t('clear_data_btn'), variant: 'danger', id: 'btn-confirm-clear' })}
      </div>
    </div>
  </div>

  <script src="napture://pages/downloads-page.js"></script>
  <script src="napture://pages/shared-ui.js"></script>
</body>
</html>`;
}

module.exports = {
  buildDownloadsPage
};
