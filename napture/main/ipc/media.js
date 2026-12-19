// Media IPC: playback controls, the now-playing info the widget shows,
// favicon image loading, video streams and yt-dlp media downloads. The media
// state and downloader stay in the main process; the reassigned bookkeeping
// values are reached through getter/setter pairs.
const { spawn } = require('child_process');

module.exports = function registerMediaIpc(deps) {
  const {
    ipcMain,
    BrowserWindow,
    FAVICON_IMAGE_CACHE_LIMIT,
    PAGE_MEDIA_HELPERS,
    activeMediaDownloads,
    app,
    broadcastDownloadUpdated,
    broadcastMediaState,
    broadcastToOpenWindows,
    browserWindows,
    cleanDownloaderError,
    executeMediaScript,
    faviconImageCache,
    ffmpegBinary,
    fs,
    getMediaState,
    getMediaView,
    getSetting,
    isAnyBrowserWindowFocused,
    isPlayingTabVisibleAnywhere,
    loadFaviconImageDataUrl,
    mediaDownloader,
    path,
    saveDownloadHistory,
    startMediaVideoStream,
    stopMediaVideoStream,
    syncMediaStateToWindows,
    t,
    tabViews,
    updateCachedMediaInfo,
    ytDlpBinary,
    getCachedMediaInfo,
    setCachedMediaInfo,
    getDownloadHistory,
    mediaWatermark
  } = deps;

ipcMain.handle('is-media-tab-visible', (event, { tabId }) => {
  try { return isPlayingTabVisibleAnywhere(tabId); } catch (e) { return false; }
});

ipcMain.on('control-media', async (event, { action, value }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  const mediaTarget = getMediaView(win);
  if (!mediaTarget || !mediaTarget.view.webContents || mediaTarget.view.webContents.isDestroyed()) return;
  const wc = mediaTarget.view.webContents;
  const tabId = mediaTarget.tabId;

  if (action === 'play-pause') {
    executeMediaScript(wc, tabId, `
      (function() {
${PAGE_MEDIA_HELPERS}
        function findMedia() {
          const elements = findMediaElements().filter(el => !isDecorative(el));
          if (elements.length === 0) return null;
          return elements.find(el => !el.paused && (el.currentTime > 0 || isStreamingSource(el))) ||
                 findMainPlayer() ||
                 elements.find(el => el.duration > 0) ||
                 elements[0];
        }
        // A streaming service that publishes a now-playing session owns its
        // playback: press the control the user would press instead of pausing
        // an engine element the site does not follow (issue #111).
        if (hasActiveMediaSession() && clickPlayerControl('play-pause')) return 'dispatched';
        const v = findMedia();
        if (v) {
          const wasPaused = v.paused;
          try {
            if (wasPaused) { v.play(); } else { v.pause(); }
          } catch (e) {}
          if (v.paused !== wasPaused) return !v.paused;
        }
        // No element, or one that refused the toggle: the player is driven
        // somewhere this script cannot reach, so use the page's own control.
        if (clickPlayerControl('play-pause')) return 'dispatched';
        return null;
      })()
    `).then(async (result) => {
      if (typeof result === 'boolean') {
        await updateCachedMediaInfo(wc, tabId, result, win);
        broadcastMediaState({ tabId, state: result ? 'playing' : 'paused', mediaInfo: getCachedMediaInfo() });
        return;
      }
      // A player that only exposes a Media Session has no element to pause:
      // its audio engine is WebAudio, a hidden player library, or a frame the
      // page script cannot reach. The page's own control was already pressed
      // when there was one; otherwise route the control through the media-key
      // path next/previous already use. Either way the player answers a moment
      // later, so re-read the session state (#105, #111).
      if (result !== 'dispatched') {
        if (!wc || wc.isDestroyed()) return;
        wc.sendInputEvent({ type: 'keyDown', keyCode: 'MediaPlayPause' });
        wc.sendInputEvent({ type: 'keyUp', keyCode: 'MediaPlayPause' });
      }
      setTimeout(async () => {
        if (!wc || wc.isDestroyed()) return;
        await updateCachedMediaInfo(wc, tabId, undefined, win);
        const stillPlaying = !!(getCachedMediaInfo() && getCachedMediaInfo().tabId === tabId && getCachedMediaInfo().playing);
        broadcastMediaState({ tabId, state: stillPlaying ? 'playing' : 'paused', mediaInfo: getCachedMediaInfo() });
      }, 250);
    }).catch(() => {});
  } else if (action === 'next') {
    // The page's own control moves the queue that the site actually plays;
    // streaming services (Spotify) never react to the media key. Only fall back
    // to the key when no control was reachable, so a click is not doubled.
    executeMediaScript(wc, tabId, `
      (function() {
${PAGE_MEDIA_HELPERS}
        return clickPlayerControl('next') ? true : null;
      })()
    `).then((clicked) => {
      if (clicked || !wc || wc.isDestroyed()) return;
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'MediaNextTrack' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'MediaNextTrack' });
    }).catch(() => {});
  } else if (action === 'previous') {
    executeMediaScript(wc, tabId, `
      (function() {
${PAGE_MEDIA_HELPERS}
        return clickPlayerControl('previous') ? true : null;
      })()
    `).then((clicked) => {
      if (clicked || !wc || wc.isDestroyed()) return;
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'MediaPreviousTrack' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'MediaPreviousTrack' });
    }).catch(() => {});
  } else if (action === 'volume' || action === 'set-volume') {
    const isAbsolute = (action === 'set-volume');
    const change = typeof value === 'number' ? value : 0.05;
    executeMediaScript(wc, tabId, `
      (function() {
${PAGE_MEDIA_HELPERS}
        function findMedia() {
          const elements = findMediaElements().filter(el => !isDecorative(el));
          if (elements.length === 0) return null;
          return elements.find(el => !el.paused && (el.currentTime > 0 || isStreamingSource(el))) ||
                 findMainPlayer() ||
                 elements.find(el => el.duration > 0) ||
                 elements[0];
        }
        const v = findMedia();
        if (v) {
          let targetVol;
          if (${isAbsolute}) {
            targetVol = Math.max(0, Math.min(1, Math.round((${change}) * 100) / 100));
          } else {
            targetVol = Math.max(0, Math.min(1, Math.round((v.volume + (${change})) * 100) / 100));
          }
          v.volume = targetVol;
          if (v.volume > 0 && v.muted) {
            v.muted = false;
          }
          return { volume: v.volume, muted: v.muted };
        }
        return null;
      })()
    `).then(res => {
      if (res) {
        if (getCachedMediaInfo()) {
          getCachedMediaInfo().volume = res.volume;
          getCachedMediaInfo().muted = res.muted;
          syncMediaStateToWindows();
        }
        if (res.muted === false && wc.isAudioMuted()) {
          wc.setAudioMuted(false);
        }
        for (const w of browserWindows) {
          try { if (w && !w.isDestroyed()) w.webContents.send('media-volume-updated', res); } catch (e) {}
        }
      }
    }).catch(() => {});
  } else if (action === 'toggle-mute') {
    // Mute the tab's audio output rather than the <video>/<audio> element.
    // An element-level mute looks identical to an autoplay ad or GIF-style clip
    // to page-side media detection, which would close the widget (and take the
    // unmute button with it) the moment the user muted from here.
    const isMuted = !wc.isAudioMuted();
    wc.setAudioMuted(isMuted);
    let volume = 1;
    if (getCachedMediaInfo() && getCachedMediaInfo().tabId === tabId) {
      getCachedMediaInfo().muted = isMuted;
      if (typeof getCachedMediaInfo().volume === 'number') volume = getCachedMediaInfo().volume;
      syncMediaStateToWindows();
    }
    for (const w of browserWindows) {
      try { if (w && !w.isDestroyed()) w.webContents.send('media-volume-updated', { muted: isMuted, volume }); } catch (e) {}
    }
  }
});

