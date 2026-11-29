// Builds the native CEF engine for the host platform and packages it as a
// standalone release asset. The Electron installers stay lean; this zip ships
// next to them in the same GitHub release.
//
//   npm run dist:native                        build + package into dist/
//   node scripts/package-native.js --dry-run   print the artifact name only
//
// Windows/Linux get a flat folder with a launcher; macOS gets Napture.app with
// the four CEF helper bundles and is ad-hoc signed. Requires cmake and a C/C++
// toolchain. build-native-engine.js downloads the matching CEF distribution
// into .deps/ first.
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const nativeSourceDir = path.join(rootDir, 'napture', 'src', 'native');
const buildDir = path.join(rootDir, 'napture', 'build', 'native');
const distDir = path.join(rootDir, 'dist');

const MACOS_BUNDLE_ID = 'com.napture.native';
const MACOS_MINIMUM_VERSION = '11.0';
const MACOS_FRAMEWORK = 'Chromium Embedded Framework.framework';
const MACOS_HELPERS = [
  { suffix: '', identifier: 'helper' },
  { suffix: ' (GPU)', identifier: 'helper.gpu' },
  { suffix: ' (Plugin)', identifier: 'helper.plugin' },
  { suffix: ' (Renderer)', identifier: 'helper.renderer' }
];

function platformSlug(platform = process.platform) {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'macos';
  if (platform === 'linux') return 'linux';
  return null;
}

function artifactName(version, platform = process.platform, arch = process.arch) {
  return `napture-native-${version}-${arch}-${platformSlug(platform) || platform}.zip`;
}

