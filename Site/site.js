// Napture static site — shared GitHub Releases helpers.
// The site has no backend: every version, download and release note comes from GitHub.
(function () {
  'use strict';

  const REPO = 'nebuff/Napture';
  const REPO_URL = `https://github.com/${REPO}`;
  const RELEASES_URL = `${REPO_URL}/releases`;
  const API_RELEASES = `https://api.github.com/repos/${REPO}/releases?per_page=100`;

  const CACHE_KEY = 'napture_releases_cache_v1';
  const CACHE_TTL = 5 * 60 * 1000;
  const CACHE_LIMIT = 60;

  const PLATFORM_LABELS = { win: 'Windows', mac: 'macOS', linux: 'Linux' };
  const PLATFORM_ORDER = { win: 0, mac: 1, linux: 2 };
  const ARCH_LABELS = { x86: '64-bit (Intel/AMD)', arm: 'ARM64' };

  const FORMAT_META = {
    setup: { label: 'Installer Setup (.exe)', advanced: false, order: 0 },
    dmg: { label: 'Disk Image (.dmg)', advanced: false, order: 1 },
    deb: { label: 'Debian / Ubuntu (.deb)', advanced: false, order: 2 },
    rpm: { label: 'Fedora / RHEL (.rpm)', advanced: false, order: 3 },
    portable: { label: 'Portable Executable (.exe)', advanced: true, order: 10 },
    zip: { label: 'Archive (.zip)', advanced: true, order: 11 },
    appimage: { label: 'Universal AppImage (.AppImage)', advanced: true, order: 12 },
    'tar.gz': { label: 'Compressed Tarball (.tar.gz)', advanced: true, order: 13 },
    flatpak: { label: 'Flatpak (.flatpak)', advanced: true, order: 14 },
    snap: { label: 'Snap (.snap)', advanced: true, order: 15 },
    pacman: { label: 'Arch Package (.pacman)', advanced: true, order: 16 }
  };

  // napture-<version>-<arch>-<os>[-portable].<ext>
  const ASSET_PATTERN = /^napture-(.+)-(x64|arm64|aarch64|amd64|x86_64)-(windows|macos|linux)(-portable)?\.(exe|dmg|zip|deb|rpm|appimage|tar\.gz|flatpak|snap|pacman)$/i;
  const PLATFORM_KEYS = { windows: 'win', macos: 'mac', linux: 'linux' };

  function parseAsset(asset) {
    const match = ASSET_PATTERN.exec(asset.name || '');
    if (!match) return null;

    const platform = PLATFORM_KEYS[match[3].toLowerCase()];
    const arch = /^(arm64|aarch64)$/i.test(match[2]) ? 'arm' : 'x86';
    let format = match[5].toLowerCase();
    if (format === 'exe') format = match[4] ? 'portable' : 'setup';

    const meta = FORMAT_META[format];
    if (!platform || !meta) return null;

    return {
      name: asset.name,
      url: asset.browser_download_url,
      size: asset.size,
      digest: String(asset.digest || '').replace(/^sha256:/i, ''),
      platform,
      arch,
      format,
      formatName: meta.label,
      advanced: meta.advanced,
      order: meta.order,
      version: match[1]
    };
  }

  function releaseAssets(release) {
    return (release && release.assets ? release.assets : [])
      .map(parseAsset)
      .filter(Boolean)
      .sort((a, b) =>
        (PLATFORM_ORDER[a.platform] - PLATFORM_ORDER[b.platform]) ||
        (a.order - b.order) ||
        a.arch.localeCompare(b.arch)
      );
  }

  async function getReleases() {
    try {
      const raw = sessionStorage.getItem(CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        if (cached && cached.at && Date.now() - cached.at < CACHE_TTL && Array.isArray(cached.releases)) {
          return cached.releases;
        }
      }
    } catch (e) {
      // Ignore unusable caches (storage disabled, quota, old format).
    }

    const response = await fetch(API_RELEASES, {
      headers: { Accept: 'application/vnd.github+json' }
    });
    if (!response.ok) {
      throw new Error(`GitHub API responded with ${response.status}`);
    }

    const releases = (await response.json()).filter(release => !release.draft);

    try {
      sessionStorage.setItem(CACHE_KEY, JSON.stringify({
        at: Date.now(),
        releases: releases.slice(0, CACHE_LIMIT)
      }));
    } catch (e) {
      // Caching is best effort.
    }

    return releases;
  }

  function latestRelease(releases) {
    return (releases || []).find(release => !release.prerelease) || (releases || [])[0] || null;
  }

  function detectOS() {
    const userAgent = (navigator.userAgent || '').toLowerCase();
    const platform = (navigator.platform || '').toLowerCase();
    const oscpu = (navigator.oscpu || '').toLowerCase();

    if (navigator.userAgentData && navigator.userAgentData.platform) {
      const hinted = navigator.userAgentData.platform.toLowerCase();
      if (hinted.includes('win')) return 'win';
      if (hinted.includes('mac')) return 'mac';
      if (hinted.includes('linux') || hinted.includes('android') || hinted.includes('cros')) return 'linux';
    }

    if (/mac|macintosh|macintel|ipad|iphone|ipod/.test(platform) || /macintosh|mac os x/.test(userAgent) || /macintosh|mac os x/.test(oscpu)) {
      return 'mac';
    }
    if (/win|windows/.test(platform) || /windows nt|win32|win64|wow64/.test(userAgent) || /windows nt|win32|win64/.test(oscpu)) {
      return 'win';
    }
    return 'linux';
  }

  function detectArch(os) {
    const userAgent = (navigator.userAgent || '').toLowerCase();
    const platform = (navigator.platform || '').toLowerCase();
    const oscpu = (navigator.oscpu || '').toLowerCase();

    if (/arm64|aarch64|armv7|armv8|apple silicon/.test(userAgent) || /arm64|aarch64/.test(platform) || /arm64|aarch64/.test(oscpu)) {
      return 'arm';
    }
    if (os === 'mac') {
      return /intel|x86/.test(`${userAgent} ${platform}`) ? 'x86' : 'arm';
    }
    return 'x86';
  }

  function preferredFormats(os) {
    if (os === 'win') return ['setup', 'portable'];
    if (os === 'mac') return ['dmg', 'zip'];

    const environment = `${navigator.userAgent || ''} ${navigator.platform || ''}`.toLowerCase();
    if (/fedora|rhel|centos|red ?hat/.test(environment)) return ['rpm', 'appimage', 'deb', 'tar.gz'];
    if (/ubuntu|debian|mint|pop!?_os/.test(environment)) return ['deb', 'appimage', 'rpm', 'tar.gz'];
    return ['appimage', 'deb', 'rpm', 'tar.gz'];
  }

  function pickAsset(assets, os, arch, formats) {
    const platformAssets = (assets || []).filter(asset => asset.platform === os);
    if (platformAssets.length === 0) return null;

    const wanted = formats || preferredFormats(os);
    const matchingFormat = wanted.flatMap(format => platformAssets.filter(asset => asset.format === format));
    const pool = matchingFormat.length > 0 ? matchingFormat : platformAssets;

    return pool.find(asset => asset.arch === arch) || pool[0];
  }

  function tagVersion(release) {
    return String((release && release.tag_name) || '').replace(/^v/i, '');
  }

  function formatDate(isoString) {
    if (!isoString) return '';
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '';
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderMarkdown(markdown) {
    if (!markdown) return '';
    if (window.marked && typeof window.marked.parse === 'function') {
      return window.marked.parse(markdown, { gfm: true, breaks: false });
    }
    return `<pre>${escapeHtml(markdown)}</pre>`;
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
    }
    return Promise.resolve(false);
  }

  function createChecksumControl(digest) {
    if (!digest) return null;

    const wrapper = document.createElement('span');
    wrapper.className = 'checksum-link-wrapper';

    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'checksum-link';
    link.textContent = 'Checksum';
    link.setAttribute('aria-label', 'Copy SHA-256 checksum');

    const tooltip = document.createElement('div');
    tooltip.className = 'checksum-tooltip';
    tooltip.innerHTML = `
      <div class="checksum-header">
        <span>SHA-256 Digest</span>
        <span class="checksum-hint">Click to copy</span>
      </div>
      <div class="menu-divider"></div>
      <div class="checksum-hash"></div>
    `;
    tooltip.querySelector('.checksum-hash').textContent = digest;

    link.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      copyText(digest).then((copied) => {
        if (!copied) return;
        link.classList.add('copied');
        link.textContent = 'Copied!';
        setTimeout(() => {
          link.classList.remove('copied');
          link.textContent = 'Checksum';
        }, 2000);
      });
    });

    wrapper.appendChild(link);
    wrapper.appendChild(tooltip);
    return wrapper;
  }

  window.NaptureSite = {
    REPO,
    REPO_URL,
    RELEASES_URL,
    PLATFORM_LABELS,
    PLATFORM_ORDER,
    ARCH_LABELS,
    FORMAT_META,
    parseAsset,
    releaseAssets,
    getReleases,
    latestRelease,
    detectOS,
    detectArch,
    preferredFormats,
    pickAsset,
    tagVersion,
    formatDate,
    formatBytes,
    escapeHtml,
    renderMarkdown,
    createChecksumControl
  };
})();
