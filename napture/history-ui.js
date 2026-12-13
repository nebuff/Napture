// Napture History Suite - Full Screen History UI matching Napture Design System
// Full page history manager, timeline rendering, search filtering, and history cleanup
const elements = require('./src/components/elements');

let fs, path, searchHistory, deleteHistoryItem, deleteHistoryItems, clearAllHistory, getSetting, i18n;
if (typeof require !== 'undefined') {
  const hist = require('./db/history');
  searchHistory = hist.searchHistory;
  deleteHistoryItem = hist.deleteHistoryItem;
  deleteHistoryItems = hist.deleteHistoryItems;
  clearAllHistory = hist.clearAllHistory;
  getSetting = hist.getSetting;
  i18n = require('./i18n');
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

function buildHistoryPage() {
  const lang = (typeof getSetting === 'function' ? getSetting('language', 'en-US') : 'en-US') || 'en-US';
  const t = (k) => (i18n ? i18n.t(k, lang) : k);

  const historySidebar = elements.sidebar({
    title: t('history_title'),
    icon: 'history',
    ariaLabel: t('history_title'),
    items: [
      { label: t('history_title'), icon: 'history', active: true, id: 'nav-history' },
      { label: t('clear_browsing_data'), icon: 'clear', id: 'btn-open-clear' }
    ],
    footer: t('history_local_note')
  });

  return `<!DOCTYPE html>
<html lang="${lang}" data-nb-surface="page">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${cspMeta(napturePageCsp())}
  <title>${t('history_title')}</title>
  ${i18n && i18n.clientLocaleScript ? i18n.clientLocaleScript(lang) : ''}
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Outfit:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
    /* Tokens, reset and component library: napture/styles/design-system.css */
    ${getDesignSystemCss()}

    * { box-sizing: border-box; margin: 0; padding: 0; }
    
    ::-webkit-scrollbar { width: 6px; height: 6px; }
    ::-webkit-scrollbar-track { background: var(--bg-app); }
    ::-webkit-scrollbar-thumb { background: #2E2F3E; border-radius: 4px; }
    ::-webkit-scrollbar-thumb:hover { background: var(--accent); }

    body {
      background-color: var(--bg-app);
      color: var(--text-primary);
      font-family: var(--font-main);
      font-size: 13px;
      line-height: 1.5;
      display: flex;
      height: 100vh;
      overflow: hidden;
      user-select: none;
      -webkit-font-smoothing: antialiased;
    }

    /* The sidebar shell, rows and badges come from the design system:
       napture/src/components/elements.js renders them. */

    /* Main Content Area */
    .main-area {
      flex-grow: 1;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }

    /* Sticky Search Bar Header */
    .top-bar {
      height: 61px;
      background-color: var(--bg-app);
      border-bottom: 1px solid var(--border-color);
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 0 36px;
      flex-shrink: 0;
    }

    .search-input-wrapper {
      position: relative;
      width: 100%;
      max-width: 460px;
    }

    input[type="text"].search-input, .search-input {
      width: 100%;
      background-color: var(--bg-input);
      border: 1px solid var(--border-color);
      border-radius: 10px;
      color: var(--text-primary);
      padding: 8px 12px 8px 36px !important;
      font-family: inherit;
      font-size: 13px;
      outline: none;
      transition: border-color 0.2s ease, box-shadow 0.2s ease;
    }

    input[type="text"].search-input:focus {
      border-color: var(--border-focus);
      box-shadow: 0 0 0 2px rgba(127, 140, 255, 0.15);
    }

    .search-icon {
      position: absolute;
      left: 12px;
      top: 50%;
      transform: translateY(-50%);
      color: var(--text-secondary);
      width: 15px;
      height: 15px;
      pointer-events: none;
    }

    /* Content Viewport */
    .content-viewport {
      flex-grow: 1;
      overflow-y: auto;
      padding: 28px 40px;
    }

    .history-container {
      max-width: 840px;
      margin: 0 auto;
      padding-bottom: 60px;
    }

    /* View mode tabs use the design system's .nb-tabs / .nb-tab. Only the
       spacing above the list belongs to this page. */
    .view-tabs-header {
      margin-bottom: 20px;
    }

    /* Batch Selection Bar */
    @keyframes batchBarSlideIn {
      from {
        opacity: 0;
        transform: translateY(-6px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    .batch-bar {
      display: none;
      align-items: center;
      justify-content: space-between;
      background-color: var(--bg-card);
      border: 1px solid var(--border-focus);
      border-radius: 10px;
      padding: 10px 18px;
      margin-bottom: 20px;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2);
    }

    .batch-bar.active {
      display: flex;
      animation: batchBarSlideIn 0.22s cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }

    .batch-info {
      display: flex;
      align-items: center;
      gap: 12px;
      font-weight: 500;
    }

    .batch-actions {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    /* Group Section */
    @keyframes contentFadeIn {
      from {
        opacity: 0;
        transform: translateY(5px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    .group-section {
      margin-bottom: 28px;
      animation: contentFadeIn 0.22s cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }

    .group-title {
      font-size: 13px;
      font-weight: 600;
      color: var(--text-secondary);
      margin-bottom: 10px;
      letter-spacing: -0.1px;
    }

    /* Flat Card Group */
    .card-group {
      background-color: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: 12px;
      transition: border-color 0.2s ease, box-shadow 0.2s ease;
    }

    /* History Entry Row */
    .history-row {
      display: flex;
      align-items: center;
      padding: 12px 18px;
      border-bottom: 1px solid var(--border-color);
      gap: 16px;
      transition: background-color 0.18s ease;
      position: relative;
      /* Long history lists can start with rows outside the viewport. Skip their
         layout/paint until they scroll in. 28px content + 24px padding + 1px
         border matches the measured 53px row height. */
      content-visibility: auto;
      contain-intrinsic-size: auto 28px;
    }

    .history-row:first-child {
      border-top-left-radius: 12px;
      border-top-right-radius: 12px;
    }

    .history-row:last-child {
      border-bottom: none;
      border-bottom-left-radius: 12px;
      border-bottom-right-radius: 12px;
    }

    .history-row.popover-open {
      z-index: 100;
      /* This row's action menu overflows the row, so it must not be clipped by
         the content-visibility containment while open. */
      content-visibility: visible;
    }

    .history-row:hover {
      background-color: var(--bg-hover);
    }

    .history-row.selected {
      background-color: var(--bg-active);
    }

    /* Custom Checkbox */
    .checkbox-cell {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 18px;
      height: 18px;
      flex-shrink: 0;
    }

    .checkbox-cell input[type="checkbox"] {
      width: 16px;
      height: 16px;
      accent-color: var(--accent);
      cursor: pointer;
    }

    .time-cell {
      width: 70px;
      font-size: 11.5px;
      color: var(--text-muted);
      flex-shrink: 0;
    }

    .favicon-cell {
      width: 20px;
      height: 20px;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      border-radius: 4px;
      background-color: var(--bg-input);
      overflow: hidden;
      transition: transform 0.15s ease;
    }

    .history-row:hover .favicon-cell {
      transform: scale(1.05);
    }

    .favicon-cell img {
      width: 100%;
      height: 100%;
      object-fit: contain;
    }

    .info-cell {
      flex: 1;
      display: flex;
      align-items: center;
      gap: 12px;
      min-width: 0;
      cursor: pointer;
    }

    .row-title {
      font-size: 13px;
      font-weight: 500;
      color: var(--text-primary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 480px;
      transition: color 0.15s ease;
    }

    .row-title:hover {
      color: var(--accent);
      text-decoration: underline;
    }

    .row-domain {
      font-size: 12px;
      color: var(--text-muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    /* Actions Menu Button */
    .actions-cell {
      position: relative;
      flex-shrink: 0;
    }

    .icon-btn {
      background: transparent;
      border: none;
      color: var(--text-secondary);
      width: 28px;
      height: 28px;
      border-radius: 6px;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background-color var(--nb-duration-fast) ease,
        color var(--nb-duration-fast) ease;
    }

    .icon-btn:hover {
      background-color: var(--bg-hover);
      color: var(--text-primary);
    }

    /* Popover Menu */
    .popover-menu {
      position: absolute;
      right: 0;
      top: calc(100% + 4px);
      background: var(--nb-popup-glass, var(--nb-popup-bg));
      border: 1px solid var(--nb-popup-border);
      border-radius: var(--nb-radius-lg);
      padding: var(--nb-space-3);
      box-shadow: var(--nb-popup-shadow);
      backdrop-filter: blur(20px) saturate(150%);
      -webkit-backdrop-filter: blur(20px) saturate(150%);
      z-index: 1000;
      display: none;
      min-width: 190px;
      flex-direction: column;
      gap: var(--nb-space-1);
    }

    html.nb-alpha-blur .popover-menu {
      backdrop-filter: url(#nb-alpha-safe-blur) saturate(150%);
      -webkit-backdrop-filter: url(#nb-alpha-safe-blur) saturate(150%);
    }

    .popover-menu.active {
      display: flex;
      animation: nb-pop-in var(--nb-duration-fast) var(--nb-ease-out);
    }

    .popover-item {
      background: transparent;
      border: none;
      color: var(--nb-popup-text);
      font-family: inherit;
      font-size: var(--nb-text-base);
      font-weight: var(--nb-weight-medium);
      height: var(--nb-control-sm);
      padding: 0 var(--nb-space-5);
      border-radius: var(--nb-radius-sm);
      text-align: left;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: var(--nb-space-5);
      transition: background-color var(--nb-duration-fast) ease,
        color var(--nb-duration-fast) ease;
    }

    .popover-item svg {
      color: var(--nb-popup-icon);
      flex-shrink: 0;
    }

    .popover-item:hover {
      background-color: var(--nb-popup-hover);
      color: var(--nb-popup-text);
    }

    .popover-item:hover svg {
      color: var(--nb-popup-accent);
    }

    .popover-item.danger {
      color: var(--nb-danger);
    }

    .popover-item.danger:hover {
      background-color: var(--nb-popup-hover);
      color: var(--nb-danger);
    }

    /* Actions use the design system's .nb-btn component. */

    /* Empty State */
    .empty-state {
      display: none;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 60px 20px;
      text-align: center;
      color: var(--text-muted);
    }

    .empty-state.active {
      display: flex;
      animation: contentFadeIn 0.25s cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }

    .empty-icon {
      width: 48px;
      height: 48px;
      margin-bottom: 16px;
      color: var(--text-muted);
      opacity: 0.6;
    }

    .empty-title {
      font-size: 16px;
      font-weight: 600;
      color: var(--text-secondary);
      margin-bottom: 6px;
    }

    /* Flat Toast Notification */
    @keyframes toastSlideIn {
      from {
        opacity: 0;
        transform: translateY(8px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    #toast-bar {
      position: fixed;
      bottom: 24px;
      right: 24px;
      background-color: var(--bg-card);
      border: 1px solid var(--border-focus);
      border-radius: 10px;
      color: var(--text-primary);
      padding: 12px 20px;
      font-weight: 500;
      font-size: 13px;
      display: none;
      z-index: 1000;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25);
      animation: toastSlideIn 0.22s cubic-bezier(0.16, 1, 0.3, 1) forwards;
      transition: opacity 0.2s ease, transform 0.2s ease;
    }

    /* Clear Browsing Data Modal */
    .modal-overlay {
      position: fixed;
      top: 0; left: 0; right: 0; bottom: 0;
      background: rgba(10, 11, 14, 0.85);
      display: none;
      align-items: center;
      justify-content: center;
      z-index: 2000;
      backdrop-filter: blur(4px);
    }

    @keyframes modalFadeIn {
      from {
        opacity: 0;
        transform: scale(0.96) translateY(4px);
      }
      to {
        opacity: 1;
        transform: scale(1) translateY(0);
      }
    }

    .modal-box {
      background-color: var(--bg-card);
      border: 1px solid var(--border-color);
      border-radius: 16px;
      width: 100%;
      max-width: 460px;
      padding: 24px;
      animation: modalFadeIn 0.2s cubic-bezier(0.16, 1, 0.3, 1) forwards;
    }

    .modal-title {
      font-size: 16px;
      font-weight: 600;
      margin-bottom: 12px;
    }

    .modal-desc {
      font-size: 13px;
      color: var(--text-secondary);
      margin-bottom: 20px;
    }

    .checkbox-row {
      display: flex;
      align-items: center;
      gap: 12px;
      margin-bottom: 12px;
      cursor: pointer;
      transition: color 0.15s ease;
    }

    .checkbox-row:hover {
      color: var(--accent);
    }

    .checkbox-row input[type="checkbox"] {
      width: 16px;
      height: 16px;
      accent-color: var(--accent);
      cursor: pointer;
    }

    .modal-actions {
      display: flex;
      justify-content: flex-end;
      gap: 12px;
      margin-top: 24px;
    }
  </style>
</head>
<body>

  <!-- Left Sidebar -->
  ${historySidebar}

  <!-- Main Area -->
  <main class="main-area">
    <div class="top-bar">
      <div class="search-input-wrapper">
        <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <circle cx="11" cy="11" r="8"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
        <input type="text" class="search-input" id="search-history" placeholder="${t('search_history_placeholder')}">
      </div>
    </div>

    <div class="content-viewport nb-scroll" id="viewport">
      <div class="history-container">

        <!-- View Mode Tabs -->
        <div class="view-tabs-header">
          <div class="nb-tabs" role="tablist" aria-label="${t('history_title')}">
            <button class="nb-tab is-active" id="tab-by-date" role="tab" aria-selected="true">${t('view_by_date')}</button>
            <button class="nb-tab" id="tab-by-group" role="tab" aria-selected="false">${t('view_by_group')}</button>
          </div>
        </div>

        <!-- Batch Bar -->
        <div class="batch-bar" id="batch-bar">
          <div class="batch-info">
            <span id="selected-count">${t('items_selected', { count: 0 })}</span>
          </div>
          <div class="batch-actions">
            <button class="btn nb-btn" id="btn-deselect">${t('cancel')}</button>
            <button class="btn nb-btn btn-danger nb-btn--danger" id="btn-delete-selected">${t('delete_selected')}</button>
          </div>
        </div>

        <!-- Dynamic History Content Container -->
        <div id="history-content">
          <!-- Populated by JS -->
        </div>

        <!-- Empty State -->
        <div class="empty-state" id="empty-state">
          <svg class="empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <circle cx="12" cy="12" r="10"></circle>
            <polyline points="12 6 12 12 16 14"></polyline>
          </svg>
          <div class="empty-title">${t('no_history_title')}</div>
          <div>${t('no_history_desc')}</div>
        </div>

      </div>
    </div>
  </main>

  <!-- Toast Notification -->
  <div id="toast-bar">${t('history_updated')}</div>

  <!-- Clear Browsing Data Modal -->
  <div class="modal-overlay" id="modal-clear">
    <div class="modal-box">
      <h3 class="modal-title">${t('clear_browsing_data')}</h3>
      <p class="modal-desc">${t('clear_browsing_desc')}</p>
      
      <label class="checkbox-row">
        <input type="checkbox" id="chk-history" checked>
        <span>${t('clear_history_option')}</span>
      </label>
      <label class="checkbox-row">
        <input type="checkbox" id="chk-cookies" checked>
        <span>${t('clear_cookies_option')}</span>
      </label>
      <label class="checkbox-row">
        <input type="checkbox" id="chk-cache" checked>
        <span>${t('clear_cache_option')}</span>
      </label>
      <label class="checkbox-row">
        <input type="checkbox" id="chk-downloads">
        <span>${t('clear_downloads_option')}</span>
      </label>

      <div class="modal-actions">
        <button class="btn nb-btn" id="btn-close-modal">${t('cancel')}</button>
        <button class="btn nb-btn btn-danger nb-btn--danger" id="btn-confirm-clear">${t('clear_data_btn')}</button>
      </div>
    </div>
  </div>

  <script src="napture://pages/history-page.js"></script>
<script src="napture://pages/shared-ui.js"></script>
</body>
</html>`;
}

module.exports = {
  buildHistoryPage
};
