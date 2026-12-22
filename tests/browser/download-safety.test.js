const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  classifyDownload,
  fileNameFromPath,
  mimeTypeFromFileName,
  openDownloadedFileSafely,
  warningOptions
} = require('../../napture/download-safety');
const registerDownloadIpc = require('../../napture/main/ipc/downloads');
const registerOmnibarPopupIpc = require('../../napture/main/ipc/omnibar-popup');

describe('download danger classification', () => {
  it('marks executables and installers as risky', () => {
    for (const name of [
      'setup.exe', 'SETUP.EXE', 'app.msi', 'bundle.msixbundle', 'package.deb', 'package.rpm',
      'Disk.dmg', 'Install.pkg', 'game.apk', 'tool.AppImage', 'library.dll', 'shortcut.lnk',
      'tool.jar', 'run.bin'
    ]) {
      expect(classifyDownload(name)).toMatchObject({ risky: true });
    }
    expect(classifyDownload('app.msi').category).toBe('installer');
    expect(classifyDownload('setup.exe').category).toBe('executable');
  });

  it('marks scripts as risky', () => {
    for (const name of [
      'install.sh', 'build.bat', 'run.cmd', 'task.ps1', 'macro.vbs', 'payload.js', 'start.command',
      'script.vbe', 'script.vb', 'macro.vba', 'script.wsf', 'script.wsh', 'script.ws',
      'script.wsc', 'script.sct'
    ]) {
      expect(classifyDownload(name)).toMatchObject({ risky: true, category: 'script' });
    }
  });

  it('marks snap-ins, help files and Java launch files as risky', () => {
    for (const name of ['console.msc', 'guide.chm', 'launch.jnlp']) {
      expect(classifyDownload(name)).toMatchObject({ risky: true });
    }
  });

  it('marks archives as risky', () => {
    for (const name of ['photos.zip', 'backup.rar', 'bundle.7z', 'image.tar', 'image.tar.gz', 'disk.iso']) {
      expect(classifyDownload(name)).toMatchObject({ risky: true });
    }
    expect(classifyDownload('image.tar.gz').category).toBe('archive');
  });

  it('looks at the last extension, so a double name is still risky', () => {
    expect(classifyDownload('holiday.jpg.exe')).toMatchObject({ risky: true, extension: 'exe' });
    expect(classifyDownload('report.pdf.sh')).toMatchObject({ risky: true, extension: 'sh' });
    expect(classifyDownload('invoice.exe ')).toMatchObject({ risky: true, extension: 'exe' });
    expect(classifyDownload('invoice.exe...')).toMatchObject({ risky: true, extension: 'exe' });
  });

  it('keeps ordinary files on one-click open', () => {
    for (const name of ['notes.pdf', 'photo.png', 'song.mp3', 'video.mp4', 'sheet.xlsx', 'page.html', 'data.json', 'README']) {
      expect(classifyDownload(name)).toMatchObject({ risky: false, category: null });
    }
  });

  it('uses an executable type from the server when the name has no extension', () => {
    expect(classifyDownload('blob', 'application/x-msdownload')).toMatchObject({ risky: true, category: 'executable' });
    expect(classifyDownload('bundle', 'application/zip')).toMatchObject({ risky: true, category: 'archive' });
    expect(classifyDownload('notes.pdf', 'text/html')).toMatchObject({ risky: false });
  });

  it('derives the file name and type from the real path', () => {
    expect(fileNameFromPath('/home/user/Downloads/setup.exe')).toBe('setup.exe');
    expect(fileNameFromPath('C:\\Users\\test\\Downloads\\tool.msc')).toBe('tool.msc');
    expect(mimeTypeFromFileName('setup.exe')).toBe('application/x-msdownload');
    expect(mimeTypeFromFileName('console.msc')).toBe('application/x-msc');
    expect(mimeTypeFromFileName('guide.chm')).toBe('application/vnd.ms-htmlhelp');
    expect(mimeTypeFromFileName('launch.jnlp')).toBe('application/x-java-jnlp-file');
    expect(mimeTypeFromFileName('notes.pdf')).toBe('');
  });

  it('builds a warning that defaults to Cancel', () => {
    const options = warningOptions('setup.exe', 'installer');
    expect(options.message).toBe('This file could be dangerous');
    expect(options.detail).toContain('setup.exe');
    expect(options.buttons).toEqual(['Open anyway', 'Cancel']);
    expect(options.defaultId).toBe(1);
    expect(options.cancelId).toBe(1);
  });
});

