/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const {
  loadRendererFixture,
  setRendererSetting,
  sendTabContextMenuAction,
  sendOmnibarPopupAction,
  sendReaderModeState
} = require('./helpers/renderer-fixture');
const { readMainSource } = require('./helpers/main-source');

const root = path.join(__dirname, '..', '..');
const readerMode = require(path.join(root, 'napture', 'reader-mode.js'));
const pageActions = require(path.join(root, 'napture', 'page-actions.js'));
const i18n = require(path.join(root, 'napture', 'i18n.js'));

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

const ARTICLE_HTML = `
  <header class="site-header">
    <nav><a href="/">Home</a> <a href="/world">World</a> <a href="/tech">Tech</a></nav>
  </header>
  <div class="ad-banner">Sponsored: buy a thing</div>
  <main>
    <article class="post">
      <h1>The Quiet Art of Reading</h1>
      <p class="byline">By Ada Lovelace</p>
      <p>Reading on the web has become a contest between the words and everything
      wrapped around them: banners that follow the scroll, sidebars that trade
      attention for recommendations, and comment threads that argue about the
      headline rather than the piece.</p>
      <p>A reader view is a simple promise. Keep the article, drop the noise, and
      let the typography carry the page. It should feel like the same document,
      just quieter, with the title, the author, and the opening image intact.</p>
      <p>Leaving it has to be just as easy. Nothing on the original page may be
      modified, so closing the view restores exactly what was there before —
      including the scroll position and any playing media.</p>
    </article>
    <aside class="sidebar">
      <p>Subscribe to our newsletter for weekly updates and special offers that
      you definitely did not ask for.</p>
    </aside>
  </main>
  <section id="comments">
    <p>First! This article is wrong about everything, and also too long to read
    on a phone without a reader mode.</p>
  </section>
  <footer class="site-footer">Copyright example.com</footer>
`;

const LINK_FARM_HTML = `
  <nav>
    <a href="/a">One</a><a href="/b">Two</a><a href="/c">Three</a>
    <a href="/d">Four</a><a href="/e">Five</a><a href="/f">Six</a>
  </nav>
  <div class="links">
    <a href="/g">Seven</a><a href="/h">Eight</a><a href="/i">Nine</a>
    <a href="/j">Ten</a><a href="/k">Eleven</a><a href="/l">Twelve</a>
  </div>
`;

describe('reader-mode extraction', () => {
  it('keeps the article and drops navigation, ads, sidebars and comments', () => {
    document.body.innerHTML = ARTICLE_HTML;

    const article = readerMode.extractArticle(document);
    expect(article).toBeTruthy();
    expect(article.title).toBe('The Quiet Art of Reading');
    expect(article.byline).toBe('Ada Lovelace');
    expect(article.wordCount).toBeGreaterThan(50);
    expect(article.readingTimeMinutes).toBeGreaterThanOrEqual(1);
    expect(article.contentHtml).toContain('A reader view is a simple promise');
    expect(article.contentHtml).not.toContain('Sponsored');
    expect(article.contentHtml).not.toContain('newsletter');
    expect(article.contentHtml).not.toContain('First!');
    expect(article.contentHtml).not.toContain('Copyright');
    expect(article.contentHtml).not.toMatch(/<script/i);
  });

  it('reports availability through scan()', () => {
    document.body.innerHTML = ARTICLE_HTML;
    const state = readerMode.scan(document);
    expect(state.available).toBe(true);
    expect(state.active).toBe(false);
    expect(state.title).toBe('The Quiet Art of Reading');
  });

  it('checks availability without cloning the live body', () => {
    document.body.innerHTML = ARTICLE_HTML;
    const clone = jest.spyOn(document.body, 'cloneNode');

    expect(readerMode.scan(document).available).toBe(true);
    // Cloning the live body upgrades every custom element a second time. On
    // YouTube those constructors own the Save and overflow menu state, so the
    // probe must use an inert snapshot instead (issue #138).
    expect(clone).not.toHaveBeenCalled();

    clone.mockRestore();
  });

  it('handles pages without extractable article content gracefully', () => {
    document.body.innerHTML = LINK_FARM_HTML;
    expect(readerMode.extractArticle(document)).toBeNull();
    expect(readerMode.scan(document)).toEqual(expect.objectContaining({
      available: false,
      active: false
    }));
  });

  it('prefers the article title and strips a site suffix from document.title', () => {
    document.title = 'The Quiet Art of Reading - Example News';
    document.body.innerHTML = ARTICLE_HTML;
    expect(readerMode.extractArticle(document).title).toBe('The Quiet Art of Reading');

    const head = document.head;
    const siteName = document.createElement('meta');
    siteName.setAttribute('property', 'og:site_name');
    siteName.setAttribute('content', 'Example News');
    head.appendChild(siteName);

    document.body.innerHTML = '<article><p>' + 'Body copy with commas, and clauses, and detail. '.repeat(8) + '</p></article>';
    expect(readerMode.extractArticle(document).title).toBe('The Quiet Art of Reading');
    head.removeChild(siteName);
  });

  it('wraps a nested article without pulling in sibling category links', () => {
    document.body.innerHTML = `
      <div id="content">
        <div class="mw-parser-output">
          <p>${'An encyclopedia lead paragraph with commas and dates. '.repeat(4)}</p>
          <p>${'A second body paragraph that carries the article forward. '.repeat(4)}</p>
        </div>
        <div id="catlinks"><p>${'Category links that belong to the site chrome, not the article. '.repeat(3)}</p></div>
      </div>`;

    const article = readerMode.extractArticle(document);
    expect(article.contentHtml).toContain('encyclopedia lead paragraph');
    expect(article.contentHtml).not.toContain('Category links');
  });

  it('strips unsafe attributes and script handlers from the kept markup', () => {
    document.body.innerHTML = ARTICLE_HTML.replace(
      '<p>Reading on the web',
      '<p onclick="steal()" style="color:red" class="tracked">Reading on the web'
    );

    const article = readerMode.extractArticle(document);
    expect(article.contentHtml).not.toContain('onclick');
    expect(article.contentHtml).not.toContain('style=');
    expect(article.contentHtml).not.toContain('tracked');
  });
});

