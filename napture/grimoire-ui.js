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

function sharedCss() {
  try {
    return require('./src/components/shared-ui').getSharedThemeCss();
  } catch (e) {
    return '';
  }
}

// Applies the window's dynamic-background tone to this system page.
function systemPageThemeScript() {
  try {
    return require('./src/components/shared-ui').getSystemPageThemeScript();
  } catch (e) {
    return '';
  }
}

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
  background: var(--bg-app, #12131a);
  color: var(--text-primary, #f4f4f8);
  font-family: var(--font-main, system-ui, sans-serif);
  font-size: 13px;
  -webkit-font-smoothing: antialiased;
}
.g-wrap { max-width: 1180px; margin: 0 auto; padding: 24px 28px 48px; }
.g-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 20px; }
.g-heading { margin-right: auto; min-width: 0; }
.g-heading h1 { font-size: 17px; font-weight: 650; letter-spacing: -0.2px; }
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
  border: 1px solid var(--border-color, #2a2a36); border-radius: 11px; background: var(--bg-app, #12131a);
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
  color: var(--text-primary, #f4f4f8); background: var(--bg-app, #12131a);
  border: 1px solid var(--border-color, #2a2a36); border-radius: 9px; outline: none;
}
.g-search:focus { border-color: var(--accent, #7f8cff); }
.g-foot { display: flex; justify-content: flex-end; margin-top: 14px; min-height: 14px; }
.g-cache { font-size: 11px; color: #7dd3fc; }
.g-crumb { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 16px 0 0; font-size: 12px; color: var(--text-secondary, #9a9aac); }
.g-crumb b { color: var(--text-primary, #f4f4f8); font-weight: 600; }
.g-crumb .g-btn { padding: 5px 10px; }
.g-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 16px; margin-top: 18px;
}
.g-book {
  text-align: left; padding: 0; overflow: hidden; cursor: pointer; font: inherit;
  background: var(--bg-app, #12131a); border: 1px solid var(--border-color, #2a2a36);
  border-radius: 13px; transition: transform .15s ease, border-color .15s ease;
}
.g-book:hover { transform: translateY(-2px); border-color: #3f3f52; }
.g-thumb {
  aspect-ratio: 3 / 4; width: 100%; display: grid; place-items: center;
  background: #0b0b10; overflow: hidden; position: relative;
}
.g-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.g-thumb .g-placeholder { color: #4b4b5c; font-size: 26px; }
.g-book.folder .g-thumb { background: #f6f3eb; }
.g-book.folder .g-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.g-book.folder .g-thumb svg { width: 46%; height: auto; color: #8b8577; opacity: .9; }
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

/* Live view: Share's own page, in a native view over this pane (main/grimoire-live.js). The page
   draws itself, so the pane is only the dark frame the view is measured against: no padding or
   border, which would be covered by the view anyway. */
.g-live-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
.g-live-head strong { font-size: 14px; }
.g-live-note { font-size: 11px; color: var(--text-secondary, #9a9aac); margin-right: auto; }
.g-live-stage {
  position: relative; height: calc(100vh - 178px); min-height: 260px;
  display: flex; align-items: center; justify-content: center;
  background: #0b0b10; border-radius: 14px; overflow: hidden;
}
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
/* The number both screens show while pairing: large, so it is read and compared, never typed. */
.g-number {
  margin: 18px 0 6px; padding: 12px 14px; font-size: 34px; font-weight: 650; letter-spacing: 4px;
  text-align: center; font-variant-numeric: tabular-nums; color: var(--text-primary, #f4f4f8);
  background: var(--bg-app, #12131a); border: 1px solid var(--border-color, #2a2a36); border-radius: 10px;
}
.g-pair-step { min-height: 38px; margin: 10px 0 8px; }
.g-device-old { font-size: 11px; color: #fcd34d; max-width: 46ch; text-align: right; line-height: 1.5; }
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
      <input class="g-search" id="g-search" type="search" placeholder="${L.search}">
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
    // The pairing on screen: { seq, stage: 'begin' | 'reveal' | 'compare' | 'confirm' }, or null.
    pair: null,
    pairSeq: 0,
    unpaired: null,
    repair: false,
    watching: '',
    filter: 0,
    folder: '',
    query: '',
    sort: 'name',
    cache: null,
    thumbs: {},
    faces: {},
    faceLoading: {},
    gridSig: '',
    sending: false,
    pdfAsking: false,
    pdfWatch: null,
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
  // A failure's text: the link protocol's own English sentence when the main process sent one (the
  // module's messages are fixed text, shown as they are), else Napture's own for its code.
  function errorText(code, message) {
    if (message) return String(message);
    return (L.errors && L.errors[code]) || L.offline;
  }
  function errorOf(res) {
    return errorText(res && res.error, res && res.message);
  }
  // Failures that Pair again answers: the Kindle does not recognise this computer, or this computer
  // cannot open its own pairing key. The pairing is kept until the user decides (the Kindle's word
  // is not authenticated).
  function needsPairing(code) {
    return code === 'grimoire-unknown-peer' || code === 'grimoire-key-unreadable';
  }
  // An error in its place. One that Pair again answers comes with the button, and the shelf goes on
  // offering it until this computer is paired again.
  function showError(node, code, message) {
    node.textContent = errorText(code, message);
    if (!needsPairing(code)) return;
    state.unpaired = { code: code, message: message || '' };
    var button = document.createElement('button');
    button.className = 'g-btn';
    button.setAttribute('data-repair', '1');
    button.textContent = L.pairAgain;
    node.appendChild(document.createTextNode(' '));
    node.appendChild(button);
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
  function manifestFolders() { return (state.manifest && state.manifest.folders) || []; }

  // The look the Kindle's folder-looks.ini gives a folder, carried in its manifest: its icon's name
  // (library.rs's FOLDER_ICONS) or a picture. Empty for a folder with neither: the plain folder.
  function lookFor(path) {
    var list = manifestFolders();
    for (var i = 0; i < list.length; i++) {
      if (list[i].path === path) return list[i];
    }
    return { path: path, icon: '', picture: '' };
  }
  // Every folder the Kindle's home knows, empty ones included (a folder a notebook names may be old
  // to the manifest, so both are read).
  function allFolderPaths() {
    var seen = {};
    var out = [];
    function add(value) {
      var f = normFolder(value);
      if (!f || seen[f]) return;
      seen[f] = true;
      out.push(f);
    }
    for (var i = 0; i < manifestFolders().length; i++) add(manifestFolders()[i].path);
    for (var n = 0; n < notebooks().length; n++) add(notebooks()[n].folder);
    return out;
  }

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
    var all = allFolderPaths();
    for (var i = 0; i < all.length; i++) {
      var f = all[i];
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

  function showNotice(text, isError, sticky) {
    state.notice = text || '';
    state.noticeError = !!isError;
    if (state.noticeTimer) { clearTimeout(state.noticeTimer); state.noticeTimer = null; }
    renderNotice();
    // (a sticky notice says what the shelf is waiting for: it goes when that is over, not on a timer)
    if (state.notice && !sticky) {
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

  // Pairings made with Grimoire 2.4 were removed: said in the pairing card until a Kindle is paired again.
  function repairNote() {
    return state.status && state.status.repairNotice ? '<p class="g-banner">' + esc(L.repairNotice) + '</p>' : '';
  }

  function renderEmptyDevices() {
    return '<div class="g-card g-empty">' + repairNote() +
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
    // Only a Kindle whose pairing card is open is listed to pair with: say where the card is first.
    // A Kindle still on Grimoire 2.4 is listed with what to do, and no Pair button.
    var html = '<div class="g-card">' + repairNote() + '<h2>' + esc(L.find) + '</h2>' +
      '<p class="g-hint">' + esc(L.pairHint) + '</p><div class="g-list">';
    for (var i = 0; i < devices.length; i++) {
      var device = devices[i];
      var old = device.kind === 'old-kindle';
      html += '<div class="g-device">' +
        '<div class="g-device-info"><strong>' + esc(device.name) + '</strong>' +
        '<span>' + esc(old ? device.host : device.host + ':' + device.port) + '</span></div>' +
        (old
          ? '<span class="g-device-old" data-old-kindle="' + esc(device.id) + '">' + esc(device.message) + '</span>'
          : '<button class="g-btn primary" data-pair-device="' + esc(device.id) + '"' + (state.busy || state.pair ? ' disabled' : '') + '>' + esc(L.pair) + '</button>') +
      '</div>';
    }
    html += '</div><p class="g-hint g-error" id="g-pair-error" role="alert"></p>' +
      (state.repair ? '<div class="g-dialog-actions"><button class="g-btn" id="g-repair-cancel">' + esc(L.cancel) + '</button></div>' : '') +
      '</div>';
    el('g-body').innerHTML = html;
    if (state.repair) el('g-repair-cancel').addEventListener('click', function () { endRepair(''); });
    var buttons = el('g-body').querySelectorAll('[data-pair-device]');
    for (var b = 0; b < buttons.length; b++) {
      buttons[b].addEventListener('click', function (event) {
        var id = event.currentTarget.getAttribute('data-pair-device');
        if (!state.busy && !state.pair) pairStart(id);
      });
    }
  }
  function setPairButtons(disabled) {
    var buttons = document.querySelectorAll('[data-pair-device]');
    for (var i = 0; i < buttons.length; i++) buttons[i].disabled = disabled;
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
        var paths = allFolderPaths();
        for (i = 0; i < paths.length; i++) {
          if (folderLeaf(paths[i]).toLowerCase().indexOf(query) >= 0) folders.push(paths[i]);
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
      items.push({ type: 'folder', path: folders[i], name: folderLeaf(folders[i]), count: folderCount(folders[i]), look: lookFor(folders[i]) });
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
    // (Pair again holds the body, with the Kindles it found, until it is done or cancelled)
    if (state.repair) return;
    var link = currentLink();
    if (!link) {
      el('g-crumb').hidden = true;
      el('g-banner').innerHTML = '';
      state.gridSig = '';
      state.cache = null;
      renderCache();
      el('g-body').innerHTML = renderEmptyDevices();
      return;
    }
    var manifest = state.manifest;
    // What stops the link (an older or newer Grimoire, the link off on the Kindle) says so in the
    // module's words; a pairing the Kindle no longer recognises adds Pair again.
    var blocked = manifest && manifest.stale && /^grimoire-(old-kindle|newer-kindle|off|refused|locked)$/.test(String(manifest.error || ''));
    el('g-banner').innerHTML = state.unpaired
      ? '<div class="g-banner">' + esc(errorText(state.unpaired.code, state.unpaired.message)) + ' <button class="g-btn" data-repair="1">' + esc(L.pairAgain) + '</button></div>'
      : blocked
        ? '<div class="g-banner">' + esc(errorText(manifest.error, manifest.message)) + '</div>'
        : manifest && manifest.stale && manifest.notebooks && manifest.notebooks.length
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
    // Empty folders count as a library too: the hint must not say it is empty when one is shown.
    var total = notebooks().length + allFolderPaths().length;
    renderGrid(items, total);
    renderNotice();
    updateAddButtons();
    renderCache();
    loadCache();
  }

  function thumbKey(nb) {
    return (state.linkId || '') + ':' + nb.id + ':' + String(nb.updatedAt || '');
  }
  function faceKey(path) {
    var look = lookFor(path);
    return (state.linkId || '') + ':' + path + ':' + look.icon + ':' + look.picture;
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
    // The same shelf is drawn once: a refresh every twenty seconds must not rebuild covers (or ask
    // for them again) when nothing in the listing changed. A changed cover, name, count or folder
    // face changes the stamp and the grid is drawn again.
    var sig = (state.linkId || '') + '|' + state.filter + '|' + state.folder + '|' + state.query + '|' + state.sort + '|' +
      items.map(function (item) {
        return item.type === 'folder'
          ? 'f:' + item.path + ':' + item.name + ':' + item.count + ':' + (item.look ? item.look.icon + ':' + item.look.picture : '')
          : 'n:' + item.notebook.id + ':' + item.notebook.name + ':' + item.notebook.pageCount + ':' + item.notebook.updatedAt;
      }).join('\\n');
    if (state.gridSig === sig) {
      loadFaces(items);
      return;
    }
    state.gridSig = sig;
    if (!items.length) {
      var empty = total === 0 ? L.noNotebooks : (state.query.trim() ? L.noMatches : (state.folder ? L.folderEmpty : L.noNotebooks));
      grid.innerHTML = '<p class="g-hint">' + esc(empty) + '</p>';
      return;
    }
    var html = '';
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (item.type === 'folder') {
        var face = state.faces[faceKey(item.path)];
        html += '<button class="g-book folder" data-folder="' + esc(item.path) + '">' +
          '<div class="g-thumb" data-folder-thumb="' + esc(item.path) + '">' +
            (face ? '<img alt="" src="' + face + '">' : FOLDER_SVG) +
          '</div>' +
          '<div class="g-book-meta"><span class="g-book-name">' + esc(item.name) + '</span>' +
          '<span class="g-book-sub">' + esc(L.folderCount.replace('{count}', String(item.count))) + '</span></div>' +
        '</button>';
        continue;
      }
      var nb = item.notebook;
      var sub = [L.pages.replace('{count}', String(nb.pageCount))];
      var when = fmtDate(nb.updatedAt);
      if (when) sub.push(when);
      var thumb = state.thumbs[thumbKey(nb)];
      html += '<button class="g-book" data-notebook="' + esc(nb.id) + '">' +
        '<div class="g-thumb" data-thumb="' + esc(nb.id) + '">' +
          (thumb ? '<img alt="" src="' + thumb + '">' : '<span class="g-placeholder">▤</span>') +
        '</div>' +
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
    loadFaces(items);
  }

  function folderHolder(path) {
    var nodes = document.querySelectorAll('[data-folder-thumb]');
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].getAttribute('data-folder-thumb') === path) return nodes[i];
    }
    return null;
  }

  // Covers and folder faces are read once and kept while the page is open. A refresh asks only for
  // the ones it has never seen, two at a time: nothing already drawn is replaced, so the shelf never
  // flickers, and the Kindle is not asked for a cover it has already given.
  function loadFaces(items) {
    var linkId = state.linkId;
    if (!linkId) return;
    var jobs = [];
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      if (item.type === 'folder') {
        var key = faceKey(item.path);
        if (state.faces[key] || state.faceLoading[key]) continue;
        var look = lookFor(item.path);
        jobs.push({ kind: 'face', key: key, path: item.path, version: look.icon + '|' + look.picture });
      } else {
        var tkey = thumbKey(item.notebook);
        if (state.thumbs[tkey] || state.faceLoading[tkey]) continue;
        jobs.push({ kind: 'thumb', key: tkey, notebook: item.notebook });
      }
    }
    var at = 0;
    function run(job) {
      state.faceLoading[job.key] = true;
      var request;
      if (job.kind === 'face') {
        request = api.grimoireFolderFace(linkId, job.path, job.version).then(function (res) {
          if (!res || !res.ok || !res.dataUrl) return;
          state.faces[job.key] = res.dataUrl;
          var holder = folderHolder(job.path);
          if (holder) holder.innerHTML = '<img alt="" src="' + res.dataUrl + '">';
        });
      } else {
        request = api.grimoireThumbnail(linkId, job.notebook.id, String(job.notebook.updatedAt || '')).then(function (res) {
          if (!res || !res.ok || !res.dataUrl) return;
          state.thumbs[job.key] = res.dataUrl;
          var holder = document.querySelector('[data-thumb="' + job.notebook.id + '"]');
          if (holder) holder.innerHTML = '<img alt="" src="' + res.dataUrl + '">';
        });
      }
      request.catch(function () {}).then(function () {
        delete state.faceLoading[job.key];
        next();
      });
    }
    function next() {
      if (at >= jobs.length || state.view !== 'library' || state.linkId !== linkId) return;
      run(jobs[at++]);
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

  function renderCache() {
    var node = el('g-cache');
    if (!node) return;
    var cache = state.cache;
    if (!cache || !cache.pages) { node.textContent = ''; return; }
    node.textContent = L.cached + (cache.bytes ? ' · ' + fmtSize(cache.bytes) : '');
  }

  function loadCache() {
    var linkId = state.linkId;
    if (!linkId) { state.cache = null; renderCache(); return; }
    api.grimoireCache(linkId).then(function (res) {
      // An answer for the Kindle that was shown when it was asked is the only one that shows.
      if (state.linkId !== linkId) return;
      state.cache = res && res.ok ? res.cache || null : null;
      renderCache();
    }).catch(function () {});
  }

  function refresh(force) {
    return api.grimoireStatus().then(function (status) {
      state.status = status || { links: [] };
      var link = currentLink();
      if (state.linkId !== (link ? link.id : null)) {
        // Another Kindle (or none): its own covers, faces and saved size, never the last one's.
        state.cache = null;
        state.gridSig = '';
      }
      state.linkId = link ? link.id : null;
      renderBar();
      watchKindle();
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
        // The Kindle no longer recognising this computer (or this computer not opening its own
        // pairing key): the shelf says so, with Pair again.
        var code = res ? (res.ok ? res.manifest && res.manifest.error : res.error) : '';
        var message = res ? (res.ok ? res.manifest && res.manifest.message : res.message) : '';
        state.unpaired = needsPairing(code) ? { code: code, message: message || '' } : null;
        if (res && res.ok) {
          // A listing overtaken on its way here never puts back a library the Kindle has already grown
          // (a forced look and the shelf's own minute can be in flight together).
          var seen = Number(res.manifest && res.manifest.fetchedAt) || 0;
          if (!state.manifest || seen >= (Number(state.manifest.fetchedAt) || 0)) state.manifest = res.manifest;
        } else if (state.manifest && state.manifest.notebooks) {
          // The Kindle is away: keep the shelf the local copy already gave us, never blank it.
          state.manifest = Object.assign({}, state.manifest, { stale: true, cached: true });
        } else {
          state.manifest = { notebooks: [], revision: '', stale: true, cached: true, error: res && res.error, message: res && res.message };
        }
        if (state.folder && childFolders(state.folder).length === 0 && visibleItems().length === 0) state.folder = '';
        if (state.view === 'library') renderLibrary();
      });
    }).catch(function () {
      renderLibrary();
    });
  }

  // While this page shows a Kindle and is in front, the link holds a request on that Kindle that
  // answers as soon as its library changes (onGrimoireChanged then reads the listing again).
  function watchKindle() {
    if (!api.grimoireWatch) return;
    var want = state.linkId && !document.hidden ? state.linkId : '';
    if (want === state.watching) return;
    state.watching = want;
    api.grimoireWatch(want, !!want).catch(function () {});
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
        if (endRepair(errorOf(res))) return;
        el('g-body').innerHTML = '<div class="g-card g-empty"><h2>' + esc(errorOf(res)) + '</h2></div>';
        return;
      }
      state.devices = res.devices || [];
      if (!state.devices.length && endRepair(L.noDevices)) return;
      renderDevices(state.devices);
    }).catch(function () {
      state.busy = false;
      el('g-find').disabled = false;
      if (!endRepair(L.offline)) renderLibrary();
    });
  }

  // Pair again is over without a pairing (cancelled, or no Kindle to pair with): back to the shelf,
  // which goes on offering it.
  function endRepair(message) {
    if (!state.repair) return false;
    state.repair = false;
    state.gridSig = '';
    renderLibrary();
    showNotice(message, true);
    return true;
  }

  // A failure shows where the next attempt starts, by the Pair buttons, in the protocol's own words.
  // Nothing is tried again by itself: every attempt is one more guess for a machine in the middle, so
  // the next attempt is the user's.
  function showPairError(text) {
    var node = el('g-pair-error');
    if (node) node.textContent = text || '';
  }

  // --- Pairing: compare the number ---------------------------------------
  // Pair starts exactly one attempt. The number shows at once, Confirm is enabled only once the
  // Kindle shows its number too, and Cancel works at every step. Nobody types a code: the users
  // compare the number on both screens, which is what authenticates the pairing.

  function pairCurrent(seq) {
    return state.pair && state.pair.seq === seq;
  }

  function pairStep(text) {
    el('g-pair-step').textContent = text || '';
  }

  function pairStart(deviceId) {
    if (state.pair) return;
    var seq = ++state.pairSeq;
    state.pair = { seq: seq, stage: 'begin' };
    showPairError('');
    setPairButtons(true);
    api.grimoirePairBegin(deviceId).then(function (res) {
      if (!pairCurrent(seq)) return;
      if (!res || !res.ok) { pairFailed(res); return; }
      state.pair.stage = 'reveal';
      el('g-pair-kindle').textContent = L.pairWith.replace('{name}', res.kindleName || '');
      el('g-pair-number').textContent = res.numberText || '';
      el('g-pair-confirm').disabled = true;
      pairStep(L.pairRevealing);
      el('g-pair-modal').classList.add('open');
      el('g-pair-cancel').focus();
      return api.grimoirePairReveal().then(function (revealed) {
        if (!pairCurrent(seq)) return;
        if (!revealed || !revealed.ok) { pairFailed(revealed); return; }
        state.pair.stage = 'compare';
        pairStep(L.pairCompare);
        el('g-pair-confirm').disabled = false;
      });
    }).catch(function () {
      if (pairCurrent(seq)) pairFailed(null);
    });
  }

  function pairConfirm() {
    var pair = state.pair;
    if (!pair || pair.stage !== 'compare') return;
    var seq = pair.seq;
    pair.stage = 'confirm';
    el('g-pair-confirm').disabled = true;
    pairStep(L.pairWaiting);
    api.grimoirePairConfirm().then(function (res) {
      if (!pairCurrent(seq)) return;
      if (!res || !res.ok) { pairFailed(res); return; }
      pairEnd();
      state.linkId = res.link && res.link.id;
      state.unpaired = null;
      state.repair = false;
      state.gridSig = '';
      refresh(true);
    }).catch(function () {
      if (pairCurrent(seq)) pairFailed(null);
    });
  }

  // Cancel pressed, Escape, or the page going away: the attempt ends here and on the Kindle.
  function pairCancel() {
    if (!state.pair) return;
    pairEnd();
    api.grimoirePairCancel().catch(function () {});
  }

  function pairEnd() {
    state.pair = null;
    el('g-pair-modal').classList.remove('open');
    el('g-pair-number').textContent = '';
    pairStep('');
    setPairButtons(state.busy);
  }

  function pairFailed(res) {
    pairEnd();
    showPairError(errorOf(res));
  }

  // Forget: the Kindle is asked to forget this computer, and the pairing goes here whatever it says.
  // When the Kindle could not be reached, its user forgets this computer there too.
  function unlink() {
    var link = currentLink();
    if (!link) return;
    if (!window.confirm(L.unlinkConfirm.replace('{name}', link.name))) return;
    api.grimoireUnlink(link.id).then(function (res) {
      if (res && res.ok && res.reached === false) showNotice(L.forgetOnKindle, true, true);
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

  // Pair again, for a Kindle that does not recognise this computer (Forget on the Kindle, or a key
  // this computer cannot open): the same Pair and number as a first pairing. The shelf and its local
  // copy stay, and the new pairing replaces the old record.
  function pairAgain() {
    if (state.busy) return;
    closeReader();
    closeLive(true);
    showView('library');
    state.repair = true;
    findDevices();
  }

  // Add PDF: the picker, then an offer the Kindle's user answers. While the Kindle asks, the notice
  // says so with Cancel; a declined PDF, or one nobody answered, is never offered again by itself.
  function addPdf() {
    if (!state.linkId || state.sending) return;
    state.sending = true;
    state.pdfAsking = false;
    updateAddButtons();
    showNotice(''); // the picker comes first: nothing is sent until a file is chosen
    api.grimoireAddPdf(state.linkId).then(function (res) {
      state.sending = false;
      state.pdfAsking = false;
      updateAddButtons();
      if (!res || (res.ok && res.canceled)) {
        showNotice('');
        return;
      }
      if (!res.ok) {
        if (needsPairing(res.error)) {
          // (the shelf's banner says it, with Pair again)
          showNotice('');
          state.unpaired = { code: res.error, message: res.message || '' };
          renderLibrary();
          return;
        }
        showNotice(errorOf(res), true);
        return;
      }
      // The Kindle took the PDF and imports it: the shelf watches for the notebook it makes.
      showNotice(L.sentPdf.replace('{name}', res.name || 'PDF'), false, true);
      refresh(true);
      watchForPdf(res.name || '');
    }).catch(function () {
      state.sending = false;
      state.pdfAsking = false;
      updateAddButtons();
      showNotice(L.pdfMissing, true);
    });
  }

  // While the Kindle asks its user about the PDF: the notice says so, with Cancel.
  function showPdfAsking(name) {
    state.pdfAsking = true;
    showNotice(L.askingPdf.replace('{name}', name || 'PDF'), false, true);
    var node = el('g-notice');
    var button = document.createElement('button');
    button.className = 'g-btn';
    button.id = 'g-pdf-cancel';
    button.textContent = L.cancel;
    button.addEventListener('click', function () {
      button.disabled = true;
      api.grimoireAddPdfCancel().catch(function () {});
    });
    node.appendChild(document.createTextNode(' '));
    node.appendChild(button);
  }

  function pdfNamed(name) {
    var want = String(name || '').replace(/\.pdf$/i, '').trim().toLowerCase();
    if (!want) return null;
    for (var i = 0; i < notebooks().length; i++) {
      if (String(notebooks()[i].name || '').trim().toLowerCase() === want) return notebooks()[i];
    }
    return null;
  }

  // The Kindle answers before it imports the PDF (it renders the pages first), so the shelf is
  // asked again, with a fresh listing, until the new notebook is there. A big PDF renders on the
  // Kindle for minutes: the first minute is asked every 3 s, then every 10 s for five more, and the
  // notice stays up meanwhile, saying what the shelf is waiting for.
  function watchForPdf(name) {
    var linkId = state.linkId;
    var count = notebooks().length;
    var tries = 0;
    if (state.pdfWatch) clearTimeout(state.pdfWatch);
    (function again() {
      state.pdfWatch = setTimeout(function () {
        if (tries >= 50 || state.linkId !== linkId || !linkId) {
          state.pdfWatch = null;
          showNotice('');
          return;
        }
        tries += 1;
        refresh(true).then(function () {
          if (state.linkId !== linkId || !linkId) {
            state.pdfWatch = null;
          } else if (notebooks().length !== count || pdfNamed(name)) {
            state.pdfWatch = null;
            showNotice('');
          } else {
            again();
          }
        });
      }, tries < 20 ? 3000 : 10000);
    })();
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
        showError(el('g-reader-msg'), res && res.error, res && res.message);
        return;
      }
      el('g-reader-msg').hidden = true;
      img.src = res.dataUrl;
      img.hidden = false;
      loadCache();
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
    if (state.linkId) loadCache();
  }

  // --- Live view: Share's own page, on the Kindle --------------------------------------------
  // The Kindle serves the very page a browser opens at http://<kindle>:<port>/live (Grimoire's
  // live.js and live.css, with every control Share's page has), and this pane is where that page
  // shows: a native view over it, so the page's own script talks to the Kindle directly instead of
  // being re-drawn here. All this page gives it is the pane's rectangle; the Kindle's streams stop
  // when the view closes, and the view follows the pane as the window or the page moves.

  var liveListening = false;

  function livePane() { return el('g-live-stage'); }

  function liveRect() {
    var pane = livePane();
    if (!pane) return null;
    var box = pane.getBoundingClientRect();
    return { x: box.left, y: box.top, width: box.width, height: box.height };
  }

  function liveSendRect() {
    var live = state.live;
    if (!live) return;
    if (live.raf) return;
    live.raf = requestAnimationFrame(function () {
      live.raf = 0;
      if (state.live !== live) return;
      api.grimoireLivePageRect(liveRect()).catch(function () {});
    });
  }

  // The page could not be shown (the Kindle is away, declined on the Kindle, nobody answered there,
  // or its answer was not the page): the pane says so, and the view is gone.
  function liveEnded(code, message) {
    var live = state.live;
    if (!live) return;
    state.live = null;
    if (live.raf) { cancelAnimationFrame(live.raf); live.raf = 0; }
    api.grimoireLivePageClose(live.linkId).catch(function () {});
    el('g-live-msg').hidden = false;
    showError(el('g-live-msg'), code, message);
  }

  function openLive() {
    if (!state.linkId || state.live) return;
    // (a notebook open under it is put away: Live view is the whole view, as the Kindle's is)
    state.reader = null;
    state.readerSeq += 1;
    var live = { linkId: state.linkId, raf: 0 };
    state.live = live;
    el('g-live-msg').hidden = false;
    el('g-live-msg').innerHTML = '<span class="g-spinner"></span> ' + esc(L.liveStarting);
    el('g-live-note').textContent = L.liveHint;
    showView('live');
    if (!liveListening) {
      liveListening = true;
      window.addEventListener('resize', liveSendRect);
      document.addEventListener('scroll', liveSendRect, true);
    }
    // The pane has a box only once its view is on screen.
    requestAnimationFrame(function () {
      if (state.live !== live) return;
      liveSendRect();
      api.grimoireLivePageOpen(live.linkId, liveRect()).then(function (res) {
        if (state.live !== live) return;
        if (!res || !res.ok) liveEnded(res && res.error, res && res.message);
        else el('g-live-msg').hidden = true; // (the page itself covers the pane now)
      }).catch(function () {
        if (state.live === live) liveEnded('grimoire-offline');
      });
    });
  }

  function closeLive(silent) {
    var live = state.live;
    if (!live) return;
    state.live = null;
    if (live.raf) { cancelAnimationFrame(live.raf); live.raf = 0; }
    api.grimoireLivePageClose(live.linkId).catch(function () {});
    el('g-live-msg').innerHTML = '';
    el('g-live-msg').hidden = false;
    if (!silent && state.view === 'live') showView('library');
  }

  // --- Wiring --------------------------------------------------------------

  el('g-find').addEventListener('click', findDevices);
  el('g-refresh').addEventListener('click', function () { refresh(true); });
  el('g-live-open').addEventListener('click', openLive);
  el('g-live-back').addEventListener('click', function () { closeLive(false); });
  // The view itself: a page the Kindle never served, and Escape pressed while it has the keys.
  if (api.onGrimoireLivePageFailed) {
    api.onGrimoireLivePageFailed(function () {
      if (state.live) liveEnded('grimoire-offline');
    });
  }
  // The Kindle asks its user before this computer watches: the pane says to answer there, and
  // that Live view is starting once it is allowed.
  if (api.onGrimoireLivePageState) {
    api.onGrimoireLivePageState(function (info) {
      if (!state.live || !info) return;
      el('g-live-msg').hidden = false;
      el('g-live-msg').innerHTML = '<span class="g-spinner"></span> ' + esc(info.state === 'waiting' ? L.liveWaiting : L.liveStarting);
    });
  }
  if (api.onGrimoireLivePageEscape) {
    api.onGrimoireLivePageEscape(function () {
      if (state.view === 'live') closeLive(false);
    });
  }
  // The Kindle itself says when its Library changed, so the shelf reads it again at once rather
  // than waiting for the twenty-second look. A burst of changes (autosave while drawing) is
  // coalesced; the link engine already shares one manifest read between callers.
  var lastKindleChange = 0;
  if (api.onGrimoireChanged) {
    api.onGrimoireChanged(function (change) {
      if (!change || change.linkId !== state.linkId || state.busy) return;
      var now = Date.now();
      if (now - lastKindleChange < 1000) return;
      lastKindleChange = now;
      refresh(true);
    });
  }
  // The picker returned a file, so the send has really begun: say so with its name.
  if (api.onGrimoirePdfPicked) {
    api.onGrimoirePdfPicked(function (info) {
      if (!state.sending) return;
      showNotice(L.sendingPdf.replace('{name}', (info && info.name) || 'PDF'));
    });
  }
  // The Kindle asks its user before it takes the PDF (Cancel withdraws the offer), then takes it.
  if (api.onGrimoirePdfState) {
    api.onGrimoirePdfState(function (info) {
      if (!state.sending || !info) return;
      var name = info.name || 'PDF';
      if (info.state === 'asking') showPdfAsking(name);
      else if (info.state === 'sending') {
        state.pdfAsking = false;
        showNotice(L.sendingPdf.replace('{name}', name), false, true);
      }
    });
  }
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
  document.addEventListener('click', function (event) {
    if (event.target.closest && event.target.closest('[data-repair]')) pairAgain();
  });
  el('g-pair-cancel').addEventListener('click', pairCancel);
  el('g-pair-confirm').addEventListener('click', pairConfirm);
  // A page that goes away ends its pairing attempt (the main process does too, once the page is gone).
  window.addEventListener('pagehide', pairCancel);
  // A page nobody is looking at does not watch the Kindle: Live view stops (the Kindle is told, so
  // its streams are not kept up for a tab that has gone somewhere else), and no events request is held.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state.live) closeLive(false);
    watchKindle();
    if (!document.hidden) pollStatus();
  });
  window.addEventListener('focus', function () { pollStatus(); });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      if (state.pair) pairCancel();
      else if (state.view === 'live') closeLive(false);
      else if (state.view === 'reader') closeReader();
    } else if (state.view === 'reader' && event.key === 'ArrowLeft') stepReader(-1);
    else if (state.view === 'reader' && event.key === 'ArrowRight') stepReader(1);
  });

  // The status (the dot and the Kindle's name) is read every five seconds, so a Kindle that wakes,
  // comes into range or goes away shows it without anyone clicking Refresh. Only a change of state
  // fetches the listing; the listing itself is looked at again every twenty seconds as well.
  function pollStatus() {
    if (state.busy) return;
    api.grimoireStatus().then(function (status) {
      var before = currentLink();
      var wasId = before ? before.id : null;
      var wasOnline = !!(before && before.online);
      state.status = status || { links: [] };
      var link = currentLink();
      var id = link ? link.id : null;
      var online = !!(link && link.online);
      renderBar();
      if (id !== state.linkId) {
        state.linkId = id;
        watchKindle();
        if (id) {
          refresh(true);
        } else {
          state.manifest = null;
          state.cache = null;
          state.gridSig = '';
          renderLibrary();
        }
      } else if (online && !wasOnline) {
        // Woken, plugged in or back in range: the shelf catches up at once.
        refresh(true);
      } else if (!id && wasId) {
        state.manifest = null;
        state.cache = null;
        state.gridSig = '';
        renderLibrary();
      }
    }).catch(function () {});
  }

  setInterval(function () {
    if (document.hidden) return;
    pollStatus();
  }, 5000);

  // The shelf is looked at again every twenty seconds while it is in front, as a fallback: the
  // Kindle announces its changes itself (far sooner), but a datagram lost on the LAN must not leave
  // the shelf stale.
  setInterval(function () {
    if (document.hidden) return;
    if (!state.status.links.length) return;
    if (state.view !== 'library') return;
    refresh(true);
  }, 20000);

  refresh(false);
})();
</script>
${systemPageThemeScript()}
</body>
</html>`;
}

module.exports = { buildGrimoirePage };
