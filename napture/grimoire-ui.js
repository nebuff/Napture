// The napture://grimoire page: link a Kindle running Grimoire, then read its
// notebooks over the link.
//
// The page is a generated internal page (like settings-ui.js and history-ui.js)
// and talks to the main process only through the `naptureAPI` bridge, so the
// Kindle is reached from the main process: no mixed-content fetch from the
// secure napture:// origin, no CORS, and images arrive as data URLs. The link
// engine keeps a local copy of the manifest and of the pages as they are read,
// so the shelf opens at once and keeps working when the Kindle is asleep or away.
// Nothing is copied ahead of reading: the Kindle renders one page per page opened.
//
// The shelf is the Kindle's Library, as it is on the device: All, Notebooks and
// Folders chips with Sort on the right, folders you open, and notebooks as
// covers. A notebook opens here, on the page, with the whole page scaled down to
// fit one screen; Live view is Share's own Live view page, served by the Kindle
// and shown in a native view over this page's pane (main/grimoire-live.js), so
// the page talks to the Kindle itself and draws and controls itself as it does
// in a browser at http://<kindle>:<port>/live.

'use strict';

const i18n = require('./i18n');
const { getSetting } = require('./db/history');
const elements = require('./src/components/elements');

function sharedCss() {
  try {
    return require('./src/components/shared-ui').getSharedThemeCss();
  } catch (e) {
    return '';
  }
}

const { cspMeta, napturePageCsp } = require('./internal-page-csp');

