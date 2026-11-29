const { spawnSync, execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const https = require('https');
const semver = require('semver');

const rootDir = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';
const npmBin = isWin ? 'npm.cmd' : 'npm';
const RELEASES_URL = 'https://releases.electronjs.org/releases.json';

function fetchJson(url) {
  return new Promise((resolve) => {
    const req = https.get(url, { timeout: 8000, headers: { 'User-Agent': 'Napture-Engine-Updater/1.0' } }, (res) => {
      if (res.statusCode !== 200) return resolve(null);
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          resolve(null);
        }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

function stripV(value) {
  return String(value || '').replace(/^v/, '');
}

// The releases feed mixes nightlies, alphas, betas and stable builds. Only a
// version without a prerelease suffix belongs to the stable channel, no matter
// where it appears in the feed.
function latestStableRelease(releases) {
  if (!Array.isArray(releases)) return null;
  return releases.reduce((best, release) => {
    const version = stripV(release.version);
    if (!semver.valid(version) || semver.prerelease(version)) return best;
    if (!best || semver.gt(version, best.version)) return { ...release, version };
    return best;
  }, null);
}

// Electron stable can be older than an alpha/beta the project already uses (the
// alpha bundles a newer Chromium). Never move backwards, or the engine version
// the browser reports would regress.
function shouldUpgrade(currentVersion, targetVersion) {
  const current = stripV(currentVersion);
  const target = stripV(targetVersion);
  if (!semver.valid(current) || !semver.valid(target)) return true;
  return semver.lt(current, target);
}

// versions.json is shared by every platform, so the only Chromium version it can
// declare truthfully is the one bundled with the installed Electron release.
async function resolveElectronChromiumVersion(electronVer, releases) {
  if (!electronVer || electronVer === 'latest') return null;
  const list = Array.isArray(releases) ? releases : await fetchJson(RELEASES_URL);
  if (!Array.isArray(list)) return null;

  const target = stripV(electronVer);
  const match = list.find(r => stripV(r.version) === target);
  if (match && match.chrome) {
    console.log(`[Auto-Detect] Electron ${target} bundles Chromium ${stripV(match.chrome)}`);
    return stripV(match.chrome);
  }
  return null;
}

// The binary that is actually installed is the authority on the engine version,
// the same way the running app's UA uses process.versions.chrome.
function detectInstalledChromium(root = rootDir) {
  let electronBinary;
  try {
    electronBinary = require(path.join(root, 'node_modules', 'electron'));
  } catch (err) {
    return null;
  }

  const result = spawnSync(electronBinary, ['-e', 'process.stdout.write(process.versions.chrome)'], {
    encoding: 'utf8',
    timeout: 30000,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
  });
  if (result.error || result.status !== 0) return null;

  const chrome = String(result.stdout || '').trim();
  return /^\d+\.\d+\.\d+\.\d+$/.test(chrome) ? chrome : null;
}

async function resolveTargetElectron({ stable = false } = {}) {
  const releases = await fetchJson(RELEASES_URL);

  if (stable) {
    const release = latestStableRelease(releases);
    if (release) {
      console.log(`[Auto-Detect] Newest stable Electron: ${release.version} (Chromium ${release.chrome})`);
      return { version: release.version, chromium: stripV(release.chrome), releases };
    }
  } else if (Array.isArray(releases) && releases.length > 0) {
    const nonNightly = releases.filter(r => !String(r.version).includes('nightly'));
    if (nonNightly.length > 0) {
      const topRelease = nonNightly[0];
      console.log(`[Auto-Detect] Detected latest upstream Electron release: ${topRelease.version} (Chromium ${topRelease.chrome})`);
      return { version: stripV(topRelease.version), chromium: stripV(topRelease.chrome), releases };
    }
  }

  // npm dist-tags are the fallback when the releases feed is unavailable.
  try {
    if (stable) {
      const latest = execSync(`${npmBin} view electron version`, {
        stdio: ['pipe', 'pipe', 'ignore'],
        encoding: 'utf8',
        cwd: rootDir
      }).trim();
      if (semver.valid(latest)) {
        console.log(`[Auto-Detect] npm reports stable Electron ${latest}.`);
        return { version: latest, chromium: null, releases };
      }
    } else {
      const tagsRaw = execSync(`${npmBin} view electron dist-tags --json`, {
        stdio: ['pipe', 'pipe', 'ignore'],
        encoding: 'utf8',
        cwd: rootDir
      });
      const tags = JSON.parse(tagsRaw);
      if (tags.beta && tags.latest) {
        const betaMajor = parseInt(tags.beta, 10);
        const latestMajor = parseInt(tags.latest, 10);
        return { version: betaMajor > latestMajor ? tags.beta : tags.latest, chromium: null, releases };
      }
      if (tags.latest) {
        return { version: tags.latest, chromium: null, releases };
      }
    }
  } catch (err) {
    console.warn('[!] Notice: Could not query npm dist-tags:', err.message);
  }

  return stable ? null : { version: 'latest', chromium: null, releases };
}

function formatNewebxEngineVersion(chromeVer, fallbackElectronVer = '44.0.0') {
  if (chromeVer && typeof chromeVer === 'string') {
    const parts = chromeVer.trim().split('.');
    if (parts.length >= 4) {
      const major = parts[0];
      const patch = parts[3];
      return `v0.9b${major}${patch}`;
    } else if (parts.length >= 1 && parts[0]) {
      return `v0.9b${parts.join('')}`;
    }
  }
  return `v0.9b${String(fallbackElectronVer).replace(/\./g, '')}`;
}

function writeVersionFiles(root, updates) {
  const versionsPath = path.join(root, 'versions.json');
  let currentVersions = {};
  if (fs.existsSync(versionsPath)) {
    currentVersions = JSON.parse(fs.readFileSync(versionsPath, 'utf8'));
  }

  const merged = { ...currentVersions, ...updates };
  const serialized = JSON.stringify(merged, null, 2);
  fs.writeFileSync(versionsPath, serialized, 'utf8');

  // The packaged app prefers napture/versions.json, so both copies must agree.
  const naptureVersionsPath = path.join(root, 'napture', 'versions.json');
  if (fs.existsSync(path.dirname(naptureVersionsPath))) {
    fs.writeFileSync(naptureVersionsPath, serialized, 'utf8');
  }
  return merged;
}

function readDeclaredElectron(root) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  return stripV(pkg.devDependencies && pkg.devDependencies.electron);
}

function installElectron(root, version) {
  const installArgs = ['install', `electron@${version}`, '--save-dev', '--save-exact', '--no-audit', '--no-fund'];
  const spawnBin = isWin ? 'cmd.exe' : 'npm';
  const spawnArgs = isWin ? ['/c', 'npm', ...installArgs] : installArgs;

  return spawnSync(spawnBin, spawnArgs, { stdio: 'inherit', cwd: root });
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const stable = args.has('--stable');
  const skipNative = args.has('--skip-native');

  console.log('\n========================================');
  console.log('   Napture (NEWEBX) Engine Updater      ');
  console.log('========================================\n');

  const target = await resolveTargetElectron({ stable });
  if (!target) {
    throw new Error('Could not resolve an Electron release.');
  }

  const currentVersion = readDeclaredElectron(rootDir);
  if (stable && !shouldUpgrade(currentVersion, target.version)) {
    console.log(`[OK] Electron ${currentVersion} is already at or ahead of the newest stable release (${target.version}); nothing to update.`);
    return;
  }

  console.log(`\n[1/3] Updating Electron runtime packages (electron@${target.version})...`);
  const result = installElectron(rootDir, target.version);
  if (result.error || result.status !== 0) {
    throw new Error(`Failed to install electron@${target.version} (status ${result.status === null ? 'unknown' : result.status}).`);
  }

  let electronVer = target.version;
  const electronPkgPath = path.join(rootDir, 'node_modules', 'electron', 'package.json');
  if (fs.existsSync(electronPkgPath)) {
    electronVer = JSON.parse(fs.readFileSync(electronPkgPath, 'utf8')).version || electronVer;
  }

  console.log('\n[2/3] Resolving the Chromium bundled with the installed Electron...');
  const chromiumVer = detectInstalledChromium(rootDir) ||
    target.chromium ||
    await resolveElectronChromiumVersion(electronVer, target.releases);
  if (!chromiumVer) {
    throw new Error(`Could not determine the Chromium version bundled with Electron ${electronVer}; versions.json was left unchanged.`);
  }

  console.log('\n[3/3] Updating versions metadata in versions.json...');
  const updated = writeVersionFiles(rootDir, {
    electronVersion: electronVer,
    chromiumVersion: chromiumVer
  });
  console.log(`[OK] Declared Electron ${electronVer} / Chromium ${updated.chromiumVersion} in both versions.json files.`);

  if (!skipNative) {
    console.log('\nSynchronizing Native Chromium CEF Framework distribution...');
    const buildNativeScript = path.join(__dirname, 'build-native-engine.js');
    if (fs.existsSync(buildNativeScript)) {
      const nativeRes = spawnSync(process.execPath, [buildNativeScript], {
        stdio: 'inherit',
        cwd: rootDir
      });
      if (nativeRes.status === 0) {
        console.log('[OK] Native Chromium CEF distribution is synchronized.');
      } else {
        console.warn('[!] Native CEF sync exited with status:', nativeRes.status);
      }
    }
  }

  console.log('\n======================================================');
  console.log(' [OK] NEWEBX & Chromium Framework update complete!   ');
  console.log('======================================================\n');
}

if (require.main === module) {
  main().catch(err => {
    console.error('[X] Engine updater error:', err.message);
    process.exit(1);
  });
}

module.exports = {
  detectInstalledChromium,
  formatNewebxEngineVersion,
  latestStableRelease,
  resolveElectronChromiumVersion,
  resolveTargetElectron,
  shouldUpgrade,
  writeVersionFiles
};
