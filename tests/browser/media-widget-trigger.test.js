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
const vm = require('vm');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../napture/main.js'), 'utf8')
  + fs.readFileSync(path.resolve(__dirname, '../../napture/main/ipc/tabs.js'), 'utf8')
  + fs.readFileSync(path.resolve(__dirname, '../../napture/main/ipc/media.js'), 'utf8');

// The page-side helpers are defined once in main.js and interpolated into each
// injected script; inline them so the extracted scripts can be evaluated.
// The literal must be EVALUATED, not sliced: template-literal escapes collapse
// at runtime, so raw source and the string Chromium compiles can differ (a
// single-backslash `\/` in the source turns into a bare `/` and makes the whole
// injected script a syntax error, issue #88).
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

function extractMediaDetectionScript(source) {
  return extractInjectedScript(source, 'async function updateCachedMediaInfo', 'wc.executeJavaScript(`');
}

const detectionScript = extractMediaDetectionScript(mainSource);

// The helpers are pasted into every injected script; if the evaluated string is
// not valid JavaScript, Chromium rejects the whole call and the widget never
// sees any media (issue #88). Guard the compiled form, not the raw source.
describe('injected media scripts compile as evaluated (issue #88)', () => {
  it('page helpers are valid JavaScript', () => {
    expect(() => new Function(pageMediaHelpers)).not.toThrow();
  });

  it('detection script is valid JavaScript', () => {
    expect(() => new Function(detectionScript)).not.toThrow();
  });

  it('keeps regex escapes after template-literal evaluation', () => {
    expect(pageMediaHelpers).toContain('/image\\/gif/i');
    expect(pageMediaHelpers).toContain('/^data:image\\/gif/i');
    expect(pageMediaHelpers).toContain('dash\\+xml');
  });
});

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
  if (props.duration !== undefined) {
    Object.defineProperty(el, 'duration', { value: props.duration, configurable: true });
  }
  if (props.srcObject) el.srcObject = props.srcObject;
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
  test('only starts a media session for audible playback or a streaming source', () => {
    expect(mainSource).toMatch(/webContents\.on\('audio-state-changed'[\s\S]*?if \(!event\.audible\)[\s\S]*?mediaSessionTabIds\.add\(tabId\)/);
    // A quiet tab only re-reads its state once it already owns a session.
    expect(mainSource).toMatch(/if \(!event\.audible\) \{[\s\S]*?if \(!mediaSessionTabIds\.has\(tabId\)\) return;/);
    // Muted playback is probed instead of ignored outright, and only a
    // streaming source earns a session (issue #88).
    expect(mainSource).toMatch(/webContents\.on\('media-started-playing'[\s\S]*?isAudibleNow\(\)[\s\S]*?if \(!audible && !mediaSessionTabIds\.has\(tabId\)\)[\s\S]*?probeOnly: true[\s\S]*?probe\.streaming[\s\S]*?mediaSessionTabIds\.add\(tabId\)/);
  });

  test('start-of-playback probes retry without publishing ad state', () => {
    // A live player reports duration/currentTime only after its first segments
    // arrive, and a silent video stream never becomes audible, so the muted
    // branch probes more than once and keeps the results private until one of
    // them is a stream (issues #14 and #88).
    expect(mainSource).toMatch(/for \(const delay of \[0, 700, 1800, 4000\]\)/);
    expect(mainSource).toMatch(/options\.probeOnly/);
    expect(mainSource).toMatch(/if \(!commit\) return playerInfo;/);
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

// Regression tests for issue #88: audio and video streaming sources were never
// detected. A live or segmented player (HLS, DASH, MSE, MediaStream) often
// delivers its audio as a separate rendition, so the element reports no decoded
// audio bytes, and a live stream starts at currentTime 0. The GIF/silent-clip
// heuristics discarded both as page decoration, so the widget stayed closed.
describe('audio and video streaming sources are detected (issue #88)', () => {
  const HLS_SOURCE = { src: 'https://stream.example/live/index.m3u8', type: 'application/x-mpegURL' };
  const DASH_SOURCE = { src: 'https://stream.example/live/manifest.mpd', type: 'application/dash+xml' };

  const videoStream = (props = {}) => video({
    paused: false,
    currentTime: 0,
    duration: Infinity,
    audioBytes: 0,
    videoWidth: 1280,
    videoHeight: 720,
    sources: [HLS_SOURCE],
    ...props
  });

  const audioStream = (props = {}) => makeMedia('audio', {
    paused: false,
    currentTime: 0,
    duration: Infinity,
    audioBytes: 0,
    sources: [HLS_SOURCE],
    ...props
  });

  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
  });

  test('detects a live HLS video whose audio rendition is decoded separately', () => {
    videoStream();

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(true);
    expect(info.hasVideo).toBe(true);
  });

  test('detects a DASH video stream served through MediaSource', () => {
    videoStream({ duration: 0, currentTime: 42, sources: [DASH_SOURCE], videoWidth: 640, videoHeight: 360 });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(true);
    expect(info.hasVideo).toBe(true);
  });

  test('detects a MediaSource blob player with no decoded audio in the element', () => {
    videoStream({ duration: 0, currentTime: 90, sources: [], src: 'blob:https://example.com/8f2d1c' });

    expect(detectMediaInfo()).not.toBeNull();
  });

  test('detects a MediaStream assigned through srcObject', () => {
    videoStream({ duration: 0, sources: [], srcObject: {} });

    expect(detectMediaInfo()).not.toBeNull();
  });

  test('detects a live HLS audio stream declared through a source child', () => {
    audioStream();

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(true);
    expect(info.hasVideo).toBe(false);
  });

  test('detects a looping audio stream that has not decoded audio bytes yet', () => {
    audioStream({ loop: true, sources: [{ src: 'https://stream.example/radio', type: 'audio/mpeg' }] });

    expect(detectMediaInfo()).not.toBeNull();
  });

  test('keeps detecting a stream the user paused mid-way', () => {
    videoStream({ paused: true, currentTime: 40 });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(false);
  });

  test('detects a muted autoplay stream so the widget can unmute it', () => {
    videoStream({ muted: true, currentTime: 12 });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(true);
    expect(info.muted).toBe(true);
  });

  test('still ignores a muted autoplay clip that is not a stream', () => {
    video({ muted: true, paused: false, currentTime: 12, audioBytes: 4096, videoWidth: 640, videoHeight: 360 });

    expect(detectMediaInfo()).toBeNull();
  });

  test('detects a stream inside an open shadow root', () => {
    const host = document.createElement('example-player');
    document.body.appendChild(host);
    const root = host.attachShadow({ mode: 'open' });
    videoStream({ parent: root });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.hasVideo).toBe(true);
  });

  test('detects an audio stream inside a same-origin child frame', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    audioStream({ parent: frame.contentDocument.body });

    expect(detectMediaInfo()).not.toBeNull();
  });

  test('still ignores a GIF transcode next to a streaming source', () => {
    video({ src: 'https://media.tenor.com/abc123/tenor.mp4', muted: false, paused: false, loop: true, audioBytes: 4096 });

    expect(detectMediaInfo()).toBeNull();
  });

  test('mirrors a live stream into the Video Playback popup at currentTime 0', () => {
    const streamScript = extractInjectedScript(mainSource, 'function startMediaVideoStream', 'wc.executeJavaScript(`');
    window.__naptureCanvas = null;
    window.__naptureCtx = null;
    HTMLCanvasElement.prototype.getContext = () => null;

    videoStream();

    const frame = new Function(`return (${streamScript});`)();

    expect(frame).not.toBeNull();
    expect(frame.width).toBe(1280);
    expect(frame.height).toBe(720);
  });
});

// Streaming sources are frequently encapsulated: embedded players live in
// cross-origin child frames the top document cannot read, and muted autoplay
// streams never make the tab audible. The main process has to probe frames and
// accept muted streams, or the widget never learns they exist (issue #88).
describe('main process reaches encapsulated and muted streaming sources (issue #88)', () => {
  test('probes child frames for media the top document cannot read', () => {
    expect(mainSource).toMatch(/main\.framesInSubtree/);
    expect(mainSource).toMatch(/async function executeMediaScript\(wc, tabId, script\)/);
    expect(mainSource).toMatch(/const info = await executeMediaScript\(wc, tabId, `/);
    expect(mainSource).toMatch(/const res = await executeMediaScript\(wc, tabId, `/);
  });

  test('starts a media session for a muted streaming player', () => {
    expect(mainSource).toMatch(/media-started-playing[\s\S]*?probe\.tabId === tabId && probe\.streaming[\s\S]*?mediaSessionTabIds\.add\(tabId\)/);
  });

  test('clears the remembered media frame wherever the tab session is cleared', () => {
    const removals = mainSource.match(/mediaFrameByTabId\.delete\(tabId\)/g) || [];
    expect(removals.length).toBeGreaterThanOrEqual(6);
  });

  // Brace-matching extractor shared with the other main-process suites.
  function extractFunction(source, name) {
    const marker = `function ${name}(`;
    let start = source.indexOf(marker);
    if (start === -1) throw new Error(`function ${name} not found`);
    // Keep the async keyword so the extracted function still parses.
    if (source.slice(Math.max(0, start - 6), start) === 'async ') start -= 6;

    let depth = 0;
    for (let i = source.indexOf('{', start); i < source.length; i++) {
      const ch = source[i];
      if (ch === '"' || ch === "'" || ch === '`') {
        let j = i + 1;
        while (j < source.length && source[j] !== ch) {
          if (source[j] === '\\') j++;
          j++;
        }
        i = j;
        continue;
      }
      if (ch === '/' && source[i + 1] === '/') {
        i = source.indexOf('\n', i);
        if (i === -1) break;
        continue;
      }
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) return source.slice(start, i + 1);
      }
    }

    throw new Error(`unbalanced braces while extracting ${name}`);
  }

  function loadMediaRouter() {
    const code = ['getMediaSubFrames', 'isMediaFrameAlive', 'executeMediaScript']
      .map((name) => extractFunction(mainSource, name))
      .join('\n\n');
    const context = vm.createContext({ mediaFrameByTabId: new Map() });
    vm.runInContext(`${code}\n;({ executeMediaScript, mediaFrameByTabId });`, context);
    return context;
  }

  function makeFrame(result) {
    return { isDestroyed: () => false, executeJavaScript: jest.fn(async () => result) };
  }

  function makeContents(topResult, frames) {
    const mainFrame = { isDestroyed: () => false, executeJavaScript: jest.fn(async () => topResult) };
    mainFrame.framesInSubtree = [mainFrame, ...frames];
    return { mainFrame, executeJavaScript: mainFrame.executeJavaScript };
  }

  test('falls through to a child frame when the top document has no media', async () => {
    const mediaFrame = makeFrame({ tabId: 'tab-1', streaming: true });
    const wc = makeContents(null, [makeFrame(null), mediaFrame]);
    const { executeMediaScript, mediaFrameByTabId } = loadMediaRouter();

    const info = await executeMediaScript(wc, 'tab-1', 'script');

    expect(info).toEqual({ tabId: 'tab-1', streaming: true });
    expect(mediaFrameByTabId.get('tab-1')).toBe(mediaFrame);
  });

  test('routes later probes straight to the frame that owns the media', async () => {
    const mediaFrame = makeFrame({ tabId: 'tab-1' });
    const wc = makeContents(null, [mediaFrame]);
    const { executeMediaScript } = loadMediaRouter();

    await executeMediaScript(wc, 'tab-1', 'script');
    await executeMediaScript(wc, 'tab-1', 'script');

    expect(wc.executeJavaScript).toHaveBeenCalledTimes(1);
    expect(mediaFrame.executeJavaScript).toHaveBeenCalledTimes(2);
  });

  test('keeps a false control result instead of treating it as no match', async () => {
    const frame = makeFrame({ tabId: 'other' });
    const wc = makeContents(false, [frame]);
    const { executeMediaScript } = loadMediaRouter();

    await expect(executeMediaScript(wc, 'tab-1', 'script')).resolves.toBe(false);
    expect(frame.executeJavaScript).not.toHaveBeenCalled();
  });

  test('drops a stale frame and retries from the top document', async () => {
    const stale = { isDestroyed: () => false, executeJavaScript: jest.fn(async () => { throw new Error('detached'); }) };
    const wc = makeContents({ tabId: 'tab-1' }, [stale]);
    const { executeMediaScript, mediaFrameByTabId } = loadMediaRouter();
    mediaFrameByTabId.set('tab-1', stale);

    const info = await executeMediaScript(wc, 'tab-1', 'script');

    expect(info).toEqual({ tabId: 'tab-1' });
    expect(mediaFrameByTabId.has('tab-1')).toBe(false);
  });
});