function buildGrimoirePage() {
  const lang = getSetting('language', 'en-US') || 'en-US';
  const t = (key, params) => i18n.t(key, lang, params);

  const L = {
    title: t('grimoire_page_title'),
    find: t('grimoire_find'),
    refresh: t('grimoire_refresh'),
    unlink: t('grimoire_unlink'),
    unlinkConfirm: t('grimoire_unlink_confirm'),
    noKindle: t('grimoire_status_none'),
    searching: t('grimoire_searching'),
    noDevices: t('grimoire_no_devices'),
    pair: t('grimoire_pair_btn'),
    pairHint: t('grimoire_pair_hint'),
    pairAgain: t('grimoire_pair_again'),
    repairNotice: t('grimoire_repair_notice'),
    pairTitle: t('grimoire_pair_title'),
    pairWith: t('grimoire_pair_with'),
    pairQuestion: t('grimoire_pair_question'),
    pairRevealing: t('grimoire_pair_revealing'),
    pairCompare: t('grimoire_pair_compare'),
    pairWaiting: t('grimoire_pair_waiting'),
    pairConfirm: t('grimoire_pair_confirm'),
    cancel: t('grimoire_cancel'),
    all: t('grimoire_all'),
    notebooks: t('grimoire_notebooks'),
    folders: t('grimoire_folders'),
    sort: t('grimoire_sort'),
    sortName: t('grimoire_sort_name'),
    sortRecent: t('grimoire_sort_recent'),
    sortPages: t('grimoire_sort_pages'),
    search: t('grimoire_search'),
    noNotebooks: t('grimoire_no_notebooks'),
    noMatches: t('grimoire_no_matches'),
    folderEmpty: t('grimoire_folder_empty'),
    folderCount: t('grimoire_folder_count'),
    back: t('grimoire_back'),
    pages: t('grimoire_pages'),
    offline: t('grimoire_offline'),
    stale: t('grimoire_stale'),
    loading: t('grimoire_loading'),
    close: t('grimoire_close'),
    previous: t('grimoire_previous'),
    next: t('grimoire_next'),
    step1: t('grimoire_step_1'),
    step2: t('grimoire_step_2'),
    step3: t('grimoire_step_3'),
    addPdf: t('grimoire_add_pdf'),
    live: t('grimoire_live'),
    liveTitle: t('grimoire_live_title'),
    liveHint: t('grimoire_live_hint'),
    liveStarting: t('grimoire_live_starting'),
    liveWaiting: t('grimoire_live_waiting'),
    liveNoAnswer: t('grimoire_live_noanswer'),
    cached: t('grimoire_cached'),
    saving: t('grimoire_saving'),
    sendingPdf: t('grimoire_sending_pdf'),
    askingPdf: t('grimoire_asking_pdf'),
    sentPdf: t('grimoire_sent_pdf'),
    forgetOnKindle: t('grimoire_forget_on_kindle'),
    pdfTooBig: t('grimoire_pdf_too_big'),
    pdfMissing: t('grimoire_pdf_missing'),
    offlineCopy: t('grimoire_offline_copy'),
    pageMissing: t('grimoire_page_missing'),
    pageOf: t('grimoire_page_of'),
    count: t('grimoire_count'),
    // Napture's own failures. A failure of the link protocol itself comes with the protocol module's
    // own English sentence, which the page shows as it is.
    errors: {
      'grimoire-not-linked': t('grimoire_error_not_linked'),
      'grimoire-locked': t('grimoire_error_locked'),
      'grimoire-key-unreadable': t('grimoire_error_key_unreadable'),
      'grimoire-no-keystore': t('grimoire_error_no_keystore'),
      'grimoire-basic-text': t('grimoire_error_basic_text'),
      'grimoire-device-missing': t('grimoire_error_device_missing'),
      'grimoire-pair-none': t('grimoire_error_pair_none'),
      'grimoire-offline': t('grimoire_offline'),
      'grimoire-page-missing': t('grimoire_page_missing'),
      'grimoire-pdf-too-big': t('grimoire_pdf_too_big'),
      'grimoire-pdf-missing': t('grimoire_pdf_missing')
    }
  };

  const locale = JSON.stringify(L).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="${String(lang).replace(/[^a-zA-Z-]/g, '')}" data-nb-surface="page">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
${cspMeta(napturePageCsp())}
<title>${L.title}</title>
<style>
${sharedCss()}
* { box-sizing: border-box; margin: 0; padding: 0; }
/* The page hides things with .hidden: a display rule on the element must not beat that. */
*[hidden] { display: none !important; }
body {
  margin: 0;
  min-height: 100vh;
  color: var(--nb-text-primary);
  font-family: var(--nb-font-sans);
  font-size: 13px;
  -webkit-font-smoothing: antialiased;
}
.g-wrap { max-width: 1180px; margin: 0 auto; padding: 24px 28px 48px; }
.g-panel { padding: 20px 22px; }
/* Match the shared page glass over the window material. */
html.has-window-material[data-nb-surface="page"] .g-panel,
html.has-window-material[data-nb-surface="page"] .g-sort,
html.has-window-material[data-nb-surface="page"] .g-card,
html.has-window-material[data-nb-surface="page"] .g-book,
html.has-window-material[data-nb-surface="page"] .g-device,
html.has-window-material[data-nb-surface="page"] .g-dialog,
html.has-window-material[data-nb-surface="page"] .g-status,
html.has-window-material[data-nb-surface="page"] .g-page-stage,
html.has-window-material[data-nb-surface="page"] .g-live-stage {
  backdrop-filter: blur(20px) saturate(150%);
  -webkit-backdrop-filter: blur(20px) saturate(150%);
}
.g-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 20px; }
.g-heading { margin-right: auto; min-width: 0; }
.g-heading h1 { font-size: 17px; font-weight: 650; letter-spacing: -0.2px; }
.g-status {
  display: inline-flex; align-items: center; gap: 7px; font-size: 12px;
  color: var(--nb-text-secondary); background: var(--nb-bg-card);
  border: 1px solid var(--nb-border-subtle); border-radius: 999px; padding: 5px 11px;
  max-width: 220px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.g-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--nb-slate-400); flex: none; }
