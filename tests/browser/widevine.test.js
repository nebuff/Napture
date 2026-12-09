const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  collectCdmCandidates,
  findWidevineCdm,
  getPlatformSpecificDirectory,
  getWidevineStatus,
  inspectCdmDirectory,
  registerWidevineCdm,
  resetWidevineStatus,
  startWidevineComponents
} = require('../../napture/widevine');

const LIBRARY_NAMES = {
  darwin: 'libwidevinecdm.dylib',
  linux: 'libwidevinecdm.so',
  win32: 'widevinecdm.dll'
};

function writeCdm(directory, options = {}) {
  const platform = options.platform || 'linux';
  const arch = options.arch || 'x64';
  const platformDirectory = getPlatformSpecificDirectory(platform, arch);
  const manifest = {
    name: 'Widevine Content Decryption Module',
    version: options.version || '4.10.2891.0',
    'x-cdm-module-versions': options.moduleVersions || '4',
    'x-cdm-interface-versions': options.interfaceVersions || '10',
    'x-cdm-host-versions': options.hostVersions || '10',
    'x-cdm-codecs': 'vp8,vp09,avc1,av01'
  };
  if (options.withPlatforms !== false && platformDirectory) {
    manifest.platforms = [{ sub_package_path: `${platformDirectory}/` }];
  }

  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'manifest.json'), JSON.stringify(manifest));

  if (options.writeLibrary !== false) {
    const libraryDirectory = options.flat ? directory : path.join(directory, ...platformDirectory.split('/'));
    fs.mkdirSync(libraryDirectory, { recursive: true });
    fs.writeFileSync(path.join(libraryDirectory, LIBRARY_NAMES[platform]), '');
  }
  return directory;
}

