'use strict';

// Cookie consent popup handler for external pages. It runs as a dedicated
// preload script in the isolated world (registered per session in main.js), so
// it reads and clicks page DOM without sharing the page's JavaScript world.
// The pure decision helpers are exported for unit tests.

const SETTING_KEY = 'cookiePopups';
const MODES = ['off', 'reject_all', 'allow_all'];
const DEFAULT_MODE = 'reject_all';

const ACTIONS = {
  reject_all: 'reject',
  allow_all: 'allow'
};

function normalizeMode(value) {
  return MODES.indexOf(value) === -1 ? DEFAULT_MODE : value;
}

function actionForMode(mode) {
  const normalized = normalizeMode(mode);
  return ACTIONS[normalized] || null;
}

function normalizeLabel(text) {
  return String(text == null ? '' : text)
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[\s.,;:!?()[\]{}<>|/\\-]+|[\s.,;:!?()[\]{}<>|/\\-]+$/g, '')
    .trim();
}

// Each pattern has a score. Higher scores are more specific options such as
// "Reject all" or "Only necessary". Weak patterns (single words like "Accept")
// only match inside a consent-looking container.
const REJECT_PATTERNS = [
  { test: /\b(reject|decline|refuse|deny) (all|everything)( cookies)?\b/, score: 120, strong: true },
  { test: /\b(weject|decwine) aww\b/, score: 120, strong: true },
  { test: /\b(reject|decline|refuse|deny) (optional |non-essential )?cookies\b/, score: 108, strong: true },
  { test: /\b(only|use only|allow only|needed)\s+(strictly\s+)?(necessary|essential|required)( cookies)?\b/, score: 112, strong: true },
  { test: /\b(strictly\s+)?(necessary|essential|required)( cookies)? only\b/, score: 112, strong: true },
  { test: /\b(onwy|only) necessawy\b/, score: 112, strong: true },
  { test: /\bcontinue without (accepting|agreeing|consent)\b/, score: 105, strong: true },
  { test: /\bdo not (sell|share)\b/, score: 100, strong: true },
  // French
  { test: /\b(tout )?(refuser|rejeter)( tout| tous)?\b/, score: 118, strong: true },
  { test: /\bcontinuer sans accepter\b/, score: 108, strong: true },
  { test: /\b(uniquement|seulement) (les )?(cookies )?(necessaires|essentiels)\b/, score: 112, strong: true },
  // German
  { test: /\b(alle |alles )?(ablehnen|verweigern|abstimmen)\b/, score: 118, strong: true },
  { test: /\bnur (notwendige|erforderliche|essenzielle)\b/, score: 112, strong: true },
  // Spanish
  { test: /\b(rechazar|denegar) (todo|todas|todos)\b/, score: 118, strong: true },
  { test: /\b(solo|solamente) (las )?(necesarias|esenciales)\b/, score: 112, strong: true },
  // Italian
  { test: /\b(rifiuta|nega) (tutto|tutti)\b/, score: 118, strong: true },
  { test: /\b(solo|soltanto) (i )?(necessari|essenziali)\b/, score: 112, strong: true },
  // Portuguese
  { test: /\b(rejeitar|recusar) (tudo|todos)\b/, score: 118, strong: true },
  { test: /\b(apenas|somente) (os )?(necessarios|essenciais)\b/, score: 112, strong: true },
  // Dutch
  { test: /\b(alles )?(weigeren|afwijzen)\b/, score: 118, strong: true },
  { test: /\b(alleen|enkel) (noodzakelijke|vereiste)\b/, score: 112, strong: true },
  // Weak single words
  { test: /\breject\b/, score: 60, strong: false },
  { test: /\bdecline\b/, score: 55, strong: false },
  { test: /\brefuse\b/, score: 55, strong: false },
  { test: /\bdeny\b/, score: 50, strong: false },
  { test: /\bweject\b/, score: 55, strong: false },
  { test: /\bdecwine\b/, score: 50, strong: false },
  { test: /\brefuser\b/, score: 55, strong: false },
  { test: /\bablehnen\b/, score: 55, strong: false },
  { test: /\brechazar\b/, score: 55, strong: false },
  { test: /\brifiuta\b/, score: 55, strong: false },
  { test: /\brejeitar\b/, score: 55, strong: false },
  { test: /\bweigeren\b/, score: 55, strong: false }
];

