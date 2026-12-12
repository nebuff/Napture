const fs = require('fs');
const path = require('path');

const {
  buildLinuxPackagePlan,
  buildLinuxPackageCommand,
  buildLinuxFallbackPlan,
  formatLinuxInstallFailure,
  pkexecFailedBecauseBlocked,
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
      '/tmp/napture.rpm'
    ]);
    // An rpm must be signed; never ask zypper to accept an unsigned one.
    expect(zypper.args).not.toContain('--allow-unsigned-rpm');

    const rpm = buildLinuxPackagePlan('rpm', '/tmp/napture.rpm', {
      resolve: resolver({ ...pkexec, rpm: '/usr/bin/rpm' })
    });
    expect(rpm.manager).toBe('rpm');
    expect(rpm.args).toEqual(['/usr/bin/rpm', '-U', '--replacepkgs', '/tmp/napture.rpm']);
  });

  test('explains how to install by hand when pkexec is missing', () => {
    const plan = buildLinuxPackagePlan('deb', '/tmp/napture.deb', {
      resolve: resolver({ 'apt-get': '/usr/bin/apt-get', env: '/usr/bin/env' })
    });

    expect(plan.error).toContain('polkit');
    expect(plan.error).toContain('/tmp/napture.deb');
    expect(plan.error).toContain('sudo');
  });

  test('running as root installs directly without pkexec', () => {
    const plan = buildLinuxPackagePlan('deb', '/tmp/napture.deb', {
      isRoot: true,
      resolve: resolver({
        pkexec: '/usr/bin/pkexec',
        'apt-get': '/usr/bin/apt-get',
        env: '/usr/bin/env'
      })
    });

    expect(plan.elevation).toBe('none');
    expect(plan.command).toBe('/usr/bin/env');
    expect(plan.args).toEqual([
      'DEBIAN_FRONTEND=noninteractive',
      '/usr/bin/apt-get',
      'install', '-y', '-o', 'Dpkg::Options::=--force-confold', '/tmp/napture.deb'
    ]);
  });

  test('only setuid-blocked pkexec errors trigger the fallback', () => {
    expect(pkexecFailedBecauseBlocked('pkexec must be setuid root')).toBe(true);
    expect(pkexecFailedBecauseBlocked('sudo: The "no new privileges" flag is set')).toBe(true);
    // A dismissed or cancelled password dialog must not prompt a second time.
    expect(pkexecFailedBecauseBlocked('Not authorized, no password was given')).toBe(false);
    expect(pkexecFailedBecauseBlocked('dpkg: error: cannot access archive')).toBe(false);
  });
});

