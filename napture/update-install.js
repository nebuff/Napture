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
 * Builds the command that upgrades a deb/rpm install in place. This runs while
 * Napture is still open: Linux package managers replace files atomically, so
 * only the relaunch needs to wait. pkexec shows the desktop's normal polkit
 * password dialog; without it the update cannot be applied automatically.
 */
function buildLinuxPackagePlan(installKind, filePath, options = {}) {
  const resolve = (name) => findExecutable(name, options);
  const pkexec = resolve('pkexec');
  if (!pkexec) {
    return {
      error: `Automatic installation needs polkit (pkexec). Install ${filePath} with your package manager instead.`
    };
  }

  if (installKind === 'deb') {
    const aptGet = resolve('apt-get');
    if (aptGet) {
      const env = resolve('env');
      const args = ['install', '-y', '-o', 'Dpkg::Options::=--force-confold', filePath];
      return {
        command: pkexec,
        args: env
          ? [env, 'DEBIAN_FRONTEND=noninteractive', aptGet, ...args]
          : [aptGet, ...args],
        manager: 'apt-get'
      };
    }
    const dpkg = resolve('dpkg');
    if (dpkg) {
      return { command: pkexec, args: [dpkg, '-i', filePath], manager: 'dpkg' };
    }
  }

  if (installKind === 'rpm') {
    const dnf = resolve('dnf');
    if (dnf) {
      return { command: pkexec, args: [dnf, 'install', '-y', filePath], manager: 'dnf' };
    }
    const zypper = resolve('zypper');
    if (zypper) {
      return {
        command: pkexec,
        args: [zypper, '--non-interactive', 'install', '--allow-unsigned-rpm', filePath],
        manager: 'zypper'
      };
    }
    const rpm = resolve('rpm');
    if (rpm) {
      return { command: pkexec, args: [rpm, '-U', '--replacepkgs', filePath], manager: 'rpm' };
    }
  }

  return { error: `No package manager was found to install ${filePath}.` };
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

xattr -dr com.apple.quarantine "$TARGET" >/dev/null 2>&1 || true
open -n "$TARGET"
rm -f "$DMG" "$0"
`;
}

/**
 * NSIS updates check whether the app is running, so a detached cmd helper waits
 * for this PID, then runs the installer silently. `--force-run` is what makes a
 * silent electron-builder install start the new app; it is the only launch, so
 * tabs are restored once rather than twice.
 */
function buildWindowsInstallerScript() {
  return [
    '@echo off',
    'setlocal',
    'powershell -NoProfile -WindowStyle Hidden -Command "Wait-Process -Id %NAPTURE_UPDATE_PID% -ErrorAction SilentlyContinue"',
    'start "" "%NAPTURE_UPDATE_INSTALLER%" /S --updated --force-run',
    'del /f /q "%~f0"',
    ''
  ].join('\r\n');
}

module.exports = {
  findExecutable,
  buildLinuxPackagePlan,
  getMacBundlePath,
  buildMacInstallScript,
  buildWindowsInstallerScript,
  shellQuote
};
