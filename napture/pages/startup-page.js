// Startup splash script. The markup is written next to this file in userData,
// so the page loads this as a sibling and needs no inline code.
(function () {
  const T = (key, params) => (window.NaptureI18n ? window.NaptureI18n.t(key, params) : key);

  const statusTitle = document.getElementById('status-title');
  const statusSubtitle = document.getElementById('status-subtitle');
  const speedVal = document.getElementById('speed-val');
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

  if (window.naptureAPI && window.naptureAPI.onStartupProgress) {
    window.naptureAPI.onStartupProgress((data) => {
      if (!data) return;
      if (data.title && statusTitle) statusTitle.textContent = data.title;
      if (data.subtitle && statusSubtitle) statusSubtitle.textContent = data.subtitle;
      if (data.status && speedVal) speedVal.textContent = data.status;
    });
  }
})();
