// The Grimoire IPC module, run with a stand-in ipcMain: what each channel answers and what reaches
// the link engine, without the app running.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const registerGrimoireIpc = require('../../napture/main/ipc/grimoire');
const core = require('../../napture/grimoire-link-core');

const ROOT = path.resolve(__dirname, '../..');
// Where the settings window's page is written (in a folder with a space in its name).
const SETTINGS_FILE = path.join(os.tmpdir(), 'Napture Test Data', 'settings.html');

function harness({ win = null } = {}) {
  const handlers = new Map();
  const ipcMain = { handle: (channel, fn) => handlers.set(channel, fn) };
  const link = {
    getStatus: jest.fn(() => ({ links: [] })),
    discover: jest.fn(async () => ({ devices: [] })),
    pairBegin: jest.fn(async () => ({ numberText: '012 345', kindleName: 'Study Kindle' })),
    pairReveal: jest.fn(async () => ({})),
    pairConfirm: jest.fn(async () => ({ link: { id: 'kindle' } })),
    pairCancel: jest.fn(() => ({})),
    unlink: jest.fn(async () => ({ links: [], reached: true })),
    watch: jest.fn(() => ({ watching: true })),
    getManifest: jest.fn(async () => ({ notebooks: [] })),
    getThumbnail: jest.fn(async () => ({ dataUrl: 'data:image/png;base64,AAAA' })),
    getFolderFace: jest.fn(async () => ({ dataUrl: 'data:image/png;base64,AAAA' })),
    getPage: jest.fn(async () => ({ dataUrl: 'data:image/png;base64,AAAA' })),
    livePage: jest.fn(async () => ({ origin: 'http://127.0.0.1:8765', path: '/live', cookie: { name: 'n', value: 'v' } })),
    stopLive: jest.fn(),
    getCacheStatus: jest.fn(async () => ({ pages: 0 })),
    sendPdf: jest.fn(async () => ({ name: 'a.pdf', size: 10 }))
  };
  const live = { open: jest.fn(async () => {}), place: jest.fn(), close: jest.fn() };
  const dialog = { showOpenDialog: jest.fn(async () => ({ canceled: true })) };
  registerGrimoireIpc({ ipcMain, link, live, getMainWindow: () => win, dialog, settingsFile: SETTINGS_FILE });
  return { handlers, link, live, dialog };
}

// The grimoire page, as the main process sees a message from it. `gone()` is the page going away.
function pageEvent(id = 1) {
  const listeners = [];
  return {
    senderFrame: { url: 'napture://grimoire', parent: null },
    sender: {
      id,
      send: jest.fn(),
      once: jest.fn((name, fn) => { if (name === 'destroyed') listeners.push(fn); }),
      isDestroyed: () => false
    },
    gone: () => listeners.splice(0).forEach((fn) => fn())
  };
}

beforeEach(() => {
  // (describeError logs every failure for the terminal)
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  console.warn.mockRestore();
});

