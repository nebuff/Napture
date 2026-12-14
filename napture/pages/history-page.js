
    // Translations for text created after the page is built.
    const T = (k, p) => (window.NaptureI18n ? window.NaptureI18n.t(k, p) : k);
    let historyRecords = [];
    let selectedIds = new Set();
    let currentFilter = '';
    let currentViewMode = 'date'; // 'date' or 'group'

    const searchInput = document.getElementById('search-history');
    const historyContent = document.getElementById('history-content');
    const emptyState = document.getElementById('empty-state');
    const batchBar = document.getElementById('batch-bar');
    const selectedCountEl = document.getElementById('selected-count');
    const btnDeselect = document.getElementById('btn-deselect');
    const btnDeleteSelected = document.getElementById('btn-delete-selected');
    const toast = document.getElementById('toast-bar');

    function showToast(msg) {
      toast.textContent = msg;
      toast.style.display = 'block';
      setTimeout(() => { toast.style.display = 'none'; }, 2200);
    }

    function escapeHtml(str) {
      if (!str) return '';
      return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
    }

    function formatTime(timestamp) {
      if (!timestamp) return '';
      const date = new Date(timestamp);
      let hours = date.getHours();
      const minutes = date.getMinutes().toString().padStart(2, '0');
      const ampm = hours >= 12 ? 'PM' : 'AM';
      hours = hours % 12;
      hours = hours ? hours : 12;
      return hours + ':' + minutes + ' ' + ampm;
    }

    function formatDateGroup(timestamp) {
      if (!timestamp) return T('history_older');
      const date = new Date(timestamp);
      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const yesterdayStart = todayStart - 86400000;

      const options = { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' };

      if (timestamp >= todayStart) {
        return T('history_today_date', { date: date.toLocaleDateString(undefined, options) });
      } else if (timestamp >= yesterdayStart) {
        return T('history_yesterday_date', { date: date.toLocaleDateString(undefined, options) });
      } else {
        return date.toLocaleDateString(undefined, options);
      }
    }

    function getDomain(urlStr) {
      try {
        const u = new URL(urlStr);
        return u.hostname || urlStr;
      } catch (e) {
        return urlStr || '';
      }
    }

    async function loadHistory() {
      if (window.naptureAPI && window.naptureAPI.getHistory) {
        // 0 asks for the whole history. This page groups rows by date, so the
        // 50-row default used by the panel and omnibar would hide every day
        // older than the newest 50 visits.
        historyRecords = await window.naptureAPI.getHistory(currentFilter, 0);
      } else {
        historyRecords = [];
      }
      renderHistory();
    }

    function renderHistory() {
      historyContent.innerHTML = '';
      selectedIds.clear();
      updateBatchBar();

      if (!historyRecords || historyRecords.length === 0) {
        emptyState.classList.add('active');
        return;
      }
      emptyState.classList.remove('active');

      if (currentViewMode === 'group') {
        renderGroupedByDomain();
      } else {
        renderGroupedByDate();
      }
    }

    function renderGroupedByDate() {
      const groups = {};

      historyRecords.forEach(item => {
        const label = formatDateGroup(item.last_visited_timestamp);
        if (!groups[label]) groups[label] = [];
        groups[label].push(item);
      });

      Object.keys(groups).forEach(label => {
        const groupSec = document.createElement('section');
        groupSec.className = 'nb-section group-section';

        const headerEl = document.createElement('header');
        headerEl.className = 'nb-section__header';

        const titleEl = document.createElement('h2');
        titleEl.className = 'nb-section__title';
        titleEl.textContent = label;
        headerEl.appendChild(titleEl);
        groupSec.appendChild(headerEl);

        const cardGroup = document.createElement('div');
        cardGroup.className = 'nb-card nb-card--list';

        groups[label].forEach(item => {
          const row = createHistoryRow(item);
          cardGroup.appendChild(row);
        });

        groupSec.appendChild(cardGroup);
        historyContent.appendChild(groupSec);
      });
    }

    function renderGroupedByDomain() {
      const groups = {};

      historyRecords.forEach(item => {
        const domain = getDomain(item.url);
        if (!groups[domain]) groups[domain] = [];
        groups[domain].push(item);
      });

      Object.keys(groups).forEach(domain => {
        const groupSec = document.createElement('section');
        groupSec.className = 'nb-section group-section';

        const headerEl = document.createElement('header');
        headerEl.className = 'nb-section__header';

        const titleEl = document.createElement('h2');
        titleEl.className = 'nb-section__title';
        titleEl.textContent = domain;
        headerEl.appendChild(titleEl);
        groupSec.appendChild(headerEl);

        const cardGroup = document.createElement('div');
        cardGroup.className = 'nb-card nb-card--list';

        groups[domain].forEach(item => {
          const row = createHistoryRow(item);
          cardGroup.appendChild(row);
        });

        groupSec.appendChild(cardGroup);
        historyContent.appendChild(groupSec);
      });
    }

    function createHistoryRow(item) {
      const row = document.createElement('div');
      row.className = 'nb-list-item history-row';
      row.dataset.id = item.id;

      const safeTitle = escapeHtml(item.title || item.url);
      const domain = escapeHtml(getDomain(item.url));
      const timeStr = escapeHtml(formatTime(item.last_visited_timestamp));

      let faviconHtml = '';
      if (item.favicon_url) {
        faviconHtml = `<img src="${escapeHtml(item.favicon_url)}" alt="icon" onerror="this.src='data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'16\' height=\'16\' viewBox=\'0 0 24 24\' fill=\'none\' stroke=\'%23a9b1d6\' stroke-width=\'2\'><circle cx=\'12\' cy=\'12\' r=\'10\'/></svg>'">`;
      } else {
        faviconHtml = `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle></svg>`;
      }

      row.innerHTML = `
        <label class="nb-checkbox row-check">
          <input type="checkbox" class="row-chk">
        </label>
        <div class="time-cell">${timeStr}</div>
        <div class="nb-list-item__icon favicon-cell">
          ${faviconHtml}
        </div>
        <div class="nb-list-item__body info-cell">
          <span class="nb-list-item__title row-title" title="${safeTitle}">${safeTitle}</span>
          <span class="nb-list-item__desc row-domain">${domain}</span>
        </div>
        <div class="actions-cell">
          <button class="nb-icon-btn action-menu-btn" title="${T('more_options')}" aria-label="${T('more_options')}">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="5" r="1.5"></circle>
              <circle cx="12" cy="12" r="1.5"></circle>
              <circle cx="12" cy="19" r="1.5"></circle>
            </svg>
          </button>
          <div class="nb-menu row-menu">
            <button type="button" role="menuitem" class="nb-menu__item btn-open-url">
              <span class="nb-menu__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg></span>
              <span class="nb-menu__label">${T('open_in_browser')}</span>
            </button>
            <button type="button" role="menuitem" class="nb-menu__item btn-copy-url">
              <span class="nb-menu__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg></span>
              <span class="nb-menu__label">${T('copy_url')}</span>
            </button>
            <div class="nb-menu__divider" role="separator"></div>
            <button type="button" role="menuitem" class="nb-menu__item btn-delete-item">
              <span class="nb-menu__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></span>
              <span class="nb-menu__label">${T('remove_from_history')}</span>
            </button>
          </div>
        </div>
      `;

      const chk = row.querySelector('.row-chk');
      chk.addEventListener('change', (e) => {
        e.stopPropagation();
        if (chk.checked) {
          selectedIds.add(item.id);
          row.classList.add('is-active');
        } else {
          selectedIds.delete(item.id);
          row.classList.remove('is-active');
        }
        updateBatchBar();
      });

      const infoCell = row.querySelector('.info-cell');
      infoCell.addEventListener('click', () => {
        if (window.naptureAPI && window.naptureAPI.navigate) {
          window.naptureAPI.navigate(item.url);
        } else {
          window.location.href = item.url;
        }
      });

      const actionBtn = row.querySelector('.action-menu-btn');
      const popover = row.querySelector('.row-menu');

      actionBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = popover.classList.contains('active');
        document.querySelectorAll('.row-menu.active').forEach(p => p.classList.remove('active'));
        document.querySelectorAll('.history-row.popover-open').forEach(r => r.classList.remove('popover-open'));
        if (!isOpen) {
          popover.classList.add('active');
          row.classList.add('popover-open');
        }
      });

      row.querySelector('.btn-open-url').addEventListener('click', (e) => {
        e.stopPropagation();
        popover.classList.remove('active');
        row.classList.remove('popover-open');
        if (window.naptureAPI && window.naptureAPI.navigate) {
          window.naptureAPI.navigate(item.url);
        } else {
          window.location.href = item.url;
        }
      });

      row.querySelector('.btn-copy-url').addEventListener('click', (e) => {
        e.stopPropagation();
        popover.classList.remove('active');
        row.classList.remove('popover-open');
        navigator.clipboard.writeText(item.url);
        showToast(T('url_copied'));
      });

      row.querySelector('.btn-delete-item').addEventListener('click', (e) => {
        e.stopPropagation();
        popover.classList.remove('active');
        row.classList.remove('popover-open');
        if (window.naptureAPI && window.naptureAPI.deleteHistoryItem) {
          window.naptureAPI.deleteHistoryItem(item.id).then(() => {
            loadHistory();
            showToast(T('history_entry_removed'));
          });
        }
      });

      return row;
    }

    function updateBatchBar() {
      if (selectedIds.size > 0) {
        batchBar.classList.add('active');
        selectedCountEl.textContent = T('items_selected', { count: selectedIds.size });
      } else {
        batchBar.classList.remove('active');
      }
    }

    btnDeselect.addEventListener('click', () => {
      selectedIds.clear();
      document.querySelectorAll('.row-chk').forEach(c => {
        c.checked = false;
        c.closest('.history-row').classList.remove('is-active');
      });
      updateBatchBar();
    });

    btnDeleteSelected.addEventListener('click', () => {
      const ids = Array.from(selectedIds);
      if (ids.length === 0) return;
      if (window.naptureAPI && window.naptureAPI.deleteHistoryItems) {
        window.naptureAPI.deleteHistoryItems(ids).then(() => {
          loadHistory();
          showToast(T('history_entries_deleted', { count: ids.length }));
        });
      }
    });

    // Close open popovers when clicking elsewhere
    document.addEventListener('click', () => {
      document.querySelectorAll('.row-menu.active').forEach(p => p.classList.remove('active'));
      document.querySelectorAll('.history-row.popover-open').forEach(r => r.classList.remove('popover-open'));
    });

    // View mode tabs
    const tabByDate = document.getElementById('tab-by-date');
    const tabByGroup = document.getElementById('tab-by-group');

    function setViewMode(mode) {
      const isDate = mode === 'date';
      currentViewMode = isDate ? 'date' : 'group';
      tabByDate.classList.toggle('is-active', isDate);
      tabByGroup.classList.toggle('is-active', !isDate);
      tabByDate.setAttribute('aria-selected', String(isDate));
      tabByGroup.setAttribute('aria-selected', String(!isDate));
      renderHistory();
    }

    tabByDate.addEventListener('click', () => setViewMode('date'));
    tabByGroup.addEventListener('click', () => setViewMode('group'));

    // Real-time Search Input
    //  Bolt: Added a 150ms debounce to prevent executing O(N) SQLite queries and full DOM
    // re-renders on every single keystroke. Reduces IPC calls by ~80% during rapid typing.
    let searchDebounce = null;
    searchInput.addEventListener('input', (e) => {
      currentFilter = e.target.value;
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => {
        loadHistory();
      }, 150);
    });

    // Modal dialog handling for Clear Browsing Data
    const modalClear = document.getElementById('modal-clear');
    const btnOpenClear = document.getElementById('btn-open-clear');
    const btnCloseModal = document.getElementById('btn-close-modal');
    const btnConfirmClear = document.getElementById('btn-confirm-clear');

    if (btnOpenClear && modalClear) {
      btnOpenClear.addEventListener('click', () => { modalClear.style.display = 'flex'; });
    }
    if (btnCloseModal && modalClear) {
      btnCloseModal.addEventListener('click', () => { modalClear.style.display = 'none'; });
    }
    if (btnConfirmClear && modalClear) {
      btnConfirmClear.addEventListener('click', () => {
        const options = {
          history: document.getElementById('chk-history').checked,
          cookies: document.getElementById('chk-cookies').checked,
          cache: document.getElementById('chk-cache').checked,
          downloads: document.getElementById('chk-downloads').checked
        };
        btnConfirmClear.textContent = T('clearing');
        btnConfirmClear.disabled = true;
        if (window.naptureAPI && window.naptureAPI.clearBrowsingData) {
          window.naptureAPI.clearBrowsingData(options).then(() => {
            modalClear.style.display = 'none';
            btnConfirmClear.textContent = T('clear_data_btn');
            btnConfirmClear.disabled = false;
            loadHistory();
            showToast(T('browsing_data_cleared'));
          });
        }
      });
    }

    // Listen for live browser data import events
    if (window.naptureAPI && window.naptureAPI.onBrowserDataImported) {
      window.naptureAPI.onBrowserDataImported(() => {
        if (typeof loadHistory === 'function') loadHistory();
      });
    }

    // Initial load
    loadHistory();
  