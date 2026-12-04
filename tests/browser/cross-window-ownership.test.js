// Cross-window tab ownership: a window may display a placeholder for a tab that
// is focused in another window. That placeholder reuses the same tab id, so any
// code that resolves the id to a WebContentsView must first prove the window
// actually owns the tab — otherwise it resizes/parks the other window's page and
// the real page appears to vanish until it is refocused.

const fs = require('fs');
const path = require('path');

const mainJs = fs.readFileSync(path.resolve(__dirname, '../../napture/main.js'), 'utf8')
  + fs.readFileSync(path.resolve(__dirname, '../../napture/main/window-registry.js'), 'utf8')
  + fs.readFileSync(path.resolve(__dirname, '../../napture/main/ipc/tabs.js'), 'utf8');
const rendererJs = fs.readFileSync(path.resolve(__dirname, '../../napture/renderer/renderer.js'), 'utf8');

describe('Cross-window tab ownership guards', () => {
  it('getActiveView refuses ids the window does not own', () => {
    expect(mainJs).toMatch(
      /function getActiveView\(win\) \{[\s\S]*?if \(!state\.tabs\.has\(state\.activeTabId\)\) return null;/
    );
  });

  it('switch-tab only parks a previously active view it owns', () => {
    expect(mainJs).toMatch(
      /const previousActiveId = state\.activeTabId;[\s\S]*?state\.tabs\.has\(previousActiveId\)/
    );
  });

  it('switch-tab only parks a previous view it owns on the remote-placeholder path', () => {
    expect(mainJs).toMatch(
      /const prevId = state\.activeTabId;[\s\S]*?state\.tabs\.has\(prevId\)/
    );
  });

  it('navigate never mints a replacement view for a remote placeholder id', () => {
    expect(mainJs).toMatch(
      /const ownsActiveTab = !!\(state\.activeTabId && state\.tabs\.has\(state\.activeTabId\)\);[\s\S]*?!activeView && state\.activeTabId && ownsActiveTab/
    );
  });

  it('switching to an id no window owns never leaves an unrenderable active tab', () => {
    expect(mainJs).toMatch(
      /if \(!state\.tabs\.has\(tabId\)\) \{\s*if \(!tabViews\.has\(tabId\)\) return;\s*state\.tabs\.add\(tabId\);/
    );
  });

  it('closing a tab clears remote placeholders that pointed at it', () => {
    expect(mainJs).toMatch(
      /otherState\.activeTabId === tabId && !otherState\.tabs\.has\(tabId\)[\s\S]*?otherState\.activeTabId = null;/
    );
  });

  it('the shared video widget treats only local tabs as the playing tab', () => {
    expect(rendererJs).toMatch(
      /const isLocalMediaTab = [\s\S]*?tabs\.some\(t => t\.id === info\.tabId\);[\s\S]*?const isCurrentlyOnPlayingTab = [\s\S]*?isLocalMediaTab/
    );
  });

  it('the shared video widget only shows when no window displays the playing tab', () => {
    expect(rendererJs).toContain('isMediaTabVisible');
    expect(rendererJs).toMatch(/const shouldShowVideo = preliminaryShow && !playingTabVisibleAnywhere;/);
  });

  it('overlapping media refreshes cannot apply stale async results', () => {
    expect(rendererJs).toMatch(/const requestSeq = \+\+mediaInfoRequestSeq;/);
    expect(rendererJs).toMatch(/if \(requestSeq !== mediaInfoRequestSeq\) return;/);
  });
});