describe('Grimoire IPC', () => {
  test('serves no screen capture', () => {
    const { handlers } = harness();

    // Grimoire 2.4 shows the screen only through Live view: there is no channel for a still picture.
    expect(handlers.size).toBeGreaterThan(0);
    expect(handlers.has('grimoire:screen')).toBe(false);
  });

  test.each(['napture/preload.js', 'napture/tab-preload.js'])('%s offers no screen capture', (file) => {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');

    expect(source).toContain('grimoireLivePageOpen');
    expect(source).not.toContain('grimoireScreen');
    expect(source).not.toContain('grimoire:screen');
  });

  test.each(['napture/preload.js', 'napture/tab-preload.js'])('%s offers the number pairing, and no code', (file) => {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');

    for (const channel of ['grimoire:pair-begin', 'grimoire:pair-reveal', 'grimoire:pair-confirm', 'grimoire:pair-cancel',
      'grimoire:watch', 'grimoire:add-pdf-cancel', 'grimoire:add-pdf-state', 'grimoire:add-pdf-picked']) {
      expect(source).toContain("'" + channel + "'");
    }
    expect(source).not.toContain('grimoirePairFinish');
    expect(source).not.toContain('grimoire:pair-finish');
  });

  test('has a handler for every channel the preloads invoke, and no other', () => {
    const { handlers } = harness();
    for (const file of ['napture/preload.js', 'napture/tab-preload.js']) {
      const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
      const invoked = new Set(Array.from(source.matchAll(/ipcRenderer\.invoke\('(grimoire:[a-z-]+)'/g), (m) => m[1]));
      invoked.add('grimoire:open-shelf');
      for (const channel of invoked) expect([channel, handlers.has(channel)]).toEqual([channel, true]);
      expect(Array.from(handlers.keys()).filter((channel) => !invoked.has(channel))).toEqual([]);
    }
  });
});

describe('Grimoire IPC answers', () => {
  test.each([
    ['unknown-peer'],
    ['old-kindle'],
    ['newer-kindle'],
    ['off'],
    ['pair-wait'],
    ['pair-busy'],
    ['pdf-declined'],
    ['live-expired']
  ])('passes the protocol failure %s to the page with its own sentence', async (code) => {
    const { handlers, link } = harness();
    const err = new core.LinkError(code, 'detail for the log');
    link.getManifest.mockRejectedValueOnce(err);

    const res = await handlers.get('grimoire:manifest')(pageEvent(), { linkId: 'kindle' });

    expect(res).toEqual({ ok: false, error: 'grimoire-' + code, message: err.message });
    expect(res.message).not.toContain('detail');
  });

  test.each([
    ['grimoire-no-keystore', 'grimoire-no-keystore'],
    ['grimoire-basic-text', 'grimoire-basic-text'],
    ['grimoire-key-unreadable', 'grimoire-key-unreadable'],
    ['grimoire-locked', 'grimoire-locked'],
    ['grimoire-not-linked', 'grimoire-not-linked'],
    ['grimoire-device-missing', 'grimoire-device-missing'],
    ['grimoire-pair-none', 'grimoire-pair-none'],
    ['grimoire-page-missing', 'grimoire-page-missing'],
    ['grimoire-pdf-too-big', 'grimoire-pdf-too-big'],
    ['grimoire-pdf-empty', 'grimoire-pdf-missing'],
    ['grimoire-no-window', 'grimoire-offline']
  ])("passes Napture's own %s to the page as %s", async (thrown, code) => {
    const { handlers, link } = harness();
    link.getManifest.mockRejectedValueOnce(new Error(thrown));

    const res = await handlers.get('grimoire:manifest')(pageEvent(), { linkId: 'kindle' });

    expect(res).toEqual({ ok: false, error: code });
  });

  test('pairs for the page that pressed Pair, and its attempt ends when the page goes', async () => {
    const { handlers, link } = harness();
    const event = pageEvent(3);

    expect(await handlers.get('grimoire:pair-begin')(event, '192.168.1.30:8765'))
      .toEqual({ ok: true, numberText: '012 345', kindleName: 'Study Kindle' });
    expect(link.pairBegin).toHaveBeenCalledWith('192.168.1.30:8765', { owner: 3 });
    expect(await handlers.get('grimoire:pair-reveal')(event)).toEqual({ ok: true });
    expect(link.pairReveal).toHaveBeenCalledWith({ owner: 3 });
    expect(await handlers.get('grimoire:pair-confirm')(event)).toEqual({ ok: true, link: { id: 'kindle' } });
    expect(link.pairConfirm).toHaveBeenCalledWith({ owner: 3 });
    expect(await handlers.get('grimoire:pair-cancel')(event)).toEqual({ ok: true });
    expect(link.pairCancel).toHaveBeenCalledWith({ owner: 3 });

    event.gone();
    expect(link.pairCancel).toHaveBeenCalledTimes(2);
    expect(link.pairCancel).toHaveBeenLastCalledWith({ owner: 3 });
  });

  test('watches the Kindle the page shows, and stops when the page goes', async () => {
    const { handlers, link } = harness();
    const event = pageEvent(6);

    expect(await handlers.get('grimoire:watch')(event, { linkId: 'kindle', on: true })).toEqual({ ok: true, watching: true });
    expect(link.watch).toHaveBeenCalledWith('kindle', true, 6);
    // Only `true` turns it on.
    await handlers.get('grimoire:watch')(event, { linkId: 'kindle', on: 'yes' });
    expect(link.watch).toHaveBeenLastCalledWith('kindle', false, 6);
    event.gone();
    expect(link.watch).toHaveBeenLastCalledWith('', false, 6);
  });

  test('tells the page whether Forget reached the Kindle', async () => {
    const { handlers, link } = harness();
    link.unlink.mockResolvedValueOnce({ links: [], reached: false });

    expect(await handlers.get('grimoire:unlink')(pageEvent(), 'kindle')).toEqual({ ok: true, links: [], reached: false });
    expect(link.unlink).toHaveBeenCalledWith('kindle');
  });

  test.each([
    ['grimoire:manifest', { linkId: 42 }],
    ['grimoire:manifest', ['kindle']],
    ['grimoire:manifest', 'kindle'],
    ['grimoire:thumbnail', { linkId: 'kindle', notebookId: 'n'.repeat(129) }],
    ['grimoire:folder-face', { linkId: 'kindle', path: { toString: () => 'Art' } }],
    ['grimoire:page', { linkId: 'kindle', notebookId: 'nb1', page: 0 }],
    ['grimoire:page', { linkId: 'kindle', notebookId: 'nb1', page: 1.5 }],
    ['grimoire:page', { linkId: 'kindle', notebookId: 'nb1', page: '2' }],
    ['grimoire:page', { linkId: 'kindle', notebookId: 'nb1', page: 1, layer: 'all' }],
    ['grimoire:pair-begin', 'x'.repeat(65)],
    ['grimoire:pair-begin', { id: 'kindle' }],
    ['grimoire:unlink', { linkId: 'kindle' }],
    ['grimoire:watch', { linkId: ['kindle'], on: true }],
    ['grimoire:cache', 7],
    ['grimoire:add-pdf', 7]
  ])('refuses %s with %j before it reaches the link', async (channel, payload) => {
    const win = { id: 1, isDestroyed: () => false };
    const { handlers, link, dialog } = harness({ win });

    expect(await handlers.get(channel)(pageEvent(), payload)).toEqual({ ok: false, error: 'grimoire-bad-request' });
    for (const fn of Object.values(link).concat([dialog.showOpenDialog])) expect(fn).not.toHaveBeenCalled();
  });

  test('reads a page with its layer', async () => {
    const { handlers, link } = harness();

    await handlers.get('grimoire:page')(pageEvent(), { linkId: 'kindle', notebookId: 'nb1', page: 2, layer: 'paper' });
    expect(link.getPage).toHaveBeenCalledWith('kindle', 'nb1', 2, 'paper');
  });

  test('says while the Kindle asks about a PDF, and Cancel withdraws the offer', async () => {
    const win = { id: 1, isDestroyed: () => false };
    const { handlers, link, dialog } = harness({ win });
    dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/plan.pdf'] });
    const event = pageEvent(8);
    let signal = null;
    link.sendPdf.mockImplementation(async (id, file, options) => {
      signal = options.signal;
      options.onState('asking');
      await handlers.get('grimoire:add-pdf-cancel')(event);
      throw new core.LinkError('pdf-cancelled');
    });

    const res = await handlers.get('grimoire:add-pdf')(event, 'kindle');

    expect(link.sendPdf).toHaveBeenCalledWith('kindle', '/tmp/plan.pdf', expect.any(Object));
    expect(signal.aborted).toBe(true);
    expect(res).toEqual({ ok: false, error: 'grimoire-pdf-cancelled', message: 'The PDF was not sent.' });
    expect(event.sender.send.mock.calls).toEqual([
      ['grimoire:add-pdf-picked', { name: 'plan.pdf' }],
      ['grimoire:add-pdf-state', { state: 'asking', name: 'plan.pdf' }]
    ]);
    // Nothing is left to cancel afterwards.
    expect(await handlers.get('grimoire:add-pdf-cancel')(event)).toEqual({ ok: true, cancelled: false });
  });

  test('a page that goes while the Kindle asks about its PDF withdraws the offer', async () => {
    const win = { id: 1, isDestroyed: () => false };
    const { handlers, link, dialog } = harness({ win });
    dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ['/tmp/plan.pdf'] });
    const event = pageEvent(9);
    let signal = null;
    link.sendPdf.mockImplementation(async (id, file, options) => {
      signal = options.signal;
      event.gone();
      return { name: 'plan.pdf', size: 10 };
    });

    await handlers.get('grimoire:add-pdf')(event, 'kindle');
    expect(signal.aborted).toBe(true);
  });

  test('tells the page while the Kindle asks and while the streams start', async () => {
    const win = { id: 1, isDestroyed: () => false };
    const { handlers, link, live } = harness({ win });
    link.livePage.mockImplementation(async (id, { onState }) => {
      onState('waiting');
      onState('starting');
      return { origin: 'http://127.0.0.1:8765', path: '/live', cookie: { name: 'n', value: 'v' } };
    });
    const event = pageEvent(4);

    const res = await handlers.get('grimoire:live-page-open')(event, { linkId: 'kindle', rect: { x: 0, y: 0, width: 10, height: 10 } });

    expect(res).toEqual({ ok: true, started: true });
    expect(event.sender.send.mock.calls).toEqual([
      ['grimoire:live-page-state', { state: 'waiting' }],
      ['grimoire:live-page-state', { state: 'starting' }]
    ]);
    expect(live.open).toHaveBeenCalledTimes(1);
    expect(live.open.mock.calls[0][0]).toMatchObject({ win, owner: event.sender, origin: 'http://127.0.0.1:8765', path: '/live', cookie: { name: 'n', value: 'v' } });
  });

  test('stops asking the Kindle when Live view is left while it asks', async () => {
    const win = { id: 1, isDestroyed: () => false };
    const { handlers, link, live } = harness({ win });
    const event = pageEvent(5);
    let aborted = null;
    link.livePage.mockImplementation(async (id, { onState, signal }) => {
      onState('waiting');
      // The page goes back to the shelf while the Kindle is still asking.
      await handlers.get('grimoire:live-page-close')(event, 'kindle');
      aborted = signal.aborted;
      onState('waiting');
      return null;
    });

    const res = await handlers.get('grimoire:live-page-open')(event, { linkId: 'kindle', rect: {} });

    expect(aborted).toBe(true);
    expect(res).toEqual({ ok: true, started: false });
    expect(live.open).not.toHaveBeenCalled();
    expect(link.stopLive).toHaveBeenCalledWith('kindle');
    // Nothing more is said to a page that has left.
    expect(event.sender.send.mock.calls).toEqual([['grimoire:live-page-state', { state: 'waiting' }]]);
  });

  test('a Live view allowed just as it was left gives its token back at once', async () => {
    const win = { id: 1, isDestroyed: () => false };
    const { handlers, link, live } = harness({ win });
    const event = pageEvent(6);
    link.livePage.mockImplementation(async () => {
      await handlers.get('grimoire:live-page-close')(event, '');
      return { origin: 'http://127.0.0.1:8765', path: '/live', cookie: { name: 'n', value: 'v' } };
    });

    const res = await handlers.get('grimoire:live-page-open')(event, { linkId: 'kindle', rect: {} });

    expect(res).toEqual({ ok: true, started: false });
    expect(live.open).not.toHaveBeenCalled();
    expect(link.stopLive).toHaveBeenCalledWith('kindle');
  });
});

