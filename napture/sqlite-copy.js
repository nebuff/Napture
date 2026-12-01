// Browser SQLite databases (Firefox places.sqlite/cookies.sqlite, Chromium
// History/Cookies) run in WAL mode, so the newest pages can still live in the
// -wal file until the database is checkpointed. Copying only the main file can
// produce a copy with no readable tables at all, which an importer then reports
// as "0 items found".
const fs = require('fs');

// Copies a SQLite database together with its write-ahead log so the copy can be
// opened and replayed without touching the files the live browser holds open.
// The -shm index is deliberately not copied: SQLite rebuilds it from the -wal.
function copySqliteWithWal(srcPath, destPath) {
  fs.copyFileSync(srcPath, destPath);

  const walSrc = `${srcPath}-wal`;
  if (fs.existsSync(walSrc)) {
    try {
      fs.copyFileSync(walSrc, `${destPath}-wal`);
    } catch (e) {
      // A partial WAL would be worse than none: drop it so the copy still opens
      // with everything that was already checkpointed into the main file.
      try {
        if (fs.existsSync(`${destPath}-wal`)) fs.unlinkSync(`${destPath}-wal`);
      } catch (cleanupError) {}
    }
  }

  return destPath;
}

// Removes a temporary copy and the journal files SQLite created beside it.
function removeSqliteCopy(destPath) {
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      if (fs.existsSync(destPath + suffix)) fs.unlinkSync(destPath + suffix);
    } catch (e) {}
  }
}

module.exports = {
  copySqliteWithWal,
  removeSqliteCopy
};
