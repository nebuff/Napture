const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '../..');
const mainSource = fs.readFileSync(path.join(REPO_ROOT, 'napture/main.js'), 'utf8');
const sleeperSource = fs.readFileSync(path.join(REPO_ROOT, 'napture/tab-sleeper.js'), 'utf8');

// flushSessionData is a plain helper; pull it out of main.js so it can run
// against fake sessions without booting Electron.
function extractFlushSessionData() {
  const start = mainSource.indexOf('function flushSessionData(');
  expect(start).toBeGreaterThan(-1);
  const end = mainSource.indexOf('\n}\n', start);
  expect(end).toBeGreaterThan(start);
  return mainSource.slice(start, end + '\n}\n'.length);
}

function loadFlushSessionData() {
  const context = vm.createContext({ Promise });
  return vm.runInContext(`${extractFlushSessionData()}\n;flushSessionData;`, context);
}

describe('keeping logins in the profile across restarts (issue #115)', () => {
  describe('flushSessionData', () => {
    test('writes DOM storage and the cookie store when a view goes away', async () => {
      const calls = [];
      const targetSession = {
        flushStorageData: () => calls.push('flushStorageData'),
        cookies: {
          flushStore: () => {
            calls.push('flushStore');
            return Promise.resolve();
          }
        }
      };

      loadFlushSessionData()(targetSession);

      expect(calls).toEqual(['flushStorageData', 'flushStore']);
    });

    test('never throws when a session or its cookie store is unavailable', () => {
      const flushSessionData = loadFlushSessionData();

      expect(() => flushSessionData(null)).not.toThrow();
      expect(() => flushSessionData({})).not.toThrow();
      expect(() => flushSessionData({
        flushStorageData: () => { throw new Error('tearing down'); },
        cookies: { flushStore: () => { throw new Error('no cookies'); } }
      })).not.toThrow();
    });

    test('swallows a rejected cookie flush', async () => {
      const flushSessionData = loadFlushSessionData();

      await expect(Promise.resolve(flushSessionData({
        flushStorageData: () => {},
        cookies: { flushStore: () => Promise.reject(new Error('disk is gone')) }
      }))).resolves.toBeUndefined();
    });
  });

  describe('main process wiring', () => {
    test('flushes the glance session after the sign-in window is torn down', () => {
      // The glance window that shows a login popup runs in the opener's session,
      // so its cookies and DOM storage have to be flushed when it goes away.
      const glanceSource = fs.readFileSync(path.join(REPO_ROOT, 'napture/main/glance.js'), 'utf8');
      expect(glanceSource).toContain('session = openerContents.session');
      expect(glanceSource).toContain('let guestSession = null;');
      expect(glanceSource).toContain('flushSession(guestSession)');
      expect(mainSource).toContain('flushSession: flushSessionData');
    });

    test('flushes every tab session when a window closes', () => {
      expect(mainSource).toContain('const sessionsToFlush = new Set();');
      expect(mainSource).toContain('sessionsToFlush.add(view.webContents.session)');
      expect(mainSource).toContain('flushSessionData(tabSession)');
      expect(mainSource).toContain('const closedTabSessions = new Set();');
      expect(mainSource).toContain('closedTabSessions.add(view.webContents.session)');
      expect(mainSource).toContain('flushSessionData(closedTabSession)');
    });

    test('holds the quit open until every session has been flushed', () => {
      expect(mainSource).toContain("app.on('will-quit'");
      expect(mainSource).toContain('event.preventDefault();');
      expect(mainSource).toContain('flushBrowserData(quitSessions)');
    });

    test('hands the sleeper the flush before it destroys a sleeping renderer', () => {
      expect(mainSource).toContain('flushSessionData,\n    getActiveStreamingTabId:');
      expect(sleeperSource).toContain('flushSessionData(sessionToFlush)');
      expect(sleeperSource.indexOf('wc.destroy()')).toBeLessThan(
        sleeperSource.indexOf('flushSessionData(sessionToFlush)')
      );
    });
  });
});
