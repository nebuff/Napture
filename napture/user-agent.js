// Builds the browser User-Agent. The standard Chromium tokens stay unchanged
// so sites that sniff for Chrome keep working; an optional Napture product
// token at the end tells servers the browser name, version and operating
// system.
'use strict';

const fs = require('fs');
const os = require('os');

const DEFAULT_CHROMIUM_VERSION = '134.0.6998.35';

function cleanVersion(value) {
  return String(value == null ? '' : value).trim().replace(/^v/i, '');
}

// Values in /etc/os-release are shell-style: optional quotes and escapes.
function parseOsRelease(text) {
  const result = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const index = trimmed.indexOf('=');
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if (!key) continue;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    value = value.replace(/\\(["'\\$`])/g, '$1');
    result[key] = value;
  }
  return result;
}

function normalizeDistroName(name) {
  let value = String(name || '').trim();
  if (!value) return '';
  value = value.replace(/^GNU\/Linux$/i, 'Linux');
  value = value.replace(/\s+GNU\/Linux$/i, '');
  value = value.replace(/\s+Linux$/i, '');
  return value.trim();
}

function detectLinuxOsName(osReleaseText) {
  const info = parseOsRelease(osReleaseText);
  const distro = normalizeDistroName(info.NAME || info.ID || '');
  const version = String(info.VERSION_ID || info.VERSION || '').trim();
  if (distro && version) return `Linux ${distro} ${version}`;
  if (distro) return `Linux ${distro}`;
  return 'Linux';
}

function detectWindowsOsName(release) {
  const parts = String(release || '').split('.').map((part) => parseInt(part, 10));
  const major = Number.isFinite(parts[0]) ? parts[0] : 10;
  const minor = Number.isFinite(parts[1]) ? parts[1] : 0;
  const build = Number.isFinite(parts[2]) ? parts[2] : 0;
  if (major === 10) return build >= 22000 ? 'Windows 11' : 'Windows 10';
  if (major === 6 && minor === 3) return 'Windows 8.1';
  if (major === 6 && minor === 2) return 'Windows 8';
  if (major === 6 && minor === 1) return 'Windows 7';
  return `Windows ${major}`;
}

// Darwin kernel versions mapped to the macOS marketing release.
const DARWIN_TO_MACOS = {
  20: '11',
  21: '12',
  22: '13',
  23: '14',
  24: '15',
  25: '26'
};

function detectMacOsName(release) {
  const major = parseInt(String(release || '').split('.')[0], 10);
  if (!Number.isFinite(major)) return 'macOS';
  const mapped = DARWIN_TO_MACOS[major];
  if (mapped) return `macOS ${mapped}`;
  if (major === 19) return 'macOS 10.15';
  if (major >= 20) return `macOS ${major - 9}`;
  return 'macOS';
}

// Returns a short OS name and version such as "Linux Fedora 41",
// "Windows 11" or "macOS 15". Options exist so callers and tests can supply
// the platform values without touching the host system.
function detectOsName(options = {}) {
  const platform = options.platform || process.platform;
  const release = options.release != null ? options.release : os.release();
  if (platform === 'linux') {
    let text = options.osReleaseText;
    if (text == null) {
      try {
        text = fs.readFileSync(options.osReleasePath || '/etc/os-release', 'utf8');
      } catch (e) {
        text = '';
      }
    }
    return detectLinuxOsName(text);
  }
  if (platform === 'win32') return detectWindowsOsName(release);
  if (platform === 'darwin') return detectMacOsName(release);
  const name = platform ? String(platform).charAt(0).toUpperCase() + String(platform).slice(1) : 'Unknown';
  return release ? `${name} ${String(release).split('.')[0]}` : name;
}

function getPlatformToken(platform) {
  if (platform === 'darwin') return 'Macintosh; Intel Mac OS X 10_15_7';
  if (platform === 'linux') return 'X11; Linux x86_64';
  return 'Windows NT 10.0; Win64; x64';
}

function buildNaptureToken(version, osName) {
  const clean = cleanVersion(version);
  const osText = String(osName || '').trim();
  if (!clean && !osText) return '';
  if (!clean) return `Napture (${osText})`;
  if (!osText) return `Napture/${clean}`;
  return `Napture/${clean} (${osText})`;
}

function buildStandardUserAgent(options = {}) {
  const platform = options.platform || process.platform;
  const chromiumVersion = String(options.chromiumVersion || DEFAULT_CHROMIUM_VERSION).trim() || DEFAULT_CHROMIUM_VERSION;
  return `Mozilla/5.0 (${getPlatformToken(platform)}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromiumVersion} Safari/537.36`;
}

function buildUserAgent(options = {}) {
  const standard = buildStandardUserAgent(options);
  const includeNapture = options.includeNapture !== false;
  if (!includeNapture) return standard;
  const osName = options.osName != null ? options.osName : detectOsName(options);
  const token = buildNaptureToken(options.version, osName);
  return token ? `${standard} ${token}` : standard;
}

module.exports = {
  DEFAULT_CHROMIUM_VERSION,
  cleanVersion,
  parseOsRelease,
  detectOsName,
  detectLinuxOsName,
  detectWindowsOsName,
  detectMacOsName,
  getPlatformToken,
  buildNaptureToken,
  buildStandardUserAgent,
  buildUserAgent
};
