// Blurred window-material support, per platform.
//
// Windows 11 paints Acrylic behind the window, macOS uses vibrancy, KDE uses
// XWayland plus KWin's blur-behind property, and GNOME needs the Blur My Shell
// extension. Everything else keeps the original opaque background. The caller
// combines this with the enableBlurBackground config and uses
// getWindowMaterialOptions() only when support was detected; a detection failure
// therefore falls back to #171720.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const KDE_DESKTOP = /(^|[^a-z])(kde|plasma)([^a-z]|$)/i;
const GNOME_DESKTOP = /(^|[^a-z])(gnome|unity|ubuntu)([^a-z]|$)/i;
const GNOME_BLUR_EXTENSION = /blur[-_ ]?my[-_ ]?shell|blurmyshell/i;

// Windows 11 reports 10.0.22000 or newer; Acrylic is available from there.
const WINDOWS_11_BUILD = 22000;

function parseWindowsBuild(release) {
  const parts = String(release || '').split('.').map((part) => parseInt(part, 10));
  return Number.isFinite(parts[2]) ? parts[2] : 0;
}

function readDesktop(env) {
  return [env.XDG_CURRENT_DESKTOP, env.DESKTOP_SESSION, env.GDMSESSION]
    .filter(Boolean)
    .join(' ');
}

function isWaylandSession(env) {
  return Boolean(env.WAYLAND_DISPLAY) || String(env.XDG_SESSION_TYPE || '').toLowerCase() === 'wayland';
}

function hasInstalledGnomeBlurExtension({ env, homeDir, readdir }) {
  const directories = [];
  if (env.GNOME_SHELL_EXTENSIONS_DIR) directories.push(env.GNOME_SHELL_EXTENSIONS_DIR);
  directories.push(path.join(homeDir, '.local', 'share', 'gnome-shell', 'extensions'));
  directories.push('/usr/share/gnome-shell/extensions');

  return directories.some((directory) => {
    try {
      return readdir(directory).some((entry) => GNOME_BLUR_EXTENSION.test(String(entry)));
    } catch (e) {
      return false;
    }
  });
}

function hasGnomeBlurExtension({ env, homeDir, readdir, run }) {
  // Ask GNOME which extensions are enabled when the command is available, so an
  // installed-but-disabled Blur My Shell does not leave the window transparent.
  if (typeof run === 'function') {
    try {
      const enabled = run('gnome-extensions', ['list', '--enabled']);
      if (enabled !== undefined && enabled !== null) {
        return GNOME_BLUR_EXTENSION.test(String(enabled));
      }
    } catch (e) {
      // No session bus or no gnome-extensions: fall back to the install paths.
    }
  }
  return hasInstalledGnomeBlurExtension({ env, homeDir, readdir });
}

function hasAnyFile(fileExists, candidates) {
  return candidates.some((candidate) => {
    try {
      return fileExists(candidate);
    } catch (e) {
      return false;
    }
  });
}

function hasKdeBlurEffect(run) {
  if (typeof run !== 'function') return true;
  const attempts = [
    ['gdbus', ['call', '--session', '--dest', 'org.kde.KWin', '--object-path', '/KWin', '--method', 'org.kde.KWin.supportInformation']],
    ['qdbus6', ['org.kde.KWin', '/KWin', 'supportInformation']],
    ['qdbus', ['org.kde.KWin', '/KWin', 'supportInformation']]
  ];
  for (const [command, args] of attempts) {
    try {
      const output = run(command, args, { timeout: 1000, encoding: 'utf8' });
      if (output === undefined || output === null) continue;
            // gdbus returns the support text as one quoted string with literal \n
      // escapes, while qdbus prints real newlines. Normalise both.
      const text = String(output).replace(/\\n/g, '\n');
      const activeIndex = text.indexOf('Currently Active Effects:');
      if (activeIndex !== -1) {
        const section = text.slice(activeIndex).split('Effect Settings:')[0];
        return /^\s*blur\s*$/im.test(section);
      }
      if (/Loaded Effects:[\s\S]*?^\s*blur\s*$/im.test(text)) return true;
      return false;
    } catch (e) {
      // No D-Bus tool or no session bus: assume the compositor can blur.
    }
  }
  return true;
}

/**
 * Decide whether the current machine can paint a blurred material behind the
 * window. `options` is injectable so the decision is unit-testable.
 */