const ALLOW_PATTERNS = [
  { test: /\b(accept|allow|agree to) all( cookies)?\b/, score: 120, strong: true },
  { test: /\baccept all\b/, score: 120, strong: true },
  { test: /\b(accept|allow) (cookies|and continue)\b/, score: 110, strong: true },
  { test: /\bi (accept|agree)\b/, score: 95, strong: true },
  { test: /\b(accept|awwow) aww( cookies)?\b/, score: 120, strong: true },
  { test: /\baccept aww\b/, score: 120, strong: true },
  // French
  { test: /\b(accepter|autoriser) (tout|tous)\b/, score: 120, strong: true },
  { test: /\btout (accepter|autoriser)\b/, score: 120, strong: true },
  // German
  { test: /\b(alle |alles )?(akzeptieren|zulassen|zustimmen)\b/, score: 120, strong: true },
  // Spanish
  { test: /\b(aceptar|permitir) (todo|todas|todos)\b/, score: 120, strong: true },
  // Italian
  { test: /\b(accetta|consenti) (tutto|tutti)\b/, score: 120, strong: true },
  // Portuguese
  { test: /\b(aceitar|permitir) (tudo|todos)\b/, score: 120, strong: true },
  // Dutch
  { test: /\b(alles )?(accepteren|toestaan)\b/, score: 120, strong: true },
  // Weak single words
  { test: /\baccept\b/, score: 60, strong: false },
  { test: /\ballow\b/, score: 55, strong: false },
  { test: /\bagree\b/, score: 50, strong: false },
  { test: /\bawwow\b/, score: 55, strong: false },
  { test: /\baccepter\b/, score: 55, strong: false },
  { test: /\bakzeptieren\b/, score: 55, strong: false },
  { test: /\baceptar\b/, score: 55, strong: false },
  { test: /\baccetta\b/, score: 55, strong: false },
  { test: /\baceitar\b/, score: 55, strong: false },
  { test: /\baccepteren\b/, score: 55, strong: false }
];

function classifyButton(text, action) {
  if (action !== 'reject' && action !== 'allow') return null;
  const label = normalizeLabel(text);
  if (!label || label.length > 120) return null;
  // Never treat purchase, sign-in or payment actions as cookie consent.
  if (/\b(payment|pay now|checkout|purchase|buy now|subscribe|sign in|log in|login|register|order now|donate)\b/.test(label)) return null;
  const patterns = action === 'reject' ? REJECT_PATTERNS : ALLOW_PATTERNS;
  let best = null;
  for (const pattern of patterns) {
    if (!pattern.test.test(label)) continue;
    if (!best || pattern.score > best.score) {
      best = { action, score: pattern.score, strong: pattern.strong, label };
    }
  }
  return best;
}

function matchesActionText(text, action) {
  return classifyButton(text, action) !== null;
}

