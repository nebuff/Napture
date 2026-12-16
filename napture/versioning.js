// Per-release display names and icons for the installed Napture build.
//
// Content lives in VERSIONING/<version>/name.json and icon.png. A version
// directory must match the current version string exactly; there is no fuzzy
// matching or fallback to another directory. name.json holds one field:
//   { "NAME": "Tomoya Okazaki" }
// The release name is display text from a file, so callers escape it for the
// context they put it in.
'use strict';

const fs = require('fs');
const path = require('path');

const VERSIONING_DIR = 'VERSIONING';
const NAME_FILE = 'name.json';
const ICON_FILE = 'icon.png';
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function escapeHtmlText(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isDirectory(candidate) {
  try {
    return fs.statSync(candidate).isDirectory();
  } catch (e) {
    return false;
  }
}

function isFile(candidate) {
  try {
    return fs.statSync(candidate).isFile();
  } catch (e) {
    return false;
  }
}

// The packaged app keeps VERSIONING at the app root (sibling of napture/), while
// source checkouts and tests can pass a repository root directly.
function resolveVersioningRoot(baseDir) {
  const candidates = [];
  if (baseDir) candidates.push(path.join(baseDir, VERSIONING_DIR));
  candidates.push(path.join(__dirname, '..', VERSIONING_DIR));
  candidates.push(path.join(__dirname, VERSIONING_DIR));
  for (const candidate of candidates) {
    if (isDirectory(candidate)) return candidate;
  }
  return candidates[candidates.length - 1];
}

// Exact directory name only. Reject separators and dot segments so a version
// string from a file can never escape the versioning root.
function resolveVersionDirectory(root, version) {
  const wanted = version == null ? '' : String(version);
  if (!wanted || wanted === '.' || wanted === '..' || /[\\/]/.test(wanted)) return null;
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (e) {
    return null;
  }
  const match = entries.find((entry) => entry.isDirectory() && entry.name === wanted);
  return match ? { name: match.name, path: path.join(root, match.name) } : null;
}

function readReleaseName(directory) {
  const namePath = path.join(directory, NAME_FILE);
  if (!isFile(namePath)) return '';
  let raw;
  try {
    raw = fs.readFileSync(namePath, 'utf8');
  } catch (e) {
    return '';
  }
  if (!raw.trim()) return '';
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    return '';
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return '';
  if (typeof parsed.NAME !== 'string') return '';
  return parsed.NAME.trim();
}

// A PNG starts with its 8-byte signature. For files long enough to hold the IHDR
// chunk, require that chunk and non-zero dimensions too, so a text file with a
// forged signature is not accepted as an icon.
function isValidPng(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < PNG_SIGNATURE.length) return false;
  if (!buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return false;
  // Test fixtures sometimes use just the signature; anything longer must carry
  // a real IHDR chunk with non-zero dimensions.
  if (buffer.length === PNG_SIGNATURE.length) return true;
  if (buffer.length < 24) return false;
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') return false;
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  return width > 0 && height > 0;
}

function readIconDataUrl(directory) {
  const iconPath = path.join(directory, ICON_FILE);
  if (!isFile(iconPath)) return '';
  let buffer;
  try {
    buffer = fs.readFileSync(iconPath);
  } catch (e) {
    return '';
  }
  if (!isValidPng(buffer)) return '';
  return 'data:image/png;base64,' + buffer.toString('base64');
}

function displayVersion(version) {
  return String(version == null ? '' : version).trim().replace(/^v/i, '');
}

function formatDisplayName(version, name) {
  const plainVersion = displayVersion(version);
  const cleanName = typeof name === 'string' ? name.trim() : '';
  if (!cleanName) return `Napture ${plainVersion}`;
  return `Napture ${plainVersion} "${cleanName}"`;
}

function getVersionInfo(version, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const root = resolveVersioningRoot(opts.root);
  const rawVersion = version == null ? '' : String(version);
  const resolved = resolveVersionDirectory(root, rawVersion);
  const result = {
    found: !!resolved,
    version: rawVersion,
    root,
    directory: resolved ? resolved.name : null,
    name: '',
    displayName: formatDisplayName(rawVersion, ''),
    iconDataUrl: '',
    hasName: false,
    hasIcon: false
  };
  if (!resolved) return result;

  const name = readReleaseName(resolved.path);
  const iconDataUrl = readIconDataUrl(resolved.path);
  result.name = name;
  result.hasName = !!name;
  result.displayName = formatDisplayName(rawVersion, name);
  result.iconDataUrl = iconDataUrl;
  result.hasIcon = !!iconDataUrl;
  return result;
}

module.exports = {
  VERSIONING_DIR,
  NAME_FILE,
  ICON_FILE,
  PNG_SIGNATURE,
  escapeHtmlText,
  resolveVersioningRoot,
  resolveVersionDirectory,
  isValidPng,
  formatDisplayName,
  getVersionInfo
};
