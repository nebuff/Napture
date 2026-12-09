const registerHistoryIpc = require('../../napture/main/ipc/history');

function createHarness() {
  const handlers = new Map();
  const state = { searchCalls: [] };

  registerHistoryIpc({
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    searchHistory: (query, limit) => {
      state.searchCalls.push({ query, limit });
      return [];
    },
    deleteHistoryItem: () => true,
    deleteHistoryItems: () => true,
    clearAllHistory: () => true
  });

  return {
    state,
    getHistory: (query, limit) => handlers.get('get-history')({}, query, limit)
  };
}

describe('History IPC', () => {
  it('passes 0 through so the History page receives every date', () => {
    const harness = createHarness();

    harness.getHistory('', 0);

    expect(harness.state.searchCalls[0]).toEqual({ query: '', limit: 0 });
  });

  it('passes a positive limit through for panel and omnibar callers', () => {
    const harness = createHarness();

    harness.getHistory('github', 10);

    expect(harness.state.searchCalls[0]).toEqual({ query: 'github', limit: 10 });
  });

  it('falls back to the database default for a missing or invalid limit', () => {
    const harness = createHarness();

    harness.getHistory();
    harness.getHistory('', null);
    harness.getHistory('', 'many');
    harness.getHistory('', -5);

    expect(harness.state.searchCalls).toEqual([
      { query: undefined, limit: undefined },
      { query: '', limit: undefined },
      { query: '', limit: undefined },
      { query: '', limit: undefined }
    ]);
  });
});