// Known consent manager selectors, most specific option first.
const CMP_REJECT_SELECTORS = [
  // OneTrust
  '#onetrust-reject-all-handler',
  '.ot-pc-refuse-all-handler',
  '#onetrust-pc-sdk .ot-pc-refuse-all-handler',
  // Cookiebot
  '#CybotCookiebotDialogBodyButtonDecline',
  '#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll',
  // Quantcast
  '#qc-cmp2-ui .qc-cmp2-reject-all-handler',
  '.qc-cmp2-reject-all-handler',
  '[data-testid="reject-all"]',
  // Didomi
  '#didomi-notice-disagree-button',
  '.didomi-continue-without-agreeing',
  // TrustArc
  '.truste-consent-button.truste-consent-required',
  '.truste-consent-required',
  '#truste-consent-required',
  // Sourcepoint
  '#sp_message_container button[title="Reject All"]',
  '[id^="sp_message_container"] button[title="Reject All"]',
  '.sp-message-container button[title="Reject All"]',
  'button[title="Reject All"]',
  // Usercentrics
  '#uc-deny-all',
  'button[data-testid="uc-deny-all-button"]',
  '[data-testid="uc-deny-all-button"]',
  '.uc-deny-all-button',
  // CookieYes
  '.cky-btn-reject',
  '[data-cky-tag="reject-button"]',
  // Osano
  '.osano-cm-denyAll',
  '.osano-cm-deny',
  // Klaro
  '.klaro .cm-btn-danger',
  '#klaro .cm-btn-danger'
];

const CMP_ALLOW_SELECTORS = [
  // OneTrust
  '#onetrust-accept-btn-handler',
  // Cookiebot
  '#CybotCookiebotDialogBodyButtonAccept',
  '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
  // Quantcast
  '#qc-cmp2-ui .qc-cmp2-accept-all-handler',
  '.qc-cmp2-accept-all-handler',
  '[data-testid="accept-all"]',
  // Didomi
  '#didomi-notice-agree-button',
  // TrustArc
  '.truste-consent-button',
  '#truste-consent-button',
  // Sourcepoint
  '#sp_message_container button[title="Accept All"]',
  '[id^="sp_message_container"] button[title="Accept All"]',
  '.sp-message-container button[title="Accept All"]',
  'button[title="Accept All"]',
  // Usercentrics
  '#uc-accept-all',
  'button[data-testid="uc-accept-all-button"]',
  '[data-testid="uc-accept-all-button"]',
  '.uc-accept-all-button',
  // CookieYes
  '.cky-btn-accept',
  '[data-cky-tag="accept-button"]',
  // Osano
  '.osano-cm-acceptAll',
  '.osano-cm-accept',
  // Klaro
  '.klaro .cm-btn-success',
  '#klaro .cm-btn-success'
];

const CONSENT_CONTEXT_SELECTOR = [
  '#onetrust-banner-sdk',
  '#onetrust-consent-sdk',
  '#onetrust-pc-sdk',
  '#CybotCookiebotDialog',
  '#qc-cmp2-ui',
  '.qc-cmp2-container',
  '.qc-cmp-ui-container',
  '#didomi-host',
  '.didomi-popup-container',
  '.didomi-notice-popup',
  '#truste-consent-content',
  '.truste-consent-content',
  '#truste-consent-track',
  '[id^="sp_message_container"]',
  '.sp-message-container',
  '.message-overlay',
  '.message-component',
  '#usercentrics-root',
  '[data-testid="uc-banner"]',
  '#uc-center-container',
  '.cky-consent-container',
  '#cookie-law-info-bar',
  '.cky-banner-element',
  '.osano-cm-window',
  '.osano-cm-dialog',
  '.klaro',
  '#klaro',
  '[id*="cookie" i]',
  '[class*="cookie" i]',
  '[id*="consent" i]',
  '[class*="consent" i]',
  '[id*="gdpr" i]',
  '[class*="gdpr" i]',
  '[id*="cmp-" i]',
  '[class*="cmp-" i]',
  '[role="dialog"]',
  '[aria-modal="true"]'
].join(',');

const SHADOW_HOST_SELECTOR = [
  '#usercentrics-root',
  '#didomi-host',
  '#onetrust-banner-sdk',
  '#CybotCookiebotDialog',
  '[id^="sp_message"]',
  '.osano-cm-window',
  '.klaro',
  '#klaro',
  '[id*="cookie" i]',
  '[class*="cookie" i]',
  '[id*="consent" i]',
  '[class*="consent" i]',
  '[id*="cmp" i]',
  '[class*="cmp" i]'
].join(',');

