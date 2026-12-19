// One-shot marker written just before an update restarts Napture. The first
// window of the new process consumes it and restores the saved session even if
// the startup preference is "new tab page". Consuming deletes it, so a later
// normal launch follows the preference again and tabs cannot restore twice.

const fs = require('fs');
const path = require('path');

const UPDATE_RESTART_FILE = 'update-restart.json';

function markUpdateRestart(userDataDir, now = Date.now(), targetVersion = null) {
  try {
    const marker = { at: now };
    if (targetVersion) {
      marker.targetVersion = String(targetVersion).replace(/^v/i, '').trim();
    }
    fs.writeFileSync(
      path.join(userDataDir, UPDATE_RESTART_FILE),
      JSON.stringify(marker),
      'utf8'
    );
    return true;
  } catch (e) {
    return false;
  }
}

// Reads the marker without consuming it. getVersion() of the relaunched app is
// compared with targetVersion before stale update files are deleted.
function readUpdateRestart(userDataDir) {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(userDataDir, UPDATE_RESTART_FILE), 'utf8')
    );
    return parsed && typeof parsed === 'object' && Number.isFinite(parsed.at) ? parsed : null;
  } catch (e) {
    return null;
  }
}

function consumeUpdateRestart(userDataDir) {
  const file = path.join(userDataDir, UPDATE_RESTART_FILE);
  let raw;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return false;
  }

  // Remove before parsing: a malformed marker must not force restores forever.
  try { fs.unlinkSync(file); } catch (e) {}
  try {
    const parsed = JSON.parse(raw);
    return Boolean(parsed && Number.isFinite(parsed.at));
  } catch (e) {
    return false;
  }
}

// Removes versioned auto-update downloads left in the OS temp directory. Only
// called on the first launch of an actually updated version, so a partial kept
// for a retry of a cancelled/failed update is never touched.
function cleanupStaleUpdatePartials(tempDir) {
  const prefix = 'napture-update-';
  let removed = 0;
  let entries = [];
  try {
    entries = fs.readdirSync(tempDir);
  } catch (e) {
    return 0;
  }

  for (const name of entries) {
    if (!name.startsWith(prefix)) continue;
    const fullPath = path.join(tempDir, name);
    try {
      const stat = fs.lstatSync(fullPath);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        // Background extraction stages files in a versioned directory. Older
        // builds used one shared "napture-update-files" folder; leave that
        // unknown directory alone, like any other non-versioned entry.
        if (!/^napture-update-.+-files$/.test(name)) continue;
        fs.rmSync(fullPath, { recursive: true, force: true });
        removed += 1;
        continue;
      }
      // Only our regular temp files are safe to delete.
      if (!stat.isFile()) continue;
      fs.unlinkSync(fullPath);
      removed += 1;
    } catch (e) {
      // A file in use or already gone must not affect startup.
    }
  }
  return removed;
}

module.exports = {
  markUpdateRestart,
  readUpdateRestart,
  consumeUpdateRestart,
  cleanupStaleUpdatePartials,
  UPDATE_RESTART_FILE
};
