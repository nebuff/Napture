// Media downloader options and yt-dlp plumbing.
//
// Shared by the renderer (the link bar's three-dot menu) and the main process
// (the yt-dlp backend), so the formats offered in the menu are exactly the ones
// the downloader can run. Loads as CommonJS in Node and as a browser script
// (`window.NaptureMediaDownloadOptions`), like page-actions.js.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.NaptureMediaDownloadOptions = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const MEDIA_DOWNLOAD_ACTION = 'page-actions-download-media';

  const DOWNLOAD_ICON = '<svg viewBox="0 0 24 24" width="15" height="15" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>';

  // Audio is re-encoded to MP3; the bitrate is the file-size trade-off.
  const AUDIO_OPTIONS = [
    { quality: '128', label: '128 kbps — smallest file', bitrate: '128K' },
    { quality: '192', label: '192 kbps — balanced', bitrate: '192K' },
    { quality: '320', label: '320 kbps — best quality', bitrate: '320K' }
  ];

  // Video is merged into MP4 at or below the chosen height.
  const VIDEO_OPTIONS = [
    { quality: '360', label: '360p — smallest file', height: 360 },
    { quality: '480', label: '480p', height: 480 },
    { quality: '720', label: '720p — HD', height: 720 },
    { quality: '1080', label: '1080p — Full HD', height: 1080 },
    { quality: '1440', label: '1440p — 2K, large file', height: 1440 },
    { quality: '2160', label: '2160p — 4K, largest file', height: 2160 }
  ];

  const YOUTUBE_HOSTS = new Set([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'music.youtube.com',
    'youtube-nocookie.com',
    'www.youtube-nocookie.com',
    'youtu.be'
  ]);

  const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

  function parseUrl(value) {
    try {
      return new URL(String(value == null ? '' : value));
    } catch (e) {
      return null;
    }
  }

  function isVideoId(id) {
    return VIDEO_ID_RE.test(String(id == null ? '' : id));
  }

  /**
   * Return the 11-character video id for a YouTube watch/shorts/embed/live or
   * youtu.be link, or '' when the value is not a playable YouTube link.
   */
  function youtubeVideoId(value) {
    const parsed = parseUrl(value);
    if (!parsed) return '';
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    const host = String(parsed.hostname || '').toLowerCase();
    if (!YOUTUBE_HOSTS.has(host)) return '';

    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return isVideoId(id) ? id : '';
    }
    if (parsed.pathname === '/watch') {
      const id = parsed.searchParams.get('v') || '';
      return isVideoId(id) ? id : '';
    }
    const match = parsed.pathname.match(/^\/(?:shorts|embed|live|v)\/([A-Za-z0-9_-]{11})(?:[/?#]|$)/);
    return match ? match[1] : '';
  }

  function isYouTubeVideoUrl(value) {
    return youtubeVideoId(value) !== '';
  }

  function findAudioOption(quality) {
    const wanted = String(quality == null ? '' : quality);
    return AUDIO_OPTIONS.find((option) => option.quality === wanted) || null;
  }

  function findVideoOption(quality) {
    const wanted = String(quality == null ? '' : quality);
    return VIDEO_OPTIONS.find((option) => option.quality === wanted) || null;
  }

  /**
   * Build the nested "Download Media" menu entry for the given page URL, or
   * null when the page is not a YouTube video.
   */
  function buildDownloadMediaMenu(url) {
    if (!isYouTubeVideoUrl(url)) return null;
    const itemsFor = (kind) => (kind === 'audio' ? AUDIO_OPTIONS : VIDEO_OPTIONS).map((option) => ({
      label: option.label,
      action: MEDIA_DOWNLOAD_ACTION,
      payload: { kind, quality: option.quality }
    }));
    // Format level (MP3/MP4) sits between the media kind and the qualities,
    // so the menu reads Download Media › Audio › MP3 › 192 kbps.
    return {
      label: 'Download Media',
      icon: DOWNLOAD_ICON,
      submenu: [
        { label: 'Audio', submenu: [{ label: 'MP3', submenu: itemsFor('audio') }] },
        { label: 'Video', submenu: [{ label: 'MP4', submenu: itemsFor('video') }] }
      ]
    };
  }

  /** Human-readable label used until yt-dlp reports the real filename. */
  function describeDownload(kind, quality) {
    if (kind === 'audio') {
      const option = findAudioOption(quality);
      return option ? `Audio (MP3 ${option.quality} kbps)` : 'Audio (MP3)';
    }
    const option = findVideoOption(quality);
    return option ? `Video (MP4 ${option.quality}p)` : 'Video (MP4)';
  }

  /**
   * Build the yt-dlp argument list. Arguments are passed as an array (never a
   * shell string) and the URL is validated before it reaches this point.
   */
  function buildYtDlpArgs(input) {
    const options = input || {};
    const url = typeof options.url === 'string' ? options.url.trim() : '';
    const kind = options.kind === 'audio' ? 'audio' : (options.kind === 'video' ? 'video' : '');
    if (!isYouTubeVideoUrl(url) || !kind) return null;

    const args = ['--no-playlist', '--newline', '--progress', '--no-simulate', '--print', 'after_move:filepath'];

    if (kind === 'audio') {
      const option = findAudioOption(options.quality);
      if (!option) return null;
      args.push('-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', option.bitrate);
    } else {
      const option = findVideoOption(options.quality);
      if (!option) return null;
      if (options.ffmpegPath) {
        args.push(
          '-f',
          `bv*[height<=${option.height}]+ba/b[height<=${option.height}]`,
          '--merge-output-format',
          'mp4'
        );
      } else {
        // Merging separate video/audio streams needs FFmpeg, so without it
        // yt-dlp is limited to single-file (progressive) MP4 formats.
        args.push('-f', `b[height<=${option.height}]/bv*[height<=${option.height}]`);
      }
    }

    if (options.ffmpegPath) args.push('--ffmpeg-location', String(options.ffmpegPath));
    if (options.outputTemplate) args.push('-o', String(options.outputTemplate));
    args.push(url);
    return args;
  }

  // yt-dlp progress line, e.g.
  //   [download]  42.3% of  123.45MiB at    2.34MiB/s ETA 00:35
  const PROGRESS_RE = /\[download\]\s+(\d+(?:\.\d+)?)%\s+of\s+~?\s*([\d.]+\s*[KMGTP]?i?B)(?:\s+at\s+([\d.]+\s*[KMGTP]?i?B\/s))?(?:\s+ETA\s+(\d+(?::\d+)+))?/i;

  function parseProgressLine(line) {
    const match = PROGRESS_RE.exec(String(line == null ? '' : line));
    if (!match) return null;
    const percent = Number(match[1]);
    if (!Number.isFinite(percent)) return null;
    return {
      percent: Math.max(0, Math.min(100, percent)),
      totalSize: match[2] ? match[2].replace(/\s+/g, '') : '',
      speed: match[3] ? match[3].replace(/\s+/g, '') : '',
      eta: match[4] || ''
    };
  }

  /**
   * Pull the output file path out of a yt-dlp output line. Handles the
   * per-download Destination lines, the merger line, and the bare path that
   * `--print after_move:filepath` writes when the download finishes.
   */
  function extractOutputPath(line) {
    const text = String(line == null ? '' : line).trim();
    if (!text) return '';
    const destination = /^\[(?:download|ExtractAudio)\]\s+Destination:\s*(.+)$/.exec(text);
    if (destination) return destination[1].trim();
    const merged = /^\[Merger\]\s+Merging formats into\s+"?(.+?)"?\s*$/.exec(text);
    if (merged) return merged[1].trim();
    if (!text.startsWith('[') && /^([A-Za-z]:[\\/]|\/|\\\\)/.test(text)) return text;
    return '';
  }

  return {
    MEDIA_DOWNLOAD_ACTION,
    DOWNLOAD_ICON,
    AUDIO_OPTIONS,
    VIDEO_OPTIONS,
    youtubeVideoId,
    isYouTubeVideoUrl,
    findAudioOption,
    findVideoOption,
    buildDownloadMediaMenu,
    describeDownload,
    buildYtDlpArgs,
    parseProgressLine,
    extractOutputPath
  };
});