function detectWindowMaterial(options = {}) {
  const platform = options.platform || process.platform;
  const env = options.env || process.env;
  const release = options.release || os.release();

  if (platform === 'win32') {
    if (parseWindowsBuild(release) >= WINDOWS_11_BUILD) {
      return { enabled: true, platform, mode: 'acrylic', reason: 'windows-11' };
    }
    return { enabled: false, platform, mode: 'solid', reason: 'windows-before-11' };
  }

  if (platform === 'darwin') {
    return { enabled: true, platform, mode: 'vibrancy', reason: 'macos-vibrancy' };
  }

  if (platform === 'linux') {
    if (!env.DISPLAY && !env.WAYLAND_DISPLAY) {
      return { enabled: false, platform, mode: 'solid', reason: 'no-display' };
    }

    const desktop = readDesktop(env);
    const isKde = KDE_DESKTOP.test(desktop);
    const isGnome = GNOME_DESKTOP.test(desktop);
    const fileExists = options.fileExists || fs.existsSync;

    if (isKde) {
      // KWin 6.7 removed blur window rules and Chromium does not request the
      // new ext-background-effect protocol. The one path that still works for
      // Electron is an XWayland window with KWin's blur-behind property.
      const hasXprop = hasAnyFile(fileExists, [
        '/usr/bin/xprop',
        '/bin/xprop',
        '/usr/local/bin/xprop'
      ]);
      if (!hasXprop) {
        return { enabled: false, platform, mode: 'solid', reason: 'kde-no-blur-tool' };
      }
      if (isWaylandSession(env) && !env.DISPLAY) {
        return { enabled: false, platform, mode: 'solid', reason: 'kde-wayland-no-xwayland' };
      }
      const run = options.execFileSync || execFileSync;
      if (!hasKdeBlurEffect(run)) {
        return { enabled: false, platform, mode: 'solid', reason: 'kde-blur-effect-off' };
      }
      return {
        enabled: true,
        platform,
        mode: 'kwin',
        reason: isWaylandSession(env) ? 'kde-kwin-xwayland' : 'kde-kwin-x11'
      };
    }

    if (isGnome) {
      const readdir = options.readdir || fs.readdirSync;
      const homeDir = options.homeDir || os.homedir();
      const run = options.execFileSync || execFileSync;
      if (hasGnomeBlurExtension({ env, homeDir, readdir, run })) {
        return { enabled: true, platform, mode: 'gnome-blur-shell', reason: 'gnome-blur-shell' };
      }
      return { enabled: false, platform, mode: 'solid', reason: 'gnome-without-blur-shell' };
    }

    return { enabled: false, platform, mode: 'solid', reason: 'unsupported-desktop' };
  }

  return { enabled: false, platform, mode: 'solid', reason: 'unsupported-platform' };
}

/** BrowserWindow options for a support decision. */
function getWindowMaterialOptions(support) {
  if (!support || support.enabled !== true) {
    return { backgroundColor: '#171720' };
  }

  switch (support.mode) {
    case 'acrylic':
      return { backgroundColor: '#00000000', backgroundMaterial: 'acrylic' };
    case 'vibrancy':
      return {
        backgroundColor: '#00000000',
        transparent: true,
        vibrancy: 'under-window',
        visualEffectState: 'active'
      };
    case 'kwin':
    case 'gnome-blur-shell':
      return { backgroundColor: '#00000000', transparent: true };
    default:
      return { backgroundColor: '#171720' };
  }
}

/**
 * macOS vibrancy follows the system appearance, so a Mac in Light Mode paints
 * a pale material behind the window instead of the dark glass Dark Mode shows.
 * Force the native appearance dark while vibrancy is active so both system
 * modes render the same material.
 */
function getWindowMaterialThemeSource(support) {
  return support && support.enabled === true && support.mode === 'vibrancy' ? 'dark' : 'system';
}

/** KWin's blur-behind property only exists on X11/XWayland windows. */
function shouldAttemptX11Blur(support, env = process.env) {
  if (!support || support.enabled !== true || support.mode !== 'kwin') return false;
  if (env.NAPTURE_OZONE_PLATFORM) return env.NAPTURE_OZONE_PLATFORM === 'x11';
  return !isWaylandSession(env);
}

module.exports = {
  detectWindowMaterial,
  getWindowMaterialOptions,
  getWindowMaterialThemeSource,
  shouldAttemptX11Blur,
  parseWindowsBuild,
  WINDOWS_11_BUILD
};
