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
      'grimoireFolderFace',
      'grimoirePage',
      'grimoireLivePageOpen',
      'grimoireLivePageRect',
      'grimoireLivePageClose',
      'onGrimoireLivePageFailed',
      'onGrimoireLivePageEscape',
      'onGrimoireChanged',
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
function bootShelf(api) {
  return new JSDOM(buildGrimoirePage(), {
    runScripts: 'dangerously',
    url: 'napture://grimoire',
    beforeParse(window) {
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

// --- Grimoire 2.4: pairing, Live view, PDF push and a dropped pairing -------------

const KINDLE = { id: 'kindle', name: 'Kindle', host: '192.168.1.20', port: 8765 };

function unpairedComputer(overrides) {
  const calls = { begin: 0, finish: 0, discover: 0 };
  const api = Object.assign({
    grimoireStatus: () => Promise.resolve({ links: [] }),
    grimoireDiscover: () => { calls.discover += 1; return Promise.resolve({ ok: true, devices: [KINDLE] }); },
    grimoirePairBegin: () => { calls.begin += 1; return Promise.resolve({ ok: true, device: KINDLE }); },
    grimoirePairFinish: () => { calls.finish += 1; return Promise.resolve({ ok: true, link: { id: 'kindle' } }); },
    grimoireCache: () => Promise.resolve({ ok: true, cache: null })
  }, overrides || {});
  return { api, calls };
}

async function findAndLink(dom) {
  const doc = dom.window.document;
  doc.getElementById('g-find').click();
  const button = await waitFor(() => doc.querySelector('[data-link-device="kindle"]'));
  button.click();
}

describe('Grimoire shelf pairing with Grimoire 2.4', () => {
  test('says where the pairing card is before Link, and shows a refusal without asking again', async () => {
    const { api, calls } = unpairedComputer({
      grimoirePairBegin: () => {
        calls.begin += 1;
        return Promise.resolve({ ok: false, error: 'grimoire-pair-no-card' });
      }
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;

    doc.getElementById('g-find').click();
    await waitFor(() => doc.querySelector('[data-link-device="kindle"]'));
    expect(doc.getElementById('g-body').textContent)
      .toContain('On the Kindle, open Settings > General > Pair a computer, then press Link.');

    doc.querySelector('[data-link-device="kindle"]').click();
    const error = await waitFor(() => doc.getElementById('g-pair-error').textContent && doc.getElementById('g-pair-error'));
    expect(error.textContent).toBe('Open the pairing card on the Kindle first.');
    // Nothing is tried again by itself, and no code is asked for.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.begin).toBe(1);
    expect(doc.getElementById('g-code-modal').classList.contains('open')).toBe(false);
    dom.window.close();
  });

  test('keeps the code dialog for a wrong code and closes it when pairing locks', async () => {
    const answers = [
      { ok: false, error: 'grimoire-pair-refused' },
      { ok: false, error: 'grimoire-pair-locked' }
    ];
    const { api, calls } = unpairedComputer({
      grimoirePairFinish: () => { calls.finish += 1; return Promise.resolve(answers.shift()); }
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    await findAndLink(dom);
    const modal = await waitFor(() => doc.getElementById('g-code-modal').classList.contains('open') && doc.getElementById('g-code-modal'));

    doc.getElementById('g-code-input').value = '000000';
    doc.getElementById('g-code-submit').click();
    await waitFor(() => doc.getElementById('g-code-error').textContent);
    expect(doc.getElementById('g-code-error').textContent)
      .toBe('That code did not match. Check the code on the Kindle and try again.');
    expect(modal.classList.contains('open')).toBe(true);

    // The fifth wrong code ends the card on the Kindle: the next attempt starts from Link.
    doc.getElementById('g-code-input').value = '111111';
    doc.getElementById('g-code-submit').click();
    await waitFor(() => !modal.classList.contains('open'));
    expect(doc.getElementById('g-pair-error').textContent).toBe('Too many wrong codes. Try again in 30 seconds.');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(calls.finish).toBe(2);
    expect(calls.begin).toBe(1);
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
  const calls = { manifests: 0, discover: 0, begin: 0, finish: 0 };
  const api = Object.assign({
    grimoireStatus: () => Promise.resolve({ links: [{ id: 'kindle', name: 'Kindle', online: true }] }),
    grimoireManifest: () => { calls.manifests += 1; return Promise.resolve({ ok: true, manifest }); },
    grimoireThumbnail: () => Promise.resolve({ ok: false }),
    grimoireFolderFace: () => Promise.resolve({ ok: false }),
    grimoireCache: () => Promise.resolve({ ok: true, cache: null }),
    grimoireLivePageRect: () => Promise.resolve({ ok: true }),
    grimoireLivePageClose: () => Promise.resolve({ ok: true }),
    grimoireDiscover: () => { calls.discover += 1; return Promise.resolve({ ok: true, devices: [KINDLE] }); },
    grimoirePairBegin: () => { calls.begin += 1; return Promise.resolve({ ok: true, device: KINDLE }); },
    grimoirePairFinish: () => { calls.finish += 1; return Promise.resolve({ ok: true, link: { id: 'kindle' } }); }
  }, overrides || {});
  return { api, calls, manifest };
}

describe('Grimoire shelf Live view with Grimoire 2.4', () => {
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
    answer({ ok: false, error: 'grimoire-live-refused' });
    await waitFor(() => message.textContent.includes('declined'));
    expect(message.textContent).toBe('Live view was declined on the Kindle. This computer is still paired.');
    expect(message.querySelector('[data-repair]')).toBeNull();
    dom.window.close();
  });

  test('says when nobody allowed it on the Kindle in time', async () => {
    const { api } = pairedComputer({
      grimoireLivePageOpen: () => Promise.resolve({ ok: false, error: 'grimoire-live-timeout' })
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    await waitFor(() => shelfNames(dom).length === 1);

    doc.getElementById('g-live-open').click();
    const message = doc.getElementById('g-live-msg');
    await waitFor(() => message.textContent.includes('in time'));
    expect(message.textContent).toBe('Live view was not allowed on the Kindle in time. Try again, then choose Allow on the Kindle.');
    dom.window.close();
  });
});

describe('Grimoire shelf PDF push with Grimoire 2.4', () => {
  test('says the Kindle asks before importing a sent PDF', async () => {
    const { api } = kindleWithLateImport(1000);
    const dom = bootShelf(api);
    await waitFor(() => shelfNames(dom).length === 1);
    const notice = dom.window.document.getElementById('g-notice');

    dom.window.document.querySelector('[data-add-pdf]').click();
    await waitFor(() => notice.textContent.startsWith('Sent'));
    expect(notice.textContent).toBe('Sent New Notebook.pdf. The Kindle asks before importing it.');
    expect(notice.className).not.toContain('error');
    dom.window.close();
  });

  test('says nothing new was sent while the Kindle still asks about the last PDF', async () => {
    const base = kindleWithLateImport(1000);
    let sends = 0;
    const api = Object.assign({}, base.api, {
      grimoireAddPdf: () => { sends += 1; return Promise.resolve({ ok: false, error: 'grimoire-pdf-busy' }); }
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
    expect(shown.text).toBe('The Kindle is still asking about the last PDF. Nothing new was sent.');
    expect(shown.className).toContain('error');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(sends).toBe(1);
    dom.window.close();
  });
});

describe('Grimoire shelf after the Kindle drops this computer', () => {
  test('says the Kindle no longer knows this computer and pairs it again', async () => {
    let dropped = true;
    const base = pairedComputer();
    const { api, calls } = pairedComputer({
      grimoireManifest: () => {
        calls.manifests += 1;
        // The Kindle answers 401: the shelf keeps its local copy, and the link says why it is stale.
        const manifest = dropped
          ? Object.assign({}, base.manifest, { stale: true, cached: true, error: 'grimoire-unpaired' })
          : Object.assign({}, base.manifest, { fetchedAt: 2000 });
        return Promise.resolve({ ok: true, manifest });
      },
      grimoirePairFinish: () => {
        calls.finish += 1;
        dropped = false;
        return Promise.resolve({ ok: true, link: { id: 'kindle' } });
      }
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    const repair = await waitFor(() => doc.querySelector('#g-banner [data-repair]'));
    expect(doc.getElementById('g-banner').textContent).toContain('The Kindle no longer knows this computer. Pair it again.');
    expect(repair.textContent).toBe('Pair again');
    // The notebooks saved on this computer stay on the shelf meanwhile.
    expect(shelfNames(dom)).toEqual(['Algebra']);

    repair.click();
    const link = await waitFor(() => doc.querySelector('[data-link-device="kindle"]'));
    expect(calls.discover).toBe(1);
    expect(doc.getElementById('g-repair-cancel')).not.toBeNull();
    link.click();
    await waitFor(() => doc.getElementById('g-code-modal').classList.contains('open'));
    doc.getElementById('g-code-input').value = '123456';
    doc.getElementById('g-code-submit').click();

    await waitFor(() => shelfNames(dom).length === 1 && !doc.querySelector('#g-banner [data-repair]'));
    expect(calls.finish).toBe(1);
    expect(doc.getElementById('g-banner').textContent).toBe('');
    dom.window.close();
  });

  test('offers to pair again from a page the Kindle refused to render', async () => {
    const { api } = pairedComputer({
      grimoirePage: () => Promise.resolve({ ok: false, error: 'grimoire-unpaired' })
    });
    const dom = bootShelf(api);
    const doc = dom.window.document;
    await waitFor(() => shelfNames(dom).length === 1);

    doc.querySelector('[data-notebook="nb1"]').click();
    const message = doc.getElementById('g-reader-msg');
    const repair = await waitFor(() => message.querySelector('[data-repair]'));
    expect(message.textContent).toContain('The Kindle no longer knows this computer. Pair it again.');
    expect(repair.textContent).toBe('Pair again');
    dom.window.close();
  });
});
