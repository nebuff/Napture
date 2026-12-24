// Startup splash script. The markup is written next to this file in userData,
// so the page loads this as a sibling and needs no inline code.
(function () {
  const T = (key, params) => (window.NaptureI18n ? window.NaptureI18n.t(key, params) : key);

  const statusTitle = document.getElementById('status-title');
  const statusSubtitle = document.getElementById('status-subtitle');
  const speedVal = document.getElementById('speed-val');
  const timeVal = document.getElementById('time-val');
  const progressBar = document.getElementById('progress-bar');
  const cancelBtn = document.getElementById('startup-cancel');
  const logo = document.querySelector('.brand-logo');

  if (logo) {
    logo.addEventListener('error', () => {
      logo.style.display = 'none';
    });
  }

  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = T(el.getAttribute('data-i18n'));
  });
  try {
    document.title = T('startup_title');
  } catch (e) {}

  function applyProgress(progress) {
    if (!progress || typeof progress !== 'object') return;
    if (progressBar) {
      const percent = typeof progress.percent === 'number' && Number.isFinite(progress.percent)
        ? Math.max(0, Math.min(100, Math.round(progress.percent)))
        : null;
      if (percent === null) {
        progressBar.classList.add('indeterminate');
        progressBar.style.width = '';
      } else {
        progressBar.classList.remove('indeterminate');
        progressBar.style.width = percent + '%';
      }
    }
    if (timeVal && progress.time) timeVal.textContent = progress.time;
    if (cancelBtn) {
      cancelBtn.hidden = !progress.canCancel;
      if (progress.canCancel) {
        cancelBtn.disabled = false;
        cancelBtn.textContent = T('startup_sync_cancel');
      }
    }
  }

  if (cancelBtn) {
    cancelBtn.addEventListener('click', async () => {
      cancelBtn.disabled = true;
      cancelBtn.textContent = T('startup_sync_cancel') + '\u2026';
      try {
        if (window.naptureAPI && typeof window.naptureAPI.cancelSync === 'function') {
          const result = await window.naptureAPI.cancelSync();
          if (result && result.canceled === false) {
            cancelBtn.disabled = false;
            cancelBtn.textContent = T('startup_sync_cancel');
          }
        } else {
          cancelBtn.disabled = false;
          cancelBtn.textContent = T('startup_sync_cancel');
        }
      } catch (e) {
        cancelBtn.disabled = false;
        cancelBtn.textContent = T('startup_sync_cancel');
      }
    });
  }

  if (window.naptureAPI && window.naptureAPI.onStartupProgress) {
    window.naptureAPI.onStartupProgress((data) => {
      if (!data) return;
      if (data.title && statusTitle) statusTitle.textContent = data.title;
      if (data.subtitle && statusSubtitle) statusSubtitle.textContent = data.subtitle;
      if (data.status && speedVal) speedVal.textContent = data.status;
      if (data.progress !== undefined) applyProgress(data.progress);
    });
  }
})();
