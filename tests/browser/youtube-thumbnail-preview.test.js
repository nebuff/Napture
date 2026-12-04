/**
 * @jest-environment jsdom
 */
// Regression tests for issue #63: YouTube's thumbnail hover previews are real
// <video> elements that reuse the main player's classes
// ("video-stream html5-main-video"). They live in their own player
// (#inline-preview-player / ytdVideoPreviewPlayerContainer) or a thumbnail
// renderer, play muted for as long as the pointer stays over the card, and stop
// as soon as it leaves. Treating one as the page's media made the widget open
// on, mirror, and pause the thumbnail instead of the real player, so a preview
// that had just started stopped again almost immediately.

const fs = require('fs');
const path = require('path');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../napture/main.js'), 'utf8')
  + fs.readFileSync(path.resolve(__dirname, '../../napture/main/ipc/media.js'), 'utf8');

// The page-side helpers are defined once in main.js and interpolated into each
// injected script; inline them so the extracted scripts can be evaluated.
// Evaluate the literal (do not slice raw source): template-literal escapes
// collapse at runtime, and a source `\/` becomes a bare `/` that makes the
// injected script a syntax error in the page (issue #88).
function evalTemplateLiteral(raw, bindings = {}) {
  const names = Object.keys(bindings);
  const body = `return \`` + raw + '`;';
  return new Function(...names, body)(...names.map((n) => bindings[n]));
}

function extractPageMediaHelpers(source) {
  const marker = 'const PAGE_MEDIA_HELPERS = `';
  const start = source.indexOf(marker);
  expect(start).toBeGreaterThan(-1);
  const bodyStart = start + marker.length;
  const bodyEnd = source.indexOf('`;', bodyStart);
  expect(bodyEnd).toBeGreaterThan(bodyStart);
  return evalTemplateLiteral(source.slice(bodyStart, bodyEnd));
}

const pageMediaHelpers = extractPageMediaHelpers(mainSource);

// The page-side media script is the function's first template literal, whether
// it is injected with wc.executeJavaScript(...) or routed through
// executeMediaScript(...) so it can also reach child frames.
function extractInjectedScript(source, fnMarker) {
  const fnStart = source.indexOf(fnMarker);
  expect(fnStart).toBeGreaterThan(-1);
  const execStart = source.indexOf('`', fnStart);
  expect(execStart).toBeGreaterThan(-1);
  const codeStart = execStart + 1;
  const codeEnd = source.indexOf('`);', codeStart);
  expect(codeEnd).toBeGreaterThan(codeStart);
  return evalTemplateLiteral(source.slice(codeStart, codeEnd), { PAGE_MEDIA_HELPERS: pageMediaHelpers });
}

const detectionScript = extractInjectedScript(mainSource, 'async function updateCachedMediaInfo');
const streamScript = extractInjectedScript(mainSource, 'function startMediaVideoStream');

function extractPlayPauseScript(source) {
  const handlerStart = source.indexOf("if (action === 'play-pause')");
  expect(handlerStart).toBeGreaterThan(-1);
  const marker = 'executeMediaScript(wc, tabId, `';
  const execStart = source.indexOf(marker, handlerStart);
  expect(execStart).toBeGreaterThan(-1);
  const codeStart = execStart + marker.length;
  const codeEnd = source.indexOf('`).then(', codeStart);
  expect(codeEnd).toBeGreaterThan(codeStart);
  return evalTemplateLiteral(source.slice(codeStart, codeEnd), { PAGE_MEDIA_HELPERS: pageMediaHelpers });
}

const playPauseScript = extractPlayPauseScript(mainSource);

function detectMediaInfo() {
  return new Function(`return (${detectionScript});`)();
}

function mirrorVideo() {
  return new Function(`return (${streamScript});`)();
}

function togglePlayPause() {
  return new Function(`return (${playPauseScript});`)();
}

// Mirrors the DOM Chromium reports for YouTube: a video inside the player
// classes, under the container the site gives it.
function makeMedia(tagName, props = {}) {
  const el = document.createElement(tagName);
  const state = { paused: props.paused !== false };
  Object.defineProperty(el, 'paused', { get: () => state.paused, configurable: true });
  Object.defineProperty(el, 'currentTime', { value: props.currentTime === undefined ? 30 : props.currentTime, configurable: true });
  Object.defineProperty(el, 'ended', { value: !!props.ended, configurable: true });
  Object.defineProperty(el, 'webkitAudioDecodedByteCount', {
    value: props.audioBytes === undefined ? 4096 : props.audioBytes,
    configurable: true
  });
  Object.defineProperty(el, 'videoWidth', { value: props.videoWidth || 0, configurable: true });
  Object.defineProperty(el, 'videoHeight', { value: props.videoHeight || 0, configurable: true });
  el.muted = !!props.muted;
  el.loop = !!props.loop;
  el.controls = !!props.controls;
  el.play = () => { state.paused = false; el.timesPlayed = (el.timesPlayed || 0) + 1; return Promise.resolve(); };
  el.pause = () => { state.paused = true; el.timesPaused = (el.timesPaused || 0) + 1; };
  if (props.className) el.className = props.className;
  (props.parent || document.body).appendChild(el);
  return el;
}

// The watch page's real player.
function makeMainPlayer(props = {}) {
  const player = document.createElement('div');
  player.id = 'movie_player';
  player.className = 'html5-video-player';
  const holder = document.createElement('div');
  holder.className = 'html5-video-container';
  player.appendChild(holder);
  document.body.appendChild(player);
  return makeMedia('video', Object.assign({ parent: holder, className: 'video-stream html5-main-video' }, props));
}

