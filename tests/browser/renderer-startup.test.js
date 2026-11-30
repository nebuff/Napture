/**
 * @jest-environment jsdom
 */
const fs = require('fs');
const path = require('path');
const { loadRendererFixture } = require('./helpers/renderer-fixture');

describe('Renderer startup without a preload settings bridge', () => {
  beforeAll(() => {
    jest.useFakeTimers();
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it('boots and creates the welcome tab even when getSettings is unavailable', async () => {
    expect(() => loadRendererFixture({ withGetSettings: false })).not.toThrow();

    await Promise.resolve();
    await Promise.resolve();

    expect(Array.isArray(window.tabs)).toBe(true);
    expect(window.tabs).toHaveLength(1);
    expect(window.tabs[0].url).toBe('napture://welcome');
    expect(window.activeTabId).toBe(window.tabs[0].id);
  });

  it('exposes getDrmStatus to internal tab pages', () => {
    const source = fs.readFileSync(path.resolve(__dirname, '../../napture/tab-preload.js'), 'utf8');

    expect(source).toContain("getDrmStatus,");
    expect(source).toContain("ipcRenderer.invoke('get-widevine-status')");
  });
});
