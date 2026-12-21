/** @jest-environment jsdom */
const fs = require('fs');
const path = require('path');

const cookieConsent = require('../../napture/cookie-consent-preload');

function mount(html) {
  document.body.innerHTML = html;
  return document;
}

describe('cookie popup setting values', () => {
  test('defaults to auto reject and normalizes unknown values', () => {
    expect(cookieConsent.SETTING_KEY).toBe('cookiePopups');
    expect(cookieConsent.DEFAULT_MODE).toBe('reject_all');
    expect(cookieConsent.MODES).toEqual(['off', 'reject_all', 'allow_all']);
    expect(cookieConsent.normalizeMode(undefined)).toBe('reject_all');
    expect(cookieConsent.normalizeMode('bogus')).toBe('reject_all');
    expect(cookieConsent.normalizeMode('off')).toBe('off');
    expect(cookieConsent.normalizeMode('allow_all')).toBe('allow_all');
  });

  test('maps setting values to click actions', () => {
    expect(cookieConsent.actionForMode('off')).toBeNull();
    expect(cookieConsent.actionForMode('reject_all')).toBe('reject');
    expect(cookieConsent.actionForMode('allow_all')).toBe('allow');
    expect(cookieConsent.actionForMode('missing')).toBe('reject');
  });

  test('settings UI exposes the dropdown with the default selected', () => {
    const settingsUi = require('../../napture/settings-ui');
    expect(settingsUi.getDefaultSettings().cookiePopups).toBe('reject_all');
    const html = settingsUi.buildSettingsPage();
    expect(html).toContain('id="setting-cookiePopups"');
    expect(html).toContain('Cookie popups');
    expect(html).toContain('<option value="off"');
    expect(html).toContain('value="reject_all" selected');
    expect(html).toContain('value="allow_all"');
    expect(html).toContain('Auto reject all');
    expect(html).toContain('Auto allow all');
  });

  test('settings page, reset defaults, sync defaults and all languages include the setting', () => {
    const root = path.resolve(__dirname, '../..');
    const page = fs.readFileSync(path.join(root, 'napture/pages/settings-page.js'), 'utf8');
    const resetDefaults = fs.readFileSync(path.join(root, 'napture/main/ipc/settings.js'), 'utf8');
    const syncDefaults = fs.readFileSync(path.join(root, 'napture/db/sync-engine.js'), 'utf8');
    const i18n = require('../../napture/i18n');
    const mainSource = fs.readFileSync(path.join(root, 'napture/main.js'), 'utf8');

    expect(page).toContain("'setting-cookiePopups': 'cookiePopups'");
    expect(resetDefaults).toContain("cookiePopups: 'reject_all'");
    expect(syncDefaults).toContain("cookiePopups: 'reject_all'");
    expect(mainSource).toContain("ipcMain.on('napture:cookie-popups-mode'");
    expect(mainSource).toContain('cookie-consent-preload.js');
    for (const lang of ['en-US', 'en-CA', 'cute']) {
      for (const key of ['cookie_popups_label', 'cookie_popups_desc', 'cookie_popups_off', 'cookie_popups_reject_all', 'cookie_popups_allow_all']) {
        expect(typeof i18n.t(key, lang)).toBe('string');
        expect(i18n.t(key, lang)).not.toBe(key);
      }
    }
  });
});

describe('cookie popup button matching', () => {
  test('prefers specific reject wording over single words', () => {
    const rejectAll = cookieConsent.classifyButton('Reject all', 'reject');
    const reject = cookieConsent.classifyButton('Reject', 'reject');
    const necessary = cookieConsent.classifyButton('Only necessary', 'reject');
    expect(rejectAll).not.toBeNull();
    expect(reject).not.toBeNull();
    expect(necessary).not.toBeNull();
    expect(rejectAll.strong).toBe(true);
    expect(rejectAll.score).toBeGreaterThan(reject.score);
    expect(necessary.score).toBeGreaterThan(reject.score);
  });

  test('matches English, French, German, Spanish and Cute Engwish wording', () => {
    for (const text of [
      'Reject all',
      'Decline all cookies',
      'Only necessary cookies',
      'Necessary only',
      'Continue without accepting',
      'Tout refuser',
      'Refuser tous les cookies',
      'Alle ablehnen',
      'Nur notwendige',
      'Rechazar todo',
      'Rifiuta tutto',
      'Rejeitar tudo',
      'Alles weigeren',
      'Weject aww',
      'Only necessawy'
    ]) {
      expect(cookieConsent.matchesActionText(text, 'reject')).toBe(true);
    }
  });

  test('matches allow wording and separates the two actions', () => {
    for (const text of ['Accept all', 'Allow all cookies', 'Accept cookies', 'I accept', 'Tout accepter', 'Alle akzeptieren', 'Aceptar todo', 'Awwow aww', 'Accept aww cookies']) {
      expect(cookieConsent.matchesActionText(text, 'allow')).toBe(true);
    }
    expect(cookieConsent.matchesActionText('Accept all', 'reject')).toBe(false);
    expect(cookieConsent.matchesActionText('Reject all', 'allow')).toBe(false);
    expect(cookieConsent.matchesActionText('Accept payment', 'allow')).toBe(false);
  });

  test('single-word buttons are weak and need a consent container', () => {
    const weak = cookieConsent.classifyButton('Accept', 'allow');
    expect(weak).not.toBeNull();
    expect(weak.strong).toBe(false);

    mount('<div id="search"><button>Accept</button></div>');
    expect(cookieConsent.findCookieConsentButton(document, 'allow')).toBeNull();

    mount('<div class="cookie-banner"><button>Accept</button></div>');
    const button = cookieConsent.findCookieConsentButton(document, 'allow');
    expect(button).not.toBeNull();
    expect(button.textContent).toBe('Accept');
  });
});

