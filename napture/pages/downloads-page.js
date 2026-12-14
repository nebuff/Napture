
    // Translations for text created after the page is built.
    const T = (k, p) => (window.NaptureI18n ? window.NaptureI18n.t(k, p) : k);
    let allDownloads = [];
    let selectedIds = new Set();
    let currentFilter = 'all';
    let currentViewMode = 'date'; // 'date' or 'group'
    let searchQuery = '';
    // Set while a file is being dragged out. A repaint would remove the row the
    // drag started from, so updates wait until the drag ends.
    let isDraggingFile = false;
    let dragResetTimer = null;

    function markFileDragging() {
      isDraggingFile = true;
      clearTimeout(dragResetTimer);
      dragResetTimer = setTimeout(() => { isDraggingFile = false; }, 15000);
    }

    window.addEventListener('dragend', () => { isDraggingFile = false; });
    window.addEventListener('mouseup', () => { isDraggingFile = false; });

    const searchInput = document.getElementById('search-downloads');
    const downloadsContent = document.getElementById('downloads-content');
    const emptyState = document.getElementById('empty-state');
    const batchBar = document.getElementById('batch-bar');
    const selectedCountEl = document.getElementById('selected-count');
    const btnDeselect = document.getElementById('btn-deselect');
    const btnDeleteSelected = document.getElementById('btn-delete-selected');
    const toast = document.getElementById('toast-bar');

    function showToast(msg) {
      if (!toast) return;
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
      if (!timestamp) return T('history_recent');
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

    function getFileTypeClass(filename) {
      const ext = (filename || '').split('.').pop().toLowerCase();
      if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso', '7zip', 'tgz'].includes(ext)) return 'archive';
      if (['exe', 'msi', 'deb', 'rpm', 'appimage', 'sh', 'dmg', 'pkg', 'apk', 'bin'].includes(ext)) return 'executable';
      if (['mp4', 'mkv', 'avi', 'mov', 'webm', 'mp3', 'wav', 'flac', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext)) return 'media';
      if (['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'md'].includes(ext)) return 'document';
      return 'file';
    }

    function getFileCategoryLabel(typeClass) {
      if (typeClass === 'archive') return T('downloads_category_archive');
      if (typeClass === 'executable') return T('downloads_category_executable');
      if (typeClass === 'media') return T('downloads_category_media');
      if (typeClass === 'document') return T('downloads_category_document');
      return T('downloads_category_other');
    }

    function getFileTypeIconSvg(typeClass) {
      if (typeClass === 'archive') {
        return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"></path><path d="m3.3 7 8.7 5 8.7-5"></path><path d="M12 22V12"></path></svg>';
      }
      if (typeClass === 'executable') {
        return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="4 17 10 11 4 5"></polyline><line x1="12" y1="19" x2="20" y2="19"></line></svg>';
      }
      if (typeClass === 'media') {
        return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>';
      }
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line></svg>';
    }

    function getDomain(urlStr) {
      try {
        const u = new URL(urlStr);
        return u.hostname || urlStr;
      } catch (e) {
        return urlStr || '';
      }
    }

    function updateBadges() {
      const activeCount = allDownloads.filter(d => !d.completed && !d.cancelled).length;
      const completedCount = allDownloads.filter(d => d.completed && !d.cancelled).length;

      const bAll = document.getElementById('badge-all');
      const bActive = document.getElementById('badge-active');
      const bCompleted = document.getElementById('badge-completed');

      if (bAll) bAll.textContent = allDownloads.length;
      if (bActive) bActive.textContent = activeCount;
      if (bCompleted) bCompleted.textContent = completedCount;
    }

    function updateBatchBar() {
      if (selectedIds.size > 0) {
        batchBar.classList.add('active');
        if (selectedCountEl) {
          selectedCountEl.textContent = T('items_selected', { count: selectedIds.size });
        }
      } else {
        batchBar.classList.remove('active');
      }
    }

    async function loadDownloads() {
      if (window.naptureAPI && window.naptureAPI.getRecentDownloads) {
        allDownloads = await window.naptureAPI.getRecentDownloads() || [];
      } else if (window.naptureAPI && window.naptureAPI.getDownloadsHistory) {
        allDownloads = await window.naptureAPI.getDownloadsHistory() || [];
      } else {
        allDownloads = [];
      }
      renderDownloads();
    }

    function getFilteredDownloads() {
      return allDownloads.filter(item => {
        if (currentFilter === 'active' && (item.completed || item.cancelled)) return false;
        if (currentFilter === 'completed' && (!item.completed || item.cancelled)) return false;
        if (currentFilter === 'cancelled' && !item.cancelled) return false;

        if (searchQuery) {
          const q = searchQuery.toLowerCase();
          const nameMatch = (item.name || '').toLowerCase().includes(q);
          const urlMatch = (item.url || '').toLowerCase().includes(q);
          if (!nameMatch && !urlMatch) return false;
        }
        return true;
      });
    }

    function renderDownloads() {
      if (!downloadsContent) return;
      downloadsContent.innerHTML = '';
      selectedIds.clear();
      updateBatchBar();
      updateBadges();

      const filtered = getFilteredDownloads();

      if (filtered.length === 0) {
        emptyState.classList.add('active');
        return;
      }
      emptyState.classList.remove('active');

      if (currentViewMode === 'group') {
        renderGroupedByType(filtered);
      } else {
        renderGroupedByDate(filtered);
      }
    }

    function renderGroupedByDate(filtered) {
      const groups = {};
      filtered.forEach(item => {
        const label = formatDateGroup(item.timestamp || item.receivedBytesTime || Date.now());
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
          const row = createDownloadRow(item);
          cardGroup.appendChild(row);
        });

        groupSec.appendChild(cardGroup);
        downloadsContent.appendChild(groupSec);
      });
    }

    function renderGroupedByType(filtered) {
      const groups = {};
      filtered.forEach(item => {
        const typeClass = getFileTypeClass(item.name);
        const label = getFileCategoryLabel(typeClass);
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
          const row = createDownloadRow(item);
          cardGroup.appendChild(row);
        });

        groupSec.appendChild(cardGroup);
        downloadsContent.appendChild(groupSec);
      });
    }

    // The state that decides a row's progress line and menu action.
    function getRowState(item) {
      if (item.cancelled) return 'cancelled';
      if (item.failed) return 'failed';
      if (!item.completed) return 'downloading';
      return 'completed';
    }

    // The second line of a download row.
    function buildSubtext(item) {
      const domain = getDomain(item.url);
      const sizePrefix = item.sizeStr ? item.sizeStr + ' • ' : '';
      const domainSuffix = domain ? ' • ' + domain : '';
      if (!item.completed && !item.cancelled) {
        return sizePrefix + T('status_downloading') + (item.progress !== undefined ? ' (' + Math.round(item.progress) + '%)' : '') + domainSuffix;
      }
      if (item.failed) {
        // A tool failure is not a user cancel; say so.
        return sizePrefix + T('status_failed') + domainSuffix;
      }
      if (item.cancelled) {
        return sizePrefix + T('status_cancelled') + domainSuffix;
      }
      return sizePrefix + domain;
    }

    function createDownloadRow(item) {
      const row = document.createElement('div');
      row.className = 'nb-list-item download-row history-row';
      row.dataset.id = item.id;
      row.dataset.state = getRowState(item);
      if (selectedIds.has(item.id)) row.classList.add('is-active');

      // A finished file can be dragged out to the desktop, a file manager or a
      // page. The native drag starts in the main process.
      if (item.path && item.completed && !item.cancelled) {
        row.draggable = true;
        row.addEventListener('dragstart', (e) => {
          e.preventDefault();
          if (e.target.closest('button, input, label, .row-menu')) return;
          markFileDragging();
          if (window.naptureAPI && window.naptureAPI.startDragDownload) {
            window.naptureAPI.startDragDownload({ id: item.id, path: item.path, name: item.name });
          }
        });
      }

      const isDownloading = !item.completed && !item.cancelled;
      const safeTitle = escapeHtml(item.name || T('downloaded_file'));
      const timeStr = escapeHtml(formatTime(item.timestamp || item.receivedBytesTime || Date.now()));
      const subtext = escapeHtml(buildSubtext(item));

      let iconHtml = '';
      if (item.iconUrl) {
        iconHtml = '<img class="file-icon-img" src="' + escapeHtml(item.iconUrl) + '" alt="" style="width: 100%; height: 100%; object-fit: contain;" />';
      } else {
        iconHtml = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline></svg>';
      }

      let progressLine = '';
      if (isDownloading && item.progress !== undefined) {
        progressLine = '<div class="row-progress-line" style="width: ' + Math.min(100, Math.max(0, item.progress)) + '%;"></div>';
      }

      const isChecked = selectedIds.has(item.id) ? 'checked' : '';
      const actionItemHtml = isDownloading
        ? '<button type="button" role="menuitem" class="nb-menu__item btn-cancel-dl"><span class="nb-menu__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg></span><span class="nb-menu__label">' + escapeHtml(T('cancel_download')) + '</span></button>'
        : '<button type="button" role="menuitem" class="nb-menu__item btn-delete-item"><span class="nb-menu__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg></span><span class="nb-menu__label">' + escapeHtml(T('remove_from_list')) + '</span></button>';

      row.innerHTML = `
        <label class="nb-checkbox row-check">
          <input type="checkbox" class="row-chk" data-id="${escapeHtml(item.id)}" ${isChecked}>
        </label>
        <div class="time-cell">${timeStr}</div>
        <div class="nb-list-item__icon favicon-cell" data-path="${escapeHtml(item.path || '')}">
          ${iconHtml}
        </div>
        <div class="nb-list-item__body info-cell">
          <span class="nb-list-item__title row-title" title="${safeTitle}">${safeTitle}</span>
          <span class="nb-list-item__desc row-domain">${subtext}</span>
        </div>
        <div class="actions-cell">
          <button class="nb-icon-btn btn-show-folder" title="${T('show_in_folder')}" aria-label="${T('show_in_folder')}" data-action="open-folder">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path>
            </svg>
          </button>
          <button class="nb-icon-btn action-menu-btn" title="${T('more_options')}" aria-label="${T('more_options')}">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <circle cx="12" cy="5" r="1.5"></circle>
              <circle cx="12" cy="12" r="1.5"></circle>
              <circle cx="12" cy="19" r="1.5"></circle>
            </svg>
          </button>
          <div class="nb-menu row-menu">
            <button type="button" role="menuitem" class="nb-menu__item btn-open-file">
              <span class="nb-menu__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="15 3 21 3 21 9"></polyline><line x1="10" y1="14" x2="21" y2="3"></line></svg></span>
              <span class="nb-menu__label">${T('open_file')}</span>
            </button>
            <button type="button" role="menuitem" class="nb-menu__item btn-pop-folder">
              <span class="nb-menu__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg></span>
              <span class="nb-menu__label">${T('show_in_folder')}</span>
            </button>
            <button type="button" role="menuitem" class="nb-menu__item btn-copy-url">
              <span class="nb-menu__icon"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg></span>
              <span class="nb-menu__label">${T('copy_download_link')}</span>
            </button>
            <div class="nb-menu__divider" role="separator"></div>
            ${actionItemHtml}
          </div>
        </div>
        ${progressLine}
      `;

      // Dynamically fetch native OS file icon if not yet available
      if (!item.iconUrl && item.path && window.naptureAPI && window.naptureAPI.getFileIcon) {
        window.naptureAPI.getFileIcon(item.path).then(dataUrl => {
          if (dataUrl) {
            item.iconUrl = dataUrl;
            const favCell = row.querySelector('.favicon-cell');
            if (favCell) {
              favCell.innerHTML = '<img class="file-icon-img" src="' + escapeHtml(dataUrl) + '" alt="" style="width: 100%; height: 100%; object-fit: contain;" />';
            }
          }
        }).catch(() => {});
      }

      // Checkbox handler
      const chk = row.querySelector('.row-chk');
      if (chk) {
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
      }

      // Title & Info click -> Open file
      const infoCell = row.querySelector('.info-cell');
      if (infoCell) {
        infoCell.addEventListener('click', () => {
          if (window.naptureAPI && window.naptureAPI.openDownloadedFile) {
            window.naptureAPI.openDownloadedFile(item);
          }
        });
      }

      // Quick show in folder button
      const showFolderBtn = row.querySelector('.btn-show-folder');
      if (showFolderBtn) {
        showFolderBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (window.naptureAPI && window.naptureAPI.showDownloadedFileInFolder) {
            window.naptureAPI.showDownloadedFileInFolder(item);
            showToast(T('opened_file_in_folder'));
          }
        });
      }

      // Popover actions
      const actionBtn = row.querySelector('.action-menu-btn');
      const popover = row.querySelector('.row-menu');

      if (actionBtn && popover) {
        actionBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const wasActive = popover.classList.contains('active');
          document.querySelectorAll('.row-menu.active').forEach(p => {
            p.classList.remove('active');
            const parentRow = p.closest('.download-row');
            if (parentRow) parentRow.classList.remove('popover-open');
          });
          if (!wasActive) {
            popover.classList.add('active');
            row.classList.add('popover-open');
          } else {
            row.classList.remove('popover-open');
          }
        });
      }

      const btnOpenFile = row.querySelector('.btn-open-file');
      if (btnOpenFile) {
        btnOpenFile.addEventListener('click', (e) => {
          e.stopPropagation();
          if (popover) popover.classList.remove('active');
          row.classList.remove('popover-open');
          if (window.naptureAPI && window.naptureAPI.openDownloadedFile) {
            window.naptureAPI.openDownloadedFile(item);
          }
        });
      }

      const btnPopFolder = row.querySelector('.btn-pop-folder');
      if (btnPopFolder) {
        btnPopFolder.addEventListener('click', (e) => {
          e.stopPropagation();
          if (popover) popover.classList.remove('active');
          row.classList.remove('popover-open');
          if (window.naptureAPI && window.naptureAPI.showDownloadedFileInFolder) {
            window.naptureAPI.showDownloadedFileInFolder(item);
            showToast(T('opened_file_in_folder'));
          }
        });
      }

      const btnCopyUrl = row.querySelector('.btn-copy-url');
      if (btnCopyUrl) {
        btnCopyUrl.addEventListener('click', (e) => {
          e.stopPropagation();
          if (popover) popover.classList.remove('active');
          row.classList.remove('popover-open');
          if (item.url) {
            navigator.clipboard.writeText(item.url);
            showToast(T('download_url_copied'));
          }
        });
      }

      const btnCancelDl = row.querySelector('.btn-cancel-dl');
      if (btnCancelDl) {
        btnCancelDl.addEventListener('click', (e) => {
          e.stopPropagation();
          if (popover) popover.classList.remove('active');
          row.classList.remove('popover-open');
          if (window.naptureAPI && window.naptureAPI.cancelDownload) {
            window.naptureAPI.cancelDownload(item.id);
            showToast(T('download_cancelled'));
          }
        });
      }

      const btnDeleteItem = row.querySelector('.btn-delete-item');
      if (btnDeleteItem) {
        btnDeleteItem.addEventListener('click', (e) => {
          e.stopPropagation();
          if (popover) popover.classList.remove('active');
          row.classList.remove('popover-open');
          if (window.naptureAPI && window.naptureAPI.deleteDownloadItem) {
            window.naptureAPI.deleteDownloadItem(item.id);
            allDownloads = allDownloads.filter(d => d.id !== item.id);
            renderDownloads();
            showToast(T('download_removed'));
          }
        });
      }

      return row;
    }

    // Deselect handlers
    if (btnDeselect) {
      btnDeselect.addEventListener('click', () => {
        selectedIds.clear();
        document.querySelectorAll('.row-chk').forEach(c => {
          c.checked = false;
          c.closest('.download-row').classList.remove('is-active');
        });
        updateBatchBar();
      });
    }

    // Delete Selected
    if (btnDeleteSelected) {
      btnDeleteSelected.addEventListener('click', () => {
        const ids = Array.from(selectedIds);
        if (ids.length === 0) return;
        if (window.naptureAPI && window.naptureAPI.deleteDownloadItem) {
          Promise.all(ids.map(id => window.naptureAPI.deleteDownloadItem(id))).then(() => {
            allDownloads = allDownloads.filter(d => !selectedIds.has(d.id));
            selectedIds.clear();
            updateBatchBar();
            renderDownloads();
            showToast(T('downloads_removed', { count: ids.length }));
          });
        }
      });
    }

    // Clear completed action
    const btnClearCompletedNav = document.getElementById('btn-clear-completed');
    if (btnClearCompletedNav) {
      btnClearCompletedNav.addEventListener('click', () => {
        const modal = document.getElementById('modal-clear');
        if (modal) modal.style.display = 'flex';
      });
    }

    // Close open popovers when clicking elsewhere
    document.addEventListener('click', () => {
      document.querySelectorAll('.row-menu.active').forEach(p => {
        p.classList.remove('active');
        const parentRow = p.closest('.download-row');
        if (parentRow) parentRow.classList.remove('popover-open');
      });
    });

    // Real-time Search Input with 150ms debounce
    let searchDebounce = null;
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        searchQuery = e.target.value.trim();
        clearTimeout(searchDebounce);
        searchDebounce = setTimeout(() => {
          renderDownloads();
        }, 150);
      });
    }

    // View Header Tabs
    const tabByDate = document.getElementById('tab-by-date');
    const tabByGroup = document.getElementById('tab-by-group');

    if (tabByDate && tabByGroup) {
      const setViewMode = (mode) => {
        const isDate = mode === 'date';
        currentViewMode = isDate ? 'date' : 'group';
        tabByDate.classList.toggle('is-active', isDate);
        tabByGroup.classList.toggle('is-active', !isDate);
        tabByDate.setAttribute('aria-selected', String(isDate));
        tabByGroup.setAttribute('aria-selected', String(!isDate));
        renderDownloads();
      };

      tabByDate.addEventListener('click', () => setViewMode('date'));
      tabByGroup.addEventListener('click', () => setViewMode('group'));
    }

    // Nav Filter Items
    document.querySelectorAll('.nb-nav__item[data-filter]').forEach(item => {
      item.addEventListener('click', () => {
        document.querySelectorAll('.nb-nav__item[data-filter]').forEach(el => el.classList.remove('is-active'));
        item.classList.add('is-active');
        currentFilter = item.getAttribute('data-filter');
        renderDownloads();
      });
    });

    // Open Downloads Folder in OS
    const openFolderHandler = () => {
      if (window.naptureAPI && window.naptureAPI.openDownloadsFolder) {
        window.naptureAPI.openDownloadsFolder();
        showToast(T('opened_downloads_folder'));
      } else if (window.naptureAPI && window.naptureAPI.showDownloadedFileInFolder) {
        window.naptureAPI.showDownloadedFileInFolder({});
        showToast(T('opened_downloads_folder'));
      }
    };

    const btnOpenFolder = document.getElementById('btn-open-folder');
    if (btnOpenFolder) btnOpenFolder.addEventListener('click', openFolderHandler);

    // Reused Clear Browsing Data modal handling (matching Settings and History pages)
    const modalClear = document.getElementById('modal-clear');
    const btnClearCompleted = document.getElementById('btn-clear-completed');
    const btnCloseModal = document.getElementById('btn-close-modal');
    const btnConfirmClear = document.getElementById('btn-confirm-clear');

    if (btnClearCompleted && modalClear) {
      btnClearCompleted.addEventListener('click', () => {
        modalClear.style.display = 'flex';
      });
    }

    if (btnCloseModal && modalClear) {
      btnCloseModal.addEventListener('click', () => {
        modalClear.style.display = 'none';
      });
    }

    if (btnConfirmClear && modalClear) {
      btnConfirmClear.addEventListener('click', () => {
        const options = {
          history: !!(document.getElementById('chk-history') && document.getElementById('chk-history').checked),
          cookies: !!(document.getElementById('chk-cookies') && document.getElementById('chk-cookies').checked),
          cache: !!(document.getElementById('chk-cache') && document.getElementById('chk-cache').checked),
          downloads: !!(document.getElementById('chk-downloads') && document.getElementById('chk-downloads').checked)
        };
        btnConfirmClear.textContent = T('clearing');
        btnConfirmClear.disabled = true;

        const onClearSuccess = () => {
          modalClear.style.display = 'none';
          btnConfirmClear.textContent = T('clear_data_btn');
          btnConfirmClear.disabled = false;
          if (options.downloads) {
            allDownloads = allDownloads.filter(d => !d.completed && !d.cancelled);
            selectedIds.clear();
            updateBatchBar();
            renderDownloads();
          }
          showToast(T('browsing_data_cleared'));
        };

        const onClearFail = () => {
          modalClear.style.display = 'none';
          btnConfirmClear.textContent = T('clear_data_btn');
          btnConfirmClear.disabled = false;
          loadDownloads();
        };

        if (window.naptureAPI && window.naptureAPI.clearBrowsingData) {
          window.naptureAPI.clearBrowsingData(options).then(onClearSuccess).catch(onClearFail);
        } else if (window.naptureAPI && window.naptureAPI.clearDownloadsHistory) {
          window.naptureAPI.clearDownloadsHistory().then(onClearSuccess).catch(onClearFail);
        } else {
          modalClear.style.display = 'none';
          btnConfirmClear.textContent = T('clear_data_btn');
          btnConfirmClear.disabled = false;
        }
      });
    }

    // A new list arrives several times a second while a download runs.
    // Rebuilding every row on each update makes the page flicker and throws
    // away the row menus, so patch the rows in place when the set of rows and
    // their states did not change.
    function updateRowsInPlace(filtered) {
      const rows = downloadsContent.querySelectorAll('.download-row');
      if (rows.length !== filtered.length) return false;
      for (let i = 0; i < rows.length; i++) {
        if (rows[i].dataset.id !== String(filtered[i].id)) return false;
        if (rows[i].dataset.state !== getRowState(filtered[i])) return false;
      }
      filtered.forEach((item, i) => {
        const row = rows[i];
        const desc = row.querySelector('.row-domain');
        if (desc) desc.textContent = buildSubtext(item);

        let line = row.querySelector('.row-progress-line');
        const isActive = !item.completed && !item.cancelled;
        if (isActive && item.progress !== undefined) {
          if (!line) {
            line = document.createElement('div');
            line.className = 'row-progress-line';
            row.appendChild(line);
          }
          line.style.width = Math.min(100, Math.max(0, item.progress)) + '%';
        } else if (line) {
          line.remove();
        }
      });
      return true;
    }

    function applyDownloadUpdate(nextList) {
      allDownloads = nextList || [];
      updateBadges();
      if (isDraggingFile) return;
      if (!updateRowsInPlace(getFilteredDownloads())) {
        renderDownloads();
      }
    }

    // Live updates from main process & active download polling
    if (window.naptureAPI && window.naptureAPI.onDownloadUpdated) {
      window.naptureAPI.onDownloadUpdated((updatedList) => {
        applyDownloadUpdate(updatedList);
      });
    }

    // Auto-update download progress when active downloads are progressing
    let progressPollTimer = null;
    function syncActiveDownloadPolling() {
      const hasActive = allDownloads.some(d => !d.completed && !d.cancelled);
      if (hasActive && !progressPollTimer) {
        progressPollTimer = setInterval(async () => {
          if (window.naptureAPI && window.naptureAPI.getRecentDownloads) {
            const next = await window.naptureAPI.getRecentDownloads() || [];
            applyDownloadUpdate(next);
            if (!allDownloads.some(d => !d.completed && !d.cancelled)) {
              clearInterval(progressPollTimer);
              progressPollTimer = null;
            }
          }
        }, 500);
      } else if (!hasActive && progressPollTimer) {
        clearInterval(progressPollTimer);
        progressPollTimer = null;
      }
    }

    const origRenderDownloads = renderDownloads;
    renderDownloads = function() {
      origRenderDownloads();
      syncActiveDownloadPolling();
    };

    // Initial load
    loadDownloads();
  