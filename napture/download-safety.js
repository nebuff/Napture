// Download danger checks.
// A downloaded file is risky when its path carries an executable, installer,
// script or archive extension, or when its derived type is an executable type.
// A risky file opens only after the user confirms a warning dialog. Every
// other file keeps opening on one click, as before.

const EXECUTABLE_EXTENSIONS = new Set([
  'exe', 'com', 'scr', 'pif', 'dll', 'sys', 'ocx', 'cpl', 'msi', 'msix', 'msixbundle',
  'appx', 'appxbundle', 'appinstaller', 'jar', 'apk', 'app', 'dmg', 'pkg', 'deb', 'rpm',
  'appimage', 'bin', 'run', 'elf', 'lnk', 'url', 'msc', 'chm', 'jnlp'
]);

const SCRIPT_EXTENSIONS = new Set([
  'bat', 'cmd', 'ps1', 'psm1', 'psd1', 'vbs', 'vbe', 'vb', 'vba', 'wsf', 'wsh', 'ws', 'wsc',
  'sct', 'hta', 'js', 'jse', 'mjs', 'cjs', 'sh', 'bash', 'zsh', 'fish', 'command', 'reg',
  'inf', 'desktop', 'scpt'
]);

const ARCHIVE_EXTENSIONS = new Set([
  'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'tbz', 'tbz2', 'xz', 'txz', 'zst',
  'lz', 'lzma', 'cab', 'iso', 'img'
]);

const RISKY_MIME_TYPES = new Set([
  'application/x-msdownload',
  'application/x-msdos-program',
  'application/x-executable',
  'application/vnd.microsoft.portable-executable',
  'application/x-msi',
  'application/x-ms-installer',
  'application/x-msc',
  'application/x-ms-hta',
  'application/x-ms-registry',
  'application/vnd.ms-htmlhelp',
  'application/x-chm',
  'application/x-java-jnlp-file',
  'application/x-vbscript',
  'application/vnd.ms-windows-script',
  'application/x-ms-windows-script',
  'application/x-powershell',
  'application/x-apple-diskimage',
  'application/vnd.android.package-archive',
  'application/java-archive',
  'application/vnd.debian.binary-package',
  'application/x-rpm',
  'application/x-iso9660-image',
  'application/x-sh',
  'application/x-shellscript',
  'application/x-bat',
  'application/x-ms-shortcut',
  'application/zip',
  'application/x-rar-compressed',
  'application/x-7z-compressed',
  'application/x-tar',
  'application/gzip'
]);

// The main process learns the file type from the real path. Callers do not get
// to name the type or the file.
const MIME_BY_EXTENSION = {
  exe: 'application/x-msdownload',
  com: 'application/x-msdos-program',
  scr: 'application/x-msdownload',
  pif: 'application/x-msdownload',
  dll: 'application/x-msdownload',
  sys: 'application/x-msdownload',
  ocx: 'application/x-msdownload',
  cpl: 'application/x-msdownload',
  msi: 'application/x-msi',
  msix: 'application/x-msi',
  msixbundle: 'application/x-msi',
  msc: 'application/x-msc',
  chm: 'application/vnd.ms-htmlhelp',
  jnlp: 'application/x-java-jnlp-file',
  hta: 'application/x-ms-hta',
  reg: 'application/x-ms-registry',
  lnk: 'application/x-ms-shortcut',
  vbs: 'application/x-vbscript',
  vbe: 'application/x-vbscript',
  vb: 'application/x-vbscript',
  vba: 'application/x-vbscript',
  wsf: 'application/vnd.ms-windows-script',
  wsh: 'application/vnd.ms-windows-script',
  ws: 'application/vnd.ms-windows-script',
  wsc: 'application/vnd.ms-windows-script',
  sct: 'application/vnd.ms-windows-script',
  bat: 'application/x-bat',
  cmd: 'application/x-bat',
  ps1: 'application/x-powershell',
  psd1: 'application/x-powershell',
  psm1: 'application/x-powershell',
  jar: 'application/java-archive',
  apk: 'application/vnd.android.package-archive',
  dmg: 'application/x-apple-diskimage',
  deb: 'application/vnd.debian.binary-package',
  rpm: 'application/x-rpm',
  iso: 'application/x-iso9660-image',
  zip: 'application/zip',
  rar: 'application/x-rar-compressed',
  '7z': 'application/x-7z-compressed',
  tar: 'application/x-tar',
  gz: 'application/gzip',
  tgz: 'application/gzip',
  sh: 'application/x-sh',
  bash: 'application/x-shellscript',
  zsh: 'application/x-shellscript',
  fish: 'application/x-shellscript'
};

