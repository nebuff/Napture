// Regression tests for issue #160: opening YouTube showed the site's UI but a
// black player, and only refreshing the tab brought the video back.
//
// switch-tab asks main to return a paused/mirrored video to the page on every
// presentation, and that recovery drives the page's own player: YouTube's
// wakeUpControls() and setInternalSize(), a transform on every <video> and a
// synthetic window resize. On a fresh tab those ran while the page was still
// parsing, so the player initialised against a half-built layout and stayed
// black until the page was reloaded. The recovery now waits for a document that
// is already up, and re-checks inside the page before touching the player.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../napture/main.js'), 'utf8');

// Same brace-matching extractor used by media-stream-restore.test.js.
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

function makeView(options = {}) {
  return {
    _isWarmingUp: Boolean(options.warmingUp),
    webContents: {
      isDestroyed: () => Boolean(options.destroyed),
      isLoading: () => Boolean(options.loading),
      invalidate: jest.fn()
    }
  };
}

function loadRestore(options = {}) {
  const view = options.view === undefined ? makeView(options) : options.view;
  const tabViews = new Map();
  if (view) tabViews.set('tab-youtube', view);
  const setViewBackgroundThrottled = jest.fn();
  const executeMediaScript = jest.fn().mockResolvedValue(true);
  const context = vm.createContext({ tabViews, setViewBackgroundThrottled, executeMediaScript });
  vm.runInContext(
    `${extractFunction(mainSource, 'restoreTabVideoDisplay')}\n;({ restoreTabVideoDisplay });`,
    context
  );
  return { restoreTabVideoDisplay: context.restoreTabVideoDisplay, setViewBackgroundThrottled, executeMediaScript, view };
}

describe('Opening a video page does not nudge its player mid-load (issue #160)', () => {
  it('leaves a page that is still loading completely alone', () => {
    const { restoreTabVideoDisplay, setViewBackgroundThrottled, executeMediaScript, view } = loadRestore({ loading: true });

    restoreTabVideoDisplay('tab-youtube');

    // This is the fresh-open path: switch-tab presents the tab right after its
    // first loadURL, so the recovery must not reach the page at all.
    expect(executeMediaScript).not.toHaveBeenCalled();
    expect(setViewBackgroundThrottled).not.toHaveBeenCalled();
    expect(view.webContents.invalidate).not.toHaveBeenCalled();
  });

  it('leaves a hover-prewarmed view alone until it is presented', () => {
    const { restoreTabVideoDisplay, executeMediaScript } = loadRestore({ warmingUp: true });

    restoreTabVideoDisplay('tab-youtube');

    expect(executeMediaScript).not.toHaveBeenCalled();
  });

  it('still returns video to a page that is already loaded', () => {
    const { restoreTabVideoDisplay, setViewBackgroundThrottled, executeMediaScript } = loadRestore({});

    restoreTabVideoDisplay('tab-youtube');

    expect(setViewBackgroundThrottled).toHaveBeenCalledWith(expect.anything(), false);
    expect(executeMediaScript).toHaveBeenCalledTimes(1);
    const [webContents, tabId, script] = executeMediaScript.mock.calls[0];
    expect(tabId).toBe('tab-youtube');
    expect(webContents).toBeDefined();
    expect(script).toContain('wakeUpControls');
  });

  it('does nothing when the tab has no live view', () => {
    const { restoreTabVideoDisplay, executeMediaScript } = loadRestore({ view: null });

    restoreTabVideoDisplay('tab-youtube');
    restoreTabVideoDisplay(null);

    expect(executeMediaScript).not.toHaveBeenCalled();
  });

  describe('the injected recovery script', () => {
    const scriptFor = () => {
      const { restoreTabVideoDisplay, executeMediaScript } = loadRestore({});
      restoreTabVideoDisplay('tab-youtube');
      return executeMediaScript.mock.calls[0][2];
    };

    it('re-checks the document before touching the page', () => {
      expect(scriptFor()).toContain("document.readyState !== 'complete'");
    });

    it('never re-fits a player that has no layout box', () => {
      const script = scriptFor();
      expect(script).toMatch(/typeof ytp\.setInternalSize === 'function' && ytp\.clientWidth > 0 && ytp\.clientHeight > 0/);
    });
  });
});
