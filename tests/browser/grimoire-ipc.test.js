// The Grimoire IPC module, run with a stand-in ipcMain: what each channel answers and what reaches
// the link engine, without the app running.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const registerGrimoireIpc = require('../../napture/main/ipc/grimoire');

const ROOT = path.resolve(__dirname, '../..');
// Where the settings window's page is written (in a folder with a space in its name).
const SETTINGS_FILE = path.join(os.tmpdir(), 'Napture Test Data', 'settings.html');

function harness({ win = null } = {}) {
  const handlers = new Map();
  const ipcMain = { handle: (channel, fn) => handlers.set(channel, fn) };
  const link = {
    getStatus: jest.fn(() => ({ links: [] })),
    discover: jest.fn(async () => ({ devices: [] })),
    beginPairing: jest.fn(async () => ({ device: { id: 'kindle' } })),
    finishPairing: jest.fn(async () => ({ link: { id: 'kindle' } })),
    unlink: jest.fn(async () => ({ links: [] })),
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

// The grimoire page, as the main process sees a message from it.
function pageEvent(id = 1) {
  return {
    senderFrame: { url: 'napture://grimoire', parent: null },
    sender: { id, send: jest.fn(), once: jest.fn(), isDestroyed: () => false }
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
});

describe('Grimoire IPC answers for Grimoire 2.4', () => {
  test.each([
    ['grimoire-unpaired', 'grimoire-unpaired'],
    ['grimoire-link-off', 'grimoire-link-off'],
    ['grimoire-live-refused', 'grimoire-live-refused'],
    ['grimoire-live-timeout', 'grimoire-live-timeout'],
    ['grimoire-pair-no-card: Open the pairing card on the Kindle first.', 'grimoire-pair-no-card'],
    ['grimoire-pair-locked: Too many wrong codes. Try again in 30 seconds.', 'grimoire-pair-locked'],
    ['grimoire-pair-refused: wrong code', 'grimoire-pair-refused'],
    ['grimoire-pdf-busy: another PDF is waiting on the Kindle', 'grimoire-pdf-busy'],
    ['grimoire-rejected: watch only', 'grimoire-rejected']
  ])('passes %s to the page as %s', async (thrown, code) => {
    const { handlers, link } = harness();
    link.getManifest.mockRejectedValueOnce(new Error(thrown));

    const res = await handlers.get('grimoire:manifest')(pageEvent(), { linkId: 'kindle' });

    expect(res).toEqual({ ok: false, error: code });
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
  });

  test('stops asking the Kindle when Live view is left while it asks', async () => {
    const win = { id: 1, isDestroyed: () => false };
    const { handlers, link, live } = harness({ win });
    const event = pageEvent(5);
    let stillWanted = null;
    link.livePage.mockImplementation(async (id, { onState, cancelled }) => {
      onState('waiting');
      // The page goes back to the shelf while the Kindle is still asking.
      await handlers.get('grimoire:live-page-close')(event, 'kindle');
      stillWanted = !cancelled();
      onState('waiting');
      return null;
    });

    const res = await handlers.get('grimoire:live-page-open')(event, { linkId: 'kindle', rect: {} });

    expect(stillWanted).toBe(false);
    expect(res).toEqual({ ok: true, started: false });
    expect(live.open).not.toHaveBeenCalled();
    // Nothing more is said to a page that has left.
    expect(event.sender.send.mock.calls).toEqual([['grimoire:live-page-state', { state: 'waiting' }]]);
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
