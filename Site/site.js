// Napture static site — shared GitHub Releases helpers.
// The site has no backend: every version, download and release note comes from GitHub.
(function () {
  'use strict';

  // Only used to switch on the scroll-in motion; without JS everything stays visible.
  document.documentElement.classList.add('js');

  const REPO = 'nebuff/Napture';
  const REPO_URL = `https://github.com/${REPO}`;
  const RELEASES_URL = `${REPO_URL}/releases`;
  const API_RELEASES = `https://api.github.com/repos/${REPO}/releases?per_page=100`;

  const CACHE_KEY = 'napture_releases_cache_v1';
  const CACHE_TTL = 5 * 60 * 1000;
  const CACHE_LIMIT = 60;

  // The top banner only advertises a release for its first three days.
  // (Temporarily widened from 24h so the banner can be tested; use 24 * 60 * 60 * 1000 in production.)
  const BANNER_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;
  const QUESTIONNAIRE_URL = 'versions.html';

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
      downloadCount: Number(asset.download_count) || 0,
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

  // Package downloads for one release. Only files the page offers as downloads
  // count, and GitHub adds one download to every file as the release publishes,
  // so each file counts from its second download on.
  function releaseDownloads(release) {
    return releaseAssets(release).reduce(
      (sum, asset) => sum + Math.max(asset.downloadCount - 1, 0),
      0
    );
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

  // The release workflow titles named releases as Napture <version> "<NAME>".
  function releaseAlias(release) {
    const name = String((release && release.name) || '').trim();
    if (!name) return '';
    const match = /^Napture\s+\S+\s+"([\s\S]+)"$/.exec(name);
    if (match) return match[1].trim();
    return '';
  }

  function parseReleaseVersion(value) {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z]+(?:[.\-][0-9A-Za-z]+)*))?(?:\+[0-9A-Za-z]+(?:[.\-][0-9A-Za-z]+)*)?$/.exec(String(value || ''));
    if (!match) return null;
    return {
      major: Number(match[1]),
      minor: Number(match[2]),
      patch: Number(match[3]),
      prerelease: match[4] || ''
    };
  }

  // Prerelease suffixes count as their base version.
  function compareReleaseBase(a, b) {
    return (a.major - b.major) || (a.minor - b.minor) || (a.patch - b.patch);
  }

  // A release without a quoted name inherits the name from the highest named
  // release in the same major line at or below its version.
  function inheritedReleaseAlias(release, releases) {
    const target = parseReleaseVersion(tagVersion(release));
    if (!target || !Array.isArray(releases)) return '';
    let best = '';
    let bestVersion = null;
    for (const candidate of releases) {
      const version = parseReleaseVersion(tagVersion(candidate));
      if (!version || version.major !== target.major) continue;
      if (compareReleaseBase(version, target) > 0) continue;
      const alias = releaseAlias(candidate);
      if (!alias) continue;
      if (!bestVersion) {
        best = alias;
        bestVersion = version;
        continue;
      }
      const base = compareReleaseBase(version, bestVersion);
      if (base > 0 || (base === 0 && !version.prerelease && bestVersion.prerelease)) {
        best = alias;
        bestVersion = version;
      }
    }
    return best;
  }

  function releaseDisplayName(release, releases) {
    const alias = releaseAlias(release) || inheritedReleaseAlias(release, releases);
    if (!alias) return '';
    return `Napture ${tagVersion(release)} "${alias}"`;
  }

  function formatDate(isoString) {
    if (!isoString) return '';
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  // "40 minutes ago", "3 hours ago", ...
  function timeAgo(isoString, now) {
    if (!isoString) return '';
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return '';

    const reference = Number.isFinite(now) ? now : Date.now();
    const seconds = Math.max(0, Math.floor((reference - date.getTime()) / 1000));

    if (seconds < 45) return 'just now';

    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;

    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;

    const days = Math.floor(hours / 24);
    return `${days} day${days === 1 ? '' : 's'} ago`;
  }

  function isRecentRelease(release, now) {
    if (!release) return false;
    const stamp = release.published_at || release.created_at;
    if (!stamp) return false;

    const published = new Date(stamp).getTime();
    if (Number.isNaN(published)) return false;

    const reference = Number.isFinite(now) ? now : Date.now();
    const age = reference - published;
    return age >= 0 && age < BANNER_WINDOW_MS;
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

  // The notes are Markdown from GitHub, so marked's HTML goes through the
  // allow-list in sanitize.js before it is put on the page. Without either
  // script the Markdown is shown as plain text, which keeps the page safe.
  function renderMarkdown(markdown) {
    if (!markdown) return '';
    if (!window.marked || typeof window.marked.parse !== 'function') {
      return `<pre>${escapeHtml(markdown)}</pre>`;
    }
    const html = window.marked.parse(markdown, { gfm: true, breaks: false });
    const sanitizer = window.NaptureSanitize;
    if (!sanitizer || typeof sanitizer.html !== 'function') {
      return `<pre>${escapeHtml(markdown)}</pre>`;
    }
    return sanitizer.html(html);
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

  function createAssetRow(asset, options) {
    const config = options || {};
    const row = document.createElement('div');
    row.className = config.className || 'release-asset';

    const info = document.createElement('div');
    info.className = 'version-info';

    const platformSpan = document.createElement('span');
    platformSpan.className = 'version-platform';
    platformSpan.textContent = PLATFORM_LABELS[asset.platform] || asset.platform;
    info.appendChild(platformSpan);

    const archSpan = document.createElement('span');
    archSpan.className = 'version-arch';
    archSpan.textContent = ARCH_LABELS[asset.arch] || asset.arch;
    info.appendChild(archSpan);

    if (config.showVersion) {
      const versionSpan = document.createElement('span');
      versionSpan.className = 'version-num';
      versionSpan.textContent = `v${asset.version}`;
      info.appendChild(versionSpan);
    }

    const formatSpan = document.createElement('span');
    formatSpan.className = 'version-format';
    formatSpan.textContent = asset.formatName;
    info.appendChild(formatSpan);

    const sizeSpan = document.createElement('span');
    sizeSpan.className = 'version-size';
    sizeSpan.textContent = formatBytes(asset.size);
    info.appendChild(sizeSpan);

    const checksum = createChecksumControl(asset.digest);
    if (checksum) info.appendChild(checksum);

    const btn = document.createElement('a');
    btn.className = 'other-download-btn';
    btn.href = asset.url;
    btn.textContent = 'Download';
    btn.setAttribute('download', asset.name);

    row.appendChild(info);
    row.appendChild(btn);
    return row;
  }

  function createDropdown(title, bodyNode, options) {
    const config = options || {};
    const details = document.createElement('details');
    details.className = 'release-dropdown';

    const summary = document.createElement('summary');
    summary.className = 'release-dropdown-summary';

    const titleWrap = document.createElement('span');
    titleWrap.className = 'release-dropdown-title';
    titleWrap.textContent = title;
    summary.appendChild(titleWrap);

    if (config.count) {
      const count = document.createElement('span');
      count.className = 'release-dropdown-count';
      count.textContent = config.count;
      titleWrap.appendChild(count);
    }

    const chevron = document.createElement('span');
    chevron.className = 'release-dropdown-chevron';
    chevron.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
    summary.appendChild(chevron);
    details.appendChild(summary);

    const body = document.createElement('div');
    body.className = 'release-dropdown-body';
    body.appendChild(bodyNode);
    details.appendChild(body);

    return details;
  }

  function createReleaseCard(release, options) {
    const config = options || {};
    const card = document.createElement('article');
    card.className = 'release-card';
    card.id = `${config.idPrefix || 'release-'}${release.tag_name}`;

    const header = document.createElement('header');
    header.className = 'release-card-header';

    const heading = document.createElement('div');
    const title = document.createElement('h2');
    title.className = 'release-title';
    const titleLink = document.createElement('a');
    titleLink.href = release.html_url;
    titleLink.target = '_blank';
    titleLink.rel = 'noopener';
    titleLink.textContent = releaseDisplayName(release, config.releases) || release.name || release.tag_name;
    title.appendChild(titleLink);

    const meta = document.createElement('div');
    meta.className = 'release-meta';

    const tag = document.createElement('span');
    tag.className = 'release-tag';
    tag.textContent = release.tag_name;
    meta.appendChild(tag);

    if (release.prerelease) {
      const badge = document.createElement('span');
      badge.className = 'release-badge';
      badge.textContent = 'Pre-release';
      meta.appendChild(badge);
    }

    const date = document.createElement('span');
    date.className = 'release-date';
    date.textContent = formatDate(release.published_at || release.created_at);
    meta.appendChild(date);

    heading.appendChild(title);
    heading.appendChild(meta);

    const githubButton = document.createElement('a');
    githubButton.className = 'other-download-btn';
    githubButton.href = release.html_url;
    githubButton.target = '_blank';
    githubButton.rel = 'noopener';
    githubButton.textContent = 'View on GitHub';

    header.appendChild(heading);
    header.appendChild(githubButton);
    card.appendChild(header);

    if (release.body && release.body.trim()) {
      const notes = document.createElement('div');
      notes.className = 'markdown-body release-notes';
      notes.innerHTML = renderMarkdown(release.body);
      card.appendChild(createDropdown("What's new", notes));
    }

    const assets = releaseAssets(release);
    const downloads = document.createElement('div');
    if (assets.length > 0) {
      downloads.className = 'release-assets';
      assets.forEach(asset => downloads.appendChild(createAssetRow(asset, { className: 'release-asset' })));
    } else {
      const none = document.createElement('p');
      none.className = 'release-date';
      none.textContent = 'No installer assets were attached to this release.';
      downloads.appendChild(none);
    }
    card.appendChild(createDropdown('Downloads', downloads, { count: assets.length ? String(assets.length) : '' }));

    return card;
  }

  function createReleaseBanner(release, releases) {
    const banner = document.createElement('div');
    banner.className = 'release-banner';
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-label', 'New release');

    const inner = document.createElement('div');
    inner.className = 'release-banner-inner';

    const text = document.createElement('p');
    text.className = 'release-banner-text';

    const version = document.createElement('span');
    version.className = 'release-banner-version';
    version.textContent = releaseDisplayName(release, releases) || `v${tagVersion(release)}`;

    const time = document.createElement('span');
    time.className = 'release-banner-time';
    time.textContent = timeAgo(release.published_at || release.created_at);

    const link = document.createElement('a');
    link.className = 'release-banner-link';
    link.href = QUESTIONNAIRE_URL;
    link.textContent = 'Go download it \u2192';

    text.append(
      version,
      document.createTextNode(' Got released '),
      time,
      document.createTextNode('! '),
      link
    );
    inner.appendChild(text);
    banner.appendChild(inner);
    return banner;
  }

  function initReleaseBanner() {
    if (document.querySelector('.release-banner')) return;

    getReleases().then((releases) => {
      const release = latestRelease(releases);
      if (!isRecentRelease(release)) return;

      const banner = createReleaseBanner(release, releases);
      document.body.insertBefore(banner, document.body.firstChild);

      // The fixed header and anchor offsets sit below the banner's measured height.
      const syncHeight = () => {
        document.documentElement.style.setProperty('--release-banner-height', `${banner.offsetHeight}px`);
      };
      syncHeight();
      window.addEventListener('resize', syncHeight);
      if (document.fonts && document.fonts.ready) {
        document.fonts.ready.then(syncHeight).catch(() => {});
      }
    }).catch(() => {
      // The banner is a bonus; every page already handles a failed GitHub request.
    });
  }

  // Soft scroll-in for elements marked .reveal, using the hero's easing.
  function initReveals() {
    const items = document.querySelectorAll('.reveal');
    if (items.length === 0) return;

    const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion || typeof window.IntersectionObserver !== 'function') {
      items.forEach(item => item.classList.add('is-visible'));
      return;
    }

    const observer = new window.IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        observer.unobserve(entry.target);
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -8% 0px' });

    items.forEach(item => observer.observe(item));
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initReveals);
    document.addEventListener('DOMContentLoaded', initReleaseBanner);
  } else {
    initReveals();
    initReleaseBanner();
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
    releaseDownloads,
    detectOS,
    detectArch,
    preferredFormats,
    pickAsset,
    tagVersion,
    releaseAlias,
    releaseDisplayName,
    formatDate,
    timeAgo,
    isRecentRelease,
    formatBytes,
    escapeHtml,
    renderMarkdown,
    createChecksumControl,
    createAssetRow,
    createReleaseCard,
    createReleaseBanner,
    initReleaseBanner,
    initReveals
  };
})();
