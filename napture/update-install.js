// Platform install plans for the updater. Kept free of Electron so the command
// lines and helper scripts can be tested without a real package manager.

const fs = require('fs');
const path = require('path');

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function findExecutable(name, options = {}) {
  if (typeof options.resolve === 'function') {
    return options.resolve(name) || null;
  }

  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const join = platform === 'win32' ? path.win32.join : path.join;
  const dirs = String(env.PATH || '').split(platform === 'win32' ? ';' : ':');
  const extensions = platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];

  for (const dir of dirs) {
    if (!dir) continue;
    for (const extension of extensions) {
      const candidate = join(dir, name + extension);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch (e) {
        // Not here; keep looking.
      }
    }
  }
  return null;
}

/**
 * Picks the package manager command that upgrades a deb/rpm install in place.
 * The result is the plain, unelevated command; callers add the elevation.
 */
function buildLinuxPackageCommand(installKind, filePath, options = {}) {
  const resolve = (name) => findExecutable(name, options);

  if (installKind === 'deb') {
    const aptGet = resolve('apt-get');
    if (aptGet) {
      const env = resolve('env');
      const args = ['install', '-y', '-o', 'Dpkg::Options::=--force-confold', filePath];
      return env
        ? {
            command: env,
            args: ['DEBIAN_FRONTEND=noninteractive', aptGet, ...args],
            manager: 'apt-get'
          }
        : { command: aptGet, args, manager: 'apt-get' };
    }
    const dpkg = resolve('dpkg');
    if (dpkg) {
      return { command: dpkg, args: ['-i', filePath], manager: 'dpkg' };
    }
  }

  if (installKind === 'rpm') {
    const dnf = resolve('dnf');
    if (dnf) {
      return { command: dnf, args: ['install', '-y', filePath], manager: 'dnf' };
    }
    const zypper = resolve('zypper');
    if (zypper) {
      return {
        command: zypper,
        // No --allow-unsigned-rpm: the rpm must carry a real signature as well
        // as passing Napture's own update signature check.
        args: ['--non-interactive', 'install', filePath],
        manager: 'zypper'
      };
    }
    const rpm = resolve('rpm');
    if (rpm) {
      return { command: rpm, args: ['-U', '--replacepkgs', filePath], manager: 'rpm' };
    }
  }

  return { error: `No package manager was found to install ${filePath}.` };
}

function manualInstallCommand(base) {
  return ['sudo', base.command, ...base.args]
    .map((part, index) => (index === 0 ? part : shellQuote(part)))
    .join(' ');
}

/**
 * The message the app shows when automatic installation still fails. The exact
 * sudo command sits on its own line so it can be selected or copied into a
 * terminal without any surrounding prose.
 */
function formatLinuxInstallFailure(detail, manualCommand) {
  const reason = String(detail || '').replace(/\s+/g, ' ').trim();
  const firstLine = reason
    ? `Napture could not install the update automatically: ${reason}`
    : 'Napture could not install the update automatically.';
  if (!manualCommand) return firstLine;
  return `${firstLine}\n\nRun this command in a terminal, then open Napture again:\n${manualCommand}`;
}

/**
 * Asks the running system manager to start the package manager as root.
 * systemd-run is not setuid: it hands the request to PID 1 over D-Bus, so it
 * still works from a process that may not gain privileges. PID 1 shows the
 * desktop's polkit password dialog and runs the install outside Napture's
 * process tree, where no_new_privs cannot block it.
 */
function buildLinuxSystemdRunPlan(base, options = {}) {
  const systemdRun = findExecutable('systemd-run', options);
  if (!systemdRun) return null;

  const pid = Number(options.pid) || process.pid || 0;
  const unit = `napture-update-${pid}`.replace(/[^A-Za-z0-9_.-]/g, '-');
  return {
    command: systemdRun,
    // --pipe gives us the installer's output for error messages, --wait makes
    // systemd-run return the installer's exit code, --collect removes the
    // transient unit afterwards and --quiet hides systemd's own chatter.
    args: [
      '--system',
      '--pipe',
      '--wait',
      '--collect',
      '--quiet',
      `--unit=${unit}`,
      base.command,
      ...base.args
    ],
    elevation: 'systemd-run'
  };
}

/**
 * Builds the command that upgrades a deb/rpm install in place. This runs while
 * Napture is still open: Linux package managers replace files atomically, so
 * only the relaunch needs to wait. pkexec shows the desktop's normal polkit
 * password dialog; anything else is only used when it cannot work.
 */
