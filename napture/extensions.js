// Napture Chrome extension host
// Installs unpacked MV3 extensions from the Chrome Web Store and keeps them
// loaded in the default session so content scripts can run in BrowserWindow tabs.

const { app, session } = require('electron');
const https = require('https');
const path = require('path');
const fs = require('fs');
const AdmZip = require('adm-zip');
const { SHIM_SOURCE } = require('./extension-api-shim');
const { verifyCrx3Signature, EXTENSION_UNVERIFIED_MESSAGE } = require('./crx-verify');

let i18n = null;
try {
  i18n = require('./i18n');
} catch (e) {
  i18n = null;
}

function t(key, params) {
  if (!i18n) return key;
  return typeof i18n.tr === 'function' ? i18n.tr(key, params) : i18n.t(key, 'en-US', params);
}

const STORE_ID_PATTERN = /^[a-p]{32}$/;
const EXTENSIONS_DIR_NAME = 'extensions';
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
const UPDATE_MARKER_NAME = '.last-update-check';

// id -> { id, dir, name, version, manifest, popupPath, iconDataUrl, hasAction }
const installed = new Map();
// id -> unpacked directory, so an extension can be loaded again into a session
// created after it was installed (a container's partition).
const extensionDirs = new Map();
// Chromium keeps one extension registry per profile. Napture renders container
// tabs in their own persistent session, so an extension loaded only into the
// default session ran no content scripts in those tabs: password managers drew
// no field icon and could not fill anything there.
const extraSessions = new Set();

function getExtensionsRoot() {
  return path.join(app.getPath('userData'), EXTENSIONS_DIR_NAME);
}

function isValidExtensionId(id) {
  return typeof id === 'string' && STORE_ID_PATTERN.test(id);
}