// Regression tests for issue #105: Spotify and other streaming services never
// opened the widget. Their players keep the audio engine in an element hidden
// from assistive tech (aria-hidden / role=presentation, often inside the
// player iframe) and publish what is playing through the Media Session API.
// The hiding marked that element as a GIF/nameplate, and there was no
// metadata-only path, so the widget never learned a track was playing.
describe('streaming services are detected through the Media Session API (issue #105)', () => {
  const TEST_ARTWORK = 'https://i.scdn.co/image/abc123';

  function setMediaSession(metadata, playbackState = 'playing') {
    Object.defineProperty(window.navigator, 'mediaSession', {
      configurable: true,
      value: { metadata, playbackState }
    });
  }

  function clearMediaSession() {
    Object.defineProperty(window.navigator, 'mediaSession', {
      configurable: true,
      value: undefined
    });
  }

  const nowPlaying = (overrides = {}) => ({
    title: 'Song Title',
    artist: 'Artist Name',
    artwork: [{ src: TEST_ARTWORK, sizes: '300x300' }],
    ...overrides
  });

  function extractMediaSessionScript() {
    return extractInjectedScript(mainSource, 'async function readMediaSessionInfo', '');
  }

  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    clearMediaSession();
  });

  afterEach(() => clearMediaSession());

  test('detects a hidden streaming player the page publishes a session for', () => {
    setMediaSession(nowPlaying());
    const wrapper = document.createElement('div');
    wrapper.setAttribute('aria-hidden', 'true');
    document.body.appendChild(wrapper);

    video({ src: 'blob:https://open.spotify.com/8f2d1c', muted: false, paused: false, currentTime: 20, parent: wrapper });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(true);
    expect(info.title).toBe('Song Title');
    expect(info.artist).toBe('Artist Name');
    expect(info.artwork).toBe(TEST_ARTWORK);
  });

  test('detects a player hidden behind role=presentation', () => {
    setMediaSession(nowPlaying());
    const wrapper = document.createElement('div');
    wrapper.setAttribute('role', 'presentation');
    document.body.appendChild(wrapper);

    video({ muted: false, paused: false, currentTime: 8, controls: true, videoWidth: 300, videoHeight: 300, parent: wrapper });

    expect(detectMediaInfo()).not.toBeNull();
  });

  test('keeps ignoring hidden profile animations while no session is playing', () => {
    const wrapper = document.createElement('div');
    wrapper.setAttribute('aria-hidden', 'true');
    document.body.appendChild(wrapper);

    video({ muted: false, paused: false, loop: true, audioBytes: 4096, parent: wrapper });

    expect(detectMediaInfo()).toBeNull();
  });

  test('a GIF label still wins over the now-playing metadata', () => {
    setMediaSession(nowPlaying());
    const anchor = document.createElement('a');
    anchor.setAttribute('role', 'img');
    anchor.setAttribute('aria-label', 'party parrot, gif');
    document.body.appendChild(anchor);

    video({ muted: false, paused: false, loop: true, audioBytes: 4096, parent: anchor });

    expect(detectMediaInfo()).toBeNull();
  });

  test('reports a player that only publishes Media Session metadata', () => {
    setMediaSession(nowPlaying());

    const info = new Function(`return (${extractMediaSessionScript()});`)();

    expect(info).not.toBeNull();
    expect(info).toMatchObject({
      mediaSessionOnly: true,
      playing: true,
      title: 'Song Title',
      artist: 'Artist Name',
      artwork: TEST_ARTWORK,
      hasVideo: false
    });
  });

  test('reports a paused Media Session so the widget keeps its play control', () => {
    setMediaSession(nowPlaying(), 'paused');

    const info = new Function(`return (${extractMediaSessionScript()});`)();

    expect(info.playing).toBe(false);
    expect(info.mediaSessionOnly).toBe(true);
  });

  test('has no metadata fallback when the page publishes no track', () => {
    expect(new Function(`return (${extractMediaSessionScript()});`)()).toBeNull();
  });
});

