/**
 * @jest-environment jsdom
 */
// Regression tests for issue #111: the multimedia widget could not pause
// Spotify or YouTube, and Spotify's forward/backward controls did nothing.
// A synthetic media key sent with webContents.sendInputEvent never reaches a
// page's media session handlers, so any control that relied on it silently did
// nothing. The controls now press the site's own player buttons, which is the
// path YouTube's next/previous buttons already worked through.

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

// The script the control handler injects: the first template literal after the
// handler marker, routed through executeMediaScript so child frames are probed.
function extractControlScript(source, marker) {
  const start = source.indexOf(marker);
  expect(start).toBeGreaterThan(-1);
  const execStart = source.indexOf('executeMediaScript(wc, tabId, `', start);
  expect(execStart).toBeGreaterThan(-1);
  const codeStart = execStart + 'executeMediaScript(wc, tabId, `'.length;
  const codeEnd = source.indexOf('`).then(', codeStart);
  expect(codeEnd).toBeGreaterThan(codeStart);
  return evalTemplateLiteral(source.slice(codeStart, codeEnd), { PAGE_MEDIA_HELPERS: pageMediaHelpers });
}

const playPauseScript = extractControlScript(mainSource, "if (action === 'play-pause') {");
const nextScript = extractControlScript(mainSource, "} else if (action === 'next') {");
const previousScript = extractControlScript(mainSource, "} else if (action === 'previous') {");

function runPlayPause() {
  return new Function(`return (${playPauseScript});`)();
}

function runNext() {
  return new Function(`return (${nextScript});`)();
}

function runPrevious() {
  return new Function(`return (${previousScript});`)();
}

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
  artwork: [{ src: 'https://i.scdn.co/image/abc123', sizes: '300x300' }],
  ...overrides
});

function makeButton(className, testId) {
  const button = document.createElement('button');
  if (className) button.className = className;
  if (testId) button.setAttribute('data-testid', testId);
  button.clicks = 0;
  button.addEventListener('click', () => { button.clicks += 1; });
  document.body.appendChild(button);
  return button;
}

// A media element the page exposes, with the state Chromium would report.
function makeMedia(tagName, props = {}) {
  const el = document.createElement(tagName);
  const state = { paused: props.paused !== false };
  Object.defineProperty(el, 'paused', { get: () => state.paused, configurable: true });
  Object.defineProperty(el, 'currentTime', { value: props.currentTime === undefined ? 30 : props.currentTime, configurable: true });
  Object.defineProperty(el, 'ended', { value: !!props.ended, configurable: true });
  Object.defineProperty(el, 'duration', { value: props.duration === undefined ? 200 : props.duration, configurable: true });
  Object.defineProperty(el, 'webkitAudioDecodedByteCount', {
    value: props.audioBytes === undefined ? 4096 : props.audioBytes,
    configurable: true
  });
  el.muted = !!props.muted;
  el.loop = !!props.loop;
  el.play = () => { state.paused = false; return Promise.resolve(); };
  el.pause = () => { state.paused = true; };
  if (props.src) el.setAttribute('src', props.src);
  if (props.className) el.className = props.className;
  (props.parent || document.body).appendChild(el);
  return el;
}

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

beforeEach(() => {
  document.body.innerHTML = '';
  document.head.innerHTML = '';
  clearMediaSession();
});

afterEach(() => clearMediaSession());