const CANDIDATE_SELECTOR = 'button, [role="button"], a, input[type="button"], input[type="submit"]';

const SENSITIVE_INPUT_SELECTOR = [
  'input[type="password"]',
  'input[autocomplete*="cc-"]',
  'input[autocomplete="current-password"]',
  'input[autocomplete="new-password"]',
  'input[autocomplete*="one-time-code"]',
  'input[name*="card" i]',
  'input[name*="cvv" i]',
  'input[name*="cvc" i]',
  'input[name*="credit" i]',
  'input[id*="card" i]',
  'input[id*="cvv" i]',
  'input[id*="cvc" i]'
].join(',');

function parentNodeOf(node) {
  if (!node) return null;
  if (node.parentElement) return node.parentElement;
  if (node.parentNode && node.parentNode.nodeType === 11 && node.parentNode.host) return node.parentNode.host;
  if (node.host) return node.host;
  return null;
}

function closestAcrossShadow(node, selector) {
  let current = node;
  while (current) {
    if (current.nodeType === 1 && typeof current.matches === 'function') {
      try {
        if (current.matches(selector)) return current;
      } catch (e) {}
    }
    current = parentNodeOf(current);
  }
  return null;
}

function collectRoots(doc) {
  const roots = [doc];
  if (!doc || typeof doc.querySelectorAll !== 'function') return roots;
  for (let depth = 0; depth < 2; depth++) {
    const next = roots.slice();
    for (const root of next) {
      let hosts = [];
      try { hosts = root.querySelectorAll(SHADOW_HOST_SELECTOR); } catch (e) { hosts = []; }
      for (const host of hosts) {
        if (!host || !host.shadowRoot) continue;
        if (roots.indexOf(host.shadowRoot) === -1) roots.push(host.shadowRoot);
      }
    }
  }
  return roots;
}

function isVisible(el, win) {
  if (!el || el.nodeType !== 1) return false;
  if (el.disabled === true) return false;
  try {
    if (el.getAttribute('aria-disabled') === 'true') return false;
  } catch (e) {}
  let node = el;
  while (node) {
    if (node.nodeType === 1) {
      if (node.hidden === true) return false;
      if (node.getAttribute && node.getAttribute('aria-hidden') === 'true') return false;
    }
    node = parentNodeOf(node);
  }
  try {
    if (win && typeof win.getComputedStyle === 'function') {
      let current = el;
      while (current && current.nodeType === 1) {
        const style = win.getComputedStyle(current);
        if (style) {
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
        }
        current = parentNodeOf(current);
      }
    }
  } catch (e) {}
  return true;
}

function hasSensitiveFields(container) {
  if (!container || typeof container.querySelector !== 'function') return false;
  try {
    return Boolean(container.querySelector(SENSITIVE_INPUT_SELECTOR));
  } catch (e) {
    return false;
  }
}

const PAYMENT_OR_AUTH_CONTAINER = /(payment|checkout|billing|credit|card|cvv|cvc|login|signin|sign-in|password|auth)/i;

function isSafeTarget(el) {
  if (!el) return false;
  const form = closestAcrossShadow(el, 'form, [role="form"]');
  if (form && hasSensitiveFields(form)) return false;
  let node = parentNodeOf(el);
  let depth = 0;
  while (node && node.nodeType === 1 && depth < 4) {
    const tag = String(node.tagName || '').toLowerCase();
    if (tag !== 'html' && tag !== 'body') {
      const ident = String(node.id || '') + ' ' + (typeof node.className === 'string' ? node.className : '');
      if (PAYMENT_OR_AUTH_CONTAINER.test(ident) && (hasSensitiveFields(node) || tag === 'form')) {
        return false;
      }
    }
    node = parentNodeOf(node);
    depth++;
  }
  return true;
}

