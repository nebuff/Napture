'use strict';

const { makeFakeServer, makeClient, firstSync } = require('./helpers/sync-fixture');

function lastEntryNumberOnServer(client, server) {
  const pair = server.store.data.pairs[client.settings.sync_pair_id];
  return pair ? pair.lastEntryNumber || 0 : 0;
}

async function pairWithThreePendingChanges(server) {
  const a = makeClient(server, 'A');
  const b = makeClient(server, 'B');
  a.settings.theme = 'dark';
  await firstSync(a, b);
  a.settings.theme = 'light';
  a.settings.homeUrl = 'https://one.example';
  a.settings.searchEngine = 'duckduckgo';
  return { a, b };
}

describe('Napture Sync push response validation', () => {
  let server;
  beforeEach(() => {
    server = makeFakeServer();
  });
  afterEach(() => {
    server.cleanup();
  });

  test.each([
    ['a number that is not a number', (base) => [base + 1, 'x', base + 3]],
    ['a null number', (base) => [base + 1, null, base + 3]],
    ['a zero number', (base) => [base + 1, 0, base + 3]],
    ['a negative number', (base) => [base + 1, -2, base + 3]],
    ['a duplicate number', (base) => [base + 1, base + 2, base + 2]],
    ['numbers that go backwards', (base) => [base + 3, base + 2, base + 1]],
    ['more numbers than entries sent', (base) => [base + 1, base + 2, base + 3, base + 4]],
    ['too few numbers', (base) => [base + 1, base + 2]],
    ['a response without numbers', () => null]
  ])('rejects push numbers with %s and retries later', async (label, makeNumbers) => {
    const { a, b } = await pairWithThreePendingChanges(server);
    const base = lastEntryNumberOnServer(a, server);
    const numbers = makeNumbers(base);
    let intercepted = false;
    server.setIntercept(async (info) => {
      if (!intercepted && info.method === 'POST' && /\/entries$/.test(info.pathname)) {
        intercepted = true;
        const body = numbers === null ? { lastEntryNumber: base + 3 } : { numbers, lastEntryNumber: base + 3 };
        return server.jsonResponse(200, body);
      }
      return undefined;
    });

    const failed = await a.engine.syncNow();
    expect(failed.ok).toBe(false);
    expect(failed.temporary).toBe(true);
    expect(failed.error).toMatch(/unexpected response|try again/i);
    expect(a.settings.sync_outbox).toHaveLength(3);
    expect(a.settings.theme).toBe('light');
    expect(a.engine.getSyncStatus().lastError).toMatch(/try again/i);
    expect(b.settings.theme).toBe('dark');

    server.setIntercept(null);
    const retry = await a.engine.syncNow();
    expect(retry.ok).toBe(true);
    expect(a.settings.sync_outbox).toEqual([]);
    expect(a.engine.getSyncStatus().lastError).toBeNull();
    await b.engine.syncNow();
    expect(b.settings.theme).toBe('light');
    expect(b.settings.homeUrl).toBe('https://one.example');
    expect(b.settings.searchEngine).toBe('duckduckgo');
  });

  test('accepts strictly increasing numbers, one per entry sent', async () => {
    const { a, b } = await pairWithThreePendingChanges(server);
    const res = await a.engine.syncNow();
    expect(res.ok).toBe(true);
    expect(res.push.pushed).toBe(3);
    expect(a.settings.sync_outbox).toEqual([]);
    expect(a.engine.getSyncStatus().lastError).toBeNull();

    const versions = a.settings.sync_item_versions || {};
    const assigned = ['settings:theme', 'settings:homeUrl', 'settings:searchEngine'].map((key) => versions[key]);
    expect(assigned).toHaveLength(3);
    expect(assigned.every((number) => Number.isInteger(number) && number > 0)).toBe(true);
    expect(assigned[0]).toBeLessThan(assigned[1]);
    expect(assigned[1]).toBeLessThan(assigned[2]);
    expect(assigned[2]).toBeLessThanOrEqual(lastEntryNumberOnServer(a, server));

    await b.engine.syncNow();
    expect(b.settings.theme).toBe('light');
    expect(b.settings.homeUrl).toBe('https://one.example');
    expect(b.settings.searchEngine).toBe('duckduckgo');
  });
});