describe('cookie popup decision logic', () => {
  test('uses known OneTrust selectors for the requested action', () => {
    mount(`
      <div id="onetrust-banner-sdk">
        <button id="onetrust-accept-btn-handler">Accept All</button>
        <button id="onetrust-reject-all-handler">Reject All</button>
      </div>
    `);
    expect(cookieConsent.findCookieConsentButton(document, 'reject').id).toBe('onetrust-reject-all-handler');
    expect(cookieConsent.findCookieConsentButton(document, 'allow').id).toBe('onetrust-accept-btn-handler');
  });

  test('uses known selectors for common consent tools', () => {
    const cases = [
      ['<div id="CybotCookiebotDialog"><button id="CybotCookiebotDialogBodyButtonDecline">Decline</button><button id="CybotCookiebotDialogBodyButtonAccept">Allow</button></div>', 'CybotCookiebotDialogBodyButtonDecline', 'CybotCookiebotDialogBodyButtonAccept'],
      ['<div id="didomi-host"><button id="didomi-notice-disagree-button">Disagree</button><button id="didomi-notice-agree-button">Agree</button></div>', 'didomi-notice-disagree-button', 'didomi-notice-agree-button'],
      ['<div id="truste-consent-content"><a class="truste-consent-required">Required Only</a><button class="truste-consent-button">Accept</button></div>', 'truste-consent-required', 'truste-consent-button'],
      ['<div id="sp_message_container_1"><button title="Reject All">No</button><button title="Accept All">Yes</button></div>', 'Reject All', 'Accept All'],
      ['<div id="usercentrics-root"><button data-testid="uc-deny-all-button">Deny</button><button data-testid="uc-accept-all-button">Accept</button></div>', 'uc-deny-all-button', 'uc-accept-all-button'],
      ['<div class="cky-consent-container"><button class="cky-btn-reject">Reject</button><button class="cky-btn-accept">Accept</button></div>', 'cky-btn-reject', 'cky-btn-accept'],
      ['<div class="osano-cm-window"><button class="osano-cm-denyAll">Deny</button><button class="osano-cm-acceptAll">Accept</button></div>', 'osano-cm-denyAll', 'osano-cm-acceptAll'],
      ['<div class="klaro"><button class="cm-btn-danger">Decline</button><button class="cm-btn-success">Accept</button></div>', 'cm-btn-danger', 'cm-btn-success'],
      ['<div id="qc-cmp2-ui"><button class="qc-cmp2-reject-all-handler">Reject All</button><button class="qc-cmp2-accept-all-handler">Accept All</button></div>', 'qc-cmp2-reject-all-handler', 'qc-cmp2-accept-all-handler']
    ];
    for (const [html, rejectId, allowId] of cases) {
      mount(html);
      const reject = cookieConsent.findCookieConsentButton(document, 'reject');
      const allow = cookieConsent.findCookieConsentButton(document, 'allow');
      expect(reject).not.toBeNull();
      expect(allow).not.toBeNull();
      const describeEl = (el) => [el.id, el.className, el.getAttribute('data-testid') || '', el.getAttribute('title') || ''].join(' ');
      if (rejectId) expect(describeEl(reject)).toContain(rejectId);
      if (allowId) expect(describeEl(allow)).toContain(allowId);
    }
  });

  test('picks the most specific reject option from a generic banner', () => {
    mount(`
      <div class="cookie-banner">
        <button>Reject</button>
        <button>Only necessary</button>
        <button>Reject all</button>
        <button>Accept all</button>
      </div>
    `);
    const button = cookieConsent.findCookieConsentButton(document, 'reject');
    expect(button.textContent).toBe('Reject all');
  });

  test('ignores hidden and disabled buttons', () => {
    mount(`
      <div class="cookie-banner">
        <button disabled>Reject all</button>
        <button style="display: none">Reject all</button>
        <button aria-hidden="true" hidden>Reject all</button>
        <button>Decline all</button>
      </div>
    `);
    expect(cookieConsent.findCookieConsentButton(document, 'reject').textContent).toBe('Decline all');
  });

  test('does not click inside password or payment forms', () => {
    mount(`
      <form>
        <input type="password" name="password">
        <button type="button">Accept all</button>
        <button type="button">Reject all</button>
      </form>
      <form>
        <input autocomplete="cc-number" name="cardnumber">
        <button type="button">Accept all</button>
        <button type="button">Reject all</button>
      </form>
      <div class="payment-box login-box">
        <input type="password">
        <button>Accept all</button>
      </div>
    `);
    expect(cookieConsent.findCookieConsentButton(document, 'reject')).toBeNull();
    expect(cookieConsent.findCookieConsentButton(document, 'allow')).toBeNull();
  });

  test('finds buttons inside open shadow roots', () => {
    mount('<div id="usercentrics-root"></div>');
    const host = document.getElementById('usercentrics-root');
    const shadow = host.attachShadow({ mode: 'open' });
    const button = document.createElement('button');
    button.setAttribute('data-testid', 'uc-deny-all-button');
    button.textContent = 'Deny';
    shadow.appendChild(button);
    expect(cookieConsent.findCookieConsentButton(document, 'reject')).toBe(button);
  });
});