function elementLabel(el) {
  if (!el) return '';
  const parts = [];
  const tag = String(el.tagName || '').toLowerCase();
  if (tag === 'input') {
    const value = el.value || el.getAttribute('value') || '';
    if (value) parts.push(value);
  }
  let text = '';
  try { text = el.textContent || ''; } catch (e) { text = ''; }
  if (text) parts.push(text);
  try {
    const aria = el.getAttribute('aria-label') || '';
    if (aria) parts.push(aria);
    const title = el.getAttribute('title') || '';
    if (title) parts.push(title);
  } catch (e) {}
  return parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}

function isInConsentContext(el) {
  return Boolean(closestAcrossShadow(el, CONSENT_CONTEXT_SELECTOR));
}

function findCookieConsentButton(doc, action, options) {
  if (!doc || (action !== 'reject' && action !== 'allow')) return null;
  const win = (options && options.win) || doc.defaultView || null;
  const roots = collectRoots(doc);

  // 1. Known consent manager selectors for the chosen action.
  const selectors = action === 'reject' ? CMP_REJECT_SELECTORS : CMP_ALLOW_SELECTORS;
  for (const selector of selectors) {
    for (const root of roots) {
      let nodes = [];
      try { nodes = root.querySelectorAll(selector); } catch (e) { continue; }
      for (const node of nodes) {
        if (!isVisible(node, win)) continue;
        if (!isSafeTarget(node)) continue;
        return node;
      }
    }
  }

  // 2. Generic button text, weighted by specificity and consent context.
  let best = null;
  for (const root of roots) {
    let nodes = [];
    try { nodes = root.querySelectorAll(CANDIDATE_SELECTOR); } catch (e) { continue; }
    for (const node of nodes) {
      if (!isVisible(node, win) || !isSafeTarget(node)) continue;
      const label = elementLabel(node);
      const match = classifyButton(label, action);
      if (!match) continue;
      const inContext = isInConsentContext(node);
      if (!match.strong && !inContext) continue;
      const score = match.score + (inContext ? 15 : 0) - Math.min(label.length, 80) * 0.05;
      if (!best || score > best.score) best = { node, score };
    }
  }
  return best ? best.node : null;
}

function clickElement(el) {
  if (!el) return false;
  try {
    if (typeof el.click === 'function') {
      el.click();
      return true;
    }
  } catch (e) {}
  try {
    const doc = el.ownerDocument;
    if (doc && typeof doc.createEvent === 'function') {
      const event = doc.createEvent('MouseEvents');
      event.initEvent('click', true, true);
      return el.dispatchEvent(event);
    }
  } catch (e) {}
  return false;
}

const DEFAULT_MAX_DURATION_MS = 6000;
const DEFAULT_RETRY_INTERVAL_MS = 400;
const DEFAULT_MUTATION_DEBOUNCE_MS = 180;