describe('main process gates the Media Session fallback (issue #105)', () => {
  test('only reads now-playing metadata for an audible or already-playing tab', () => {
    expect(mainSource).toMatch(/if \(!playerInfo\) \{[\s\S]*?isCurrentlyAudible\(\)[\s\S]*?mediaSessionTabIds\.has\(tabId\)[\s\S]*?readMediaSessionInfo\(wc, tabId\)/);
  });

  test('routes play/pause through the media key when no element is reachable', () => {
    expect(mainSource).toMatch(/keyCode: 'MediaPlayPause'/);
  });
});

// Regression tests for issue #116: after a streaming player was paused the
// widget kept showing the pause icon (the "Playing" state), because the
// widget's state was read from the player's engine element, which the site
// never pauses. Spotify keeps its queue and playback state in the page and
// only pipes audio through that element, so the Media Session playback state
// is what the widget has to display.
describe('the widget follows a streaming player playback state (issue #116)', () => {
  const STREAM = 'blob:https://open.spotify.com/8f2d1c';
  const nowPlaying = () => ({
    title: 'Song Title',
    artist: 'Artist Name',
    artwork: [{ src: 'https://i.scdn.co/image/abc123', sizes: '300x300' }]
  });

  function setMediaSession(playbackState) {
    Object.defineProperty(window.navigator, 'mediaSession', {
      configurable: true,
      value: { metadata: nowPlaying(), playbackState }
    });
  }

  function clearMediaSession() {
    Object.defineProperty(window.navigator, 'mediaSession', {
      configurable: true,
      value: undefined
    });
  }

  beforeEach(() => {
    document.body.innerHTML = '';
    document.head.innerHTML = '';
    clearMediaSession();
  });

  afterEach(() => clearMediaSession());

  test('shows the paused state when the site is paused but its engine still plays', () => {
    setMediaSession('paused');
    video({ src: STREAM, muted: false, paused: false, currentTime: 20 });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(false);
  });

  test('shows the playing state when the site resumed but its engine is still paused', () => {
    setMediaSession('playing');
    video({ src: STREAM, muted: false, paused: true, currentTime: 20 });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(true);
  });

  test('tracks a live HLS stream paused by the site', () => {
    setMediaSession('paused');
    video({
      paused: false,
      currentTime: 0,
      duration: Infinity,
      audioBytes: 0,
      videoWidth: 1280,
      videoHeight: 720,
      sources: [{ src: 'https://stream.example/live/index.m3u8', type: 'application/x-mpegURL' }]
    });

    expect(detectMediaInfo().playing).toBe(false);
  });

  test('keeps the element state when the element is the sound source', () => {
    setMediaSession('playing');
    video({ src: 'https://example.com/clip.mp4', muted: false, paused: true, currentTime: 40 });

    const info = detectMediaInfo();

    expect(info).not.toBeNull();
    expect(info.playing).toBe(false);
  });

  test('keeps the element state when the session reports no known state', () => {
    setMediaSession('none');
    video({ src: STREAM, muted: false, paused: false, currentTime: 20 });

    expect(detectMediaInfo().playing).toBe(true);
  });

  test('re-reads the state after a play/pause click instead of trusting the engine element', () => {
    const handler = mainSource.slice(
      mainSource.indexOf("if (action === 'play-pause')"),
      mainSource.indexOf("} else if (action === 'next')")
    );
    expect(handler).toMatch(/setTimeout\(async \(\) => \{[\s\S]*?updateCachedMediaInfo\(wc, tabId, undefined, win\)/);
  });

  test('takes the reported state from the session for a streaming engine', () => {
    expect(mainSource).toMatch(
      /if \(isStreamingSource\(v\) && hasActiveMediaSession\(\)\) \{[\s\S]*?sessionState === 'playing' \|\| sessionState === 'paused'[\s\S]*?playing = \(sessionState === 'playing'\)/
    );
  });

  test('re-reads the state when a media tab goes quiet so the icon updates', () => {
    expect(mainSource).toMatch(
      /if \(!event\.audible\) \{[\s\S]*?updateCachedMediaInfo\(webContents, tabId, undefined, getTargetWin\(\)\)[\s\S]*?state: cachedMediaInfo && cachedMediaInfo\.playing \? 'playing' : 'paused'/
    );
  });
});