ipcMain.handle('load-favicon-image', (event, faviconUrl) => {
  const url = typeof faviconUrl === 'string' ? faviconUrl : '';
  if (!url) return null;
  if (faviconImageCache.has(url)) return faviconImageCache.get(url);

  const probe = loadFaviconImageDataUrl(url);
  if (faviconImageCache.size >= FAVICON_IMAGE_CACHE_LIMIT) {
    const oldest = faviconImageCache.keys().next().value;
    if (oldest !== undefined) faviconImageCache.delete(oldest);
  }
  faviconImageCache.set(url, probe);
  return probe;
});

ipcMain.handle('get-active-media-info', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return null;
  const ms = getMediaState(win);
  const mediaTarget = getMediaView(win);
  if (mediaTarget && mediaTarget.view && mediaTarget.view.webContents && !mediaTarget.view.webContents.isDestroyed()) {
    await updateCachedMediaInfo(mediaTarget.view.webContents, mediaTarget.tabId, undefined, win);
  } else if (!getCachedMediaInfo()) {
    if (ms) ms.cachedMediaInfo = null;
  }
  // Shared: only discard when the tab is gone everywhere, not just in this window.
  if (getCachedMediaInfo() && getCachedMediaInfo().tabId && !tabViews.has(getCachedMediaInfo().tabId)) {
    setCachedMediaInfo(null);
    syncMediaStateToWindows();
  }
  return getCachedMediaInfo();
});