.g-dot.on { background: var(--nb-success); }
.g-btn {
  appearance: none; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
  color: var(--nb-text-primary); background: var(--nb-bg-card);
  border: 1px solid var(--nb-border-subtle); border-radius: 9px; padding: 8px 13px;
  transition: background .15s ease, border-color .15s ease;
  white-space: nowrap;
}
.g-btn:hover { background: var(--nb-bg-hover); border-color: var(--nb-border-strong); }
.g-btn:disabled { opacity: .55; cursor: default; }
.g-btn.primary { background: var(--nb-accent); border-color: var(--nb-accent); color: var(--nb-text-on-accent); }
.g-btn.danger { color: var(--nb-danger); }
.g-btn.danger:hover { background: var(--nb-danger-soft); border-color: var(--nb-danger); }
.g-view[hidden] { display: none !important; }
.g-card {
  background: var(--nb-bg-card); border: 1px solid var(--nb-border-subtle);
  border-radius: 14px; padding: 22px;
}
.g-empty h2 { font-size: 15px; font-weight: 650; margin-bottom: 8px; }
.g-empty p { color: var(--nb-text-secondary); max-width: 62ch; line-height: 1.6; }
.g-steps { margin: 16px 0 0; padding-left: 18px; color: var(--nb-text-secondary); line-height: 1.9; }
.g-list { display: grid; gap: 8px; margin-top: 16px; }
.g-device {
  display: flex; align-items: center; gap: 12px; padding: 12px 14px;
  border: 1px solid var(--nb-border-subtle); border-radius: 11px; background: var(--nb-bg-input);
}
.g-device-info { display: flex; flex-direction: column; gap: 2px; margin-right: auto; }
.g-device-info strong { font-size: 13px; font-weight: 600; }
.g-device-info span { font-size: 11px; color: var(--nb-text-secondary); font-variant-numeric: tabular-nums; }
.g-hint { margin-top: 12px; font-size: 12px; color: var(--nb-text-secondary); line-height: 1.6; }
.g-banner {
  margin: 0 0 14px; padding: 9px 12px; border-radius: 9px; font-size: 12px;
  color: var(--nb-warning); background: var(--nb-warning-soft);
  border: 1px solid color-mix(in srgb, var(--nb-warning) 30%, transparent);
}
.g-notice {
  margin: 12px 0 0; padding: 9px 12px; border-radius: 9px; font-size: 12px;
  color: var(--nb-success); background: var(--nb-success-soft);
  border: 1px solid color-mix(in srgb, var(--nb-success) 30%, transparent);
}
.g-notice.error { color: var(--nb-danger); background: var(--nb-danger-soft); border-color: var(--nb-danger); }

