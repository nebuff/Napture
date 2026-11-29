const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  latestStableRelease,
  resolveElectronChromiumVersion,
  shouldUpgrade,
  writeVersionFiles
} = require('../../scripts/update-engine');

describe('Electron stable updater', () => {
  test('ignores nightlies and prereleases when picking the stable channel', () => {
    const release = latestStableRelease([
      { version: '47.0.0-nightly.20261126', chrome: '160.0.8181.0' },
      { version: '46.0.0-beta.2', chrome: '160.0.8168.0' },
      { version: '45.5.0', chrome: '156.0.8078.109' },
      { version: '45.4.1', chrome: '156.0.8078.100' }
    ]);

    expect(release.version).toBe('45.5.0');
  });

  test('returns null when the feed has no stable release', () => {
    expect(latestStableRelease([{ version: '47.0.0-nightly.1' }])).toBeNull();
    expect(latestStableRelease(null)).toBeNull();
  });

  test('never downgrades an alpha that already bundles a newer engine', () => {
    expect(shouldUpgrade('46.0.0-alpha.13', '45.5.0')).toBe(false);
    expect(shouldUpgrade('46.0.0-alpha.13', '46.0.0')).toBe(true);
    expect(shouldUpgrade('45.5.0', '45.5.0')).toBe(false);
    expect(shouldUpgrade('45.5.0', '45.6.0')).toBe(true);
  });

  test('resolves the Chromium bundled with an Electron release', async () => {
    const releases = [{ version: '45.5.0', chrome: '156.0.8078.109' }];
    await expect(resolveElectronChromiumVersion('45.5.0', releases))
      .resolves.toBe('156.0.8078.109');
  });

  test('writes identical metadata to both versions.json files', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-update-engine-'));
    try {
      fs.mkdirSync(path.join(tmp, 'napture'), { recursive: true });
      const initial = {
        napture: '0.22.11-beta',
        newebxEngine: 'v0.9b15265',
        chromiumVersion: '158.0.8127.88'
      };
      fs.writeFileSync(path.join(tmp, 'versions.json'), JSON.stringify(initial, null, 2));
      fs.writeFileSync(path.join(tmp, 'napture', 'versions.json'), JSON.stringify(initial, null, 2));

      const updated = writeVersionFiles(tmp, {
        electronVersion: '46.0.0-alpha.13',
        chromiumVersion: '160.0.8168.0'
      });

      const root = JSON.parse(fs.readFileSync(path.join(tmp, 'versions.json'), 'utf8'));
      const packaged = JSON.parse(fs.readFileSync(path.join(tmp, 'napture', 'versions.json'), 'utf8'));
      expect(updated.chromiumVersion).toBe('160.0.8168.0');
      expect(root).toEqual(packaged);
      expect(root.napture).toBe('0.22.11-beta');
      expect(root.chromiumVersion).toBe('160.0.8168.0');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