function isPathInside(root, target) {
  const relative = path.relative(root, target);
  return Boolean(relative) && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

function isInsideExtensionsRoot(target) {
  return isPathInside(path.resolve(getExtensionsRoot()), path.resolve(target));
}

// Extension folders live directly under the extensions root and are named after
// a store ID. Refuse anything that is not that shape.
function resolveExtensionDir(id) {
  if (!isValidExtensionId(id)) return null;
  const root = path.resolve(getExtensionsRoot());
  const dir = path.resolve(root, id);
  if (path.dirname(dir) !== root) return null;
  if (!isInsideExtensionsRoot(dir)) return null;
  return dir;
}

function resolveInsideDir(dir, relativePath) {
  if (typeof relativePath !== 'string' || !relativePath) return null;
  const root = path.resolve(dir);
  const target = path.resolve(root, relativePath.replace(/^[/\\]+/, ''));
  return isPathInside(root, target) ? target : null;
}

function sessionsForExtensions() {
  const list = [];
  if (session && session.defaultSession) list.push(session.defaultSession);
  for (const ses of extraSessions) {
    if (ses && ses !== session.defaultSession) list.push(ses);
  }
  return list;
}

function sessionHasExtension(ses, id) {
  if (!ses || !ses.extensions) return false;
  try {
    if (typeof ses.extensions.getExtension === 'function' && ses.extensions.getExtension(id)) return true;
    if (typeof ses.extensions.getAllExtensions === 'function') {
      return ses.extensions.getAllExtensions().some((ext) => ext && ext.id === id);
    }
  } catch (e) {}
  return false;
}

async function loadIntoSession(ses, dir, id) {
  if (!ses || !ses.extensions || typeof ses.extensions.loadExtension !== 'function') return false;
  if (id && sessionHasExtension(ses, id)) return true;
  try {
    await ses.extensions.loadExtension(dir, { allowFileAccess: false });
    return true;
  } catch (e) {
    console.warn('Failed to load extension into a container session:', e && e.message);
    return false;
  }
}

// Registers a session (one per container) that must receive every extension the
// browser has installed, both now and after each later install.
async function addSession(ses) {
  if (!ses || ses === session.defaultSession) return [];
  extraSessions.add(ses);
  const loadedIds = [];
  for (const [id, dir] of extensionDirs) {
    if (await loadIntoSession(ses, dir, id)) loadedIds.push(id);
  }
  return loadedIds;
}

function normalizeStoreId(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (STORE_ID_PATTERN.test(raw)) return raw;
  const match = raw.match(/[a-p]{32}/);
  return match ? match[0] : null;
}

function nameFromStoreSlug(slug) {
  let raw = String(slug || '').trim();
  if (!raw) return '';
  try { raw = decodeURIComponent(raw); } catch (e) {}
  const words = raw.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!words) return '';
  return words.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

// Recognise a Chrome Web Store extension detail page. Returns the store ID
// and a display name taken from the URL slug, or null for any other page.
function parseStorePageUrl(input) {
  let parsed;
  try {
    parsed = new URL(String(input || '').trim());
  } catch (e) {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const host = parsed.hostname.toLowerCase();
  const segments = (parsed.pathname || '').split('/').filter(Boolean);
  let detailSegments;
  if (host === 'chromewebstore.google.com') {
    if (segments[0] !== 'detail') return null;
    detailSegments = segments.slice(1);
  } else if (host === 'chrome.google.com') {
    if (segments[0] !== 'webstore' || segments[1] !== 'detail') return null;
    detailSegments = segments.slice(2);
  } else {
    return null;
  }
  let idIndex = -1;
  for (let i = detailSegments.length - 1; i >= 0; i--) {
    if (STORE_ID_PATTERN.test(detailSegments[i])) {
      idIndex = i;
      break;
    }
  }
  if (idIndex === -1) return null;
  const id = detailSegments[idIndex];
  const slugSegment = detailSegments.slice(0, idIndex).find((segment) => !STORE_ID_PATTERN.test(segment)) || '';
  return { id, slug: slugSegment, name: nameFromStoreSlug(slugSegment) };
}

function fetchBuffer(url, redirectsLeft = 5, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, {
      timeout: timeoutMs,
      headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36' }
    }, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location && redirectsLeft > 0) {
        res.resume();
        resolve(fetchBuffer(new URL(res.headers.location, url).toString(), redirectsLeft - 1, timeoutMs));
        return;
      }
      if (status >= 400) {
        res.resume();
        reject(new Error('Chrome Web Store returned HTTP ' + status));
        return;
      }
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    request.on('timeout', () => request.destroy(new Error(t('ext_download_timeout'))));
    request.on('error', reject);
  });
}


function getStoreCrxUrl(id) {
  const chromeVersion = (process.versions && process.versions.chrome) || '140.0.0.0';
  const prodversion = chromeVersion.split('.')[0] + '.0';
  return 'https://clients2.google.com/service/update2/crx?response=redirect&prodversion=' + encodeURIComponent(prodversion) + '&acceptformat=crx2,crx3&x=id%3D' + id + '%26uc';
}

function compareVersions(left, right) {
  const a = String(left || '0').split('.').map((part) => parseInt(part, 10) || 0);
  const b = String(right || '0').split('.').map((part) => parseInt(part, 10) || 0);
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

function unzipCrx(crxBuffer) {
  if (crxBuffer.slice(0, 4).toString('ascii') !== 'Cr24') {
    const body = crxBuffer.slice(0, 64).toString('utf8');
    if (body.trim().startsWith('<')) {
      throw new Error(t('ext_not_found'));
    }
    if (!crxBuffer.length) {
      throw new Error(t('ext_no_package'));
    }
    throw new Error(t('ext_not_crx'));
  }
  const version = crxBuffer.readUInt32LE(4);
  const zipOffset = version === 3
    ? 12 + crxBuffer.readUInt32LE(8)
    : 16 + crxBuffer.readUInt32LE(8) + crxBuffer.readUInt32LE(12);
  return crxBuffer.slice(zipOffset);
}

const ICON_MIME_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon'
};

function isSafeIconFile(filePath) {
  return Boolean(ICON_MIME_TYPES[path.extname(filePath).toLowerCase()]);
}

