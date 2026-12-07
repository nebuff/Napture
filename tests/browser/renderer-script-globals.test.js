// Every script tag in napture/renderer/index.html shares one global scope, so
// two top-level `let`/`const` declarations of the same name are a SyntaxError
// that kills whichever script loads second, and a stray `module.exports` is a
// ReferenceError at load time. require()ing the files in jest cannot see either
// problem: each file gets its own module scope. This test inlines the real
// index.html scripts into one jsdom document, which evaluates them as separate
// classic scripts against a single global lexical environment - exactly what
// Chromium does - so regressions fail here instead of in the running app.

const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const RENDERER_DIR = path.join(__dirname, '..', '..', 'napture', 'renderer');
const INDEX_PATH = path.join(RENDERER_DIR, 'index.html');
const POPUP_PATH = path.join(RENDERER_DIR, 'omnibar-popup.html');

// Stand-ins for the browser and preload-bridge globals Electron provides before
// the renderer scripts run. Kept in one inline script because the page is parsed
// and executed in a single pass.
const PRELUDE = `
window.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};
window.requestAnimationFrame = window.requestAnimationFrame || function (cb) {
  return setTimeout(function () { cb(Date.now()); }, 0);
};
window.cancelAnimationFrame = window.cancelAnimationFrame || function (id) { clearTimeout(id); };
window.naptureAPI = new Proxy({
  getSettings: function () { return Promise.resolve({}); },
  loadSession: function () { return Promise.resolve([]); },
  getRecentDownloads: function () { return Promise.resolve([]); },
  getHistory: function () { return Promise.resolve([]); },
  getSuggestions: function () { return Promise.resolve([]); },
  getActiveMediaInfo: function () { return Promise.resolve(null); },
  extensionsList: function () { return Promise.resolve([]); },
  isDefaultBrowser: function () { return Promise.resolve(false); },
  checkForUpdates: function () { return Promise.resolve({ updateAvailable: false }); }
}, {
  get: function (target, prop) {
    if (prop in target) return target[prop];
    if (typeof prop !== 'string') return undefined;
    if (prop.indexOf('on') === 0) return function () { return function () {}; };
    return function () {};
  }
});
`;

// Returns the index.html markup with the prelude and every external script
// inlined in document order, plus the list of scripts that were inlined.
function buildPage(options = {}) {
  const html = fs.readFileSync(INDEX_PATH, 'utf8');
  const scripts = [];
  const withInlineScripts = html.replace(
    /<script\b[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/script>/g,
    (tag, src) => {
      const file = path.resolve(RENDERER_DIR, src);
      const source = fs.readFileSync(file, 'utf8');
      scripts.push({ src, file });
      // A literal </script> inside a string literal would end the inline tag
      // early; `<\/script` is the same value for both strings and regexes.
      return `<script>\n${source.replace(/<\/script/gi, '<\\/script')}\n</script>`;
    }
  );

  let page = withInlineScripts.replace(/(<body[^>]*>)/i, `$1<script>${PRELUDE}</script>`);
  if (options.extraScript) {
    page = page.replace(/<\/body>/i, `<script>${options.extraScript}</script>\n</body>`);
  }
  return { html: page, scripts };
}

// Boots the page and collects every uncaught script error jsdom reports.
function loadRendererPage(options = {}) {
  const { html, scripts } = buildPage(options);
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => {
    errors.push(error && (error.detail || error.error) ? (error.detail || error.error) : error);
  });
  virtualConsole.on('error', (message) => {
    errors.push(message);
  });

  // pretendToBeVisual is left off so jsdom does not keep a rAF loop alive after
  // the test; the prelude above installs a timer-based rAF instead.
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    url: 'http://localhost/renderer/index.html',
    virtualConsole
  });

  return { dom, scripts, errors };
}

// Renderer startup is asynchronous (settings, containers, first paint, session
// restore), so poll briefly instead of assuming a microtask is enough.
async function waitFor(predicate, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return predicate();
}

