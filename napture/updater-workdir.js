// Private working folders for updater helper scripts.
//
// Each update run gets one folder from fs.mkdtemp: the name is random, so a
// second run never reuses the first one's files. The folder is created with
// mode 0o700 and each script with 0o600 (0o700 when the script is executed
// directly), which keeps other local users out on the platforms that honour
// POSIX modes. On Windows the folder inherits the owner-only access of the
// parent directory.
const fs = require('fs');
const path = require('path');

const FOLDER_PREFIX = 'napture-updater-';
const FOLDER_MODE = 0o700;

function createUpdaterWorkFolder(baseDir) {
  if (!baseDir) throw new Error('The updater needs a base directory for its work folder.');
  const folder = fs.mkdtempSync(path.join(baseDir, FOLDER_PREFIX));
  try { fs.chmodSync(folder, FOLDER_MODE); } catch (e) {}
  return folder;
}

/**
 * Writes one helper file inside the run folder. The exclusive flag means an
 * existing file is never overwritten, even if its name were reused.
 */
function writeUpdaterScript(folder, name, contents, options = {}) {
  const filePath = path.join(folder, name);
  const mode = options.executable === true ? 0o700 : 0o600;
  fs.writeFileSync(filePath, contents, { encoding: 'utf8', mode, flag: 'wx' });
  try { fs.chmodSync(filePath, mode); } catch (e) {}
  return filePath;
}

/**
 * Removes the run folder and everything in it. Safe to call twice, and safe on
 * a folder that a helper script already deleted.
 */
function removeUpdaterWorkFolder(folder) {
  if (!folder) return false;
  try {
    fs.rmSync(folder, { recursive: true, force: true });
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * Adds the run-folder cleanup to a generated Windows batch helper. The batch
 * file releases its own handle and deletes itself first, then removes the
 * folder it ran from, so no helper file stays behind.
 */
function addRunFolderCleanup(script) {
  const selfDelete = '(goto) 2>nul & del /f /q "%~f0"';
  if (typeof script !== 'string' || !script.includes(selfDelete)) return script;
  return script.replace(selfDelete, `${selfDelete} & rmdir /s /q "%~dp0"`);
}

/**
 * Earlier builds wrote one log at a fixed path in the temp folder. Remove any
 * copy left by those builds so it does not stay behind.
 */
function removeLegacyUpdaterLog(paths) {
  for (const filePath of paths || []) {
    if (!filePath) continue;
    try { fs.unlinkSync(filePath); } catch (e) {}
  }
}

module.exports = {
  FOLDER_PREFIX,
  createUpdaterWorkFolder,
  writeUpdaterScript,
  removeUpdaterWorkFolder,
  addRunFolderCleanup,
  removeLegacyUpdaterLog
};
