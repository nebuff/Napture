// Fetch the media tools Napture ships so YouTube downloads work out of the box
// (issue #36): the standalone yt-dlp binary plus a static FFmpeg build.
//
// Runs from the packaging scripts (`npm run fetch:media-tools`). A missing tool
// is never fatal by default: the app falls back to a tool on PATH and reports a
// clear error instead. Pass --strict to fail the build, or --force to refresh.
const fs = require('fs');
const path = require('path');
const https = require('https');
const zlib = require('zlib');

const BIN_DIR = path.join(__dirname, '..', 'napture', 'bin');
const YT_DLP_BASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
// ffmpeg-static publishes single static binaries (plus .gz duplicates) per
// platform, so no archive extraction is needed.
const FFMPEG_BASE = 'https://github.com/eugeneware/ffmpeg-static/releases/latest/download';
const MAX_REDIRECTS = 5;

function ytDlpAsset(platform = process.platform, arch = process.arch) {
  if (platform === 'win32') return 'yt-dlp.exe';
  if (platform === 'darwin') return 'yt-dlp_macos';
  if (arch === 'arm64') return 'yt-dlp_linux_aarch64';
  if (arch === 'arm') return 'yt-dlp_linux_armv7l';
  return 'yt-dlp_linux';
}

function ffmpegTag(platform = process.platform, arch = process.arch) {
  if (platform === 'win32') return 'win32-x64';
  if (platform === 'darwin') return arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64';
  if (arch === 'arm64') return 'linux-arm64';
  if (arch === 'arm') return 'linux-arm';
  if (arch === 'ia32') return 'linux-ia32';
  return 'linux-x64';
}

function tools(platform = process.platform, arch = process.arch) {
  return [
    {
      name: 'yt-dlp',
      url: `${YT_DLP_BASE}/${ytDlpAsset(platform, arch)}`,
      file: platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp',
      gzipped: false
    },
    {
      name: 'ffmpeg',
      url: `${FFMPEG_BASE}/ffmpeg-${ffmpegTag(platform, arch)}.gz`,
      file: platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg',
      gzipped: true
    }
  ];
}

function downloadBuffer(url, redirectsLeft) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { 'User-Agent': 'napture-build' } }, (response) => {
      const status = response.statusCode || 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        if (redirectsLeft <= 0) {
          reject(new Error('Too many redirects'));
          return;
        }
        const next = new URL(response.headers.location, url).toString();
        downloadBuffer(next, redirectsLeft - 1).then(resolve, reject);
        return;
      }
      if (status !== 200) {
        response.resume();
        reject(new Error(`HTTP ${status}`));
        return;
      }
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve(Buffer.concat(chunks)));
      response.on('error', reject);
    });
    request.on('error', reject);
    request.setTimeout(120000, () => request.destroy(new Error('Timed out')));
  });
}

async function main() {
  const force = process.argv.includes('--force');
  fs.mkdirSync(BIN_DIR, { recursive: true });
  const failures = [];

  for (const tool of tools()) {
    const destination = path.join(BIN_DIR, tool.file);
    try {
      if (!force && fs.statSync(destination).size > 0) {
        console.log(`${tool.name} is already bundled at ${destination}`);
        continue;
      }
    } catch (e) {}

    try {
      const payload = await downloadBuffer(tool.url, MAX_REDIRECTS);
      const bytes = tool.gzipped ? zlib.gunzipSync(payload) : payload;
      fs.writeFileSync(destination, bytes, { mode: 0o755 });
      if (process.platform !== 'win32') fs.chmodSync(destination, 0o755);
      console.log(`Bundled ${tool.name} at ${destination} (${Math.round(bytes.length / 1048576)}MB)`);
    } catch (err) {
      failures.push(`${tool.name} (${err.message})`);
    }
  }

  if (failures.length) throw new Error(failures.join(', '));
}

if (require.main === module) {
  main().catch((err) => {
    const message = `Could not fetch ${err.message}; Napture will fall back to the tools on PATH.`;
    if (process.argv.includes('--strict')) {
      console.error(message);
      process.exit(1);
    }
    console.warn(message);
    process.exit(0);
  });
}

module.exports = { tools, ytDlpAsset, ffmpegTag, BIN_DIR };
