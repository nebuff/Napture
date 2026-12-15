jest.mock('../../napture/db/history', () => ({
  getSetting: (key, fallback) => fallback
}));

const vm = require('vm');
const { JSDOM } = require('jsdom');
const { getInlineScripts } = require('./helpers/inline-script');
const fs = require('fs');
const path = require('path');
const { buildGrimoirePage: buildRawGrimoirePage } = require('../../napture/grimoire-ui');

// The shelf code now lives in its own file. jsdom does not fetch napture://,
// so the test puts that file back into the document it hands to the engine.
const shelfScript = fs.readFileSync(path.resolve(__dirname, '../../napture/pages/grimoire-page.js'), 'utf8');
function buildGrimoirePage() {
  return buildRawGrimoirePage().replace('<script src="napture://pages/grimoire-page.js"></script>', '<script>' + shelfScript + '</script>');
}

describe('Grimoire shelf page', () => {
  test('renders a page whose script parses', () => {
    const html = buildGrimoirePage();
    const scripts = getInlineScripts(html).filter((source) => !source.trim().startsWith('{'));

    // Only the shelf script is inline; the shared page script loads by URL.
    expect(scripts).toHaveLength(1);
    scripts.forEach((source) => expect(() => new vm.Script(source)).not.toThrow());
  });

  test('loads the shared page script and theme instead of a CSP-blocked inline script', () => {
    const html = buildRawGrimoirePage();
    const inline = getInlineScripts(html).filter((source) => !source.trim().startsWith('{'));

    expect(inline).toHaveLength(0);
    expect(html).toContain('<script src="napture://pages/shared-ui.js"></script>');
    expect(html).toContain("script-src 'self' napture:");
    expect(html).not.toContain('${systemPageThemeScript()}');
    expect(html).not.toContain('getSystemPageTheme');
  });

  test('uses the shared design-system page panel and tokens for light and dark themes', () => {
    const html = buildRawGrimoirePage();

    expect(html).toContain('data-nb-surface="page"');
    expect(html).toContain('<div class="g-panel nb-card">');
    expect(html).toContain('body.has-light-theme');
    expect(html).toMatch(/\.g-panel\s*\{[^}]*padding:/s);
    expect(html).toMatch(/html\.has-window-material\[data-nb-surface="page"\] \.g-panel,[\s\S]*?backdrop-filter:\s*blur\(20px\) saturate\(150%\)/);
    expect(html).toMatch(/\.g-card\s*\{[^}]*background:\s*var\(--nb-bg-card\)[^}]*border:\s*1px solid var\(--nb-border-subtle\)/s);
    expect(html).toMatch(/\.g-book\s*\{[^}]*background:\s*var\(--nb-bg-card\)/s);
    expect(html).toMatch(/\.g-dialog\s*\{[^}]*background:\s*var\(--nb-bg-panel\)/s);
    // The page no longer paints an opaque legacy background over the shared page canvas.
    expect(html).not.toMatch(/(?:^|\n)body\s*\{[^}]*background:/s);
  });

  test('uses the shared search field', () => {
    const html = buildGrimoirePage();

    expect(html).toContain('class="nb-input-group g-search-field"');
    expect(html).toContain('id="g-search"');
    expect(html).not.toContain('class="g-search"');
  });

  test('uses the bridge for every Kindle request', () => {
    const html = buildGrimoirePage();

    expect(html).toContain('naptureAPI');
    for (const call of [
      'grimoireStatus',
      'grimoireDiscover',
      'grimoirePairBegin',
      'grimoirePairReveal',
      'grimoirePairConfirm',
      'grimoirePairCancel',
      'grimoireWatch',
      'grimoireManifest',
      'grimoireThumbnail',
      'grimoireFolderFace',
      'grimoirePage',
      'grimoireLivePageOpen',
      'grimoireLivePageRect',
      'grimoireLivePageClose',
      'onGrimoireLivePageFailed',
      'onGrimoireLivePageEscape',
      'onGrimoireChanged',
      'onGrimoirePdfPicked',
      'onGrimoirePdfState',
      'grimoireCache',
      'grimoireAddPdf',
      'grimoireAddPdfCancel',
      'grimoireUnlink'
    ]) {
      expect(html).toContain(call);
    }
    // Pairing compares a number on both screens: nothing here asks for a code.
    expect(html).not.toContain('grimoirePairFinish');
    expect(html).not.toContain('g-code');
    expect(html).not.toContain('one-time-code');
    // The Kindle is reached from the main process, never from this origin.
    expect(html).toContain("connect-src 'self'");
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

  test('leaves the header to the title and puts the saved size at the foot', () => {
    const html = buildGrimoirePage();

    expect(html).not.toContain('class="g-mark"');
    expect(html).not.toContain('Your Kindle Scribe notebooks');
    expect(html).toContain('<div class="g-foot"><span class="g-cache" id="g-cache"></span></div>');
    expect(html).not.toContain('<span class="g-cache" id="g-cache"></span>\n    </div>');
  });
});

// --- The shelf after Add PDF ------------------------------------------------

// The Kindle answers a send before it imports the PDF, so the shelf has to ask again until the new
// notebook is there. These run the page's own script and shorten its waits: what is under test is
// the asking, not the clock.
function bootShelf(api, { visible = false } = {}) {
  return new JSDOM(buildGrimoirePage(), {
    runScripts: 'dangerously',
    url: 'napture://grimoire',
    beforeParse(window) {
      // (jsdom reports every page as hidden; a test that needs the page in front says so)
      if (visible) Object.defineProperty(window.document, 'hidden', { configurable: true, get: () => false });
      const later = window.setTimeout.bind(window);
      window.setTimeout = (fn, ms, ...rest) => later(fn, ms >= 3000 ? 0 : ms, ...rest);
      // (jsdom draws no frames: Live view's pane is measured on the next turn instead)
      if (!window.requestAnimationFrame) {
        window.requestAnimationFrame = (fn) => later(() => fn(Date.now()), 0);
        window.cancelAnimationFrame = (id) => window.clearTimeout(id);
      }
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
      grimoireFolderFace: () => Promise.resolve({ ok: false }),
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

// --- The shelf's folders and its live status -------------------------------

function kindleWithFolders() {
  const manifest = {
    notebooks: [{ id: 'nb1', name: 'Algebra', folder: 'School', pageCount: 3, updatedAt: 1 }],
    folders: [
      { path: 'School', icon: 'book', picture: '' },
      { path: 'Empty', icon: '', picture: '' }
    ],
    revision: 'r1',
    fetchedAt: 1000
  };
  const calls = { thumb: 0, face: 0, manifests: 0 };
  return {
    calls,
    api: {
      grimoireStatus: () => Promise.resolve({ links: [{ id: 'kindle', name: 'Kindle', online: true }] }),
      grimoireManifest: () => { calls.manifests += 1; return Promise.resolve({ ok: true, manifest }); },
      grimoireThumbnail: () => { calls.thumb += 1; return Promise.resolve({ ok: true, dataUrl: 'data:image/png;base64,AAAA' }); },
      grimoireFolderFace: () => { calls.face += 1; return Promise.resolve({ ok: true, dataUrl: 'data:image/png;base64,BBBB' }); },
      grimoireCache: () => Promise.resolve({ ok: true, cache: { pages: 12, bytes: 26100000, saved: true } }),
      grimoireAddPdf: () => Promise.resolve({ ok: false })
    }
  };
}

describe('Grimoire shelf folders and status', () => {
  test('draws empty folders and the icon the Kindle gives a folder', async () => {
    const { api, calls } = kindleWithFolders();
    const dom = bootShelf(api);
    await waitFor(() => dom.window.document.querySelector('[data-folder="School"] img'));
    const doc = dom.window.document;

    // A folder with no notebook on it is still the Kindle's folder, and it draws the icon from the
    // Kindle's folder-looks.ini, not a shape guessed here.
    expect(doc.querySelector('[data-folder="Empty"]')).not.toBeNull();
    expect(doc.querySelector('[data-folder="Empty"] img').getAttribute('src')).toBe('data:image/png;base64,BBBB');
    expect(calls.face).toBe(2);

    // The saved size is the shelf's foot, in bytes only: no page count above the grid.
    const cache = doc.getElementById('g-cache');
    expect(cache.closest('.g-foot')).not.toBeNull();
    expect(cache.textContent).toBe('Saved on this computer · 24.9 MB');

    // Refreshing the same listing redraws nothing: the same grid and image nodes, no new requests.
    const img = doc.querySelector('[data-folder="School"] img');
    const grid = doc.getElementById('g-grid');
    doc.getElementById('g-refresh').click();
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(doc.getElementById('g-grid')).toBe(grid);
    expect(doc.querySelector('[data-folder="School"] img')).toBe(img);
    expect(calls.face).toBe(2);
    expect(calls.thumb).toBe(0);
    dom.window.close();
  });

  test('reads the listing at once when the Kindle reports a change', async () => {
    const base = kindleWithFolders();
    let changed = null;
    base.api.onGrimoireChanged = (callback) => { changed = callback; };
    const dom = bootShelf(base.api);
    await waitFor(() => dom.window.document.querySelector('[data-folder="School"]'));

    const before = base.calls.manifests;
    expect(typeof changed).toBe('function');
    changed({ linkId: 'another-kindle' });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(base.calls.manifests).toBe(before);

    // The Kindle's own signed event reaches the shelf as a forced read, without waiting for the
    // five-second status poll or the twenty-second listing look.
    changed({ linkId: 'kindle' });
    await waitFor(() => base.calls.manifests > before);
    expect(base.calls.manifests).toBeGreaterThan(before);
    dom.window.close();
  });

  test('coalesces a burst of Kindle changes into one read', async () => {
    const base = kindleWithFolders();
    let changed = null;
    base.api.onGrimoireChanged = (callback) => { changed = callback; };
    const dom = bootShelf(base.api);
    await waitFor(() => dom.window.document.querySelector('[data-folder="School"]'));
    const before = base.calls.manifests;

    // Autosave can report several changes in a moment: the shelf reads once, not once per event.
    for (let i = 0; i < 5; i++) changed({ linkId: 'kindle' });
    await waitFor(() => base.calls.manifests === before + 1);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(base.calls.manifests).toBe(before + 1);

    // The rest of the burst is inside the one-second window and adds no read.
    changed({ linkId: 'kindle' });
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(base.calls.manifests).toBe(before + 1);

    // After the window, the next change is heard again.
    await new Promise((resolve) => setTimeout(resolve, 1050));
    changed({ linkId: 'kindle' });
    await waitFor(() => base.calls.manifests === before + 2);
    dom.window.close();
  });

  test('sees the Kindle wake up without a manual Refresh', async () => {
    const base = kindleWithFolders();
    let statusCalls = 0;
    const api = Object.assign({}, base.api, {
      grimoireStatus: () => {
        statusCalls += 1;
        return Promise.resolve({ links: [{ id: 'kindle', name: 'Kindle', online: statusCalls > 1 }] });
      }
    });
    const dom = bootShelf(api);
    await waitFor(() => statusCalls >= 1);
    const dot = dom.window.document.getElementById('g-dot');
    expect(dot.className).not.toContain('on');

    // The page asks on its own clock (and when the window is looked at again); the dot turns green
    // and the shelf asks for the listing again, with no click on Refresh.
    dom.window.dispatchEvent(new dom.window.Event('focus'));
    await waitFor(() => dot.className.includes('on'));
    expect(base.calls.manifests).toBeGreaterThanOrEqual(2);
    dom.window.close();
  });
});

// --- Pairing, Live view, PDF push and a pairing the Kindle dropped -----------------

const CARD = { id: '192.168.1.20:8765', kind: 'card', name: 'Study Kindle', host: '192.168.1.20', port: 8765 };
const OLD = { id: 'old:192.168.1.21', kind: 'old-kindle', name: 'Old Kindle', host: '192.168.1.21', message: 'This Kindle runs an older Grimoire. Update Grimoire on the Kindle, then pair again.' };

// A promise the test settles when it wants: what the Kindle answers, at the moment the test picks.
function later() {
  let settle = null;
  const promise = new Promise((resolve) => { settle = resolve; });
  return { promise, settle };
}

function unpairedComputer(overrides) {
  const calls = { begin: 0, reveal: 0, confirm: 0, cancel: 0, discover: 0 };
  const status = { links: [] };
  const api = Object.assign({
    grimoireStatus: () => Promise.resolve(status),
    grimoireDiscover: () => { calls.discover += 1; return Promise.resolve({ ok: true, devices: [CARD, OLD] }); },
    grimoirePairBegin: () => { calls.begin += 1; return Promise.resolve({ ok: true, numberText: '012 345', kindleName: 'Study Kindle' }); },
    grimoirePairReveal: () => { calls.reveal += 1; return Promise.resolve({ ok: true }); },
    grimoirePairConfirm: () => { calls.confirm += 1; return Promise.resolve({ ok: true, link: { id: 'kindle' } }); },
    grimoirePairCancel: () => { calls.cancel += 1; return Promise.resolve({ ok: true }); },
    grimoireManifest: () => Promise.resolve({ ok: true, manifest: { notebooks: [], folders: [], revision: 'r1', fetchedAt: 1 } }),
    grimoireThumbnail: () => Promise.resolve({ ok: false }),
    grimoireFolderFace: () => Promise.resolve({ ok: false }),
    grimoireCache: () => Promise.resolve({ ok: true, cache: null })
  }, overrides || {});
  return { api, calls, status };
}

async function findAndPair(dom) {
  const doc = dom.window.document;
  doc.getElementById('g-find').click();
  const button = await waitFor(() => doc.querySelector('[data-pair-device="192.168.1.20:8765"]'));
  button.click();
}

describe('Grimoire shelf pairing', () => {
  test('lists a Kindle with its card open to pair, and one on Grimoire 2.4 with its update text and no Pair', async () => {
    const { api } = unpairedComputer();
    const dom = bootShelf(api);
    const doc = dom.window.document;

    doc.getElementById('g-find').click();
    await waitFor(() => doc.querySelector('[data-pair-device]'));
    expect(doc.getElementById('g-body').textContent)
      .toContain('On the Kindle, open Settings > General > Pair a computer, then press Pair.');
    expect(doc.querySelectorAll('[data-pair-device]')).toHaveLength(1);
    expect(doc.querySelector('[data-pair-device]').textContent).toBe('Pair');
    const old = doc.querySelector('[data-old-kindle="old:192.168.1.21"]');
    expect(old.textContent).toBe(OLD.message);
    expect(old.closest('.g-device').querySelector('button')).toBeNull();
    dom.window.close();
  });

  test('shows the number at once, enables Confirm only once the Kindle shows it, and pairs on Confirm', async () => {
    const reveal = later();
    const confirm = later();
    const { api, calls, status } = unpairedComputer({
      grimoirePairReveal: () => { calls.reveal += 1; return reveal.promise; },
      grimoirePairConfirm: () => { calls.confirm += 1; return confirm.promise; }
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    await findAndPair(dom);

    const modal = await waitFor(() => doc.getElementById('g-pair-modal').classList.contains('open') && doc.getElementById('g-pair-modal'));
    expect(modal.getAttribute('role')).toBe('dialog');
    expect(doc.getElementById('g-pair-number').textContent).toBe('012 345');
    expect(doc.getElementById('g-pair-kindle').textContent).toBe('Pairing with Study Kindle');
    expect(modal.textContent).toContain('Does the Kindle show the same number?');
    expect(modal.querySelector('input')).toBeNull();
    const confirmButton = doc.getElementById('g-pair-confirm');
    expect(confirmButton.disabled).toBe(true);
    expect(doc.getElementById('g-pair-cancel').disabled).toBe(false);
    expect(doc.getElementById('g-pair-step').textContent).toBe('Waiting for the Kindle to show its number…');
    // Confirm does nothing before the Kindle shows its number.
    confirmButton.click();
    expect(calls.confirm).toBe(0);

    reveal.settle({ ok: true });
    await waitFor(() => !confirmButton.disabled);
    expect(doc.getElementById('g-pair-step').textContent)
      .toBe('If the numbers match, press Confirm here and on the Kindle. If they differ, press Cancel on both.');

    confirmButton.click();
    expect(calls.confirm).toBe(1);
    expect(confirmButton.disabled).toBe(true);
    expect(doc.getElementById('g-pair-step').textContent).toBe('Waiting for Confirm on the Kindle…');

    status.links = [{ id: 'kindle', name: 'Study Kindle', online: true }];
    confirm.settle({ ok: true, link: { id: 'kindle' } });
    await waitFor(() => !modal.classList.contains('open'));
    await waitFor(() => doc.getElementById('g-status').textContent === 'Study Kindle');
    expect(calls).toMatchObject({ begin: 1, reveal: 1, confirm: 1, cancel: 0 });
    dom.window.close();
  });

  test('Cancel ends the attempt at any step, and a late answer changes nothing', async () => {
    const reveal = later();
    const { api, calls } = unpairedComputer({
      grimoirePairReveal: () => { calls.reveal += 1; return reveal.promise; }
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    await findAndPair(dom);
    const modal = await waitFor(() => doc.getElementById('g-pair-modal').classList.contains('open') && doc.getElementById('g-pair-modal'));

    // Before the Kindle shows its number.
    doc.getElementById('g-pair-cancel').click();
    expect(modal.classList.contains('open')).toBe(false);
    expect(calls.cancel).toBe(1);
    reveal.settle({ ok: true });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(modal.classList.contains('open')).toBe(false);
    expect(doc.getElementById('g-pair-confirm').disabled).toBe(true);
    expect(doc.getElementById('g-pair-error').textContent).toBe('');

    // While comparing: Escape is Cancel.
    doc.querySelector('[data-pair-device]').click();
    await waitFor(() => modal.classList.contains('open') && !doc.getElementById('g-pair-confirm').disabled);
    doc.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(modal.classList.contains('open')).toBe(false);
    expect(calls.cancel).toBe(2);
    expect(calls.confirm).toBe(0);
    dom.window.close();
  });

  test('one attempt per press: Pair waits while an attempt is on screen', async () => {
    const begin = later();
    const { api, calls } = unpairedComputer({
      grimoirePairBegin: () => { calls.begin += 1; return begin.promise; }
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    await findAndPair(dom);
    const button = doc.querySelector('[data-pair-device]');
    expect(button.disabled).toBe(true);
    button.click();
    expect(calls.begin).toBe(1);
    begin.settle({ ok: true, numberText: '012 345', kindleName: 'Study Kindle' });
    await waitFor(() => doc.getElementById('g-pair-modal').classList.contains('open'));
    dom.window.close();
  });

  test("a failure closes the dialog and shows the protocol's sentence by the Pair button, without trying again", async () => {
    const { api, calls } = unpairedComputer({
      grimoirePairReveal: () => {
        calls.reveal += 1;
        return Promise.resolve({ ok: false, error: 'grimoire-pair-timeout', message: 'Pairing timed out. Open Pair a computer on the Kindle again.' });
      }
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    await findAndPair(dom);

    const error = await waitFor(() => doc.getElementById('g-pair-error').textContent && doc.getElementById('g-pair-error'));
    expect(error.textContent).toBe('Pairing timed out. Open Pair a computer on the Kindle again.');
    expect(error.getAttribute('role')).toBe('alert');
    expect(doc.getElementById('g-pair-modal').classList.contains('open')).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls).toMatchObject({ begin: 1, reveal: 1, confirm: 0 });
    // The next press is the user's, and it is taken.
    expect(doc.querySelector('[data-pair-device]').disabled).toBe(false);
    dom.window.close();
  });

  test('says why this computer will not pair without a key store that protects the key', async () => {
    const { api } = unpairedComputer({
      grimoirePairBegin: () => Promise.resolve({ ok: false, error: 'grimoire-basic-text' })
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    await findAndPair(dom);

    const error = await waitFor(() => doc.getElementById('g-pair-error').textContent && doc.getElementById('g-pair-error'));
    expect(error.textContent).toBe('The key store on this computer keeps keys without protection (basic_text), so Napture does not pair. Set up the desktop keyring, then restart Napture.');
    expect(doc.getElementById('g-pair-modal').classList.contains('open')).toBe(false);
    dom.window.close();
  });

  test('says that Kindles paired with an earlier version pair again', async () => {
    const { api, status } = unpairedComputer();
    status.repairNotice = true;
    const dom = bootShelf(api);
    const doc = dom.window.document;
    await waitFor(() => doc.getElementById('g-body').textContent.includes('earlier version'));
    expect(doc.getElementById('g-body').textContent).toContain('Kindles paired with an earlier version of Napture need to be paired again.');
    dom.window.close();
  });
});

function pairedComputer(overrides) {
  const manifest = {
    notebooks: [{ id: 'nb1', name: 'Algebra', folder: '', pageCount: 3, updatedAt: 1 }],
    folders: [],
    revision: 'r1',
    fetchedAt: 1000
  };
  const calls = { manifests: 0, discover: 0, begin: 0, reveal: 0, confirm: 0, watch: [] };
  const api = Object.assign({
    grimoireStatus: () => Promise.resolve({ links: [{ id: 'kindle', name: 'Kindle', online: true }] }),
    grimoireManifest: () => { calls.manifests += 1; return Promise.resolve({ ok: true, manifest }); },
    grimoireThumbnail: () => Promise.resolve({ ok: false }),
    grimoireFolderFace: () => Promise.resolve({ ok: false }),
    grimoireCache: () => Promise.resolve({ ok: true, cache: null }),
    grimoireLivePageRect: () => Promise.resolve({ ok: true }),
    grimoireLivePageClose: () => Promise.resolve({ ok: true }),
    grimoireWatch: (linkId, on) => { calls.watch.push([linkId, on]); return Promise.resolve({ ok: true, watching: on }); },
    grimoireDiscover: () => { calls.discover += 1; return Promise.resolve({ ok: true, devices: [CARD] }); },
    grimoirePairBegin: () => { calls.begin += 1; return Promise.resolve({ ok: true, numberText: '012 345', kindleName: 'Study Kindle' }); },
    grimoirePairReveal: () => { calls.reveal += 1; return Promise.resolve({ ok: true }); },
    grimoirePairConfirm: () => { calls.confirm += 1; return Promise.resolve({ ok: true, link: { id: 'kindle' } }); },
    grimoirePairCancel: () => Promise.resolve({ ok: true })
  }, overrides || {});
  return { api, calls, manifest };
}

describe('Grimoire shelf Live view', () => {
  test('asks to allow it on the Kindle while the Kindle asks, then says it was declined', async () => {
    let tell = null;
    let answer = null;
    const { api } = pairedComputer({
      onGrimoireLivePageState: (callback) => { tell = callback; },
      grimoireLivePageOpen: () => new Promise((resolve) => { answer = resolve; })
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    await waitFor(() => shelfNames(dom).length === 1);
    const message = doc.getElementById('g-live-msg');

    doc.getElementById('g-live-open').click();
    await waitFor(() => answer);
    tell({ state: 'waiting' });
    expect(message.hidden).toBe(false);
    expect(message.textContent.trim()).toBe('Allow on the Kindle to start watching');
    tell({ state: 'starting' });
    expect(message.textContent.trim()).toBe('Starting Live view…');

    // Not now on the Kindle: declined there, and nothing says the pairing is broken.
    answer({ ok: false, error: 'grimoire-live-declined', message: 'Live view was declined on the Kindle.' });
    await waitFor(() => message.textContent.includes('declined'));
    expect(message.textContent).toBe('Live view was declined on the Kindle.');
    expect(message.querySelector('[data-repair]')).toBeNull();
    dom.window.close();
  });

  test('says when nobody allowed it on the Kindle in time', async () => {
    const { api } = pairedComputer({
      grimoireLivePageOpen: () => Promise.resolve({ ok: false, error: 'grimoire-live-expired', message: 'Nobody answered on the Kindle. Try again and allow Live view on the Kindle.' })
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    await waitFor(() => shelfNames(dom).length === 1);

    doc.getElementById('g-live-open').click();
    const message = doc.getElementById('g-live-msg');
    await waitFor(() => message.textContent.includes('Nobody answered'));
    expect(message.textContent).toBe('Nobody answered on the Kindle. Try again and allow Live view on the Kindle.');
    dom.window.close();
  });
});

describe('Grimoire shelf PDF push', () => {
  test('says while the Kindle asks, offers Cancel, and says the PDF was not sent', async () => {
    const base = kindleWithLateImport(1000);
    let picked = null;
    let state = null;
    const send = later();
    let cancels = 0;
    const api = Object.assign({}, base.api, {
      onGrimoirePdfPicked: (callback) => { picked = callback; },
      onGrimoirePdfState: (callback) => { state = callback; },
      grimoireAddPdf: () => send.promise,
      grimoireAddPdfCancel: () => { cancels += 1; return Promise.resolve({ ok: true, cancelled: true }); }
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    await waitFor(() => shelfNames(dom).length === 1);
    const notice = doc.getElementById('g-notice');

    doc.querySelector('[data-add-pdf]').click();
    picked({ name: 'New Notebook.pdf' });
    state({ state: 'asking', name: 'New Notebook.pdf' });
    expect(notice.hidden).toBe(false);
    expect(notice.textContent).toContain('Waiting for the Kindle to accept New Notebook.pdf…');
    const cancel = doc.getElementById('g-pdf-cancel');
    expect(cancel.textContent).toBe('Cancel');
    cancel.click();
    expect(cancels).toBe(1);

    // (the page's own timer takes an error notice down again, and this test shortens it to nothing:
    // what the notice said is read as it changes)
    const said = [];
    new dom.window.MutationObserver(() => {
      if (!notice.hidden) said.push({ text: notice.textContent, className: notice.className });
    }).observe(notice, { attributes: true, childList: true, characterData: true, subtree: true });
    send.settle({ ok: false, error: 'grimoire-pdf-cancelled', message: 'The PDF was not sent.' });
    const shown = await waitFor(() => said.find((entry) => entry.text === 'The PDF was not sent.'));
    expect(shown.className).toContain('error');
    expect(doc.getElementById('g-pdf-cancel')).toBeNull();
    dom.window.close();
  });

  test('says a sent PDF appears on the shelf once the Kindle has imported it', async () => {
    const { api } = kindleWithLateImport(1000);
    const dom = bootShelf(api);
    await waitFor(() => shelfNames(dom).length === 1);
    const notice = dom.window.document.getElementById('g-notice');

    dom.window.document.querySelector('[data-add-pdf]').click();
    await waitFor(() => notice.textContent.startsWith('Sent'));
    expect(notice.textContent).toBe('Sent New Notebook.pdf. It appears on the shelf once the Kindle has imported it.');
    expect(notice.className).not.toContain('error');
    dom.window.close();
  });

  test("says in the protocol's words why the Kindle took no PDF, and sends it once", async () => {
    const base = kindleWithLateImport(1000);
    let sends = 0;
    const api = Object.assign({}, base.api, {
      grimoireAddPdf: () => { sends += 1; return Promise.resolve({ ok: false, error: 'grimoire-pdf-busy', message: 'The Kindle is busy with another PDF. Try again in a moment.' }); }
    });
    const dom = bootShelf(api);
    await waitFor(() => shelfNames(dom).length === 1);
    const notice = dom.window.document.getElementById('g-notice');
    // (the page's own timer takes an error notice down again, and this test shortens it to nothing:
    // what the notice said is read as it changes)
    const said = [];
    new dom.window.MutationObserver(() => {
      if (!notice.hidden) said.push({ text: notice.textContent, className: notice.className });
    }).observe(notice, { attributes: true, childList: true, characterData: true, subtree: true });

    dom.window.document.querySelector('[data-add-pdf]').click();
    const shown = await waitFor(() => said.find((entry) => entry.text));
    expect(shown.text).toBe('The Kindle is busy with another PDF. Try again in a moment.');
    expect(shown.className).toContain('error');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sends).toBe(1);
    dom.window.close();
  });
});

describe('Grimoire shelf events and Forget', () => {
  test('watches the Kindle it shows while the page is in front', async () => {
    const { api, calls } = pairedComputer();
    const dom = bootShelf(api, { visible: true });
    const doc = dom.window.document;
    await waitFor(() => shelfNames(dom).length === 1);
    expect(calls.watch).toEqual([['kindle', true]]);

    let hidden = true;
    Object.defineProperty(doc, 'hidden', { configurable: true, get: () => hidden });
    doc.dispatchEvent(new dom.window.Event('visibilitychange'));
    expect(calls.watch).toEqual([['kindle', true], ['', false]]);
    hidden = false;
    doc.dispatchEvent(new dom.window.Event('visibilitychange'));
    expect(calls.watch).toEqual([['kindle', true], ['', false], ['kindle', true]]);
    dom.window.close();
  });

  test('says to forget this computer on the Kindle when Forget did not reach it', async () => {
    let links = [{ id: 'kindle', name: 'Kindle', online: false }];
    const { api } = pairedComputer({
      grimoireStatus: () => Promise.resolve({ links }),
      grimoireUnlink: () => { links = []; return Promise.resolve({ ok: true, links: [], reached: false }); }
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    dom.window.confirm = () => true;
    await waitFor(() => shelfNames(dom).length === 1);

    doc.getElementById('g-unlink').click();
    const notice = doc.getElementById('g-notice');
    await waitFor(() => notice.textContent.includes('Forget this computer'));
    expect(notice.textContent).toBe('The Kindle could not be reached. Forget this computer on the Kindle too, under Settings > General > Paired computers.');
    dom.window.close();
  });
});

describe('Grimoire shelf after the Kindle drops this computer', () => {
  const UNKNOWN = 'The Kindle does not recognise this computer. It may have been forgotten on the Kindle. Pair again to reconnect.';

  test('says the Kindle does not recognise this computer and pairs it again', async () => {
    let dropped = true;
    const base = pairedComputer();
    const { api, calls } = pairedComputer({
      grimoireManifest: () => {
        calls.manifests += 1;
        // The shelf keeps its local copy, and the link says why it is stale, in the protocol's words.
        const manifest = dropped
          ? Object.assign({}, base.manifest, { stale: true, cached: true, error: 'grimoire-unknown-peer', message: UNKNOWN })
          : Object.assign({}, base.manifest, { fetchedAt: 2000 });
        return Promise.resolve({ ok: true, manifest });
      },
      grimoirePairConfirm: () => {
        calls.confirm += 1;
        dropped = false;
        return Promise.resolve({ ok: true, link: { id: 'kindle' } });
      }
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    const repair = await waitFor(() => doc.querySelector('#g-banner [data-repair]'));
    expect(doc.getElementById('g-banner').textContent).toContain(UNKNOWN);
    expect(repair.textContent).toBe('Pair again');
    // The notebooks saved on this computer stay on the shelf meanwhile.
    expect(shelfNames(dom)).toEqual(['Algebra']);

    repair.click();
    const pairButton = await waitFor(() => doc.querySelector('[data-pair-device="192.168.1.20:8765"]'));
    expect(calls.discover).toBe(1);
    expect(doc.getElementById('g-repair-cancel')).not.toBeNull();
    pairButton.click();
    const confirm = doc.getElementById('g-pair-confirm');
    await waitFor(() => doc.getElementById('g-pair-modal').classList.contains('open') && !confirm.disabled);
    confirm.click();

    await waitFor(() => shelfNames(dom).length === 1 && !doc.querySelector('#g-banner [data-repair]'));
    expect(calls.confirm).toBe(1);
    expect(doc.getElementById('g-banner').textContent).toBe('');
    dom.window.close();
  });

  test('offers to pair again from a page the Kindle refused to render', async () => {
    const { api } = pairedComputer({
      grimoirePage: () => Promise.resolve({ ok: false, error: 'grimoire-unknown-peer', message: UNKNOWN })
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    await waitFor(() => shelfNames(dom).length === 1);

    doc.querySelector('[data-notebook="nb1"]').click();
    const message = doc.getElementById('g-reader-msg');
    const repair = await waitFor(() => message.querySelector('[data-repair]'));
    expect(message.textContent).toContain(UNKNOWN);
    expect(repair.textContent).toBe('Pair again');
    dom.window.close();
  });

  test('says a Kindle on an older Grimoire needs an update, with no Pair again', async () => {
    const base = pairedComputer();
    const { api } = pairedComputer({
      grimoireManifest: () => Promise.resolve({ ok: true, manifest: Object.assign({}, base.manifest, { stale: true, cached: true, error: 'grimoire-old-kindle', message: OLD.message }) })
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    await waitFor(() => doc.getElementById('g-banner').textContent);
    expect(doc.getElementById('g-banner').textContent).toBe(OLD.message);
    expect(doc.querySelector('#g-banner [data-repair]')).toBeNull();
    expect(shelfNames(dom)).toEqual(['Algebra']);
    dom.window.close();
  });
});