describe('opening a downloaded file', () => {
  function harness(dialogResult = { response: 1 }) {
    return {
      shell: { openPath: jest.fn(async () => '') },
      dialog: { showMessageBox: jest.fn(async () => dialogResult) }
    };
  }

  it('opens a normal file right away without a dialog', async () => {
    const { shell, dialog } = harness();

    await openDownloadedFileSafely({ filePath: '/tmp/notes.pdf', fileName: 'notes.pdf', shell, dialog });

    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    expect(shell.openPath).toHaveBeenCalledWith('/tmp/notes.pdf');
  });

  it('does not open a risky file when the user cancels', async () => {
    const { shell, dialog } = harness({ response: 1 });

    const result = await openDownloadedFileSafely({
      filePath: '/tmp/setup.exe', fileName: 'setup.exe', shell, dialog
    });

    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
    expect(dialog.showMessageBox.mock.calls[0][0].message).toBe('This file could be dangerous');
    expect(shell.openPath).not.toHaveBeenCalled();
    expect(result).toMatchObject({ opened: false, risky: true, cancelled: true });
  });

  it('opens a risky file only after an explicit confirm', async () => {
    const { shell, dialog } = harness({ response: 0 });

    const result = await openDownloadedFileSafely({
      filePath: '/tmp/setup.exe', fileName: 'setup.exe', shell, dialog
    });

    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
    expect(shell.openPath).toHaveBeenCalledWith('/tmp/setup.exe');
    expect(result).toMatchObject({ opened: true, risky: true });
  });

  it('keeps a risky file closed when no dialog is available', async () => {
    const { shell } = harness();

    const result = await openDownloadedFileSafely({ filePath: '/tmp/setup.exe', fileName: 'setup.exe', shell });

    expect(shell.openPath).not.toHaveBeenCalled();
    expect(result.opened).toBe(false);
  });

  it('ignores a renderer file name and type that hide the real file', async () => {
    const { shell, dialog } = harness({ response: 1 });

    const result = await openDownloadedFileSafely({
      filePath: '/tmp/setup.exe',
      fileName: 'notes.pdf',
      mimeType: 'application/pdf',
      shell,
      dialog
    });

    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
    expect(dialog.showMessageBox.mock.calls[0][0].detail).toContain('setup.exe');
    expect(shell.openPath).not.toHaveBeenCalled();
    expect(result).toMatchObject({ opened: false, risky: true, cancelled: true });
  });

  it('warns for a newly listed extension even when the renderer claims a safe type', async () => {
    for (const name of ['console.msc', 'guide.chm', 'launch.jnlp', 'script.ws', 'script.sct']) {
      const { shell, dialog } = harness({ response: 1 });

      const result = await openDownloadedFileSafely({
        filePath: `/tmp/${name}`,
        fileName: 'notes.pdf',
        mimeType: 'text/plain',
        shell,
        dialog
      });

      expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
      expect(shell.openPath).not.toHaveBeenCalled();
      expect(result).toMatchObject({ opened: false, risky: true });
    }
  });

  it('opens a normal real path even when the renderer claims a risky type', async () => {
    const { shell, dialog } = harness();

    await openDownloadedFileSafely({
      filePath: '/tmp/notes.pdf',
      fileName: 'setup.exe',
      mimeType: 'application/x-msdownload',
      shell,
      dialog
    });

    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    expect(shell.openPath).toHaveBeenCalledWith('/tmp/notes.pdf');
  });

  it('attaches the dialog to the window', async () => {
    const { shell, dialog } = harness({ response: 1 });
    const parent = { id: 1 };

    await openDownloadedFileSafely({ filePath: '/tmp/setup.exe', fileName: 'setup.exe', shell, dialog, parent });

    expect(dialog.showMessageBox).toHaveBeenCalledWith(parent, expect.any(Object));
  });
});

