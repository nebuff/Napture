const fs = require('fs');
const os = require('os');
const path = require('path');

const { artifactName, stageMacBundle, stageRuntime } = require('../../scripts/package-native');

describe('native engine packaging', () => {
  test('names artifacts like the other release assets', () => {
    expect(artifactName('0.22.11-beta', 'win32', 'x64'))
      .toBe('napture-native-0.22.11-beta-x64-windows.zip');
    expect(artifactName('0.22.11-beta', 'linux', 'arm64'))
      .toBe('napture-native-0.22.11-beta-arm64-linux.zip');
    expect(artifactName('1.0.0', 'darwin', 'arm64'))
      .toBe('napture-native-1.0.0-arm64-macos.zip');
    expect(artifactName('1.0.0', 'darwin', 'x64'))
      .toBe('napture-native-1.0.0-x64-macos.zip');
  });

  test('the macOS build compiles a helper with bundle rpaths', () => {
    const fs = require('fs');
    const cmake = fs.readFileSync(
      path.resolve(__dirname, '../../napture/src/native/CMakeLists.txt'),
      'utf8'
    );

    expect(cmake).toContain('add_executable(napture_helper helper_main.cpp)');
    expect(cmake).toContain('INSTALL_RPATH "@executable_path/../Frameworks"');
    expect(cmake).toContain('INSTALL_RPATH "@executable_path/../../../../Frameworks"');
  });

  test('stages a macOS .app with the CEF helper bundles', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-native-mac-'));
    const cefDir = path.join(tmp, 'cef_binary_1.0+abc+chromium-160.0.8168.0_macosarm64_minimal');
    const frameworkDir = path.join(cefDir, 'Release', 'Chromium Embedded Framework.framework');
    fs.mkdirSync(path.join(frameworkDir, 'Resources'), { recursive: true });
    fs.writeFileSync(path.join(frameworkDir, 'Chromium Embedded Framework'), 'framework');
    fs.writeFileSync(path.join(frameworkDir, 'Resources', 'icudtl.dat'), 'data');

    const binaryPath = path.join(tmp, 'napture-native');
    const helperPath = path.join(tmp, 'napture_helper');
    fs.writeFileSync(binaryPath, 'binary');
    fs.writeFileSync(helperPath, 'helper');
    const stageDir = path.join(tmp, 'stage');

    try {
      stageMacBundle({ cefDir, binaryPath, helperPath, stageDir, version: '0.22.11-beta', arch: 'arm64' });

      const appDir = path.join(stageDir, 'Napture.app', 'Contents');
      expect(fs.readFileSync(path.join(appDir, 'MacOS', 'napture-native'), 'utf8')).toBe('binary');
      expect(fs.readFileSync(path.join(appDir, 'Info.plist'), 'utf8')).toContain('com.napture.native');

      for (const suffix of ['', ' (GPU)', ' (Plugin)', ' (Renderer)']) {
        const name = `napture-native Helper${suffix}`;
        const helperDir = path.join(appDir, 'Frameworks', `${name}.app`, 'Contents');
        expect(fs.existsSync(path.join(helperDir, 'MacOS', name))).toBe(true);
        expect(fs.readFileSync(path.join(helperDir, 'Info.plist'), 'utf8'))
          .toContain('LSBackgroundOnly');
      }

      expect(fs.existsSync(path.join(appDir, 'Frameworks', 'Chromium Embedded Framework.framework', 'Chromium Embedded Framework'))).toBe(true);
      expect(fs.readFileSync(path.join(appDir, 'Frameworks', 'Chromium Embedded Framework.framework', 'Resources', 'icudtl.dat'), 'utf8')).toBe('data');
      expect(fs.existsSync(path.join(appDir, 'Resources', 'renderer', 'index.html'))).toBe(true);
      expect(fs.existsSync(path.join(appDir, 'Resources', 'newebx', 'chrome', 'userChrome.css'))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  test('stages the runtime, the UI and a launcher', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-native-'));
    const cefDir = path.join(tmp, 'cef_binary_1.0+abc+chromium-160.0.8168.0_linux64_minimal');
    const releaseDir = path.join(cefDir, 'Release');
    const resourcesDir = path.join(cefDir, 'Resources');
    fs.mkdirSync(releaseDir, { recursive: true });
    fs.mkdirSync(resourcesDir, { recursive: true });
    fs.writeFileSync(path.join(releaseDir, 'libcef.so'), 'lib');
    fs.writeFileSync(path.join(releaseDir, 'libcef.so.pdb'), 'build only');
    fs.writeFileSync(path.join(resourcesDir, 'icudtl.dat'), 'data');

    const binaryPath = path.join(tmp, 'napture-native');
    fs.writeFileSync(binaryPath, 'binary');
    const stageDir = path.join(tmp, 'stage');

    try {
      stageRuntime({
        cefDir,
        binaryPath,
        stageDir,
        version: '0.22.11-beta',
        platform: 'linux',
        arch: 'x64'
      });

      expect(fs.readFileSync(path.join(stageDir, 'napture-native'), 'utf8')).toBe('binary');
      expect(fs.readFileSync(path.join(stageDir, 'libcef.so'), 'utf8')).toBe('lib');
      expect(fs.existsSync(path.join(stageDir, 'libcef.so.pdb'))).toBe(false);
      expect(fs.readFileSync(path.join(stageDir, 'icudtl.dat'), 'utf8')).toBe('data');

      // The CEF shell serves napture:// and ne:// relative to its working directory.
      expect(fs.existsSync(path.join(stageDir, 'renderer', 'index.html'))).toBe(true);
      expect(fs.existsSync(path.join(stageDir, 'newebx', 'chrome', 'userChrome.css'))).toBe(true);

      const launcher = path.join(stageDir, 'run.sh');
      expect(fs.existsSync(launcher)).toBe(true);
      expect(fs.statSync(launcher).mode & 0o111).not.toBe(0);
      expect(fs.readFileSync(path.join(stageDir, 'README.txt'), 'utf8'))
        .toContain('Chromium 160.0.8168.0');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