describe('reader-mode view', () => {
  beforeEach(() => {
    document.body.innerHTML = ARTICLE_HTML;
    document.body.style.overflow = '';
  });

  afterEach(() => {
    readerMode.closeReaderMode(document);
  });

  it('renders a distraction-free overlay without touching the page', () => {
    const article = readerMode.extractArticle(document);
    const originalArticle = document.querySelector('article.post');

    const result = readerMode.openArticle(document, article, {
      view: 'Reader Mode',
      exit: 'Exit reader mode',
      by: 'By {author}',
      readingTime: '{minutes} min read'
    });

    expect(result).toEqual(expect.objectContaining({ ok: true, active: true }));
    const host = document.getElementById(readerMode.ROOT_ID);
    expect(host).toBeTruthy();
    expect(host.getAttribute('role')).toBe('dialog');
    expect(host.shadowRoot).toBeTruthy();
    expect(host.shadowRoot.querySelector('.nb-reader-title').textContent).toBe('The Quiet Art of Reading');
    expect(host.shadowRoot.querySelector('.nb-reader-meta').textContent).toContain('By Ada Lovelace');
    expect(host.shadowRoot.querySelector('.nb-reader-content').innerHTML).not.toContain('Sponsored');
    expect(document.body.style.overflow).toBe('hidden');

    // The original document is untouched, so exiting restores it verbatim.
    expect(document.querySelector('article.post')).toBe(originalArticle);
  });

  it('closes from the exit button and restores the page', () => {
    const article = readerMode.extractArticle(document);
    readerMode.openArticle(document, article, {});
    const host = document.getElementById(readerMode.ROOT_ID);

    host.shadowRoot.querySelector('.nb-reader-exit').click();

    expect(document.getElementById(readerMode.ROOT_ID)).toBeNull();
    expect(document.body.style.overflow).toBe('');
    expect(document.querySelector('article.post')).toBeTruthy();
  });

  it('closes on Escape', () => {
    const article = readerMode.extractArticle(document);
    readerMode.openArticle(document, article, {});
    expect(readerMode.isReaderModeOpen(document)).toBe(true);

    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(readerMode.isReaderModeOpen(document)).toBe(false);
  });

  it('toggles in and out of reader mode', () => {
    const opened = readerMode.toggleReaderMode(document, {});
    expect(opened).toEqual(expect.objectContaining({ ok: true, active: true, available: true }));
    expect(readerMode.scan(document).active).toBe(true);

    const closed = readerMode.toggleReaderMode(document, {});
    expect(closed).toEqual(expect.objectContaining({ ok: true, active: false }));
    expect(readerMode.isReaderModeOpen(document)).toBe(false);
  });

  it('reports an error instead of opening on a page with no article', () => {
    document.body.innerHTML = LINK_FARM_HTML;
    const result = readerMode.toggleReaderMode(document, {});
    expect(result).toEqual(expect.objectContaining({ ok: false, available: false, error: 'no-article' }));
    expect(document.getElementById(readerMode.ROOT_ID)).toBeNull();
  });
});

