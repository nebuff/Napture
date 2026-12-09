// The Grimoire IPC module, run with a stand-in ipcMain: what each channel answers and what reaches
// the link engine, without the app running.
const fs = require('fs');
const path = require('path');
const registerGrimoireIpc = require('../../napture/main/ipc/grimoire');

const ROOT = path.resolve(__dirname, '../..');

function harness() {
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
  registerGrimoireIpc({ ipcMain, link, live, getMainWindow: () => null, dialog: {} });
  return { handlers, link, live };
}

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