function buildLinuxPackagePlan(installKind, filePath, options = {}) {
  const base = buildLinuxPackageCommand(installKind, filePath, options);
  if (base.error) return base;

  const manualCommand = manualInstallCommand(base);

  // Already root (a container, or Napture started with sudo): no elevation.
  if (options.isRoot) {
    return { ...base, elevation: 'none', manualCommand };
  }

  const pkexec = findExecutable('pkexec', options);
  if (pkexec) {
    return {
      command: pkexec,
      args: [base.command, ...base.args],
      manager: base.manager,
      elevation: 'pkexec',
      manualCommand
    };
  }

  const systemd = buildLinuxSystemdRunPlan(base, options);
  if (systemd) {
    return { ...systemd, manager: base.manager, manualCommand };
  }

  return {
    error: `Automatic installation needs polkit (pkexec) or systemd-run. Install ${filePath} with your package manager instead: ${manualCommand}`,
    manualCommand
  };
}

/**
 * Elevation that does not rely on a setuid binary, for when pkexec is present
 * but cannot run: Chromium sets no_new_privs on the app (app.relaunch() does
 * too on Linux) and the kernel then ignores pkexec's setuid bit, so it exits
 * with "pkexec must be setuid root" before any password dialog appears.
 */
function buildLinuxFallbackPlan(installKind, filePath, options = {}) {
  const base = buildLinuxPackageCommand(installKind, filePath, options);
  if (base.error) return base;

  const manualCommand = manualInstallCommand(base);
  const systemd = buildLinuxSystemdRunPlan(base, options);
  if (systemd) {
    return { ...systemd, manager: base.manager, manualCommand };
  }

  return {
    error: `Napture could not gain administrator rights to install ${filePath}. Run this command in a terminal instead: ${manualCommand}`,
    manualCommand
  };
}

// The messages pkexec prints when the kernel refused to make it root. Retrying
// pkexec cannot help here; a canceled password dialog prints a different
// message and must not pop up a second prompt.
const ELEVATION_BLOCKED = /must be setuid root|no new privileges|no_new_privs|not setuid/i;

function pkexecFailedBecauseBlocked(output) {
  return ELEVATION_BLOCKED.test(String(output || ''));
}

// The .app bundle that contains process.execPath. Always POSIX: this runs on
// macOS, and keeping it POSIX also makes the planner testable on other hosts.
function getMacBundlePath(execPath) {
  const bundle = path.posix.resolve(
    path.posix.dirname(path.posix.dirname(path.posix.dirname(execPath)))
  );
  return bundle.endsWith('.app') ? bundle : null;
}

/**
 * macOS cannot replace the running bundle, so a detached helper waits for this
 * process to exit, mounts the dmg, stages the new app, swaps it in (asking for
 * an admin password only when /Applications is not user-writable) and opens it
 * exactly once. A copy running from a mounted dmg is installed to /Applications.
 */
function buildMacInstallScript(options = {}) {
  const { dmgPath, bundlePath, pid } = options;
  if (!bundlePath || !bundlePath.endsWith('.app')) {
    throw new Error('This copy of Napture is not running from an app bundle, so it cannot replace itself.');
  }
  if (!dmgPath) throw new Error('No dmg package to install.');

  // Gatekeeper runs quarantined apps from a temporary AppTranslocation path.
  // Updating that copy would not survive, so install those to /Applications too.
  const installToApplications = bundlePath.startsWith('/Volumes/') || bundlePath.includes('/AppTranslocation/');
  const target = installToApplications
    ? path.posix.join('/Applications', path.posix.basename(bundlePath))
    : bundlePath;

  // The new bundle is always staged in a temp dir: /Applications itself may be
  // root-owned, so it cannot be used as the staging area before authorising.
  const directSwap = [
    'rm -rf "$TARGET.old"',
    'if [ -e "$TARGET" ]; then mv "$TARGET" "$TARGET.old" || exit 1; fi',
    'if ditto "$STAGE" "$TARGET"; then rm -rf "$TARGET.old"; else if [ -e "$TARGET.old" ]; then mv "$TARGET.old" "$TARGET"; fi; exit 1; fi'
  ].join('; ');

  return `#!/bin/bash
DMG=${shellQuote(dmgPath)}
TARGET=${shellQuote(target)}
PID=${Number(pid) || 0}

while kill -0 "$PID" 2>/dev/null; do sleep 0.3; done

MNT="$(mktemp -d "\${TMPDIR:-/tmp}/napture-update.XXXXXX")"
WORK="$(mktemp -d "\${TMPDIR:-/tmp}/napture-install.XXXXXX")"
cleanup() {
  hdiutil detach "$MNT" -force >/dev/null 2>&1 || true
  rmdir "$MNT" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

if ! hdiutil attach "$DMG" -nobrowse -readonly -mountpoint "$MNT" >/dev/null 2>&1; then
  open "$TARGET" >/dev/null 2>&1 || true
  exit 1
fi

SRC=""
for candidate in "$MNT"/*.app "$MNT"/*/*.app; do
  if [ -d "$candidate" ]; then SRC="$candidate"; break; fi
done
STAGE="$WORK/Napture.app"
if [ -z "$SRC" ] || ! ditto "$SRC" "$STAGE" 2>/dev/null; then
  open "$TARGET" >/dev/null 2>&1 || true
  exit 1
fi

INSTALLED=0
if [ -w "$(dirname "$TARGET")" ]; then
  if ( ${directSwap} ); then
    INSTALLED=1
  fi
fi

if [ "$INSTALLED" != "1" ]; then
  ADMIN="$WORK/install-admin.sh"
  {
    echo '#!/bin/bash'
    printf 'TARGET=%q\\n' "$TARGET"
    printf 'STAGE=%q\\n' "$STAGE"
    echo 'rm -rf "$TARGET.old"'
    echo 'if [ -e "$TARGET" ]; then mv "$TARGET" "$TARGET.old" || exit 1; fi'
    echo 'if ditto "$STAGE" "$TARGET"; then rm -rf "$TARGET.old"; else if [ -e "$TARGET.old" ]; then mv "$TARGET.old" "$TARGET"; fi; exit 1; fi'
  } > "$ADMIN"
  chmod +x "$ADMIN"
  if ! osascript -e "do shell script \\"/bin/bash '$ADMIN'\\" with administrator privileges" >/dev/null 2>&1; then
    open "$TARGET" >/dev/null 2>&1 || true
    exit 1
  fi
fi

open -n "$TARGET"
rm -f "$DMG" "$0"
`;
}

