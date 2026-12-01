// Regression tests for issue #58: switching tabs in one window broadcast the
// shared media state, every window refreshed its multimedia widget, and the
// window that was showing the playing video then asked main to stop a preview
// stream it had never started. Main answered by running page-side recovery on
// that video, and YouTube's wakeUpControls made the player UI flash.
//
// A stop request must therefore only touch the page when a mirrored stream was
// actually running in that window.

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const mainSource = fs.readFileSync(path.resolve(__dirname, '../../napture/main.js'), 'utf8');
const rendererSource = fs.readFileSync(path.resolve(__dirname, '../../napture/renderer/renderer.js'), 'utf8');

// Same brace-matching extractor used by main-process-logic.test.js, minus the
// regex handling these functions do not need.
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

const liveWin = () => ({ isDestroyed: () => false });

function loadMainStop({ getMediaState, windows = [] }) {
  const restoreTabVideoDisplay = jest.fn();
  const clearedIntervals = [];
  const context = vm.createContext({
    getMediaState,
    restoreTabVideoDisplay,
    browserWindows: new Set(windows),
    activeStreamingTabId: null,
    videoStreamInterval: null,
    clearInterval: (timer) => clearedIntervals.push(timer)
  });
  vm.runInContext(
    `${extractFunction(mainSource, 'stopMediaVideoStream')}\n;({ stopMediaVideoStream });`,
    context
  );
  return { stop: context.stopMediaVideoStream, restoreTabVideoDisplay, clearedIntervals };
}

function loadRendererStop(options = {}) {
  const stopMediaVideoStream = jest.fn();
  const mediaVideoPlayer = { src: 'data:frame' };
  const context = vm.createContext({
    window: { naptureAPI: { stopMediaVideoStream } },
    mediaVideoPlayer,
    activeVideoStreamTabId: options.activeVideoStreamTabId || null,
    lastMediaSourceTabId: options.lastMediaSourceTabId || null
  });
  vm.runInContext(
    `${extractFunction(rendererSource, 'stopVideoStream')}\n;({ stopVideoStream });`,
    context
  );
  return {
    stop: context.stopVideoStream,
    stopMediaVideoStream,
    mediaVideoPlayer,
    streamingTabId: () => vm.runInContext('activeVideoStreamTabId', context)
  };
}

describe('Media preview stop leaves pages that were never mirrored alone (issue #58)', () => {
  describe('main process stopMediaVideoStream', () => {
    it('does not run page recovery when the window was not streaming a preview', () => {
      const win = liveWin();
      const ms = { activeStreamingTabId: null, videoStreamInterval: null };
      const { stop, restoreTabVideoDisplay } = loadMainStop({
        getMediaState: () => ms,
        windows: [win]
      });

      stop('tab-youtube', win);

      expect(restoreTabVideoDisplay).not.toHaveBeenCalled();
    });

    it('restores the page when the window really was mirroring that tab', () => {
      const win = liveWin();
      const interval = {};
      const ms = { activeStreamingTabId: 'tab-youtube', videoStreamInterval: interval };
      const { stop, restoreTabVideoDisplay, clearedIntervals } = loadMainStop({
        getMediaState: () => ms,
        windows: [win]
      });

      stop('tab-youtube', win);

      expect(restoreTabVideoDisplay).toHaveBeenCalledTimes(1);
      expect(restoreTabVideoDisplay).toHaveBeenCalledWith('tab-youtube');
      expect(clearedIntervals).toContain(interval);
      expect(ms.activeStreamingTabId).toBeNull();
      expect(ms.videoStreamInterval).toBeNull();
    });

    it('does not restore anything when no window streams the stopped tab', () => {
      const otherTab = { activeStreamingTabId: 'tab-other', videoStreamInterval: null };
      const { stop, restoreTabVideoDisplay } = loadMainStop({
        getMediaState: () => otherTab,
        windows: [liveWin()]
      });

      stop('tab-youtube');

      expect(restoreTabVideoDisplay).not.toHaveBeenCalled();
      expect(otherTab.activeStreamingTabId).toBe('tab-other');
    });

    it('restores the streaming tab when stopping it without a window hint', () => {
      const ms = { activeStreamingTabId: 'tab-youtube', videoStreamInterval: {} };
      const { stop, restoreTabVideoDisplay } = loadMainStop({
        getMediaState: () => ms,
        windows: [liveWin()]
      });

      stop('tab-youtube');

      expect(restoreTabVideoDisplay).toHaveBeenCalledWith('tab-youtube');
      expect(ms.activeStreamingTabId).toBeNull();
    });
  });

  describe('renderer stopVideoStream', () => {
    it('stays silent when no preview stream is running, even with a known media tab', () => {
      const widget = loadRendererStop({ lastMediaSourceTabId: 'tab-youtube' });

      widget.stop();

      expect(widget.stopMediaVideoStream).not.toHaveBeenCalled();
      expect(widget.streamingTabId()).toBeNull();
      expect(widget.mediaVideoPlayer.src).toBe('');
    });

    it('still tells main to stop a preview stream that is actually running', () => {
      const widget = loadRendererStop({
        activeVideoStreamTabId: 'tab-youtube',
        lastMediaSourceTabId: 'tab-youtube'
      });

      widget.stop();

      expect(widget.stopMediaVideoStream).toHaveBeenCalledTimes(1);
      expect(widget.stopMediaVideoStream).toHaveBeenCalledWith('tab-youtube');
      expect(widget.streamingTabId()).toBeNull();
    });
  });
});
