const fs = require('fs');
const path = require('path');

// Container metadata + partition isolation helpers. Electron itself is not
// available in this test, so the session module is replaced with a small fake.
jest.mock('../../napture/db/history', () => {
  const settings = new Map();
  return {
    __settings: settings,
    getSetting: jest.fn((key, fallback) => (settings.has(key) ? settings.get(key) : fallback)),
    setSetting: jest.fn((key, value) => { settings.set(key, value); })
  };
});

const history = require('../../napture/db/history');
const containers = require('../../napture/containers');

beforeEach(() => {
  history.__settings.clear();
  containers.setSessionModule(null);
});

describe('container storage', () => {
  it('creates the Firefox-style starter containers once', () => {
    const first = containers.getContainers();
    expect(first.map((container) => container.name)).toEqual(['Personal', 'Work', 'Banking', 'Shopping']);
    expect(history.setSetting).toHaveBeenCalledWith('containers', first);

    const second = containers.getContainers();
    expect(second).toEqual(first);
    expect(history.setSetting).toHaveBeenCalledTimes(1);
  });

  it('creates, edits and deletes a container while keeping names unique', () => {
    const created = containers.createContainer({ name: '  Side   Project ', color: '#e05252', icon: 'book' });
    expect(created).toMatchObject({ id: 'side-project', name: 'Side Project', color: '#e05252', icon: 'book' });

    expect(() => containers.createContainer({ name: 'side project' })).toThrow(/already exists/i);

    const updated = containers.updateContainer(created.id, { name: 'Research', color: '#9b64e8' });
    expect(updated).toMatchObject({ id: 'side-project', name: 'Research', color: '#9b64e8', icon: 'book' });

    containers.deleteContainer(created.id);
    expect(containers.getContainer(created.id)).toBeNull();
  });

  it('never exposes a container with the reserved default id', () => {
    expect(containers.normalizeContainerId('none')).toBe('none');
    expect(containers.normalizeContainerId('bad id!')).toBe('none');
    expect(containers.getContainer('none')).toMatchObject({ id: 'none', name: 'No Container' });
  });
});

describe('site assignments', () => {
  it('matches the registrable domain rather than a subdomain', () => {
    expect(containers.siteKeyForUrl('https://www.example.com/a')).toBe('example.com');
    expect(containers.siteKeyForUrl('https://accounts.example.com/login')).toBe('example.com');
    expect(containers.siteKeyForUrl('https://shop.example.co.uk/cart')).toBe('example.co.uk');
    expect(containers.siteKeyForUrl('napture://welcome')).toBe('');
  });

  it('assigns and removes a site without touching other containers', () => {
    containers.setSiteContainer('https://www.example.com/login', 'work');
    expect(containers.getAssignedContainerId('https://example.com/other')).toBe('work');
    expect(containers.getContainerSites('work')).toEqual(['example.com']);

    // Settings accepts bare site text, including a pasted path without a scheme.
    containers.setSiteContainer('www.example.org/cart', 'work');
    expect(containers.getAssignedContainerId('https://example.org/checkout')).toBe('work');
    expect(containers.getContainerSites('work')).toEqual(['example.com', 'example.org']);

    containers.setSiteContainer('https://example.com', 'none');
    containers.setSiteContainer('example.org', 'none');
    expect(containers.getAssignedContainerId('https://example.com')).toBe('none');
    expect(containers.getAssignedContainerId('https://example.org')).toBe('none');
    expect(containers.getContainerSites('work')).toEqual([]);
  });

  it('resolves an assigned site over the container that opened the link', () => {
    containers.setSiteContainer('https://www.example.com/login', 'work');

    expect(containers.resolveOpenContainerId('https://example.com/other', 'personal')).toBe('work');
    expect(containers.resolveOpenContainerId('https://unassigned.example/', 'personal')).toBe('personal');
    expect(containers.resolveOpenContainerId('https://unassigned.example/', 'none')).toBe('none');
  });

  it('drops assignments when their container is deleted', () => {
    containers.setSiteContainer('https://example.com', 'work');
    containers.deleteContainer('work');
    expect(containers.getAssignedContainerId('https://example.com')).toBe('none');
  });
});

describe('container preload bridges', () => {
  it('exposes container management to both browser chrome and internal settings pages', () => {
    const root = path.join(__dirname, '../..');
    const chromePreload = fs.readFileSync(path.join(root, 'napture/preload.js'), 'utf8');
    const tabPreload = fs.readFileSync(path.join(root, 'napture/tab-preload.js'), 'utf8');

    for (const method of [
      'getContainers',
      'createContainer',
      'updateContainer',
      'deleteContainer',
      'setContainerSite',
      'clearContainerData',
      'onContainersChanged'
    ]) {
      expect(chromePreload).toContain(`${method}:`);
      expect(tabPreload).toContain(`${method}:`);
    }
  });

  it('never parks the page view just to show the container chooser', () => {
    const root = path.join(__dirname, '../..');
    const renderer = fs.readFileSync(path.join(root, 'napture/renderer/renderer.js'), 'utf8');
    const main = fs.readFileSync(path.join(root, 'napture/main.js'), 'utf8');

    expect(renderer).not.toContain('setContainerOverlayOpen');
    expect(main).not.toContain('set-container-overlay-open');
    expect(main).not.toContain('isContainerOverlayOpen');
  });
});

describe('isolated sessions', () => {
  it('maps containers to persistent partitions and the default id to the default session', () => {
    const defaultSession = { name: 'default' };
    const fromPartition = jest.fn((partition) => ({ partition }));
    containers.setSessionModule({ defaultSession, fromPartition });

    expect(containers.getSessionForContainer('none')).toBe(defaultSession);
    expect(containers.getSessionForContainer('work')).toEqual({ partition: 'persist:napture-container-work' });
    expect(containers.getPartitionForContainer('none')).toBeNull();
    expect(containers.getPartitionForContainer('work')).toBe('persist:napture-container-work');
  });
});