/* The Kindle's home: its chips on the left, Sort on the right, the grid under them. */
.g-nav { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-bottom: 14px; }
.g-chips { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.g-chip {
  appearance: none; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer;
  padding: 8px 16px; border-radius: 999px; white-space: nowrap;
  color: var(--nb-text-secondary); background: transparent;
  border: 1px solid var(--nb-border-subtle);
}
.g-chip:hover { color: var(--nb-text-primary); border-color: var(--nb-border-strong); }
.g-chip.on { color: var(--nb-text-primary); background: var(--nb-bg-card); border-color: var(--nb-border-strong); }
.g-sort {
  margin-left: auto; font: inherit; font-size: 12px; padding: 8px 10px; max-width: 200px;
  color: var(--nb-text-primary); background: var(--nb-bg-card);
  border: 1px solid var(--nb-border-subtle); border-radius: 9px; outline: none;
}
.g-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.g-search-field { flex: 1 1 220px; min-width: 160px; max-width: 420px; }
.g-foot { display: flex; justify-content: flex-end; margin-top: 14px; min-height: 14px; }
.g-cache { font-size: 11px; color: var(--nb-info); }
.g-crumb { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 16px 0 0; font-size: 12px; color: var(--nb-text-secondary); }
.g-crumb b { color: var(--nb-text-primary); font-weight: 600; }
.g-crumb .g-btn { padding: 5px 10px; }
.g-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 16px; margin-top: 18px;
}
.g-book {
  text-align: left; padding: 0; overflow: hidden; cursor: pointer; font: inherit;
  background: var(--nb-bg-card); border: 1px solid var(--nb-border-subtle);
  border-radius: 13px; transition: transform .15s ease, border-color .15s ease;
}
.g-book:hover { transform: translateY(-2px); border-color: var(--nb-border-strong); }
.g-thumb {
  aspect-ratio: 3 / 4; width: 100%; display: grid; place-items: center;
  background: var(--nb-slate-950); overflow: hidden; position: relative;
}
.g-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.g-thumb .g-placeholder { color: var(--nb-slate-500); font-size: 26px; }
.g-book.folder .g-thumb { background: #f6f3eb; }
.g-book.folder .g-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.g-book.folder .g-thumb svg { width: 46%; height: auto; color: #8b8577; opacity: .9; }
.g-book-meta { padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 4px; }
.g-book-name {
  font-size: 12.5px; font-weight: 600; color: var(--nb-text-primary);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.g-book-sub {
  font-size: 10.5px; color: var(--nb-text-secondary); font-variant-numeric: tabular-nums;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}

/* A notebook, on this page: the whole page fits one screen, scaled down if need be. */
.g-reader-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
.g-reader-title { font-size: 14px; font-weight: 650; margin-right: auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.g-page-input {
  width: 58px; font: inherit; font-size: 12px; text-align: center; padding: 7px 6px;
  color: var(--nb-text-primary); background: var(--nb-bg-card);
  border: 1px solid var(--nb-border-subtle); border-radius: 8px; outline: none;
}
.g-page-total { font-size: 11px; color: var(--nb-text-secondary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.g-page-stage {
  height: calc(100vh - 178px); min-height: 240px;
  display: flex; align-items: center; justify-content: center;
  background: var(--nb-bg-input); border: 1px solid var(--nb-border-subtle); border-radius: 14px;
  padding: 14px; overflow: hidden;
}
.g-page-stage img {
  max-width: 100%; max-height: 100%; width: auto; height: auto; display: block;
  object-fit: contain; background: #fff; border-radius: 4px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, .45);
}
.g-msg { color: var(--nb-text-secondary); display: flex; align-items: center; gap: 8px; font-size: 12px; }

/* Live view: Share's own page, in a native view over this pane (main/grimoire-live.js). The page
   draws itself, so the pane is only the dark frame the view is measured against: no padding or
   border, which would be covered by the view anyway. */
.g-live-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
.g-live-head strong { font-size: 14px; }
.g-live-note { font-size: 11px; color: var(--nb-text-secondary); margin-right: auto; }
.g-live-stage {
  position: relative; height: calc(100vh - 178px); min-height: 260px;
  display: flex; align-items: center; justify-content: center;
  background: var(--nb-slate-950); border-radius: 14px; overflow: hidden;
}
.g-modal {
  position: fixed; inset: 0; z-index: 60; display: none; place-items: center;
  background: rgba(11,12,17,.72); padding: 20px;
}
.g-modal.open { display: grid; }
.g-dialog {
  width: 100%; max-width: 380px; background: var(--nb-bg-panel);
  border: 1px solid var(--nb-border); border-radius: 16px; padding: 22px;
}
.g-dialog h2 { font-size: 15px; font-weight: 650; margin-bottom: 6px; }
.g-dialog p { font-size: 12px; line-height: 1.6; color: var(--nb-text-secondary); }
/* The number both screens show while pairing: large, so it is read and compared, never typed. */
.g-number {
  margin: 18px 0 6px; padding: 12px 14px; font-size: 34px; font-weight: 650; letter-spacing: 4px;
  text-align: center; font-variant-numeric: tabular-nums; color: var(--nb-text-primary);
  background: var(--nb-bg-input); border: 1px solid var(--nb-border-subtle); border-radius: 10px;
}
.g-pair-step { min-height: 38px; margin: 10px 0 8px; }
.g-device-old { font-size: 11px; color: var(--nb-warning); max-width: 46ch; text-align: right; line-height: 1.5; }
.g-error { min-height: 16px; font-size: 12px; color: var(--nb-danger); margin-bottom: 10px; }
.g-dialog-actions { display: flex; gap: 8px; justify-content: flex-end; }
.g-spinner {
  width: 14px; height: 14px; border-radius: 50%; display: inline-block;
  border: 2px solid currentColor; border-right-color: transparent; animation: g-spin .7s linear infinite;
}
@keyframes g-spin { to { transform: rotate(360deg); } }
</style>
</head>
<body>
<div class="g-wrap">
  <div class="g-panel nb-card">
  <div class="g-bar">
    <div class="g-heading">
      <h1>${L.title}</h1>
    </div>
    <span class="g-status"><span class="g-dot" id="g-dot"></span><span id="g-status">${L.noKindle}</span></span>
    <button class="g-btn" id="g-find">${L.find}</button>
    <button class="g-btn" id="g-live-open" hidden>${L.live}</button>
    <button class="g-btn" id="g-refresh" hidden>${L.refresh}</button>
    <button class="g-btn danger" id="g-unlink" hidden>${L.unlink}</button>
  </div>

  <div class="g-view" id="g-library">
    <div class="g-nav">
      <div class="g-chips" role="tablist">
        <button class="g-chip" id="g-chip-all" data-filter="0" role="tab">${L.all}</button>
        <button class="g-chip" id="g-chip-notebooks" data-filter="1" role="tab">${L.notebooks}</button>
        <button class="g-chip" id="g-chip-folders" data-filter="2" role="tab">${L.folders}</button>
      </div>
      <select class="g-sort" id="g-sort" aria-label="${L.sort}">
        <option value="name">${L.sortName}</option>
        <option value="recent">${L.sortRecent}</option>
        <option value="pages">${L.sortPages}</option>
      </select>
    </div>
    <div class="g-tools">
      ${elements.searchField({ id: 'g-search', placeholder: L.search, className: 'g-search-field' })}
      <button class="g-btn" data-add-pdf="1">${L.addPdf}</button>
    </div>
    <div class="g-crumb" id="g-crumb" hidden></div>
    <div id="g-banner"></div>
    <div class="g-notice" id="g-notice" hidden></div>
    <div id="g-body"></div>
    <div class="g-foot"><span class="g-cache" id="g-cache"></span></div>
  </div>

  <div class="g-view" id="g-reader" hidden>
    <div class="g-reader-head">
      <button class="g-btn" id="g-reader-back">${L.back}</button>
      <span class="g-reader-title" id="g-reader-title"></span>
      <button class="g-btn" id="g-reader-prev">${L.previous}</button>
      <input class="g-page-input" id="g-reader-page" inputmode="numeric" min="1" value="1" aria-label="${L.pageOf}">
      <span class="g-page-total" id="g-reader-total"></span>
      <button class="g-btn" id="g-reader-next">${L.next}</button>
    </div>
    <div class="g-page-stage" id="g-reader-stage">
      <div class="g-msg" id="g-reader-msg"><span class="g-spinner"></span> ${L.loading}</div>
      <img id="g-reader-img" alt="" hidden>
    </div>
  </div>

  <div class="g-view" id="g-live" hidden>
    <div class="g-live-head">
      <button class="g-btn" id="g-live-back">${L.back}</button>
      <strong>${L.liveTitle}</strong>
      <span class="g-live-note" id="g-live-note">${L.liveHint}</span>
    </div>
    <div class="g-live-stage" id="g-live-stage">
      <div class="g-msg" id="g-live-msg"><span class="g-spinner"></span> ${L.liveStarting}</div>
    </div>
  </div>
  </div>
</div>

<div class="g-modal" id="g-pair-modal" role="dialog" aria-modal="true" aria-labelledby="g-pair-title">
  <div class="g-dialog">
    <h2 id="g-pair-title">${L.pairTitle}</h2>
    <p id="g-pair-kindle"></p>
    <div class="g-number" id="g-pair-number" aria-live="polite"></div>
    <p>${L.pairQuestion}</p>
    <p class="g-pair-step" id="g-pair-step"></p>
    <div class="g-dialog-actions">
      <button class="g-btn" id="g-pair-cancel">${L.cancel}</button>
      <button class="g-btn primary" id="g-pair-confirm" disabled>${L.pairConfirm}</button>
    </div>
  </div>
</div>

<script type="application/json" id="page-data">{"locale":${locale}}</script>
<script src="napture://pages/grimoire-page.js"></script>
<script src="napture://pages/shared-ui.js"></script>
</body>
</html>`;
}

module.exports = { buildGrimoirePage };
