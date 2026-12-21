// Omnibar search suggestion popup dropdown and keyboard navigation handler
// Firefox-style Omnibar Popup Overlay (Downloads & History)
//
// Markup is built from the design system's .nb-menu components defined in
// napture/styles/design-system.css. Only content and theme are supplied here.

let popupI18n = null;
try {
  if (window.NaptureI18n) popupI18n = window.NaptureI18n;
  else if (typeof require === 'function') popupI18n = require('../i18n');
} catch (e) {
  popupI18n = null;
}
const popupLang = new URLSearchParams(window.location.search).get('lang');
if (popupI18n && popupLang && typeof popupI18n.setActiveLanguage === 'function') {
  popupI18n.setActiveLanguage(popupLang);
}
const popupT = (key, params) => {
  if (!popupI18n) return key;
  return typeof popupI18n.tr === 'function' ? popupI18n.tr(key, params) : popupI18n.t(key, 'en-US', params);
};
let currentPopupType = null;
let allHistoryItems = [];
// Set while a file is being dragged out of the menu. A repaint would remove the
// row the drag started from, so updates wait until the drag ends.
let isDraggingDownload = false;
let dragResetTimer = null;
window.addEventListener('dragend', () => { isDraggingDownload = false; });
window.addEventListener('mouseup', () => { isDraggingDownload = false; });

// The downloads menu markup comes from the main process and is replaced on
// every update, so a per-row drag handler would be lost. One document-level
// handler starts the native drag for any finished download row: the OS drag is
// owned by the main process, which is why the dragstart is cancelled here.
document.addEventListener('dragstart', (e) => {
  const row = e.target && e.target.closest ? e.target.closest('.downloads-menu-row[draggable="true"]') : null;
  if (!row) return;
  e.preventDefault();
  if (e.target.closest('button')) return;
  isDraggingDownload = true;
  clearTimeout(dragResetTimer);
  dragResetTimer = setTimeout(() => { isDraggingDownload = false; }, 15000);
  const raw = row.getAttribute('data-drag-payload');
  let data = null;
  try {
    data = JSON.parse(decodeURIComponent(raw || ''));
  } catch (err) {
    return;
  }
  if (window.naptureAPI && window.naptureAPI.startDragDownload) {
    window.naptureAPI.startDragDownload({ id: data.id || '', path: data.path || '', name: data.name || '' });
  }
});

// Escaping is shared with the main renderer; omnibar-popup.html loads
// dom-utils.js before this script.
const popupDomUtils = (typeof require === 'function')
  ? require('./dom-utils')
  : window.NaptureDomUtils;
function escapeHtml(str) {
  return popupDomUtils.escapeHtml(str);
}

// Light favicons in menu rows get the same dark plate as tab favicons.
const popupFaviconContrast = (window.NaptureFaviconContrast && window.naptureAPI && typeof window.naptureAPI.loadFaviconImage === 'function')
  ? window.NaptureFaviconContrast.createFaviconContrastController({
      loadImage: (url) => window.naptureAPI.loadFaviconImage(url)
    })
  : null;
function applyMenuFaviconContrast(root) {
  if (!popupFaviconContrast || !root || typeof root.querySelectorAll !== 'function') return;
  root.querySelectorAll('.nb-menu__icon').forEach((icon) => {
    const img = icon.querySelector('img');
    popupFaviconContrast.apply(icon, img ? img.getAttribute('src') : null);
  });
}

