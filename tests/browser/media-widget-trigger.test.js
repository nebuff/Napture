/**
 * @jest-environment jsdom
 */
// Regression tests for issue #14: the multimedia widget popped up on pages with
// media the user never asked to play (animated-GIF clips in chats, autoplay
// video ads). main.js decides whether a page has a media session by running the
// detection script below in the page; these tests run that exact script against
// realistic media elements.

const fs = require('fs');
const path = require('path');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../napture/main.js'), 'utf8');

// The page-side helpers are defined once in main.js and interpolated into each
// injected script; inline them so the extracted scripts can be evaluated.
function extractPageMediaHelpers(source) {
  const marker = 'const PAGE_MEDIA_HELPERS = `';
  const start = source.indexOf(marker);
  expect(start).toBeGreaterThan(-1);
  const bodyStart = start + marker.length;
  const bodyEnd = source.indexOf('`;', bodyStart);
  expect(bodyEnd).toBeGreaterThan(bodyStart);
  return source.slice(bodyStart, bodyEnd);
}

const pageMediaHelpers = extractPageMediaHelpers(mainSource);

function extractInjectedScript(source, fnMarker, marker) {
  const fnStart = source.indexOf(fnMarker);
  expect(fnStart).toBeGreaterThan(-1);
  const execStart = source.indexOf(marker, fnStart);
  expect(execStart).toBeGreaterThan(-1);
  const codeStart = execStart + marker.length;
  const codeEnd = source.indexOf('`);', codeStart);
  expect(codeEnd).toBeGreaterThan(codeStart);
  return source.slice(codeStart, codeEnd).replace('${PAGE_MEDIA_HELPERS}', pageMediaHelpers);
}

function extractMediaDetectionScript(source) {
  return extractInjectedScript(source, 'async function updateCachedMediaInfo', 'wc.executeJavaScript(`');
}

const detectionScript = extractMediaDetectionScript(mainSource);

function detectMediaInfo() {
  // The extracted script is an IIFE, so evaluate it and return its result.
  return new Function(`return (${detectionScript});`)();
}

function makeMedia(tagName, props = {}) {
  const el = document.createElement(tagName);
  Object.defineProperty(el, 'paused', { value: props.paused !== false, configurable: true });
  Object.defineProperty(el, 'currentTime', { value: props.currentTime === undefined ? 30 : props.currentTime, configurable: true });
  Object.defineProperty(el, 'ended', { value: !!props.ended, configurable: true });
  // Chromium exposes decoded audio bytes; 0 means the clip has no audio track.
  Object.defineProperty(el, 'webkitAudioDecodedByteCount', {
    value: props.audioBytes === undefined ? 4096 : props.audioBytes,
    configurable: true
  });
  Object.defineProperty(el, 'videoWidth', { value: props.videoWidth || 0, configurable: true });
  Object.defineProperty(el, 'videoHeight', { value: props.videoHeight || 0, configurable: true });
  el.muted = !!props.muted;
  el.volume = props.volume === undefined ? 1 : props.volume;
  el.loop = !!props.loop;
  el.controls = !!props.controls;
  if (props.className) el.className = props.className;
  if (props.src) el.setAttribute('src', props.src);
  if (props.poster) el.setAttribute('poster', props.poster);
  for (const source of props.sources || []) {
    const child = document.createElement('source');
    for (const [name, value] of Object.entries(source)) child.setAttribute(name, value);
    el.appendChild(child);
  }
  (props.parent || document.body).appendChild(el);
  return el;
}

const video = (props) => makeMedia('video', props);

describe('multimedia widget media detection (issue #14)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
  });

  test('ignores muted autoplay video ads', () => {
    video({ muted: true, paused: false, currentTime: 12 });

    expect(detectMediaInfo()).toBeNull();
  });

  test('ignores silent GIF-style chat clips (muted, looping, no audio track)', () => {
    video({ muted: true, paused: false, loop: true, audioBytes: 0 });

    expect(detectMediaInfo()).toBeNull();
  });

  test('ignores muted silent clips even when paused mid-way', () => {
    video({ muted: true, paused: true, currentTime: 7, audioBytes: 0 });

    expect(detectMediaInfo()).toBeNull();
  });

  test('reports media the user is actually hearing', () => {
    video({ muted: false, paused: false, currentTime: 42 });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(true);
    expect(info.muted).toBe(false);
  });

  test('keeps the widget for a main player the user muted from its controls', () => {
    video({ muted: true, paused: false, currentTime: 90, className: 'html5-main-video' });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(true);
    expect(info.muted).toBe(true);
  });

  test('keeps a player whose widget volume was dragged to 0', () => {
    video({ muted: false, volume: 0, paused: false, currentTime: 30 });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(true);
  });

  test('keeps paused media the user already watched', () => {
    video({ muted: false, paused: true, currentTime: 180 });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(false);
    expect(info.hasVideo).toBe(false);
  });

  test('skips a muted ad when real playback is on the same page', () => {
    video({ muted: true, paused: false, currentTime: 5 });
    video({ muted: false, paused: false, currentTime: 60, className: 'html5-main-video' });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(true);
    expect(info.muted).toBe(false);
  });
});

