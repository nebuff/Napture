const fs = require('fs');
const os = require('os');
const path = require('path');
const { JSDOM } = require('jsdom');

const deleteNapture = require('../../napture/main/ipc/delete-napture');

const settingsScript = fs.readFileSync(path.resolve(__dirname, '../../napture/pages/settings-page.js'), 'utf8');
const sharedUiScript = fs.readFileSync(path.resolve(__dirname, '../../napture/pages/shared-ui.js'), 'utf8');
const releaseNotesScript = fs.readFileSync(path.resolve(__dirname, '../../napture/release-notes.js'), 'utf8');

jest.mock('electron', () => ({
  app: { getPath: jest.fn(() => require('os').tmpdir()) }
}));

jest.mock('../../napture/db/history', () => ({
  getSetting: jest.fn(() => null),
  setSetting: jest.fn(),
  getAllSettings: jest.fn(() => ({})),
  saveAllSettings: jest.fn()
}));

describe('Delete Napture confirmation guard', () => {
  it('accepts only the typed DELETE confirmation', () => {
    expect(deleteNapture.isDeleteConfirmation('DELETE')).toBe(true);
    expect(deleteNapture.isDeleteConfirmation('  DELETE  ')).toBe(true);
  });

  it('rejects other values', () => {
    for (const value of ['', 'delete', 'Delete', 'DELET', 'DELETE NOW', 'Napture', null, undefined, 123, {}]) {
      expect(deleteNapture.isDeleteConfirmation(value)).toBe(false);
    }
  });
});