function getFaviconForUrl(url) {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(parsed.hostname)}&sz=32`;
    }
  } catch (e) {}
  return '';
}

function triggerAction(action, data) {
  if (window.naptureAPI && window.naptureAPI.omnibarPopupAction) {
    window.naptureAPI.omnibarPopupAction(action, data);
  }
}
window.triggerAction = triggerAction;

document.addEventListener('click', (e) => {
  const itemBtn = e.target.closest('[data-action]');
  if (!itemBtn) return;
  const action = itemBtn.getAttribute('data-action');
  let data = null;
  const rawData = itemBtn.getAttribute('data-payload');
  if (rawData) {
    try {
      data = JSON.parse(decodeURIComponent(rawData));
    } catch (err) {
      try {
        data = JSON.parse(rawData);
      } catch (err2) {
        console.error('Failed to parse item payload', err2);
      }
    }
  }
  if (action) {
    triggerAction(action, data);
  }
});

let linkbarCloseTimer = null;
let linkbarCloseAnimationTimer = null;
let linkbarClosing = false;
let linkbarContextMenuOpen = false;
let linkbarPointerInside = false;
let linkbarInputFocused = false;
let linkbarMeta = null;
let linkbarEditing = false;
let linkbarSuggestionList = [];
let linkbarSuggestionIndex = -1;
let linkbarSuggestionRequest = 0;
let linkbarSuggestionDebounce = null;
let linkbarSuggestionsVisible = false;

function clearLinkbarCloseTimer() {
  if (linkbarCloseTimer) {
    clearTimeout(linkbarCloseTimer);
    linkbarCloseTimer = null;
  }
}

function clearLinkbarSuggestionTimer() {
  if (linkbarSuggestionDebounce) {
    clearTimeout(linkbarSuggestionDebounce);
    linkbarSuggestionDebounce = null;
  }
}

function scheduleLinkbarClose() {
  if (document.body.dataset.overlayType !== 'linkbar') return;
  if (linkbarContextMenuOpen) return;
  clearLinkbarCloseTimer();
  linkbarCloseTimer = setTimeout(() => {
    linkbarCloseTimer = null;
    if (document.body.dataset.overlayType !== 'linkbar') return;
    if (linkbarInputFocused || linkbarPointerInside || linkbarContextMenuOpen) return;
    closeLinkbarAnimated();
  }, 180);
}

// Main reports the native context menu state. The bar's own menus sit beside
// it, so the bar must stay open until the menu is gone; then it closes normally
// if the pointer is no longer over it.
window.setLinkbarContextMenuOpen = function(open) {
  if (document.body.dataset.overlayType !== 'linkbar') {
    linkbarContextMenuOpen = false;
    return;
  }
  linkbarContextMenuOpen = !!open;
  if (linkbarContextMenuOpen) {
    clearLinkbarCloseTimer();
    clearLinkbarCloseAnimation();
    return;
  }
  if (!linkbarInputFocused && !linkbarPointerInside) scheduleLinkbarClose();
};

function clearLinkbarCloseAnimation() {
  if (linkbarCloseAnimationTimer) {
    clearTimeout(linkbarCloseAnimationTimer);
    linkbarCloseAnimationTimer = null;
  }
  if (linkbarClosing) {
    const container = document.getElementById('popup-container');
    if (container) container.classList.remove('is-closing');
  }
  linkbarClosing = false;
}

// Play the bar shrinking back into the search icon before the native view
// hides, so closing mirrors the expand animation.
function closeLinkbarAnimated() {
  if (document.body.dataset.overlayType !== 'linkbar') {
    triggerAction('linkbar-close');
    return;
  }
  if (linkbarClosing || linkbarContextMenuOpen) return;
  const container = document.getElementById('popup-container');
  const bar = container ? container.querySelector('#address-container') : null;
  if (!container || !bar) {
    triggerAction('linkbar-close');
    return;
  }
  clearLinkbarCloseTimer();
  hideLinkbarSuggestions();
  linkbarClosing = true;
  container.classList.add('is-closing');
  const finish = () => {
    if (!linkbarClosing) return;
    if (linkbarCloseAnimationTimer) {
      clearTimeout(linkbarCloseAnimationTimer);
      linkbarCloseAnimationTimer = null;
    }
    linkbarClosing = false;
    container.classList.remove('is-closing');
    triggerAction('linkbar-close');
  };
  bar.addEventListener('animationend', (event) => {
    if (event.animationName === 'linkbar-popup-collapse') finish();
  }, { once: true });
  linkbarCloseAnimationTimer = setTimeout(finish, 240);
}

// Convert an element rect inside the overlay document into window coordinates.
// The native view places the 36px bar at meta.barRect, with meta.pad transparent
// pixels around it for the shadow.
function linkbarWindowRect(localRect) {
  if (!linkbarMeta || !linkbarMeta.barRect || !localRect) return null;
  const pad = Number(linkbarMeta.pad) || 8;
  const b = linkbarMeta.barRect;
  const left = Math.round(b.x + localRect.left - pad);
  const top = Math.round(b.y + localRect.top - pad);
  const right = Math.round(b.x + localRect.right - pad);
  const bottom = Math.round(b.y + localRect.bottom - pad);
  return { x: left, y: top, left, top, right, bottom, width: right - left, height: bottom - top };
}

function linkbarPopupPalette() {
  const tokens = (window.NaptureSitePalette && window.NaptureSitePalette.POPUP_TOKENS) || [];
  const palette = {};
  let any = false;
  tokens.forEach((name) => {
    const value = document.documentElement.style.getPropertyValue(name) || document.body.style.getPropertyValue(name);
    if (value) {
      palette[name] = value;
      any = true;
    }
  });
  return any ? palette : null;
}

function hideLinkbarSuggestions(notify) {
  clearLinkbarSuggestionTimer();
  linkbarSuggestionRequest++;
  const wasVisible = linkbarSuggestionsVisible;
  linkbarSuggestionList = [];
  linkbarSuggestionIndex = -1;
  linkbarSuggestionsVisible = false;
  if (notify !== false && wasVisible && window.naptureAPI && typeof window.naptureAPI.updateSuggestionsOverlay === 'function') {
    window.naptureAPI.updateSuggestionsOverlay({ suggestions: [], bounds: { x: 0, y: 0, width: 0 } });
  }
}

function renderLinkbarSuggestions() {
  if (!linkbarMeta || !linkbarMeta.barRect || linkbarSuggestionList.length === 0) {
    hideLinkbarSuggestions();
    return;
  }
  if (!window.naptureAPI || typeof window.naptureAPI.updateSuggestionsOverlay !== 'function') {
    linkbarSuggestionsVisible = false;
    return;
  }
  linkbarSuggestionsVisible = true;
  const bar = linkbarMeta.barRect;
  window.naptureAPI.updateSuggestionsOverlay({
    suggestions: linkbarSuggestionList,
    bounds: { x: bar.x, y: bar.y, width: bar.width, height: bar.height },
    isLight: document.body.classList.contains('light-theme'),
    selectedIndex: linkbarSuggestionIndex,
    palette: linkbarPopupPalette()
  });
}

function requestLinkbarSuggestions(typed, val) {
  clearLinkbarSuggestionTimer();
  linkbarSuggestionRequest++;
  const requestId = linkbarSuggestionRequest;
  if (!val || val.includes('://') || val.includes('/') || /^[a-z][a-z0-9+.-]*:/i.test(val) ||
      /^(about|settings|keyboard|shortcuts|welcome|start|newtab|history)$/i.test(val)) {
    hideLinkbarSuggestions();
    return;
  }
  if (!window.naptureAPI || typeof window.naptureAPI.getSuggestions !== 'function') return;
  linkbarSuggestionDebounce = setTimeout(() => {
    linkbarSuggestionDebounce = null;
    window.naptureAPI.getSuggestions(val).then((data) => {
      if (requestId !== linkbarSuggestionRequest) return;
      if (document.body.dataset.overlayType !== 'linkbar' || !linkbarEditing) return;
      const input = document.getElementById('address-input');
      if (!input || input.value !== typed) return;
      const list = data && Array.isArray(data[1])
        ? data[1].filter((item) => typeof item === 'string' && item.trim())
        : [];
      linkbarSuggestionList = list;
      linkbarSuggestionIndex = -1;
      if (list.length > 0) renderLinkbarSuggestions();
      else hideLinkbarSuggestions();
    }).catch(() => {});
  }, 60);
}

function setupLinkbarOverlay(container, meta) {
  const bar = container.querySelector('#address-container');
  const input = container.querySelector('#address-input');
  if (!bar || !input) return;
  hideLinkbarSuggestions();
  clearLinkbarCloseTimer();
  clearLinkbarCloseAnimation();
  linkbarContextMenuOpen = false;
  linkbarMeta = meta || null;
  linkbarEditing = false;
  linkbarPointerInside = true;
  linkbarInputFocused = false;

  const display = bar.querySelector('#address-display');
  const containerBtn = bar.querySelector('#container-badge');
  const zoomBtn = bar.querySelector('#zoom-indicator');
  const pageActions = bar.querySelector('#page-actions-btn');
  const permissionBadges = bar.querySelector('#permission-badges');

  const beginEditing = () => {
    if (linkbarEditing) return;
    linkbarEditing = true;
    if (display) display.classList.add('hidden');
    input.classList.remove('hidden');
    bar.classList.add('is-editing');
    linkbarInputFocused = true;
    clearLinkbarCloseTimer();
    try { window.focus(); } catch (e) {}
    requestAnimationFrame(() => {
      try { input.focus(); input.select(); } catch (e) {}
    });
  };

  bar.addEventListener('mousedown', (e) => {
    if (e.target === input) return;
    if (e.target && e.target.closest && e.target.closest('button')) return;
    e.preventDefault();
    beginEditing();
  });
  if (display) {
    display.addEventListener('click', (e) => {
      e.stopPropagation();
      beginEditing();
    });
  }

  input.addEventListener('focus', () => {
    linkbarInputFocused = true;
    clearLinkbarCloseTimer();
    bar.classList.add('is-editing');
    try { window.focus(); } catch (e) {}
  });
  input.addEventListener('blur', () => {
    linkbarInputFocused = false;
    scheduleLinkbarClose();
  });
  input.addEventListener('input', () => {
    const typed = input.value;
    requestLinkbarSuggestions(typed, typed.trim());
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (linkbarSuggestionList.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        linkbarSuggestionIndex = (linkbarSuggestionIndex + step + linkbarSuggestionList.length) % linkbarSuggestionList.length;
        input.value = linkbarSuggestionList[linkbarSuggestionIndex];
        renderLinkbarSuggestions();
        return;
      }
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const value = input.value.trim();
      if (!value) return;
      hideLinkbarSuggestions();
      triggerAction('linkbar-submit', { value });
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (linkbarSuggestionsVisible || linkbarSuggestionList.length > 0) {
        hideLinkbarSuggestions();
        return;
      }
      closeLinkbarAnimated();
    }
  });

  const sendMenuAction = (action, element) => (e) => {
    e.preventDefault();
    e.stopPropagation();
    const anchor = element ? linkbarWindowRect(element.getBoundingClientRect()) : null;
    triggerAction(action, anchor ? { anchor } : null);
  };
  if (containerBtn) containerBtn.addEventListener('click', sendMenuAction('linkbar-container-menu', containerBtn));
  if (pageActions) pageActions.addEventListener('click', sendMenuAction('linkbar-page-actions-menu', pageActions));
  if (zoomBtn) {
    zoomBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      triggerAction('linkbar-zoom-reset');
    });
  }
  if (permissionBadges) {
    permissionBadges.addEventListener('click', (e) => {
      const badge = e.target && e.target.closest ? e.target.closest('.permission-badge') : null;
      if (!badge) return;
      sendMenuAction('linkbar-permission-menu', badge)(e);
    });
  }
}

/**
 * The design system owns the menu skin. This only swaps the content and tells
 * the document which theme to resolve its tokens against.
 */
window.updateContent = function(html, isLight) {
  // Third argument carries the palette tokens derived from the page tone;
  // the fourth identifies the overlay that owns this markup; the fifth carries
  // the native view geometry for the collapsed link bar.
  const palette = arguments[2];
  const overlayType = arguments[3] || '';
  const linkbarMetaArg = arguments[4] || null;
  const container = document.getElementById('popup-container');
  if (!container) return;
  if (document.body.dataset.overlayType === 'linkbar' && overlayType !== 'linkbar') {
    hideLinkbarSuggestions();
  }
  const theme = isLight ? 'light-theme' : 'dark-theme';
  document.body.className = theme;
  document.body.dataset.overlayType = overlayType;
  document.documentElement.setAttribute('data-nb-theme', isLight ? 'light' : 'dark');
  const isLinkbar = overlayType === 'linkbar';
  const isSiteSettings = overlayType === 'site-settings';
  container.className = isLinkbar
    ? 'linkbar-popup-overlay'
    : overlayType === 'active-widgets'
      ? 'active-widgets-overlay animate'
      : (isSiteSettings ? 'nb-menu animate site-settings-menu' : 'nb-menu animate');
  container.setAttribute('role', (isLinkbar || overlayType === 'active-widgets' || isSiteSettings) ? 'dialog' : 'menu');
  lastOverlayHover = null;

  const popupTokens = (window.NaptureSitePalette && window.NaptureSitePalette.POPUP_TOKENS) || [];
  [document.documentElement, document.body].forEach((element) => {
    if (!element) return;
    popupTokens.forEach((name) => element.style.removeProperty(name));
    if (palette) {
      Object.keys(palette).forEach((name) => element.style.setProperty(name, palette[name]));
    }
  });

  container.innerHTML = html;
  if (isLinkbar) {
    setupLinkbarOverlay(container, linkbarMetaArg);
    return;
  }
  linkbarMeta = null;
  linkbarEditing = false;
  applyMenuFaviconContrast(container);
  if (isSiteSettings) {
    const first = container.querySelector('.site-settings button:not([disabled])');
    if (first && typeof first.focus === 'function') {
      try { first.focus({ preventScroll: true }); } catch (err) { first.focus(); }
    }
  }
  reportHeight(true);
};

// Repaint just the menu content while the overlay is already open: swap the
// markup in place (no open animation) so live download updates do not make the
// menu flicker, then report the new natural height to resize the view.
window.refreshContent = function(html) {
  // A repaint would remove the row the drag started from and cancel it.
  if (isDraggingDownload) return;
  const container = document.getElementById('popup-container');
  if (!container) return;
  // Keep keyboard focus and scroll position across a state refresh so a
  // toggled row or a submenu does not jump the user back to the top.
  const active = document.activeElement;
  const focusKey = active && active.getAttribute ? active.getAttribute('data-focus-key') : '';
  const hadFocus = !!(focusKey && container.contains(active));
  const scrollTop = container.scrollTop || 0;
  container.innerHTML = html;
  applyMenuFaviconContrast(container);
  container.scrollTop = scrollTop;
  if (hadFocus) {
    const buttons = container.querySelectorAll('[data-focus-key]');
    let target = null;
    buttons.forEach((node) => {
      if (!target && node.getAttribute('data-focus-key') === focusKey && !node.disabled) target = node;
    });
    if (!target) target = container.querySelector('.site-settings button:not([disabled])');
    if (target && typeof target.focus === 'function') {
      try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); }
    }
  }
  reportHeight(true);
};

// Update the open Active Widgets menu in place instead of swapping its markup.
// Rebuilding the cards restarted their slide-in animation and recreated the
// controls under the pointer, which made the menu flicker when a media control
// was used (issue #223).
function patchActiveWidgetNode(current, next) {
  if (!current || !next) return next ? next.cloneNode(true) : null;
  if (current.nodeType !== next.nodeType) return next.cloneNode(true);
  if (current.nodeType !== 1) {
    if (current.nodeValue !== next.nodeValue) current.nodeValue = next.nodeValue;
    return current;
  }
  const nextId = next.getAttribute('id') || '';
  if (current.tagName !== next.tagName || (nextId && (current.getAttribute('id') || '') !== nextId)) {
    return next.cloneNode(true);
  }
  Array.from(current.attributes).forEach((attr) => {
    if (!next.hasAttribute(attr.name)) current.removeAttribute(attr.name);
  });
  Array.from(next.attributes).forEach((attr) => {
    if (current.getAttribute(attr.name) !== attr.value) current.setAttribute(attr.name, attr.value);
  });

  const existing = Array.from(current.childNodes);
  const desired = Array.from(next.childNodes);
  const used = new Set();
  const desiredIds = new Set(desired
    .filter((node) => node.nodeType === 1 && (node.getAttribute('id') || ''))
    .map((node) => node.getAttribute('id')));
  const dataKey = (node) => node.getAttribute('data-active-kind') || node.getAttribute('data-action') || '';
  let cursor = current.firstChild;
  desired.forEach((nextChild) => {
    let match = null;
    if (nextChild.nodeType === 1) {
      const id = nextChild.getAttribute('id') || '';
      if (id) {
        match = existing.find((node) => !used.has(node) && node.nodeType === 1 &&
          node.tagName === nextChild.tagName && (node.getAttribute('id') || '') === id);
      }
      const key = dataKey(nextChild);
      if (!match && key) {
        match = existing.find((node) => !used.has(node) && node.nodeType === 1 &&
          node.tagName === nextChild.tagName && !desiredIds.has(node.getAttribute('id') || '') &&
          dataKey(node) === key);
      }
      if (!match) {
        const className = nextChild.getAttribute('class') || '';
        match = existing.find((node) => !used.has(node) && node.nodeType === 1 &&
          node.tagName === nextChild.tagName && !desiredIds.has(node.getAttribute('id') || '') &&
          (node.getAttribute('class') || '') === className);
      }
      if (!match) {
        match = existing.find((node) => !used.has(node) && node.nodeType === 1 &&
          node.tagName === nextChild.tagName && !desiredIds.has(node.getAttribute('id') || ''));
      }
    } else {
      match = existing.find((node) => !used.has(node) && node.nodeType === nextChild.nodeType);
    }
    if (match) {
      used.add(match);
      const morph = patchActiveWidgetNode(match, nextChild);
      if (morph !== match) {
        if (match.parentNode === current) current.removeChild(match);
        current.insertBefore(morph, cursor);
        cursor = morph.nextSibling;
      } else {
        if (match !== cursor) current.insertBefore(match, cursor);
        cursor = match.nextSibling;
      }
    } else {
      const clone = nextChild.cloneNode(true);
      current.insertBefore(clone, cursor);
      cursor = clone.nextSibling;
    }
  });
  existing.forEach((node) => {
    if (!used.has(node) && node.parentNode === current) current.removeChild(node);
  });
  return current;
}

function patchActiveWidgetsContent(container, html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const nextRoot = template.content.firstElementChild;
  if (!nextRoot) return false;
  const currentRoot = container.firstElementChild;
  const nextId = nextRoot.getAttribute('id') || '';
  if (!currentRoot || currentRoot.tagName !== nextRoot.tagName ||
      (nextId && (currentRoot.getAttribute('id') || '') !== nextId)) {
    container.innerHTML = '';
    container.appendChild(nextRoot);
    return true;
  }
  patchActiveWidgetNode(currentRoot, nextRoot);
  return true;
}

// Repaint an open Active Widgets overlay from a fresh snapshot without
// restarting the cards' open animation or resizing the view when the height
// did not change.
window.refreshActiveWidgetsContent = function(html, isLight, palette) {
  const container = document.getElementById('popup-container');
  if (!container) return;
  const theme = isLight ? 'light-theme' : 'dark-theme';
  if (document.body.className !== theme) document.body.className = theme;
  document.body.dataset.overlayType = 'active-widgets';
  document.documentElement.setAttribute('data-nb-theme', isLight ? 'light' : 'dark');
  if (!container.classList.contains('active-widgets-overlay')) {
    container.className = 'active-widgets-overlay';
    container.setAttribute('role', 'dialog');
  }
  const popupTokens = (window.NaptureSitePalette && window.NaptureSitePalette.POPUP_TOKENS) || [];
  [document.documentElement, document.body].forEach((element) => {
    if (!element) return;
    popupTokens.forEach((name) => element.style.removeProperty(name));
    if (palette) {
      Object.keys(palette).forEach((name) => element.style.setProperty(name, palette[name]));
    }
  });
  if (typeof html === 'string' && html) {
    patchActiveWidgetsContent(container, html);
    applyMenuFaviconContrast(container);
  }
  reportHeight();
};




// The view opens one pixel tall and gets its position and size from this
// report, so the opening report must always be sent, even when the new menu has
// the same height as the last one. Later reports (a web font finishing, live
// download text changing) go only when the height actually changed.
let lastReportedHeight = 0;

function reportHeight(force) {
  if (document.body.dataset.overlayType === 'linkbar') return;
  requestAnimationFrame(() => {
    const container = document.getElementById('popup-container');
    if (!container || !container.childElementCount) return;
    // scrollHeight excludes the menu's own 1px top/bottom border. Reporting
    // that value made every repaint shrink the overlay by the border height,
    // which progressively squeezed the rows until their top was clipped.
    const border = Math.max(0, (container.offsetHeight || 0) - (container.clientHeight || 0));
    let height = Math.max(60, (container.scrollHeight || container.offsetHeight) + border);
    if (document.body.dataset.overlayType !== 'active-widgets') {
      // Activity cards are limited by the space available in the window, not by
      // the smaller popup-menu cap. Site settings is a slim menu.
      height = Math.min(height, document.body.dataset.overlayType === 'site-settings' ? 420 : 460);
    }
    if (!force && height === lastReportedHeight) return;
    lastReportedHeight = height;
    if (window.naptureAPI && window.naptureAPI.setOmnibarPopupHeight) {
      window.naptureAPI.setOmnibarPopupHeight(height);
    }
  });
}

// The menu's own height changes when its content changes and when a web font
// finishes loading. Re-report then, so the view never stays shorter than the
// menu and cuts off its bottom edge. Active Widgets is excluded: its height is
// bounded by the view, so watching it would resize in a loop.
if (typeof ResizeObserver === 'function') {
  const observedContainer = document.getElementById('popup-container');
  if (observedContainer) {
    new ResizeObserver(() => {
      const overlayType = document.body.dataset.overlayType;
      if (overlayType === 'active-widgets' || overlayType === 'linkbar') return;
      reportHeight();
    }).observe(observedContainer);
  }
}
if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
  document.fonts.ready.then(() => reportHeight()).catch(() => {});
}

const DOWNLOAD_ICON = `
  <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
    <polyline points="7 10 12 15 17 10"></polyline>
    <line x1="12" y1="15" x2="12" y2="3"></line>
  </svg>
