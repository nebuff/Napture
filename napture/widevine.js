// Widevine CDM discovery and registration.
//
// Spotify, Netflix and other DRM services play protected media through the
// Encrypted Media Extensions API, which needs a Widevine Content Decryption
// Module. Electron does not ship or download one, but it can load a CDM
// directory that already exists on the machine:
//
//   - unpackaged apps: --widevine-cdm-path=<directory containing manifest.json>
//   - packaged apps:   <executable directory>/WidevineCdm, loaded automatically
//
// This module finds a CDM from Napture's build staging directory, an explicit
// environment variable, or a Chromium-based browser the user already has
// installed, then advertises it before any tab renderer starts. Packaged
// builds cannot use a path outside the installation, so they must ship the
// directory beside the executable (see napture/build/widevine/README.md).
// Widevine CDM files are licensed; obtain the files and the required
// redistribution licence from Widevine before bundling them.

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const CDM_DIRECTORY_NAME = 'WidevineCdm';
const MANIFEST_FILE_NAME = 'manifest.json';
const CDM_LIBRARY_NAMES = {
  darwin: 'libwidevinecdm.dylib',
  linux: 'libwidevinecdm.so',
  win32: 'widevinecdm.dll'
};
// Chromium only accepts CDM manifests that implement this module/interface/host
// generation (media::kCdmModuleVersion, kCdmInterfaceVersion, kCdmHostVersion).
const CDM_MODULE_VERSION = '4';
const CDM_INTERFACE_VERSION = '10';
const CDM_HOST_VERSION = '10';

const PRIORITY_EXPLICIT = 0;
const PRIORITY_BUNDLED = 1;
const PRIORITY_SYSTEM = 2;

// The component updater normally finishes in seconds. A slow or blocked
// download must not keep the browser from opening on first launch.
const DEFAULT_COMPONENT_TIMEOUT_MS = 20000;

// Runtime state for the Settings > About status row. One CDM is active per
// process, so a module-level snapshot is enough.
const widevineStatus = {
  checked: false,
  disabled: false,
  componentUpdater: false,
  pending: false,
  version: null,
  source: null,
  path: null,
  error: null
};

const PLATFORM_SPECIFIC_DIRECTORIES = {
  darwin: { arm64: 'mac_arm64', x64: 'mac_x64' },
  linux: { arm: 'linux_arm', arm64: 'linux_arm64', ia32: 'linux_x86', x64: 'linux_x64' },
  win32: { arm64: 'win_arm64', ia32: 'win_x86', x64: 'win_x64' }
};

function isDirectory(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch (e) {
    return false;
  }
}

function isFile(target) {
  try {
    return fs.statSync(target).isFile();
  } catch (e) {
    return false;
  }
}

function listDirectories(directory) {
  try {
    return fs.readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => path.join(directory, entry.name))
      .sort();
  } catch (e) {
    return [];
  }
}

function getPlatformSpecificDirectory(platform = process.platform, arch = process.arch) {
  const directories = PLATFORM_SPECIFIC_DIRECTORIES[platform];
  const directory = directories && directories[arch];
  return directory ? path.posix.join('_platform_specific', directory) : null;
}

function supportsCdmVersion(value, expected) {
  if (typeof value !== 'string') return false;
  return value.split(',').some((part) => part.trim() === expected);
}

function isCompatibleManifest(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) return false;
  if (typeof manifest.version !== 'string' || !/^\d+(?:\.\d+){0,3}$/.test(manifest.version)) return false;
  if (!supportsCdmVersion(manifest['x-cdm-module-versions'], CDM_MODULE_VERSION)) return false;
  if (!supportsCdmVersion(manifest['x-cdm-interface-versions'], CDM_INTERFACE_VERSION)) return false;
  if (!supportsCdmVersion(manifest['x-cdm-host-versions'], CDM_HOST_VERSION)) return false;
  return typeof manifest['x-cdm-codecs'] === 'string' && manifest['x-cdm-codecs'].trim().length > 0;
}

function getLibraryDirectories(directory, manifest, platform, arch) {
  const directories = [];

  // Chrome's component manifests list the platform sub-package explicitly.
  const platforms = Array.isArray(manifest.platforms) ? manifest.platforms : [];
  const platformDirectory = getPlatformSpecificDirectory(platform, arch);
  for (const entry of platforms) {
    if (!entry || typeof entry.sub_package_path !== 'string') continue;
    const candidate = entry.sub_package_path.replace(/\\/g, '/').replace(/\/+$/, '');
    if (platformDirectory && candidate === platformDirectory) {
      directories.push(path.resolve(directory, entry.sub_package_path));
      break;
    }
  }

  // Flat bundles (and manifests without a platforms list) keep the library in
  // the platform directory, or directly in the CDM root.
  if (platformDirectory) {
    directories.push(path.join(directory, ...platformDirectory.split('/')));
  }
  directories.push(directory);

  return directories;
}

