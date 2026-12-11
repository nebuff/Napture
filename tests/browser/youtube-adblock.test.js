// Regression tests for issue #161: YouTube serves its pre-roll and mid-roll ads
// from its own host and from the same player payload as the video, so the
// tracker/ad filter lists could not block them. The tab preload now strips the
// ad breaks out of the player response inside the page (the way uBlock Origin's
// json-prune scriptlet does) and the request handler blocks the ad endpoints
// the player would still call.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const preloadSource = fs.readFileSync(path.resolve(__dirname, '../../napture/tab-preload.js'), 'utf8');
const mainSource = fs.readFileSync(path.resolve(__dirname, '../../napture/main.js'), 'utf8');

// Same brace-matching extractor used by the other preload tests.
function extractFunction(source, name) {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  if (start === -1) throw new Error(`function ${name} not found`);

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

// Boots the preload's gate exactly as the tab does: host check, then the ad
// blocker setting over sync IPC, then the main-world injection.
function loadGate(options = {}) {
  const hostname = options.hostname === undefined ? 'www.youtube.com' : options.hostname;
  const enabled = options.enabled === undefined ? true : options.enabled;
  const executeJavaScript = jest.fn();
  const executeInMainWorld = jest.fn();
  const sendSync = jest.fn(() => enabled);
  const window = { location: { hostname } };
  const context = vm.createContext({
    window,
    ipcRenderer: { sendSync },
    webFrame: { executeJavaScript },
    contextBridge: { executeInMainWorld },
    console
  });

  vm.runInContext(
    [
      extractFunction(preloadSource, 'isYouTubeHost'),
      extractFunction(preloadSource, 'isAdBlockEnabled'),
      extractFunction(preloadSource, 'installYouTubeAdblock'),
      extractFunction(preloadSource, 'applyYouTubeAdblock'),
      'applyYouTubeAdblock();'
    ].join('\n'),
    context
  );

  return { executeJavaScript, executeInMainWorld, sendSync, window };
}

function runPagePatch() {
  const window = {};
  const context = vm.createContext({ window, console });
  vm.runInContext(`(${extractFunction(preloadSource, 'installYouTubeAdblock')})();`, context);
  return { window, context };
}

describe('YouTube ad blocking (issue #161)', () => {
  test('installs the page patch on YouTube and YouTube embeds only', () => {
    for (const hostname of ['www.youtube.com', 'youtube.com', 'm.youtube.com', 'music.youtube.com', 'www.youtube-nocookie.com']) {
      const { executeJavaScript } = loadGate({ hostname });
      expect(executeJavaScript).toHaveBeenCalledTimes(1);
      const script = executeJavaScript.mock.calls[0][0];
      expect(script).toContain('ytInitialPlayerResponse');
      expect(script).toContain('adPlacements');
    }

    for (const hostname of ['example.com', 'notyoutube.com', 'youtube.com.evil.example', 'napture.local', '']) {
      const { executeJavaScript, sendSync } = loadGate({ hostname });
      expect(executeJavaScript).not.toHaveBeenCalled();
      expect(sendSync).not.toHaveBeenCalled();
    }
  });

  test('honours the ad blocker setting before touching the page', () => {
    const { executeJavaScript, sendSync } = loadGate({ enabled: false });

    expect(sendSync).toHaveBeenCalledWith('napture:ad-block-enabled');
    expect(executeJavaScript).not.toHaveBeenCalled();
  });

  test('falls back to the context bridge when the frame cannot run main-world code directly', () => {
    const { executeJavaScript } = loadGate();
    expect(executeJavaScript).toHaveBeenCalledTimes(1);

    // Older Electron builds throw from webFrame; the patch still has to land.
    const executeInMainWorld = jest.fn();
    const thrower = jest.fn(() => { throw new Error('not supported'); });
    const window = { location: { hostname: 'www.youtube.com' } };
    const context = vm.createContext({
      window,
      ipcRenderer: { sendSync: () => true },
      webFrame: { executeJavaScript: thrower },
      contextBridge: { executeInMainWorld },
      console
    });
    vm.runInContext(
      [
        extractFunction(preloadSource, 'isYouTubeHost'),
        extractFunction(preloadSource, 'isAdBlockEnabled'),
        extractFunction(preloadSource, 'installYouTubeAdblock'),
        extractFunction(preloadSource, 'applyYouTubeAdblock'),
        'applyYouTubeAdblock();'
      ].join('\n'),
      context
    );

    expect(executeInMainWorld).toHaveBeenCalledTimes(1);
    expect(typeof executeInMainWorld.mock.calls[0][0].func).toBe('function');
  });

  test('removes the ad breaks from the inline player response', () => {
    const { context } = runPagePatch();

    // The watch page ships `var ytInitialPlayerResponse = {...}` inline; a var
    // declaration with the existing accessor present is a plain assignment.
    vm.runInContext(
      `window.ytInitialPlayerResponse = {
         adPlacements: [{ adPlacementRenderer: { id: 'preroll' } }],
         adSlots: [{ id: 'slot' }],
         playerAds: [{ id: 'overlay' }],
         playerConfig: { adConfig: {} },
         videoDetails: { videoId: 'dQw4w9WgXcQ', title: 'A video' }
       };`,
      context
    );

    const stored = JSON.parse(vm.runInContext('JSON.stringify(window.ytInitialPlayerResponse)', context));
    expect(stored.adPlacements).toBeUndefined();
    expect(stored.adSlots).toBeUndefined();
    expect(stored.playerAds).toBeUndefined();
    expect(stored.videoDetails).toEqual({ videoId: 'dQw4w9WgXcQ', title: 'A video' });
  });

  test('prunes player responses parsed as JSON, including the nested copy', () => {
    const { context } = runPagePatch();

    const parsed = JSON.parse(vm.runInContext(
      `JSON.stringify(JSON.parse('{"playerResponse":{"adPlacements":[1],"adSlots":[2],"videoDetails":{"videoId":"abc"}},"videoDetails":{"videoId":"abc"}}'))`,
      context
    ));

    expect(parsed.playerResponse.adPlacements).toBeUndefined();
    expect(parsed.playerResponse.adSlots).toBeUndefined();
    expect(parsed.playerResponse.videoDetails).toEqual({ videoId: 'abc' });
    expect(parsed.videoDetails).toEqual({ videoId: 'abc' });
  });

  test('leaves ordinary JSON alone and keeps the reviver working', () => {
    const { context } = runPagePatch();

    expect(JSON.parse(vm.runInContext(`JSON.stringify(JSON.parse('{"videoDetails":{"videoId":"abc"},"count":1}'))`, context)))
      .toEqual({ videoDetails: { videoId: 'abc' }, count: 1 });
    expect(vm.runInContext(
      `JSON.parse('{"count":1}', function (key, value) { return typeof value === 'number' ? value + 1 : value; }).count`,
      context
    )).toBe(2);
  });

  test('prunes responses read through Response.prototype.json', async () => {
    const window = {};
    const context = vm.createContext({ window, console });
    // On a page window IS the global, so the patch sees Response as a global;
    // mirror that here instead of only hanging it off the window mock.
    vm.runInContext(
      `function Response() {}
       Response.prototype.json = function () {
         return Promise.resolve({
           adPlacements: [{ id: 'preroll' }],
           playerAds: [{ id: 'overlay' }],
           videoDetails: { videoId: 'abc' }
         });
       };
       window.Response = Response;`,
      context
    );
    vm.runInContext(`(${extractFunction(preloadSource, 'installYouTubeAdblock')})();`, context);

    const body = await vm.runInContext('new window.Response().json()', context);
    expect(body.adPlacements).toBeUndefined();
    expect(body.playerAds).toBeUndefined();
    expect(body.videoDetails).toEqual({ videoId: 'abc' });
  });
});

describe('YouTube ad endpoint blocking', () => {
  function readAdTrackerPatterns() {
    const anchor = mainSource.indexOf('const adTrackerPatterns = [');
    expect(anchor).toBeGreaterThan(-1);
    const end = mainSource.indexOf('];', anchor);
    return Array.from(mainSource.slice(anchor, end).matchAll(/'([^']+)'/g), (match) => match[1]);
  }

  test('blocks the player ad endpoints without blocking YouTube itself', () => {
    const patterns = readAdTrackerPatterns();
    const shouldBlock = (url) => patterns.some((pattern) => url.toLowerCase().includes(pattern));

    expect(shouldBlock('https://www.youtube.com/get_midroll_info?ei=abc&pl=1')).toBe(true);
    expect(shouldBlock('https://www.youtube.com/pagead/watch?video_id=abc')).toBe(true);
    expect(shouldBlock('https://www.youtube.com/api/stats/ads?ver=2&ns=1')).toBe(true);

    expect(shouldBlock('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(false);
    expect(shouldBlock('https://www.youtube.com/youtubei/v1/player?key=abc')).toBe(false);
    expect(shouldBlock('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')).toBe(false);
  });

  test('answers the preload setting check from the cached request settings', () => {
    expect(mainSource).toContain("ipcMain.on('napture:ad-block-enabled'");
    expect(mainSource).toMatch(/event\.returnValue = Boolean\(getRequestSettings\(\)\.adBlock\)/);
  });
});
