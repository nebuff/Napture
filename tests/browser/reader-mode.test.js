/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const {
  loadRendererFixture,
  setRendererSetting,
  sendTabContextMenuAction,
  sendReaderModeState
} = require('./helpers/renderer-fixture');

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
  const main = read('napture/main.js');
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
    setRendererSetting('switchToExistingTab', false);
    setRendererSetting('customBackgroundRules', '[]');
    setRendererSetting('dynamicBackground', true);
    window.naptureAPI.createTab = jest.fn();
    window.naptureAPI.switchTab = jest.fn();
    window.naptureAPI.toggleReaderMode = jest.fn(() => Promise.resolve({ ok: true, active: true, available: true }));
    window.naptureAPI.showTabContextMenu = jest.fn();
  });

  it('shows Reader Mode once the page reports an article', () => {
    const tabId = createTab('https://docs.example.com/guide', true);
    sendReaderModeState({ tabId, available: true, active: false });

    button.click();

    const [items] = window.naptureAPI.showTabContextMenu.mock.calls[0];
    expect(items.some((item) => item.action === 'page-actions-toggle-reader')).toBe(true);
    expect(items.find((item) => item.action === 'page-actions-toggle-reader').label).toBe('Reader Mode');
  });

  it('opens reader mode from the menu action', () => {
    createTab('https://docs.example.com/guide', true);

    sendTabContextMenuAction('page-actions-toggle-reader');

    expect(window.naptureAPI.toggleReaderMode).toHaveBeenCalledTimes(1);
  });

  it('labels the entry Exit Reader Mode while the view is open', () => {
    const tabId = createTab('https://docs.example.com/guide', true);
    sendReaderModeState({ tabId, available: true, active: true });

    button.click();

    const [items] = window.naptureAPI.showTabContextMenu.mock.calls[0];
    expect(items.find((item) => item.action === 'page-actions-toggle-reader').label).toBe('Exit Reader Mode');
  });
});