describe('Delete Napture userData path safety', () => {
  it('accepts Napture folders under an allowed parent', () => {
    const parents = ['/home/me/.config', '/home/me/.cache'];
    expect(deleteNapture.isSafeNaptureDataPath('/home/me/.config/Napture', parents)).toBe(true);
    expect(deleteNapture.isSafeNaptureDataPath('/home/me/.cache/napture-dev', parents)).toBe(true);
  });

  it('refuses empty, root and relative parent paths', () => {
    expect(deleteNapture.isSafeNaptureDataPath('', ['/home/me/.config'])).toBe(false);
    expect(deleteNapture.isSafeNaptureDataPath('   ', ['/home/me/.config'])).toBe(false);
    expect(deleteNapture.isSafeNaptureDataPath('/', ['/'])).toBe(false);
    expect(deleteNapture.isSafeNaptureDataPath('/Napture', ['/'])).toBe(false);
    expect(deleteNapture.isSafeNaptureDataPath('Napture', ['.'])).toBe(false);
    expect(deleteNapture.isSafeNaptureDataPath('C:\\', ['C:\\'], { path: path.win32, platform: 'win32' })).toBe(false);
    expect(deleteNapture.isSafeNaptureDataPath(null, ['/home/me/.config'])).toBe(false);
  });

  it('refuses paths outside Napture folders or with a non-Napture name', () => {
    const parents = ['/home/me/.config'];
    expect(deleteNapture.isSafeNaptureDataPath('/home/me/.config', parents)).toBe(false);
    expect(deleteNapture.isSafeNaptureDataPath('/home/me/.config/Other', parents)).toBe(false);
    expect(deleteNapture.isSafeNaptureDataPath('/home/me/.config/Napture2', parents)).toBe(false);
    expect(deleteNapture.isSafeNaptureDataPath('/home/me/Documents/Napture', parents)).toBe(false);
    expect(deleteNapture.isSafeNaptureDataPath('/home/me/.config/Napture/banana', parents)).toBe(false);
    expect(deleteNapture.isSafeNaptureDataPath('/home/me/.config/Napture/..', parents)).toBe(false);
  });

  it('handles Windows paths case-insensitively with win32 path rules', () => {
    const parents = ['C:\\Users\\me\\AppData\\Roaming'];
    const options = { path: path.win32, platform: 'win32' };
    expect(deleteNapture.isSafeNaptureDataPath('C:\\Users\\me\\AppData\\Roaming\\Napture', parents, options)).toBe(true);
    expect(deleteNapture.isSafeNaptureDataPath('c:\\users\\me\\appdata\\roaming\\napture-dev', parents, options)).toBe(true);
    expect(deleteNapture.isSafeNaptureDataPath('C:\\Users\\me\\AppData\\Roaming', parents, options)).toBe(false);
    expect(deleteNapture.isSafeNaptureDataPath('C:\\Napture', ['C:\\'], options)).toBe(false);
  });

  it('finds only Napture temp entries and skips symlinks', () => {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-delete-temp-'));
    try {
      fs.mkdirSync(path.join(tempRoot, 'napture-updater-abc'));
      fs.mkdirSync(path.join(tempRoot, 'napture-update-1.0.0-x64-files'));
      fs.writeFileSync(path.join(tempRoot, 'napture-update-1.0.0-x64.zip'), 'zip');
      fs.writeFileSync(path.join(tempRoot, 'napture-updater.log'), 'log');
      fs.mkdirSync(path.join(tempRoot, 'other-app'));

      const targets = deleteNapture.getNaptureTempTargets(tempRoot).map((p) => path.basename(p)).sort();
      expect(targets).toEqual([
        'napture-update-1.0.0-x64-files',
        'napture-update-1.0.0-x64.zip',
        'napture-updater-abc',
        'napture-updater.log'
      ]);

      // The temp folder itself is never returned.
      expect(deleteNapture.getNaptureTempTargets(tempRoot)).not.toContain(tempRoot);
      expect(deleteNapture.getNaptureTempTargets('')).toEqual([]);
      expect(deleteNapture.getNaptureTempTargets(null)).toEqual([]);
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });
});

describe('Delete Napture derived path validation', () => {
  const base = '/opt/Napture';

  it('accepts normalized absolute paths inside the expected folder', () => {
    expect(deleteNapture.isSafeDerivedPath('/opt/Napture/Napture', base)).toBe(true);
    expect(deleteNapture.isSafeDerivedPath('/opt/Napture/resources/app.asar', base)).toBe(true);
    expect(deleteNapture.isSafeAppImagePath('/home/me/Applications/Napture.AppImage')).toBe(true);
  });

  it('rejects quotes, spaces, semicolons, traversal and control characters', () => {
    const badPaths = [
      `/opt/Napture/"bad"`,
      "/opt/Napture/bad'",
      '/opt/Napture/bad name',
      '/opt/Napture/bad;rm -rf /',
      '/opt/Napture/../etc/passwd',
      '/opt/Napture/a/../../etc',
      '/opt/Napture/bad\npath',
      '/opt/Napture/bad\0path',
      '/opt/Napture/bad&echo',
      '/opt/Napture/bad|echo'
    ];
    for (const bad of badPaths) {
      expect(deleteNapture.isSafeDerivedPath(bad, base)).toBe(false);
    }
  });

  it('rejects relative paths and paths outside the expected folder', () => {
    expect(deleteNapture.isSafeDerivedPath('Napture', base)).toBe(false);
    expect(deleteNapture.isSafeDerivedPath('/opt/Napture2/Napture', base)).toBe(false);
    expect(deleteNapture.isSafeDerivedPath('/opt/Other/Napture', base)).toBe(false);
    expect(deleteNapture.isSafeDerivedPath('/etc/passwd', base)).toBe(false);
    expect(deleteNapture.isSafeDerivedPath('/opt/Napture', base)).toBe(false);
    expect(deleteNapture.isSafeDerivedPath('/opt/./Napture/x', base)).toBe(false);
  });

  it('applies the same checks to Windows paths', () => {
    const winBase = 'C:\\Program Files\\Napture';
    const opts = { path: path.win32, platform: 'win32', allowBaseSpaces: true };
    expect(deleteNapture.isSafeDerivedPath('C:\\Program Files\\Napture\\Napture.exe', winBase, opts)).toBe(true);
    expect(deleteNapture.isSafeDerivedPath('C:\\Program Files\\Napture\\bad name', winBase, opts)).toBe(false);
    expect(deleteNapture.isSafeDerivedPath('C:\\Program Files\\Napture\\..\\Other', winBase, opts)).toBe(false);
    expect(deleteNapture.isSafeDerivedPath('C:\\Program Files\\Napture2\\Napture.exe', winBase, opts)).toBe(false);
    expect(deleteNapture.isSafeDerivedPath('C:\\Program Files\\Napture\\bad;semi', winBase, opts)).toBe(false);
    expect(deleteNapture.isSafeDerivedPath('C:\\Program Files\\Napture\\"bad"', winBase, opts)).toBe(false);
    expect(deleteNapture.isSafeWindowsUninstallerPath(
      'C:\\Program Files\\Napture\\Uninstall Napture.exe',
      winBase,
      path.win32
    )).toBe(true);
  });

  it('rejects unsafe AppImage and Windows executable paths', () => {
    expect(deleteNapture.isSafeAppImagePath('/home/me/Applications/Napture bad.AppImage')).toBe(false);
    expect(deleteNapture.isSafeAppImagePath('/home/me/Applications/Napture;AppImage')).toBe(false);
    expect(deleteNapture.isSafeAppImagePath('/home/me/Applications/../Napture.AppImage')).toBe(false);
    expect(deleteNapture.isSafeWindowsExecutablePath('D:\\Apps\\Napture bad.exe', path.win32)).toBe(false);
    expect(deleteNapture.isSafeWindowsExecutablePath('D:\\Apps\\Napture".exe', path.win32)).toBe(false);
    expect(deleteNapture.isSafeWindowsExecutablePath('D:\\Apps\\Napture.exe', path.win32)).toBe(true);
    expect(deleteNapture.isSafeWindowsExecutablePath('D:\\Apps\\Other.exe', path.win32)).toBe(false);
  });
});

describe('Delete Napture IPC handler registration and order', () => {
  function buildHarness() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-delete-ipc-'));
    const appData = path.join(root, 'appData');
    const userData = path.join(appData, 'Napture');
    const tempDir = path.join(root, 'temp');
    const homeDir = path.join(root, 'home');
    fs.mkdirSync(path.join(userData, 'update-cache'), { recursive: true });
    fs.writeFileSync(path.join(userData, 'history.db'), 'db');
    fs.mkdirSync(tempDir, { recursive: true });
    fs.mkdirSync(path.join(tempDir, 'napture-updater-123'), { recursive: true });
    fs.mkdirSync(path.join(tempDir, 'other-app'), { recursive: true });
    fs.mkdirSync(path.join(homeDir, '.config', 'Napture'), { recursive: true });
    fs.writeFileSync(path.join(homeDir, '.config', 'Napture', 'settings.json'), '{}');
    fs.mkdirSync(path.join(homeDir, '.local', 'share', 'applications'), { recursive: true });
    fs.writeFileSync(path.join(homeDir, '.local', 'share', 'applications', 'napture.desktop'), '[Desktop Entry]');

    const events = [];
    const handlers = new Map();
    const browserWin = {
      isDestroyed: () => false,
      destroy: () => events.push('close:browser')
    };
    const settingsWin = {
      webContents: { id: 'settings-web-contents' },
      isDestroyed: () => false,
      destroy: () => events.push('close:settings')
    };
    const sessionStub = {
      flushStorageData: () => events.push('session:flush'),
      closeAllConnections: () => events.push('session:close')
    };
    const app = {
      isPackaged: false,
      getName: () => 'Napture',
      getAppPath: () => path.join(root, 'app'),
      getPath: (name) => {
        if (name === 'userData') return userData;
        if (name === 'sessionData') return userData;
        if (name === 'appData') return appData;
        if (name === 'logs') return path.join(root, 'Logs', 'Napture');
        if (name === 'temp') return tempDir;
        if (name === 'home') return homeDir;
        if (name === 'exe') return path.join(root, 'app', 'napture');
        throw new Error('unknown path ' + name);
      },
      exit: (code) => events.push(`quit:${code}`)
    };

    const trackingFs = Object.create(fs);
    trackingFs.rmSync = (target, options) => {
      events.push(`rm:${path.basename(String(target))}`);
      return fs.rmSync(target, options);
    };

    const deps = {
      ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
      app,
      BrowserWindow: { getAllWindows: () => [browserWin, settingsWin] },
      dialog: { showMessageBox: jest.fn(() => { events.push('dialog'); return Promise.resolve({ response: 0 }); }) },
      fs: trackingFs,
      path,
      os: { homedir: () => homeDir, tmpdir: () => tempDir },
      process: { platform: 'linux', env: {}, pid: 4321, execPath: path.join(root, 'app', 'napture') },
      childProcess: { spawn: jest.fn(), execFileSync: jest.fn() },
      browserWindows: new Set([browserWin]),
      getSettingsWindow: () => settingsWin,
      getAllBrowserSessions: () => [sessionStub],
      setDeleting: (value) => events.push(`deleting:${value}`),
      sleep: () => Promise.resolve()
    };

    deleteNapture(deps);
    return { root, userData, tempDir, homeDir, events, handlers, settingsWin, deps, browserWin };
  }

  it('registers the delete-napture channel', () => {
    const harness = buildHarness();
    try {
      expect(harness.handlers.has('delete-napture')).toBe(true);
    } finally {
      fs.rmSync(harness.root, { recursive: true, force: true });
    }
  });

  it('rejects callers that are not the settings window', async () => {
    const harness = buildHarness();
    try {
      const handler = harness.handlers.get('delete-napture');
      await expect(handler({ sender: {} }, 'DELETE')).rejects.toThrow(/Settings window/);
      await expect(handler(null, 'DELETE')).rejects.toThrow(/Settings window/);
      expect(harness.events).toEqual([]);
      expect(fs.existsSync(harness.userData)).toBe(true);
    } finally {
      fs.rmSync(harness.root, { recursive: true, force: true });
    }
  });

  it('rejects a missing or wrong typed confirmation', async () => {
    const harness = buildHarness();
    try {
      const handler = harness.handlers.get('delete-napture');
      const event = { sender: harness.settingsWin.webContents };
      await expect(handler(event, '')).rejects.toThrow(/DELETE/);
      await expect(handler(event, 'delete')).rejects.toThrow(/DELETE/);
      await expect(handler(event, undefined)).rejects.toThrow(/DELETE/);
      expect(harness.events).toEqual([]);
      expect(fs.existsSync(harness.userData)).toBe(true);
    } finally {
      fs.rmSync(harness.root, { recursive: true, force: true });
    }
  });

  it('accepts the in-tab napture://settings page as the caller', async () => {
    const harness = buildHarness();
    try {
      const handler = harness.handlers.get('delete-napture');
      const tabSender = { id: 'settings-tab', getURL: () => 'napture://settings/#reset' };
      const result = await handler({
        sender: tabSender,
        senderFrame: { url: 'napture://settings/#reset' }
      }, 'DELETE');
      expect(result.ok).toBe(true);
      expect(result.data.failed).toEqual([]);
      expect(fs.existsSync(harness.userData)).toBe(false);
      expect(harness.events[0]).toBe('deleting:true');
      expect(harness.events[harness.events.length - 1]).toBe('quit:0');
    } finally {
      fs.rmSync(harness.root, { recursive: true, force: true });
    }
  });

  it('rejects non-settings pages as the caller', async () => {
    const harness = buildHarness();
    try {
      const handler = harness.handlers.get('delete-napture');
      await expect(handler({
        sender: { getURL: () => 'napture://about/' },
        senderFrame: { url: 'napture://about/' }
      }, 'DELETE')).rejects.toThrow(/Settings/);
      await expect(handler({
        sender: { getURL: () => 'https://example.com/' },
        senderFrame: { url: 'https://example.com/' }
      }, 'DELETE')).rejects.toThrow(/Settings/);
      expect(harness.events).toEqual([]);
      expect(fs.existsSync(harness.userData)).toBe(true);
    } finally {
      fs.rmSync(harness.root, { recursive: true, force: true });
    }
  });

  it('closes windows, removes Napture data, runs install step, then quits', async () => {
    const harness = buildHarness();
    try {
      const handler = harness.handlers.get('delete-napture');
      const result = await handler({ sender: harness.settingsWin.webContents }, 'DELETE');

      expect(result.ok).toBe(true);
      expect(result.data.failed).toEqual([]);
      const removedBases = result.data.removed.map((entry) => path.basename(entry));
      expect(removedBases).toContain('Napture');
      expect(removedBases).toContain('update-cache');
      expect(removedBases).toContain('napture-updater-123');
      expect(removedBases).not.toContain('other-app');
      expect(fs.existsSync(harness.userData)).toBe(false);
      expect(fs.existsSync(path.join(harness.homeDir, '.config', 'Napture'))).toBe(false);
      expect(fs.existsSync(path.join(harness.homeDir, '.local', 'share', 'applications', 'napture.desktop'))).toBe(false);
      expect(fs.existsSync(path.join(harness.tempDir, 'napture-updater-123'))).toBe(false);
      expect(fs.existsSync(path.join(harness.tempDir, 'other-app'))).toBe(true);
      expect(fs.existsSync(harness.tempDir)).toBe(true);

      const indexOf = (prefix) => harness.events.findIndex((event) => event.startsWith(prefix));
      expect(harness.events[0]).toBe('deleting:true');
      expect(indexOf('deleting:true')).toBeLessThan(indexOf('close:browser'));
      expect(indexOf('close:browser')).toBeGreaterThanOrEqual(0);
      expect(indexOf('close:settings')).toBeGreaterThanOrEqual(0);
      expect(indexOf('session:flush')).toBeGreaterThanOrEqual(0);
      expect(indexOf('close:browser')).toBeLessThan(indexOf('rm:Napture'));
      expect(indexOf('rm:Napture')).toBeLessThan(indexOf('quit:'));
      expect(harness.events[harness.events.length - 1]).toBe('quit:0');
      // A detached helper script removes any cache folder Chromium recreates on exit.
      expect(harness.deps.childProcess.spawn).toHaveBeenCalledWith(
        expect.stringMatching(/napture-delete-.*\.sh$/),
        expect.arrayContaining(['4321', harness.userData]),
        expect.objectContaining({ detached: true, shell: false })
      );
    } finally {
      fs.rmSync(harness.root, { recursive: true, force: true });
    }
  });
});

