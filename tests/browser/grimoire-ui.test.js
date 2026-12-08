jest.mock('../../napture/db/history', () => ({
  getSetting: (key, fallback) => fallback
}));

const vm = require('vm');
const { JSDOM } = require('jsdom');
const { getInlineScripts } = require('./helpers/inline-script');
const { buildGrimoirePage } = require('../../napture/grimoire-ui');

describe('Grimoire shelf page', () => {
  test('renders a page whose script parses', () => {
    const html = buildGrimoirePage();
    const scripts = getInlineScripts(html);

    expect(scripts).toHaveLength(1);
    expect(() => new vm.Script(scripts[0])).not.toThrow();
  });

  test('uses the bridge for every Kindle request', () => {
    const html = buildGrimoirePage();

    expect(html).toContain('naptureAPI');
    for (const call of [
      'grimoireStatus',
      'grimoireDiscover',
      'grimoirePairBegin',
      'grimoirePairFinish',
      'grimoireManifest',
      'grimoireThumbnail',
      'grimoirePage',
      'grimoireLivePageOpen',
      'grimoireLivePageRect',
      'grimoireLivePageClose',
      'onGrimoireLivePageFailed',
      'onGrimoireLivePageEscape',
      'onGrimoirePdfPicked',
      'grimoireCache',
      'grimoireAddPdf',
      'grimoireUnlink'
    ]) {
      expect(html).toContain(call);
    }
    // The Kindle is reached from the main process, never from this origin.
    expect(html).toContain("connect-src 'none'");
  });

  test('is the Kindle library: the chips, the sort, and folders to open', () => {
    const html = buildGrimoirePage();

    expect(html).toContain('data-filter="0"');
    expect(html).toContain('data-filter="1"');
    expect(html).toContain('data-filter="2"');
    expect(html).toContain('id="g-sort"');
    expect(html).toContain('data-folder');
    // Live view is Share's own page, served by the Kindle and placed over this pane: the page
    // itself draws and controls itself, so nothing here draws tiles or ink.
    expect(html).toContain('id="g-live-stage"');
    expect(html).toContain('function liveRect');
    expect(html).toContain('grimoireLivePageOpen');
    expect(html).toContain('grimoireLivePageRect');
    expect(html).toContain('grimoireLivePageClose');
    expect(html).not.toContain('g-live-canvas');
    expect(html).not.toContain('createImageBitmap');
    // A notebook is read on the page, scaled to fit, not in a full-screen overlay.
    expect(html).toContain('g-page-stage');
    expect(html).not.toContain('position: fixed; inset: 0; z-index: 40');
  });

  test('hides what it marks hidden', () => {
    const html = buildGrimoirePage();

    // A display rule on .g-msg or the live frame used to beat the browser's [hidden] rule, which
    // left the spinner over a page that had already loaded.
    expect(html).toContain('*[hidden] { display: none !important; }');
  });
});

// --- The shelf after Add PDF ------------------------------------------------

// The Kindle answers a send before it imports the PDF, so the shelf has to ask again until the new
// notebook is there. These run the page's own script and shorten its waits: what is under test is
// the asking, not the clock.
function bootShelf(api) {
  return new JSDOM(buildGrimoirePage(), {
    runScripts: 'dangerously',
    url: 'napture://grimoire',
    beforeParse(window) {
      const later = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...rest) => later(fn, ms >= 3000 ? 0 : ms, ...rest);
      window.naptureAPI = api;
    }
  });
}

function waitFor(check, timeoutMs = 4000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const value = check();
      if (value) { resolve(value); return; }
      if (Date.now() - started > timeoutMs) { reject(new Error('timed out')); return; }
      setTimeout(tick, 10);
    };
    tick();
  });
}

function shelfNames(dom) {
  return Array.from(dom.window.document.querySelectorAll('[data-notebook] .g-book-name')).map((n) => n.textContent);
}

// The Kindle's library here grows after `appearAt` looks: nb2 is the notebook an imported PDF made.
function kindleWithLateImport(appearAt) {
  const older = { id: 'nb1', name: 'Older Notebook', folder: '', pageCount: 2, updatedAt: 1 };
  const newer = { id: 'nb2', name: 'New Notebook', folder: '', pageCount: 7, updatedAt: 2 };
  const state = { looks: 0, manifest: { notebooks: [older], revision: 'r1', fetchedAt: 1000 } };
  return {
    state,
    api: {
      grimoireStatus: () => Promise.resolve({ links: [{ id: 'kindle', name: 'Kindle', online: true }] }),
      grimoireManifest: () => {
        state.looks += 1;
        if (state.looks >= appearAt) state.manifest = { notebooks: [newer, older], revision: 'r2', fetchedAt: 2000 };
        return Promise.resolve({ ok: true, manifest: state.manifest });
      },
      grimoireThumbnail: () => Promise.resolve({ ok: false }),
      grimoireCache: () => Promise.resolve({ ok: true, cache: null }),
      grimoireAddPdf: () => Promise.resolve({ ok: true, name: 'New Notebook.pdf' })
    }
  };
}

describe('Grimoire shelf after Add PDF', () => {
  test('says nothing is being sent until the picker returns a file', async () => {
    let picked = null;
    let complete = null;
    const api = Object.assign({}, kindleWithLateImport(2).api, {
      onGrimoirePdfPicked: (callback) => { picked = callback; },
      grimoireAddPdf: () => new Promise((resolve) => { complete = resolve; })
    });
    const dom = bootShelf(api);
    await waitFor(() => shelfNames(dom).length === 1);
    const notice = dom.window.document.getElementById('g-notice');

    // The button opens the picker: no file is chosen yet, so no send is under way.
    dom.window.document.querySelector('[data-add-pdf]').click();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(notice.hidden).toBe(true);

    // The picker returned one: now the page says what it is sending.
    picked({ name: 'New Notebook.pdf' });
    expect(notice.hidden).toBe(false);
    expect(notice.textContent).toContain('New Notebook.pdf');

    complete({ ok: true, name: 'New Notebook.pdf' });
    // (let the page's send finish before the window goes: its continuation touches the DOM)
    await new Promise((resolve) => setTimeout(resolve, 20));
    dom.window.close();
  });

  test('shows the imported notebook by itself, some seconds after the send', async () => {
    const { api, state } = kindleWithLateImport(5);
    const dom = bootShelf(api);
    await waitFor(() => shelfNames(dom).length === 1);

    dom.window.document.querySelector('[data-add-pdf]').click();
    await waitFor(() => shelfNames(dom).includes('New Notebook'));

    expect(shelfNames(dom)).toEqual(['New Notebook', 'Older Notebook']);
    expect(state.looks).toBeGreaterThanOrEqual(5);
    // The waiting notice goes as soon as the notebook is on the shelf.
    expect(dom.window.document.getElementById('g-notice').hidden).toBe(true);
    dom.window.close();
  });

  test('keeps asking long enough for a big PDF the Kindle renders for minutes', async () => {
    // Past the first minute's looks (20), the shelf goes on asking every ten seconds rather than giving
    // up while the Kindle is still importing: this import lands on the twenty-eighth look.
    const { api, state } = kindleWithLateImport(30);
    const dom = bootShelf(api);
    await waitFor(() => shelfNames(dom).length === 1);

    dom.window.document.querySelector('[data-add-pdf]').click();
    await waitFor(() => shelfNames(dom).includes('New Notebook'));

    expect(state.looks).toBeGreaterThanOrEqual(30);
    dom.window.close();
  });
});
