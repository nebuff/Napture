// Header of the glance window. The page in the glance is a separate view with
// its own document, so nothing here can be changed by the site being shown.
(function () {
  const api = window.naptureGlance;
  const params = new URLSearchParams(location.search);
  const glanceId = params.get('id') || '';
  const prefersDark = params.get('dark') !== '0';

  document.documentElement.setAttribute('data-nb-theme', prefersDark ? 'dark' : 'light');

  const titleEl = document.getElementById('glance-title');
  const faviconEl = document.getElementById('glance-favicon');
  const siteEl = document.getElementById('glance-site');
  const pathEl = document.getElementById('glance-path');
  const lockEl = document.getElementById('glance-lock');
  const closeEl = document.getElementById('glance-close');

  if (!api) return;

  // A favicon that fails to load leaves a gap; hide it and keep the labels.
  faviconEl.addEventListener('error', () => {
    faviconEl.hidden = true;
    faviconEl.removeAttribute('src');
  });

  api.onState((state) => {
    if (!state) return;
    const title = typeof state.title === 'string' && state.title ? state.title : 'Glance';
    titleEl.textContent = title;
    document.title = title;

    if (typeof state.favicon === 'string' && state.favicon) {
      if (faviconEl.getAttribute('src') !== state.favicon) faviconEl.setAttribute('src', state.favicon);
      faviconEl.hidden = false;
    }

    const address = state.address && typeof state.address === 'object' ? state.address : {};
    siteEl.textContent = address.siteName || '';
    pathEl.textContent = address.path || '';
    // The lock only shows for a secure connection; http gets no claim either way.
    lockEl.hidden = !address.secure;

    document.body.classList.toggle('is-loading', !!state.loading);
  });

  closeEl.addEventListener('click', () => api.close(glanceId));
})();