describe('Linux elevation that survives no_new_privs', () => {
  const deb = '/tmp/napture-0.22.8-amd64-linux.deb';
  const aptGet = '/usr/bin/apt-get';
  const env = '/usr/bin/env';

  test('asks systemd to run the install when pkexec cannot elevate', () => {
    const plan = buildLinuxFallbackPlan('deb', deb, {
      pid: 4242,
      resolve: resolver({ 'apt-get': aptGet, env, 'systemd-run': '/usr/bin/systemd-run' })
    });

    expect(plan.command).toBe('/usr/bin/systemd-run');
    expect(plan.elevation).toBe('systemd-run');
    expect(plan.manager).toBe('apt-get');
    expect(plan.args).toEqual([
      '--system', '--pipe', '--wait', '--collect', '--quiet',
      '--unit=napture-update-4242',
      env, 'DEBIAN_FRONTEND=noninteractive', aptGet,
      'install', '-y', '-o', 'Dpkg::Options::=--force-confold', deb
    ]);
  });

  test('no shell is involved, so a path with spaces stays one argument', () => {
    const plan = buildLinuxFallbackPlan('rpm', "/tmp/it's here.rpm", {
      pid: 7,
      resolve: resolver({ dnf: '/usr/bin/dnf', 'systemd-run': '/usr/bin/systemd-run' })
    });

    expect(plan.args.slice(-3)).toEqual(['install', '-y', "/tmp/it's here.rpm"]);
    expect(plan.args).not.toContain('-c');
  });

  test('gives the exact manual command when systemd-run is unavailable too', () => {
    const plan = buildLinuxFallbackPlan('deb', deb, {
      resolve: resolver({ 'apt-get': aptGet, env })
    });

    expect(plan.error).toContain('sudo');
    expect(plan.error).toContain(deb);
    expect(plan.manualCommand).toMatch(/^sudo '\/usr\/bin\/env' 'DEBIAN_FRONTEND=noninteractive' '\/usr\/bin\/apt-get' 'install'/);
  });

  test('the package manager command is built once and reused for elevation', () => {
    const base = buildLinuxPackageCommand('deb', deb, {
      resolve: resolver({ 'apt-get': aptGet, env })
    });

    expect(base.command).toBe(env);
    expect(base.args).toEqual([
      'DEBIAN_FRONTEND=noninteractive', aptGet,
      'install', '-y', '-o', 'Dpkg::Options::=--force-confold', deb
    ]);
    expect(base.manager).toBe('apt-get');
    expect(buildLinuxPackageCommand('deb', deb, { resolve: () => null }).error).toContain('No package manager');
  });

  test('the main process retries without pkexec when the kernel blocked it', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '../../napture/main.js'), 'utf8')
      + fs.readFileSync(path.join(__dirname, '../../napture/main/updater.js'), 'utf8');
    const start = mainSource.indexOf('async function installLinuxPackage(');
    const end = mainSource.indexOf('\n// macOS cannot replace', start);
    expect(start).toBeGreaterThan(-1);
    const body = mainSource.slice(start, end);

    expect(body).toContain('pkexecFailedBecauseBlocked(result.output)');
    expect(body).toContain('buildLinuxFallbackPlan(installKind, filePath, planOptions)');
    expect(body).toContain("process.geteuid() === 0");
    // Even when the fallback cannot run, the dialog still gets the command.
    expect(body).toContain('error.manualCommand = fallback.manualCommand');
    // The retry has to happen before the install is reported as failed.
    expect(body.indexOf('buildLinuxFallbackPlan(')).toBeLessThan(body.indexOf('formatLinuxInstallFailure('));
  });

  test('the failure message puts the exact sudo command on its own line', () => {
    const command = "sudo '/usr/bin/env' 'DEBIAN_FRONTEND=noninteractive' '/usr/bin/apt-get' 'install' '-y' '/tmp/napture.deb'";
    const message = formatLinuxInstallFailure('pkexec must be setuid root', command);

    expect(message).toContain('Napture could not install the update automatically');
    expect(message).toContain('pkexec must be setuid root');
    expect(message).toContain('Run this command in a terminal');
    expect(message.split('\n').map((line) => line.trim())).toContain(command);
  });

  test('the failure message stays useful without a command or detail', () => {
    expect(formatLinuxInstallFailure('', '')).toBe('Napture could not install the update automatically.');
  });

  test('the main process offers the manual command in a copyable dialog', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '../../napture/main.js'), 'utf8')
      + fs.readFileSync(path.join(__dirname, '../../napture/main/updater.js'), 'utf8');
    const start = mainSource.indexOf('async function showManualInstallDialog(');
    const end = mainSource.indexOf('\n// deb/rpm upgrades', start);
    expect(start).toBeGreaterThan(-1);
    const body = mainSource.slice(start, end);

    expect(body).toContain('err.manualCommand');
    expect(body).toContain("buttons: [t('copy_command'), t('close')]");
    expect(body).toContain('clipboard.writeText(manualCommand)');
    expect(mainSource).toContain('await showManualInstallDialog(err)');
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
    // The quarantine flag is left in place; the update was already verified, so
    // Gatekeeper must still get to judge the new bundle.
    expect(script).not.toContain("com.apple.quarantine");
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
  test('waits a bounded time for Napture to exit before installing', () => {
    const script = buildWindowsInstallerScript();

    expect(script).toContain('%NAPTURE_UPDATE_PID%');
    // A process that will not exit must not block the update forever.
    expect(script).toMatch(/WaitForExit\(\d+\)/);
    expect(script.indexOf('WaitForExit('))
      .toBeLessThan(script.indexOf('/S --updated --force-run'));
  });

  test('runs one silent update that relaunches the app in its own folder', () => {
    const script = buildWindowsInstallerScript();
    const lines = script.split('\r\n');
    const installLine = lines.find((line) => line.includes('/S --updated --force-run'));

    expect(installLine).toBeDefined();
    // /D= is unquoted and last: NSIS reads the rest of the line as the folder.
    expect(installLine.trim()).toMatch(/"%INSTALLER%" \/S --updated --force-run \/D=%NAPTURE_UPDATE_INSTALL_DIR%$/);
    // The installer runs to completion here so its exit code is known.
    expect(installLine.trim().startsWith('start ')).toBe(false);
  });

  test('reopens the installed copy only when the update did not happen', () => {
    const script = buildWindowsInstallerScript();
    const reopenAt = script.indexOf(':napture_reopen');

    // --force-run is the single launch of a successful update.
    expect(reopenAt).toBeGreaterThan(script.indexOf('--force-run'));
    expect(script.slice(reopenAt)).toContain('start "" "%TARGET%"');
    // Reached when the package is gone, the install failed, or the new app never
    // came up after the installer reported success.
    expect(script).toContain('if not exist "%INSTALLER%" goto napture_reopen');
    expect(script).toContain('if not "%ERRORLEVEL%"=="0" goto napture_reopen');
    expect(script).toContain('if not errorlevel 1 goto napture_done');
  });

  test('only deletes its own batch file', () => {
    const script = buildWindowsInstallerScript();
    const deletes = script.split('\r\n').filter((line) => /\bdel \/[fq]/.test(line));

    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toContain('%~f0');
  });

  test('the main process hands the installer the folder this copy runs from', () => {
    const mainSource = fs.readFileSync(path.join(__dirname, '../../napture/main.js'), 'utf8')
      + fs.readFileSync(path.join(__dirname, '../../napture/main/updater.js'), 'utf8');
    const start = mainSource.indexOf('function installWindowsNsis(');
    const body = mainSource.slice(start, mainSource.indexOf('\nipcMain.handle(', start));

    // Only a real NSIS install has a folder worth keeping.
    expect(body).toContain("detectInstallKind() === 'nsis' ? path.dirname(process.execPath) : ''");
    expect(body).toContain('NAPTURE_UPDATE_INSTALL_DIR: installDir');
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
