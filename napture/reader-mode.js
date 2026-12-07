// Reader Mode.
//
// Extracts the main article from a page and renders it into a distraction-free
// overlay that sits on top of the untouched document, so exiting reader mode
// restores the original page exactly as it was. The overlay lives in a shadow
// root, which keeps the site's stylesheet from fighting the reading typography.
//
// The module is injected into the page by the main process
// (`executeJavaScript`) and also loads as CommonJS for tests
// (`window.NaptureReaderMode` / `require('./reader-mode')`).
//
// Everything the module needs to undo its work is stored on the overlay
// element itself: each injection is a fresh copy of the module, so no state may
// live in module-level variables.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.NaptureReaderMode = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const ROOT_ID = 'napture-reader-mode-root';
  const MIN_TEXT_LENGTH = 200;
  const MAX_LINK_DENSITY = 0.5;

  const UNWANTED_TAGS = [
    'script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed',
    'form', 'input', 'button', 'select', 'textarea', 'svg', 'canvas', 'nav',
    'aside', 'footer', 'header', 'menu', 'dialog', 'link', 'meta'
  ];

  const CLUTTER_PATTERN = /(^|[\s_-])(ads?|advert\w*|sponsor\w*|promo\w*|banners?|cookie\w*|consent|newsletter|subscribe\w*|sharing?|social|related|recommend\w*|sidebar|comments?|disqus|popups?|modal|overlays?|nav|navbar|navigation|menu|masthead|footer|header|breadcrumbs?|pagination|pager|paywall|toolbar|signup|skip-link)([\s_-]|$)/i;

  const CLUTTER_ROLES = [
    'navigation', 'banner', 'complementary', 'contentinfo', 'search',
    'dialog', 'alertdialog', 'menu', 'menubar'
  ];

  // Explicit article containers win over generic wrappers such as #content,
  // which usually also hold navigation, category links and footers.
  const SEMANTIC_SELECTORS = [
    'article', 'main', '[role="main"]', '[itemprop="articleBody"]',
    '.post-content', '.entry-content', '.article-body', '.article-content',
    '.post-body', '.story-body', '.markdown-body', '.mw-parser-output'
  ];

  const GENERIC_CONTENT_SELECTORS = ['#content', '.content'];

  const BYLINE_SELECTORS = [
    '[rel="author"]', '[itemprop="author"] [itemprop="name"]',
    '[itemprop="author"]', '.byline', '.author', '.article-author',
    '.post-author', '.entry-author', '[class*="byline"]', '[class*="author"]'
  ];

  const ALLOWED_ATTRIBUTES = [
    'href', 'src', 'srcset', 'alt', 'title', 'colspan', 'rowspan',
    'datetime', 'cite', 'sizes', 'poster', 'controls', 'preload', 'loop', 'muted'
  ];

  const DEFAULT_LABELS = {
    view: 'Reader Mode',
    exit: 'Exit reader mode',
    by: 'By {author}',
    readingTime: '{minutes} min read',
    fontSize: 'Font size',
    fontSmaller: 'Smaller text',
    fontLarger: 'Larger text',
    theme: 'Reader theme',
    themeAuto: 'Auto',
    themeLight: 'Light',
    themeSepia: 'Sepia',
    themeDark: 'Dark'
  };

  // ---------------------------------------------------------------------------
  // Helpers
  // ---------------------------------------------------------------------------

  function normalizeText(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function textLength(el) {
    if (!el) return 0;
    return normalizeText(el.textContent).length;
  }

  function linkDensity(el) {
    const total = textLength(el);
    if (!total) return 1;
    let linkText = 0;
    const links = el.querySelectorAll ? el.querySelectorAll('a') : [];
    for (let i = 0; i < links.length; i += 1) linkText += textLength(links[i]);
    return Math.min(1, linkText / total);
  }

  function classAndId(el) {
    if (!el) return '';
    const className = typeof el.className === 'string' ? el.className : '';
    return className + ' ' + (el.id || '');
  }

  function looksLikeClutter(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.hasAttribute && (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true')) return true;
    const role = (el.getAttribute && el.getAttribute('role')) || '';
    if (role && CLUTTER_ROLES.indexOf(role.toLowerCase()) !== -1) return true;
    return CLUTTER_PATTERN.test(classAndId(el));
  }

  function removeElement(el) {
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function queryAll(root, selector) {
    if (!root || typeof root.querySelectorAll !== 'function') return [];
    return Array.prototype.slice.call(root.querySelectorAll(selector));
  }

  function metaContent(doc, selector) {
    const el = doc && doc.querySelector ? doc.querySelector(selector) : null;
    if (!el) return '';
    return normalizeText(el.getAttribute('content') || el.getAttribute('href') || '');
  }

  function formatLabel(template, params) {
    return String(template || '').replace(/\{(\w+)\}/g, (match, key) => (
      params && params[key] != null ? String(params[key]) : match
    ));
  }

  // Removes obvious page furniture (navigation, ads, sidebars, comments, ...)
  // before the article candidates are scored.
  function stripClutter(root) {
    UNWANTED_TAGS.forEach((tag) => {
      queryAll(root, tag).forEach(removeElement);
    });
    queryAll(root, '[hidden], [aria-hidden="true"], [role], [class], [id]').forEach((el) => {
      if (el !== root && looksLikeClutter(el)) removeElement(el);
    });
  }

  // ---------------------------------------------------------------------------
  // Extraction
  // ---------------------------------------------------------------------------

  function scoreCandidates(root) {
    const scores = new Map();
    const addScore = (el, points) => {
      if (!el || el.nodeType !== 1) return;
      scores.set(el, (scores.get(el) || 0) + points);
    };

    queryAll(root, 'p, pre, td, blockquote').forEach((node) => {
      const text = normalizeText(node.textContent);
      if (text.length < 25) return;
      const commas = (text.match(/[,，、]/g) || []).length;
      const score = 1 + commas + Math.min(Math.floor(text.length / 100), 3);
      const parent = node.parentElement;
      if (!parent) return;
      addScore(parent, score);
      const grandparent = parent.parentElement;
      if (grandparent) {
        addScore(grandparent, score / 2);
        if (grandparent.parentElement) addScore(grandparent.parentElement, score / 3);
      }
    });

    SEMANTIC_SELECTORS.forEach((selector) => {
      queryAll(root, selector).forEach((el) => addScore(el, 25));
    });
    GENERIC_CONTENT_SELECTORS.forEach((selector) => {
      queryAll(root, selector).forEach((el) => addScore(el, 8));
    });

    return scores;
  }

  function pickArticleElement(root) {
    const scores = scoreCandidates(root);
    let best = null;
    let bestScore = 0;
    scores.forEach((score, el) => {
      if (!el.textContent || textLength(el) < MIN_TEXT_LENGTH) return;
      if (!el.querySelector('p, pre, blockquote')) return;
      if (linkDensity(el) > MAX_LINK_DENSITY) return;
      if (score > bestScore) {
        best = el;
        bestScore = score;
      }
    });
    return best;
  }

  function pruneEmpty(root) {
    const children = Array.prototype.slice.call(root.querySelectorAll('*'));
    for (let i = children.length - 1; i >= 0; i -= 1) {
      const el = children[i];
      const tag = el.tagName ? el.tagName.toLowerCase() : '';
      if (tag === 'img' || tag === 'video' || tag === 'audio' || tag === 'source' || tag === 'br' || tag === 'hr') continue;
      if (el.querySelector('img, video, audio, br, hr')) continue;
      if (!normalizeText(el.textContent)) removeElement(el);
    }
  }

  function sanitize(root) {
    queryAll(root, '*').forEach((el) => {
      const tag = el.tagName ? el.tagName.toLowerCase() : '';
      if (tag === 'img') {
        const width = parseInt(el.getAttribute('width') || '', 10);
        const height = parseInt(el.getAttribute('height') || '', 10);
        if ((width && width <= 2) || (height && height <= 2)) {
          removeElement(el);
          return;
        }
      }
      Array.prototype.slice.call(el.attributes || []).forEach((attr) => {
        if (ALLOWED_ATTRIBUTES.indexOf(attr.name.toLowerCase()) === -1) {
          el.removeAttribute(attr.name);
        }
      });
      if (tag === 'a') {
        const href = el.getAttribute('href') || '';
        if (/^\s*javascript:/i.test(href)) el.removeAttribute('href');
      }
      if (tag === 'img' && !el.getAttribute('src')) removeElement(el);
    });
  }

  function cleanArticleElement(el) {
    stripClutter(el);
    pruneEmpty(el);
    sanitize(el);
  }

  function readByline(doc, candidate) {
    const sources = [];
    if (candidate) {
      BYLINE_SELECTORS.forEach((selector) => {
        queryAll(candidate, selector).forEach((el) => sources.push(normalizeText(el.textContent)));
      });
    }
    BYLINE_SELECTORS.forEach((selector) => {
      queryAll(doc, selector).forEach((el) => sources.push(normalizeText(el.textContent)));
    });
    if (doc) {
      const meta = metaContent(doc, 'meta[name="author"]');
      if (meta) sources.push(meta);
    }
    for (let i = 0; i < sources.length; i += 1) {
      const value = sources[i].replace(/^by\s+/i, '').trim();
      if (value && value.length <= 120) return value;
    }
    return '';
  }

  function readPublished(doc) {
    if (!doc) return '';
    const meta = metaContent(doc, 'meta[property="article:published_time"]')
      || metaContent(doc, 'meta[name="date"]')
      || metaContent(doc, 'meta[itemprop="datePublished"]');
    if (meta) return meta;
    const time = doc.querySelector('article time[datetime], time[datetime]');
    return time ? normalizeText(time.getAttribute('datetime') || time.textContent) : '';
  }

  // `document.title` almost always carries a site suffix; drop it when the site
  // name is known so the reader heading is just the article title.
  function stripSiteSuffix(title, siteName) {
    if (!title) return '';
    if (!siteName) return title;
    const escaped = siteName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return title.replace(new RegExp('\\s*[|—\\-–]\\s*' + escaped + '\\s*$', 'i'), '').trim() || title;
  }

  function readTitle(doc, candidate) {
    const candidates = [];
    candidates.push(metaContent(doc, 'meta[property="og:title"]'));
    candidates.push(metaContent(doc, 'meta[name="twitter:title"]'));
    const h1 = doc && doc.querySelector ? doc.querySelector('article h1, main h1, h1') : null;
    if (h1) candidates.push(normalizeText(h1.textContent));
    if (doc && doc.title) candidates.push(stripSiteSuffix(normalizeText(doc.title), readSiteName(doc)));
    if (candidate) {
      // Last resort: a heading inside the extracted container.
      const heading = candidate.querySelector('h1, h2');
      if (heading) candidates.push(normalizeText(heading.textContent));
    }
    for (let i = 0; i < candidates.length; i += 1) {
      if (candidates[i]) return candidates[i];
    }
    return '';
  }

  function readSiteName(doc) {
    const site = metaContent(doc, 'meta[property="og:site_name"]');
    if (site) return site;
    try {
      const host = new URL(String((doc && doc.location && doc.location.href) || (doc && doc.baseURI) || '')).hostname;
      return host ? host.replace(/^www\./i, '') : '';
    } catch (e) {
      return '';
    }
  }

  function countWords(text) {
    if (!text) return 0;
    return text.split(/\s+/).filter(Boolean).length;
  }

  /**
   * Extract the readable article from a document.
   *
   * @param {Document} doc
   * @returns {object|null} `null` when the page has no extractable article.
   */
  function extractArticle(doc) {
    if (!doc || !doc.body) return null;
    // Extract from a snapshot of the body in an inert document. Cloning the
    // live body would upgrade every custom element in the page's registry a
    // second time, and pages such as YouTube keep state in those constructors;
    // the availability probe then broke their Save and overflow menus
    // (issue #138). An inert document has no browsing context, so its elements
    // are never upgraded, and the page itself stays untouched.
    let body;
    try {
      const inert = doc.implementation && typeof doc.implementation.createHTMLDocument === 'function'
        ? doc.implementation.createHTMLDocument('')
        : null;
      if (inert && inert.body) {
        inert.body.innerHTML = doc.body.innerHTML;
        body = inert.body;
      } else {
        body = doc.body.cloneNode(true);
      }
    } catch (e) {
      return null;
    }
    const bylineSource = doc.querySelector('article') || doc.body;

    // Metadata is read from the live document: cleaning the clone removes the
    // byline and headings inside page furniture.
    const title = readTitle(doc, bylineSource);
    const byline = readByline(doc, bylineSource);
    const published = readPublished(doc);
    const siteName = readSiteName(doc);
    const metaImage = metaContent(doc, 'meta[property="og:image"]')
      || metaContent(doc, 'meta[name="twitter:image"]');

    stripClutter(body);

    const candidate = pickArticleElement(body);
    if (!candidate) return null;

    cleanArticleElement(candidate);

    const contentHtml = candidate.innerHTML || '';
    const text = normalizeText(candidate.textContent);
    if (text.length < MIN_TEXT_LENGTH || !normalizeText(candidate.innerHTML)) return null;

    const firstImage = candidate.querySelector('img[src]');
    const leadImage = firstImage ? firstImage.getAttribute('src') : metaImage;
    const leadImageInContent = !!firstImage;

    const words = countWords(text);
    return {
      title: title || normalizeText(candidate.querySelector('h1, h2') && candidate.querySelector('h1, h2').textContent) || 'Untitled',
      byline,
      published,
      siteName,
      leadImage,
      leadImageInContent,
      contentHtml,
      text,
      wordCount: words,
      readingTimeMinutes: Math.max(1, Math.round(words / 220))
    };
  }

  /** Lightweight availability probe used to decide whether to show the menu entry. */
  function scan(doc) {
    const article = extractArticle(doc);
    return {
      available: !!article,
      active: isReaderModeOpen(doc),
      title: article ? article.title : '',
      wordCount: article ? article.wordCount : 0,
      readingTimeMinutes: article ? article.readingTimeMinutes : 0
    };
  }

  // ---------------------------------------------------------------------------
  // Reader view
  // ---------------------------------------------------------------------------

  function isReaderModeOpen(doc) {
    return !!(doc && doc.getElementById && doc.getElementById(ROOT_ID));
  }

  // ---------------------------------------------------------------------------
  // Dynamic background palette
  // ---------------------------------------------------------------------------
  // Napture derives a tone from the active page and tints its chrome with it.
  // The reader surface follows that tone, so entering reader mode feels like
  // the same page rather than a separate white sheet. The tone is only a hint:
  // the surface keeps a paper-like lightness and readable contrast, with the
  // hue carrying through to borders, code blocks and links.

  function parseColor(value) {
    if (value == null) return null;
    const input = String(value).trim();
    let match = input.match(/^#([0-9a-f]{3,8})$/i);
    if (match) {
      let digits = match[1];
      if (digits.length === 3 || digits.length === 4) {
        digits = digits.split('').map((char) => char + char).join('');
      }
      if (digits.length !== 6 && digits.length !== 8) return null;
      return {
        r: parseInt(digits.slice(0, 2), 16),
        g: parseInt(digits.slice(2, 4), 16),
        b: parseInt(digits.slice(4, 6), 16),
        a: digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1
      };
    }
    match = input.match(/^rgba?\(([^)]+)\)$/i);
    if (match) {
      const parts = match[1].split(/[,/\s]+/).filter(Boolean);
      if (parts.length < 3) return null;
      const channels = parts.slice(0, 3).map((part) => {
        const num = parseFloat(part);
        return isNaN(num) ? null : Math.max(0, Math.min(255, num));
      });
      if (channels.some((channel) => channel === null)) return null;
      let alpha = 1;
      if (parts[3] != null) {
        const parsedAlpha = parseFloat(parts[3]);
        if (!isNaN(parsedAlpha)) alpha = Math.max(0, Math.min(1, parsedAlpha));
      }
      return { r: channels[0], g: channels[1], b: channels[2], a: alpha };
    }
    return null;
  }

  function rgbToHsl(rgb) {
    const r = rgb.r / 255;
    const g = rgb.g / 255;
    const b = rgb.b / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
  }

  function hsl(hue, saturation, lightness) {
    return 'hsl(' + Math.round(hue) + ', ' + Math.round(saturation) + '%, ' + Math.round(lightness) + '%)';
  }

  /**
   * Derive the reader surface tokens from a dynamic background tone.
   *
   * `null` when the value is not a usable colour, in which case the reader
   * falls back to its neutral paper palette (and the OS colour scheme).
   */
  function buildReaderPalette(color) {
    const rgb = parseColor(color);
    if (!rgb || rgb.a === 0) return null;

    const tone = rgbToHsl(rgb);
    const h = tone.h;
    const s = tone.s;
    const luminance = 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
    // The chrome treats a tone as light from the same thresholds, so reader
    // mode and the window agree on whether the page reads dark or light.
    const isDark = !(tone.l >= 55 || luminance > 140);
    // A grey or white page has no hue to borrow; keeping the default accent
    // avoids turning every neutral site's links red.
    const hasHue = s >= 8;

    if (isDark) {
      return {
        isDark: true,
        source: String(color).trim(),
        background: hsl(h, Math.min(s, 22), 10),
        foreground: hsl(h, Math.min(s, 24), 94),
        accent: hasHue ? hsl(h, Math.max(60, s), 76) : '#8fa3ff',
        border: hsl(h, Math.min(s, 20), 22),
        borderStrong: hsl(h, Math.min(s, 20), 34),
        hover: hsl(h, Math.min(s, 20), 18),
        codeBackground: hsl(h, Math.min(s, 20), 16),
        focus: hasHue ? hsl(h, Math.max(60, s), 70) : '#8fa3ff'
      };
    }

    return {
      isDark: false,
      source: String(color).trim(),
      background: hsl(h, Math.min(s, 24), 96),
      foreground: hsl(h, Math.min(s, 30), 13),
      accent: hasHue ? hsl(h, Math.max(60, s), 34) : '#3451c6',
      border: hsl(h, Math.min(s, 26), 84),
      borderStrong: hsl(h, Math.min(s, 24), 72),
      hover: hsl(h, Math.min(s, 26), 91),
      codeBackground: hsl(h, Math.min(s, 24), 91),
      focus: hasHue ? hsl(h, Math.max(60, s), 42) : '#4c6ef5'
    };
  }

  const PALETTE_TOKENS = [
    '--nb-reader-bg', '--nb-reader-fg', '--nb-reader-accent',
    '--nb-reader-border', '--nb-reader-border-strong', '--nb-reader-hover',
    '--nb-reader-code-bg', '--nb-reader-focus'
  ];

  // Sets the tokens on an element's inline style: inline values beat both the
  // default palette and the dark-mode block in the shadow stylesheet.
  function applyReaderPalette(el, palette) {
    if (!el || !el.style || !palette) return;
    const tokens = {
      '--nb-reader-bg': palette.background,
      '--nb-reader-fg': palette.foreground,
      '--nb-reader-accent': palette.accent,
      '--nb-reader-border': palette.border,
      '--nb-reader-border-strong': palette.borderStrong,
      '--nb-reader-hover': palette.hover,
      '--nb-reader-code-bg': palette.codeBackground,
      '--nb-reader-focus': palette.focus
    };
    Object.keys(tokens).forEach((name) => {
      try { el.style.setProperty(name, tokens[name]); } catch (e) {}
    });
  }

  // Drops inline tokens so the stylesheet defaults (or the OS colour scheme)
  // take over again.
  function clearReaderPalette(el) {
    if (!el || !el.style || typeof el.style.removeProperty !== 'function') return;
    PALETTE_TOKENS.forEach((name) => {
      try { el.style.removeProperty(name); } catch (e) {}
    });
  }

  // Fixed reading themes. `auto` instead borrows the page's dynamic tone.
  const LIGHT_PALETTE = {
    isDark: false,
    source: 'light',
    background: '#f6f5f2',
    foreground: '#1b1b1f',
    accent: '#3451c6',
    border: 'rgba(0, 0, 0, 0.1)',
    borderStrong: 'rgba(0, 0, 0, 0.18)',
    hover: 'rgba(0, 0, 0, 0.06)',
    codeBackground: 'rgba(0, 0, 0, 0.06)',
    focus: '#4c6ef5'
  };

  const SEPIA_PALETTE = {
    isDark: false,
    source: 'sepia',
    background: '#f4ecd8',
    foreground: '#3b2f24',
    accent: '#8b5a2b',
    border: 'rgba(90, 66, 43, 0.18)',
    borderStrong: 'rgba(90, 66, 43, 0.3)',
    hover: 'rgba(90, 66, 43, 0.09)',
    codeBackground: 'rgba(90, 66, 43, 0.09)',
    focus: '#8b5a2b'
  };

  const DARK_PALETTE = {
    isDark: true,
    source: 'dark',
    background: '#16171b',
    foreground: '#e7e7ea',
    accent: '#8fa3ff',
    border: 'rgba(255, 255, 255, 0.12)',
    borderStrong: 'rgba(255, 255, 255, 0.2)',
    hover: 'rgba(255, 255, 255, 0.08)',
    codeBackground: 'rgba(255, 255, 255, 0.08)',
    focus: '#8fa3ff'
  };

  const READER_THEMES = ['auto', 'light', 'sepia', 'dark'];
  const FONT_SCALES = [0.9, 1, 1.15, 1.3, 1.5];

  function paletteForTheme(theme, themeColor) {
    if (theme === 'light') return LIGHT_PALETTE;
    if (theme === 'sepia') return SEPIA_PALETTE;
    if (theme === 'dark') return DARK_PALETTE;
    return buildReaderPalette(themeColor);
  }

  /**
   * Clamp stored reader preferences to the values the controls offer.
   *
   * @param {object} preferences `{ fontSize, theme }` as saved by the browser.
   */
  function normalizeReaderPreferences(preferences) {
    const source = preferences && typeof preferences === 'object' ? preferences : {};
    const requested = Number(source.fontSize);
    const fontSize = isFinite(requested) && requested > 0
      ? FONT_SCALES.reduce((best, step) => (
        Math.abs(step - requested) < Math.abs(best - requested) ? step : best
      ), FONT_SCALES[0])
      : 1;
    const theme = READER_THEMES.indexOf(source.theme) !== -1 ? source.theme : 'auto';
    return { fontSize, theme };
  }

  // Text size and theme are browser preferences, not page state: the tab
  // preload relays this event to the main process, which stores the values.
  function notifyReaderPreferences(doc, preferences, surfaceColor) {
    try {
      const detail = {
        fontSize: preferences.fontSize,
        theme: preferences.theme,
        themeColor: surfaceColor || null
      };
      let event = null;
      if (typeof doc.createEvent === 'function') {
        event = doc.createEvent('CustomEvent');
        if (event && event.initCustomEvent) event.initCustomEvent('napture-reader-prefs', true, false, detail);
      } else if (typeof CustomEvent === 'function') {
        event = new CustomEvent('napture-reader-prefs', { detail });
      }
      if (event) doc.dispatchEvent(event);
    } catch (e) {}
  }

  const READER_CSS = `
    .nb-reader {
      --nb-reader-bg: #f6f5f2;
      --nb-reader-fg: #1b1b1f;
      --nb-reader-accent: #3451c6;
      --nb-reader-border: rgba(0, 0, 0, 0.1);
      --nb-reader-border-strong: rgba(0, 0, 0, 0.18);
      --nb-reader-hover: rgba(0, 0, 0, 0.06);
      --nb-reader-code-bg: rgba(0, 0, 0, 0.06);
      --nb-reader-focus: #4c6ef5;
      --nb-reader-font-scale: 1;
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      background: var(--nb-reader-bg);
      color: var(--nb-reader-fg);
      font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
      line-height: 1.75;
      -webkit-font-smoothing: antialiased;
      text-rendering: optimizeLegibility;
    }
    .nb-reader-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding: 10px 20px;
      border-bottom: 1px solid var(--nb-reader-border);
      background: inherit;
      flex-wrap: wrap;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      flex: 0 0 auto;
    }
    .nb-reader-exit {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      border: 1px solid var(--nb-reader-border-strong);
      background: transparent;
      color: inherit;
      font: inherit;
      padding: 6px 12px;
      border-radius: 999px;
      cursor: pointer;
      line-height: 1.2;
    }
    .nb-reader-exit:hover { background: var(--nb-reader-hover); }
    .nb-reader-exit:focus-visible { outline: 2px solid var(--nb-reader-focus); outline-offset: 2px; }
    .nb-reader-site {
      flex: 1 1 auto;
      min-width: 0;
      text-align: center;
      opacity: 0.6;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .nb-reader-controls {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      flex-wrap: wrap;
      gap: 8px;
      flex: 0 0 auto;
    }
    .nb-reader-group {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      padding: 2px;
      border: 1px solid var(--nb-reader-border);
      border-radius: 999px;
    }
    .nb-reader-control {
      border: 0;
      background: transparent;
      color: inherit;
      font: inherit;
      padding: 4px 8px;
      border-radius: 999px;
      cursor: pointer;
      line-height: 1.2;
    }
    .nb-reader-control:hover { background: var(--nb-reader-hover); }
    .nb-reader-control:focus-visible { outline: 2px solid var(--nb-reader-focus); outline-offset: 2px; }
    .nb-reader-control[aria-pressed="true"] { background: var(--nb-reader-hover); font-weight: 600; }
    .nb-reader-control:disabled { opacity: 0.35; cursor: default; }
    .nb-reader-control:disabled:hover { background: transparent; }
    .nb-reader-size {
      min-width: 3.4em;
      padding: 0 2px;
      text-align: center;
      font-variant-numeric: tabular-nums;
      opacity: 0.72;
    }
    .nb-reader-scroll { flex: 1 1 auto; overflow-y: auto; overscroll-behavior: contain; }
    .nb-reader-article { max-width: 44rem; margin: 0 auto; padding: 48px 28px 96px; }
    .nb-reader-title {
      font-size: clamp(1.9rem, 4vw, 2.6rem);
      line-height: 1.2;
      margin: 0 0 0.6rem;
      letter-spacing: -0.015em;
    }
    .nb-reader-meta {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 0.85rem;
      opacity: 0.72;
      margin: 0 0 2rem;
      display: flex;
      flex-wrap: wrap;
      gap: 6px 14px;
    }
    .nb-reader-lead { margin: 0 0 2rem; }
    .nb-reader-lead img { width: 100%; height: auto; border-radius: 10px; display: block; }
    .nb-reader-content { font-size: calc(1.075rem * var(--nb-reader-font-scale, 1)); }
    .nb-reader-content p { margin: 0 0 1.35em; }
    .nb-reader-content h1, .nb-reader-content h2, .nb-reader-content h3, .nb-reader-content h4 {
      line-height: 1.28;
      margin: 1.9em 0 0.6em;
      letter-spacing: -0.01em;
    }
    .nb-reader-content h1 { font-size: 1.58em; }
    .nb-reader-content h2 { font-size: 1.3em; }
    .nb-reader-content h3 { font-size: 1.1em; }
    .nb-reader-content a { color: var(--nb-reader-accent); text-decoration: underline; text-underline-offset: 2px; }
    .nb-reader-content img, .nb-reader-content video { max-width: 100%; height: auto; border-radius: 8px; display: block; margin: 1.5em auto; }
    .nb-reader-content figure { margin: 1.5em 0; }
    .nb-reader-content figcaption { font-size: 0.85rem; opacity: 0.7; text-align: center; margin-top: 0.5em; }
    .nb-reader-content blockquote {
      margin: 1.5em 0;
      padding: 0.2em 0 0.2em 1.1em;
      border-left: 3px solid var(--nb-reader-border-strong);
      font-style: italic;
      opacity: 0.9;
    }
    .nb-reader-content ul, .nb-reader-content ol { margin: 0 0 1.35em; padding-left: 1.5em; }
    .nb-reader-content li { margin: 0.35em 0; }
    .nb-reader-content pre {
      background: var(--nb-reader-code-bg);
      padding: 16px;
      border-radius: 8px;
      overflow-x: auto;
      font-size: 0.85rem;
      line-height: 1.55;
    }
    .nb-reader-content code { font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace; font-size: 0.9em; }
    .nb-reader-content table { width: 100%; border-collapse: collapse; margin: 1.5em 0; font-size: 0.92rem; }
    .nb-reader-content th, .nb-reader-content td { border: 1px solid var(--nb-reader-border); padding: 8px 10px; text-align: left; }
    .nb-reader-content hr { border: 0; border-top: 1px solid var(--nb-reader-border); margin: 2em 0; }
    @media (prefers-color-scheme: dark) {
      .nb-reader {
        --nb-reader-bg: #16171b;
        --nb-reader-fg: #e7e7ea;
        --nb-reader-accent: #8fa3ff;
        --nb-reader-border: rgba(255, 255, 255, 0.12);
        --nb-reader-border-strong: rgba(255, 255, 255, 0.2);
        --nb-reader-hover: rgba(255, 255, 255, 0.08);
        --nb-reader-code-bg: rgba(255, 255, 255, 0.08);
        --nb-reader-focus: #8fa3ff;
      }
    }
  `;

  function applyHostStyles(host, background) {
    const styles = {
      position: 'fixed',
      top: '0',
      left: '0',
      width: '100%',
      height: '100%',
      margin: '0',
      padding: '0',
      border: '0',
      display: 'block',
      background: background || '#f6f5f2',
      'z-index': '2147483647',
      overflow: 'hidden',
      'color-scheme': 'light dark'
    };
    Object.keys(styles).forEach((name) => {
      if (host.style && typeof host.style.setProperty === 'function') {
        host.style.setProperty(name, styles[name], 'important');
      }
    });
  }

  function applyHostBackground(host, background) {
    if (!host || !host.style || typeof host.style.setProperty !== 'function') return;
    try { host.style.setProperty('background', background || '#f6f5f2', 'important'); } catch (e) {}
  }

  function buildMetaLine(article, labels) {
    const parts = [];
    if (article.byline) parts.push(formatLabel(labels.by, { author: article.byline }));
    if (article.siteName) parts.push(article.siteName);
    if (article.published) {
      const date = new Date(article.published);
      if (!isNaN(date.getTime())) {
        parts.push(date.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }));
      }
    }
    if (article.wordCount) {
      parts.push(formatLabel(labels.readingTime, { minutes: article.readingTimeMinutes }));
    }
    if (!parts.length && article.wordCount) {
      parts.push(formatLabel(labels.readingTime, { minutes: article.readingTimeMinutes }));
    }
    return parts;
  }

  function createReaderElement(doc, article, labels, themeColor, preferences) {
    const prefs = normalizeReaderPreferences(preferences);
    const palette = paletteForTheme(prefs.theme, themeColor);
    const host = doc.createElement('div');
    host.id = ROOT_ID;
    host.setAttribute('role', 'dialog');
    host.setAttribute('aria-modal', 'true');
    host.setAttribute('aria-label', labels.view);
    host.setAttribute('data-napture-reader', '');
    applyHostStyles(host, palette && palette.background);

    const shadow = typeof host.attachShadow === 'function' ? host.attachShadow({ mode: 'open' }) : null;
    const surface = shadow || host;

    const style = doc.createElement('style');
    style.textContent = READER_CSS;
    surface.appendChild(style);

    const reader = doc.createElement('div');
    reader.className = 'nb-reader';

    const bar = doc.createElement('div');
    bar.className = 'nb-reader-bar';

    const exit = doc.createElement('button');
    exit.className = 'nb-reader-exit';
    exit.type = 'button';
    exit.setAttribute('aria-label', labels.exit);
    exit.setAttribute('title', labels.exit);
    exit.textContent = '\u2190 ' + labels.exit;
    bar.appendChild(exit);

    const site = doc.createElement('span');
    site.className = 'nb-reader-site';
    site.textContent = article.siteName || '';
    bar.appendChild(site);

    // --- Reading controls: text size and colour theme ---------------------
    const controls = doc.createElement('div');
    controls.className = 'nb-reader-controls';

    let activeTheme = prefs.theme;
    let fontIndex = Math.max(0, FONT_SCALES.indexOf(prefs.fontSize));
    let surfaceColor = palette ? palette.background : null;

    // Re-applies the current theme and size to the view. `notify` tells the
    // browser about a change the reader made; restoring stored values does not.
    const updateReader = (notify) => {
      const nextPalette = paletteForTheme(activeTheme, themeColor);
      surfaceColor = nextPalette ? nextPalette.background : null;
      if (nextPalette) {
        applyReaderPalette(reader, nextPalette);
        applyHostBackground(host, nextPalette.background);
      } else {
        clearReaderPalette(reader);
        applyHostBackground(host, null);
      }

      const scale = FONT_SCALES[fontIndex];
      try { reader.style.setProperty('--nb-reader-font-scale', String(scale)); } catch (e) {}
      sizeLabel.textContent = Math.round(scale * 100) + '%';
      smaller.disabled = fontIndex <= 0;
      larger.disabled = fontIndex >= FONT_SCALES.length - 1;
      smaller.setAttribute('aria-disabled', String(smaller.disabled));
      larger.setAttribute('aria-disabled', String(larger.disabled));
      Object.keys(themeButtons).forEach((theme) => {
        themeButtons[theme].setAttribute('aria-pressed', String(theme === activeTheme));
      });

      if (notify) {
        notifyReaderPreferences(doc, { fontSize: scale, theme: activeTheme }, surfaceColor);
      }
    };

    const sizeGroup = doc.createElement('div');
    sizeGroup.className = 'nb-reader-group';
    sizeGroup.setAttribute('role', 'group');
    sizeGroup.setAttribute('aria-label', labels.fontSize);

    const smaller = doc.createElement('button');
    smaller.type = 'button';
    smaller.className = 'nb-reader-control';
    smaller.dataset.readerAction = 'smaller';
    smaller.textContent = 'A\u2212';
    smaller.setAttribute('aria-label', labels.fontSmaller);
    smaller.setAttribute('title', labels.fontSmaller);
    smaller.addEventListener('click', (event) => {
      if (event) { event.preventDefault(); event.stopPropagation(); }
      if (fontIndex <= 0) return;
      fontIndex -= 1;
      updateReader(true);
    });

    const sizeLabel = doc.createElement('span');
    sizeLabel.className = 'nb-reader-size';
    sizeLabel.setAttribute('aria-live', 'polite');

    const larger = doc.createElement('button');
    larger.type = 'button';
    larger.className = 'nb-reader-control';
    larger.dataset.readerAction = 'larger';
    larger.textContent = 'A+';
    larger.setAttribute('aria-label', labels.fontLarger);
    larger.setAttribute('title', labels.fontLarger);
    larger.addEventListener('click', (event) => {
      if (event) { event.preventDefault(); event.stopPropagation(); }
      if (fontIndex >= FONT_SCALES.length - 1) return;
      fontIndex += 1;
      updateReader(true);
    });

    sizeGroup.appendChild(smaller);
    sizeGroup.appendChild(sizeLabel);
    sizeGroup.appendChild(larger);
    controls.appendChild(sizeGroup);

    const themeGroup = doc.createElement('div');
    themeGroup.className = 'nb-reader-group';
    themeGroup.setAttribute('role', 'group');
    themeGroup.setAttribute('aria-label', labels.theme);
    const themeButtons = {};
    [
      ['auto', labels.themeAuto],
      ['light', labels.themeLight],
      ['sepia', labels.themeSepia],
      ['dark', labels.themeDark]
    ].forEach(([value, text]) => {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = 'nb-reader-control';
      button.dataset.readerTheme = value;
      button.textContent = text;
      button.setAttribute('title', text);
      button.setAttribute('aria-pressed', String(value === activeTheme));
      button.addEventListener('click', (event) => {
        if (event) { event.preventDefault(); event.stopPropagation(); }
        if (activeTheme === value) return;
        activeTheme = value;
        updateReader(true);
      });
      themeButtons[value] = button;
      themeGroup.appendChild(button);
    });
    controls.appendChild(themeGroup);
    bar.appendChild(controls);

    updateReader(false);

    reader.appendChild(bar);

    const scroller = doc.createElement('div');
    scroller.className = 'nb-reader-scroll';
    const articleEl = doc.createElement('article');
    articleEl.className = 'nb-reader-article';

    if (article.title) {
      const heading = doc.createElement('h1');
      heading.className = 'nb-reader-title';
      heading.textContent = article.title;
      articleEl.appendChild(heading);
    }

    const metaParts = buildMetaLine(article, labels);
    if (metaParts.length) {
      const meta = doc.createElement('div');
      meta.className = 'nb-reader-meta';
      metaParts.forEach((part) => {
        const span = doc.createElement('span');
        span.textContent = part;
        meta.appendChild(span);
      });
      articleEl.appendChild(meta);
    }

    if (article.leadImage && !article.leadImageInContent) {
      const figure = doc.createElement('figure');
      figure.className = 'nb-reader-lead';
      const image = doc.createElement('img');
      image.setAttribute('src', article.leadImage);
      image.setAttribute('alt', article.title || '');
      figure.appendChild(image);
      articleEl.appendChild(figure);
    }

    const content = doc.createElement('div');
    content.className = 'nb-reader-content';
    // The extracted markup was sanitised during extraction: only a small set of
    // presentation attributes survive and script elements were removed.
    content.innerHTML = article.contentHtml || '';
    articleEl.appendChild(content);

    scroller.appendChild(articleEl);
    reader.appendChild(scroller);
    surface.appendChild(reader);

    return { host, exit, surfaceColor };
  }

  /**
   * Render the reader view for an already-extracted article.
   *
   * @param {Document} doc
   * @param {object} article
   * @param {object} [labels]
   * @returns {object} `{ ok, active, title }`
   */
  function openArticle(doc, article, labels, themeColor, preferences) {
    if (!doc || !doc.body || !article) return { ok: false, active: false, available: false, error: 'no-article' };
    closeReaderMode(doc);

    const resolvedLabels = Object.assign({}, DEFAULT_LABELS, labels && typeof labels === 'object' ? labels : {});
    const view = createReaderElement(doc, article, resolvedLabels, themeColor, preferences);
    const host = view.host;

    const previousOverflow = doc.body.style ? doc.body.style.overflow : '';
    host.__naptureReaderPreviousOverflow = previousOverflow;
    if (doc.body.style) doc.body.style.overflow = 'hidden';

    const onKeyDown = (event) => {
      if (event && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeReaderMode(doc);
      }
    };
    host.__naptureReaderKeyDown = onKeyDown;
    doc.addEventListener('keydown', onKeyDown, true);

    view.exit.addEventListener('click', (event) => {
      if (event) {
        event.preventDefault();
        event.stopPropagation();
      }
      closeReaderMode(doc);
    });

    doc.body.appendChild(host);
    try { view.exit.focus(); } catch (e) {}

    return {
      ok: true,
      active: true,
      available: true,
      title: article.title || '',
      // The surface tone the chrome should adopt while the view is open.
      themeColor: view.surfaceColor || null
    };
  }

  /**
   * Remove the reader view and restore the page as it was.
   *
   * @param {Document} doc
   * @returns {object} `{ ok, active: false }`
   */
  function closeReaderMode(doc) {
    const host = doc && doc.getElementById ? doc.getElementById(ROOT_ID) : null;
    if (!host) return { ok: false, active: false, available: false };

    if (typeof host.__naptureReaderKeyDown === 'function') {
      doc.removeEventListener('keydown', host.__naptureReaderKeyDown, true);
      host.__naptureReaderKeyDown = null;
    }

    if (doc.body && doc.body.style) {
      doc.body.style.overflow = host.__naptureReaderPreviousOverflow || '';
    }

    removeElement(host);

    // Lets the tab's preload (and therefore the browser chrome) know the user
    // left reader mode from the page itself.
    try {
      const event = typeof doc.createEvent === 'function' ? doc.createEvent('CustomEvent') : null;
      if (event && event.initCustomEvent) {
        event.initCustomEvent('napture-reader-mode-closed', true, false, null);
        doc.dispatchEvent(event);
      } else if (typeof CustomEvent === 'function') {
        doc.dispatchEvent(new CustomEvent('napture-reader-mode-closed'));
      }
    } catch (e) {}

    return { ok: true, active: false, available: true, themeColor: null };
  }

  /**
   * Enter reader mode, or leave it when it is already showing.
   *
   * @param {Document} doc
   * @param {object} [options] `{ labels, themeColor, preferences }`
   */
  function toggleReaderMode(doc, options) {
    if (isReaderModeOpen(doc)) {
      const closed = closeReaderMode(doc);
      return Object.assign({ available: true }, closed);
    }
    const article = extractArticle(doc);
    if (!article) return { ok: false, active: false, available: false, error: 'no-article' };
    return openArticle(
      doc,
      article,
      options && options.labels,
      options && options.themeColor,
      options && options.preferences
    );
  }

  return {
    ROOT_ID,
    MIN_TEXT_LENGTH,
    MAX_LINK_DENSITY,
    normalizeText,
    linkDensity,
    parseColor,
    buildReaderPalette,
    paletteForTheme,
    normalizeReaderPreferences,
    READER_THEMES,
    FONT_SCALES,
    extractArticle,
    scan,
    openArticle,
    closeReaderMode,
    isReaderModeOpen,
    toggleReaderMode
  };
});