describe('multimedia widget session gating in main.js', () => {
  test('only starts a media session when the tab is actually audible', () => {
    expect(mainSource).toMatch(/webContents\.on\('audio-state-changed'[\s\S]*?if \(!event \|\| !event\.audible[\s\S]*?mediaSessionTabIds\.add\(tabId\)/);
    expect(mainSource).toMatch(/webContents\.on\('media-started-playing'[\s\S]*?isAudibleNow\(\)[\s\S]*?if \(!audible && !mediaSessionTabIds\.has\(tabId\)\) return;/);
  });

  test('does not report paused/stopped decoration as a media session', () => {
    expect(mainSource).toMatch(/webContents\.on\('media-paused'[\s\S]{0,400}if \(!mediaSessionTabIds\.has\(tabId\)\) return;/);
  });

  test('never probes a tab that has no media session just because it is active', () => {
    expect(mainSource).toMatch(/4\. Fall back to this window's active tab[\s\S]*?if \(state\.activeTabId && mediaSessionTabIds\.has\(state\.activeTabId\)\)/);
  });

  test('drops a tab media session when the tab navigates, closes, or is destroyed', () => {
    const removals = mainSource.match(/mediaSessionTabIds\.delete\(tabId\)/g) || [];
    expect(removals.length).toBeGreaterThanOrEqual(4);
  });
});

// Regression tests for issue #54: Discord renders GIFs, avatar/profile
// animations and nameplates as autoplaying <video> elements. Chat apps often
// do not mute those elements at the DOM level (the files simply carry no audio
// track), so the muted check that keeps autoplay ads out still reported them as
// video media and mirrored them into the Video Playback popup.
describe('animated profile assets are not videos (issue #54)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
  });

  test('ignores a Discord GIF the page did not mark muted', () => {
    video({ muted: false, paused: false, loop: true, audioBytes: 0 });

    expect(detectMediaInfo()).toBeNull();
  });

  test('ignores a GIF transcode with a silent audio track, exposed as an image', () => {
    const anchor = document.createElement('a');
    anchor.setAttribute('role', 'img');
    anchor.setAttribute('aria-label', 'party parrot, gif');
    document.body.appendChild(anchor);

    video({ muted: false, paused: false, loop: true, audioBytes: 4096, parent: anchor });

    expect(detectMediaInfo()).toBeNull();
  });

  test('ignores profile animations and nameplates hidden from assistive tech', () => {
    const wrapper = document.createElement('div');
    wrapper.setAttribute('aria-hidden', 'true');
    document.body.appendChild(wrapper);

    video({ muted: false, paused: false, loop: true, audioBytes: 4096, parent: wrapper });

    expect(detectMediaInfo()).toBeNull();
  });

  test('still reports paused media the user already watched next to a GIF', () => {
    video({ muted: false, paused: false, loop: true, audioBytes: 0 });
    video({ muted: false, paused: true, currentTime: 120, audioBytes: 8192 });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(false);
    expect(info.hasVideo).toBe(false);
  });

  test('still reports a silent video that exposes player controls', () => {
    video({ muted: false, paused: false, currentTime: 15, audioBytes: 0, controls: true, videoWidth: 640, videoHeight: 360 });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.hasVideo).toBe(true);
  });
});

describe('video popup mirrors only actual video (issue #54)', () => {
  const streamScript = extractInjectedScript(mainSource, 'function startMediaVideoStream', 'wc.executeJavaScript(`');

  function detectMirroredVideo() {
    return new Function(`return (${streamScript});`)();
  }

  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    window.__naptureCanvas = null;
    window.__naptureCtx = null;
    // The pixel copy needs a real Chromium canvas; here the geometry fallback
    // is enough to see which element was selected.
    HTMLCanvasElement.prototype.getContext = () => null;
  });

  test('mirrors the real player instead of an autoplaying profile animation', () => {
    video({ muted: false, paused: false, loop: true, audioBytes: 0, videoWidth: 100, videoHeight: 50 });
    video({ muted: false, paused: false, currentTime: 20, audioBytes: 8192, videoWidth: 640, videoHeight: 360 });

    const frame = detectMirroredVideo();

    expect(frame).not.toBeNull();
    expect(frame.width).toBe(640);
    expect(frame.height).toBe(360);
  });

  test('has no frame to mirror when the page only has animated profile assets', () => {
    video({ muted: false, paused: false, loop: true, audioBytes: 0, videoWidth: 100, videoHeight: 50 });

    expect(detectMirroredVideo()).toBeNull();
  });
});