describe('cookie popup runtime', () => {
  test('does nothing when the setting is off', () => {
    document.body.innerHTML = '<div class="cookie-banner"><button>Reject all</button></div>';
    const button = document.querySelector('button');
    const onClick = jest.fn();
    button.addEventListener('click', onClick);
    const runtime = cookieConsent.startCookieConsent({ doc: document, win: window, mode: 'off', maxDurationMs: 100 });
    expect(runtime.action).toBeNull();
    expect(onClick).not.toHaveBeenCalled();
    runtime.stop();
  });

  test('clicks the matching reject or accept button on page load', () => {
    document.body.innerHTML = `
      <div class="cookie-banner">
        <button id="accept">Accept all</button>
        <button id="reject">Reject all</button>
      </div>
    `;
    const onClick = jest.fn();
    document.getElementById('reject').addEventListener('click', onClick);
    const runtime = cookieConsent.startCookieConsent({ doc: document, win: window, mode: 'reject_all', maxDurationMs: 100 });
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(runtime.clicked()).toBe(document.getElementById('reject'));
    runtime.stop();

    onClick.mockClear();
    document.getElementById('accept').addEventListener('click', onClick);
    const allowRuntime = cookieConsent.startCookieConsent({ doc: document, win: window, mode: 'allow_all', maxDurationMs: 100 });
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(allowRuntime.clicked()).toBe(document.getElementById('accept'));
    allowRuntime.stop();
  });

  test('catches a late banner with the mutation observer and stops after the timeout', async () => {
    document.body.innerHTML = '<div class="page">No banner yet</div>';
    const runtime = cookieConsent.startCookieConsent({
      doc: document,
      win: window,
      mode: 'reject_all',
      maxDurationMs: 2000,
      retryIntervalMs: 1000,
      mutationDebounceMs: 20
    });
    const banner = document.createElement('div');
    banner.className = 'cookie-banner';
    const button = document.createElement('button');
    button.textContent = 'Reject all';
    const onClick = jest.fn();
    button.addEventListener('click', onClick);
    banner.appendChild(button);
    document.body.appendChild(banner);
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(runtime.clicked()).toBe(button);
    runtime.stop();

    document.body.innerHTML = '<div>No banner</div>';
    const stopped = cookieConsent.startCookieConsent({
      doc: document,
      win: window,
      mode: 'reject_all',
      maxDurationMs: 40,
      retryIntervalMs: 15
    });
    await new Promise((resolve) => setTimeout(resolve, 70));
    const late = document.createElement('button');
    late.textContent = 'Reject all';
    const lateClick = jest.fn();
    late.addEventListener('click', lateClick);
    const wrap = document.createElement('div');
    wrap.className = 'cookie-banner';
    wrap.appendChild(late);
    document.body.appendChild(wrap);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(lateClick).not.toHaveBeenCalled();
    stopped.stop();
  });
});