function startCookieConsent(options) {
  const opts = options || {};
  const doc = opts.doc;
  const win = opts.win || (doc && doc.defaultView) || null;
  const mode = normalizeMode(opts.mode);
  const action = actionForMode(mode);
  const noop = { stop: function () {}, mode, action: null, clicked: function () { return null; } };
  if (!action || !doc) return noop;

  const setTimer = opts.setTimer || setTimeout;
  const clearTimer = opts.clearTimer || clearTimeout;
  const maxDurationMs = Number.isFinite(opts.maxDurationMs) ? opts.maxDurationMs : DEFAULT_MAX_DURATION_MS;
  const retryIntervalMs = Number.isFinite(opts.retryIntervalMs) ? opts.retryIntervalMs : DEFAULT_RETRY_INTERVAL_MS;
  const mutationDebounceMs = Number.isFinite(opts.mutationDebounceMs) ? opts.mutationDebounceMs : DEFAULT_MUTATION_DEBOUNCE_MS;

  let stopped = false;
  let observer = null;
  let retryTimer = null;
  let debounceTimer = null;
  let timeoutTimer = null;
  let clicked = null;

  function cleanup() {
    if (observer) {
      try { observer.disconnect(); } catch (e) {}
      observer = null;
    }
    if (retryTimer !== null) { clearTimer(retryTimer); retryTimer = null; }
    if (debounceTimer !== null) { clearTimer(debounceTimer); debounceTimer = null; }
    if (timeoutTimer !== null) { clearTimer(timeoutTimer); timeoutTimer = null; }
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    cleanup();
  }

  function attempt() {
    if (stopped) return null;
    const target = findCookieConsentButton(doc, action, { win });
    if (!target) return null;
    if (clickElement(target)) {
      clicked = target;
      stop();
    }
    return target;
  }

  function scheduleRetry() {
    if (stopped) return;
    retryTimer = setTimer(function retry() {
      retryTimer = null;
      if (stopped) return;
      if (attempt() === null) scheduleRetry();
    }, retryIntervalMs);
  }

  const Observer = (win && win.MutationObserver) || (typeof MutationObserver !== 'undefined' ? MutationObserver : null);
  if (Observer) {
    try {
      observer = new Observer(function onMutation() {
        if (stopped || debounceTimer !== null) return;
        debounceTimer = setTimer(function onDebounce() {
          debounceTimer = null;
          if (!stopped) attempt();
        }, mutationDebounceMs);
      });
      const target = doc.documentElement || doc;
      if (target) {
        observer.observe(target, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class', 'style', 'hidden', 'aria-hidden']
        });
      }
    } catch (e) {
      observer = null;
    }
  }

  if (!attempt() && !stopped) {
    scheduleRetry();
    timeoutTimer = setTimer(function onTimeout() {
      timeoutTimer = null;
      stop();
    }, maxDurationMs);
  }

  return {
    mode,
    action,
    stop,
    clicked: function () { return clicked; }
  };
}

function startCookieConsentPreload(ipcRenderer, options) {
  let protocol = '';
  try { protocol = window.location.protocol; } catch (e) { protocol = ''; }
  if (protocol !== 'http:' && protocol !== 'https:') return null;
  if (typeof document === 'undefined') return null;
  let mode = DEFAULT_MODE;
  try {
    mode = normalizeMode(ipcRenderer.sendSync('napture:cookie-popups-mode'));
  } catch (e) {
    mode = DEFAULT_MODE;
  }
  const action = actionForMode(mode);
  if (!action) return null;
  // Skip frames that look like auth or payment surfaces.
  try {
    if (hasSensitiveFields(document)) {
      const root = document.documentElement;
      const ident = root ? String(root.id || '') + ' ' + (typeof root.className === 'string' ? root.className : '') : '';
      const frameEl = window.frameElement;
      const frameIdent = frameEl ? String(frameEl.id || '') + ' ' + (typeof frameEl.className === 'string' ? frameEl.className : '') : '';
      if (PAYMENT_OR_AUTH_CONTAINER.test(ident + ' ' + frameIdent)) return null;
    }
  } catch (e) {}
  return startCookieConsent(Object.assign({ doc: document, win: window, mode }, options || {}));
}

const cookieConsentApi = {
  SETTING_KEY,
  MODES,
  DEFAULT_MODE,
  ACTIONS,
  DEFAULT_MAX_DURATION_MS,
  DEFAULT_RETRY_INTERVAL_MS,
  normalizeMode,
  actionForMode,
  normalizeLabel,
  classifyButton,
  matchesActionText,
  isVisible,
  isSafeTarget,
  isInConsentContext,
  findCookieConsentButton,
  clickElement,
  startCookieConsent,
  startCookieConsentPreload
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = cookieConsentApi;
}

// Auto-start only inside an Electron preload (browser renderer), never in tests
// or the main process.
if (
  typeof window !== 'undefined' &&
  typeof document !== 'undefined' &&
  typeof process !== 'undefined' &&
  process.versions &&
  process.versions.electron
) {
  try {
    /* eslint-disable global-require */
    const electron = require('electron');
    if (electron && electron.ipcRenderer) {
      startCookieConsentPreload(electron.ipcRenderer);
    }
  } catch (e) {}
}
