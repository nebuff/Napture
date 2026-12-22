// Renderer for the in-page find bar overlay. Main owns the page search; this
// view only collects the query and shows the match count.
(() => {
  const i18n = window.NaptureI18n || null;
  const lang = new URLSearchParams(window.location.search).get('lang');
  if (i18n && lang && typeof i18n.setActiveLanguage === 'function') {
    i18n.setActiveLanguage(lang);
  }
  const T = (key) => {
    if (!i18n) return key;
    return typeof i18n.tr === 'function' ? i18n.tr(key) : i18n.t(key, 'en-US');
  };

  const input = document.getElementById('find-input');
  const count = document.getElementById('find-count');
  const caseBtn = document.getElementById('find-case');
  const prevBtn = document.getElementById('find-prev');
  const nextBtn = document.getElementById('find-next');
  const closeBtn = document.getElementById('find-close');

  const PALETTE_KEYS = [
    '--nb-popup-bg',
    '--nb-popup-glass',
    '--nb-popup-border',
    '--nb-popup-hover',
    '--nb-popup-active',
    '--nb-popup-divider',
    '--nb-popup-text',
    '--nb-popup-text-muted',
    '--nb-popup-icon',
    '--nb-popup-accent'
  ];

  let matchCase = false;

  function applyTranslations() {
    const placeholder = T('find_in_page_placeholder');
    input.placeholder = placeholder;
    input.setAttribute('aria-label', placeholder);
    caseBtn.title = T('find_in_page_match_case');
    caseBtn.setAttribute('aria-label', T('find_in_page_match_case'));
    prevBtn.title = T('find_in_page_previous');
    prevBtn.setAttribute('aria-label', T('find_in_page_previous'));
    nextBtn.title = T('find_in_page_next');
    nextBtn.setAttribute('aria-label', T('find_in_page_next'));
    closeBtn.title = T('find_in_page_close');
    closeBtn.setAttribute('aria-label', T('find_in_page_close'));
    document.getElementById('find-bar').setAttribute('aria-label', T('find_in_page'));
  }

  function setNavigationEnabled(enabled) {
    prevBtn.disabled = !enabled;
    nextBtn.disabled = !enabled;
  }

  function updateResult(result) {
    const hasQuery = input.value.length > 0;
    if (!hasQuery || !result) {
      count.textContent = '';
      setNavigationEnabled(false);
      return;
    }
    const matches = Math.max(0, Number(result.matches) || 0);
    if (matches === 0) {
      count.textContent = T('find_in_page_no_results');
      setNavigationEnabled(false);
      return;
    }
    const current = Math.min(Math.max(Number(result.activeMatchOrdinal) || 1, 1), matches);
    count.textContent = `${current}/${matches}`;
    setNavigationEnabled(true);
  }

  function focusInput(selectAll) {
    try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
    if (selectAll) {
      try { input.select(); } catch (e) {}
    }
  }

  function sendQuery() {
    if (!window.findBarAPI) return;
    window.findBarAPI.query({ text: input.value, matchCase });
  }

  function toggleCase() {
    matchCase = !matchCase;
    caseBtn.classList.toggle('is-active', matchCase);
    caseBtn.setAttribute('aria-pressed', matchCase ? 'true' : 'false');
    input.focus();
    if (input.value.length > 0) {
      count.textContent = '';
      setNavigationEnabled(false);
    }
    sendQuery();
  }

  input.addEventListener('input', () => {
    count.textContent = '';
    setNavigationEnabled(false);
    sendQuery();
  });

  caseBtn.addEventListener('click', toggleCase);

  prevBtn.addEventListener('click', () => {
    if (window.findBarAPI) window.findBarAPI.next(false);
    input.focus();
  });

  nextBtn.addEventListener('click', () => {
    if (window.findBarAPI) window.findBarAPI.next(true);
    input.focus();
  });

  closeBtn.addEventListener('click', () => {
    if (window.findBarAPI) window.findBarAPI.close();
  });

  document.addEventListener('keydown', (event) => {
    const key = (event.key || '').toLowerCase();
    const modifier = event.ctrlKey || event.metaKey;

    if (event.key === 'Escape') {
      event.preventDefault();
      if (window.findBarAPI) window.findBarAPI.close();
      return;
    }
    if (modifier && !event.altKey && (key === 'f' || event.code === 'KeyF')) {
      event.preventDefault();
      focusInput(true);
      return;
    }
    if ((modifier && !event.altKey && (key === 'g' || event.code === 'KeyG')) || event.key === 'F3') {
      event.preventDefault();
      if (window.findBarAPI) window.findBarAPI.next(!event.shiftKey);
      return;
    }
    if (event.key === 'Enter' && document.activeElement === input) {
      event.preventDefault();
      if (window.findBarAPI) window.findBarAPI.next(!event.shiftKey);
    }
  });

  if (window.findBarAPI) {
    window.findBarAPI.onShow((data) => {
      const root = document.documentElement;
      if (data.isLight) root.setAttribute('data-nb-theme', 'light');
      else root.removeAttribute('data-nb-theme');
      PALETTE_KEYS.forEach((name) => {
        try { root.style.removeProperty(name); } catch (e) {}
      });
      if (data.palette && typeof data.palette === 'object') {
        Object.keys(data.palette).forEach((name) => {
          try { root.style.setProperty(name, data.palette[name]); } catch (e) {}
        });
      }

      matchCase = !!data.matchCase;
      caseBtn.classList.toggle('is-active', matchCase);
      caseBtn.setAttribute('aria-pressed', matchCase ? 'true' : 'false');
      input.value = typeof data.query === 'string' ? data.query : '';
      updateResult(data.result || null);
      focusInput(true);
    });

    window.findBarAPI.onResult((result) => {
      updateResult(result);
    });
  }

  applyTranslations();
})();