ipcMain.handle('get-os-window-focused', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  try {
    const focused = win ? win.isFocused() : true;
    return { focused, appFocused: focused || isAnyBrowserWindowFocused() };
  } catch (e) {
    return { focused: true, appFocused: true };
  }
});

ipcMain.on('start-media-video-stream', (event, { tabId }) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (win && tabId) {
    startMediaVideoStream(win, tabId);
  }
});

ipcMain.on('stop-media-video-stream', (event, { tabId }) => {
  const w = BrowserWindow.fromWebContents(event.sender);
  stopMediaVideoStream(tabId, w || undefined);
});

ipcMain.on('set-media-watermark', (event, payload) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || !mediaWatermark) return;
  const data = payload && typeof payload === 'object' ? payload : {};
  if (data.visible && data.tabId) {
    mediaWatermark.show(win, {
      tabId: data.tabId,
      aspect: data.aspect,
      width: data.width,
      height: data.height
    });
  } else {
    mediaWatermark.hide(win);
  }
});

ipcMain.handle('start-media-download', (event, payload) => {
  const requested = payload && typeof payload === 'object' ? payload : {};
  const url = typeof requested.url === 'string' ? requested.url.trim() : '';
  if (!mediaDownloader.isYouTubeVideoUrl(url)) {
    return { ok: false, error: 'Download Media is only available on YouTube video pages.' };
  }

  // Check the tools up front: failing here shows a single toast instead of
  // leaving a cancelled-looking entry in the downloads list.
  const ytdlp = ytDlpBinary();
  if (!ytdlp.found) {
    return { ok: false, error: 'YouTube downloads need yt-dlp, which Napture could not find. Reinstall Napture or set the NAPURE_YTDLP path.' };
  }
  const ffmpeg = ffmpegBinary();
  if (requested.kind === 'audio' && !ffmpeg.found) {
    return { ok: false, error: 'Saving MP3 needs FFmpeg. Install FFmpeg or drop an ffmpeg binary into Napture\'s bin folder.' };
  }

  const configuredDir = getSetting('downloadPath', app.getPath('downloads'));
  const downloadsDir = fs.existsSync(configuredDir) ? configuredDir : app.getPath('downloads');
  const outputTemplate = path.join(downloadsDir, '%(title).120B [%(id)s].%(ext)s');
  const args = mediaDownloader.buildYtDlpArgs({
    url,
    kind: requested.kind,
    quality: requested.quality,
    outputTemplate,
    // yt-dlp accepts a directory and looks for ffmpeg/ffprobe inside it.
    ffmpegPath: ffmpeg.found ? path.dirname(ffmpeg.path) : ''
  });
  if (!args) return { ok: false, error: t('media_format_unavailable') };

  const id = Date.now().toString() + '_' + Math.random().toString(36).substring(2, 7);
  const record = {
    id,
    name: mediaDownloader.describeDownload(requested.kind, requested.quality),
    path: '',
    sizeStr: t('unknown_size'),
    timeStr: t('status_starting'),
    type: 'media',
    completed: false,
    paused: false,
    // yt-dlp cannot pause mid-transfer, so the UI offers cancel only.
    pausable: false,
    cancelled: false,
    failed: false,
    progress: 0,
    startX: null,
    startY: null,
    url,
    media: { kind: requested.kind, quality: String(requested.quality), url }
  };
  getDownloadHistory().unshift(record);
  broadcastDownloadUpdated();
  broadcastToOpenWindows('download-started', record);

  let child;
  try {
    child = spawn(ytdlp.path, args, { windowsHide: true });
  } catch (e) {
    record.cancelled = true;
    record.failed = true;
    record.timeStr = t('status_failed');
    record.error = t('ytdlp_start_failed');
    saveDownloadHistory();
    broadcastDownloadUpdated();
    broadcastToOpenWindows('media-download-error', { id, message: t('ytdlp_start_failed') });
    return { ok: false, error: t('ytdlp_missing') };
  }

  const task = { child, record, cancelled: false, finished: false, stderr: '', lastBroadcastAt: 0, outputPath: '' };
  activeMediaDownloads.set(id, task);

  const finalize = (outcome, detail) => {
    if (task.finished) return;
    task.finished = true;
    activeMediaDownloads.delete(id);
    record.paused = false;

    if (outcome === 'completed') {
      record.completed = true;
      record.cancelled = false;
      record.progress = 100;
      record.timeStr = t('status_just_now');
      const filePath = task.outputPath || record.path;
      if (filePath) {
        record.path = filePath;
        try { record.name = path.basename(filePath); } catch (e) {}
        try { record.sizeStr = (fs.statSync(filePath).size / (1024 * 1024)).toFixed(1) + ' MB'; } catch (e) {}
        try {
          if (app && typeof app.getFileIcon === 'function') {
            app.getFileIcon(filePath, { size: 'normal' }).then((icon) => {
              if (icon && !icon.isEmpty()) {
                record.iconUrl = icon.toDataURL();
                broadcastDownloadUpdated();
              }
            }).catch(() => {});
          }
        } catch (e) {}
      }
      broadcastToOpenWindows('media-download-finished', { id, name: record.name, path: record.path });
    } else if (outcome === 'cancelled' || task.cancelled) {
      record.cancelled = true;
      record.completed = false;
      record.timeStr = t('status_cancelled');
    } else {
      // Failures still sit in the cancelled bucket, but the UI labels them
      // "Failed" so a broken tool is never reported as a user cancel.
      record.cancelled = true;
      record.failed = true;
      record.completed = false;
      record.timeStr = t('status_failed');
      const message = detail || t('download_failed');
      record.error = message;
      broadcastToOpenWindows('media-download-error', { id, name: record.name, message });
    }

    saveDownloadHistory();
    broadcastDownloadUpdated();
  };

  const handleLine = (line) => {
    const progress = mediaDownloader.parseProgressLine(line);
    if (progress) {
      record.progress = Math.round(progress.percent);
      if (progress.totalSize) record.sizeStr = progress.totalSize;
      record.timeStr = progress.eta
        ? t('download_progress_eta', { progress: record.progress, eta: progress.eta })
        : `${record.progress}%`;
      const now = Date.now();
      if (now - task.lastBroadcastAt >= 300) {
        task.lastBroadcastAt = now;
        broadcastDownloadUpdated();
      }
      return;
    }
    const outputPath = mediaDownloader.extractOutputPath(line);
    if (outputPath) {
      task.outputPath = outputPath;
      record.path = outputPath;
      try { record.name = path.basename(outputPath); } catch (e) {}
    }
  };

  const consume = (stream, isError) => {
    if (!stream) return;
    stream.setEncoding('utf8');
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk;
      let index = buffer.indexOf('\n');
      while (index !== -1) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        if (isError) task.stderr = task.stderr + '\n' + line;
        handleLine(line);
        index = buffer.indexOf('\n');
      }
    });
    stream.on('end', () => {
      if (!buffer.trim()) return;
      if (isError) task.stderr = task.stderr + '\n' + buffer;
      handleLine(buffer);
    });
  };
  consume(child.stdout, false);
  consume(child.stderr, true);

  child.on('error', (err) => {
    const missing = err && err.code === 'ENOENT';
    finalize('failed', missing
      ? 'yt-dlp was not found. Install yt-dlp and make sure it is on your PATH.'
      : cleanDownloaderError(err && err.message) || 'Could not start yt-dlp.');
  });

  child.on('close', (code) => {
    if (task.cancelled) {
      finalize('cancelled');
      return;
    }
    if (code === 0) {
      finalize('completed');
      return;
    }
    finalize('failed', cleanDownloaderError(task.stderr) || `yt-dlp stopped with exit code ${code}.`);
  });

  return { ok: true, id, name: record.name };
});
};