// A thumbnail's inline hover preview: same video classes, inside the preview
// player YouTube builds on the results/related grid.
function makeInlinePreview(props = {}) {
  const media = document.createElement('div');
  media.className = 'ytdVideoPreviewMediaContainer';
  const link = document.createElement('a');
  link.className = 'yt-simple-endpoint ytdVideoPreviewMediaContainerLink';
  const wrapper = document.createElement('div');
  wrapper.className = 'ytdVideoPreviewPlayerContainerWrapper';
  const previewContainer = document.createElement('div');
  previewContainer.className = 'ytdVideoPreviewPlayerContainer';
  const ytdPlayer = document.createElement('ytd-player');
  const container = document.createElement('div');
  container.id = 'inline-preview-player';
  container.className = 'html5-video-player';
  const holder = document.createElement('div');
  holder.className = 'html5-video-container';

  holder.appendChild(makeMedia('video', Object.assign({ parent: holder, className: 'video-stream html5-main-video' }, props)));
  container.appendChild(holder);
  ytdPlayer.appendChild(container);
  previewContainer.appendChild(ytdPlayer);
  wrapper.appendChild(previewContainer);
  link.appendChild(wrapper);
  media.appendChild(link);
  document.body.appendChild(media);
  return holder.firstChild;
}

// The older moving-thumbnail renderer used by some grids.
function makeMovingThumbnail(props = {}) {
  const renderer = document.createElement('ytd-moving-thumbnail-renderer');
  const holder = document.createElement('div');
  holder.className = 'html5-video-container';
  renderer.appendChild(holder);
  document.body.appendChild(renderer);
  return makeMedia('video', Object.assign({ parent: holder, className: 'video-stream html5-main-video' }, props));
}

describe('YouTube thumbnail previews are decoration, not page media (issue #63)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    window.__naptureCanvas = null;
    window.__naptureCtx = null;
    // The pixel copy needs a real Chromium canvas; the geometry fallback is
    // enough to see which element was selected.
    HTMLCanvasElement.prototype.getContext = () => null;
  });

  test('ignores a playing inline preview on the results grid', () => {
    makeInlinePreview({ paused: false, muted: true, currentTime: 4, videoWidth: 360, videoHeight: 202 });

    expect(detectMediaInfo()).toBeNull();
  });

  test('ignores a playing preview inside a moving-thumbnail renderer', () => {
    makeMovingThumbnail({ paused: false, muted: true, currentTime: 2, videoWidth: 320, videoHeight: 180 });

    expect(detectMediaInfo()).toBeNull();
  });

  test('ignores a preview even when the site muted it with its own controls', () => {
    makeInlinePreview({ paused: false, muted: true, currentTime: 6, videoWidth: 360, videoHeight: 202 });

    expect(detectMediaInfo()).toBeNull();
  });

  test('keeps reporting the real player while a thumbnail preview is playing', () => {
    makeMainPlayer({ paused: false, muted: false, currentTime: 42, videoWidth: 1280, videoHeight: 720 });
    makeInlinePreview({ paused: false, muted: true, currentTime: 1, videoWidth: 360, videoHeight: 202 });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(true);
    expect(info.muted).toBe(false);
    expect(info.hasVideo).toBe(true);
  });

  test('never mirrors a thumbnail preview instead of the real player', () => {
    makeMainPlayer({ paused: true, muted: false, currentTime: 90, videoWidth: 1280, videoHeight: 720 });
    makeInlinePreview({ paused: false, muted: true, currentTime: 1, videoWidth: 360, videoHeight: 202 });

    const frame = mirrorVideo();

    expect(frame).not.toBeNull();
    expect(frame.width).toBe(1280);
    expect(frame.height).toBe(720);
  });

  test('has nothing to mirror when the page only shows thumbnail previews', () => {
    makeInlinePreview({ paused: false, muted: true, currentTime: 1, videoWidth: 360, videoHeight: 202 });

    expect(mirrorVideo()).toBeNull();
  });

  test('play/pause control targets the real player, not a playing preview', () => {
    const mainPlayer = makeMainPlayer({ paused: true, muted: false, currentTime: 90, videoWidth: 1280, videoHeight: 720 });
    const preview = makeInlinePreview({ paused: false, muted: true, currentTime: 1, videoWidth: 360, videoHeight: 202 });

    const isPlaying = togglePlayPause();

    expect(isPlaying).toBe(true);
    expect(mainPlayer.paused).toBe(false);
    expect(preview.paused).toBe(false);
    expect(preview.timesPaused || 0).toBe(0);
  });
});

describe('thumbnail preview detection in main.js', () => {
  test('classifies previews before the main-player class exemption', () => {
    expect(pageMediaHelpers).toMatch(/function isThumbnailPreview\(el\)/);
    expect(pageMediaHelpers).toMatch(/function findMainPlayer\(\)/);
    const previewCheck = pageMediaHelpers.indexOf('if (isThumbnailPreview(el)) return true;');
    const mainClassCheck = pageMediaHelpers.indexOf("contains('html5-main-video')", previewCheck);
    expect(previewCheck).toBeGreaterThan(-1);
    expect(mainClassCheck).toBeGreaterThan(previewCheck);
  });

  test('every player lookup goes through findMainPlayer', () => {
    expect(mainSource).not.toContain("document.querySelector('.html5-main-video, video.video-stream')");
    expect(detectionScript).toContain('findMainPlayer()');
    expect(streamScript).toContain('findMainPlayer()');
    expect(playPauseScript).toContain('findMainPlayer()');
  });
});
