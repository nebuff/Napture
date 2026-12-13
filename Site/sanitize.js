// Napture static site — allow-list sanitizer for the HTML that marked produces.
//
// Release notes and the legal page are Markdown from GitHub. marked turns that
// into HTML, and this file keeps only the markup those documents need: headings,
// paragraphs, lists, links, bold, emphasis, code, quotes and tables. Anything
// else is dropped, and every attribute is copied from a fixed list, so event
// handlers and script URLs never reach the page.
//
// It is a plain browser script with no build step. `module.exports` is only for
// the Node tests; in the browser it sets `window.NaptureSanitize`.
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.NaptureSanitize = api;
})(typeof self !== 'undefined' ? self : null, function () {
  'use strict';

  // tag name -> attributes that may be copied from the parsed document.
  var ALLOWED = {
    A: ['href', 'title'],
    P: [],
    BR: [],
    HR: [],
    H1: [], H2: [], H3: [], H4: [], H5: [], H6: [],
    UL: [],
    OL: ['start'],
    LI: [],
    STRONG: [], B: [], EM: [], I: [], U: [], S: [], DEL: [], INS: [],
    CODE: ['class'],
    PRE: ['class'],
    BLOCKQUOTE: [],
    SPAN: [],
    TABLE: [], THEAD: [], TBODY: [], TFOOT: [], TR: [],
    TH: ['align'], TD: ['align'],
    DETAILS: [], SUMMARY: [],
    IMG: ['src', 'alt', 'title', 'width', 'height']
  };

  // Whole elements that are removed with their contents. None of these appear in
  // release notes or the legal page.
  var DROPPED = {
    SCRIPT: 1, STYLE: 1, IFRAME: 1, FRAME: 1, FRAMESET: 1, OBJECT: 1, EMBED: 1,
    APPLET: 1, FORM: 1, INPUT: 1, BUTTON: 1, SELECT: 1, OPTION: 1, TEXTAREA: 1,
    LINK: 1, META: 1, BASE: 1, SVG: 1, MATH: 1, TEMPLATE: 1, NOSCRIPT: 1,
    AUDIO: 1, VIDEO: 1, SOURCE: 1, TRACK: 1, CANVAS: 1, DIALOG: 1, PORTAL: 1
  };

  var SAFE_PROTOCOLS = { 'http:': 1, 'https:': 1, 'mailto:': 1 };
  var CLASS_PATTERN = /^[A-Za-z0-9 _+#.-]{1,120}$/;

  // Resolves the value against the site origin, then keeps it only when the
  // result is a web or mail link. This rejects javascript:, vbscript:, data: and
  // file:, including values hidden behind whitespace or control characters.
  function safeUrl(value) {
    if (value === null || value === undefined) return '';
    var text = String(value).replace(/[\u0000-\u0020\u007f]/g, '');
    if (!text) return '';
    try {
      var url = new URL(text, 'https://napture.xyz/');
      if (SAFE_PROTOCOLS[url.protocol]) return text;
    } catch (e) {}
    return '';
  }

  function copyChildren(source, target) {
    var node = source.firstChild;
    while (node) {
      var next = node.nextSibling;
      if (node.nodeType === 3) {
        target.appendChild(document.createTextNode(node.nodeValue));
      } else if (node.nodeType === 1) {
        copyElement(node, target);
      }
      node = next;
    }
  }

  function copyElement(source, target) {
    var tag = source.tagName.toUpperCase();

    if (DROPPED[tag]) return;

    var attributes = ALLOWED[tag];
    if (!attributes) {
      // Unknown wrappers are unwrapped so their text survives, but the element
      // itself never reaches the page.
      copyChildren(source, target);
      return;
    }

    var element = document.createElement(tag.toLowerCase());

    for (var i = 0; i < attributes.length; i++) {
      var name = attributes[i];
      var value = source.getAttribute(name);
      if (value === null) continue;

      if (name === 'href' || name === 'src') {
        value = safeUrl(value);
        if (!value) continue;
      } else if (name === 'class') {
        if (!CLASS_PATTERN.test(value)) continue;
      } else if (name === 'width' || name === 'height') {
        if (!/^\d{1,5}$/.test(value.trim())) continue;
      }

      element.setAttribute(name, value);
    }

    if (tag === 'A' && element.getAttribute('href')) {
      element.setAttribute('rel', 'noopener noreferrer');
    }

    copyChildren(source, element);
    target.appendChild(element);
  }

  // Returns sanitized HTML for a Markdown-rendered string.
  function html(markup) {
    if (!markup) return '';
    if (typeof DOMParser !== 'function' || typeof document === 'undefined') return '';

    var parsed;
    try {
      parsed = new DOMParser().parseFromString(String(markup), 'text/html');
    } catch (e) {
      return '';
    }

    var container = document.createElement('div');
    copyChildren(parsed.body, container);
    return container.innerHTML;
  }

  return { html: html, safeUrl: safeUrl, ALLOWED: ALLOWED, DROPPED: DROPPED };
});
