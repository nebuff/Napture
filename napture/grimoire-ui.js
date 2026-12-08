// The napture://grimoire page: link a Kindle running Grimoire, then read its
// notebooks over the link.
//
// The page is a generated internal page (like settings-ui.js and history-ui.js)
// and talks to the main process only through the `naptureAPI` bridge, so the
// Kindle is reached from the main process: no mixed-content fetch from the
// secure napture:// origin, no CORS, and images arrive as data URLs.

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
    notebooks: t('grimoire_notebooks'),
    noNotebooks: t('grimoire_no_notebooks'),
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
    noWindow: t('grimoire_error_window'),
    errors: {
      'grimoire-not-linked': t('grimoire_error_not_linked'),
      'grimoire-rejected': t('grimoire_error_rejected'),
      'grimoire-code-invalid': t('grimoire_error_code'),
      'grimoire-pair-refused': t('grimoire_error_code'),
      'grimoire-device-missing': t('grimoire_error_device_missing'),
      'grimoire-offline': t('grimoire_offline')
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
body {
  margin: 0;
  min-height: 100vh;
  background: var(--bg-app, #0f0f14);
  color: var(--text-primary, #f4f4f8);
  font-family: var(--font-main, system-ui, sans-serif);
  font-size: 13px;
  -webkit-font-smoothing: antialiased;
}
.g-wrap { max-width: 1040px; margin: 0 auto; padding: 28px 28px 64px; }
.g-bar { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; margin-bottom: 22px; }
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
}
.g-dot { width: 7px; height: 7px; border-radius: 50%; background: #6b7280; }
.g-dot.on { background: #34d399; }
.g-btn {
  appearance: none; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
  color: var(--text-primary, #f4f4f8); background: var(--bg-card, #17171f);
  border: 1px solid var(--border-color, #2a2a36); border-radius: 9px; padding: 8px 13px;
  transition: background .15s ease, border-color .15s ease;
}
.g-btn:hover { background: var(--bg-hover, #20202b); border-color: #3a3a4a; }
.g-btn:disabled { opacity: .55; cursor: default; }
.g-btn.primary { background: var(--accent, #7f8cff); border-color: var(--accent, #7f8cff); color: #0b0b12; }
.g-btn.danger { color: #fca5a5; }
.g-btn.danger:hover { background: rgba(248,113,113,.12); border-color: rgba(248,113,113,.4); }
.g-body { margin-top: 6px; }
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
.g-hint { margin-top: 14px; font-size: 12px; color: var(--text-secondary, #9a9aac); }
.g-banner {
  margin: 0 0 14px; padding: 9px 12px; border-radius: 9px; font-size: 12px;
  color: #fcd34d; background: rgba(252,211,77,.08); border: 1px solid rgba(252,211,77,.25);
}
.g-shelf {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(168px, 1fr)); gap: 16px; margin-top: 18px;
}
.g-book {
  text-align: left; padding: 0; overflow: hidden; cursor: pointer;
  background: var(--bg-card, #17171f); border: 1px solid var(--border-color, #2a2a36);
  border-radius: 13px; transition: transform .15s ease, border-color .15s ease;
}
.g-book:hover { transform: translateY(-2px); border-color: #3f3f52; }
.g-thumb {
  aspect-ratio: 3 / 4; width: 100%; display: grid; place-items: center;
  background: #0b0b10; overflow: hidden;
}
.g-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.g-thumb .g-placeholder { color: #4b4b5c; font-size: 26px; }
.g-book-meta { padding: 10px 12px 12px; display: flex; flex-direction: column; gap: 3px; }
.g-book-name {
  font-size: 12.5px; font-weight: 600; color: var(--text-primary, #f4f4f8);
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.g-book-pages { font-size: 11px; color: var(--text-secondary, #9a9aac); }
.g-viewer {
  position: fixed; inset: 0; z-index: 40; display: none;
  background: rgba(6, 6, 10, .94); padding: 18px;
}
.g-viewer.open { display: flex; flex-direction: column; gap: 12px; }
.g-viewer-bar { display: flex; align-items: center; gap: 10px; }
.g-viewer-title { font-size: 13px; font-weight: 600; margin-right: auto; }
.g-viewer-stage { flex: 1; display: grid; place-items: center; min-height: 0; }
.g-viewer-stage img { max-width: 100%; max-height: 100%; border-radius: 6px; background: #fff; }
.g-viewer-msg { color: var(--text-secondary, #9a9aac); }
.g-modal {
  position: fixed; inset: 0; z-index: 50; display: none; place-items: center;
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
    <button class="g-btn" id="g-refresh" hidden>${L.refresh}</button>
    <button class="g-btn danger" id="g-unlink" hidden>${L.unlink}</button>
  </div>
  <div class="g-body" id="g-body"></div>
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

<div class="g-viewer" id="g-viewer">
  <div class="g-viewer-bar">
    <span class="g-viewer-title" id="g-viewer-title"></span>
    <button class="g-btn" id="g-viewer-prev">${L.previous}</button>
    <button class="g-btn" id="g-viewer-next">${L.next}</button>
    <button class="g-btn" id="g-viewer-close">${L.close}</button>
  </div>
  <div class="g-viewer-stage">
    <div class="g-viewer-msg" id="g-viewer-msg">${L.loading}</div>
    <img id="g-viewer-img" alt="" hidden>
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
    viewer: null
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

  function renderBar() {
    var link = currentLink();
    el('g-status').textContent = link ? link.name : L.noKindle;
    el('g-dot').className = 'g-dot' + (link && link.online ? ' on' : '');
    el('g-refresh').hidden = !link;
    el('g-unlink').hidden = !link;
    el('g-find').hidden = !!link;
  }

  function renderEmpty() {
    el('g-body').innerHTML =
      '<div class="g-card g-empty">' +
        '<h2>' + esc(L.noDevices) + '</h2>' +
        '<ol class="g-steps">' +
          '<li>' + esc(L.step1) + '</li>' +
          '<li>' + esc(L.step2) + '</li>' +
          '<li>' + esc(L.step3) + '</li>' +
        '</ol>' +
      '</div>';
  }

  function renderDevices(devices) {
    if (!devices || !devices.length) { renderEmpty(); return; }
    var html = '<div class="g-card"><h2>' + esc(L.find) + '</h2><div class="g-list">';
    for (var i = 0; i < devices.length; i++) {
      var device = devices[i];
      html += '<div class="g-device">' +
        '<div class="g-device-info"><strong>' + esc(device.name) + '</strong>' +
        '<span>' + esc(device.host + ':' + device.port) + '</span></div>' +
        '<button class="g-btn primary" data-link-device="' + esc(device.id) + '">' + esc(L.link) + '</button>' +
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

  function renderShelf() {
    var link = currentLink();
    if (!link) { renderEmpty(); return; }
    var manifest = state.manifest;
    var html = '';
    if (manifest && manifest.stale) {
      html += '<div class="g-banner">' + esc(L.stale) + '</div>';
    }
    html += '<div class="g-card"><h2>' + esc(L.notebooks) + '</h2>';
    if (!manifest) {
      html += '<p class="g-hint"><span class="g-spinner"></span> ' + esc(L.loading) + '</p></div>';
      el('g-body').innerHTML = html;
      return;
    }
    if (!manifest.notebooks.length) {
      html += '<p class="g-hint">' + esc(manifest.error ? errorText(manifest.error) : L.noNotebooks) + '</p></div>';
      el('g-body').innerHTML = html;
      return;
    }
    html += '<div class="g-shelf">';
    for (var i = 0; i < manifest.notebooks.length; i++) {
      var nb = manifest.notebooks[i];
      html += '<button class="g-book" data-notebook="' + esc(nb.id) + '">' +
        '<div class="g-thumb" data-thumb="' + esc(nb.id) + '"><span class="g-placeholder">▤</span></div>' +
        '<div class="g-book-meta"><span class="g-book-name">' + esc(nb.name) + '</span>' +
        '<span class="g-book-pages">' + esc(L.pages.replace('{count}', String(nb.pageCount))) + '</span></div>' +
      '</button>';
    }
    html += '</div></div>';
    el('g-body').innerHTML = html;

    var books = el('g-body').querySelectorAll('[data-notebook]');
    for (var b = 0; b < books.length; b++) {
      books[b].addEventListener('click', function (event) {
        openNotebook(event.currentTarget.getAttribute('data-notebook'));
      });
    }
    loadThumbs(manifest.notebooks);
  }

  function loadThumbs(notebooks) {
    var index = 0;
    var revision = (state.manifest && state.manifest.revision) || '';
    function next() {
      if (index >= notebooks.length) return;
      var nb = notebooks[index++];
      api.grimoireThumbnail(state.linkId, nb.id, revision).then(function (res) {
        if (!res || !res.ok) { next(); return; }
        var holder = document.querySelector('[data-thumb="' + nb.id + '"]');
        if (holder) holder.innerHTML = '<img alt="" src="' + res.dataUrl + '">';
        next();
      }).catch(function () { next(); });
    }
    next();
    next();
  }

  function refresh() {
    return api.grimoireStatus().then(function (status) {
      state.status = status || { links: [] };
      var link = currentLink();
      state.linkId = link ? link.id : null;
      renderBar();
      if (!link) { state.manifest = null; renderEmpty(); return; }
      return api.grimoireManifest(link.id, false).then(function (res) {
        if (res && res.ok) {
          state.manifest = res.manifest;
        } else {
          state.manifest = { notebooks: [], revision: '', stale: true, error: res && res.error };
        }
        renderShelf();
      });
    }).catch(function () {
      renderEmpty();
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
      renderEmpty();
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
    var code = el('g-code-input').value.replace(/\D/g, '');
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
      refresh();
    });
  }

  function unlink() {
    var link = currentLink();
    if (!link) return;
    if (!window.confirm(L.unlinkConfirm.replace('{name}', link.name))) return;
    api.grimoireUnlink(link.id).then(function () {
      state.linkId = null;
      state.manifest = null;
      refresh();
    });
  }

  function openNotebook(notebookId) {
    var nb = null;
    var list = (state.manifest && state.manifest.notebooks) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === notebookId) nb = list[i];
    if (!nb) return;
    state.viewer = { notebook: nb, page: 1 };
    el('g-viewer-title').textContent = nb.name;
    el('g-viewer').classList.add('open');
    loadPage();
  }

  function loadPage() {
    var viewer = state.viewer;
    if (!viewer) return;
    var nb = viewer.notebook;
    el('g-viewer-msg').hidden = false;
    el('g-viewer-msg').textContent = L.loading;
    el('g-viewer-img').hidden = true;
    el('g-viewer-prev').disabled = viewer.page <= 1;
    el('g-viewer-next').disabled = viewer.page >= nb.pageCount;
    el('g-viewer-title').textContent = nb.name + ' · ' + viewer.page + ' / ' + nb.pageCount;
    api.grimoirePage(state.linkId, nb.id, viewer.page).then(function (res) {
      if (!state.viewer || state.viewer.page !== viewer.page) return;
      if (!res || !res.ok) {
        el('g-viewer-msg').textContent = errorText(res && res.error);
        return;
      }
      el('g-viewer-msg').hidden = true;
      var img = el('g-viewer-img');
      img.src = res.dataUrl;
      img.hidden = false;
    }).catch(function () {
      el('g-viewer-msg').textContent = L.offline;
    });
  }

  function closeViewer() {
    state.viewer = null;
    el('g-viewer').classList.remove('open');
    el('g-viewer-img').src = '';
  }

  function step(delta) {
    if (!state.viewer) return;
    var next = state.viewer.page + delta;
    if (next < 1 || next > state.viewer.notebook.pageCount) return;
    state.viewer.page = next;
    loadPage();
  }

  el('g-find').addEventListener('click', findDevices);
  el('g-refresh').addEventListener('click', function () {
    if (state.linkId) api.grimoireManifest(state.linkId, true).then(function (res) {
      if (res && res.ok) { state.manifest = res.manifest; renderShelf(); }
      else { state.manifest = { notebooks: [], revision: '', stale: true }; renderShelf(); }
    });
  });
  el('g-unlink').addEventListener('click', unlink);
  el('g-code-cancel').addEventListener('click', function () {
    el('g-code-modal').classList.remove('open');
    state.pendingDevice = null;
  });
  el('g-code-submit').addEventListener('click', submitCode);
  el('g-code-input').addEventListener('keydown', function (event) {
    if (event.key === 'Enter') submitCode();
  });
  el('g-viewer-close').addEventListener('click', closeViewer);
  el('g-viewer-prev').addEventListener('click', function () { step(-1); });
  el('g-viewer-next').addEventListener('click', function () { step(1); });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      if (state.viewer) closeViewer();
      else el('g-code-modal').classList.remove('open');
    } else if (state.viewer && event.key === 'ArrowLeft') step(-1);
    else if (state.viewer && event.key === 'ArrowRight') step(1);
  });

  setInterval(function () {
    if (document.hidden) return;
    if (!state.status.links.length) return;
    if (state.viewer) return;
    refresh();
  }, 30000);

  refresh();
})();
</script>
</body>
</html>`;
}

module.exports = { buildGrimoirePage };