describe('Grimoire IPC senders', () => {
  const sender = { id: 9, send: jest.fn(), once: jest.fn(), isDestroyed: () => false };
  const from = (url, parent = null) => ({ senderFrame: url === null ? null : { url, parent }, sender });

  test.each([
    ['a web page', from('https://example.com/')],
    ['a frame inside the grimoire page', from('napture://grimoire', { url: 'napture://grimoire' })],
    ['a frame that is gone', from(null)],
    ['a local file', from('file:///tmp/notes.html')],
    ['an ne:// site', from('ne://example')],
    ['a frame whose address cannot be read', { senderFrame: { get url() { throw new Error('disposed'); }, parent: null }, sender }]
  ])('refuses every channel from %s', async (name, event) => {
    const win = { id: 1, isDestroyed: () => false, webContents: { send: jest.fn() }, focus: jest.fn() };
    const { handlers, link, live, dialog } = harness({ win });

    for (const [channel, handler] of handlers) {
      const res = await handler(event, { linkId: 'kindle', rect: {} });
      expect([channel, res]).toEqual([channel, { ok: false, error: 'grimoire-forbidden' }]);
    }
    for (const fn of Object.values(link).concat(Object.values(live), [dialog.showOpenDialog, win.webContents.send])) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  test.each([
    ['the grimoire page', from('napture://grimoire')],
    ['the settings page in a tab', from('napture://settings')],
    ['the settings page on ne://', from('ne://settings')],
    ["the settings window's file", from(pathToFileURL(SETTINGS_FILE).href + '#grimoire')]
  ])('answers %s', async (name, event) => {
    const { handlers, link } = harness();

    expect(await handlers.get('grimoire:status')(event)).toEqual({ links: [] });
    expect(await handlers.get('grimoire:manifest')(event, { linkId: 'kindle' })).toEqual({ ok: true, manifest: { notebooks: [] } });
    expect(link.getStatus).toHaveBeenCalledTimes(1);
    expect(link.getManifest).toHaveBeenCalledTimes(1);
  });
});