function pickIconPaths(manifest) {
  const action = manifest.action || manifest.browser_action || {};
  const candidates = [];
  const collect = (value) => {
    if (!value) return;
    if (typeof value === 'string') {
      candidates.push(value);
      return;
    }
    if (typeof value === 'object') {
      Object.values(value).forEach((v) => { if (typeof v === 'string') candidates.push(v); });
    }
  };
  collect(action.default_icon);
  collect(manifest.icons);
  return candidates;
}

// Resolve a manifest icon to a real image file inside the extension folder.
// Reject paths that leave the folder, symlinks that point outside it, and files
// that are not one of the supported image formats.
function resolveIconFile(dir, relativePath) {
  if (typeof relativePath !== 'string' || !relativePath) return null;
  const candidate = resolveInsideDir(dir, relativePath);
  if (!candidate || !isSafeIconFile(candidate)) return null;
  let realRoot;
  let realTarget;
  try {
    realRoot = fs.realpathSync(path.resolve(dir));
    realTarget = fs.realpathSync(candidate);
  } catch (e) {
    return null;
  }
  if (!isPathInside(realRoot, realTarget)) return null;
  if (!isSafeIconFile(realTarget)) return null;
  try {
    if (!fs.statSync(realTarget).isFile()) return null;
  } catch (e) {
    return null;
  }
  return realTarget;
}

function toDataUrl(filePath) {
  const mime = ICON_MIME_TYPES[path.extname(filePath).toLowerCase()];
  if (!mime) return null;
  try {
    const buffer = fs.readFileSync(filePath);
    return 'data:' + mime + ';base64,' + buffer.toString('base64');
  } catch (e) {
    return null;
  }
}