describe('Delete Napture platform uninstall plans', () => {
  it('selects the NSIS uninstaller next to the exe and runs it silently', () => {
    const exe = 'C:\\Program Files\\Napture\\Napture.exe';
    const uninstaller = 'C:\\Program Files\\Napture\\Uninstall Napture.exe';
    const plan = deleteNapture.buildUninstallPlan({
      platform: 'win32',
      execPath: exe,
      pathImpl: path.win32,
      existsSync: (value) => value === uninstaller,
      readdirSync: () => [],
      readRegistryUninstaller: () => null
    });

    expect(plan.action).toBe('windows-nsis');
    expect(plan.uninstallerPath).toBe(uninstaller);
    expect(plan.args).toEqual(['/S', '--delete-app-data']);
  });

  it('falls back to the Uninstall registry entry for Napture on Windows', () => {
    const regOutput = [
      'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\OldApp',
      '    DisplayName    REG_SZ    Other App',
      '    UninstallString    REG_SZ    "C:\\Other\\Uninstall Other.exe" /currentuser',
      '',
      'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\napture-guid',
      '    DisplayName    REG_SZ    Napture',
      '    UninstallString    REG_SZ    "C:\\Users\\me\\AppData\\Local\\Programs\\Napture\\Uninstall Napture.exe" /currentuser',
      ''
    ].join('\r\n');

    expect(deleteNapture.extractWindowsUninstaller(regOutput)).toBe(
      'C:\\Users\\me\\AppData\\Local\\Programs\\Napture\\Uninstall Napture.exe'
    );

    const plan = deleteNapture.buildUninstallPlan({
      platform: 'win32',
      execPath: 'C:\\Portable\\Napture.exe',
      pathImpl: path.win32,
      existsSync: () => false,
      readdirSync: () => [],
      readRegistryUninstaller: () => 'C:\\Program Files\\Napture\\Uninstall Napture.exe'
    });
    expect(plan.action).toBe('windows-nsis');
    expect(plan.uninstallerPath).toBe('C:\\Program Files\\Napture\\Uninstall Napture.exe');
  });

  it('uses manual removal on Windows when no uninstaller exists', () => {
    const plan = deleteNapture.buildUninstallPlan({
      platform: 'win32',
      execPath: 'C:\\src\\Napture\\node_modules\\electron\\dist\\electron.exe',
      pathImpl: path.win32,
      existsSync: () => false,
      readdirSync: () => [],
      readRegistryUninstaller: () => null
    });
    expect(plan.action).toBe('manual');
    expect(plan.manualRemoval).toBe(true);
    expect(plan.message).toMatch(/by hand/i);
  });

  it('moves Napture.app to the Trash on macOS and has an admin fallback', () => {
    const plan = deleteNapture.buildUninstallPlan({
      platform: 'darwin',
      execPath: '/Applications/Napture.app/Contents/MacOS/Napture',
      appPath: '/Applications/Napture.app/Contents/Resources/app.asar',
      pathImpl: path.posix
    });

    expect(plan.action).toBe('mac-trash-bundle');
    expect(plan.bundlePath).toBe('/Applications/Napture.app');
    expect(plan.trashCommand.file).toBe('/usr/bin/osascript');
    expect(plan.trashCommand.args.join(' ')).toContain('delete POSIX file');
    expect(plan.trashCommand.args[plan.trashCommand.args.length - 1]).toBe('/Applications/Napture.app');
    expect(plan.adminFallback.file).toBe('/usr/bin/osascript');
    expect(plan.adminFallback.args.join(' ')).toContain('with administrator privileges');
    expect(plan.adminFallback.args[plan.adminFallback.args.length - 1]).toBe('/Applications/Napture.app');
  });

  it('does not trash a non-Napture bundle on macOS', () => {
    const plan = deleteNapture.buildUninstallPlan({
      platform: 'darwin',
      execPath: '/Users/me/electron/Electron.app/Contents/MacOS/Electron',
      appPath: '/Users/me/Napture',
      pathImpl: path.posix
    });
    expect(plan.action).toBe('manual');
    expect(plan.manualRemoval).toBe(false);
  });

  it('runs the admin fallback when Trash fails on macOS', () => {
    const calls = [];
    const childProcess = {
      execFileSync: (file, args) => {
        calls.push({ file, args });
        if (calls.length === 1) throw new Error('Finder denied');
        return Buffer.from('');
      }
    };
    const plan = deleteNapture.buildUninstallPlan({
      platform: 'darwin',
      execPath: '/Applications/Napture.app/Contents/MacOS/Napture',
      pathImpl: path.posix
    });
    const result = deleteNapture.executeUninstallPlan(plan, {
      childProcess,
      runtimeProcess: { platform: 'darwin', env: {} }
    });

    expect(result.method).toBe('admin');
    expect(result.failed).toBe(false);
    expect(calls).toHaveLength(2);
    expect(calls[0].args.join(' ')).toContain('delete POSIX file');
    expect(calls[1].args.join(' ')).toContain('with administrator privileges');
  });

  it('deletes the AppImage path from APPIMAGE on Linux', () => {
    const plan = deleteNapture.buildUninstallPlan({
      platform: 'linux',
      isPackaged: true,
      execPath: '/tmp/.mount_NaptureXXXX/napture',
      env: { APPIMAGE: '/home/me/Applications/Napture.AppImage' },
      pathImpl: path.posix
    });
    expect(plan.action).toBe('linux-appimage');
    expect(plan.appImagePath).toBe('/home/me/Applications/Napture.AppImage');
  });

  it('recognises only the in-tab settings page as a delete caller', () => {
    expect(deleteNapture.isSettingsPageUrl('napture://settings')).toBe(true);
    expect(deleteNapture.isSettingsPageUrl('napture://settings/#reset')).toBe(true);
    expect(deleteNapture.isSettingsPageUrl('napture://about/')).toBe(false);
    expect(deleteNapture.isSettingsPageUrl('https://example.com/settings')).toBe(false);
    expect(deleteNapture.isSettingsPageUrl('file:///home/me/settings.html')).toBe(false);
  });

  it('removes a writable Linux install directory directly', () => {
    const writable = deleteNapture.buildUninstallPlan({
      platform: 'linux',
      isPackaged: true,
      execPath: '/opt/Napture/napture',
      env: {},
      pathImpl: path.posix,
      isWritableDir: () => true
    });
    expect(writable.action).toBe('linux-remove-dir');
    expect(writable.installDir).toBe('/opt/Napture');
  });

  it('removes a read-only rpm package with the package manager through pkexec', () => {
    const readOnly = deleteNapture.buildUninstallPlan({
      platform: 'linux',
      isPackaged: true,
      execPath: '/opt/Napture/napture',
      env: {},
      pathImpl: path.posix,
      isWritableDir: () => false,
      isRoot: false,
      pid: 4321,
      readFileSync: (file) => {
        if (file === '/opt/Napture/resources/package-type') return 'rpm';
        throw new Error('missing ' + file);
      },
      existsSync: (file) => file === '/opt/Napture/resources/package-type',
      resolveExecutable: (name) => ({
        pkexec: '/usr/bin/pkexec',
        'systemd-run': '/usr/bin/systemd-run',
        dnf: '/usr/bin/dnf',
        rm: '/usr/bin/rm'
      }[name] || null)
    });
    expect(readOnly.action).toBe('linux-package-remove');
    expect(readOnly.manager).toBe('dnf');
    expect(readOnly.elevation).toBe('pkexec');
    expect(readOnly.command).toBe('/usr/bin/pkexec');
    expect(readOnly.args).toEqual(['/usr/bin/dnf', 'remove', '-y', 'napture']);
    expect(readOnly.fallback.command).toBe('/usr/bin/systemd-run');
    expect(readOnly.dirFallback.args).toContain('/opt/Napture');
  });

  it('shows the sudo command when Linux needs admin rights and no elevation tool exists', () => {
    const readOnly = deleteNapture.buildUninstallPlan({
      platform: 'linux',
      isPackaged: true,
      execPath: '/opt/Napture/napture',
      env: {},
      pathImpl: path.posix,
      isWritableDir: () => false,
      isRoot: false,
      resolveExecutable: () => null
    });
    expect(readOnly.action).toBe('manual');
    expect(readOnly.manualRemoval).toBe(true);
    expect(readOnly.installDir).toBe('/opt/Napture');
    expect(readOnly.message).toMatch(/sudo.*\/bin\/rm.*\/opt\/Napture/);
  });

  it('removes an extracted tar.gz install folder', () => {
    const dir = '/home/me/napture-0.28.14-x64-linux';
    const existsSync = (file) => file === path.posix.join(dir, 'resources', 'app.asar')
      || file === path.posix.join(dir, 'resources', 'package-type');
    expect(deleteNapture.findLinuxAppDir({
      execPath: `${dir}/napture`,
      pathImpl: path.posix,
      existsSync
    })).toBe(dir);
    const plan = deleteNapture.buildUninstallPlan({
      platform: 'linux',
      isPackaged: true,
      execPath: `${dir}/napture`,
      env: {},
      pathImpl: path.posix,
      existsSync,
      homeDir: '/home/me',
      isWritableDir: () => true
    });
    expect(plan.action).toBe('linux-remove-dir');
    expect(plan.installDir).toBe(dir);
  });

  it('refuses root, home and non-Napture folders as Linux install folders', () => {
    expect(deleteNapture.isSafeLinuxInstallDir('/', path.posix)).toBe(false);
    expect(deleteNapture.isSafeLinuxInstallDir('/opt', path.posix)).toBe(false);
    expect(deleteNapture.isSafeLinuxInstallDir('/home/napture', path.posix, '/home/napture')).toBe(false);
    expect(deleteNapture.isSafeLinuxInstallDir('/home/me/Other', path.posix)).toBe(false);
    expect(deleteNapture.isSafeLinuxInstallDir('/home/me/napture-0.28.14', path.posix, '/home/me')).toBe(true);
  });

  it('runs the elevated rpm removal and falls back to systemd-run when pkexec is blocked', () => {
    const calls = [];
    const childProcess = {
      spawnSync: (command, args) => {
        calls.push({ command, args });
        if (command === '/usr/bin/pkexec') {
          return { status: 1, stdout: '', stderr: 'pkexec must be setuid root' };
        }
        return { status: 0, stdout: '', stderr: '' };
      }
    };
    const plan = deleteNapture.buildUninstallPlan({
      platform: 'linux',
      isPackaged: true,
      execPath: '/opt/Napture/napture',
      env: {},
      pathImpl: path.posix,
      isWritableDir: () => false,
      isRoot: false,
      pid: 99,
      readFileSync: (file) => (file.endsWith('package-type') ? 'rpm' : ''),
      existsSync: (file) => file.endsWith('package-type'),
      resolveExecutable: (name) => ({
        pkexec: '/usr/bin/pkexec',
        'systemd-run': '/usr/bin/systemd-run',
        dnf: '/usr/bin/dnf',
        rm: '/usr/bin/rm'
      }[name] || null)
    });

    const result = deleteNapture.executeUninstallPlan(plan, {
      childProcess,
      runtimeProcess: { platform: 'linux', env: {}, pid: 99 }
    });
    expect(result.failed).toBe(false);
    expect(result.elevation).toBe('systemd-run');
    expect(calls[0].command).toBe('/usr/bin/pkexec');
    expect(calls[0].args).toEqual(['/usr/bin/dnf', 'remove', '-y', 'napture']);
    expect(calls[1].command).toBe('/usr/bin/systemd-run');
    expect(calls[1].args).toContain('--wait');
    expect(calls[1].args).toContain('/usr/bin/dnf');
  });

  it('falls back to rm when package removal fails, but not when the user cancels', () => {
    const makePlan = () => deleteNapture.buildUninstallPlan({
      platform: 'linux',
      isPackaged: true,
      execPath: '/opt/Napture/napture',
      env: {},
      pathImpl: path.posix,
      isWritableDir: () => false,
      isRoot: false,
      pid: 99,
      readFileSync: (file) => (file.endsWith('package-type') ? 'rpm' : ''),
      existsSync: (file) => file.endsWith('package-type'),
      resolveExecutable: (name) => ({
        pkexec: '/usr/bin/pkexec',
        'systemd-run': '/usr/bin/systemd-run',
        dnf: '/usr/bin/dnf',
        rm: '/usr/bin/rm'
      }[name] || null)
    });

    const calls = [];
    const childProcess = {
      spawnSync: (command, args) => {
        calls.push({ command, args });
        if (command === '/usr/bin/pkexec' && args[0] === '/usr/bin/dnf') {
          return { status: 1, stdout: '', stderr: 'package is not installed' };
        }
        return { status: 0, stdout: '', stderr: '' };
      }
    };
    const result = deleteNapture.executeUninstallPlan(makePlan(), {
      childProcess,
      runtimeProcess: { platform: 'linux', env: {}, pid: 99 }
    });
    expect(result.failed).toBe(false);
    expect(result.method).toBe('remove-dir');
    expect(calls[1].command).toBe('/usr/bin/pkexec');
    expect(calls[1].args).toEqual(['/usr/bin/rm', '-rf', '--', '/opt/Napture']);

    const cancelledCalls = [];
    const cancelProcess = {
      spawnSync: (command, args) => {
        cancelledCalls.push({ command, args });
        return { status: 126, stdout: '', stderr: 'Error executing command as another user: Request dismissed' };
      }
    };
    const cancelled = deleteNapture.executeUninstallPlan(makePlan(), {
      childProcess: cancelProcess,
      runtimeProcess: { platform: 'linux', env: {}, pid: 99 }
    });
    expect(cancelled.failed).toBe(true);
    expect(cancelled.manualRemoval).toBe(true);
    expect(cancelledCalls).toHaveLength(1);
    expect(cancelled.message).toContain('Request dismissed');
  });

  it('deletes the portable Windows executable named by PORTABLE_EXECUTABLE_FILE', () => {
    const plan = deleteNapture.buildUninstallPlan({
      platform: 'win32',
      isPackaged: true,
      execPath: 'C:\\Users\\me\\AppData\\Local\\Temp\\napture-portable\\Napture.exe',
      env: { PORTABLE_EXECUTABLE_FILE: 'D:\\Apps\\Napture.exe' },
      pathImpl: path.win32
    });
    expect(plan.action).toBe('windows-self-delete');
    expect(plan.targets).toEqual(['D:\\Apps\\Napture.exe']);
    expect(plan.folderTargets).toEqual([]);
    const script = deleteNapture.buildWindowsSelfDeleteScript({
      targets: plan.targets,
      folderTargets: plan.folderTargets,
      dataTargets: ['C:\\Users\\me\\AppData\\Roaming\\Napture'],
      pid: 77
    });
    expect(script).toContain('del /f /q "D:\\Apps\\Napture.exe"');
    expect(script).toContain('rmdir /s /q "C:\\Users\\me\\AppData\\Roaming\\Napture"');
    expect(script).toContain('taskkill /F /PID 77');
  });

  it('removes a packaged Windows folder without an uninstaller', () => {
    const root = 'C:\\Users\\me\\AppData\\Local\\Programs\\Napture';
    const plan = deleteNapture.buildUninstallPlan({
      platform: 'win32',
      isPackaged: true,
      execPath: `${root}\\Napture.exe`,
      env: {},
      pathImpl: path.win32,
      existsSync: (file) => file === `${root}\\resources\\app.asar`,
      readdirSync: () => [],
      readRegistryUninstaller: () => null
    });
    expect(plan.action).toBe('windows-self-delete');
    expect(plan.folderTargets).toEqual([root]);
    expect(plan.targets).toEqual([]);
  });

  it('builds the Windows helper with silent flags that remove app data', () => {
    const script = deleteNapture.buildWindowsHelperScript({
      uninstallerPath: 'C:\\Program Files\\Napture\\Uninstall Napture.exe',
      args: ['/S', '--delete-app-data'],
      userDataTargets: ['C:\\Users\\me\\AppData\\Roaming\\Napture'],
      pid: 99
    });
    expect(script).toContain('"C:\\Program Files\\Napture\\Uninstall Napture.exe" /S --delete-app-data');
    expect(script).toContain('rmdir /s /q "C:\\Users\\me\\AppData\\Roaming\\Napture"');
    expect(script).toContain('del /f /q "%~f0"');
  });
});