/**
 * The NSIS installer replaces files in the installation folder, so a detached
 * cmd helper waits for this PID, then runs the installer silently.
 *
 * `--updated` marks the run as an in-place upgrade (the installer then skips its
 * "Napture is running" prompt and keeps the saved session), and `--force-run`
 * is what makes a silent electron-builder install start the new app again. It is
 * the only launch on success, so tabs are restored once rather than twice.
 *
 * `/D=` has to be the very last argument and cannot be quoted: NSIS reads the
 * rest of the command line as the folder, which is what keeps a silent update in
 * the directory the user picked instead of falling back to the default one. An
 * empty value is ignored by the installer, so the helper is safe to run even
 * when the folder is unknown (a portable copy, for instance).
 *
 * When the install does not happen (elevation declined, package corrupt, files
 * still in use) Napture has already exited, so the helper reopens the installed
 * copy rather than leaving the user without a browser.
 */
function buildWindowsInstallerScript() {
  return [
    '@echo off',
    'setlocal DisableDelayedExpansion',
    'set "INSTALLER=%NAPTURE_UPDATE_INSTALLER%"',
    'set "TARGET=%NAPTURE_UPDATE_TARGET%"',
    '',
    'rem Wait for Napture to exit, but never forever: a process that will not go',
    'rem away must not hang the update. If PowerShell cannot run at all, the',
    'rem installer still closes the old app itself on an --updated run.',
    'powershell -NoProfile -NonInteractive -WindowStyle Hidden -Command "$p = Get-Process -Id %NAPTURE_UPDATE_PID% -ErrorAction SilentlyContinue; if ($p) { try { [void]$p.WaitForExit(20000) } catch {} }"',
    'ping -n 2 127.0.0.1 >nul 2>&1',
    '',
    'if not exist "%INSTALLER%" goto napture_reopen',
    '',
    'rem One relaunch of the new build, and /D= last so the folder is kept.',
    '"%INSTALLER%" /S --updated --force-run /D=%NAPTURE_UPDATE_INSTALL_DIR%',
    'if not "%ERRORLEVEL%"=="0" goto napture_reopen',
    '',
    'rem The installer succeeded: leave quietly once the new Napture is up.',
    'ping -n 3 127.0.0.1 >nul 2>&1',
    'for %%F in ("%TARGET%") do set "EXENAME=%%~nxF"',
    'if not defined EXENAME goto napture_done',
    'tasklist /FI "IMAGENAME eq %EXENAME%" /NH 2>nul | find /I "%EXENAME%" >nul',
    'if not errorlevel 1 goto napture_done',
    '',
    ':napture_reopen',
    'rem Nothing was installed, so reopen the version that is still there.',
    'if exist "%TARGET%" start "" "%TARGET%"',
    '',
    ':napture_done',
    'rem (goto) releases the batch file handle before it deletes itself.',
    '(goto) 2>nul & del /f /q "%~f0"',
    ''
  ].join('\r\n');
}

module.exports = {
  findExecutable,
  buildLinuxPackageCommand,
  buildLinuxPackagePlan,
  buildLinuxFallbackPlan,
  formatLinuxInstallFailure,
  pkexecFailedBecauseBlocked,
  getMacBundlePath,
  buildMacInstallScript,
  buildWindowsInstallerScript,
  shellQuote
};
