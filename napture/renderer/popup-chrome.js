// Renderer for the mini Napture toolbar on real popup windows. Shows the real
// site host and path, back/forward/reload, the secure site-information button
// and the window controls, and follows the popup page's tone in light or dark.
(function () {
  'use strict';

  const api = window.napturePopupChrome;
  const themeApi = window.NapturePopupChrome;
  if (!api || !themeApi) return;

  const root = document.documentElement;
  const body = document.body;
  const addressBar = document.getElementById('popup-address');
  const addressHost = document.getElementById('popup-address-host');
  const addressPath = document.getElementById('popup-address-path');
  const backBtn = document.getElementById('popup-back');
  const forwardBtn = document.getElementById('popup-forward');
  const reloadBtn = document.getElementById('popup-reload');
  const securityBtn = document.getElementById('popup-security');
  const securityLock = document.getElementById('popup-security-lock');
  const securityWarning = document.getElementById('popup-security-warning');
  const securityInfo = document.getElementById('popup-security-info');
  const minimizeBtn = document.getElementById('popup-minimize');
  const closeBtn = document.getElementById('popup-close');
  const securityCard = document.getElementById('popup-security-card');
  const securityCardStatus = document.getElementById('popup-security-status');
  const securityCardHost = document.getElementById('popup-security-host');
  const securityCardUrl = document.getElementById('popup-security-url');

  let securityOpen = false;

  function translate(key, fallback) {
    try {
      const value = api.translate(key);
      return value && value !== key ? value : fallback;
    } catch (e) {
      return fallback;
    }
  }

  function setButtonLabel(button, key, fallback) {
    if (!button) return;
    const label = translate(key, fallback);
    button.title = label;
    button.setAttribute('aria-label', label);
  }

  function applyStaticLabels() {
    setButtonLabel(backBtn, 'go_back', 'Go Back');
    setButtonLabel(forwardBtn, 'go_forward', 'Go Forward');
    setButtonLabel(reloadBtn, 'reload', 'Reload');
    setButtonLabel(minimizeBtn, 'minimize', 'Minimize');
    setButtonLabel(closeBtn, 'close', 'Close');
    setButtonLabel(securityBtn, 'site_information', 'Site information');
  }

  function applyTheme(themeOptions) {
    const theme = themeApi.buildPopupTheme(themeOptions || {});
    root.setAttribute('data-nb-theme', theme.isLight ? 'light' : 'dark');
    root.style.colorScheme = theme.isLight ? 'light' : 'dark';
    body.classList.toggle('has-custom-theme', !!theme.hasCustomTheme);
    body.classList.toggle('has-light-theme', !!theme.isLight);
    body.classList.toggle('has-floating-gradient', !theme.dynamic);

    Object.keys(theme.tokens || {}).forEach((name) => {
      root.style.setProperty(name, theme.tokens[name]);
    });

    const sitePalette = window.NaptureSitePalette;
    if (sitePalette) {
      if (theme.palette) {
        sitePalette.applySitePalette(root, { tokens: theme.palette });
        sitePalette.applySitePalette(body, { tokens: theme.palette });
      } else {
        sitePalette.clearSitePalette(root);
        sitePalette.clearSitePalette(body);
      }
    }
  }

  function setSecurityIcon(icon) {
    const showLock = icon === 'lock';
    const showWarning = icon === 'warning';
    const showInfo = icon !== 'lock' && icon !== 'warning';
    if (securityLock) securityLock.hidden = !showLock;
    if (securityWarning) securityWarning.hidden = !showWarning;
    if (securityInfo) securityInfo.hidden = !showInfo;
  }

  function positionSecurityCard() {
    if (!securityCard || !securityBtn || securityCard.hidden) return;
    const rect = securityBtn.getBoundingClientRect();
    const cardWidth = securityCard.offsetWidth || 300;
    const viewportWidth = window.innerWidth || root.clientWidth || 0;
    const left = Math.max(8, Math.min(rect.left, viewportWidth - cardWidth - 8));
    securityCard.style.left = Math.round(left) + 'px';
    securityCard.style.top = Math.round(rect.bottom + 4) + 'px';
  }

  function setSecurityOpen(open) {
    if (!securityCard || !securityBtn) return;
    securityOpen = !!open;
    securityCard.hidden = !securityOpen;
    securityBtn.setAttribute('aria-expanded', securityOpen ? 'true' : 'false');
    if (securityOpen) positionSecurityCard();
    try {
      if (typeof api.setSecurityPopover === 'function') api.setSecurityPopover(securityOpen);
    } catch (e) {}
  }

  function applyState(state) {
    const data = state && typeof state === 'object' ? state : {};
    const address = themeApi.parseAddress(data.url || '');

    if (addressHost) addressHost.textContent = address.host || address.url || '';
    if (addressPath) addressPath.textContent = address.path || '';
    if (addressBar) {
      addressBar.title = address.url || address.host || '';
      addressBar.setAttribute('aria-label', address.host ? address.host + (address.path || '') : 'Site address');
    }

    const securityLabel = translate(address.labelKey, 'Site information');
    if (securityBtn) {
      securityBtn.dataset.security = address.tone;
      securityBtn.title = securityLabel;
      securityBtn.setAttribute('aria-label', securityLabel);
    }
    setSecurityIcon(address.icon);

    if (securityCard) securityCard.dataset.security = address.tone;
    if (securityCardStatus) securityCardStatus.textContent = securityLabel;
    if (securityCardHost) securityCardHost.textContent = address.host || '';
    if (securityCardUrl) securityCardUrl.textContent = address.url || '';

    if (backBtn) backBtn.disabled = !data.canGoBack;
    if (forwardBtn) forwardBtn.disabled = !data.canGoForward;

    const loading = !!data.loading;
    body.classList.toggle('is-loading', loading);
    if (reloadBtn) reloadBtn.setAttribute('aria-busy', loading ? 'true' : 'false');

    if (data.theme) applyTheme(data.theme);
  }

  function bindClick(element, handler) {
    if (!element) return;
    element.addEventListener('click', (event) => {
      if (event) {
        event.preventDefault();
        event.stopPropagation();
      }
      handler(event);
    });
  }

  bindClick(backBtn, () => {
    if (securityOpen) setSecurityOpen(false);
    api.action('back');
  });
  bindClick(forwardBtn, () => {
    if (securityOpen) setSecurityOpen(false);
    api.action('forward');
  });
  bindClick(reloadBtn, () => {
    if (securityOpen) setSecurityOpen(false);
    api.action('reload');
  });
  bindClick(minimizeBtn, () => api.action('minimize'));
  bindClick(closeBtn, () => api.action('close'));
  bindClick(securityBtn, () => setSecurityOpen(!securityOpen));

  document.addEventListener('click', (event) => {
    if (!securityOpen) return;
    if (securityCard && event.target && securityCard.contains(event.target)) return;
    if (securityBtn && event.target && securityBtn.contains(event.target)) return;
    setSecurityOpen(false);
  });

  document.addEventListener('keydown', (event) => {
    if (event && event.key === 'Escape' && securityOpen) {
      event.preventDefault();
      setSecurityOpen(false);
    }
  });

  window.addEventListener('resize', () => {
    if (securityOpen) positionSecurityCard();
  });

  // Clicking into the page below shrinks the toolbar view again, so treat the
  // toolbar losing focus like a click outside the card.
  window.addEventListener('blur', () => {
    if (securityOpen) setSecurityOpen(false);
  });

  document.addEventListener('contextmenu', (event) => event.preventDefault());

  if (typeof api.onState === 'function') {
    api.onState((next) => {
      if (next && typeof next === 'object') applyState(next);
    });
  }

  applyStaticLabels();
  // Paint the neutral fallback first so the first frame is never unstyled.
  applyTheme({ dynamicBackground: false });

  let initialState = null;
  try { initialState = api.init(); } catch (e) {}
  if (initialState && typeof initialState === 'object') applyState(initialState);
})();
