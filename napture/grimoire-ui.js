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
// fit one screen; Live view is the Share screen's Live view watched through the
// link (the same tile stream, drawn on a canvas).

'use strict';

const i18n = require('./i18n');
const { getSetting } = require('./db/history');

function sharedCss() {
  try {
    return require('./src/components/shared-ui').getSharedThemeCss();
  } catch (e) {
    return '';
  }
}

function buildGrimoirePage() {
  const lang = getSetting('language', 'en-US') || 'en-US';
  const t = (key, params) => i18n.t(key, lang, params);

  const L = {
    title: t('grimoire_page_title'),
    subtitle: t('grimoire_subtitle'),
    find: t('grimoire_find'),
    refresh: t('grimoire_refresh'),
    unlink: t('grimoire_unlink'),
    unlinkConfirm: t('grimoire_unlink_confirm'),
    noKindle: t('grimoire_status_none'),
    searching: t('grimoire_searching'),
    noDevices: t('grimoire_no_devices'),
    link: t('grimoire_link_btn'),
    codeTitle: t('grimoire_code_title'),
    codeDesc: t('grimoire_code_desc'),
    codeSubmit: t('grimoire_code_submit'),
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
    liveEnded: t('grimoire_live_ended'),
    liveAsleep: t('grimoire_live_asleep'),
    cached: t('grimoire_cached'),
    saving: t('grimoire_saving'),
    sendingPdf: t('grimoire_sending_pdf'),
    sentPdf: t('grimoire_sent_pdf'),
    pdfTooBig: t('grimoire_pdf_too_big'),
    pdfMissing: t('grimoire_pdf_missing'),
    offlineCopy: t('grimoire_offline_copy'),
    pageMissing: t('grimoire_page_missing'),
    pageOf: t('grimoire_page_of'),
    count: t('grimoire_count'),
    errors: {
      'grimoire-not-linked': t('grimoire_error_not_linked'),
      'grimoire-rejected': t('grimoire_error_rejected'),
      'grimoire-code-invalid': t('grimoire_error_code'),
      'grimoire-pair-refused': t('grimoire_error_code'),
      'grimoire-device-missing': t('grimoire_error_device_missing'),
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
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' 'self'; script-src 'unsafe-inline'; img-src data: napture:; font-src 'self' data:; connect-src 'none';">
<title>${L.title}</title>
<style>
${sharedCss()}
* { box-sizing: border-box; margin: 0; padding: 0; }
/* The page hides things with .hidden: a display rule on the element must not beat that. */
*[hidden] { display: none !important; }
body {
  margin: 0;
  min-height: 100vh;
  background: var(--bg-app, #0f0f14);
  color: var(--text-primary, #f4f4f8);
  font-family: var(--font-main, system-ui, sans-serif);
  font-size: 13px;
  -webkit-font-smoothing: antialiased;
}
.g-wrap { max-width: 1180px; margin: 0 auto; padding: 24px 28px 48px; }
.g-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 20px; }
.g-mark {
  width: 38px; height: 38px; border-radius: 11px; display: grid; place-items: center;
  background: var(--bg-card, #17171f); border: 1px solid var(--border-color, #2a2a36);
}
.g-mark svg { width: 20px; height: 20px; }
.g-heading { display: flex; flex-direction: column; gap: 2px; margin-right: auto; }
.g-heading h1 { font-size: 17px; font-weight: 650; letter-spacing: -0.2px; }
.g-heading p { font-size: 12px; color: var(--text-secondary, #9a9aac); }
.g-status {
  display: inline-flex; align-items: center; gap: 7px; font-size: 12px;
  color: var(--text-secondary, #9a9aac); background: var(--bg-card, #17171f);
  border: 1px solid var(--border-color, #2a2a36); border-radius: 999px; padding: 5px 11px;
  max-width: 220px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.g-dot { width: 7px; height: 7px; border-radius: 50%; background: #6b7280; flex: none; }
.g-dot.on { background: #34d399; }
.g-btn {
  appearance: none; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
  color: var(--text-primary, #f4f4f8); background: var(--bg-card, #17171f);
  border: 1px solid var(--border-color, #2a2a36); border-radius: 9px; padding: 8px 13px;
  transition: background .15s ease, border-color .15s ease;
  white-space: nowrap;
}
.g-btn:hover { background: var(--bg-hover, #20202b); border-color: #3a3a4a; }
.g-btn:disabled { opacity: .55; cursor: default; }
.g-btn.primary { background: var(--accent, #7f8cff); border-color: var(--accent, #7f8cff); color: #0b0b12; }
.g-btn.danger { color: #fca5a5; }
.g-btn.danger:hover { background: rgba(248,113,113,.12); border-color: rgba(248,113,113,.4); }
.g-view[hidden] { display: none !important; }
.g-card {
  background: var(--bg-card, #17171f); border: 1px solid var(--border-color, #2a2a36);
  border-radius: 14px; padding: 22px;
}
.g-empty h2 { font-size: 15px; font-weight: 650; margin-bottom: 8px; }
.g-empty p { color: var(--text-secondary, #9a9aac); max-width: 62ch; line-height: 1.6; }
.g-steps { margin: 16px 0 0; padding-left: 18px; color: var(--text-secondary, #9a9aac); line-height: 1.9; }
.g-list { display: grid; gap: 8px; margin-top: 16px; }
.g-device {
  display: flex; align-items: center; gap: 12px; padding: 12px 14px;
  border: 1px solid var(--border-color, #2a2a36); border-radius: 11px; background: var(--bg-app, #0f0f14);
}
.g-device-info { display: flex; flex-direction: column; gap: 2px; margin-right: auto; }
.g-device-info strong { font-size: 13px; font-weight: 600; }
.g-device-info span { font-size: 11px; color: var(--text-secondary, #9a9aac); font-variant-numeric: tabular-nums; }
.g-hint { margin-top: 12px; font-size: 12px; color: var(--text-secondary, #9a9aac); line-height: 1.6; }
.g-banner {
  margin: 0 0 14px; padding: 9px 12px; border-radius: 9px; font-size: 12px;
  color: #fcd34d; background: rgba(252,211,77,.08); border: 1px solid rgba(252,211,77,.25);
}
.g-notice {
  margin: 12px 0 0; padding: 9px 12px; border-radius: 9px; font-size: 12px;
  color: #a7f3d0; background: rgba(52,211,153,.08); border: 1px solid rgba(52,211,153,.25);
}
.g-notice.error { color: #fca5a5; background: rgba(248,113,113,.08); border-color: rgba(248,113,113,.3); }

/* The Kindle's home: its chips on the left, Sort on the right, the grid under them. */
.g-nav { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-bottom: 14px; }
.g-chips { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.g-chip {
  appearance: none; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer;
  padding: 8px 16px; border-radius: 999px; white-space: nowrap;
  color: var(--text-secondary, #9a9aac); background: transparent;
  border: 1px solid var(--border-color, #2a2a36);
}
.g-chip:hover { color: var(--text-primary, #f4f4f8); border-color: #3a3a4a; }
.g-chip.on { color: var(--text-primary, #f4f4f8); background: var(--bg-card, #17171f); border-color: #4a4a5e; }
.g-sort {
  margin-left: auto; font: inherit; font-size: 12px; padding: 8px 10px; max-width: 200px;
  color: var(--text-primary, #f4f4f8); background: var(--bg-card, #17171f);
  border: 1px solid var(--border-color, #2a2a36); border-radius: 9px; outline: none;
}
.g-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.g-search {
  flex: 1 1 220px; min-width: 160px; font: inherit; font-size: 12px; padding: 8px 11px;
  color: var(--text-primary, #f4f4f8); background: var(--bg-app, #0f0f14);
  border: 1px solid var(--border-color, #2a2a36); border-radius: 9px; outline: none;
}
.g-search:focus { border-color: var(--accent, #7f8cff); }
.g-cache { font-size: 11px; color: #7dd3fc; margin-left: auto; }
.g-crumb { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 16px 0 0; font-size: 12px; color: var(--text-secondary, #9a9aac); }
.g-crumb b { color: var(--text-primary, #f4f4f8); font-weight: 600; }
.g-crumb .g-btn { padding: 5px 10px; }
.g-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 16px; margin-top: 18px;
}
.g-book {
  text-align: left; padding: 0; overflow: hidden; cursor: pointer; font: inherit;
  background: var(--bg-app, #0f0f14); border: 1px solid var(--border-color, #2a2a36);
  border-radius: 13px; transition: transform .15s ease, border-color .15s ease;
}
.g-book:hover { transform: translateY(-2px); border-color: #3f3f52; }
.g-thumb {
  aspect-ratio: 3 / 4; width: 100%; display: grid; place-items: center;
  background: #0b0b10; overflow: hidden; position: relative;
}
.g-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.g-thumb .g-placeholder { color: #4b4b5c; font-size: 26px; }
.g-book.folder .g-thumb { background: linear-gradient(160deg, #1b1b24, #121218); }
.g-book.folder .g-thumb svg { width: 46%; height: auto; opacity: .75; }
.g-book-meta { padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 4px; }
.g-book-name {
  font-size: 12.5px; font-weight: 600; color: var(--text-primary, #f4f4f8);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.g-book-sub {
  font-size: 10.5px; color: var(--text-secondary, #9a9aac); font-variant-numeric: tabular-nums;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}

/* A notebook, on this page: the whole page fits one screen, scaled down if need be. */
.g-reader-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
.g-reader-title { font-size: 14px; font-weight: 650; margin-right: auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.g-page-input {
  width: 58px; font: inherit; font-size: 12px; text-align: center; padding: 7px 6px;
  color: var(--text-primary, #f4f4f8); background: var(--bg-card, #17171f);
  border: 1px solid var(--border-color, #2a2a36); border-radius: 8px; outline: none;
}
.g-page-total { font-size: 11px; color: var(--text-secondary, #9a9aac); font-variant-numeric: tabular-nums; white-space: nowrap; }
.g-page-stage {
  height: calc(100vh - 178px); min-height: 240px;
  display: flex; align-items: center; justify-content: center;
  background: #0b0b10; border: 1px solid var(--border-color, #2a2a36); border-radius: 14px;
  padding: 14px; overflow: hidden;
}
.g-page-stage img {
  max-width: 100%; max-height: 100%; width: auto; height: auto; display: block;
  object-fit: contain; background: #fff; border-radius: 4px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, .45);
}
.g-msg { color: var(--text-secondary, #9a9aac); display: flex; align-items: center; gap: 8px; font-size: 12px; }

/* Live view: the Kindle's own stream, drawn on a canvas, scaled to the window. */
.g-live-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
.g-live-head strong { font-size: 14px; }
.g-live-note { font-size: 11px; color: var(--text-secondary, #9a9aac); margin-right: auto; }
.g-live-stage {
  height: calc(100vh - 178px); min-height: 260px;
  display: flex; align-items: center; justify-content: center;
  background: #0b0b10; border: 1px solid var(--border-color, #2a2a36); border-radius: 14px;
  padding: 12px; overflow: hidden;
}
/* liveFit() sizes the frame: the whole Kindle screen fits the window at its own aspect ratio, and
   the layers drawn over it land exactly where they are on the device. */
.g-live-frame { position: relative; flex: none; line-height: 0; isolation: isolate; }
/* The picture as the Kindle shows it: the page, and the toolbar, clock and toast over it. Invert
   colors covers all of them, as Share's Live view does, not just the page under them. */
.g-live-pic { position: absolute; inset: 0; }
.g-live-pic.inverted { filter: invert(1); }
.g-live-frame canvas.screen {
  display: block; width: 100%; height: 100%;
  background: #fff; border-radius: 4px; box-shadow: 0 12px 32px rgba(0, 0, 0, .45);
}
.g-live-frame canvas.layer { position: absolute; pointer-events: none; image-rendering: auto; }
/* The front light's warmth, drawn as Share draws it: the paper takes the light's color, its ink
   stays as dark as it is (a multiply), and the pen stays in its own color above it. */
.g-live-light {
  position: absolute; inset: 0; border-radius: 4px; pointer-events: none;
  background: #fff; mix-blend-mode: multiply;
}
/* The pen: Share's dot, sized to this window by placePen(), see-through while it hovers. */
.g-live-frame .pen {
  position: absolute; width: 0; height: 0; margin: 0; border-radius: 50%;
  background: #f03c28; pointer-events: none; display: none;
  transform: translate(-50%, -50%);
}
.g-live-frame .pen.on { display: block; }
.g-live-frame .pen.hover { opacity: .55; }
.g-modal {
  position: fixed; inset: 0; z-index: 60; display: none; place-items: center;
  background: rgba(6,6,10,.72); padding: 20px;
}
.g-modal.open { display: grid; }
.g-dialog {
  width: 100%; max-width: 380px; background: var(--bg-card, #17171f);
  border: 1px solid var(--border-color, #2a2a36); border-radius: 16px; padding: 22px;
}
.g-dialog h2 { font-size: 15px; font-weight: 650; margin-bottom: 6px; }
.g-dialog p { font-size: 12px; line-height: 1.6; color: var(--text-secondary, #9a9aac); }
.g-code {
  width: 100%; margin: 16px 0 6px; padding: 12px 14px; font: inherit; font-size: 22px;
  letter-spacing: 8px; text-align: center; font-variant-numeric: tabular-nums;
  color: var(--text-primary, #f4f4f8); background: var(--bg-app, #0f0f14);
  border: 1px solid var(--border-color, #2a2a36); border-radius: 10px; outline: none;
}
.g-code:focus { border-color: var(--accent, #7f8cff); }
.g-error { min-height: 16px; font-size: 12px; color: #fca5a5; margin-bottom: 10px; }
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
  <div class="g-bar">
    <div class="g-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
        <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
        <path d="M10 7h6M10 11h6"></path>
      </svg>
    </div>
    <div class="g-heading">
      <h1>${L.title}</h1>
      <p>${L.subtitle}</p>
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
      <input class="g-search" id="g-search" type="search" placeholder="${L.search}">
      <button class="g-btn" data-add-pdf="1">${L.addPdf}</button>
      <span class="g-cache" id="g-cache"></span>
    </div>
    <div class="g-crumb" id="g-crumb" hidden></div>
    <div id="g-banner"></div>
    <div class="g-notice" id="g-notice" hidden></div>
    <div id="g-body"></div>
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
      <div class="g-live-frame" id="g-live-frame" hidden>
        <div class="g-live-pic" id="g-live-pic">
          <canvas class="screen" id="g-live-canvas" width="1" height="1"></canvas>
          <canvas class="layer" id="g-live-layer-0" hidden></canvas>
          <canvas class="layer" id="g-live-layer-1" hidden></canvas>
          <canvas class="layer" id="g-live-layer-2" hidden></canvas>
        </div>
        <div class="g-live-light" id="g-live-light" hidden></div>
        <div class="pen" id="g-live-pen"></div>
      </div>
    </div>
  </div>
</div>

<div class="g-modal" id="g-code-modal" role="dialog" aria-modal="true">
  <div class="g-dialog">
    <h2>${L.codeTitle}</h2>
    <p>${L.codeDesc}</p>
    <input class="g-code" id="g-code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000">
    <div class="g-error" id="g-code-error"></div>
    <div class="g-dialog-actions">
      <button class="g-btn" id="g-code-cancel">${L.cancel}</button>
      <button class="g-btn primary" id="g-code-submit">${L.codeSubmit}</button>
    </div>
  </div>
</div>

<script>
(function () {
  var L = ${locale};
  var api = window.naptureAPI;
  var state = {
    status: { links: [] },
    linkId: null,
    manifest: null,
    devices: null,
    busy: false,
    pendingDevice: null,
    filter: 0,
    folder: '',
    query: '',
    sort: 'name',
    cache: null,
    sending: false,
    notice: '',
    noticeTimer: null,
    noticeError: false,
    view: 'library',
    reader: null,
    readerSeq: 0,
    live: null
  };

  function el(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
    });
  }
  function errorText(code) {
    return (L.errors && L.errors[code]) || L.offline;
  }
  function currentLink() {
    for (var i = 0; i < state.status.links.length; i++) {
      if (state.status.links[i].id === state.linkId) return state.status.links[i];
    }
    return state.status.links[0] || null;
  }
  function fmtDate(seconds) {
    if (!seconds) return '';
    try { return new Date(seconds * 1000).toLocaleDateString(); } catch (e) { return ''; }
  }
  function fmtSize(bytes) {
    if (!bytes) return '';
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    return Math.max(1, Math.round(bytes / 1024)) + ' KB';
  }
  function notebooks() { return (state.manifest && state.manifest.notebooks) || []; }

  // --- Folders: the manifests carry each notebook's folder path, and the Kindle's home shows the
  // ones directly under the folder it is in. A path with no notebook on it is still a folder when
  // something lives under it.

  function normFolder(value) {
    return String(value == null ? '' : value).replace(/^\\/+/, '').replace(/\\/+$/, '');
  }
  function folderLeaf(path) {
    var at = path.lastIndexOf('/');
    return at < 0 ? path : path.slice(at + 1);
  }
  function childFolders(path) {
    var seen = {};
    var out = [];
    var prefix = path ? path + '/' : '';
    for (var i = 0; i < notebooks().length; i++) {
      var f = normFolder(notebooks()[i].folder);
      if (!f) continue;
      if (path && f.indexOf(prefix) !== 0) continue;
      var rest = path ? f.slice(prefix.length) : f;
      if (!rest) continue;
      var leaf = rest.split('/')[0];
      var full = prefix + leaf;
      if (seen[full]) continue;
      seen[full] = true;
      out.push(full);
    }
    out.sort(function (a, b) { return folderLeaf(a).localeCompare(folderLeaf(b)); });
    return out;
  }
  function folderCount(path) {
    var prefix = path + '/';
    var n = 0;
    for (var i = 0; i < notebooks().length; i++) {
      var f = normFolder(notebooks()[i].folder);
      if (f === path || f.indexOf(prefix) === 0) n += 1;
    }
    return n;
  }

  function showNotice(text, isError) {
    state.notice = text || '';
    state.noticeError = !!isError;
    if (state.noticeTimer) clearTimeout(state.noticeTimer);
    renderNotice();
    if (state.notice) {
      state.noticeTimer = setTimeout(function () {
        state.notice = '';
        renderNotice();
      }, 7000);
    }
  }
  function renderNotice() {
    var node = el('g-notice');
    if (!node) return;
    node.hidden = !state.notice;
    node.textContent = state.notice;
    node.className = 'g-notice' + (state.noticeError ? ' error' : '');
  }

  function renderBar() {
    var link = currentLink();
    el('g-status').textContent = link ? link.name : L.noKindle;
    el('g-dot').className = 'g-dot' + (link && link.online ? ' on' : '');
    el('g-refresh').hidden = !link;
    el('g-unlink').hidden = !link;
    el('g-live-open').hidden = !link;
    el('g-find').hidden = !!link;
    updateAddButtons();
  }
  function updateAddButtons() {
    var buttons = document.querySelectorAll('[data-add-pdf]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].disabled = state.sending || !state.linkId;
    }
  }

  function showView(view) {
    state.view = view;
    el('g-library').hidden = view !== 'library';
    el('g-reader').hidden = view !== 'reader';
    el('g-live').hidden = view !== 'live';
  }

  // --- Library -------------------------------------------------------------

  function renderEmptyDevices() {
    return '<div class="g-card g-empty">' +
      '<h2>' + esc(L.noDevices) + '</h2>' +
      '<ol class="g-steps">' +
        '<li>' + esc(L.step1) + '</li>' +
        '<li>' + esc(L.step2) + '</li>' +
        '<li>' + esc(L.step3) + '</li>' +
      '</ol>' +
    '</div>';
  }

  function renderDevices(devices) {
    if (!devices || !devices.length) { el('g-body').innerHTML = renderEmptyDevices(); return; }
    var html = '<div class="g-card"><h2>' + esc(L.find) + '</h2><div class="g-list">';
    for (var i = 0; i < devices.length; i++) {
      var device = devices[i];
      html += '<div class="g-device">' +
        '<div class="g-device-info"><strong>' + esc(device.name) + '</strong>' +
        '<span>' + esc(device.host + ':' + device.port) + '</span></div>' +
        '<button class="g-btn primary" data-link-device="' + esc(device.id) + '"' + (state.busy ? ' disabled' : '') + '>' + esc(L.link) + '</button>' +
      '</div>';
    }
    html += '</div></div>';
    el('g-body').innerHTML = html;
    var buttons = el('g-body').querySelectorAll('[data-link-device]');
    for (var b = 0; b < buttons.length; b++) {
      buttons[b].addEventListener('click', function (event) {
        var id = event.currentTarget.getAttribute('data-link-device');
        if (!state.busy) pairBegin(id);
      });
    }
  }

  // What the Kindle's home shows for the chips, the folder and the search: folders first, then
  // notebooks, as on the device. A search looks through every folder, as the Kindle's does.
  function visibleItems() {
    var query = state.query.trim().toLowerCase();
    var all = notebooks();
    var folders = [];
    var books = [];
    var i;
    if (query) {
      if (state.filter !== 1) {
        for (i = 0; i < all.length; i++) {
          var f = normFolder(all[i].folder);
          if (!f) continue;
          var leaf = folderLeaf(f);
          if (leaf.toLowerCase().indexOf(query) < 0) continue;
          if (folders.indexOf(f) < 0) folders.push(f);
        }
      }
      if (state.filter !== 2) {
        for (i = 0; i < all.length; i++) {
          if (all[i].name.toLowerCase().indexOf(query) >= 0) books.push(all[i]);
        }
      }
    } else {
      if (state.filter !== 1) folders = childFolders(state.folder);
      if (state.filter !== 2) {
        for (i = 0; i < all.length; i++) {
          if (normFolder(all[i].folder) === state.folder) books.push(all[i]);
        }
      }
    }

    var items = [];
    for (i = 0; i < folders.length; i++) {
      items.push({ type: 'folder', path: folders[i], name: folderLeaf(folders[i]), count: folderCount(folders[i]) });
    }
    items.sort(function (a, b) { return a.name.localeCompare(b.name); });
    books.sort(function (a, b) {
      if (state.sort === 'recent') return (b.updatedAt || 0) - (a.updatedAt || 0) || a.name.localeCompare(b.name);
      if (state.sort === 'pages') return (b.pageCount || 0) - (a.pageCount || 0) || a.name.localeCompare(b.name);
      return a.name.localeCompare(b.name);
    });
    return items.concat(books.map(function (nb) { return { type: 'notebook', notebook: nb }; }));
  }

  var FOLDER_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M3 7.5A2.5 2.5 0 0 1 5.5 5h3.2l2 2.5h7.8A2.5 2.5 0 0 1 21 10v7a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17V7.5z"></path></svg>';

  function renderLibrary() {
    var link = currentLink();
    if (!link) {
      el('g-crumb').hidden = true;
      el('g-banner').innerHTML = '';
      el('g-body').innerHTML = renderEmptyDevices();
      return;
    }
    var manifest = state.manifest;
    el('g-banner').innerHTML = manifest && manifest.stale && manifest.notebooks && manifest.notebooks.length
      ? '<div class="g-banner">' + esc(manifest.cached ? L.offlineCopy : L.stale) + '</div>'
      : '';

    var chips = document.querySelectorAll('.g-chip');
    for (var c = 0; c < chips.length; c++) {
      var on = Number(chips[c].getAttribute('data-filter')) === state.filter;
      chips[c].className = 'g-chip' + (on ? ' on' : '');
      chips[c].setAttribute('aria-selected', on ? 'true' : 'false');
    }
    el('g-sort').value = state.sort;

    var crumb = el('g-crumb');
    if (state.folder) {
      var parts = state.folder.split('/');
      var html = '<button class="g-btn" id="g-crumb-up">' + esc(L.back) + '</button><span>' + esc(L.notebooks) + ' › </span>';
      var walked = '';
      for (var p = 0; p < parts.length; p++) {
        walked = walked ? walked + '/' + parts[p] : parts[p];
        html += p === parts.length - 1
          ? '<b>' + esc(parts[p]) + '</b>'
          : '<span>' + esc(parts[p]) + ' › </span>';
      }
      crumb.innerHTML = html;
      crumb.hidden = false;
      el('g-crumb-up').addEventListener('click', goUp);
    } else {
      crumb.innerHTML = '';
      crumb.hidden = true;
    }

    var items = visibleItems();
    var total = notebooks().length;
    renderGrid(items, total);
    renderNotice();
    updateAddButtons();
    loadCache();
  }

  function renderGrid(items, total) {
    var grid = el('g-grid');
    if (!grid) {
      grid = document.createElement('div');
      grid.className = 'g-grid';
      grid.id = 'g-grid';
      el('g-body').innerHTML = '';
      el('g-body').appendChild(grid);
    }
    if (!items.length) {
      var empty = total === 0 ? L.noNotebooks : (state.query.trim() ? L.noMatches : (state.folder ? L.folderEmpty : L.noNotebooks));
      grid.innerHTML = '<p class="g-hint">' + esc(empty) + '</p>';
      return;
    }
    var html = '';
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (item.type === 'folder') {
        html += '<button class="g-book folder" data-folder="' + esc(item.path) + '">' +
          '<div class="g-thumb">' + FOLDER_SVG + '</div>' +
          '<div class="g-book-meta"><span class="g-book-name">' + esc(item.name) + '</span>' +
          '<span class="g-book-sub">' + esc(L.folderCount.replace('{count}', String(item.count))) + '</span></div>' +
        '</button>';
        continue;
      }
      var nb = item.notebook;
      var sub = [L.pages.replace('{count}', String(nb.pageCount))];
      var when = fmtDate(nb.updatedAt);
      if (when) sub.push(when);
      html += '<button class="g-book" data-notebook="' + esc(nb.id) + '">' +
        '<div class="g-thumb" data-thumb="' + esc(nb.id) + '"><span class="g-placeholder">▤</span></div>' +
        '<div class="g-book-meta"><span class="g-book-name">' + esc(nb.name) + '</span>' +
        '<span class="g-book-sub">' + esc(sub.join(' · ')) + '</span></div>' +
      '</button>';
    }
    grid.innerHTML = html;
    grid.onclick = function (event) {
      var folder = event.target.closest && event.target.closest('[data-folder]');
      if (folder) { openFolder(folder.getAttribute('data-folder')); return; }
      var book = event.target.closest && event.target.closest('[data-notebook]');
      if (book) openReader(book.getAttribute('data-notebook'));
    };
    loadThumbs(items);
  }

  function loadThumbs(items) {
    var books = items.filter(function (item) { return item.type === 'notebook'; });
    var index = 0;
    function next() {
      if (index >= books.length || state.view !== 'library') return;
      var nb = books[index++].notebook;
      // A cover is read again only when its own notebook changes, not when any notebook does.
      api.grimoireThumbnail(state.linkId, nb.id, String(nb.updatedAt || '')).then(function (res) {
        if (res && res.ok) {
          var holder = document.querySelector('[data-thumb="' + nb.id + '"]');
          if (holder) holder.innerHTML = '<img alt="" src="' + res.dataUrl + '">';
        }
        next();
      }).catch(function () { next(); });
    }
    next();
    next();
  }

  function openFolder(path) {
    state.folder = path;
    state.query = '';
    el('g-search').value = '';
    renderLibrary();
  }
  function goUp() {
    var at = state.folder.lastIndexOf('/');
    state.folder = at < 0 ? '' : state.folder.slice(0, at);
    renderLibrary();
  }

  function loadCache() {
    if (!state.linkId) { state.cache = null; return; }
    api.grimoireCache(state.linkId).then(function (res) {
      if (!res || !res.ok) return;
      state.cache = res.cache || null;
      var node = el('g-cache');
      if (!node || !state.cache) return;
      if (state.cache.pages > 0) {
        node.textContent = L.cached.replace('{count}', String(state.cache.pages)) + (state.cache.bytes ? ' · ' + fmtSize(state.cache.bytes) : '');
      } else {
        node.textContent = '';
      }
    }).catch(function () {});
  }

  function refresh(force) {
    return api.grimoireStatus().then(function (status) {
      state.status = status || { links: [] };
      var link = currentLink();
      state.linkId = link ? link.id : null;
      renderBar();
      if (!link) {
        state.manifest = null;
        state.cache = null;
        closeReader();
        closeLive(true);
        showView('library');
        renderLibrary();
        return;
      }
      return api.grimoireManifest(link.id, !!force).then(function (res) {
        if (res && res.ok) {
          state.manifest = res.manifest;
        } else if (state.manifest && state.manifest.notebooks) {
          // The Kindle is away: keep the shelf the local copy already gave us, never blank it.
          state.manifest = Object.assign({}, state.manifest, { stale: true, cached: true });
        } else {
          state.manifest = { notebooks: [], revision: '', stale: true, cached: true, error: res && res.error };
        }
        if (state.folder && childFolders(state.folder).length === 0 && visibleItems().length === 0) state.folder = '';
        if (state.view === 'library') renderLibrary();
      });
    }).catch(function () {
      renderLibrary();
    });
  }

  function findDevices() {
    if (state.busy) return;
    state.busy = true;
    el('g-find').disabled = true;
    el('g-body').innerHTML = '<div class="g-card"><p class="g-hint"><span class="g-spinner"></span> ' + esc(L.searching) + '</p></div>';
    api.grimoireDiscover().then(function (res) {
      state.busy = false;
      el('g-find').disabled = false;
      if (!res || !res.ok) {
        el('g-body').innerHTML = '<div class="g-card g-empty"><h2>' + esc(errorText(res && res.error)) + '</h2></div>';
        return;
      }
      state.devices = res.devices || [];
      renderDevices(state.devices);
    }).catch(function () {
      state.busy = false;
      el('g-find').disabled = false;
      renderLibrary();
    });
  }

  function pairBegin(deviceId) {
    state.busy = true;
    api.grimoirePairBegin(deviceId).then(function (res) {
      state.busy = false;
      if (!res || !res.ok) {
        el('g-code-error').textContent = errorText(res && res.error);
        return;
      }
      state.pendingDevice = res.device;
      el('g-code-error').textContent = '';
      el('g-code-input').value = '';
      el('g-code-modal').classList.add('open');
      el('g-code-input').focus();
    });
  }

  function submitCode() {
    var code = el('g-code-input').value.replace(/\\D/g, '');
    if (code.length !== 6) {
      el('g-code-error').textContent = errorText('grimoire-code-invalid');
      return;
    }
    el('g-code-submit').disabled = true;
    api.grimoirePairFinish(code).then(function (res) {
      el('g-code-submit').disabled = false;
      if (!res || !res.ok) {
        el('g-code-error').textContent = errorText(res && res.error);
        return;
      }
      el('g-code-modal').classList.remove('open');
      state.pendingDevice = null;
      state.linkId = res.link && res.link.id;
      refresh(true);
    });
  }

  function unlink() {
    var link = currentLink();
    if (!link) return;
    if (!window.confirm(L.unlinkConfirm.replace('{name}', link.name))) return;
    api.grimoireUnlink(link.id).then(function () {
      state.linkId = null;
      state.manifest = null;
      state.cache = null;
      state.folder = '';
      closeReader();
      closeLive(true);
      showView('library');
      refresh(true);
    });
  }

  function addPdf() {
    if (!state.linkId || state.sending) return;
    state.sending = true;
    updateAddButtons();
    showNotice(L.sendingPdf.replace('{name}', 'PDF'));
    api.grimoireAddPdf(state.linkId).then(function (res) {
      state.sending = false;
      updateAddButtons();
      if (!res || (res.ok && res.canceled)) {
        showNotice('');
        return;
      }
      if (!res.ok) {
        showNotice(errorText(res.error), true);
        return;
      }
      showNotice(L.sentPdf.replace('{name}', res.name || 'PDF'));
      refresh(true);
    }).catch(function () {
      state.sending = false;
      updateAddButtons();
      showNotice(L.pdfMissing, true);
    });
  }

  // --- A notebook, on this page -------------------------------------------

  function openReader(notebookId) {
    var nb = null;
    for (var i = 0; i < notebooks().length; i++) {
      if (notebooks()[i].id === notebookId) nb = notebooks()[i];
    }
    if (!nb) return;
    closeLive(true);
    state.reader = { notebook: nb, page: 1 };
    showView('reader');
    el('g-reader-title').textContent = nb.name;
    el('g-reader-page').max = String(nb.pageCount);
    el('g-reader-page').value = '1';
    el('g-reader-total').textContent = '/ ' + nb.pageCount;
    renderReaderNav();
    loadReaderPage();
  }

  function renderReaderNav() {
    var reader = state.reader;
    if (!reader) return;
    el('g-reader-prev').disabled = reader.page <= 1;
    el('g-reader-next').disabled = reader.page >= reader.notebook.pageCount;
    el('g-reader-page').value = String(reader.page);
  }

  function loadReaderPage() {
    var reader = state.reader;
    if (!reader) return;
    var seq = ++state.readerSeq;
    var img = el('g-reader-img');
    img.hidden = true;
    img.removeAttribute('src');
    el('g-reader-msg').hidden = false;
    el('g-reader-msg').innerHTML = '<span class="g-spinner"></span> ' + esc(L.loading);
    renderReaderNav();
    // A page never leaves the spinner up for good, whatever the Kindle does.
    var watchdog = setTimeout(function () {
      if (!state.reader || state.readerSeq !== seq || el('g-reader-msg').hidden) return;
      el('g-reader-msg').textContent = L.offline;
    }, 15000);
    api.grimoirePage(state.linkId, reader.notebook.id, reader.page).then(function (res) {
      clearTimeout(watchdog);
      if (!state.reader || state.readerSeq !== seq) return;
      if (!res || !res.ok) {
        el('g-reader-msg').hidden = false;
        el('g-reader-msg').textContent = errorText(res && res.error);
        return;
      }
      el('g-reader-msg').hidden = true;
      img.src = res.dataUrl;
      img.hidden = false;
    }).catch(function () {
      clearTimeout(watchdog);
      if (state.readerSeq !== seq) return;
      el('g-reader-msg').hidden = false;
      el('g-reader-msg').textContent = L.offline;
    });
  }

  function setReaderPage(page) {
    var reader = state.reader;
    if (!reader) return;
    var next = Math.floor(Number(page));
    if (!Number.isFinite(next)) { renderReaderNav(); return; }
    next = Math.max(1, Math.min(reader.notebook.pageCount, next));
    if (next === reader.page) { renderReaderNav(); return; }
    reader.page = next;
    loadReaderPage();
  }
  function stepReader(delta) {
    if (!state.reader) return;
    setReaderPage(state.reader.page + delta);
  }
  function closeReader() {
    state.reader = null;
    state.readerSeq += 1;
    el('g-reader-img').removeAttribute('src');
    if (state.view === 'reader') showView('library');
  }

  // --- Live view: the Kindle's own stream (Share > Live), through the link --

  function LiveFrames() {
    this.parts = [];
    this.size = 0;
  }
  LiveFrames.prototype.push = function (chunk) {
    if (!chunk || !chunk.length) return [];
    var bytes = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    this.parts.push(bytes);
    this.size += bytes.length;
    var out = [];
    for (;;) {
      if (this.size < 5) break;
      var all = new Uint8Array(this.size);
      var at = 0;
      for (var i = 0; i < this.parts.length; i++) { all.set(this.parts[i], at); at += this.parts[i].length; }
      var len = all[0] | all[1] << 8 | all[2] << 16 | (all[3] << 24 >>> 0);
      if (len < 1 || len > 64 * 1024 * 1024) { this.parts = []; this.size = 0; throw new Error('bad frame'); }
      if (this.size < 4 + len) break;
      out.push({ type: all[4], body: all.subarray(5, 4 + len), head: all });
      this.parts = [all.subarray(4 + len)];
      this.size = all.length - 4 - len;
    }
    return out;
  };

  function u16(body, at) { return body[at] | body[at + 1] << 8; }

  function liveCanvas() { return el('g-live-canvas'); }

  // Where the Kindle's pen is, as its last pen frame said: {x, y, touch} in the screen's pixels.
  var livePenAt = null;
  // The front light's warmth (255: no warm light) and Invert colors the Kindle last reported.
  var liveWarm = 255;
  var liveInv = false;

  // The Kindle's screen at its own aspect ratio, as large as the window allows, no cropping.
  function liveFit() {
    var frame = el('g-live-frame');
    var canvas = liveCanvas();
    var stage = el('g-live-stage');
    if (!frame || !canvas || !stage || !canvas.width || !canvas.height || frame.hidden) return;
    var availW = Math.max(64, stage.clientWidth - 24);
    var availH = Math.max(64, stage.clientHeight - 24);
    var scale = Math.min(availW / canvas.width, availH / canvas.height);
    if (!Number.isFinite(scale) || scale <= 0) return;
    frame.style.width = Math.round(canvas.width * scale) + 'px';
    frame.style.height = Math.round(canvas.height * scale) + 'px';
    placePen(); // (the dot is sized from this window, so it follows the frame)
  }
  window.addEventListener('resize', liveFit);

  function liveHello(body, gen) {
    var w = u16(body, 2);
    var h = u16(body, 4);
    if (!w || !h) return;
    // A new stream: the Kindle's own look is unknown until its first state frame, and no pen.
    liveWarm = 255;
    liveInv = false;
    liveLook(liveInv, liveWarm);
    livePenAt = null;
    el('g-live-pen').className = 'pen';
    var canvas = liveCanvas();
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    el('g-live-frame').hidden = false;
    el('g-live-msg').hidden = true;
    for (var i = 0; i < 3; i++) {
      var layer = el('g-live-layer-' + i);
      layer.hidden = true;
      layer.width = 1;
      layer.height = 1;
    }
    liveFit();
    setTimeout(liveFit, 60);
    return gen;
  }

  // Tiles decode asynchronously: paint them in the order they arrived, so an older patch never
  // lands on top of a newer one (which shows as stale, torn parts of the screen).
  function liveQueued(draw) {
    state.liveQueue = (state.liveQueue || Promise.resolve()).then(draw).catch(function () {});
  }

  function liveTile(body, gen) {
    if (gen !== state.liveGen) return;
    var x = u16(body, 0), y = u16(body, 2), w = u16(body, 4), h = u16(body, 6);
    if (!w || !h || body.length <= 8) return;
    var png = body.subarray(8);
    var image = new Blob([png], { type: 'image/png' });
    createImageBitmap(image).then(function (bitmap) {
      liveQueued(function () {
        if (gen !== state.liveGen) { bitmap.close && bitmap.close(); return; }
        var ctx = liveCanvas().getContext('2d');
        ctx.drawImage(bitmap, x, y, w, h);
        bitmap.close && bitmap.close();
      });
    }).catch(function () {});
  }

  function liveLayer(body, gen) {
    if (gen !== state.liveGen) return;
    var index = body[0];
    if (index > 2) return;
    var x = u16(body, 2), y = u16(body, 4), w = u16(body, 6), h = u16(body, 8);
    var layer = el('g-live-layer-' + index);
    if (!w || !h || body.length <= 10) {
      layer.hidden = true;
      return;
    }
    var png = body.subarray(10);
    var frame = el('g-live-frame');
    var screen = liveCanvas();
    createImageBitmap(new Blob([png], { type: 'image/png' })).then(function (bitmap) {
      if (gen !== state.liveGen) { bitmap.close && bitmap.close(); return; }
      layer.width = w;
      layer.height = h;
      var ctx = layer.getContext('2d');
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close && bitmap.close();
      // The layer sits where it does on the screen, as a share of the picture: the canvas is
      // scaled by CSS, and so is what is over it.
      layer.style.left = (x / screen.width * 100) + '%';
      layer.style.top = (y / screen.height * 100) + '%';
      layer.style.width = (w / screen.width * 100) + '%';
      layer.style.height = (h / screen.height * 100) + '%';
      layer.hidden = false;
      frame.hidden = false;
    }).catch(function () {});
  }

  // The front light's color at a warmth (0..24, the Kindle's amber level): 6500 K at 0 (white, the
  // color is taken relative to it) to 2400 K at the warmest, in even steps of mireds, as the eye
  // sees them (Tanner Helland's fit of the blackbody colors), which is the light Share's Live view
  // draws the Kindle's screen in.
  function lightColor(level) {
    function rgb(kelvin) {
      var t = kelvin / 100;
      return [255, 99.4708025861 * Math.log(t) - 161.1195681661,
        t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307];
    }
    var w = Math.min(Math.max(Number(level) || 0, 0), 24) / 24;
    var c = rgb(1e6 / (1e6 / 6500 + (1e6 / 2400 - 1e6 / 6500) * w));
    var white = rgb(6500);
    return c.map(function (v, i) {
      return Math.round(Math.min(255, Math.max(0, v * 255 / white[i])));
    });
  }

  // The Kindle's screen as it looks on the device: inverted colors over everything on it (the page,
  // the toolbar, the clock, a toast), and the front light's warmth on the paper (255: a Kindle with
  // no warm light). The pen keeps its own color over the light, as on Share's Live view.
  function liveLook(inverted, warmth) {
    var pic = el('g-live-pic');
    if (pic) pic.className = 'g-live-pic' + (inverted ? ' inverted' : '');
    var light = warmth === 255 || warmth === null || warmth === undefined ? [255, 255, 255] : lightColor(warmth);
    var node = el('g-live-light');
    if (!node) return;
    node.style.background = 'rgb(' + light.join(',') + ')';
    node.hidden = light[1] === 255 && light[2] === 255;
  }

  function liveState(body) {
    var linkState = body[0] || 0;
    // (a frame that says only the state leaves the look as it was)
    if (body.length >= 2) liveInv = !!body[1];
    if (body.length >= 3) liveWarm = body[2];
    liveLook(liveInv, liveWarm);
    if (linkState === 3) { liveEnded(L.liveEnded); return; }
    if (linkState !== 0) {
      // Asleep, pairing or ended: the pen is not on the screen to show.
      livePenAt = null;
      el('g-live-pen').className = 'pen';
    }
    if (linkState === 1) el('g-live-note').textContent = L.liveAsleep;
    else if (linkState === 0) el('g-live-note').textContent = L.liveHint;
  }

  // The Kindle's pen, drawn as Share draws it: a dot in its own color with a light edge and a dark
  // one around it, so it shows on paper, on ink and on an inverted page alike; smaller and solid
  // while it touches, and see-through while it hovers. Its size is this window's, not the screen's:
  // four of the screen's pixels across (three touching) scaled to the frame, and never a speck.
  function livePen(body) {
    if (!body || body.length < 5) return;
    if (!body[4]) { livePenAt = null; el('g-live-pen').className = 'pen'; return; }
    livePenAt = { x: u16(body, 0), y: u16(body, 2), touch: body[4] === 2 };
    placePen();
  }

  function placePen() {
    var pen = el('g-live-pen');
    var frame = el('g-live-frame');
    var screen = liveCanvas();
    if (!pen || !frame || !screen.width || !frame.clientWidth) {
      if (pen) pen.className = 'pen';
      return;
    }
    if (!livePenAt) { pen.className = 'pen'; return; }
    var unit = Math.max(frame.clientWidth / screen.width, 0.5); // (the screen's pixels, this window's)
    var radius = (livePenAt.touch ? 3 : 4) * unit;
    var edge = Math.max(1, Math.round(unit));
    pen.className = 'pen on' + (livePenAt.touch ? '' : ' hover');
    pen.style.left = (livePenAt.x / screen.width * 100) + '%';
    pen.style.top = (livePenAt.y / screen.height * 100) + '%';
    pen.style.width = pen.style.height = (radius * 2) + 'px';
    pen.style.boxShadow = '0 0 0 ' + edge + 'px rgba(255,255,255,.9), 0 0 0 ' +
      (edge * 2 + 1) + 'px rgba(0,0,0,.45)';
  }

  function openLive() {
    if (!state.linkId || state.live) return;
    // (a notebook open under it is put away: Live view is the whole view, as the Kindle's is)
    state.reader = null;
    state.readerSeq += 1;
    // A counter that only grows: a draw queued by an earlier Live view is always stale.
    state.live = { frames: new LiveFrames(), gen: state.liveGen || 0, unsubscribe: null, stopped: false };
    state.liveQueue = null;
    el('g-live-frame').hidden = true;
    el('g-live-msg').hidden = false;
    el('g-live-msg').innerHTML = '<span class="g-spinner"></span> ' + esc(L.liveStarting);
    el('g-live-note').textContent = L.liveHint;
    el('g-live-pen').className = 'pen';
    showView('live');

    var linkId = state.linkId;
    var live = state.live;
    live.unsubscribe = api.onGrimoireLive(function (chunk) {
      if (state.live !== live) return;
      var frames;
      try { frames = live.frames.push(chunk); } catch (e) { liveEnded(L.liveEnded); return; }
      for (var i = 0; i < frames.length; i++) {
        var frame = frames[i];
        if (frame.type === 1) {
          state.liveGen = ++live.gen;
          liveHello(frame.body, live.gen);
        } else if (frame.type === 2) {
          liveTile(frame.body, live.gen);
        } else if (frame.type === 5) {
          liveState(frame.body);
        } else if (frame.type === 6) {
          livePen(frame.body);
        } else if (frame.type === 9) {
          liveLayer(frame.body, live.gen);
        }
      }
    }, function (error) {
      if (state.live !== live) return;
      liveEnded(error && error !== 'grimoire-live-ended' ? errorText(error) : L.liveEnded);
    });
    api.grimoireLiveStart(linkId).then(function (res) {
      if (state.live !== live) return;
      if (!res || !res.ok) liveEnded(errorText(res && res.error));
    }).catch(function () {
      if (state.live !== live) return;
      liveEnded(L.offline);
    });
  }

  function liveEnded(message) {
    var live = state.live;
    if (!live) return;
    if (live.unsubscribe) { try { live.unsubscribe(); } catch (e) {} live.unsubscribe = null; }
    live.stopped = true;
    if (state.linkId) api.grimoireLiveStop(state.linkId).catch(function () {});
    el('g-live-msg').hidden = false;
    el('g-live-msg').innerHTML = esc(message);
    el('g-live-frame').hidden = true;
  }

  function closeLive(silent) {
    var live = state.live;
    if (!live) return;
    state.live = null;
    if (live.unsubscribe) { try { live.unsubscribe(); } catch (e) {} }
    if (state.linkId) api.grimoireLiveStop(state.linkId).catch(function () {});
    el('g-live-frame').hidden = true;
    el('g-live-pen').className = 'pen';
    livePenAt = null;
    if (!silent && state.view === 'live') showView('library');
  }

  // --- Wiring --------------------------------------------------------------

  el('g-find').addEventListener('click', findDevices);
  el('g-refresh').addEventListener('click', function () { refresh(true); });
  el('g-live-open').addEventListener('click', openLive);
  el('g-live-back').addEventListener('click', function () { closeLive(false); });
  el('g-unlink').addEventListener('click', unlink);
  el('g-reader-back').addEventListener('click', closeReader);
  el('g-reader-prev').addEventListener('click', function () { stepReader(-1); });
  el('g-reader-next').addEventListener('click', function () { stepReader(1); });
  el('g-reader-page').addEventListener('change', function () { setReaderPage(this.value); });
  el('g-search').addEventListener('input', function () {
    state.query = this.value;
    if (state.view === 'library') renderLibrary();
  });
  el('g-sort').addEventListener('change', function () {
    state.sort = this.value;
    if (state.view === 'library') renderLibrary();
  });
  var chipButtons = document.querySelectorAll('.g-chip');
  for (var c = 0; c < chipButtons.length; c++) {
    chipButtons[c].addEventListener('click', function (event) {
      state.filter = Number(event.currentTarget.getAttribute('data-filter')) || 0;
      if (state.view === 'library') renderLibrary();
    });
  }
  el('g-library').addEventListener('click', function (event) {
    if (event.target.closest && event.target.closest('[data-add-pdf]')) addPdf();
  });
  el('g-code-cancel').addEventListener('click', function () {
    el('g-code-modal').classList.remove('open');
    state.pendingDevice = null;
  });
  el('g-code-submit').addEventListener('click', submitCode);
  el('g-code-input').addEventListener('keydown', function (event) {
    if (event.key === 'Enter') submitCode();
  });
  // A page nobody is looking at does not watch the Kindle: Live view stops (the Kindle is told, so
  // its streams are not kept up for a tab that has gone somewhere else).
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state.live) closeLive(false);
  });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      if (state.view === 'live') closeLive(false);
      else if (state.view === 'reader') closeReader();
      else el('g-code-modal').classList.remove('open');
    } else if (state.view === 'reader' && event.key === 'ArrowLeft') stepReader(-1);
    else if (state.view === 'reader' && event.key === 'ArrowRight') stepReader(1);
  });

  setInterval(function () {
    if (document.hidden) return;
    if (!state.status.links.length) return;
    if (state.view !== 'library') return;
    refresh(false);
  }, 60000);

  refresh(false);
})();
</script>
</body>
</html>`;
}

module.exports = { buildGrimoirePage };
