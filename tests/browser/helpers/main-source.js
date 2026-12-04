// Source-inspection tests assert on the main process wiring. main.js now
// delegates IPC groups to modules under napture/main/, so tests must read the
// whole tree instead of just the composition root.
const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.join(__dirname, '..', '..', '..');
const NAPTURE_ROOT = path.join(REPO_ROOT, 'napture');

function collectJsFiles(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...collectJsFiles(full));
    else if (entry.isFile() && entry.name.endsWith('.js')) files.push(full);
  }
  return files;
}

function readMainSource() {
  const files = [
    path.join(NAPTURE_ROOT, 'main.js'),
    ...collectJsFiles(path.join(NAPTURE_ROOT, 'main'))
  ];
  return files.map((file) => fs.readFileSync(file, 'utf8')).join('\n');
}

module.exports = { readMainSource, REPO_ROOT, NAPTURE_ROOT };