function inlinePageScripts(html) {
  return html
    .replace('<script src="napture://pages/release-notes.js"></script>', '<script>' + releaseNotesScript + '</script>')
    .replace('<script src="napture://pages/settings-page.js"></script>', '<script>' + settingsScript + '</script>')
    .replace('<script src="napture://pages/shared-ui.js"></script>', '<script>' + sharedUiScript + '</script>');
}

describe('Delete Napture settings UI', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('shows the dangerous row and requires typing DELETE before confirming', async () => {
    const { buildSettingsPage } = require('../../napture/settings-ui');
    const deleteNaptureMock = jest.fn(() => new Promise(() => {}));
    const api = {
      deleteNapture: deleteNaptureMock,
      getSettings: () => Promise.resolve({}),
      extensionsList: () => Promise.resolve([]),
      onExtensionsChanged: () => () => {},
      onSettingChanged: () => () => {},
      onSettingsNavigate: () => () => {},
      onBrowserDataImported: () => () => {},
      isDefaultBrowser: () => Promise.resolve(false),
      checkForUpdates: () => Promise.resolve({ updateAvailable: false })
    };

    const dom = new JSDOM(inlinePageScripts(buildSettingsPage()), {
      runScripts: 'dangerously',
      pretendToBeVisual: true,
      beforeParse(window) {
        window.naptureAPI = new Proxy(api, {
          get(target, prop) {
            if (prop in target) return target[prop];
            return () => Promise.resolve(null);
          }
        });
        window.scrollTo = () => {};
      }
    });

    try {
      await new Promise((resolve) => setTimeout(resolve, 60));
      const document = dom.window.document;

      const resetSection = document.getElementById('sec-reset');
      const deleteBtn = document.getElementById('btn-delete-napture');
      expect(deleteBtn).not.toBeNull();
      expect(resetSection.contains(deleteBtn)).toBe(true);
      expect(deleteBtn.classList.contains('btn-danger')).toBe(true);
      // The Delete Napture row is the last row in Reset.
      expect(resetSection.lastElementChild.contains(deleteBtn)).toBe(true);

      const modal = document.getElementById('modal-delete-napture');
      const input = document.getElementById('delete-napture-input');
      const confirmBtn = document.getElementById('btn-confirm-delete-napture');
      const cancelBtn = document.getElementById('btn-cancel-delete-napture');
      expect(modal).not.toBeNull();
      expect(modal.style.display).not.toBe('flex');
      expect(confirmBtn.disabled).toBe(true);

      const items = Array.from(modal.querySelectorAll('.delete-napture-list li')).map((li) => li.textContent);
      expect(items).toEqual(expect.arrayContaining([
        'Settings', 'History', 'Bookmarks', 'Cookies', 'Saved logins',
        'Extensions', 'Downloads list', 'Cache', 'The Napture app itself'
      ]));
      expect(modal.textContent).toMatch(/cannot be undone/i);

      deleteBtn.click();
      expect(modal.style.display).toBe('flex');
      expect(confirmBtn.disabled).toBe(true);

      input.value = 'delete';
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      expect(confirmBtn.disabled).toBe(true);
      confirmBtn.click();
      expect(deleteNaptureMock).not.toHaveBeenCalled();

      input.value = 'DELETE';
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      expect(confirmBtn.disabled).toBe(false);

      cancelBtn.click();
      expect(modal.style.display).toBe('none');
      expect(confirmBtn.disabled).toBe(true);

      deleteBtn.click();
      input.value = 'DELETE';
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      confirmBtn.click();
      expect(deleteNaptureMock).toHaveBeenCalledWith('DELETE');
    } finally {
      dom.window.close();
    }
  });

  it('exposes deleteNapture in both the settings and in-tab preloads', () => {
    for (const file of ['settings-preload.js', 'tab-preload.js']) {
      const source = fs.readFileSync(path.resolve(__dirname, '../../napture', file), 'utf8');
      expect(source).toContain("deleteNapture: (confirmation) => ipcRenderer.invoke('delete-napture', confirmation)");
    }
  });

  it('has Delete Napture strings in all three locales', () => {
    const i18n = require('../../napture/i18n');
    const keys = [
      'delete_napture_label', 'delete_napture_desc', 'delete_napture_btn',
      'delete_napture_modal_title', 'delete_napture_modal_desc',
      'delete_napture_item_settings', 'delete_napture_item_history',
      'delete_napture_item_bookmarks', 'delete_napture_item_cookies',
      'delete_napture_item_logins', 'delete_napture_item_extensions',
      'delete_napture_item_downloads', 'delete_napture_item_cache',
      'delete_napture_item_app', 'delete_napture_warning',
      'delete_napture_confirm_prompt', 'delete_napture_confirm_placeholder',
      'delete_napture_confirm_btn', 'delete_napture_deleting'
    ];
    for (const lang of ['en-US', 'en-CA', 'cute']) {
      for (const key of keys) {
        expect(i18n.t(key, lang)).not.toBe(key);
      }
    }
  });
});