`;

const HISTORY_ICON = `
  <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="10"></circle>
    <polyline points="12 6 12 12 16 14"></polyline>
  </svg>
`;

const TRASH_ICON = `
  <svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <polyline points="3 6 5 6 21 6"></polyline>
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
  </svg>
`;

function menuItem({ id, action, payload, title, icon, label, meta }) {
  const attrs = [
    'class="nb-menu__item"',
    'role="menuitem"',
    id ? `id="${id}"` : '',
    title ? `title="${escapeHtml(title)}"` : '',
    action ? `data-action="${action}"` : '',
    payload ? `data-payload="${payload}"` : ''
  ].filter(Boolean).join(' ');

  return `
    <button ${attrs}>
      <span class="nb-menu__icon">${icon}</span>
      <span class="nb-menu__label">${label}</span>
      ${meta ? `<span class="nb-menu__meta">${meta}</span>` : ''}
    </button>
  `;
}

function emptyItem(label) {
  return `<button class="nb-menu__item is-disabled" role="menuitem" aria-disabled="true"><span class="nb-menu__label">${label}</span></button>`;
}

// Render Downloads View
async function renderDownloadsView() {
  const container = document.getElementById('popup-container');
  if (!container) return;

  container.innerHTML = `
    <div id="omnibar-downloads-list" class="nb-list">
      ${emptyItem(      popupT('loading_downloads'))}
    </div>
    <div class="nb-menu__divider" role="separator"></div>
    ${menuItem({
      id: 'omnibar-downloads-show-all',
      title:       popupT('show_all_downloads'),
      icon: DOWNLOAD_ICON,
      label:       popupT('show_all_downloads'),
      meta: 'Ctrl+J'
    })}
  `;

  const showAllBtn = document.getElementById('omnibar-downloads-show-all');
  if (showAllBtn) {
    showAllBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (window.naptureAPI && window.naptureAPI.omnibarPopupAction) {
        window.naptureAPI.omnibarPopupAction('open-url', { url: 'napture://downloads', newTab: true });
      }
    });
  }

  await refreshDownloadsList();
}

const PAUSE_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg>';
const RESUME_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>';
const CANCEL_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2.5" fill="none" stroke-linecap="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
const FOLDER_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>';

// Live downloads show progress, transferred bytes and the remaining time;
// finished ones show their size and when they landed.
function downloadMetaText(item) {
  if (item.failed) return popupT('status_failed');
  if (item.cancelled) return popupT('status_cancelled');

  const active = !item.completed;
  const parts = [];
  if (active) {
    if (item.paused) parts.push(popupT('status_paused'));
    const percent = Math.min(100, Math.max(0, Number(item.progress) || 0));
    parts.push(`${percent}%`);
    if (item.receivedStr && item.sizeStr) {
      parts.push(popupT('download_progress_size', { received: item.receivedStr, total: item.sizeStr }));
    } else if (item.sizeStr) {
      parts.push(item.sizeStr);
    }
    const eta = typeof item.timeStr === 'string' ? item.timeStr.replace(/^\s*\d+%\s*•\s*/, '').trim() : '';
    if (!item.paused && eta && !/%$/.test(eta)) parts.push(eta);
  } else {
    if (item.sizeStr) parts.push(item.sizeStr);
    if (item.timeStr) parts.push(item.timeStr);
  }
  return parts.filter(Boolean).join(' • ') || popupT('status_done');
}

function downloadRowAction(action, label, icon, payload, extraClass = '') {
  return `<button type="button" class="downloads-menu-row__action${extraClass}" data-action="${action}" data-payload="${payload}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}">${icon}</button>`;
}

function downloadRowActions(item, payload) {
  if (!item.completed && !item.cancelled) {
    const pauseButton = item.pausable === false
      ? ''
      : item.paused
        ? downloadRowAction('resume-download', popupT('resume'), RESUME_ICON, payload)
        : downloadRowAction('pause-download', popupT('pause'), PAUSE_ICON, payload);
    return `<span class="downloads-menu-row__actions">${pauseButton}${downloadRowAction('cancel-download', popupT('cancel'), CANCEL_ICON, payload, ' downloads-menu-row__action--danger')}</span>`;
  }
  if (item.completed) {
    return `<span class="downloads-menu-row__actions">${downloadRowAction('show-in-folder', popupT('show_in_folder'), FOLDER_ICON, payload)}</span>`;
  }
  return '';
}

// The state that decides a row's progress bar and menu action.
function downloadRowState(item) {
  if (item.cancelled) return 'cancelled';
  if (item.failed) return 'failed';
  if (!item.completed) return 'downloading';
  return 'completed';
}

function buildDownloadRow(item) {
  const el = document.createElement('div');
  el.className = 'nb-menu__item downloads-menu-row';
  el.setAttribute('role', 'menuitem');
  el.tabIndex = 0;
  el.dataset.id = item.id || '';
  el.dataset.state = downloadRowState(item);

  const safeName = escapeHtml(item.name ||       popupT('download'));
  const active = !item.completed && !item.cancelled;
  const payload = encodeURIComponent(JSON.stringify({
    id: item.id || '',
    path: item.path || '',
    name: item.name || ''
  }));
  const progress = Math.min(100, Math.max(0, Number(item.progress) || 0));
  const progressHtml = active && item.progress !== undefined
    ? `<span class="nb-progress downloads-menu-row__progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${progress}">
        <span class="nb-progress__bar" style="width: ${progress}%"></span>
      </span>`
    : '';

  el.innerHTML = `
    <span class="nb-menu__icon">${DOWNLOAD_ICON}</span>
    <span class="nb-menu__label downloads-menu-row__body">
      <span class="downloads-menu-row__name">${safeName}</span>
      <span class="downloads-menu-row__meta"><span class="downloads-menu-row__meta-text">${escapeHtml(downloadMetaText(item))}</span></span>
      ${progressHtml}
    </span>
    ${downloadRowActions(item, payload)}
  `;

  // Only a finished file opens from its row; a running transfer is controlled
  // by the inline buttons so a stray click cannot launch a partial file.
  if (item.completed) {
    el.setAttribute('data-action', 'open-download');
    el.setAttribute('data-payload', payload);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        el.click();
      }
    });
  }

  // A finished file can be dragged straight out of the menu to the desktop,
  // a file manager or a page. The native drag starts in the main process.
  if (item.completed && !item.cancelled && item.path) {
    el.draggable = true;
          el.addEventListener('dragstart', (e) => {
        e.preventDefault();
        if (e.target.closest('button')) return;
        isDraggingDownload = true;
        clearTimeout(dragResetTimer);
        dragResetTimer = setTimeout(() => { isDraggingDownload = false; }, 15000);
        if (window.naptureAPI && window.naptureAPI.startDragDownload) {
        window.naptureAPI.startDragDownload({ id: item.id, path: item.path, name: item.name });
      }
    });
  }

  return el;
}

// A running download repaints this list several times a second. Rebuilding the
// rows each time would destroy the row under the pointer, so a drag could never
// start; patch the live text instead when the rows did not change.
async function refreshDownloadsList() {
  if (!window.naptureAPI || !window.naptureAPI.getRecentDownloads) return;
  const items = (await window.naptureAPI.getRecentDownloads()) || [];
  const listEl = document.getElementById('omnibar-downloads-list');
  if (!listEl || isDraggingDownload) return;

  if (items.length === 0) {
    if (listEl.dataset.empty !== '1') {
      listEl.dataset.empty = '1';
      listEl.innerHTML = emptyItem(      popupT('no_recent_downloads'));
      reportHeight(true);
    }
    return;
  }
  listEl.dataset.empty = '';

  const shown = items.slice(0, 5);
  const rows = Array.from(listEl.querySelectorAll('.downloads-menu-row'));
  const sameRows = rows.length === shown.length && shown.every((item, i) => (
    rows[i].dataset.id === String(item.id || '') && rows[i].dataset.state === downloadRowState(item)
  ));

  if (sameRows) {
    shown.forEach((item, i) => {
      const row = rows[i];
      const meta = row.querySelector('.downloads-menu-row__meta-text');
      if (meta) meta.textContent = downloadMetaText(item);
      const bar = row.querySelector('.downloads-menu-row__progress .nb-progress__bar');
      if (bar) {
        const progress = Math.min(100, Math.max(0, Number(item.progress) || 0));
        bar.style.width = progress + '%';
        const track = bar.parentElement;
        if (track) track.setAttribute('aria-valuenow', String(progress));
      }
    });
    return;
  }

  listEl.innerHTML = '';
  const fragment = document.createDocumentFragment();
  shown.forEach(item => fragment.appendChild(buildDownloadRow(item)));
  listEl.appendChild(fragment);
  applyMenuFaviconContrast(listEl);
  reportHeight(true);
}

// Render History View
async function renderHistoryView() {
  const container = document.getElementById('popup-container');
  if (!container) return;

  container.innerHTML = `
    <div id="omnibar-history-list" class="nb-list">
      ${emptyItem(      popupT('loading_history'))}
    </div>
    <div class="nb-menu__divider" role="separator"></div>
    ${menuItem({
      id: 'omnibar-history-show-all',
      title:       popupT('show_all_history'),
      icon: HISTORY_ICON,
      label:       popupT('show_all_history'),
      meta: 'Ctrl+H'
    })}
    ${menuItem({
      id: 'omnibar-history-clear',
      title:       popupT('clear_recent_history'),
      icon: TRASH_ICON,
      label: 'Clear recent history'
    })}
  `;

  const showAllBtn = document.getElementById('omnibar-history-show-all');
  if (showAllBtn) {
    showAllBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (window.naptureAPI && window.naptureAPI.omnibarPopupAction) {
        window.naptureAPI.omnibarPopupAction('open-url', { url: 'napture://history', newTab: true });
      }
    });
  }

  const clearHistoryBtn = document.getElementById('omnibar-history-clear');
  if (clearHistoryBtn) {
    clearHistoryBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (window.naptureAPI && window.naptureAPI.omnibarPopupAction) {
        window.naptureAPI.omnibarPopupAction('clear-history');
      }
    });
  }

  if (window.naptureAPI && window.naptureAPI.getHistory) {
    allHistoryItems = await window.naptureAPI.getHistory();
  } else {
    allHistoryItems = [];
  }
  renderHistoryItems(allHistoryItems);
}

function renderHistoryItems(items) {
  const listEl = document.getElementById('omnibar-history-list');
  if (!listEl) return;
  listEl.innerHTML = '';

  const recents = (items || []).slice(0, 5);
  if (recents.length === 0) {
    listEl.innerHTML = emptyItem(      popupT('no_recent_history'));
    reportHeight(true);
    return;
  }

  const fragment = document.createDocumentFragment();
  recents.forEach(item => {
    const el = document.createElement('button');
    el.className = 'nb-menu__item';
    el.setAttribute('role', 'menuitem');

    const safeTitle = escapeHtml(item.title || item.url ||       popupT('history_item'));
    const faviconUrl = getFaviconForUrl(item.url);
    const icon = faviconUrl
      ? `<img src="${faviconUrl}" width="15" height="15" alt="" onerror="this.style.display='none'" />`
      : HISTORY_ICON;

    let timeStr = '';
    if (item.timestamp) {
      try {
        timeStr = new Date(item.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      } catch (e) {}
    }

    el.innerHTML = `
      <span class="nb-menu__icon">${icon}</span>
      <span class="nb-menu__label">${safeTitle}</span>
      ${timeStr ? `<span class="nb-menu__meta">${escapeHtml(timeStr)}</span>` : ''}
    `;

    el.addEventListener('click', () => {
      if (window.naptureAPI && window.naptureAPI.omnibarPopupAction) {
        window.naptureAPI.omnibarPopupAction('open-url', { url: item.url, newTab: false });
      }
    });

    fragment.appendChild(el);
  });

  listEl.appendChild(fragment);
  applyMenuFaviconContrast(listEl);
  reportHeight(true);
}

// Window Controller Interface
window.showPopup = function(type, isLight) {
  currentPopupType = type;
  const theme = isLight ? 'light-theme' : 'dark-theme';
  document.body.className = theme;
  document.documentElement.setAttribute('data-nb-theme', isLight ? 'light' : 'dark');

  if (type === 'downloads') {
    renderDownloadsView();
  } else if (type === 'history') {
    renderHistoryView();
  }
};

window.hidePopup = function() {
  currentPopupType = null;
  const wasLinkbar = document.body.dataset.overlayType === 'linkbar' || !!linkbarMeta;
  clearLinkbarCloseTimer();
  clearLinkbarCloseAnimation();
  linkbarContextMenuOpen = false;
  if (wasLinkbar) hideLinkbarSuggestions();
  else clearLinkbarSuggestionTimer();
  linkbarPointerInside = false;
  linkbarInputFocused = false;
  linkbarMeta = null;
  linkbarEditing = false;
  document.body.dataset.overlayType = '';
  lastOverlayHover = null;
  const container = document.getElementById('popup-container');
  if (container) {
    container.innerHTML = '';
  }
};

// Active Widgets action forwarding. Card controls keep their real ids in the
// snapshot; the chrome renderer clicks the original control so media/update
// controllers stay in one place.
document.addEventListener('click', (e) => {
  if (document.body.dataset.overlayType !== 'active-widgets') return;
  const control = e.target && e.target.closest ? e.target.closest('button[id]') : null;
  if (!control) return;
  e.preventDefault();
  e.stopPropagation();
  if (window.naptureAPI && window.naptureAPI.omnibarPopupAction) {
    window.naptureAPI.omnibarPopupAction('active-widget-click', { id: control.id });
  }
});

let lastOverlayHover = null;
function reportOverlayHover(hovered) {
  if (document.body.dataset.overlayType !== 'active-widgets') return;
  const next = !!hovered;
  if (next === lastOverlayHover) return;
  lastOverlayHover = next;
  if (window.naptureAPI && window.naptureAPI.activeWidgetsOverlayHover) {
    window.naptureAPI.activeWidgetsOverlayHover(next);
  }
}
document.documentElement.addEventListener('mouseenter', () => {
  reportOverlayHover(true);
  if (document.body.dataset.overlayType === 'linkbar') {
    if (linkbarClosing) clearLinkbarCloseAnimation();
    linkbarPointerInside = true;
    clearLinkbarCloseTimer();
  }
});
document.documentElement.addEventListener('mouseleave', () => {
  reportOverlayHover(false);
  if (document.body.dataset.overlayType === 'linkbar') {
    linkbarPointerInside = false;
    scheduleLinkbarClose();
  }
});
document.addEventListener('mousemove', () => {
  reportOverlayHover(true);
  if (document.body.dataset.overlayType === 'linkbar') {
    if (linkbarClosing) clearLinkbarCloseAnimation();
    if (!linkbarPointerInside) {
      linkbarPointerInside = true;
      clearLinkbarCloseTimer();
    }
  }
}, { passive: true });

// Site settings keyboard navigation: Up/Down step through the popup buttons,
// Home/End jump to the ends. Escape below closes the popup.
function siteSettingsFocusables() {
  const container = document.getElementById('popup-container');
  if (!container) return [];
  return Array.from(container.querySelectorAll('.site-settings button:not([disabled])'));
}

document.addEventListener('keydown', (e) => {
  if (document.body.dataset.overlayType !== 'site-settings') return;
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
  const items = siteSettingsFocusables();
  if (!items.length) return;
  e.preventDefault();
  const current = document.activeElement;
  let index = items.indexOf(current);
  if (e.key === 'Home') index = 0;
  else if (e.key === 'End') index = items.length - 1;
  else if (e.key === 'ArrowDown') index = index < 0 ? 0 : (index + 1) % items.length;
  else index = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length;
  const next = items[index];
  if (next && typeof next.focus === 'function') {
    try { next.focus({ preventScroll: false }); } catch (err) { next.focus(); }
  }
});

// Global escape key listener
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (document.body.dataset.overlayType === 'linkbar') {
      if (linkbarSuggestionsVisible || linkbarSuggestionList.length > 0) {
        hideLinkbarSuggestions();
        return;
      }
      closeLinkbarAnimated();
      return;
    }
    if (window.naptureAPI && window.naptureAPI.hideOmnibarPopup) {
      window.naptureAPI.hideOmnibarPopup();
    }
  }
});

// Update downloads dynamically if open
if (window.naptureAPI && window.naptureAPI.onDownloadUpdated) {
  window.naptureAPI.onDownloadUpdated(() => {
    if (currentPopupType === 'downloads') {
      refreshDownloadsList();
    }
  });
}
