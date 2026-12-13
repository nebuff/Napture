// The updater writes its helper script and log into one private folder per run.
// These cases cover the folder name, the file rights, the exclusive create and
// the cleanup that runs after a good and a failed run.
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  FOLDER_PREFIX,
  createUpdaterWorkFolder,
  writeUpdaterScript,
  removeUpdaterWorkFolder,
  addRunFolderCleanup,
  removeLegacyUpdaterLog
} = require('../../napture/updater-workdir');

const posix = process.platform !== 'win32';

function mode(filePath) {
  return fs.statSync(filePath).mode & 0o777;
}

describe('updater work folder', () => {
  let base;

  beforeEach(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-workdir-test-'));
  });

  afterEach(() => {
    fs.rmSync(base, { recursive: true, force: true });
  });

  it('makes a different random folder for every run', () => {
    const first = createUpdaterWorkFolder(base);
    const second = createUpdaterWorkFolder(base);

    expect(path.basename(first).startsWith(FOLDER_PREFIX)).toBe(true);
    expect(path.basename(second).startsWith(FOLDER_PREFIX)).toBe(true);
    expect(first).not.toBe(second);
    expect(path.basename(first)).not.toBe(`${FOLDER_PREFIX}appimage`);
    expect(fs.existsSync(first)).toBe(true);
    expect(fs.existsSync(second)).toBe(true);
  });

  it('keeps the folder and the script owner-only', () => {
    if (!posix) return;

    const folder = createUpdaterWorkFolder(base);
    const script = writeUpdaterScript(folder, 'napture-appimage-update.sh', '#!/bin/bash\n');

    expect(mode(folder)).toBe(0o700);
    expect(mode(script)).toBe(0o600);
  });

  it('gives an executable script owner-only rights with the execute bit', () => {
    if (!posix) return;

    const folder = createUpdaterWorkFolder(base);
    const script = writeUpdaterScript(folder, 'updater.sh', '#!/bin/bash\n', { executable: true });

    expect(mode(script)).toBe(0o700);
  });

  it('never reuses an existing file in the folder', () => {
    const folder = createUpdaterWorkFolder(base);
    writeUpdaterScript(folder, 'updater.sh', 'first');

    expect(() => writeUpdaterScript(folder, 'updater.sh', 'second')).toThrow(/EEXIST/);
    expect(fs.readFileSync(path.join(folder, 'updater.sh'), 'utf8')).toBe('first');
  });

  it('removes the folder and its files after a successful run', () => {
    const folder = createUpdaterWorkFolder(base);
    writeUpdaterScript(folder, 'updater.sh', '#!/bin/bash\n');
    writeUpdaterScript(folder, 'napture-updater.log', 'ok');

    expect(removeUpdaterWorkFolder(folder)).toBe(true);
    expect(fs.existsSync(folder)).toBe(false);
  });

  it('removes the folder when the run fails', () => {
    const folder = createUpdaterWorkFolder(base);
    let threw = false;

    try {
      writeUpdaterScript(folder, 'updater.sh', '#!/bin/bash\n');
      throw new Error('install failed');
    } catch (e) {
      threw = true;
      removeUpdaterWorkFolder(folder);
    }

    expect(threw).toBe(true);
    expect(fs.existsSync(folder)).toBe(false);
  });

  it('tolerates a missing folder and a second removal', () => {
    const folder = createUpdaterWorkFolder(base);

    expect(removeUpdaterWorkFolder(folder)).toBe(true);
    expect(removeUpdaterWorkFolder(folder)).toBe(true);
    expect(removeUpdaterWorkFolder('')).toBe(false);
    expect(removeUpdaterWorkFolder(null)).toBe(false);
  });

  it('adds folder cleanup to a generated batch helper', () => {
    const script = addRunFolderCleanup('@echo off\r\n(goto) 2>nul & del /f /q "%~f0"\r\n');

    expect(script).toContain('del /f /q "%~f0"');
    expect(script).toContain('rmdir /s /q "%~dp0"');
    expect(addRunFolderCleanup('no self-delete line')).toBe('no self-delete line');
  });

  it('deletes a legacy fixed-path log when one is there', () => {
    const legacy = path.join(base, 'napture-updater.log');
    fs.writeFileSync(legacy, 'old log');

    removeLegacyUpdaterLog([legacy, path.join(base, 'not-there.log'), '']);

    expect(fs.existsSync(legacy)).toBe(false);
  });
});
