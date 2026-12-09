// A change on the Kindle (the answer to the link's held events request) crosses two IPC borders
// before the shelf sees it:
// GrimoireLink -> main.js broadcast -> preload bridge. These run the real code from each file, so
// deleting or renaming a hop fails here instead of only on a Kindle.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '../..');

// The function expression after `label` (e.g. `(linkId) => { ... }`), with its braces matched.
// The bodies are plain code (no braces inside strings), so brace counting is exact.
function arrowAfter(source, label) {
  const at = source.indexOf(label);
  if (at === -1) throw new Error(`${label} not found`);
  const start = at + label.length;
  const open = source.indexOf('{', start);
  if (open === -1) throw new Error(`no body after ${label}`);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1).trim();
    }
  }
  throw new Error(`unbalanced braces after ${label}`);
}

function loadMainBroadcast(windows) {
  const source = fs.readFileSync(path.join(ROOT, 'napture/main.js'), 'utf8');
  // The callback has to be one of the link's options, not a leftover somewhere in the file.
  expect(source).toMatch(/new GrimoireLink\(\{[\s\S]*?onLibraryChange:/);
  const context = vm.createContext({ BrowserWindow: { getAllWindows: () => windows } });
  return vm.runInContext(arrowAfter(source, 'onLibraryChange:'), context);
}

function loadPreload(file) {
  const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
  const listeners = [];
  const ipcRenderer = {
    on(channel, fn) {
      listeners.push({ channel, fn });
    },
    removeListener(channel, fn) {
      const at = listeners.findIndex((entry) => entry.channel === channel && entry.fn === fn);
      if (at !== -1) listeners.splice(at, 1);
    }
  };
  const api = vm.runInContext(
    `({ onGrimoireChanged: ${arrowAfter(source, 'onGrimoireChanged:')} })`,
    vm.createContext({ ipcRenderer })
  );
  return { api, listeners };
}

describe('Kindle change broadcast in the main process', () => {
  test('sends grimoire:changed to every live window', () => {
    const sends = [];
    const windows = [0, 1].map(() => ({
      isDestroyed: () => false,
      webContents: { send: (channel, data) => sends.push({ channel, data }) }
    }));
    const broadcast = loadMainBroadcast(windows);

    broadcast('kindle-1');

    expect(sends).toEqual([
      { channel: 'grimoire:changed', data: { linkId: 'kindle-1' } },
      { channel: 'grimoire:changed', data: { linkId: 'kindle-1' } }
    ]);
  });

  test('a destroyed or broken window does not stop the others', () => {
    const sends = [];
    const windows = [
      { isDestroyed: () => true, webContents: { send: () => { throw new Error('destroyed'); } } },
      { isDestroyed: () => false, webContents: { send: () => { throw new Error('gone'); } } },
      { isDestroyed: () => false, webContents: { send: (channel, data) => sends.push([channel, data]) } }
    ];
    const broadcast = loadMainBroadcast(windows);

    expect(() => broadcast('kindle-2')).not.toThrow();
    expect(sends).toEqual([['grimoire:changed', { linkId: 'kindle-2' }]]);
  });
});

describe.each(['napture/preload.js', 'napture/tab-preload.js'])('%s Kindle change bridge', (file) => {
  test('reaches the page and can be removed again', () => {
    const { api, listeners } = loadPreload(file);
    const seen = [];
    const off = api.onGrimoireChanged((change) => seen.push(change));

    expect(listeners).toHaveLength(1);
    expect(listeners[0].channel).toBe('grimoire:changed');

    listeners[0].fn({}, { linkId: 'kindle-3' });
    expect(seen).toEqual([{ linkId: 'kindle-3' }]);

    // An event with no payload still reaches the page as an empty change, never undefined.
    listeners[0].fn({}, undefined);
    expect(seen).toEqual([{ linkId: 'kindle-3' }, {}]);

    off();
    expect(listeners).toHaveLength(0);
    expect(seen).toHaveLength(2);
  });
});
