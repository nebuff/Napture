// Napture static site — cookie and ads consent notice.
// The AdSense loader in each page's <head> is marked type="text/plain", so it stays
// inert until a visitor accepts. This file draws the notice, turns the loader on and
// remembers the choice in localStorage.
(function () {
  'use strict';

  const STORAGE_KEY = 'napture_consent_v1';
  const NOTICE_ID = 'consent-notice';
  let notice = null;

  function readDecision() {
    try {
      const value = window.localStorage.getItem(STORAGE_KEY);
      return value === 'granted' || value === 'denied' ? value : null;
    } catch (error) {
      // Private mode or blocked storage: ask again rather than assume consent.
      return null;
    }
  }

  function saveDecision(decision) {
    try {
      window.localStorage.setItem(STORAGE_KEY, decision);
    } catch (error) {
      // Without storage the choice only lasts for this page view.
    }
  }

  // Swap the inert AdSense tag for a live one so no request reaches Google before consent.
  function activateAds() {
    document.querySelectorAll('script[data-consent="ads"]').forEach((blocked) => {
      if (blocked.dataset.consentLoaded === 'true') return;

      const live = document.createElement('script');
      live.async = true;
      live.src = blocked.src;
      if (blocked.crossOrigin) live.crossOrigin = blocked.crossOrigin;
      live.dataset.consentLoaded = 'true';

      blocked.parentNode.insertBefore(live, blocked.nextSibling);
      blocked.dataset.consentLoaded = 'true';
    });
  }

  function hideNotice(immediate) {
    if (!notice) return;
    const element = notice;
    notice = null;

    if (immediate) {
      element.remove();
      return;
    }

    element.classList.remove('is-visible');
    element.classList.add('is-leaving');
    window.setTimeout(() => element.remove(), 250);
  }

  function decide(decision) {
    saveDecision(decision);
    if (decision === 'granted') activateAds();
    hideNotice(false);
  }

  function buildNotice() {
    const element = document.createElement('div');
    element.className = 'consent-notice';
    element.id = NOTICE_ID;
    element.setAttribute('role', 'dialog');
    element.setAttribute('aria-labelledby', 'consent-title');
    element.setAttribute('aria-describedby', 'consent-copy');

    const copy = document.createElement('div');
    copy.className = 'consent-copy';

    const title = document.createElement('h2');
    title.className = 'consent-title';
    title.id = 'consent-title';
    title.textContent = 'Cookies and ads';

    const text = document.createElement('p');
    text.className = 'consent-text';
    text.id = 'consent-copy';
    text.append('Napture\u2019s site is free thanks to Google AdSense. If you accept, Google and its partners may use cookies to personalise ads and measure them. ');
    const policy = document.createElement('a');
    policy.href = 'legal.html';
    policy.textContent = 'Privacy policy';
    text.append(policy);

    const actions = document.createElement('div');
    actions.className = 'consent-actions';

    const reject = document.createElement('button');
    reject.type = 'button';
    reject.className = 'consent-btn consent-reject';
    reject.textContent = 'Reject';
    reject.addEventListener('click', () => decide('denied'));

    const accept = document.createElement('button');
    accept.type = 'button';
    accept.className = 'consent-btn consent-accept';
    accept.textContent = 'Accept ads';
    accept.addEventListener('click', () => decide('granted'));

    actions.append(reject, accept);
    copy.append(title, text);
    element.append(copy, actions);

    return element;
  }

  function showNotice() {
    if (notice) return;
    notice = buildNotice();
    document.body.appendChild(notice);

    // Let the element paint once before the slide-in transition runs.
    window.requestAnimationFrame(() => {
      if (notice) notice.classList.add('is-visible');
    });
  }

  function init() {
    const decision = readDecision();

    // A rejection is a decision too: keep ads off and stay quiet on later visits.
    // The report site sends visitors here with #cookie-settings to change it.
    if (decision === 'granted') activateAds();
    if (decision === null || window.location.hash === '#cookie-settings') showNotice();

    document.querySelectorAll('[data-consent-settings]').forEach((trigger) => {
      trigger.addEventListener('click', showNotice);
    });
  }

  window.NaptureConsent = { open: showNotice, get: readDecision };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