describe('reader-mode dynamic background', () => {
  beforeEach(() => {
    document.body.innerHTML = ARTICLE_HTML;
    document.body.style.overflow = '';
  });

  afterEach(() => {
    readerMode.closeReaderMode(document);
  });

  it('derives a light palette from a light page tone', () => {
    const palette = readerMode.buildReaderPalette('#f7f3e8');
    expect(palette).toBeTruthy();
    expect(palette.isDark).toBe(false);
    expect(palette.background).toContain('hsl(');
    expect(palette.foreground).toContain('hsl(');
    expect(palette.accent).toContain('hsl(');
  });

  it('derives a dark palette from a dark page tone', () => {
    const palette = readerMode.buildReaderPalette('#101820');
    expect(palette).toBeTruthy();
    expect(palette.isDark).toBe(true);
    expect(palette.background).toContain('hsl(');
  });

  it('keeps the default accent on neutral page tones', () => {
    const palette = readerMode.buildReaderPalette('#ffffff');
    expect(palette.accent).toBe('#3451c6');
    expect(palette.focus).toBe('#4c6ef5');
  });

  it('ignores tones it cannot parse', () => {
    expect(readerMode.buildReaderPalette(null)).toBeNull();
    expect(readerMode.buildReaderPalette('')).toBeNull();
    expect(readerMode.buildReaderPalette('not-a-colour')).toBeNull();
  });

  it('tints the reader surface with the page tone and reports it for the chrome', () => {
    const article = readerMode.extractArticle(document);
    const result = readerMode.openArticle(document, article, {}, '#c8102e');
    const host = document.getElementById(readerMode.ROOT_ID);
    const surface = host.shadowRoot.querySelector('.nb-reader');

    expect(result.themeColor).toContain('hsl(');
    expect(surface.style.getPropertyValue('--nb-reader-bg')).toBe(result.themeColor);
    expect(surface.style.getPropertyValue('--nb-reader-accent')).toContain('hsl(');

    // jsdom serialises the shorthand to rgb, so compare against the same value
    // serialised through an identical declaration.
    const probe = document.createElement('div');
    probe.style.setProperty('background', result.themeColor, 'important');
    expect(host.style.getPropertyValue('background')).toBe(probe.style.getPropertyValue('background'));
  });

  it('passes the tone through toggle and clears it on close', () => {
    const opened = readerMode.toggleReaderMode(document, { themeColor: '#1a73e8' });
    expect(opened.themeColor).toContain('hsl(');
    const surface = document.getElementById(readerMode.ROOT_ID).shadowRoot.querySelector('.nb-reader');
    expect(surface.style.getPropertyValue('--nb-reader-bg')).toBe(opened.themeColor);

    const closed = readerMode.toggleReaderMode(document, {});
    expect(closed.themeColor).toBeNull();
  });

  it('keeps the neutral surface when the page reports no tone', () => {
    const article = readerMode.extractArticle(document);
    const result = readerMode.openArticle(document, article, {}, null);
    const surface = document.getElementById(readerMode.ROOT_ID).shadowRoot.querySelector('.nb-reader');

    expect(result.themeColor).toBeNull();
    expect(surface.style.getPropertyValue('--nb-reader-bg')).toBe('');
  });
});

