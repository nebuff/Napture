// "What's new" release content for the installed Napture build.
//
// Content lives in WHATSNEW/<version>/NEW.md, with any images next to it. A
// version directory may be a stable build ("0.23.1") or a beta build
// ("0.23.1-beta"); only an exact version match is used, so a beta announcement
// never leaks into the stable channel. Images can be bundled with the app or
// pulled from GitHub: relative paths use the local asset when it exists and
// otherwise resolve to the repository's raw URL, and github.com/.../blob/...
// links written the way they appear in the web UI are rewritten to raw URLs.
'use strict';

const fs = require('fs');
const path = require('path');
const { renderReleaseNotesMarkdown } = require('./release-notes');

const WHATSNEW_DIR = 'WHATSNEW';
const REPO_OWNER = 'nebuff';
const REPO_NAME = 'Napture';
const REPO_REF = 'main';
const REPO_RAW_HOST = 'https://raw.githubusercontent.com';
const REPO_RAW_BASE = `${REPO_RAW_HOST}/${REPO_OWNER}/${REPO_NAME}/${REPO_REF}`;
const MARKDOWN_FILE = 'NEW.md';

const IMAGE_MIME_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function normalizeVersion(version) {
  return String(version == null ? '' : version).trim().replace(/^v/i, '');
}

function isDirectory(candidate) {
  try {
    return fs.statSync(candidate).isDirectory();
  } catch (e) {
    return false;
  }
}

// The packaged app keeps WHATSNEW at the app root (sibling of napture/), while
// tests and source checkouts can point at the repository's copy directly.
function resolveWhatsNewRoot(baseDir) {
  const candidates = [];
  if (baseDir) candidates.push(path.join(baseDir, WHATSNEW_DIR));
  candidates.push(path.join(__dirname, '..', WHATSNEW_DIR));
  candidates.push(path.join(__dirname, WHATSNEW_DIR));
  for (const candidate of candidates) {
    if (isDirectory(candidate)) return candidate;
  }
  return candidates[candidates.length - 1];
}

function resolveVersionDirectory(root, version) {
  const wanted = normalizeVersion(version);
  if (!wanted) return null;
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (e) {
    return null;
  }
  const match = entries.find((entry) => entry.isDirectory() && normalizeVersion(entry.name) === wanted);
  return match ? { name: match.name, path: path.join(root, match.name) } : null;
}

function findMarkdownFile(directory) {
  let entries;
  try {
    entries = fs.readdirSync(directory, { withFileTypes: true });
  } catch (e) {
    return null;
  }
  const entry = entries.find((item) => item.isFile() && item.name.toLowerCase() === MARKDOWN_FILE.toLowerCase());
  return entry ? path.join(directory, entry.name) : null;
}

// GitHub's web UI serves a page at /blob/ and /raw/; both need the
// raw.githubusercontent.com host before an <img> can load them.
function normalizeGithubImageUrl(rawUrl) {
  const url = String(rawUrl == null ? '' : rawUrl).trim();
  const match = url.match(/^https?:\/\/(?:www\.)?github\.com\/([^/]+)\/([^/]+)\/(?:blob|raw)\/([^/?#]+)\/(.+?)(?:[?#].*)?$/i);
  if (!match) return url;
  return `${REPO_RAW_HOST}/${match[1]}/${match[2]}/${match[3]}/${match[4]}`;
}

function encodePathSegments(value) {
  return String(value)
    .split('/')
    .filter((segment) => segment && segment !== '.')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function stripUrlSuffix(value) {
  return String(value).split('#')[0].split('?')[0];
}

function toDataUri(filePath) {
  try {
    const extension = path.extname(filePath).toLowerCase();
    const mime = IMAGE_MIME_TYPES[extension];
    if (!mime) return '';
    return `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`;
  } catch (e) {
    return '';
  }
}

// Resolve an image referenced by NEW.md. A local file wins so the page works
// offline; anything else is requested from the repository's raw URL. Paths are
// kept inside the version directory to avoid reading arbitrary files.
function createImageResolver(versionDir) {
  return function resolveImageUrl(rawUrl) {
    const value = String(rawUrl == null ? '' : rawUrl).trim().replace(/^<|>$/g, '');
    if (!value) return '';
    if (/^data:image\//i.test(value)) return value;
    if (/^\/\//.test(value)) return 'https:' + value;
    if (/^https?:\/\//i.test(value)) return normalizeGithubImageUrl(value);
    // Anything else with a scheme (javascript:, file:, mailto:, ...) is not an
    // image path and must never be rewritten into a URL.
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return '';

    const encodedRelative = stripUrlSuffix(value).replace(/^\.?\//, '');
    if (!encodedRelative) return '';
    let relative = encodedRelative;
    try {
      relative = decodeURIComponent(encodedRelative);
    } catch (e) {}
    const localPath = path.resolve(versionDir, relative);
    const base = path.resolve(versionDir) + path.sep;
    if (localPath.startsWith(base)) {
      const localImage = toDataUri(localPath);
      if (localImage) return localImage;
    }

    // GitHub-hosted markdown often points at WHATSNEW/<version>/... from the
    // repository root.
    if (encodedRelative === 'WHATSNEW' || encodedRelative.startsWith('WHATSNEW/')) {
      return `${REPO_RAW_BASE}/${encodePathSegments(encodedRelative)}`;
    }
    return `${REPO_RAW_BASE}/${WHATSNEW_DIR}/${encodeURIComponent(path.basename(versionDir))}/${encodePathSegments(encodedRelative)}`;
  };
}

function getWhatsNew(version, options) {
  const opts = options && typeof options === 'object' ? options : {};
  const root = resolveWhatsNewRoot(opts.root);
  const normalized = normalizeVersion(version);
  const resolved = resolveVersionDirectory(root, normalized);
  const result = {
    available: false,
    version: normalized,
    directory: null,
    root,
    markdown: '',
    html: '',
    reason: 'no-version-directory'
  };
  if (!resolved) return result;

  result.directory = resolved.name;
  const markdownPath = findMarkdownFile(resolved.path);
  if (!markdownPath) {
    result.reason = 'no-markdown';
    return result;
  }

  let markdown = '';
  try {
    markdown = fs.readFileSync(markdownPath, 'utf8');
  } catch (e) {
    result.reason = 'markdown-unreadable';
    return result;
  }
  if (!markdown.trim()) {
    result.reason = 'empty-markdown';
    return result;
  }

  result.available = true;
  result.reason = null;
  result.markdown = markdown;
  result.html = renderReleaseNotesMarkdown(markdown, {
    headingOffset: 0,
    imageUrl: createImageResolver(resolved.path)
  });
  return result;
}

// The popup opens by itself only for content the user has not dismissed yet.
// Once dismissed, the sidebar card carries the same announcement until the user
// dismisses that too; both states are stored per version.
function resolveWhatsNewState(version, content, seenVersion, dismissedVersion) {
  const normalized = normalizeVersion(version);
  const available = !!(content && content.available);
  const seen = normalizeVersion(seenVersion) === normalized;
  const dismissed = normalizeVersion(dismissedVersion) === normalized;
  return {
    version: normalized,
    available,
    seen,
    dismissed,
    autoShow: available && !seen,
    showCard: available && seen && !dismissed
  };
}

module.exports = {
  WHATSNEW_DIR,
  MARKDOWN_FILE,
  REPO_RAW_BASE,
  normalizeVersion,
  resolveWhatsNewRoot,
  resolveVersionDirectory,
  normalizeGithubImageUrl,
  createImageResolver,
  getWhatsNew,
  resolveWhatsNewState
};
