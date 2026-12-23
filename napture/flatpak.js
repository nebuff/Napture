// Flatpak runtime detection and portal helpers.
//
// A Flatpak build is updated by Flatpak, not by the in-app updater. Run-time
// detection uses the FLATPAK_ID environment variable that Flatpak sets for
// every app, or the /.flatpak-info file that exists inside the sandbox.

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');

const FLATPAK_INFO_PATH = '/.flatpak-info';
const FLATPAK_APP_ID = 'xyz.napture.Napture';
const FLATPAK_UPDATES_MESSAGE = 'Napture updates come from Flatpak.';

function isFlatpak(env = process.env, existsSync = (target) => fs.existsSync(target)) {
  const id = env && env.FLATPAK_ID;
  if (typeof id === 'string' && id.trim() !== '') return true;
  try {
    return !!existsSync(FLATPAK_INFO_PATH);
  } catch (e) {
    return false;
  }
}

// Opens a local path through the Flatpak xdg-open helper. That helper is part
// of flatpak-xdg-utils and sends the request to xdg-desktop-portal OpenURI, so
// the app does not need host path access. Electron's shell stays as a fallback
// for builds where the helper is unavailable.
function openPathViaPortal(targetPath, shell, spawnImpl = childProcess.spawn) {
  return new Promise((resolve) => {
    if (!targetPath || typeof targetPath !== 'string') {
      resolve('No path to open');
      return;
    }
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const fallback = () => {
      if (shell && typeof shell.openPath === 'function') {
        Promise.resolve(shell.openPath(targetPath)).then(finish, () => finish('Failed to open'));
      } else {
        finish('Failed to open');
      }
    };
    if (typeof spawnImpl !== 'function') {
      fallback();
      return;
    }
    let child;
    try {
      child = spawnImpl('xdg-open', [targetPath], { stdio: 'ignore' });
    } catch (e) {
      fallback();
      return;
    }
    if (!child || typeof child.on !== 'function') {
      fallback();
      return;
    }
    child.on('error', fallback);
    child.on('exit', (code) => {
      if (code === 0) finish('');
      else fallback();
    });
  });
}

// A Flatpak build does not have access to org.freedesktop.FileManager1, so
// "show in folder" opens the parent folder through the portal instead.
function shellForFlatpak(shell, flatpak = isFlatpak()) {
  if (!flatpak) return shell;
  return {
    openPath: (targetPath) => openPathViaPortal(targetPath, shell),
    openExternal: (url) => (shell && typeof shell.openExternal === 'function'
      ? shell.openExternal(url)
      : Promise.resolve()),
    showItemInFolder: (filePath) => openPathViaPortal(path.dirname(String(filePath || '')), shell)
  };
}

module.exports = {
  FLATPAK_APP_ID,
  FLATPAK_INFO_PATH,
  FLATPAK_UPDATES_MESSAGE,
  isFlatpak,
  openPathViaPortal,
  shellForFlatpak
};