describe('reader-mode controls', () => {
  function openReader(preferences, themeColor) {
    const article = readerMode.extractArticle(document);
    return readerMode.openArticle(document, article, {}, themeColor, preferences);
  }

  function surface() {
    return document.getElementById(readerMode.ROOT_ID).shadowRoot.querySelector('.nb-reader');
  }

  beforeEach(() => {
    document.body.innerHTML = ARTICLE_HTML;
    document.body.style.overflow = '';
  });

  afterEach(() => {
    readerMode.closeReaderMode(document);
  });

  it('changes the text size and stops at both limits', () => {
    openReader({ fontSize: 1, theme: 'auto' }, '#c8102e');
    const root = document.getElementById(readerMode.ROOT_ID).shadowRoot;
    const larger = root.querySelector('[data-reader-action="larger"]');
    const smaller = root.querySelector('[data-reader-action="smaller"]');
    const label = root.querySelector('.nb-reader-size');

    expect(surface().style.getPropertyValue('--nb-reader-font-scale')).toBe('1');

    larger.click();
    expect(surface().style.getPropertyValue('--nb-reader-font-scale')).toBe('1.15');
    expect(label.textContent).toBe('115%');

    larger.click();
    larger.click();
    larger.click();
    expect(label.textContent).toBe('150%');
    expect(larger.disabled).toBe(true);
    larger.click();
    expect(label.textContent).toBe('150%');

    for (let i = 0; i < 6; i += 1) smaller.click();
    expect(label.textContent).toBe('90%');
    expect(smaller.disabled).toBe(true);
  });

  it('switches between the auto, light, sepia and dark themes', () => {
    openReader({ fontSize: 1, theme: 'auto' }, '#c8102e');
    const root = document.getElementById(readerMode.ROOT_ID).shadowRoot;
    const themeButton = (theme) => root.querySelector('[data-reader-theme="' + theme + '"]');
    const autoTone = surface().style.getPropertyValue('--nb-reader-bg');

    themeButton('light').click();
    expect(surface().style.getPropertyValue('--nb-reader-bg')).toBe('#f6f5f2');
    expect(themeButton('light').getAttribute('aria-pressed')).toBe('true');

    themeButton('sepia').click();
    expect(surface().style.getPropertyValue('--nb-reader-bg')).toBe('#f4ecd8');
    expect(themeButton('light').getAttribute('aria-pressed')).toBe('false');

    themeButton('dark').click();
    expect(surface().style.getPropertyValue('--nb-reader-fg')).toBe('#e7e7ea');

    themeButton('auto').click();
    expect(surface().style.getPropertyValue('--nb-reader-bg')).toBe(autoTone);
    expect(themeButton('auto').getAttribute('aria-pressed')).toBe('true');
  });

  it('reports preference changes so the browser can remember them', () => {
    const events = [];
    const listener = (event) => events.push(event.detail);
    document.addEventListener('napture-reader-prefs', listener);
    try {
      openReader({ fontSize: 1, theme: 'auto' }, '#c8102e');
      const root = document.getElementById(readerMode.ROOT_ID).shadowRoot;
      root.querySelector('[data-reader-action="larger"]').click();
      root.querySelector('[data-reader-theme="dark"]').click();
    } finally {
      document.removeEventListener('napture-reader-prefs', listener);
    }

    expect(events.length).toBe(2);
    expect(events[0]).toMatchObject({ fontSize: 1.15, theme: 'auto' });
    expect(events[1]).toMatchObject({ theme: 'dark', themeColor: '#16171b' });
  });

  it('restores stored preferences when the view opens', () => {
    const result = openReader({ fontSize: 1.3, theme: 'sepia' }, '#ffffff');
    const root = document.getElementById(readerMode.ROOT_ID).shadowRoot;

    expect(root.querySelector('.nb-reader-size').textContent).toBe('130%');
    expect(root.querySelector('[data-reader-theme="sepia"]').getAttribute('aria-pressed')).toBe('true');
    // The window tint follows the sepia surface, not the page tone.
    expect(result.themeColor).toBe('#f4ecd8');
  });

  it('snaps stored values outside the offered options to safe defaults', () => {
    expect(readerMode.normalizeReaderPreferences({ fontSize: 99, theme: 'neon' }))
      .toEqual({ fontSize: 1.5, theme: 'auto' });
    expect(readerMode.normalizeReaderPreferences(null)).toEqual({ fontSize: 1, theme: 'auto' });
    expect(readerMode.normalizeReaderPreferences({ fontSize: 1.12, theme: 'dark' }))
      .toEqual({ fontSize: 1.15, theme: 'dark' });
  });
});

describe('reader-mode entry in the page actions menu', () => {
  const base = {
    url: 'https://example.com/story',
    containers: [{ id: 'none', name: 'No Container', color: null }],
    currentContainerId: 'none'
  };

  it('is hidden when the page has no article', () => {
    const items = pageActions.buildPageActionsMenu(base);
    expect(items.some((item) => item.action === 'page-actions-toggle-reader')).toBe(false);
  });

  it('offers Reader Mode when an article is available', () => {
    const items = pageActions.buildPageActionsMenu(Object.assign({ readerModeAvailable: true }, base));
    const entry = items.find((item) => item.action === 'page-actions-toggle-reader');
    expect(entry).toEqual(expect.objectContaining({
      label: 'Reader Mode',
      icon: expect.any(String)
    }));
  });

  it('flips to Exit Reader Mode while the view is open', () => {
    const items = pageActions.buildPageActionsMenu(Object.assign({
      readerModeAvailable: true,
      readerModeActive: true
    }, base));
    const entry = items.find((item) => item.action === 'page-actions-toggle-reader');
    expect(entry.label).toBe('Exit Reader Mode');
    expect(entry.accelerator).toBe('On');
  });
});

