// Napture Chrome extension host
// Installs unpacked MV3 extensions from the Chrome Web Store and keeps them
// loaded in the default session so content scripts can run in BrowserWindow tabs.

const { app, session } = require('electron');
const https = require('https');
const path = require('path');
const fs = require('fs');
const AdmZip = require('adm-zip');
const { SHIM_SOURCE } = require('./extension-api-shim');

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

function fetchBuffer(url, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, {
      timeout: 30000,
      headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36' }
    }, (res) => {
      const status = res.statusCode || 0;
      if (status >= 300 && status < 400 && res.headers.location && redirectsLeft > 0) {
        res.resume();
        resolve(fetchBuffer(new URL(res.headers.location, url).toString(), redirectsLeft - 1));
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

function idFromBytes(bytes) {
  let id = '';
  for (let i = 0; i < 16 && i < bytes.length; i++) {
    id += String.fromCharCode(97 + (bytes[i] >> 4)) + String.fromCharCode(97 + (bytes[i] & 0x0f));
  }
  return id;
}

function readVarint(buffer, offset) {
  let result = 0;
  let shift = 0;
  let byte;
  while (offset < buffer.length && shift < 64) {
    byte = buffer[offset++];
    result += (byte & 0x7f) * Math.pow(2, shift);
    if (!(byte & 0x80)) return { value: result, offset };
    shift += 7;
  }
  return null;
}

// Minimal protobuf reader: returns { fieldNumber: [values] } for a message body.
function parseProtoFields(buffer) {
  const fields = {};
  let offset = 0;
  while (offset < buffer.length) {
    const tag = readVarint(buffer, offset);
    if (!tag) break;
    offset = tag.offset;
    const wireType = tag.value & 0x07;
    const fieldNumber = tag.value >>> 3;
    if (wireType === 2) {
      const length = readVarint(buffer, offset);
      if (!length) break;
      offset = length.offset;
      const value = buffer.slice(offset, offset + length.value);
      offset += length.value;
      (fields[fieldNumber] = fields[fieldNumber] || []).push(value);
    } else if (wireType === 0) {
      const value = readVarint(buffer, offset);
      if (!value) break;
      offset = value.offset;
      (fields[fieldNumber] = fields[fieldNumber] || []).push(value.value);
    } else {
      break;
    }
  }
  return fields;
}

// CRX3 headers carry the signing public key (the same key Chrome hashes into the
// extension ID). Store CRXs often ship a manifest without "key", and Chromium
// then derives the ID from the install path instead of the store ID.
function readCrxSigningKey(crxBuffer, expectedId) {
  const headerVersion = crxBuffer.readUInt32LE(4);
  if (headerVersion === 3) {
    const headerLength = crxBuffer.readUInt32LE(8);
    const header = crxBuffer.slice(12, 12 + headerLength);
    const top = parseProtoFields(header);
    const crypto = require('crypto');
    const keys = [];
    for (const proof of top[2] || []) {
      const fields = parseProtoFields(proof);
      if (fields[1] && fields[1][0]) {
        const publicKey = fields[1][0];
        const digest = crypto.createHash('sha256').update(publicKey).digest();
        keys.push({ publicKey, id: idFromBytes(digest) });
      }
    }
    let crxId = null;
    const signedHeader = top[10000] && top[10000][0];
    if (signedHeader) {
      const fields = parseProtoFields(signedHeader);
      if (fields[1] && fields[1][0]) crxId = idFromBytes(fields[1][0]);
    }
    // CRXs can carry several proofs (e.g. an old publisher key); pick the one
    // whose key hashes to the requested store ID.
    const match = keys.find((entry) => entry.id === expectedId) || keys.find((entry) => entry.id === crxId) || keys[0];
    return { publicKey: match ? match.publicKey : null, crxId };
  }
  if (headerVersion === 2) {
    const publicKeyLength = crxBuffer.readUInt32LE(8);
    const publicKey = crxBuffer.slice(16, 16 + publicKeyLength);
    const digest = require('crypto').createHash('sha256').update(publicKey).digest();
    return { publicKey, crxId: idFromBytes(digest) };
  }
  return { publicKey: null, crxId: null };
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

function pickIconPath(manifest) {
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
  return candidates[0] || null;
}

function toDataUrl(filePath) {
  try {
    const buffer = fs.readFileSync(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const mime = ext === '.svg' ? 'image/svg+xml'
      : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
        : ext === '.webp' ? 'image/webp'
          : 'image/png';
    return 'data:' + mime + ';base64,' + buffer.toString('base64');
  } catch (e) {
    return null;
  }
}

function describe(extension, dir) {
  const manifest = extension.manifest || {};
  const action = manifest.action || manifest.browser_action || null;
  const popup = action && typeof action.default_popup === 'string' ? action.default_popup.replace(/^\//, '') : null;
  const iconRel = pickIconPath(manifest);
  return {
    id: extension.id,
    name: extension.name || manifest.name || extension.id,
    version: extension.version || manifest.version || '',
    description: manifest.description || '',
    hasAction: Boolean(action),
    popupPath: popup,
    iconDataUrl: iconRel ? toDataUrl(path.join(dir, iconRel)) : null
  };
}

function readManifest(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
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
  const manifest = readManifest(dir);
  shimBackgroundScript(dir, manifest);
  guardContentScripts(dir, manifest);
  const ext = await session.defaultSession.extensions.loadExtension(dir, { allowFileAccess: false });
  const descriptor = describe(ext, dir);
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
    const dir = path.join(root, entry.name);
    if (!fs.existsSync(path.join(dir, 'manifest.json'))) continue;
    try {
      // Stored folders are named after the store ID.
      await loadFromDir(dir, STORE_ID_PATTERN.test(entry.name) ? entry.name : null);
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
  return installed.get(id) || null;
}

async function installFromStore(input) {
  const id = normalizeStoreId(input);
  if (!id) {
    throw new Error(t('ext_enter_id'));
  }

  const root = getExtensionsRoot();
  fs.mkdirSync(root, { recursive: true });
  const targetDir = path.join(root, id);

  if (installed.has(id)) {
    return getDescriptor(id);
  }

  const url = 'https://clients2.google.com/service/update2/crx?response=redirect&prodversion=140.0&acceptformat=crx2,crx3&x=id%3D' + id + '%26uc';
  const crx = await fetchBuffer(url);
  const zipBuffer = unzipCrx(crx);
  const signingKey = readCrxSigningKey(crx, id);
  if (signingKey.crxId && signingKey.crxId !== id) {
    throw new Error(t('ext_id_mismatch', { id: signingKey.crxId }));
  }

  const tmpDir = targetDir + '.tmp';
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

async function remove(id) {
  const dir = path.join(getExtensionsRoot(), id);
  for (const ses of sessionsForExtensions()) {
    try { ses.extensions.removeExtension(id); } catch (e) {}
  }
  installed.delete(id);
  extensionDirs.delete(id);
  fs.rmSync(dir, { recursive: true, force: true });
  return list();
}

function getPopupUrl(id) {
  const ext = installed.get(id);
  if (!ext || !ext.popupPath) return null;
  return 'chrome-extension://' + id + '/' + ext.popupPath;
}

module.exports = {
  init,
  list,
  installFromStore,
  remove,
  getDescriptor,
  getPopupUrl,
  normalizeStoreId,
  getExtensionsRoot,
  addSession,
  shimBackgroundScript,
  stripBackgroundShim,
  guardContentScripts,
  stripContentScriptGuard,
  CONTENT_SCRIPT_GUARD_MARKER
};