// The downloads/containers/history overlay is its own document with its own
// script tags, so it gets the same inline-and-run treatment as index.html.
function loadPopupPage() {
  const html = fs.readFileSync(POPUP_PATH, 'utf8');
  const scripts = [];
  const withInlineScripts = html.replace(
    /<script\b[^>]*\bsrc="([^"]+)"[^>]*>\s*<\/script>/g,
    (tag, src) => {
      const file = path.resolve(RENDERER_DIR, src);
      scripts.push({ src, file });
      const source = fs.readFileSync(file, 'utf8');
      return `<script>\n${source.replace(/<\/script/gi, '<\\/script')}\n</script>`;
    }
  );
  const page = withInlineScripts.replace(/(<body[^>]*>)/i, `$1<script>${PRELUDE}</script>`);

  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (error) => {
    errors.push(error && (error.detail || error.error) ? (error.detail || error.error) : error);
  });
  virtualConsole.on('error', (message) => {
    errors.push(message);
  });

  const dom = new JSDOM(page, {
    runScripts: 'dangerously',
    url: 'http://localhost/renderer/omnibar-popup.html',
    virtualConsole
  });

  return { dom, scripts, errors };
}

function describeError(error) {
  if (!error) return String(error);
  if (typeof error === 'string') return error;
  return error.stack || error.message || String(error);
}

describe('Renderer script globals', () => {
  const openDoms = [];

  afterEach(() => {
    while (openDoms.length) openDoms.pop().window.close();
  });

  it('loads every index.html script in one shared scope without errors', async () => {
    const { dom, scripts, errors } = loadRendererPage();
    openDoms.push(dom);

    // Guard against the glob silently matching nothing after an index.html edit.
    expect(scripts.map((script) => script.src)).toEqual(
      expect.arrayContaining([
        '../i18n.js',
        '../site-palette.js',
        '../custom-background-rules.js',
        '../media-download-options.js',
        '../page-actions.js',
        '../favicon-contrast.js',
        'snippets-core.js',
        'bookmarks.js',
        'renderer.js'
      ])
    );
    expect(scripts[scripts.length - 1].src).toBe('renderer.js');

    expect(errors.map(describeError)).toEqual([]);

    // Each script reached its own top-level state: i18n published its API,
    // bookmarks loaded, and renderer.js finished startup (which is what the
    // duplicate declaration used to prevent).
    expect(dom.window.NaptureI18n).toBeTruthy();
    expect(typeof dom.window.NaptureI18n.t).toBe('function');
    expect(typeof dom.window.t).toBe('function');
    expect(typeof dom.window.loadBookmarks).toBe('function');
    expect(typeof dom.window.createTab).toBe('function');

    // Renderer startup is asynchronous and the first tab is created after its
    // own timers; a parallel suite can easily push that past the 1s default.
    await waitFor(() => Array.isArray(dom.window.tabs) && dom.window.tabs.length > 0, 5000);
    expect(dom.window.tabs).toHaveLength(1);
    expect(dom.window.tabs[0].url).toBe('napture://welcome');
    expect(errors.map(describeError)).toEqual([]);
    // Booting the whole renderer in a real jsdom can take several seconds when
    // the suite runs in parallel; the default 5s limit is not about this test.
  }, 15000);

  it('loads the omnibar popup scripts in one shared scope without errors', () => {
    const { dom, scripts, errors } = loadPopupPage();
    openDoms.push(dom);

    expect(scripts.map((script) => script.src)).toEqual(
      expect.arrayContaining(['../i18n.js', '../site-palette.js', 'omnibar-popup.js'])
    );

    // A collision here used to kill omnibar-popup.js, leaving an empty black
    // menu because nothing ever filled #popup-container.
    expect(errors.map(describeError)).toEqual([]);
    expect(typeof dom.window.updateContent).toBe('function');
    expect(typeof dom.window.showPopup).toBe('function');

    dom.window.updateContent('<button class="nb-menu__item">Download</button>', false);
    expect(dom.window.document.getElementById('popup-container').textContent).toBe('Download');
    expect(errors.map(describeError)).toEqual([]);
  });

  it('reports a duplicate top-level declaration as a load error', () => {
    // Same shape as the `uiI18n` collision that broke the renderer: a second
    // top-level `let` for a name an earlier script already declared.
    const { dom, errors } = loadRendererPage({ extraScript: "let uiI18n = 'duplicate';" });
    openDoms.push(dom);

    expect(errors.map(describeError).join('\n')).toMatch(
      /Identifier 'uiI18n' has already been declared/
    );
  });
});