describe('reader-mode wiring', () => {
  const renderer = read('napture/renderer/renderer.js');
  const main = readMainSource();
  const preload = read('napture/preload.js');
  const tabPreload = read('napture/tab-preload.js');

  it('runs extraction and the view inside the tab through the main process', () => {
    expect(main).toContain("'page-actions-toggle-reader-mode'");
    expect(main).toContain("'reader-mode-state'");
    expect(main).toContain("'reader-mode-view-closed'");
    expect(main).toContain('reader-mode.js');
    expect(main).toContain('refreshReaderModeState(tabId, webContents)');
    expect(tabPreload).toContain('napture-reader-mode-closed');
  });

  it('feeds the page tone into the reader view and follows it in the chrome', () => {
    expect(main).toContain('getReaderThemeColor');
    expect(main).toContain('applyReaderChromeTint');
    expect(main).toContain('_naptureReaderThemeColor');
    expect(main).toContain("themeColor: ' + JSON.stringify(readerTone)");
  });

  it('persists text size and theme choices made inside the view', () => {
    expect(main).toContain("'reader-mode-prefs'");
    expect(main).toContain('readerModePrefs');
    expect(main).toContain('normalizeReaderModePreferences');
    expect(main).toContain('readReaderModePreferences');
    expect(tabPreload).toContain('napture-reader-prefs');
  });

  it('exposes the reader mode bridge to the chrome renderer', () => {
    expect(preload).toContain('toggleReaderMode');
    expect(preload).toContain('onReaderModeState');
    expect(renderer).toContain('onReaderModeState');
    expect(renderer).toContain("case 'page-actions-toggle-reader'");
    expect(renderer).toContain('readerModeAvailable: !!activeTab.readerModeAvailable');
  });

  it('translates the new menu and view labels', () => {
    expect(i18n.t('reader_mode', 'en-US')).toBe('Reader Mode');
    expect(i18n.t('exit_reader_mode', 'en-US')).toBe('Exit Reader Mode');
    expect(i18n.t('reader_mode_exit', 'en-US')).toBe('Exit reader mode');
    expect(i18n.t('reader_mode_unavailable', 'en-US')).toContain('not available');
    expect(i18n.tr('reader_mode_by', { author: 'Ada' }, 'en-US')).toBe('By Ada');
    expect(i18n.t('reader_mode_font_size', 'en-US')).toBe('Font size');
    expect(i18n.t('reader_mode_theme_light', 'en-US')).toBe('Light');
    expect(i18n.t('reader_mode_theme_dark', 'en-US')).toBe('Dark');
  });
});

describe('reader mode in the link-bar menu', () => {
  let renderer;
  let button;
  let createTab;

  beforeAll(async () => {
    jest.useFakeTimers();
    renderer = loadRendererFixture();
    await Promise.resolve();
    await Promise.resolve();
    button = document.getElementById('page-actions-btn');
    createTab = renderer.createTab;
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    sendOmnibarPopupAction({ action: 'site-settings-closed', data: null });
    setRendererSetting('switchToExistingTab', false);
    setRendererSetting('customBackgroundRules', '[]');
    setRendererSetting('dynamicBackground', true);
    window.naptureAPI.createTab = jest.fn();
    window.naptureAPI.switchTab = jest.fn();
    window.naptureAPI.toggleReaderMode = jest.fn(() => Promise.resolve({ ok: true, active: true, available: true }));
    window.naptureAPI.showTabContextMenu = jest.fn();
    window.naptureAPI.toggleOmnibarPopup = jest.fn();
  });

  it('shows Reader Mode once the page reports an article', async () => {
    const tabId = createTab('https://docs.example.com/guide', true);
    sendReaderModeState({ tabId, available: true, active: false });

    button.click();
    for (let i = 0; i < 20; i += 1) await Promise.resolve();

    const [call] = window.naptureAPI.toggleOmnibarPopup.mock.calls[0];
    const html = call.data.html;
    expect(html).toContain('page-actions-toggle-reader');
    expect(html).toContain('title="Reader Mode"');
  });

  it('opens reader mode from the menu action', () => {
    createTab('https://docs.example.com/guide', true);

    sendTabContextMenuAction('page-actions-toggle-reader');

    expect(window.naptureAPI.toggleReaderMode).toHaveBeenCalledTimes(1);
  });

  it('labels the entry Exit Reader Mode while the view is open', async () => {
    const tabId = createTab('https://docs.example.com/guide', true);
    sendReaderModeState({ tabId, available: true, active: true });

    button.click();
    for (let i = 0; i < 20; i += 1) await Promise.resolve();

    const [call] = window.naptureAPI.toggleOmnibarPopup.mock.calls[0];
    expect(call.data.html).toContain('title="Exit Reader Mode"');
  });
});
