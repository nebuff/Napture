// Download IPC: a path from the page is checked before the shell sees it.
const fs = require('fs');
const os = require('os');
const path = require('path');

const mockOpenSafely = jest.fn(async () => {});
jest.mock('../../napture/download-safety', () => ({
  ...jest.requireActual('../../napture/download-safety'),
  openDownloadedFileSafely: (...args) => mockOpenSafely(...args)
}));

const registerDownloadIpc = require('../../napture/main/ipc/downloads');

describe('Download IPC path checks', () => {
  let root;
  let downloadDir;
  let outsideDir;
  let prefixDir;
  let shell;
  let history;
  let handlers;
  let ipcMain;
  let deps;
  let hideOmnibarPopup;
  let popupWindow;
  let popupState;

  const event = { sender: { send: jest.fn(), startDrag: jest.fn() } };

  function writeFile(dir, name, text = 'x') {
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, name);
    fs.writeFileSync(file, text);
    return file;
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-dl-'));
    downloadDir = path.join(root, 'downloads');
    outsideDir = path.join(root, 'elsewhere');
    prefixDir = path.join(root, 'downloads-other');
    fs.mkdirSync(downloadDir, { recursive: true });

    shell = { openPath: jest.fn(async () => ''), showItemInFolder: jest.fn() };
    history = [];
    handlers = { on: new Map(), handle: new Map() };
    ipcMain = {
      on: (channel, fn) => handlers.on.set(channel, fn),
      handle: (channel, fn) => handlers.handle.set(channel, fn)
    };

    hideOmnibarPopup = jest.fn();
    popupWindow = null;
    popupState = null;

    deps = {
      ipcMain,
      app: { getPath: () => downloadDir, getFileIcon: jest.fn(async () => null) },
      fs,
      path,
      shell,
      dialog: {},
      BrowserWindow: { fromWebContents: () => null },
      getWindowFromWebContents: () => popupWindow,
      getWindowState: () => popupState,
      hideOmnibarPopup: (win) => hideOmnibarPopup(win),
      t: (key) => key,
      getSetting: (key, fallback) => (key === 'downloadPath' ? downloadDir : fallback),
      saveDownloadHistory: jest.fn(),
      broadcastDownloadUpdated: jest.fn(),
      activeDownloadItems: new Map(),
      activeMediaDownloads: new Map(),
      getDownloadHistory: () => history,
      setDownloadHistory: (next) => { history = next; }
    };

    registerDownloadIpc(deps);
    mockOpenSafely.mockClear();
    event.sender.send.mockClear();
    event.sender.startDrag.mockClear();
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  function openFile(itemData) {
    return handlers.handle.get('open-downloaded-file')(event, itemData);
  }

  function showInFolder(itemData) {
    return handlers.handle.get('show-downloaded-file-in-folder')(event, itemData);
  }

  it('opens a file inside the download folder', async () => {
    const file = writeFile(downloadDir, 'notes.pdf');

    const result = await openFile({ path: file, name: 'notes.pdf' });

    expect(result).toEqual({ ok: true });
    expect(mockOpenSafely).toHaveBeenCalledTimes(1);
    expect(mockOpenSafely.mock.calls[0][0].filePath).toBe(file);
  });

  it('refuses a path outside the download folder', async () => {
    const file = writeFile(outsideDir, 'secret.pdf');

    const result = await openFile({ path: file });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('outside the download folder');
    expect(mockOpenSafely).not.toHaveBeenCalled();
    expect(shell.openPath).not.toHaveBeenCalled();
  });

  it('refuses a sibling folder with the same prefix', async () => {
    const file = writeFile(prefixDir, 'looks-inside.pdf');

    const result = await openFile({ path: file });

    expect(result.ok).toBe(false);
    expect(mockOpenSafely).not.toHaveBeenCalled();
    expect(shell.openPath).not.toHaveBeenCalled();
  });

  it('refuses a relative path', async () => {
    const result = await openFile({ path: 'notes.pdf' });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('absolute');
    expect(mockOpenSafely).not.toHaveBeenCalled();
  });

  it('refuses a file that is not on disk', async () => {
    const result = await openFile({ path: path.join(downloadDir, 'gone.pdf') });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('not on disk');
    expect(mockOpenSafely).not.toHaveBeenCalled();
  });

  it('uses the recorded name when the download is looked up by id', async () => {
    const recorded = writeFile(downloadDir, 'recorded.pdf');
    const claimed = writeFile(outsideDir, 'claimed.pdf');
    history.push({ id: 'dl-1', name: 'recorded.pdf', path: recorded, completed: true });

    const result = await openFile({ id: 'dl-1', path: claimed });

    expect(result).toEqual({ ok: true });
    const arg = mockOpenSafely.mock.calls[0][0];
    expect(arg.filePath).toBe(recorded);
    expect(arg.fileName).toBe('recorded.pdf');
  });

  it('derives the file name and type from the real path, not the renderer fields', async () => {
    const file = writeFile(downloadDir, 'setup.exe');

    const result = await openFile({ path: file, name: 'notes.pdf', mimeType: 'application/pdf' });

    expect(result).toEqual({ ok: true });
    const arg = mockOpenSafely.mock.calls[0][0];
    expect(arg.filePath).toBe(file);
    expect(arg.fileName).toBe('setup.exe');
    expect(arg.mimeType).toBe('application/x-msdownload');
  });

  it('ignores a recorded name and renderer type that differ from the real path', async () => {
    const file = writeFile(downloadDir, 'setup.exe');
    history.push({ id: 'dl-1', name: 'notes.pdf', path: file, completed: true });

    await openFile({ id: 'dl-1', name: 'notes.pdf', mimeType: 'application/pdf' });

    const arg = mockOpenSafely.mock.calls[0][0];
    expect(arg.filePath).toBe(file);
    expect(arg.fileName).toBe('setup.exe');
    expect(arg.mimeType).toBe('application/x-msdownload');
  });

  it('refuses a path outside the download folder for show in folder', async () => {
    const file = writeFile(outsideDir, 'secret.pdf');

    const result = showInFolder({ path: file });

    expect(result.ok).toBe(false);
    expect(shell.showItemInFolder).not.toHaveBeenCalled();
    expect(shell.openPath).not.toHaveBeenCalled();
  });

  it('shows a file inside the download folder in its folder', async () => {
    const file = writeFile(downloadDir, 'notes.pdf');

    const result = showInFolder({ path: file });

    expect(result).toEqual({ ok: true });
    expect(shell.showItemInFolder).toHaveBeenCalledWith(file);
  });

  it('returns no icon for a path outside the download folder', async () => {
    const file = writeFile(outsideDir, 'secret.pdf');

    const icon = await handlers.handle.get('get-file-icon')(event, file);

    expect(icon).toBeNull();
    expect(deps.app.getFileIcon).not.toHaveBeenCalled();
  });

  describe('dragging a finished file out of Napture', () => {
    function startDrag(itemData) {
      return handlers.on.get('start-drag-download')(event, itemData);
    }

    it('starts a native drag for a file inside the download folder', () => {
      const file = writeFile(downloadDir, 'notes.pdf');

      startDrag({ path: file, name: 'notes.pdf' });

      expect(event.sender.startDrag).toHaveBeenCalledTimes(1);
      const drag = event.sender.startDrag.mock.calls[0][0];
      expect(drag.file).toBe(file);
      expect(typeof drag.icon).toBe('string');
      expect(drag.icon.endsWith('logo.png')).toBe(true);
    });

    it('refuses to drag a file outside the download folder', () => {
      const file = writeFile(outsideDir, 'secret.pdf');

      startDrag({ path: file });

      expect(event.sender.startDrag).not.toHaveBeenCalled();
      expect(event.sender.send).toHaveBeenCalled();
    });

    it('closes the downloads menu after a drag that started inside it', () => {
      const file = writeFile(downloadDir, 'notes.pdf');
      popupWindow = { isDestroyed: () => false };
      popupState = { omnibarPopupView: { webContents: event.sender } };

      startDrag({ path: file, name: 'notes.pdf' });

      expect(event.sender.startDrag).toHaveBeenCalledTimes(1);
      expect(hideOmnibarPopup).toHaveBeenCalledWith(popupWindow);
    });

    it('leaves a drag that started on a page alone', () => {
      const file = writeFile(downloadDir, 'notes.pdf');
      popupWindow = { isDestroyed: () => false };
      popupState = { omnibarPopupView: { webContents: { other: true } } };

      startDrag({ path: file, name: 'notes.pdf' });

      expect(event.sender.startDrag).toHaveBeenCalledTimes(1);
      expect(hideOmnibarPopup).not.toHaveBeenCalled();
    });
  });
});