function describe(extension, dir) {
  const manifest = extension.manifest || {};
  const action = manifest.action || manifest.browser_action || null;
  const popup = action && typeof action.default_popup === 'string' ? action.default_popup.replace(/^\//, '') : null;
  let iconPath = null;
  for (const iconRel of pickIconPaths(manifest)) {
    iconPath = resolveIconFile(dir, iconRel);
    if (iconPath) break;
  }
  return {
    id: extension.id,
    name: extension.name || manifest.name || extension.id,
    version: extension.version || manifest.version || '',
    description: manifest.description || '',
    hasAction: Boolean(action),
    popupPath: popup,
    iconDataUrl: iconPath ? toDataUrl(iconPath) : null
  };
}

function readManifest(dir) {
  const resolved = path.resolve(dir);
  if (!isInsideExtensionsRoot(resolved)) return null;
  try {
    return JSON.parse(fs.readFileSync(path.join(resolved, 'manifest.json'), 'utf8'));
  } catch (e) {
    return null;
  }
}

function getBackgroundScript(manifest) {
  const background = manifest && manifest.background;
  if (!background || typeof background !== 'object') return null;
  if (typeof background.service_worker === 'string' && background.service_worker) {
    return background.service_worker;
  }
  // Manifest V2 background pages load their scripts in order, so only the
  // first one needs the shim.
  if (Array.isArray(background.scripts) && typeof background.scripts[0] === 'string') {
    return background.scripts[0];
  }
  return null;
}

// Find the closing brace of the shim's outer IIFE. Only the leading shim blocks
// are scanned: the extension's own code that follows is never interpreted.
function findShimBlockEnd(source, from) {
  let depth = 0;
  for (let i = from; i < source.length; i++) {
    const ch = source[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      for (i++; i < source.length && source[i] !== ch; i++) {
        if (source[i] === '\\') i++;
      }
      continue;
    }
    if (ch === '/' && source[i + 1] === '/') {
      const newline = source.indexOf('\n', i);
      if (newline === -1) return -1;
      i = newline;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end === -1) return -1;
      i = end + 1;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// Every shim version leaves a block at the top of the worker. Replace the whole
// leading run of blocks instead of prepending another one: a stale block that
// ran first (and whose retry timers kept reinstalling itself) kept password
// managers on the API fixes of an older Napture release, which read as autofill
// breaking after an update.
function stripBackgroundShim(source) {
  let remaining = String(source || '');
  while (remaining.startsWith('/* napture-extension-api-shim:v')) {
    const bodyStart = remaining.indexOf('(function () {', remaining.indexOf('*/'));
    if (bodyStart === -1) break;
    const close = findShimBlockEnd(remaining, remaining.indexOf('{', bodyStart));
    if (close === -1) break;
    const tail = remaining.indexOf(')();', close);
    if (tail === -1) break;
    remaining = remaining.slice(tail + 4).replace(/^(?:\r?\n)+/, '');
  }
  return remaining;
}

// Electron leaves the APIs behind permissions it does not implement undefined
// (see extension-api-shim.js), and an extension that reads one while its
// service worker starts never registers. Patch the unpacked worker before
// Chromium loads it; re-running is a no-op because the file is rewritten with
// exactly the current shim block.
function shimBackgroundScript(dir, manifest) {
  const script = getBackgroundScript(manifest);
  if (!script) return false;

  const root = path.resolve(dir);
  const scriptPath = path.resolve(root, script);
  if (scriptPath === root || !scriptPath.startsWith(root + path.sep)) return false;

  let source;
  try {
    source = fs.readFileSync(scriptPath, 'utf8');
  } catch (e) {
    return false;
  }

  try {
    const patched = SHIM_SOURCE + '\n' + stripBackgroundShim(source);
    if (patched === source) return false;
    fs.writeFileSync(scriptPath, patched);
    return true;
  } catch (e) {
    return false;
  }
}

// In Chrome a content script cannot replace its own chrome object: window.chrome
// is an accessor whose setter ignores writes. Electron hands content-script
// worlds a plain writable property instead, so extensions that wrap the API for
// their own protection actually succeed and then lose it. Proton Pass installs
// such a proxy and its field client then throws "This script should only be
// loaded in a browser extension" before drawing the icon or filling anything.
const CONTENT_SCRIPT_GUARD_MARKER = '/* napture-content-script-chrome-guard:v9 */';
const CONTENT_SCRIPT_GUARD = CONTENT_SCRIPT_GUARD_MARKER + '\n' +
  '(function () {\n' +
  '  try {\n' +
  "    var g = typeof globalThis !== 'undefined' ? globalThis : window;\n" +
  '    var real = g.chrome;\n' +
  '    if (!real) return;\n' +
  "    Object.defineProperty(g, 'chrome', {\n" +
  '      configurable: false,\n' +
  '      enumerable: true,\n' +
  '      get: function () { return real; },\n' +
  '      set: function () {}\n' +
  '    });\n' +
  '  } catch (e) {}\n' +
  '})();\n';

const CONTENT_SCRIPT_GUARD_PREFIX = '/* napture-content-script-chrome-guard:v';

function stripContentScriptGuard(source) {
  let remaining = String(source || '');
  while (remaining.startsWith(CONTENT_SCRIPT_GUARD_PREFIX)) {
    const end = remaining.indexOf('\n})();');
    if (end === -1) break;
    remaining = remaining.slice(end + '\n})();'.length).replace(/^(?:\r?\n)+/, '');
  }
  return remaining;
}

function guardContentScripts(dir, manifest) {
  const lists = manifest && Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  const root = path.resolve(dir);
  for (const entry of lists) {
    const files = entry && Array.isArray(entry.js) ? entry.js : [];
    for (const file of files) {
      if (typeof file !== 'string' || !file) continue;
      const scriptPath = path.resolve(root, file);
      if (scriptPath === root || !scriptPath.startsWith(root + path.sep)) continue;
      let source;
      try {
        source = fs.readFileSync(scriptPath, 'utf8');
      } catch (e) {
        continue;
      }
      try {
        const patched = CONTENT_SCRIPT_GUARD + stripContentScriptGuard(source);
        if (patched !== source) fs.writeFileSync(scriptPath, patched);
      } catch (e) {}
    }
  }
}

async function loadFromDir(dir, expectedId) {
  if (expectedId !== undefined && expectedId !== null && !isValidExtensionId(expectedId)) {
    throw new Error('Invalid extension ID');
  }
  if (!isInsideExtensionsRoot(dir)) {
    throw new Error('Extension directory is outside the extensions folder');
  }
  const manifest = readManifest(dir);
  shimBackgroundScript(dir, manifest);
  guardContentScripts(dir, manifest);
  const ext = await session.defaultSession.extensions.loadExtension(dir, { allowFileAccess: false });
  const descriptor = describe(ext, dir);
  if (!isValidExtensionId(descriptor.id)) {
    throw new Error('Invalid extension ID');
  }
  if (expectedId && descriptor.id !== expectedId) {
    throw new Error('Extension ID mismatch: expected ' + expectedId + ', loaded ' + descriptor.id);
  }
  installed.set(descriptor.id, descriptor);
  extensionDirs.set(descriptor.id, dir);
  // Container sessions run their own copy of every extension.
  for (const ses of sessionsForExtensions()) {
    if (ses === session.defaultSession) continue;
    await loadIntoSession(ses, dir, descriptor.id);
  }
  return descriptor;
}

async function init() {
  const root = getExtensionsRoot();
  fs.mkdirSync(root, { recursive: true });
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (e) {
    return list();
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    // Stored folders are named after the store ID.
    if (!isValidExtensionId(entry.name)) continue;
    const dir = resolveExtensionDir(entry.name);
    if (!dir) continue;
    if (!fs.existsSync(path.join(dir, 'manifest.json'))) continue;
    try {
      await loadFromDir(dir, entry.name);
    } catch (e) {
      console.error('Failed to load extension from ' + dir + ':', e && e.message);
    }
  }
  return list();
}

function list() {
  return Array.from(installed.values()).map((ext) => ({ ...ext }));
}

function getDescriptor(id) {
  if (!isValidExtensionId(id)) return null;
  return installed.get(id) || null;
}

// The manifest lists the user approved for this extension. The tab bridge asks
// for them before it answers, so it needs the declaration, not a guess from the
// features the extension uses. Returns null for an id that is not installed.
function getPermissions(id) {
  const key = typeof id === 'string' ? id : '';
  if (!isValidExtensionId(key) || !installed.has(key)) return null;
  const dir = extensionDirs.get(key);
  if (!dir || !isInsideExtensionsRoot(dir)) return null;
  const manifest = readManifest(dir);
  if (!manifest) return null;
  const declared = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  // Manifest V3 keeps host patterns in their own list; V2 keeps them in
  // `permissions`. Optional ones are not granted until the user accepts them,
  // so they are left out here.
  const hosts = Array.isArray(manifest.host_permissions) ? manifest.host_permissions : [];
  return {
    id: key,
    permissions: declared.filter((name) => typeof name === 'string'),
    hostPermissions: hosts.filter((pattern) => typeof pattern === 'string')
  };
}

async function installFromStore(input) {
  const id = normalizeStoreId(input);
  if (!id) {
    throw new Error(t('ext_enter_id'));
  }

  const root = getExtensionsRoot();
  fs.mkdirSync(root, { recursive: true });
  const targetDir = resolveExtensionDir(id);
  if (!targetDir) {
    throw new Error(t('ext_enter_id'));
  }

  if (installed.has(id)) {
    return getDescriptor(id);
  }

  const url = 'https://clients2.google.com/service/update2/crx?response=redirect&prodversion=140.0&acceptformat=crx2,crx3&x=id%3D' + id + '%26uc';
  const crx = await fetchBuffer(url);
  // The header alone proves nothing: it can name any key. Check the signature
  // over the signed header and the zip before a single file is extracted.
  const verification = verifyCrx3Signature(crx, id);
  if (!verification.ok) {
    throw new Error(EXTENSION_UNVERIFIED_MESSAGE);
  }
  const zipBuffer = unzipCrx(crx);
  const signingKey = { publicKey: verification.publicKey, crxId: verification.crxId };
  if (signingKey.crxId && signingKey.crxId !== id) {
    throw new Error(t('ext_id_mismatch', { id: signingKey.crxId }));
  }

  const tmpDir = targetDir + '.tmp';
  if (!isInsideExtensionsRoot(tmpDir)) {
    throw new Error(t('ext_enter_id'));
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });
  try {
    const zip = new AdmZip(zipBuffer);
    zip.extractAllTo(tmpDir, true);
    const manifestPath = path.join(tmpDir, 'manifest.json');
    if (!fs.existsSync(manifestPath)) {
      throw new Error(t('ext_no_manifest'));
    }
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    // Without "key" Chromium derives the extension ID from the folder path, which
    // would not match the store ID. Restore the signing key from the CRX header.
    if (!manifest.key && signingKey.publicKey) {
      manifest.key = signingKey.publicKey.toString('base64');
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    }
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.renameSync(tmpDir, targetDir);
  } catch (err) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    throw err;
  }

  try {
    return await loadFromDir(targetDir, id);
  } catch (err) {
    fs.rmSync(targetDir, { recursive: true, force: true });
    throw err;
  }
}

// Chrome updates installed extensions in the background. Napture loads unpacked
// folders, so without this check an extension installed months ago stays on its
// old code forever. That left Proton Pass on versions before its passkey fixes
// long after Chrome and Firefox had moved on.
async function updateFromStore(input, options = {}) {
  const id = normalizeStoreId(input);
  if (!id) throw new Error('Invalid extension ID');
  const targetDir = resolveExtensionDir(id);
  if (!targetDir) throw new Error('Invalid extension ID');
  if (!fs.existsSync(path.join(targetDir, 'manifest.json'))) return null;

  const current = installed.get(id);
  const localManifest = readManifest(targetDir) || {};
  const currentVersion = (current && current.version) || localManifest.version || '0';
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 5000;
  const crx = await fetchBuffer(getStoreCrxUrl(id), 5, timeoutMs);
  const verification = verifyCrx3Signature(crx, id);
  if (!verification.ok) throw new Error(EXTENSION_UNVERIFIED_MESSAGE);
  const zipBuffer = unzipCrx(crx);
  const zip = new AdmZip(zipBuffer);
  const manifestEntry = zip.getEntry('manifest.json');
  if (!manifestEntry) throw new Error(t('ext_no_manifest'));
  let remoteManifest;
  try {
    remoteManifest = JSON.parse(zip.readAsText(manifestEntry));
  } catch (e) {
    throw new Error(t('ext_no_manifest'));
  }
  if (!remoteManifest || typeof remoteManifest.version !== 'string') return null;
  if (compareVersions(remoteManifest.version, currentVersion) <= 0) return null;

  const signingKey = { publicKey: verification.publicKey, crxId: verification.crxId };
  if (signingKey.crxId && signingKey.crxId !== id) {
    throw new Error(t('ext_id_mismatch', { id }));
  }

  const tmpDir = targetDir + '.update';
  const backupDir = targetDir + '.backup';
  if (!isInsideExtensionsRoot(tmpDir) || !isInsideExtensionsRoot(backupDir)) {
    throw new Error('Extension directory is outside the extensions folder');
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
  fs.rmSync(backupDir, { recursive: true, force: true });
  fs.mkdirSync(tmpDir, { recursive: true });

  let movedOld = false;
  try {
    zip.extractAllTo(tmpDir, true);
    const manifestPath = path.join(tmpDir, 'manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!manifest.key && signingKey.publicKey) {
      manifest.key = signingKey.publicKey.toString('base64');
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
    }

    // Unload before swapping folders so Chromium reads the new files and the
    // same extension ID keeps its sign-in state and saved settings.
    for (const ses of sessionsForExtensions()) {
      try { if (ses.extensions && typeof ses.extensions.removeExtension === 'function') ses.extensions.removeExtension(id); } catch (e) {}
    }
    installed.delete(id);
    fs.renameSync(targetDir, backupDir);
    movedOld = true;
    fs.renameSync(tmpDir, targetDir);
    try {
      const descriptor = await loadFromDir(targetDir, id);
      try { fs.rmSync(backupDir, { recursive: true, force: true }); } catch (e) {}
      return descriptor;
    } catch (loadError) {
      try { fs.rmSync(targetDir, { recursive: true, force: true }); } catch (e) {}
      try { fs.renameSync(backupDir, targetDir); movedOld = false; } catch (e) {}
      installed.delete(id);
      try { await loadFromDir(targetDir, id); } catch (e) {}
      throw loadError;
    }
  } catch (err) {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
    if (movedOld && fs.existsSync(backupDir) && !fs.existsSync(targetDir)) {
      try { fs.renameSync(backupDir, targetDir); } catch (e) {}
    }
    throw err;
  }
}

let updateAllPromise = null;

async function updateAll(options = {}) {
  if (updateAllPromise) return updateAllPromise;
  const now = Date.now();
  if (!options.force) {
    try {
      const marker = path.join(getExtensionsRoot(), UPDATE_MARKER_NAME);
      if (fs.existsSync(marker) && now - fs.statSync(marker).mtimeMs < UPDATE_CHECK_INTERVAL_MS) return [];
    } catch (e) {}
  }
  updateAllPromise = (async () => {
    const ids = Array.from(installed.keys());
    if (ids.length === 0) return [];
    const updated = [];
    await Promise.all(ids.map(async (id) => {
      try {
        const descriptor = await updateFromStore(id, { timeoutMs: options.timeoutMs || 5000 });
        if (descriptor) updated.push(descriptor);
      } catch (err) {
        console.warn('Failed to update extension ' + id + ':', err && err.message);
      }
    }));
    try {
      fs.mkdirSync(getExtensionsRoot(), { recursive: true });
      fs.writeFileSync(path.join(getExtensionsRoot(), UPDATE_MARKER_NAME), String(Date.now()));
    } catch (e) {}
    return updated;
  })();
  try {
    return await updateAllPromise;
  } finally {
    updateAllPromise = null;
  }
}

async function remove(id) {
  if (!isValidExtensionId(id)) {
    throw new Error('Invalid extension ID');
  }
  const dir = resolveExtensionDir(id);
  if (!dir) {
    throw new Error('Invalid extension ID');
  }
  if (!installed.has(id)) return list();
  for (const ses of sessionsForExtensions()) {
    try { ses.extensions.removeExtension(id); } catch (e) {}
  }
  installed.delete(id);
  extensionDirs.delete(id);
  fs.rmSync(dir, { recursive: true, force: true });
  return list();
}

function getPopupUrl(id) {
  if (!isValidExtensionId(id)) return null;
  const ext = installed.get(id);
  if (!ext || !ext.popupPath) return null;
  return 'chrome-extension://' + id + '/' + ext.popupPath;
}

// The options page comes from options_ui.page (Manifest V2 and V3) or the older
// options_page field. Napture opens it in a normal tab like Chrome does on
// desktop when open_in_tab is true, and because Electron's WebContentsViews
// cannot host an embedded options view inside the extensions page.
function getOptionsPageUrl(id) {
  if (!isValidExtensionId(id)) return null;
  const dir = extensionDirs.get(id);
  if (!dir || !isInsideExtensionsRoot(dir)) return null;
  const manifest = readManifest(dir);
  if (!manifest) return null;
  const optionsUi = manifest.options_ui && typeof manifest.options_ui === 'object' ? manifest.options_ui : null;
  const rawPage = (optionsUi && typeof optionsUi.page === 'string' && optionsUi.page)
    || (typeof manifest.options_page === 'string' ? manifest.options_page : null);
  if (!rawPage) return null;
  const page = rawPage.replace(/^[/\\]+/, '');
  if (!page || page.split(/[/\\]+/).some((part) => part === '..')) return null;
  return 'chrome-extension://' + id + '/' + page;
}

module.exports = {
  init,
  list,
  installFromStore,
  updateFromStore,
  updateAll,
  compareVersions,
  remove,
  getDescriptor,
  getPopupUrl,
  getOptionsPageUrl,
  normalizeStoreId,
  nameFromStoreSlug,
  parseStorePageUrl,
  isValidExtensionId,
  resolveExtensionDir,
  getPermissions,
  getExtensionsRoot,
  addSession,
  shimBackgroundScript,
  stripBackgroundShim,
  guardContentScripts,
  stripContentScriptGuard,
  CONTENT_SCRIPT_GUARD_MARKER
};
