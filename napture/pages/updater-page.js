
    const T = (key, params) => (window.NaptureI18n ? window.NaptureI18n.t(key, params) : key);
    const shell = document.getElementById('updater-shell');

    function applyTranslations() {
      document.querySelectorAll('[data-i18n]').forEach((el) => {
        el.textContent = T(el.getAttribute('data-i18n'));
      });
      document.querySelectorAll('[data-i18n-title]').forEach((el) => {
        el.title = T(el.getAttribute('data-i18n-title'));
      });
    }
    applyTranslations();
    const progressBar = document.getElementById('progress-bar');
    const statusTitle = document.getElementById('status-title');
    const statusSubtitle = document.getElementById('status-subtitle');
    const speedVal = document.getElementById('speed-val');
    const timeVal = document.getElementById('time-val');
    const cancelBtn = document.getElementById('cancel-btn');

    function formatSpeed(speedBps) {
      const value = Number(speedBps) || 0;
      if (value >= 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + ' MB/s';
      if (value >= 1024) return Math.round(value / 1024) + ' KB/s';
      return Math.max(0, Math.round(value)) + ' B/s';
    }

    function formatBytes(bytes) {
      const value = Number(bytes) || 0;
      if (value >= 1024 * 1024 * 1024) return (value / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
      if (value >= 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + ' MB';
      if (value >= 1024) return Math.round(value / 1024) + ' KB';
      return Math.round(value) + ' B';
    }

    function formatTime(seconds) {
      if (seconds === undefined || seconds === null || !Number.isFinite(Number(seconds)) || seconds < 0) {
        return T('updater_estimating');
      }
      const total = Math.round(Number(seconds));
      if (total === 0) return T('updater_almost_done');
      if (total < 60) return T('updater_seconds_left', { seconds: total });
      const mins = Math.floor(total / 60);
      const secs = total % 60;
      return T('updater_minutes_left', { minutes: mins, seconds: secs });
    }

    function showDownload(data) {
      const percent = Math.min(100, Math.max(0, Number(data.percent) || 0));
      const resumedFrom = Math.max(0, Number(data.resumedFromBytes) || 0);
      shell.classList.remove('is-error');
      if (cancelBtn) cancelBtn.hidden = false;
      progressBar.classList.remove('indeterminate');
      progressBar.style.width = percent + '%';
      statusTitle.textContent = percent >= 100
        ? T('updater_download_complete')
        : (resumedFrom > 0 ? T('updater_resuming') : T('updater_downloading'));
      statusSubtitle.textContent = percent >= 100
        ? T('updater_applying')
        : (resumedFrom > 0
          ? T('updater_resuming_from', { size: formatBytes(resumedFrom) })
          : T('updater_downloading_package'));

      if (percent >= 100) {
        speedVal.textContent = T('updater_download_complete');
        timeVal.textContent = T('updater_finishing_up_ellipsis');
      } else {
        speedVal.textContent = formatSpeed(data.speedBps) + ' \u00b7 ' + Math.round(percent) + '%';
        timeVal.textContent = formatTime(data.remainingSeconds);
      }
    }

    function showInstalling(status) {
      const text = status || T('updater_applying_update');
      shell.classList.remove('is-error');
      if (cancelBtn) cancelBtn.hidden = true;
      statusTitle.textContent = /^restarting\b/i.test(text) ? T('updater_restarting') : T('updater_installing');
      statusSubtitle.textContent = text;
      progressBar.classList.add('indeterminate');
      progressBar.style.width = '';
      speedVal.textContent = T('updater_finishing_up');
      timeVal.textContent = T('updater_please_wait');
    }

    function showError(message) {
      shell.classList.add('is-error');
      if (cancelBtn) cancelBtn.hidden = true;
      statusTitle.textContent = T('updater_failed');
      statusSubtitle.textContent = message || T('updater_error');
      progressBar.classList.remove('indeterminate');
      progressBar.style.width = '100%';
      speedVal.textContent = T('updater_stopped');
      timeVal.textContent = T('updater_closing_shortly');
    }

    function showCancelled() {
      shell.classList.remove('is-error');
      if (cancelBtn) {
        cancelBtn.hidden = true;
        cancelBtn.disabled = true;
      }
      statusTitle.textContent = T('updater_cancelled');
      statusSubtitle.textContent = T('updater_cancelled_sub');
      progressBar.classList.remove('indeterminate');
      progressBar.style.width = '0%';
      speedVal.textContent = '';
      timeVal.textContent = T('updater_closing');
    }

    if (cancelBtn) {
      if (!window.naptureAPI || !window.naptureAPI.cancelUpdate) {
        cancelBtn.hidden = true;
      } else {
        cancelBtn.addEventListener('click', () => {
          if (cancelBtn.disabled) return;
          cancelBtn.disabled = true;
          cancelBtn.textContent = T('updater_cancelling');
          window.naptureAPI.cancelUpdate().then((result) => {
            // The install already started; there is nothing safe to abort.
            if (!result || !result.cancelled) cancelBtn.hidden = true;
          }).catch(() => {
            cancelBtn.disabled = false;
            cancelBtn.textContent = T('cancel');
          });
        });
      }
    }

    if (window.naptureAPI && window.naptureAPI.onUpdateDownloadCancelled) {
      window.naptureAPI.onUpdateDownloadCancelled(showCancelled);
    }

    if (window.naptureAPI && window.naptureAPI.onUpdateDownloadProgress) {
      window.naptureAPI.onUpdateDownloadProgress((data) => {
        if (!data) return;
        if (data.isExtracting) {
          showInstalling(data.status);
        } else {
          showDownload(data);
        }
      });
    }

    if (window.naptureAPI && window.naptureAPI.onUpdateDownloadError) {
      window.naptureAPI.onUpdateDownloadError((data) => {
        showError(data && data.error);
      });
    }
  