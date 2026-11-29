// Fails packaging when the Electron pin, the lockfile, the installed binary and
// the declared Chromium versions disagree. The dist:* scripts and CI run this,
// so a release can never ship metadata/UA versions for an engine it is not
// actually running.
const fs = require('fs');
const path = require('path');
const { detectInstalledChromium } = require('./update-engine');

const rootDir = path.resolve(__dirname, '..');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function inspectVersions({ packageJson, lock, versions, naptureVersions, installedElectron, chromiumVersion }) {
  const errors = [];
  const declared = packageJson && packageJson.devDependencies && packageJson.devDependencies.electron;

  if (!declared) {
    errors.push('package.json does not declare an Electron version.');
  } else if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(declared)) {
    errors.push(`package.json must pin Electron exactly (found "${declared}"), so every platform builds the same engine.`);
  }

  const lockPackages = (lock && lock.packages) || {};
  const lockedRoot = lockPackages[''] && lockPackages[''].devDependencies && lockPackages[''].devDependencies.electron;
  const lockedVersion = lockPackages['node_modules/electron'] && lockPackages['node_modules/electron'].version;

  if (declared && lockedRoot !== declared) {
    errors.push(`package-lock.json records Electron ${lockedRoot || 'missing'} but package.json pins ${declared}.`);
  }
  if (declared && lockedVersion !== declared) {
    errors.push(`package-lock.json pins Electron ${lockedVersion || 'missing'} but package.json pins ${declared}.`);
  }
  if (!installedElectron) {
    errors.push('Electron is not installed; run npm ci.');
  } else if (declared && installedElectron !== declared) {
    errors.push(`node_modules contains Electron ${installedElectron} but package.json pins ${declared}; run npm ci.`);
  }
  if (!chromiumVersion) {
    errors.push('Could not read the Chromium version from the installed Electron binary; run npm ci.');
  }

  for (const [label, metadata] of [
    ['versions.json', versions],
    ['napture/versions.json', naptureVersions]
  ]) {
    if (!metadata) {
      errors.push(`${label} is missing.`);
      continue;
    }
    if (declared && metadata.electronVersion !== declared) {
      errors.push(`${label} declares Electron ${metadata.electronVersion || 'missing'} but package.json pins ${declared}.`);
    }
    if (chromiumVersion && metadata.chromiumVersion !== chromiumVersion) {
      errors.push(`${label} declares Chromium ${metadata.chromiumVersion || 'missing'} but the installed Electron reports ${chromiumVersion}.`);
    }
  }

  return errors;
}

function verifyEngine(root = rootDir) {
  const installedPath = path.join(root, 'node_modules', 'electron', 'package.json');
  const installedElectron = fs.existsSync(installedPath) ? readJson(installedPath).version : null;
  const versionsPath = path.join(root, 'versions.json');
  const naptureVersionsPath = path.join(root, 'napture', 'versions.json');

  return inspectVersions({
    packageJson: readJson(path.join(root, 'package.json')),
    lock: readJson(path.join(root, 'package-lock.json')),
    versions: fs.existsSync(versionsPath) ? readJson(versionsPath) : null,
    naptureVersions: fs.existsSync(naptureVersionsPath) ? readJson(naptureVersionsPath) : null,
    installedElectron,
    chromiumVersion: installedElectron ? detectInstalledChromium(root) : null
  });
}

function main() {
  const errors = verifyEngine(rootDir);
  if (errors.length > 0) {
    console.error('[X] Engine versions are inconsistent:');
    for (const error of errors) console.error(`  - ${error}`);
    process.exit(1);
  }

  const pkg = readJson(path.join(rootDir, 'package.json'));
  const versions = readJson(path.join(rootDir, 'versions.json'));
  console.log(`[OK] Electron ${pkg.devDependencies.electron} / Chromium ${versions.chromiumVersion} matches the lockfile, installed binary and both versions.json files.`);
}

if (require.main === module) {
  main();
}

module.exports = { inspectVersions, verifyEngine };