// Regression tests for issue #71: GIFs kept showing up as playable media. A
// GIF is never a video, whatever container the page uses: some serve the .gif
// resource from a <video>, and the GIF hosts/chat apps transcode it to MP4
// (X/Twitter /tweet_video/, Tenor tenor.mp4, Giphy giphy.mp4) with a silent
// audio track and sometimes player controls. None of them may open the widget.
describe('GIFs are not playable media (issue #71)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
  });

  test('ignores a GIF the page serves straight from a .gif resource', () => {
    video({ src: 'https://chat.example/media/party-parrot.gif', muted: false, paused: false, loop: true });

    expect(detectMediaInfo()).toBeNull();
  });

  test('ignores a Tenor GIF transcode', () => {
    video({ src: 'https://media.tenor.com/abc123/tenor.mp4', muted: false, paused: false, loop: true });

    expect(detectMediaInfo()).toBeNull();
  });

  test('ignores a Giphy GIF transcode', () => {
    video({ src: 'https://media.giphy.com/media/abc123/giphy.mp4', muted: false, paused: false, loop: true });

    expect(detectMediaInfo()).toBeNull();
  });

  test('ignores an X/Twitter GIF transcode', () => {
    video({ src: 'https://video.twimg.com/tweet_video/abc123.mp4', muted: false, paused: false, loop: true });

    expect(detectMediaInfo()).toBeNull();
  });

  test('ignores a GIF transcode that carries a silent audio track and player controls', () => {
    video({
      src: 'https://media.tenor.com/abc123/tenor.mp4',
      muted: false,
      paused: false,
      loop: true,
      audioBytes: 4096,
      controls: true,
      videoWidth: 480,
      videoHeight: 270
    });

    expect(detectMediaInfo()).toBeNull();
  });

  test('ignores a source declared with the GIF MIME type', () => {
    video({ muted: false, paused: false, loop: true, audioBytes: 4096, sources: [{ src: 'blob:abc123', type: 'image/gif' }] });

    expect(detectMediaInfo()).toBeNull();
  });

  test('ignores a GIF labelled four wrappers above the video element', () => {
    const outer = document.createElement('div');
    outer.setAttribute('title', 'party parrot gif');
    document.body.appendChild(outer);
    let node = outer;
    for (let i = 0; i < 3; i++) {
      const inner = document.createElement('div');
      node.appendChild(inner);
      node = inner;
    }

    video({ muted: false, paused: false, loop: true, audioBytes: 4096, parent: node });

    expect(detectMediaInfo()).toBeNull();
  });

  test('still reports a real video next to a page full of GIFs', () => {
    video({ src: 'https://media.tenor.com/abc123/tenor.mp4', muted: false, paused: false, loop: true });
    video({ src: 'https://video.twimg.com/tweet_video/abc123.mp4', muted: false, paused: false, loop: true });
    video({ src: 'https://example.com/clip.mp4', muted: false, paused: false, currentTime: 20, videoWidth: 1280, videoHeight: 720 });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(true);
    expect(info.hasVideo).toBe(true);
  });

  test('still reports a real paused video next to a page full of GIFs', () => {
    video({ src: 'https://media.tenor.com/abc123/tenor.mp4', muted: false, paused: false, loop: true });
    video({ src: 'https://example.com/clip.mp4', muted: false, paused: true, currentTime: 90 });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(false);
  });

  test('never mirrors a GIF into the Video Playback popup', () => {
    const streamScript = extractInjectedScript(mainSource, 'function startMediaVideoStream', 'wc.executeJavaScript(`');
    window.__naptureCanvas = null;
    window.__naptureCtx = null;
    HTMLCanvasElement.prototype.getContext = () => null;

    video({ src: 'https://media.giphy.com/media/abc123/giphy.mp4', muted: false, paused: false, loop: true, videoWidth: 480, videoHeight: 270 });

    expect(new Function(`return (${streamScript});`)()).toBeNull();
  });
});