describe('download IPC uses the danger check', () => {
  function createDownloadHarness(dialogResult) {
    const handlers = new Map();
    const listeners = new Map();
    const shell = { openPath: jest.fn(async () => ''), showItemInFolder: jest.fn() };
    const dialog = { showMessageBox: jest.fn(async () => dialogResult) };
    registerDownloadIpc({
      ipcMain: {
        on: (name, fn) => listeners.set(name, fn),
        handle: (name, fn) => handlers.set(name, fn)
      },
      app: { getPath: () => os.tmpdir() },
      fs,
      path,
      shell,
      dialog,
      BrowserWindow: { fromWebContents: () => null },
      t: (key) => key,
      getSetting: (key, fallback) => fallback,
      saveDownloadHistory: jest.fn(),
      broadcastDownloadUpdated: jest.fn(),
      activeDownloadItems: new Map(),
      activeMediaDownloads: new Map(),
      getDownloadHistory: () => [],
      setDownloadHistory: jest.fn()
    });
    return { handlers, listeners, shell, dialog };
  }

  let tempDir;
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-dl-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('warns before opening an executable from the downloads list', async () => {
    const filePath = path.join(tempDir, 'setup.exe');
    fs.writeFileSync(filePath, 'MZ');
    const { handlers, shell, dialog } = createDownloadHarness({ response: 1 });

    await handlers.get('open-downloaded-file')({ sender: {} }, { path: filePath, name: 'setup.exe' });

    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
    expect(shell.openPath).not.toHaveBeenCalled();
  });

  it('opens an executable after the user confirms', async () => {
    const filePath = path.join(tempDir, 'setup.exe');
    fs.writeFileSync(filePath, 'MZ');
    const { handlers, shell } = createDownloadHarness({ response: 0 });

    await handlers.get('open-downloaded-file')({ sender: {} }, { path: filePath, name: 'setup.exe' });

    expect(shell.openPath).toHaveBeenCalledWith(filePath);
  });

  it('still opens a normal file on one click', async () => {
    const filePath = path.join(tempDir, 'notes.pdf');
    fs.writeFileSync(filePath, '%PDF');
    const { handlers, shell, dialog } = createDownloadHarness({ response: 1 });

    await handlers.get('open-downloaded-file')({ sender: {} }, { path: filePath, name: 'notes.pdf' });

    expect(dialog.showMessageBox).not.toHaveBeenCalled();
    expect(shell.openPath).toHaveBeenCalledWith(filePath);
  });

  it('warns when the renderer hides an executable behind a safe name and type', async () => {
    const filePath = path.join(tempDir, 'setup.exe');
    fs.writeFileSync(filePath, 'MZ');
    const { handlers, shell, dialog } = createDownloadHarness({ response: 1 });

    await handlers.get('open-downloaded-file')(
      { sender: {} },
      { path: filePath, name: 'notes.pdf', mimeType: 'application/pdf' }
    );

    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
    expect(dialog.showMessageBox.mock.calls[0][0].detail).toContain('setup.exe');
    expect(shell.openPath).not.toHaveBeenCalled();
  });
});