function readVersion() {
  return JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8')).version;
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: rootDir, ...options });
  if (result.error) {
    throw new Error(`could not run ${command}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    process.exit(result.status === null ? 1 : result.status);
  }
}

function runOptional(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: rootDir });
  if (result.error || result.status !== 0) {
    console.warn(`[!] ${command} ${args.join(' ')} exited with ${result.status}`);
  }
}

// The CEF distribution the build was configured against, read back from the
// CMakeLists that build-native-engine.js just wrote, e.g.
// .deps/cef_binary_158.0.6+g23f1736+chromium-158.0.8127.89_linux64_minimal
function findCefDir() {
  const cmakePath = path.join(nativeSourceDir, 'CMakeLists.txt');
  if (!fs.existsSync(cmakePath)) return null;

  const match = fs.readFileSync(cmakePath, 'utf8').match(/set\(CEF_ROOT\s+"([^"]+)"\)/);
  if (!match) return null;

  const resolved = path.resolve(
    nativeSourceDir,
    match[1].replace(/\$\{CMAKE_CURRENT_SOURCE_DIR\}/g, '.')
  );
  return fs.existsSync(resolved) ? resolved : null;
}

function findExecutable(dir, name) {
  const found = [];

  (function walk(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'CMakeFiles') continue;
        walk(full);
      } else if (entry.name === name) {
        found.push(full);
      }
    }
  })(dir);

  // Multi-config generators (Visual Studio, Xcode) put the release build in a
  // Release/ subdirectory; prefer it if several configurations were built.
  return found.sort((a, b) => {
    const releaseA = a.includes(`${path.sep}Release${path.sep}`) ? 1 : 0;
    const releaseB = b.includes(`${path.sep}Release${path.sep}`) ? 1 : 0;
    return releaseB - releaseA;
  })[0] || null;
}

function findBinary(dir) {
  return findExecutable(dir, process.platform === 'win32' ? 'napture-native.exe' : 'napture-native');
}

function chromiumVersionFromCefDir(cefDir) {
  const match = path.basename(cefDir).match(/chromium-([0-9.]+)_/);
  return match ? match[1] : 'unknown';
}

function copyEntries(sourceDir, targetDir, skip) {
  if (!fs.existsSync(sourceDir)) return;
  fs.mkdirSync(targetDir, { recursive: true });
  for (const entry of fs.readdirSync(sourceDir)) {
    if (skip(entry)) continue;
    fs.cpSync(path.join(sourceDir, entry), path.join(targetDir, entry), { recursive: true });
  }
}

function writeText(file, contents) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents, 'utf8');
}

function stageRuntime({ cefDir, binaryPath, stageDir, version, platform = process.platform, arch = process.arch }) {
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  // Runtime libraries and resources. .pdb/.lib/.exp are build-time only.
  const skipBuildArtifacts = (name) => /\.(pdb|lib|exp)$/i.test(name);
  copyEntries(path.join(cefDir, 'Release'), stageDir, skipBuildArtifacts);
  copyEntries(path.join(cefDir, 'Resources'), stageDir, () => false);

  const binaryName = path.basename(binaryPath);
  fs.copyFileSync(binaryPath, path.join(stageDir, binaryName));
  if (platform !== 'win32') fs.chmodSync(path.join(stageDir, binaryName), 0o755);

  // The native shell serves napture:// and ne:// from its working directory.
  fs.cpSync(path.join(rootDir, 'napture', 'renderer'), path.join(stageDir, 'renderer'), { recursive: true });
  fs.cpSync(path.join(rootDir, 'napture', 'newebx'), path.join(stageDir, 'newebx'), { recursive: true });

  const chromiumVersion = chromiumVersionFromCefDir(cefDir);
  if (platform === 'win32') {
    writeText(path.join(stageDir, 'run.bat'), '@echo off\r\ncd /d "%~dp0"\r\nnapture-native.exe %*\r\n');
  } else {
    const launcher = path.join(stageDir, 'run.sh');
    writeText(launcher, '#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nexec ./napture-native "$@"\n');
    fs.chmodSync(launcher, 0o755);
  }

  writeText(path.join(stageDir, 'README.txt'),
    `Napture native engine ${version} (CEF / Chromium ${chromiumVersion})\n` +
    `Built for ${platform} ${arch}.\n\n` +
    'This is the CEF build of Napture, shipped next to the Electron installers.\n' +
    'It loads its UI from ./renderer, so keep the extracted files together and\n' +
    'start it through the launcher:\n\n' +
    `  ${platform === 'win32' ? 'run.bat' : './run.sh'}\n`
  );
}

function mainInfoPlist(version) {
  const coreVersion = version.replace(/-.*$/, '');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>Napture</string>
  <key>CFBundleExecutable</key>
  <string>napture-native</string>
  <key>CFBundleIdentifier</key>
  <string>${MACOS_BUNDLE_ID}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Napture</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${coreVersion}</string>
  <key>CFBundleVersion</key>
  <string>${coreVersion}</string>
  <key>LSFileQuarantineEnabled</key>
  <true/>
  <key>LSMinimumSystemVersion</key>
  <string>${MACOS_MINIMUM_VERSION}</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>NSPrincipalClass</key>
  <string>NSApplication</string>
  <key>NSSupportsAutomaticGraphicsSwitching</key>
  <true/>
</dict>
</plist>
`;
}

function helperInfoPlist(name, identifier, version) {
  const coreVersion = version.replace(/-.*$/, '');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>${name}</string>
  <key>CFBundleIdentifier</key>
  <string>${MACOS_BUNDLE_ID}.${identifier}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>${name}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${coreVersion}</string>
  <key>CFBundleVersion</key>
  <string>${coreVersion}</string>
  <key>LSBackgroundOnly</key>
  <true/>
  <key>LSMinimumSystemVersion</key>
  <string>${MACOS_MINIMUM_VERSION}</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
`;
}

function stageMacBundle({ cefDir, binaryPath, helperPath, stageDir, version, arch }) {
  fs.rmSync(stageDir, { recursive: true, force: true });

  const appDir = path.join(stageDir, 'Napture.app');
  const contentsDir = path.join(appDir, 'Contents');
  const macosDir = path.join(contentsDir, 'MacOS');
  const frameworksDir = path.join(contentsDir, 'Frameworks');
  const resourcesDir = path.join(contentsDir, 'Resources');
  for (const dir of [macosDir, frameworksDir, resourcesDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const mainBinary = path.join(macosDir, 'napture-native');
  fs.copyFileSync(binaryPath, mainBinary);
  fs.chmodSync(mainBinary, 0o755);

  // CEF locates its helpers by the main executable name:
  // Contents/Frameworks/napture-native Helper(.app| (GPU).app| ...).
  for (const helper of MACOS_HELPERS) {
    const name = `napture-native Helper${helper.suffix}`;
    const bundleDir = path.join(frameworksDir, `${name}.app`);
    const helperMacOS = path.join(bundleDir, 'Contents', 'MacOS');
    fs.mkdirSync(helperMacOS, { recursive: true });

    const helperBinary = path.join(helperMacOS, name);
    fs.copyFileSync(helperPath, helperBinary);
    fs.chmodSync(helperBinary, 0o755);

    writeText(
      path.join(bundleDir, 'Contents', 'Info.plist'),
      helperInfoPlist(name, helper.identifier, version)
    );
  }

  fs.cpSync(
    path.join(cefDir, 'Release', MACOS_FRAMEWORK),
    path.join(frameworksDir, MACOS_FRAMEWORK),
    { recursive: true }
  );

  // CEF's paks/icudtl live inside the framework's own Resources/ directory.
  // Only the Napture UI belongs in the app bundle's Contents/Resources.
  fs.cpSync(path.join(rootDir, 'napture', 'renderer'), path.join(resourcesDir, 'renderer'), { recursive: true });
  fs.cpSync(path.join(rootDir, 'napture', 'newebx'), path.join(resourcesDir, 'newebx'), { recursive: true });

  writeText(path.join(contentsDir, 'Info.plist'), mainInfoPlist(version));

  writeText(path.join(stageDir, 'README.txt'),
    `Napture native engine ${version} (CEF / Chromium ${chromiumVersionFromCefDir(cefDir)})\n` +
    `Built for macos ${arch}.\n\n` +
    'Open Napture.app. It is ad-hoc signed; if macOS blocks the first launch,\n' +
    'right-click it and choose Open, or clear the quarantine flag:\n\n' +
    '  xattr -dr com.apple.quarantine Napture.app\n'
  );
}

function zipDirectory(stageDir, zipPath) {
  fs.rmSync(zipPath, { force: true });
  if (process.platform === 'win32') {
    const quote = (value) => value.replace(/'/g, "''");
    run('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `Compress-Archive -Path '${quote(stageDir)}\\*' -DestinationPath '${quote(zipPath)}' -Force`
    ]);
  } else {
    // -y stores symlinks as symlinks; the CEF framework relies on them.
    run('zip', ['-r', '-q', '-y', zipPath, '.'], { cwd: stageDir });
  }
}

function main() {
  const version = readVersion();
  const platform = process.platform;
  const arch = process.arch;
  const artifact = artifactName(version, platform, arch);

  if (process.argv.includes('--dry-run')) {
    console.log(artifact);
    return;
  }

  if (!platformSlug(platform)) {
    throw new Error(`unsupported platform for the native engine: ${platform}`);
  }

  fs.mkdirSync(distDir, { recursive: true });

  console.log('\n[1/4] Preparing the CEF distribution...');
  run(process.execPath, [path.join(__dirname, 'build-native-engine.js')]);

  console.log('\n[2/4] Configuring CMake...');
  const configureArgs = ['-S', nativeSourceDir, '-B', buildDir, '-DCMAKE_BUILD_TYPE=Release'];
  // CEF's CMake detection does not recognize aarch64 on Linux and would add
  // x86-64 flags such as -m64. Pin arm64 on every OS before find_package(CEF).
  if (arch === 'arm64') {
    configureArgs.push('-DPROJECT_ARCH=arm64');
  }
  // Pin the Visual Studio platform so an arm64 runner does not fall back to
  // the x64 toolchain. Ninja and other single-config generators reject -A.
  const generator = process.env.CMAKE_GENERATOR || '';
  if (platform === 'win32' && (!generator || /visual studio/i.test(generator))) {
    configureArgs.push('-A', arch === 'arm64' ? 'ARM64' : 'x64');
  }
  run('cmake', configureArgs);

  console.log('\n[3/4] Building napture-native...');
  const targets = platform === 'darwin' ? ['napture-native', 'napture_helper'] : ['napture-native'];
  // The CEF wrapper translation units are memory-heavy. Building all four in
  // parallel can exhaust a 16 GB Linux runner (the runner is killed mid-build)
  // and the 7 GB macOS arm64 runner. Two jobs is stable and still parallel;
  // CMAKE_BUILD_PARALLEL_LEVEL can override it for larger machines.
  const parallel = process.env.CMAKE_BUILD_PARALLEL_LEVEL || '2';
  run('cmake', ['--build', buildDir, '--config', 'Release', '--target', ...targets, '--parallel', parallel]);

  const binaryPath = findBinary(buildDir);
  if (!binaryPath) {
    throw new Error(`napture-native was not found under ${path.relative(rootDir, buildDir)}`);
  }
  const cefDir = findCefDir();
  if (!cefDir) {
    throw new Error('the CEF distribution configured in napture/src/native/CMakeLists.txt is missing');
  }

  console.log('\n[4/4] Packaging the native engine...');
  const stageDir = path.join(distDir, 'native', artifact.replace(/\.zip$/, ''));

  if (platform === 'darwin') {
    const helperPath = findExecutable(buildDir, 'napture_helper');
    if (!helperPath) {
      throw new Error(`napture_helper was not found under ${path.relative(rootDir, buildDir)}`);
    }
    stageMacBundle({ cefDir, binaryPath, helperPath, stageDir, version, arch });

    const appDir = path.join(stageDir, 'Napture.app');
    console.log('Signing Napture.app (ad-hoc)...');
    run('codesign', ['--force', '--deep', '--sign', '-', appDir]);
    runOptional('codesign', ['--verify', '--deep', '--strict', appDir]);
  } else {
    stageRuntime({ cefDir, binaryPath, stageDir, version, platform, arch });
  }

  const zipPath = path.join(distDir, artifact);
  zipDirectory(stageDir, zipPath);
  console.log(`[OK] Native engine packaged: dist/${artifact}`);
}

if (require.main === module) {
  try {
    main();
  } catch (err) {
    console.error(`[X] ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  artifactName,
  findCefDir,
  stageMacBundle,
  stageRuntime
};
