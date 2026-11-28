const {
  buildLinuxPackagePlan,
  getMacBundlePath,
  buildMacInstallScript,
  buildWindowsInstallerScript,
  shellQuote
} = require('../../napture/update-install');

function resolver(map) {
  return (name) => map[name] || null;
}

describe('Linux package installs', () => {
  test('a deb uses pkexec + apt-get with noninteractive conffile handling', () => {
    const plan = buildLinuxPackagePlan('deb', '/tmp/napture-0.22.8-amd64-linux.deb', {
      resolve: resolver({
        pkexec: '/usr/bin/pkexec',
        'apt-get': '/usr/bin/apt-get',
        env: '/usr/bin/env'
      })
    });

    expect(plan.command).toBe('/usr/bin/pkexec');
    expect(plan.args).toEqual([
      '/usr/bin/env',
      'DEBIAN_FRONTEND=noninteractive',
      '/usr/bin/apt-get',
      'install',
      '-y',
      '-o',
      'Dpkg::Options::=--force-confold',
      '/tmp/napture-0.22.8-amd64-linux.deb'
    ]);
    expect(plan.manager).toBe('apt-get');
  });

  test('a deb falls back to dpkg when apt-get is unavailable', () => {
    const plan = buildLinuxPackagePlan('deb', '/tmp/napture.deb', {
      resolve: resolver({ pkexec: '/usr/bin/pkexec', dpkg: '/usr/bin/dpkg' })
    });

    expect(plan.args).toEqual(['/usr/bin/dpkg', '-i', '/tmp/napture.deb']);
    expect(plan.manager).toBe('dpkg');
  });

  test('an rpm prefers dnf, then zypper, then rpm', () => {
    const pkexec = { pkexec: '/usr/bin/pkexec' };
    const dnf = buildLinuxPackagePlan('rpm', '/tmp/napture.rpm', {
      resolve: resolver({ ...pkexec, dnf: '/usr/bin/dnf', zypper: '/usr/bin/zypper', rpm: '/usr/bin/rpm' })
    });
    expect(dnf.manager).toBe('dnf');
    expect(dnf.args).toEqual(['/usr/bin/dnf', 'install', '-y', '/tmp/napture.rpm']);

    const zypper = buildLinuxPackagePlan('rpm', '/tmp/napture.rpm', {
      resolve: resolver({ ...pkexec, zypper: '/usr/bin/zypper', rpm: '/usr/bin/rpm' })
    });
    expect(zypper.manager).toBe('zypper');
    expect(zypper.args).toEqual([
      '/usr/bin/zypper',
      '--non-interactive',
      'install',
      '--allow-unsigned-rpm',
      '/tmp/napture.rpm'
    ]);

    const rpm = buildLinuxPackagePlan('rpm', '/tmp/napture.rpm', {
      resolve: resolver({ ...pkexec, rpm: '/usr/bin/rpm' })
    });
    expect(rpm.manager).toBe('rpm');
    expect(rpm.args).toEqual(['/usr/bin/rpm', '-U', '--replacepkgs', '/tmp/napture.rpm']);
  });

  test('explains how to install by hand when pkexec is missing', () => {
    const plan = buildLinuxPackagePlan('deb', '/tmp/napture.deb', {
      resolve: () => null
    });

    expect(plan.error).toContain('polkit');
    expect(plan.error).toContain('/tmp/napture.deb');
  });
});

describe('macOS dmg installs', () => {
  test('finds the enclosing app bundle', () => {
    expect(getMacBundlePath('/Applications/Napture.app/Contents/MacOS/Napture'))
      .toBe('/Applications/Napture.app');
    expect(getMacBundlePath('/usr/local/bin/napture')).toBe(null);
  });

  test('waits for exit, swaps the bundle with admin fallback and opens it once', () => {
    const script = buildMacInstallScript({
      dmgPath: '/tmp/napture-0.22.8-arm64-macos.dmg',
      bundlePath: '/Applications/Napture.app',
      pid: 4242
    });

    expect(script).toContain('kill -0 "$PID"');
    expect(script).toContain('hdiutil attach');
    expect(script).toContain('ditto "$SRC" "$STAGE"');
    expect(script).toContain('osascript -e');
    expect(script).toContain('install-admin.sh');
    expect(script).toContain("open -n \"$TARGET\"");
    expect(script).toContain("xattr -dr com.apple.quarantine");
    expect(script).toContain("TARGET='/Applications/Napture.app'");
    expect(script).toContain('/tmp/napture-0.22.8-arm64-macos.dmg');
    expect(script).toContain('for candidate in');
    expect(script.match(/open -n/g)).toHaveLength(1);
  });

  test('installs copies running from a mounted dmg into /Applications', () => {
    const script = buildMacInstallScript({
      dmgPath: '/tmp/napture.dmg',
      bundlePath: '/Volumes/Napture 1.0/Napture.app',
      pid: 7
    });

    expect(script).toContain("TARGET='/Applications/Napture.app'");
  });

  test('installs a translocated quarantine copy into /Applications', () => {
    const script = buildMacInstallScript({
      dmgPath: '/tmp/napture.dmg',
      bundlePath: '/private/var/folders/ab/AppTranslocation/123/Napture.app',
      pid: 7
    });

    expect(script).toContain("TARGET='/Applications/Napture.app'");
  });
});

describe('Windows NSIS installs', () => {
  test('waits for Napture, runs a silent update that relaunches once', () => {
    const script = buildWindowsInstallerScript();

    expect(script).toContain('Wait-Process -Id %NAPTURE_UPDATE_PID%');
    expect(script).toContain('/S --updated --force-run');
    expect(script).toContain('%NAPTURE_UPDATE_INSTALLER%');
    // --force-run is the only launch; starting the exe again would open twice.
    expect(script).not.toContain('NAPTURE_UPDATE_TARGET');
  });
});

describe('shell quoting', () => {
  test('keeps spaces and quotes inside a single argument', () => {
    expect(shellQuote('/tmp/My Napture/update.dmg'))
      .toBe("'/tmp/My Napture/update.dmg'");
    expect(shellQuote("/tmp/it's here.dmg"))
      .toBe("'/tmp/it'\\''s here.dmg'");
  });
});