describe('play/pause control reaches streaming players (issue #111)', () => {
  test('presses Spotify\'s own play/pause control instead of the engine element', () => {
    setMediaSession(nowPlaying());
    const control = makeButton(null, 'control-button-playpause');
    // Spotify's encrypted engine element keeps the site's state when paused.
    const engine = makeMedia('video', { paused: false, muted: false, currentTime: 20, src: 'blob:https://open.spotify.com/8f2d1c' });

    expect(runPlayPause()).toBe('dispatched');
    expect(control.clicks).toBe(1);
    expect(engine.paused).toBe(false);
  });

  test('presses YouTube\'s player button while its player publishes a session', () => {
    setMediaSession(nowPlaying());
    const control = makeButton('ytp-play-button');
    const player = makeMainPlayer({ paused: false, muted: false, currentTime: 42 });

    expect(runPlayPause()).toBe('dispatched');
    expect(control.clicks).toBe(1);
    expect(player.paused).toBe(false);
  });

  test('toggles the media element when nothing publishes a session', () => {
    const player = makeMainPlayer({ paused: false, muted: false, currentTime: 42 });

    expect(runPlayPause()).toBe(false);
    expect(player.paused).toBe(true);
  });

  test('toggles the element when a session page exposes no known control', () => {
    setMediaSession(nowPlaying());
    const player = makeMainPlayer({ paused: true, muted: false, currentTime: 42 });

    expect(runPlayPause()).toBe(true);
    expect(player.paused).toBe(false);
  });

  test('reports nothing when the page has neither an element nor a control', () => {
    setMediaSession(nowPlaying());

    expect(runPlayPause()).toBeNull();
  });

  test('falls back to the page control when the element refuses the toggle', () => {
    const control = makeButton(null, 'control-button-playpause');
    const stuck = makeMedia('video', { paused: false, muted: false, currentTime: 12 });
    // A decryption pipeline that ignores pause() on the element.
    stuck.pause = () => { stuck.pauseCalls = (stuck.pauseCalls || 0) + 1; };

    expect(runPlayPause()).toBe('dispatched');
    expect(stuck.pauseCalls).toBe(1);
    expect(control.clicks).toBe(1);
  });
});

describe('forward/backward controls reach streaming players (issue #111)', () => {
  test('presses Spotify\'s skip-forward button', () => {
    const control = makeButton(null, 'control-button-skip-forward');

    expect(runNext()).toBe(true);
    expect(control.clicks).toBe(1);
  });

  test('presses Spotify\'s skip-back button', () => {
    const control = makeButton(null, 'control-button-skip-back');

    expect(runPrevious()).toBe(true);
    expect(control.clicks).toBe(1);
  });

  test('keeps pressing YouTube\'s next/previous player buttons', () => {
    const next = makeButton('ytp-next-button');
    const previous = makeButton('ytp-prev-button');

    expect(runNext()).toBe(true);
    expect(runPrevious()).toBe(true);
    expect(next.clicks).toBe(1);
    expect(previous.clicks).toBe(1);
  });

  test('reports nothing when the page has no control, so the media key can try', () => {
    expect(runNext()).toBeNull();
    expect(runPrevious()).toBeNull();
  });
});

describe('media controls in main.js (issue #111)', () => {
  test('pauses through the page control and keeps the media key as a last resort', () => {
    const handler = mainSource.slice(
      mainSource.indexOf("if (action === 'play-pause')"),
      mainSource.indexOf("} else if (action === 'volume' || action === 'set-volume')")
    );
    expect(handler).toMatch(/hasActiveMediaSession\(\) && clickPlayerControl\('play-pause'\)/);
    expect(handler).toMatch(/if \(clickPlayerControl\('play-pause'\)\) return 'dispatched'/);
    expect(handler).toMatch(/if \(result !== 'dispatched'\)/);
    expect(handler).toMatch(/keyCode: 'MediaPlayPause'/);
    // Page controls answer asynchronously, so the state is read back.
    expect(handler).toMatch(/setTimeout\(async \(\) => \{[\s\S]*?updateCachedMediaInfo\(wc, tabId, undefined, win\)/);
  });

  test('forward/backward only send the media key when no page control was pressed', () => {
    for (const action of ['next', 'previous']) {
      const handler = mainSource.slice(
        mainSource.indexOf(`} else if (action === '${action}') {`),
        mainSource.indexOf("} else if (action === 'volume' || action === 'set-volume')")
      );
      expect(handler).toMatch(new RegExp(`clickPlayerControl\\('${action}'\\)`));
      expect(handler).toMatch(/if \(clicked \|\| !wc \|\| wc\.isDestroyed\(\)\) return;[\s\S]*?sendInputEvent/);
    }
  });

  test('the control scripts work in child frames, not just the top document', () => {
    expect(nextScript).toContain('clickPlayerControl');
    expect(previousScript).toContain('clickPlayerControl');
    expect(playPauseScript).toContain('clickPlayerControl');
  });
});