describe('Widevine CDM support', () => {
  let tempRoot;

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-widevine-'));
    resetWidevineStatus();
  });

  afterEach(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  test('maps Electron platforms and architectures to CDM sub-package directories', () => {
    expect(getPlatformSpecificDirectory('linux', 'x64')).toBe('_platform_specific/linux_x64');
    expect(getPlatformSpecificDirectory('linux', 'arm64')).toBe('_platform_specific/linux_arm64');
    expect(getPlatformSpecificDirectory('win32', 'ia32')).toBe('_platform_specific/win_x86');
    expect(getPlatformSpecificDirectory('darwin', 'arm64')).toBe('_platform_specific/mac_arm64');
    expect(getPlatformSpecificDirectory('linux', 'mips')).toBeNull();
  });

  test('accepts a Chrome component layout with a platforms list', () => {
    const cdm = writeCdm(path.join(tempRoot, 'WidevineCdm'));

    const result = inspectCdmDirectory(cdm, { platform: 'linux', arch: 'x64' });

    expect(result).not.toBeNull();
    expect(result.version).toBe('4.10.2891.0');
    expect(result.directory).toBe(cdm);
    expect(result.libraryPath).toBe(path.join(cdm, '_platform_specific', 'linux_x64', 'libwidevinecdm.so'));
  });

  test('accepts a flat CDM whose library sits beside manifest.json', () => {
    const cdm = writeCdm(path.join(tempRoot, 'FlatWidevine'), { flat: true, withPlatforms: false });

    const result = inspectCdmDirectory(cdm, { platform: 'linux', arch: 'x64' });

    expect(result).not.toBeNull();
    expect(result.libraryPath).toBe(path.join(cdm, 'libwidevinecdm.so'));
  });

  test('rejects directories without the matching platform library', () => {
    const cdm = writeCdm(path.join(tempRoot, 'NoLibrary'), { writeLibrary: false });

    expect(inspectCdmDirectory(cdm, { platform: 'linux', arch: 'x64' })).toBeNull();
  });

  test('rejects manifests that Chromium would not accept', () => {
    const wrongModule = writeCdm(path.join(tempRoot, 'WrongModule'), { moduleVersions: '3' });
    const noCodecs = writeCdm(path.join(tempRoot, 'NoCodecs'));
    const manifestPath = path.join(noCodecs, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    delete manifest['x-cdm-codecs'];
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));

    expect(inspectCdmDirectory(wrongModule, { platform: 'linux', arch: 'x64' })).toBeNull();
    expect(inspectCdmDirectory(noCodecs, { platform: 'linux', arch: 'x64' })).toBeNull();
  });

  test('prefers an explicit CDM over an installed one', () => {
    const explicitCdm = writeCdm(path.join(tempRoot, 'explicit', 'WidevineCdm'), { version: '4.10.100.0' });
    const bundledCdm = writeCdm(path.join(tempRoot, 'napture', 'build', 'widevine'), { version: '4.10.200.0' });

    const result = findWidevineCdm({
      platform: 'linux',
      arch: 'x64',
      env: { NAPTURE_WIDEVINE_CDM_PATH: explicitCdm },
      execPath: path.join(tempRoot, 'app', 'Napture'),
      appPath: path.join(tempRoot, 'napture'),
      includeSystemBrowsers: false
    });

    expect(result).not.toBeNull();
    expect(result.directory).toBe(explicitCdm);
    expect(result.source).toBe('NAPTURE_WIDEVINE_CDM_PATH');
    expect(result.version).toBe('4.10.100.0');
    expect(bundledCdm).toBeTruthy();
  });

  test('picks the newest version from a component-updater style directory', () => {
    const staging = path.join(tempRoot, 'napture', 'build', 'widevine');
    writeCdm(path.join(staging, '4.10.100.0'), { version: '4.10.100.0' });
    const newest = writeCdm(path.join(staging, '4.10.200.0'), { version: '4.10.200.0' });

    const result = findWidevineCdm({
      platform: 'linux',
      arch: 'x64',
      env: {},
      execPath: path.join(tempRoot, 'app', 'Napture'),
      appPath: path.join(tempRoot, 'napture'),
      includeSystemBrowsers: false
    });

    expect(result).not.toBeNull();
    expect(result.directory).toBe(newest);
    expect(result.version).toBe('4.10.200.0');
  });

  test('looks in the Chromium user-data component directory on Linux', () => {
    const configHome = path.join(tempRoot, 'config');
    const expected = path.join(configHome, 'google-chrome', 'WidevineCdm', '4.10.2891.0');
    writeCdm(expected);

    const candidates = collectCdmCandidates({
      platform: 'linux',
      arch: 'x64',
      env: { XDG_CONFIG_HOME: configHome },
      execPath: path.join(tempRoot, 'app', 'Napture'),
      appPath: path.join(tempRoot, 'napture'),
      homeDir: path.join(tempRoot, 'home'),
      includeSystemBrowsers: true
    });

    expect(candidates.map((candidate) => candidate.directory)).toContain(expected);
  });

  test('packaged apps only use the CDM directory beside the executable', () => {
    const executableDirectory = path.join(tempRoot, 'app');
    const bundledCdm = writeCdm(path.join(executableDirectory, 'WidevineCdm'), { version: '4.10.300.0' });
    const explicitCdm = writeCdm(path.join(tempRoot, 'explicit', 'WidevineCdm'), { version: '4.10.999.0' });

    const result = findWidevineCdm({
      platform: 'linux',
      arch: 'x64',
      env: { NAPTURE_WIDEVINE_CDM_PATH: explicitCdm },
      execPath: path.join(executableDirectory, 'Napture'),
      appPath: path.join(tempRoot, 'napture'),
      isPackaged: true,
      includeSystemBrowsers: true
    });

    expect(result).not.toBeNull();
    expect(result.directory).toBe(bundledCdm);
    expect(result.source).toBe('bundled');
    expect(result.version).toBe('4.10.300.0');
  });

  test('registers a discovered CDM for an unpackaged app', () => {
    const cdm = writeCdm(path.join(tempRoot, 'explicit', 'WidevineCdm'));
    const appendSwitch = jest.fn();
    const logger = { log: jest.fn(), warn: jest.fn() };

    const result = registerWidevineCdm({
      platform: 'linux',
      arch: 'x64',
      env: { NAPTURE_WIDEVINE_CDM_PATH: cdm },
      execPath: path.join(tempRoot, 'app', 'Napture'),
      appPath: path.join(tempRoot, 'napture'),
      includeSystemBrowsers: false,
      logger,
      app: { isPackaged: false, commandLine: { appendSwitch } }
    });

    expect(result).not.toBeNull();
    expect(result.version).toBe('4.10.2891.0');
    expect(appendSwitch).toHaveBeenCalledWith('widevine-cdm-path', cdm);
    expect(logger.warn).not.toHaveBeenCalled();
    expect(getWidevineStatus()).toMatchObject({
      version: '4.10.2891.0',
      source: 'NAPTURE_WIDEVINE_CDM_PATH',
      platform: process.platform,
      disabled: false,
      componentUpdater: false
    });
  });

  test('does not append the path switch for a packaged app', () => {
    writeCdm(path.join(tempRoot, 'app', 'WidevineCdm'));
    const appendSwitch = jest.fn();
    const logger = { log: jest.fn(), warn: jest.fn() };

    const result = registerWidevineCdm({
      platform: 'linux',
      arch: 'x64',
      env: {},
      execPath: path.join(tempRoot, 'app', 'Napture'),
      appPath: path.join(tempRoot, 'napture'),
      includeSystemBrowsers: true,
      logger,
      app: { isPackaged: true, commandLine: { appendSwitch } }
    });

    expect(result).not.toBeNull();
    expect(appendSwitch).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  test('reports a missing CDM once instead of failing startup', () => {
    const logger = { log: jest.fn(), warn: jest.fn() };

    const result = registerWidevineCdm({
      platform: 'linux',
      arch: 'x64',
      env: {},
      execPath: path.join(tempRoot, 'app', 'Napture'),
      appPath: path.join(tempRoot, 'napture'),
      includeSystemBrowsers: false,
      logger,
      app: { isPackaged: false, commandLine: { appendSwitch: jest.fn() } }
    });

    expect(result).toBeNull();
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn.mock.calls[0][0]).toContain('No Widevine CDM found');
  });

  test('packaging places the CDM beside the executable where it can be signed', () => {
    const pkg = require('../../package.json');

    expect(pkg.build.win.extraFiles).toEqual([{ from: 'napture/build/widevine', to: 'WidevineCdm' }]);
    expect(pkg.build.linux.extraFiles).toEqual([{ from: 'napture/build/widevine', to: 'WidevineCdm' }]);
    // macOS cannot bundle the CDM: codesign treats everything inside
    // Contents/MacOS as nested code, so the CDM's manifest.json fails the
    // ad-hoc signature ("code object is not signed at all"). macOS builds get
    // the CDM from the ECS component updater instead.
    expect(pkg.build.mac.extraFiles).toBeUndefined();
  });

  test('packaging uses the Content Security runtime that installs the CDM', () => {
    const pkg = require('../../package.json');

    expect(pkg.build.electronVersion).toBe('46.0.0-alpha.15+wvcus');
    expect(pkg.build.electronDownload).toEqual({
      mirror: 'https://github.com/castlabs/electron-releases/releases/download/'
    });
  });

  describe('component updater', () => {
    test('does nothing on stock Electron without the components API', async () => {
      await expect(startWidevineComponents(undefined)).resolves.toBeNull();
      await expect(startWidevineComponents({})).resolves.toBeNull();
    });

    test('starts the CDM install and reports the installed version', async () => {
      const logger = { log: jest.fn(), warn: jest.fn() };
      const whenReady = jest.fn().mockResolvedValue([{ id: 'widevine-cdm', version: '4.10.2891.0' }]);

      const result = await startWidevineComponents({ whenReady }, { logger });

      expect(result).toEqual([{ id: 'widevine-cdm', version: '4.10.2891.0' }]);
      expect(whenReady).toHaveBeenCalledTimes(1);
      expect(logger.log.mock.calls[0][0]).toContain('4.10.2891.0');
      expect(getWidevineStatus()).toMatchObject({
        version: '4.10.2891.0',
        source: 'component-updater',
        pending: false,
        error: null
      });
    });

    test('continues startup when the CDM install fails', async () => {
      const logger = { log: jest.fn(), warn: jest.fn() };
      const whenReady = jest.fn().mockRejectedValue(new Error('offline'));

      await expect(startWidevineComponents({ whenReady }, { logger })).resolves.toBeNull();

      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('CDM installation failed'), 'offline');
      expect(getWidevineStatus()).toMatchObject({ pending: false, version: null, error: 'offline' });
    });

    test('does not wait forever when the component service hangs', async () => {
      const logger = { log: jest.fn(), warn: jest.fn() };
      const whenReady = jest.fn().mockReturnValue(new Promise(() => {}));

      const result = await startWidevineComponents({ whenReady }, { logger, timeoutMs: 5 });

      expect(result).toBeNull();
      expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('did not finish within 5ms'));
      expect(getWidevineStatus()).toMatchObject({
        pending: false,
        version: null,
        error: 'CDM installation did not finish within 5ms'
      });
    });
  });

  test('honours NAPTURE_DISABLE_WIDEVINE', () => {
    writeCdm(path.join(tempRoot, 'explicit', 'WidevineCdm'));
    const appendSwitch = jest.fn();

    const result = registerWidevineCdm({
      platform: 'linux',
      arch: 'x64',
      env: {
        NAPTURE_WIDEVINE_CDM_PATH: path.join(tempRoot, 'explicit', 'WidevineCdm'),
        NAPTURE_DISABLE_WIDEVINE: '1'
      },
      execPath: path.join(tempRoot, 'app', 'Napture'),
      appPath: path.join(tempRoot, 'napture'),
      includeSystemBrowsers: false,
      logger: { log: jest.fn(), warn: jest.fn() },
      app: { isPackaged: false, commandLine: { appendSwitch } }
    });

    expect(result).toBeNull();
    expect(appendSwitch).not.toHaveBeenCalled();
    expect(getWidevineStatus()).toMatchObject({ disabled: true, version: null });
  });
});
