// Napture landing page — platform detection, release details and hover motion.
// No backend: release data comes from the public GitHub API.

document.addEventListener('DOMContentLoaded', async () => {
  const Site = window.NaptureSite;
  const previewCanvasFrame = document.getElementById('browser-mockup');

  const QUESTIONNAIRE_URL = 'versions.html';
  const RELEASE_NOTES_URL = 'releases.html';

  const detectedDownloadBtn = document.getElementById('detected-download-btn');
  const detectedDownloadTitle = document.getElementById('detected-download-title');
  const detectedDownloadMeta = document.getElementById('detected-download-meta');
  const downloadCount = document.getElementById('download-count');

  const latestReleaseSummary = document.getElementById('latest-release-summary');
  const latestReleaseDownload = document.getElementById('latest-release-download');
  const latestReleaseDownloadTitle = document.getElementById('latest-release-download-title');
  const latestReleaseDownloadMeta = document.getElementById('latest-release-download-meta');
  const latestReleaseNotes = document.getElementById('latest-release-notes');

  const detectedPlatform = Site ? Site.detectOS() : 'win';
  const platformLabel = (Site && Site.PLATFORM_LABELS[detectedPlatform]) || 'your PC';

  // Every download button hands off to the questionnaire; it knows the right asset.
  if (detectedDownloadBtn) {
    detectedDownloadBtn.href = QUESTIONNAIRE_URL;
    if (detectedDownloadTitle) detectedDownloadTitle.textContent = `Download for ${platformLabel}`;
    if (detectedDownloadMeta) detectedDownloadMeta.textContent = 'Pick your install type next';
  }

  if (latestReleaseDownload) {
    latestReleaseDownload.href = QUESTIONNAIRE_URL;
    if (latestReleaseDownloadTitle) latestReleaseDownloadTitle.textContent = `Download for ${platformLabel}`;
  }

  if (Site) {
    try {
      const releases = await Site.getReleases();
      const release = Site.latestRelease(releases);

      if (!release) {
        if (latestReleaseSummary) latestReleaseSummary.textContent = 'No releases have been published yet.';
      } else {
        const version = `v${Site.tagVersion(release)}`;
        const releaseLabel = Site.releaseDisplayName(release, releases) || version;
        const date = Site.formatDate(release.published_at || release.created_at);

        if (latestReleaseSummary) {
          latestReleaseSummary.textContent = `${releaseLabel}${release.prerelease ? ' (pre-release)' : ''} • ${date}`;
        }
        if (detectedDownloadMeta) detectedDownloadMeta.textContent = `${releaseLabel} • pick your install type`;

        const latestDownloads = Site.releaseDownloads(release);
        // Keep counts hidden until a release has at least six downloads.
        if (downloadCount && latestDownloads >= 6) {
          downloadCount.textContent = `${latestDownloads.toLocaleString('en-US')} downloads already for ${releaseLabel}.`;
          downloadCount.hidden = false;
        }
        if (latestReleaseDownloadMeta) latestReleaseDownloadMeta.textContent = releaseLabel;
        if (latestReleaseNotes) latestReleaseNotes.href = `${RELEASE_NOTES_URL}#release-${release.tag_name}`;
      }
    } catch (error) {
      if (latestReleaseSummary) {
        latestReleaseSummary.innerHTML = `Could not reach GitHub right now. <a href="${RELEASE_NOTES_URL}" class="other-versions-link">See all releases</a>`;
      }
    }
  }

  // 3D isometric hover animation on the hero screenshot
  const interactiveWrapperFrame = document.querySelector('.hero-mockup-wrapper');
  if (interactiveWrapperFrame && previewCanvasFrame) {
    const heroRestTransform = 'rotateX(14deg) rotateY(-8deg) rotateZ(3deg) translateY(30px)';
    let heroRestTimer = null;

    interactiveWrapperFrame.addEventListener('mousemove', (mouseMoveEvent) => {
      window.clearTimeout(heroRestTimer);
      previewCanvasFrame.style.transition = 'transform 0.25s cubic-bezier(0.25, 0.8, 0.25, 1)';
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
      // Ease back to the resting angle first, so the mockup never snaps home.
      previewCanvasFrame.style.transition = 'transform 0.9s cubic-bezier(0.16, 1, 0.3, 1)';
      previewCanvasFrame.style.animation = 'none';
      previewCanvasFrame.style.transform = heroRestTransform;

      window.clearTimeout(heroRestTimer);
      heroRestTimer = window.setTimeout(() => {
        // The float keyframes start at the resting angle, so resuming is seamless.
        previewCanvasFrame.style.transition = '';
        previewCanvasFrame.style.transform = '';
        previewCanvasFrame.style.animation = '';
      }, 950);
    });
  }

  // The same tilt treatment for every feature screenshot.
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reducedMotion) {
    document.querySelectorAll('.feature-card').forEach((card) => {
      const media = card.querySelector('.feature-media');
      if (!media) return;

      card.addEventListener('mousemove', (mouseMoveEvent) => {
        const boundaryRect = card.getBoundingClientRect();
        const cursorXOffset = mouseMoveEvent.clientX - boundaryRect.left;
        const cursorYOffset = mouseMoveEvent.clientY - boundaryRect.top;
        const swingX = (cursorXOffset / boundaryRect.width - 0.5) * 10;
        const swingY = (cursorYOffset / boundaryRect.height - 0.5) * -8;

        media.style.transform = `rotateX(${swingY.toFixed(2)}deg) rotateY(${swingX.toFixed(2)}deg) translateY(-4px)`;
      });

      card.addEventListener('mouseleave', () => {
        media.style.transform = 'rotateX(0deg) rotateY(0deg) translateY(0)';
      });
    });
  }
});
