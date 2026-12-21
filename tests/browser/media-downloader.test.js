/**
 * @jest-environment jsdom
 */
// Built-in media downloader (issue #36): a yt-dlp backend reachable from the
// link bar's three-dot menu, with audio/video quality choices and progress or
// error reporting through the existing downloads pipeline.

const fs = require('fs');
const path = require('path');
const {
  loadRendererFixture,
  setRendererSetting,
  sendTabContextMenuAction
} = require('./helpers/renderer-fixture');

const root = path.join(__dirname, '..', '..');
const options = require(path.join(root, 'napture', 'media-download-options.js'));
// Match index.html: the options module loads before the menu model.
const pageActions = require(path.join(root, 'napture', 'page-actions.js'));
require(path.join(root, 'napture', 'custom-background-rules.js'));

function read(relPath) {
  return fs.readFileSync(path.join(root, relPath), 'utf8');
}

describe('media download options', () => {
  it('detects YouTube video links in every supported form', () => {
    expect(options.youtubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(options.youtubeVideoId('https://youtube.com/watch?v=dQw4w9WgXcQ&list=PL1&t=30s')).toBe('dQw4w9WgXcQ');
    expect(options.youtubeVideoId('https://m.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(options.youtubeVideoId('https://music.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(options.youtubeVideoId('https://youtu.be/dQw4w9WgXcQ?t=10')).toBe('dQw4w9WgXcQ');
    expect(options.youtubeVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(options.youtubeVideoId('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(options.youtubeVideoId('https://www.youtube.com/live/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(options.youtubeVideoId('http://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
  });

  it('rejects everything that is not a playable YouTube video', () => {
    expect(options.youtubeVideoId('https://www.youtube.com/')).toBe('');
    expect(options.youtubeVideoId('https://www.youtube.com/@channel')).toBe('');
    expect(options.youtubeVideoId('https://www.youtube.com/watch?v=short')).toBe('');
    expect(options.youtubeVideoId('https://youtu.be/')).toBe('');
    expect(options.youtubeVideoId('https://example.com/watch?v=dQw4w9WgXcQ')).toBe('');
    expect(options.youtubeVideoId('https://notyoutube.com/watch?v=dQw4w9WgXcQ')).toBe('');
    expect(options.youtubeVideoId('javascript:alert(1)//youtube.com/watch?v=dQw4w9WgXcQ')).toBe('');
    expect(options.youtubeVideoId('file:///youtube.com/watch?v=dQw4w9WgXcQ')).toBe('');
    expect(options.youtubeVideoId('not a url')).toBe('');
    expect(options.youtubeVideoId('')).toBe('');
    expect(options.youtubeVideoId(null)).toBe('');
    expect(options.isYouTubeVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(true);
    expect(options.isYouTubeVideoUrl('https://example.com/')).toBe(false);
  });

  it('offers nested audio and video quality choices for YouTube pages only', () => {
    const menu = options.buildDownloadMediaMenu('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(menu).toEqual(expect.objectContaining({ label: 'Download Media' }));
    expect(menu.submenu.map((item) => item.label)).toEqual(['Audio', 'Video']);
    expect(menu.submenu.map((item) => item.submenu.map((format) => format.label)))
      .toEqual([['MP3'], ['MP4']]);
    // The format level only groups; the qualities carry the actions.
    expect(menu.submenu[0].submenu[0].action).toBeUndefined();

    const audio = menu.submenu[0].submenu[0].submenu;
    expect(audio.map((item) => item.payload)).toEqual([
      { kind: 'audio', quality: '128' },
      { kind: 'audio', quality: '192' },
      { kind: 'audio', quality: '320' }
    ]);
    expect(audio.every((item) => item.action === 'page-actions-download-media')).toBe(true);

    const video = menu.submenu[1].submenu[0].submenu;
    expect(video.map((item) => item.payload.quality)).toEqual(['360', '480', '720', '1080', '1440', '2160']);
    expect(video.every((item) => item.payload.kind === 'video')).toBe(true);
    expect(video[0].label).toContain('smallest file');
    expect(video[video.length - 1].label).toContain('largest file');

    expect(options.buildDownloadMediaMenu('https://example.com/article')).toBeNull();
    expect(options.buildDownloadMediaMenu('')).toBeNull();
  });

  it('builds MP3 arguments with the requested bitrate and the URL last', () => {
    const args = options.buildYtDlpArgs({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      kind: 'audio',
      quality: '192',
      outputTemplate: '/downloads/%(title)s.%(ext)s'
    });

    expect(args).toEqual(expect.arrayContaining([
      '--no-playlist', '--newline', '--progress', '--no-simulate',
      '--print', 'after_move:filepath',
      '-f', 'ba/b', '-x', '--audio-format', 'mp3', '--audio-quality', '192K',
      '-o', '/downloads/%(title)s.%(ext)s'
    ]));
    expect(args[args.length - 1]).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  it('builds MP4 arguments capped at the requested height', () => {
    const args = options.buildYtDlpArgs({
      url: 'https://youtu.be/dQw4w9WgXcQ',
      kind: 'video',
      quality: '720',
      ffmpegPath: '/opt/media/ffmpeg'
    });

    expect(args).toEqual(expect.arrayContaining([
      '-f', 'bv*[height<=720]+ba/b[height<=720]', '--merge-output-format', 'mp4',
      '--ffmpeg-location', '/opt/media/ffmpeg'
    ]));
    expect(args[args.length - 1]).toBe('https://youtu.be/dQw4w9WgXcQ');
  });

  it('falls back to single-file MP4 formats when FFmpeg is unavailable', () => {
    const args = options.buildYtDlpArgs({
      url: 'https://youtu.be/dQw4w9WgXcQ',
      kind: 'video',
      quality: '720'
    });

    expect(args).toEqual(expect.arrayContaining(['-f', 'b[height<=720]/bv*[height<=720]']));
    expect(args).not.toContain('--merge-output-format');
    expect(args).not.toContain('--ffmpeg-location');
  });

  it('refuses unknown formats and non-YouTube URLs', () => {
    expect(options.buildYtDlpArgs({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', kind: 'audio', quality: '999'
    })).toBeNull();
    expect(options.buildYtDlpArgs({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', kind: 'video', quality: '128'
    })).toBeNull();
    expect(options.buildYtDlpArgs({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', kind: 'gif', quality: '360'
    })).toBeNull();
    expect(options.buildYtDlpArgs({
      url: 'https://example.com/watch?v=dQw4w9WgXcQ', kind: 'video', quality: '360'
    })).toBeNull();
    expect(options.buildYtDlpArgs({})).toBeNull();
  });

  it('parses progress, size and ETA out of yt-dlp output', () => {
    expect(options.parseProgressLine('[download]  42.3% of  123.45MiB at    2.34MiB/s ETA 00:35')).toEqual({
      percent: 42.3,
      totalSize: '123.45MiB',
      speed: '2.34MiB/s',
      eta: '00:35'
    });
    expect(options.parseProgressLine('[download] 100% of 12.00MiB in 00:05')).toEqual({
      percent: 100,
      totalSize: '12.00MiB',
      speed: '',
      eta: ''
    });
    expect(options.parseProgressLine('[download] Destination: /tmp/file.webm')).toBeNull();
    expect(options.parseProgressLine('')).toBeNull();
  });

  it('extracts the finished file path from yt-dlp output', () => {
    expect(options.extractOutputPath('[download] Destination: /home/u/Downloads/song.webm')).toBe('/home/u/Downloads/song.webm');
    expect(options.extractOutputPath('[ExtractAudio] Destination: /home/u/Downloads/song.mp3')).toBe('/home/u/Downloads/song.mp3');
    expect(options.extractOutputPath('[Merger] Merging formats into "/home/u/Downloads/clip.mp4"')).toBe('/home/u/Downloads/clip.mp4');
    expect(options.extractOutputPath('/home/u/Downloads/clip.mp4')).toBe('/home/u/Downloads/clip.mp4');
    expect(options.extractOutputPath('C:\\Users\\me\\Downloads\\clip.mp4')).toBe('C:\\Users\\me\\Downloads\\clip.mp4');
    expect(options.extractOutputPath('[youtube] Extracting URL: https://youtu.be/x')).toBe('');
    expect(options.extractOutputPath('')).toBe('');
  });

  it('describes a download before yt-dlp reports the real filename', () => {
    expect(options.describeDownload('audio', '320')).toBe('Audio (MP3 320 kbps)');
    expect(options.describeDownload('video', '1080')).toBe('Video (MP4 1080p)');
    expect(options.describeDownload('video', '999')).toBe('Video (MP4)');
  });
});

describe('link bar Download Media entry', () => {
  it('nests the downloader under the three-dot menu on YouTube pages', () => {
    const items = pageActions.buildPageActionsMenu({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      containers: []
    });
    const download = items.find((item) => item && item.label === 'Download Media');
    expect(download).toBeTruthy();
    expect(download.submenu.map((item) => item.label)).toEqual(['Audio', 'Video']);
    expect(download.submenu[0].submenu[0].label).toBe('MP3');
    expect(download.submenu[1].submenu[0].label).toBe('MP4');
    expect(download.submenu[1].submenu[0].submenu.map((item) => item.payload.quality))
      .toEqual(['360', '480', '720', '1080', '1440', '2160']);
    expect(download.submenu[0].submenu[0].submenu[0]).toEqual(expect.objectContaining({
      action: 'page-actions-download-media',
      payload: { kind: 'audio', quality: '128' }
    }));
  });

  it('needs three nested panels so the overlay reserves room for them', () => {
    const { menuDepth, menuChainWidth } = require(path.join(root, 'napture', 'styles', 'design-tokens.js'));
    const items = pageActions.buildPageActionsMenu({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      containers: []
    });
    // Download Media › Audio › MP3 › quality.
    expect(menuDepth(items)).toBe(3);
    expect(menuChainWidth(3)).toBeGreaterThan(menuChainWidth(1));
  });

  it('is absent from ordinary pages', () => {
    const items = pageActions.buildPageActionsMenu({ url: 'https://docs.example.com/guide', containers: [] });
    expect(items.some((item) => item && item.label === 'Download Media')).toBe(false);
  });
});

describe('link bar Download Media action', () => {
  let renderer;
  let button;

  beforeAll(async () => {
    jest.useFakeTimers();
    renderer = loadRendererFixture();
    await Promise.resolve();
    await Promise.resolve();
    button = document.getElementById('page-actions-btn');
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    window.tabs = [];
    window.activeTabId = null;
    setRendererSetting('switchToExistingTab', false);
    window.naptureAPI.createTab = jest.fn();
    window.naptureAPI.switchTab = jest.fn();
  });

  it('shows Download Media in the site settings popup built from a YouTube tab', async () => {
    renderer.createTab('https://www.youtube.com/watch?v=dQw4w9WgXcQ', true);
    const toggleOmnibarPopup = jest.fn();
    window.naptureAPI.toggleOmnibarPopup = toggleOmnibarPopup;

    button.click();
    for (let i = 0; i < 20; i += 1) await Promise.resolve();

    const [call] = toggleOmnibarPopup.mock.calls[0];
    expect(call.type).toBe('site-settings');
    expect(call.data.html).toContain('Download Media');
  });

  it('starts a download with the active tab URL and the chosen format', () => {
    renderer.createTab('https://www.youtube.com/watch?v=dQw4w9WgXcQ', true);
    const startMediaDownload = jest.fn(() => Promise.resolve({ ok: true, id: 'dl-1' }));
    window.naptureAPI.startMediaDownload = startMediaDownload;

    sendTabContextMenuAction('page-actions-download-media', { kind: 'audio', quality: '192' });

    expect(startMediaDownload).toHaveBeenCalledTimes(1);
    expect(startMediaDownload).toHaveBeenCalledWith({
      url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      kind: 'audio',
      quality: '192'
    });
  });
});

describe('media downloader wiring', () => {
  const shell = read('napture/renderer/index.html');
  const renderer = read('napture/renderer/renderer.js');
  const main = read('napture/main.js') + read('napture/main/ipc/media.js');
  const preload = read('napture/preload.js');
  const css = read('napture/newebx/chrome/userChrome.css');
  const downloadsUi = read('napture/pages/downloads-page.js');
  const omnibar = read('napture/renderer/omnibar-popup.js');

  it('loads the options module before the menu model and hosts a toast', () => {
    const optionsAt = shell.indexOf('src="../media-download-options.js"');
    const actionsAt = shell.indexOf('src="../page-actions.js"');
    expect(optionsAt).toBeGreaterThan(-1);
    expect(actionsAt).toBeGreaterThan(optionsAt);
    expect(shell).toContain('id="nb-toast"');
    expect(css).toContain('#nb-toast');
  });

  it('runs yt-dlp as an argument array with no shell', () => {
    expect(main).toContain("ipcMain.handle('start-media-download'");
    expect(main).toContain("const { spawn } = require('child_process')");
    expect(main).toContain('spawn(ytdlp.path, args, { windowsHide: true })');
    expect(main).not.toContain('shell: true');
    expect(main).toContain('mediaDownloader.buildYtDlpArgs');
    expect(main).toContain("broadcastToOpenWindows('media-download-error'");
  });

  it('reports downloads through the existing downloads history and preload bridge', () => {
    expect(main).toContain('getDownloadHistory().unshift(record)');
    expect(main).toContain('broadcastDownloadUpdated()');
    expect(main).toContain('pausable: false');
    expect(preload).toContain('startMediaDownload');
    expect(preload).toContain('media-download-error');
    expect(renderer).toContain("'page-actions-download-media'");
    expect(renderer).toContain('function showToast(message)');
  });

  it('checks the tools before starting so no phantom entry is created', () => {
    expect(main).toContain('const ytdlp = ytDlpBinary();');
    expect(main).toContain('if (!ytdlp.found)');
    expect(main).toContain("if (requested.kind === 'audio' && !ffmpeg.found)");
  });

  it('reports a tool failure as Failed rather than Cancelled', () => {
    expect(main).toContain('record.failed = true');
    expect(downloadsUi).toContain("T('status_failed')");
    expect(omnibar).toContain("popupT('status_failed')");
  });
});

describe('bundled media tools', () => {
  const pkg = JSON.parse(read('package.json'));
  const fetchScript = read('scripts/fetch-media-tools.js');
  const { tools, ytDlpAsset, ffmpegTag } = require(path.join(root, 'scripts', 'fetch-media-tools.js'));
  const main = read('napture/main.js') + read('napture/main/ipc/media.js');

  it('fetches and ships yt-dlp together with FFmpeg', () => {
    expect(pkg.build.extraResources).toEqual(expect.arrayContaining([
      expect.objectContaining({ from: 'napture/bin', to: 'bin' })
    ]));
    expect(pkg.build.files).toContain('!napture/bin/**');
    expect(pkg.scripts['fetch:media-tools']).toBe('node scripts/fetch-media-tools.js');
    expect(pkg.scripts.pack).toContain('fetch:media-tools');
    expect(pkg.scripts['predist:linux']).toContain('fetch:media-tools');
    expect(fetchScript).toContain('releases/latest/download');
  });

  it('resolves the bundled binaries before PATH', () => {
    expect(main).toContain("path.join(process.resourcesPath, 'bin', exe)");
    expect(main).toContain('const bundled = findBundledTool(baseName);');
    expect(main).toContain('const onPath = findToolOnPath(exe);');
    // yt-dlp looks for ffmpeg/ffprobe inside the directory we hand it.
    expect(main).toContain('path.dirname(ffmpeg.path)');
  });

  it('picks the right yt-dlp release asset for each platform', () => {
    expect(ytDlpAsset('win32', 'x64')).toBe('yt-dlp.exe');
    expect(ytDlpAsset('darwin', 'arm64')).toBe('yt-dlp_macos');
    expect(ytDlpAsset('linux', 'x64')).toBe('yt-dlp_linux');
    expect(ytDlpAsset('linux', 'arm64')).toBe('yt-dlp_linux_aarch64');
  });

  it('picks the right static FFmpeg build for each platform', () => {
    expect(ffmpegTag('win32', 'x64')).toBe('win32-x64');
    expect(ffmpegTag('darwin', 'arm64')).toBe('darwin-arm64');
    expect(ffmpegTag('darwin', 'x64')).toBe('darwin-x64');
    expect(ffmpegTag('linux', 'x64')).toBe('linux-x64');
    expect(ffmpegTag('linux', 'arm64')).toBe('linux-arm64');
  });

  it('writes both binaries into the bundled tools folder', () => {
    expect(tools('linux', 'x64').map((tool) => tool.file)).toEqual(['yt-dlp', 'ffmpeg']);
    expect(tools('win32', 'x64').map((tool) => tool.file)).toEqual(['yt-dlp.exe', 'ffmpeg.exe']);
    expect(tools('linux', 'x64')[1].url).toContain('/ffmpeg-linux-x64.gz');
    expect(tools('darwin', 'arm64')[1].url).toContain('/ffmpeg-darwin-arm64.gz');
    expect(tools('linux', 'x64')[1].gzipped).toBe(true);
    expect(tools('linux', 'x64')[0].gzipped).toBe(false);
  });
});