/**
 * Read and validate a directory that contains a Widevine CDM.
 * Returns { directory, libraryPath, manifest, version } or null.
 */
function inspectCdmDirectory(directory, options = {}) {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  if (typeof directory !== 'string' || directory.length === 0) return null;

  const resolvedDirectory = path.resolve(directory);
  if (!isDirectory(resolvedDirectory)) return null;

  const manifestPath = path.join(resolvedDirectory, MANIFEST_FILE_NAME);
  if (!isFile(manifestPath)) return null;

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    return null;
  }
  if (!isCompatibleManifest(manifest)) return null;

  const libraryName = CDM_LIBRARY_NAMES[platform];
  if (!libraryName) return null;

  const libraryPath = getLibraryDirectories(resolvedDirectory, manifest, platform, arch)
    .map((libraryDirectory) => path.join(libraryDirectory, libraryName))
    .find(isFile);
  if (!libraryPath) return null;

  return {
    directory: resolvedDirectory,
    libraryPath,
    manifest,
    version: manifest.version
  };
}

function compareVersions(left, right) {
  const leftParts = String(left).split('.').map((part) => parseInt(part, 10) || 0);
  const rightParts = String(right).split('.').map((part) => parseInt(part, 10) || 0);
  const length = Math.max(leftParts.length, rightParts.length);
  for (let i = 0; i < length; i++) {
    const difference = (leftParts[i] || 0) - (rightParts[i] || 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

function addCandidate(candidates, directory, source, priority) {
  if (!directory) return;
  const normalized = path.resolve(directory);
  if (candidates.some((candidate) => candidate.directory === normalized)) return;
  candidates.push({ directory: normalized, source, priority });
}

// A component-updater directory holds one directory per installed version.
// System browser installs usually keep manifest.json directly inside it.
function addComponentRoot(candidates, directory, source, priority) {
  addCandidate(candidates, directory, source, priority);
  for (const versionDirectory of listDirectories(directory)) {
    addCandidate(candidates, versionDirectory, source, priority);
  }
}

// Chrome/Edge/Brave install version directories, each with a WidevineCdm
// component directory inside.
function addApplicationRoot(candidates, applicationDirectory, source, priority) {
  for (const versionDirectory of listDirectories(applicationDirectory)) {
    addCandidate(candidates, path.join(versionDirectory, CDM_DIRECTORY_NAME), source, priority);
  }
}

function addLinuxCandidates(candidates, env, homeDir) {
  const installs = [
    ['/opt/google/chrome/WidevineCdm', 'Google Chrome'],
    ['/opt/google/chrome-beta/WidevineCdm', 'Google Chrome Beta'],
    ['/opt/google/chrome-unstable/WidevineCdm', 'Google Chrome Unstable'],
    ['/opt/microsoft/msedge/WidevineCdm', 'Microsoft Edge'],
    ['/opt/microsoft/msedge-beta/WidevineCdm', 'Microsoft Edge Beta'],
    ['/opt/brave.com/brave/WidevineCdm', 'Brave'],
    ['/usr/lib/chromium/WidevineCdm', 'Chromium'],
    ['/usr/lib/chromium-browser/WidevineCdm', 'Chromium'],
    ['/usr/lib64/chromium/WidevineCdm', 'Chromium'],
    ['/usr/lib64/chromium-browser/WidevineCdm', 'Chromium']
  ];
  for (const [directory, source] of installs) {
    addComponentRoot(candidates, directory, source, PRIORITY_SYSTEM);
  }

  const configHome = env.XDG_CONFIG_HOME || path.join(homeDir, '.config');
  const components = [
    ['google-chrome', 'Google Chrome'],
    ['google-chrome-beta', 'Google Chrome Beta'],
    ['chromium', 'Chromium'],
    ['microsoft-edge', 'Microsoft Edge'],
    ['BraveSoftware/Brave-Browser', 'Brave']
  ];
  for (const [relativePath, source] of components) {
    const directory = path.join(configHome, ...relativePath.split('/'), CDM_DIRECTORY_NAME);
    addComponentRoot(candidates, directory, source, PRIORITY_SYSTEM);
  }
}

function addWindowsCandidates(candidates, env) {
  const programRoots = [
    env.ProgramFiles,
    env['ProgramFiles(x86)'],
    env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Programs') : null
  ].filter(Boolean);

  const installs = [
    [['Google', 'Chrome', 'Application'], 'Google Chrome'],
    [['Microsoft', 'Edge', 'Application'], 'Microsoft Edge'],
    [['BraveSoftware', 'Brave-Browser', 'Application'], 'Brave'],
    [['Chromium', 'Application'], 'Chromium']
  ];
  for (const programRoot of programRoots) {
    for (const [segments, source] of installs) {
      addApplicationRoot(candidates, path.join(programRoot, ...segments), source, PRIORITY_SYSTEM);
    }
  }

  if (env.LOCALAPPDATA) {
    const components = [
      [['Google', 'Chrome', 'User Data'], 'Google Chrome'],
      [['Chromium', 'User Data'], 'Chromium'],
      [['Microsoft', 'Edge', 'User Data'], 'Microsoft Edge'],
      [['BraveSoftware', 'Brave-Browser', 'User Data'], 'Brave']
    ];
    for (const [segments, source] of components) {
      const directory = path.join(env.LOCALAPPDATA, ...segments, CDM_DIRECTORY_NAME);
      addComponentRoot(candidates, directory, source, PRIORITY_SYSTEM);
    }
  }
}

function addMacCandidates(candidates, homeDir) {
  const applications = [
    ['Google Chrome.app', 'Google Chrome Framework.framework', 'Google Chrome'],
    ['Microsoft Edge.app', 'Microsoft Edge Framework.framework', 'Microsoft Edge'],
    ['Brave Browser.app', 'Brave Browser Framework.framework', 'Brave'],
    ['Chromium.app', 'Chromium Framework.framework', 'Chromium']
  ];
  for (const applicationsDirectory of ['/Applications', path.join(homeDir, 'Applications')]) {
    for (const [applicationName, frameworkName, source] of applications) {
      const contentsDirectory = path.join(applicationsDirectory, applicationName, 'Contents');
      for (const versionDirectory of listDirectories(path.join(contentsDirectory, 'Frameworks', frameworkName, 'Versions'))) {
        addCandidate(candidates, path.join(versionDirectory, 'Libraries', CDM_DIRECTORY_NAME), source, PRIORITY_SYSTEM);
      }
      // Older Chrome releases used Contents/Versions/<version> instead of
      // Contents/Frameworks for the framework.
      for (const chromeVersionDirectory of listDirectories(path.join(contentsDirectory, 'Versions'))) {
        for (const frameworkVersionDirectory of listDirectories(path.join(chromeVersionDirectory, frameworkName, 'Versions'))) {
          addCandidate(candidates, path.join(frameworkVersionDirectory, 'Libraries', CDM_DIRECTORY_NAME), source, PRIORITY_SYSTEM);
        }
      }
    }
  }

  const applicationSupport = path.join(homeDir, 'Library', 'Application Support');
  const components = [
    [['Google', 'Chrome'], 'Google Chrome'],
    [['Chromium'], 'Chromium'],
    [['Microsoft Edge'], 'Microsoft Edge'],
    [['BraveSoftware', 'Brave-Browser'], 'Brave']
  ];
  for (const [segments, source] of components) {
    const directory = path.join(applicationSupport, ...segments, CDM_DIRECTORY_NAME);
    addComponentRoot(candidates, directory, source, PRIORITY_SYSTEM);
  }
}

function collectCdmCandidates(options = {}) {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const env = options.env || process.env;
  const execPath = options.execPath || process.execPath;
  const appPath = options.appPath || __dirname;
  const isPackaged = !!options.isPackaged;
  const includeSystemBrowsers = options.includeSystemBrowsers !== false;
  const homeDir = options.homeDir || os.homedir();
  const candidates = [];

  // Electron loads this directory automatically for packaged apps, and
  // ignores --widevine-cdm-path there, so a packaged build must never fall
  // back to an unrelated CDM that Chromium will not actually use.
  addCandidate(candidates, path.join(path.dirname(execPath), CDM_DIRECTORY_NAME), 'bundled', PRIORITY_BUNDLED);
  if (isPackaged) return candidates;

  // An explicit directory always wins, so users can test a specific CDM.
  const explicitDirectory = env.NAPTURE_WIDEVINE_CDM_PATH || env.WIDEVINE_CDM_PATH;
  if (explicitDirectory) {
    addComponentRoot(candidates, explicitDirectory, 'NAPTURE_WIDEVINE_CDM_PATH', PRIORITY_EXPLICIT);
  }

  // electron-builder copies napture/build/widevine beside the executable.
  const stagingDirectory = path.join(appPath, 'build', 'widevine');
  addCandidate(candidates, stagingDirectory, 'bundled', PRIORITY_BUNDLED);
  addCandidate(candidates, path.join(stagingDirectory, CDM_DIRECTORY_NAME), 'bundled', PRIORITY_BUNDLED);
  for (const versionDirectory of listDirectories(stagingDirectory)) {
    addCandidate(candidates, versionDirectory, 'bundled', PRIORITY_BUNDLED);
  }

  if (includeSystemBrowsers) {
    if (platform === 'linux') {
      addLinuxCandidates(candidates, env, homeDir);
    } else if (platform === 'win32') {
      addWindowsCandidates(candidates, env);
    } else if (platform === 'darwin') {
      addMacCandidates(candidates, homeDir);
    }
  }

  return candidates;
}

/**
 * Find the best usable Widevine CDM for this machine.
 * Returns { directory, libraryPath, manifest, version, source } or null.
 */
function findWidevineCdm(options = {}) {
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const candidates = collectCdmCandidates(options);
  const found = [];

  for (const candidate of candidates) {
    const inspected = inspectCdmDirectory(candidate.directory, { platform, arch });
    if (inspected) {
      found.push({
        ...inspected,
        source: candidate.source,
        priority: candidate.priority
      });
    }
  }

  found.sort((left, right) => {
    if (left.priority !== right.priority) return left.priority - right.priority;
    return compareVersions(right.version, left.version);
  });

  return found[0] || null;
}

function readSwitch(argv, name) {
  const argument = `--${name}`;
  const prefix = `${argument}=`;
  for (let i = 0; i < (argv || []).length; i++) {
    const value = argv[i];
    if (value === argument) return argv[i + 1] || '';
    if (typeof value === 'string' && value.startsWith(prefix)) return value.slice(prefix.length);
  }
  return '';
}

function isWidevineDisabled(env) {
  const value = String((env && env.NAPTURE_DISABLE_WIDEVINE) || '').toLowerCase();
  return value === '1' || value === 'true' || value === 'yes';
}

function resetWidevineStatus() {
  widevineStatus.checked = false;
  widevineStatus.disabled = false;
  widevineStatus.componentUpdater = false;
  widevineStatus.pending = false;
  widevineStatus.version = null;
  widevineStatus.source = null;
  widevineStatus.path = null;
  widevineStatus.error = null;
}

function rememberWidevineCdm(cdm, source) {
  widevineStatus.version = (cdm && cdm.version) || null;
  widevineStatus.source = source || null;
  widevineStatus.path = (cdm && cdm.directory) || null;
  widevineStatus.error = null;
}

function forgetWidevineCdm() {
  widevineStatus.version = null;
  widevineStatus.source = null;
  widevineStatus.path = null;
}

/** Snapshot used by the Settings > About Widevine row. */
function getWidevineStatus() {
  return { ...widevineStatus, platform: process.platform };
}

/**
 * Start the Widevine CDM install/update through the component updater available
 * in castlabs' Electron for Content Security builds. Stock Electron has no
 * `components` API, so this resolves to null there and the caller falls back to
 * `registerWidevineCdm()`.
 *
 * The returned promise always resolves, even on failure or timeout, so startup
 * cannot hang on a blocked component download.
 */
function startWidevineComponents(components, options = {}) {
  const env = options.env || process.env;
  widevineStatus.checked = true;
  widevineStatus.disabled = isWidevineDisabled(env);
  if (widevineStatus.disabled) {
    widevineStatus.pending = false;
    widevineStatus.error = null;
    forgetWidevineCdm();
    return Promise.resolve(null);
  }

  if (!components || typeof components.whenReady !== 'function') return Promise.resolve(null);
  const logger = options.logger || console;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_COMPONENT_TIMEOUT_MS;

  widevineStatus.componentUpdater = true;
  widevineStatus.pending = true;
  widevineStatus.error = null;

  let ready;
  try {
    // whenReady() also starts the install, so call it once and await it later
    // while the rest of the startup work runs.
    ready = Promise.resolve(components.whenReady());
  } catch (err) {
    widevineStatus.pending = false;
    widevineStatus.error = (err && err.message) || 'Component updater failed to start';
    logger.warn('[Widevine] Component updater failed to start:', err && err.message);
    return Promise.resolve(null);
  }

  const settled = ready.then((results) => {
    const entries = Array.isArray(results) ? results : [];
    const widevine = entries.find((result) => result && /widevine/i.test(String(result.id || result.name || '')))
      || (entries.length === 1 ? entries[0] : null);
    const versions = entries.map((result) => result && result.version).filter(Boolean);
    widevineStatus.pending = false;
    widevineStatus.error = null;
    rememberWidevineCdm(widevine, 'component-updater');
    if (!widevine || !widevine.version) {
      widevineStatus.error = 'The component updater did not report a Widevine CDM';
    }
    logger.log(`[Widevine] CDM ready via component updater${versions.length ? ` (${versions.join(', ')})` : ''}`);
    return results;
  }).catch((err) => {
    widevineStatus.pending = false;
    widevineStatus.error = (err && err.message) || 'CDM installation failed';
    logger.warn('[Widevine] CDM installation failed; protected playback may be unavailable:', err && err.message);
    return null;
  });

  if (!timeoutMs || timeoutMs <= 0) return settled;

  let timer = null;
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(() => {
      widevineStatus.pending = false;
      widevineStatus.error = `CDM installation did not finish within ${timeoutMs}ms`;
      logger.warn(`[Widevine] CDM installation did not finish within ${timeoutMs}ms; continuing startup.`);
      resolve(null);
    }, timeoutMs);
    if (timer.unref) timer.unref();
  });

  return Promise.race([settled, timedOut]).then((result) => {
    if (timer) clearTimeout(timer);
    return result;
  });
}

/**
 * Register a Widevine CDM with Chromium before the app becomes ready.
 * `app` is the Electron app module; pass a stub in tests.
 */
function registerWidevineCdm(options = {}) {
  const app = options.app || null;
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const env = options.env || process.env;
  const execPath = options.execPath || process.execPath;
  const isPackaged = typeof options.isPackaged === 'boolean'
    ? options.isPackaged
    : !!(app && app.isPackaged);
  const logger = options.logger || console;

  widevineStatus.checked = true;
  widevineStatus.componentUpdater = false;
  widevineStatus.pending = false;
  widevineStatus.disabled = isWidevineDisabled(env);
  widevineStatus.error = null;
  if (widevineStatus.disabled) {
    forgetWidevineCdm();
    return null;
  }

  const configuredPath = readSwitch(process.argv, 'widevine-cdm-path');
  if (configuredPath && isPackaged) {
    logger.warn('[Widevine] --widevine-cdm-path is ignored in packaged builds; ship WidevineCdm beside the executable.');
  } else if (configuredPath) {
    const configuredCdm = inspectCdmDirectory(configuredPath, { platform, arch });
    if (configuredCdm) {
      rememberWidevineCdm(configuredCdm, 'command-line');
      logger.log(`[Widevine] Using CDM ${configuredCdm.version} from --widevine-cdm-path`);
      return configuredCdm;
    }
    logger.warn(`[Widevine] No usable Widevine CDM at --widevine-cdm-path=${configuredPath}`);
  }

  const cdm = findWidevineCdm({
    platform,
    arch,
    env,
    execPath,
    appPath: options.appPath || __dirname,
    isPackaged,
    includeSystemBrowsers: options.includeSystemBrowsers,
    homeDir: options.homeDir
  });

  if (!cdm) {
    forgetWidevineCdm();
    const bundledPath = path.join(path.dirname(execPath), CDM_DIRECTORY_NAME);
    logger.warn(isPackaged
      ? `[Widevine] No WidevineCdm found beside the executable (${bundledPath}). Protected playback such as Spotify is unavailable.`
      : '[Widevine] No Widevine CDM found. Protected playback such as Spotify is unavailable. Install Google Chrome, Chromium, Edge or Brave, or set NAPTURE_WIDEVINE_CDM_PATH.');
    return null;
  }

  // A packaged app ignores the switch; Chromium finds the bundled directory by
  // itself. Appending it anyway would only mislead diagnostics.
  if (!isPackaged && app && app.commandLine && typeof app.commandLine.appendSwitch === 'function') {
    app.commandLine.appendSwitch('widevine-cdm-path', cdm.directory);
  }

  rememberWidevineCdm(cdm, cdm.source);
  logger.log(`[Widevine] Registered CDM ${cdm.version} from ${cdm.source} (${cdm.directory})`);
  return cdm;
}

module.exports = {
  CDM_DIRECTORY_NAME,
  collectCdmCandidates,
  findWidevineCdm,
  getPlatformSpecificDirectory,
  getWidevineStatus,
  inspectCdmDirectory,
  registerWidevineCdm,
  resetWidevineStatus,
  startWidevineComponents
};
