// One-shot marker written just before an update restarts Napture. The first
// window of the new process consumes it and restores the saved session even if
// the startup preference is "new tab page". Consuming deletes it, so a later
// normal launch follows the preference again and tabs cannot restore twice.

const fs = require('fs');
const path = require('path');

const UPDATE_RESTART_FILE = 'update-restart.json';

function markUpdateRestart(userDataDir, now = Date.now()) {
  try {
    fs.writeFileSync(
      path.join(userDataDir, UPDATE_RESTART_FILE),
      JSON.stringify({ at: now }),
      'utf8'
    );
    return true;
  } catch (e) {
    return false;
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

module.exports = { markUpdateRestart, consumeUpdateRestart, UPDATE_RESTART_FILE };