describe('omnibar download popup uses the danger check', () => {
  function createOmnibarHarness(dialogResult) {
    const listeners = new Map();
    const shell = { openPath: jest.fn(async () => '') };
    const dialog = { showMessageBox: jest.fn(async () => dialogResult) };
    const win = { isDestroyed: () => false, webContents: { send: jest.fn() } };
    const sender = { isDestroyed: () => false, send: jest.fn() };
    const state = { omnibarPopupView: { webContents: sender } };
    registerOmnibarPopupIpc({
      ipcMain: { on: (name, fn) => listeners.set(name, fn) },
      app: { getPath: () => tempDir },
      fs,
      path,
      shell,
      dialog,
      nativeTheme: { shouldUseDarkColors: true },
      BrowserWindow: { getFocusedWindow: () => null },
      browserWindows: [],
      getWindowFromWebContents: () => win,
      getWindowState: () => state,
      getSetting: (key, fallback) => (key === 'downloadPath' ? tempDir : fallback),
      getDownloadHistory: () => [],
      activeDownloadItems: new Map(),
      showOmnibarPopup: jest.fn(),
      activeWidgetPopupPosition: jest.fn(),
      hideOmnibarPopup: jest.fn(),
      dismissPagePopups: jest.fn(),
      resolveStoredThemeColor: () => null,
      sitePalette: { buildSitePalette: () => null },
      setDownloadHistory: jest.fn(),
      saveDownloadHistory: jest.fn(),
      clearAllHistory: jest.fn()
    });
    return { listeners, shell, dialog, sender };
  }

  let tempDir;
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-omni-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('does not open a risky download when the warning is cancelled', async () => {
    const filePath = path.join(tempDir, 'setup.exe');
    fs.writeFileSync(filePath, 'MZ');
    const { listeners, shell, dialog, sender } = createOmnibarHarness({ response: 1 });

    await listeners.get('omnibar-popup-action')(
      { sender },
      { action: 'open-download', data: { path: filePath, name: 'setup.exe' } }
    );

    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
    expect(shell.openPath).not.toHaveBeenCalled();
  });

  it('opens a risky download after the user confirms', async () => {
    const filePath = path.join(tempDir, 'setup.exe');
    fs.writeFileSync(filePath, 'MZ');
    const { listeners, shell, sender } = createOmnibarHarness({ response: 0 });

    await listeners.get('omnibar-popup-action')(
      { sender },
      { action: 'open-download', data: { path: filePath, name: 'setup.exe' } }
    );

    expect(shell.openPath).toHaveBeenCalledWith(filePath);
  });

  it('warns when the renderer hides a risky download behind a safe name and type', async () => {
    const filePath = path.join(tempDir, 'setup.exe');
    fs.writeFileSync(filePath, 'MZ');
    const { listeners, shell, dialog, sender } = createOmnibarHarness({ response: 1 });

    await listeners.get('omnibar-popup-action')(
      { sender },
      { action: 'open-download', data: { path: filePath, name: 'notes.pdf', mimeType: 'application/pdf' } }
    );

    expect(dialog.showMessageBox).toHaveBeenCalledTimes(1);
    expect(dialog.showMessageBox.mock.calls[0][1].detail).toContain('setup.exe');
    expect(shell.openPath).not.toHaveBeenCalled();
  });

  it('opens a file inside the download folder', async () => {
    const filePath = path.join(tempDir, 'notes.pdf');
    fs.writeFileSync(filePath, '%PDF');
    const { listeners, shell, sender } = createOmnibarHarness({ response: 1 });

    await listeners.get('omnibar-popup-action')(
      { sender },
      { action: 'open-download', data: { path: filePath, name: 'notes.pdf' } }
    );

    expect(shell.openPath).toHaveBeenCalledWith(filePath);
  });

  it('refuses a path outside the download folder', async () => {
    const outsidePath = path.join(os.tmpdir(), `napture-outside-${process.pid}-${Date.now()}.pdf`);
    fs.writeFileSync(outsidePath, '%PDF');
    try {
      const { listeners, shell, dialog, sender } = createOmnibarHarness({ response: 0 });

      await listeners.get('omnibar-popup-action')(
        { sender },
        { action: 'open-download', data: { path: outsidePath, name: 'secret.pdf' } }
      );

      expect(dialog.showMessageBox).not.toHaveBeenCalled();
      expect(shell.openPath).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(outsidePath, { force: true });
    }
  });

  it('refuses a path that climbs out of the download folder with ..', async () => {
    const outsideName = `napture-traversal-${process.pid}-${Date.now()}.pdf`;
    const outsidePath = path.join(os.tmpdir(), outsideName);
    fs.writeFileSync(outsidePath, '%PDF');
    try {
      const { listeners, shell, dialog, sender } = createOmnibarHarness({ response: 0 });

      await listeners.get('omnibar-popup-action')(
        { sender },
        { action: 'open-download', data: { path: path.join(tempDir, '..', outsideName), name: outsideName } }
      );
      await listeners.get('omnibar-popup-action')(
        { sender },
        { action: 'open-download', data: { name: `../${outsideName}` } }
      );

      expect(dialog.showMessageBox).not.toHaveBeenCalled();
      expect(shell.openPath).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(outsidePath, { force: true });
    }
  });

  it('refuses an absolute path and a missing file', async () => {
    const absolutePath = path.join(os.tmpdir(), `napture-abs-${process.pid}-${Date.now()}.pdf`);
    fs.writeFileSync(absolutePath, '%PDF');
    try {
      const { listeners, shell, dialog, sender } = createOmnibarHarness({ response: 0 });

      await listeners.get('omnibar-popup-action')(
        { sender },
        { action: 'open-download', data: { path: absolutePath } }
      );
      await listeners.get('omnibar-popup-action')(
        { sender },
        { action: 'open-download', data: { path: path.join(tempDir, 'gone.pdf') } }
      );

      expect(dialog.showMessageBox).not.toHaveBeenCalled();
      expect(shell.openPath).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(absolutePath, { force: true });
    }
  });

  it('refuses an open-download action from a web page sender', async () => {
    const filePath = path.join(tempDir, 'notes.pdf');
    fs.writeFileSync(filePath, '%PDF');
    const { listeners, shell, sender } = createOmnibarHarness({ response: 0 });
    const pageSender = {
      isDestroyed: () => false,
      send: jest.fn(),
      getURL: () => 'https://example.test/'
    };

    await listeners.get('omnibar-popup-action')(
      { sender: pageSender, senderFrame: { url: 'https://example.test/' } },
      { action: 'open-download', data: { path: filePath, name: 'notes.pdf' } }
    );
    await listeners.get('omnibar-popup-action')(
      { sender: pageSender },
      { action: 'open-download', data: { path: filePath, name: 'notes.pdf' } }
    );
    await listeners.get('omnibar-popup-action')(
      { sender },
      { action: 'open-download', data: { path: filePath, name: 'notes.pdf' } }
    );

    expect(shell.openPath).toHaveBeenCalledTimes(1);
    expect(shell.openPath).toHaveBeenCalledWith(filePath);
  });
});