const CATEGORY_LABELS = {
  executable: 'program',
  installer: 'installer',
  script: 'script',
  archive: 'archive'
};

const INSTALLER_EXTENSIONS = new Set(['msi', 'msix', 'msixbundle', 'appx', 'appxbundle', 'appinstaller', 'apk', 'pkg', 'deb', 'rpm']);

function normalizeName(fileName) {
  return String(fileName || '').trim().toLowerCase().replace(/[.\s]+$/, '');
}

// Windows and macOS ignore trailing dots and spaces, so "report.pdf.exe " must
// still be seen as an executable.
function extensionOf(fileName) {
  const name = normalizeName(fileName);
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return '';
  return name.slice(dot + 1);
}

// Both separators are handled so a stored Windows path is read the same way
// when the check runs on another OS.
function fileNameFromPath(filePath) {
  const parts = String(filePath || '').split(/[\\/]/);
  return parts[parts.length - 1] || '';
}

function mimeTypeFromFileName(fileName) {
  const extension = extensionOf(fileName);
  return MIME_BY_EXTENSION[extension] || '';
}

function classifyDownload(fileName, mimeType) {
  const extension = extensionOf(fileName);
  const mime = String(mimeType || '').toLowerCase().split(';')[0].trim();

  let category = null;
  if (INSTALLER_EXTENSIONS.has(extension)) category = 'installer';
  else if (EXECUTABLE_EXTENSIONS.has(extension)) category = 'executable';
  else if (SCRIPT_EXTENSIONS.has(extension)) category = 'script';
  else if (ARCHIVE_EXTENSIONS.has(extension)) category = 'archive';
  else if (mime && RISKY_MIME_TYPES.has(mime)) category = mime === 'application/zip' || mime.includes('rar') || mime.includes('7z') || mime.includes('tar') || mime.includes('gzip')
    ? 'archive'
    : 'executable';

  return {
    risky: Boolean(category),
    category,
    extension,
    mimeType: mime
  };
}

function warningOptions(fileName, category) {
  const label = CATEGORY_LABELS[category] || 'file';
  const name = String(fileName || 'This file');
  return {
    type: 'warning',
    buttons: ['Open anyway', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
    title: 'Open this file?',
    message: 'This file could be dangerous',
    detail: `"${name}" looks like ${label === 'archive' ? 'an' : 'a'} ${label}. `
      + 'Files like this can run code on your computer. Open it only if you trust the site it came from.'
  };
}

// Opens a downloaded file. The file name and type come from the real path, so
// the page cannot change them. A risky file asks first and stays closed unless
// the user picks "Open anyway"; without a dialog it also stays closed.
async function openDownloadedFileSafely({ filePath, shell, dialog, parent }) {
  const fileName = fileNameFromPath(filePath);
  const mimeType = mimeTypeFromFileName(fileName);
  const info = classifyDownload(fileName, mimeType);
  if (!info.risky) {
    await shell.openPath(filePath);
    return { opened: true, risky: false, cancelled: false };
  }

  if (!dialog || typeof dialog.showMessageBox !== 'function') {
    return { opened: false, risky: true, cancelled: true };
  }

  const options = warningOptions(fileName || filePath, info.category);
  const result = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options);

  if (!result || result.response !== 0) {
    return { opened: false, risky: true, cancelled: true };
  }

  await shell.openPath(filePath);
  return { opened: true, risky: true, cancelled: false };
}

module.exports = {
  classifyDownload,
  extensionOf,
  fileNameFromPath,
  mimeTypeFromFileName,
  openDownloadedFileSafely,
  warningOptions,
  EXECUTABLE_EXTENSIONS,
  SCRIPT_EXTENSIONS,
  ARCHIVE_EXTENSIONS,
  INSTALLER_EXTENSIONS,
  RISKY_MIME_TYPES,
  MIME_BY_EXTENSION
};
