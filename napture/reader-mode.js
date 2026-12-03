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
    readingTime: '{minutes} min read'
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
    // Only the body is cloned, and the clone is discarded afterwards: the page
    // itself is never modified by extraction.
    let body;
    try {
      body = doc.body.cloneNode(true);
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

  const READER_CSS = `
    .nb-reader {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      background: #f6f5f2;
      color: #1b1b1f;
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
      border-bottom: 1px solid rgba(0, 0, 0, 0.1);
      background: inherit;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 13px;
      flex: 0 0 auto;
    }
    .nb-reader-exit {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      border: 1px solid rgba(0, 0, 0, 0.16);
      background: transparent;
      color: inherit;
      font: inherit;
      padding: 6px 12px;
      border-radius: 999px;
      cursor: pointer;
      line-height: 1.2;
    }
    .nb-reader-exit:hover { background: rgba(0, 0, 0, 0.06); }
    .nb-reader-exit:focus-visible { outline: 2px solid #4c6ef5; outline-offset: 2px; }
    .nb-reader-site { opacity: 0.6; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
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
    .nb-reader-content { font-size: 1.075rem; }
    .nb-reader-content p { margin: 0 0 1.35em; }
    .nb-reader-content h1, .nb-reader-content h2, .nb-reader-content h3, .nb-reader-content h4 {
      line-height: 1.28;
      margin: 1.9em 0 0.6em;
      letter-spacing: -0.01em;
    }
    .nb-reader-content h1 { font-size: 1.7rem; }
    .nb-reader-content h2 { font-size: 1.4rem; }
    .nb-reader-content h3 { font-size: 1.18rem; }
    .nb-reader-content a { color: #3451c6; text-decoration: underline; text-underline-offset: 2px; }
    .nb-reader-content img, .nb-reader-content video { max-width: 100%; height: auto; border-radius: 8px; display: block; margin: 1.5em auto; }
    .nb-reader-content figure { margin: 1.5em 0; }
    .nb-reader-content figcaption { font-size: 0.85rem; opacity: 0.7; text-align: center; margin-top: 0.5em; }
    .nb-reader-content blockquote {
      margin: 1.5em 0;
      padding: 0.2em 0 0.2em 1.1em;
      border-left: 3px solid rgba(0, 0, 0, 0.18);
      font-style: italic;
      opacity: 0.9;
    }
    .nb-reader-content ul, .nb-reader-content ol { margin: 0 0 1.35em; padding-left: 1.5em; }
    .nb-reader-content li { margin: 0.35em 0; }
    .nb-reader-content pre {
      background: rgba(0, 0, 0, 0.06);
      padding: 16px;
      border-radius: 8px;
      overflow-x: auto;
      font-size: 0.85rem;
      line-height: 1.55;
    }
    .nb-reader-content code { font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace; font-size: 0.9em; }
    .nb-reader-content table { width: 100%; border-collapse: collapse; margin: 1.5em 0; font-size: 0.92rem; }
    .nb-reader-content th, .nb-reader-content td { border: 1px solid rgba(0, 0, 0, 0.12); padding: 8px 10px; text-align: left; }
    .nb-reader-content hr { border: 0; border-top: 1px solid rgba(0, 0, 0, 0.12); margin: 2em 0; }
    @media (prefers-color-scheme: dark) {
      .nb-reader { background: #16171b; color: #e7e7ea; }
      .nb-reader-bar { border-bottom-color: rgba(255, 255, 255, 0.12); }
      .nb-reader-exit { border-color: rgba(255, 255, 255, 0.2); }
      .nb-reader-exit:hover { background: rgba(255, 255, 255, 0.08); }
      .nb-reader-content a { color: #8fa3ff; }
      .nb-reader-content blockquote { border-left-color: rgba(255, 255, 255, 0.24); }
      .nb-reader-content pre { background: rgba(255, 255, 255, 0.08); }
      .nb-reader-content th, .nb-reader-content td { border-color: rgba(255, 255, 255, 0.16); }
      .nb-reader-content hr { border-top-color: rgba(255, 255, 255, 0.16); }
    }
  `;

  function applyHostStyles(host) {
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
      background: '#f6f5f2',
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

  function createReaderElement(doc, article, labels) {
    const host = doc.createElement('div');
    host.id = ROOT_ID;
    host.setAttribute('role', 'dialog');
    host.setAttribute('aria-modal', 'true');
    host.setAttribute('aria-label', labels.view);
    host.setAttribute('data-napture-reader', '');
    applyHostStyles(host);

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

    return { host, exit };
  }

  /**
   * Render the reader view for an already-extracted article.
   *
   * @param {Document} doc
   * @param {object} article
   * @param {object} [labels]
   * @returns {object} `{ ok, active, title }`
   */
  function openArticle(doc, article, labels) {
    if (!doc || !doc.body || !article) return { ok: false, active: false, available: false, error: 'no-article' };
    closeReaderMode(doc);

    const resolvedLabels = Object.assign({}, DEFAULT_LABELS, labels && typeof labels === 'object' ? labels : {});
    const view = createReaderElement(doc, article, resolvedLabels);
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

    return { ok: true, active: true, available: true, title: article.title || '' };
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

    return { ok: true, active: false, available: true };
  }

  /**
   * Enter reader mode, or leave it when it is already showing.
   *
   * @param {Document} doc
   * @param {object} [options] `{ labels }`
   */
  function toggleReaderMode(doc, options) {
    if (isReaderModeOpen(doc)) {
      const closed = closeReaderMode(doc);
      return Object.assign({ available: true }, closed);
    }
    const article = extractArticle(doc);
    if (!article) return { ok: false, active: false, available: false, error: 'no-article' };
    return openArticle(doc, article, options && options.labels);
  }

  return {
    ROOT_ID,
    MIN_TEXT_LENGTH,
    MAX_LINK_DENSITY,
    normalizeText,
    linkDensity,
    extractArticle,
    scan,
    openArticle,
    closeReaderMode,
    isReaderModeOpen,
    toggleReaderMode
  };
});
