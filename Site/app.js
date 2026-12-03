// Napture landing page — platform detection and GitHub release downloads.
// No backend: the primary button points straight at a release asset on GitHub.

document.addEventListener('DOMContentLoaded', async () => {
  const Site = window.NaptureSite;
  const detectedDownloadBtn = document.getElementById('detected-download-btn');
  const detectedDownloadTitle = document.getElementById('detected-download-title');
  const detectedDownloadMeta = document.getElementById('detected-download-meta');
  const latestReleaseMeta = document.getElementById('latest-release-meta');
  const detectedFormatOptions = document.getElementById('detected-download-formats');
  const previewCanvasFrame = document.getElementById('browser-mockup');

  if (!Site || !detectedDownloadBtn) return;

  const detectedPlatform = Site.detectOS();
  const detectedArchitecture = Site.detectArch(detectedPlatform);
  const platformLabel = Site.PLATFORM_LABELS[detectedPlatform] || 'your PC';

  // Sensible fallback before (or if) the GitHub API answers.
  detectedDownloadBtn.href = `${Site.RELEASES_URL}/latest`;
  if (detectedDownloadTitle) detectedDownloadTitle.textContent = `Download for ${platformLabel}`;
  if (detectedDownloadMeta) detectedDownloadMeta.textContent = 'Latest release on GitHub';

  function describeAsset(asset) {
    if (asset.format === 'rpm') return 'Fedora / RHEL';
    if (asset.format === 'deb') return 'Debian / Ubuntu';
    return Site.PLATFORM_LABELS[asset.platform] || platformLabel;
  }

  // Linux ships several package formats, so offer them all instead of a single guess.
  const LINUX_PACKAGE_FORMATS = ['appimage', 'deb', 'rpm', 'tar.gz'];

  function renderFormatOptions(assets, platform, architecture, primaryFormat) {
    if (!detectedFormatOptions) return;
    detectedFormatOptions.innerHTML = '';
    detectedFormatOptions.hidden = true;
    if (platform !== 'linux') return;

    const options = LINUX_PACKAGE_FORMATS
      .filter(format => format !== primaryFormat)
      .map(format => {
        const pool = assets.filter(asset => asset.platform === 'linux' && asset.format === format);
        return pool.find(asset => asset.arch === architecture) || pool[0] || null;
      })
      .filter(Boolean);

    if (options.length === 0) return;

    options.forEach(asset => {
      const link = document.createElement('a');
      link.className = 'download-format-btn';
      link.href = asset.url;

      const name = document.createElement('span');
      name.className = 'download-format-name';
      name.textContent = asset.formatName.replace(/\s*\(.*\)$/, '');
      link.appendChild(name);

      const details = [`.${asset.format}`, Site.formatBytes(asset.size)];
      if (asset.arch !== architecture) details.push(Site.ARCH_LABELS[asset.arch] || asset.arch);

      const meta = document.createElement('span');
      meta.className = 'download-format-meta';
      meta.textContent = details.filter(Boolean).join(' \u2022 ');
      link.appendChild(meta);

      if (asset.digest) link.title = `SHA256: ${asset.digest}`;
      detectedFormatOptions.appendChild(link);
    });

    detectedFormatOptions.hidden = false;
  }

  async function applyLatestRelease() {
    let releases;
    try {
      releases = await Site.getReleases();
    } catch (error) {
      if (latestReleaseMeta) {
        latestReleaseMeta.innerHTML = `Could not reach GitHub right now. <a href="${Site.RELEASES_URL}" class="other-versions-link" style="margin-top: 0;">Browse releases on GitHub</a>`;
      }
      return;
    }

    const release = Site.latestRelease(releases);
    if (!release) {
      if (latestReleaseMeta) {
        latestReleaseMeta.textContent = 'No releases published yet.';
      }
      return;
    }

    const version = Site.tagVersion(release);
    const assets = Site.releaseAssets(release);
    const asset = Site.pickAsset(assets, detectedPlatform, detectedArchitecture);

    if (latestReleaseMeta) {
      latestReleaseMeta.innerHTML = `Latest release: <a href="releases.html#release-${Site.escapeHtml(release.tag_name)}" class="other-versions-link" style="margin-top: 0;">v${Site.escapeHtml(version)}</a>${release.prerelease ? ' (pre-release)' : ''}`;
    }

    if (!asset) {
      detectedDownloadBtn.href = release.html_url;
      if (detectedDownloadTitle) detectedDownloadTitle.textContent = 'Download on GitHub';
      if (detectedDownloadMeta) detectedDownloadMeta.textContent = `v${version} • See release assets`;
      if (detectedFormatOptions) detectedFormatOptions.hidden = true;
      return;
    }

    detectedDownloadBtn.href = asset.url;
    detectedDownloadBtn.classList.remove('disabled');
    detectedDownloadBtn.style.pointerEvents = 'auto';
    detectedDownloadBtn.style.opacity = '1';

    if (detectedDownloadTitle) {
      detectedDownloadTitle.textContent = `Download for ${describeAsset(asset)}`;
    }
    if (detectedDownloadMeta) {
      detectedDownloadMeta.textContent = `v${version} • ${asset.formatName}`;
      if (asset.digest) {
        detectedDownloadMeta.title = `SHA256: ${asset.digest}`;
      } else {
        detectedDownloadMeta.removeAttribute('title');
      }
    }

    renderFormatOptions(assets, detectedPlatform, detectedArchitecture, asset.format);
  }

  applyLatestRelease();

  // 3D isometric hover animation
  const interactiveWrapperFrame = document.querySelector('.hero-mockup-wrapper');
  if (interactiveWrapperFrame && previewCanvasFrame) {
    previewCanvasFrame.style.transition = 'transform 0.25s cubic-bezier(0.25, 0.8, 0.25, 1)';

    interactiveWrapperFrame.addEventListener('mousemove', (mouseMoveEvent) => {
      const boundaryRect = interactiveWrapperFrame.getBoundingClientRect();
      const cursorXOffset = mouseMoveEvent.clientX - boundaryRect.left;
      const cursorYOffset = mouseMoveEvent.clientY - boundaryRect.top;
      const widthMidpoint = boundaryRect.width / 2;
      const heightMidpoint = boundaryRect.height / 2;

      const calculationTiltX = ((heightMidpoint - cursorYOffset) / heightMidpoint) * 10 + 12;
      const calculationSwingY = ((cursorXOffset - widthMidpoint) / widthMidpoint) * 12 - 6;

      previewCanvasFrame.style.transform = `rotateX(${calculationTiltX}deg) rotateY(${calculationSwingY}deg) rotateZ(2.5deg) translateY(15px)`;
      previewCanvasFrame.style.animation = 'none';
    });

    interactiveWrapperFrame.addEventListener('mouseleave', () => {
      previewCanvasFrame.style.transition = 'transform 1s cubic-bezier(0.16, 1, 0.3, 1)';
      previewCanvasFrame.style.animation = 'float 6s ease-in-out infinite alternate';
    });
  }
});
