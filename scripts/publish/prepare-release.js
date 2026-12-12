#!/usr/bin/env node
'use strict';

// Writes the release version chosen in the manual release workflow into the
// files the build and the publish scripts read, and reports the tag and channel
// to GitHub Actions.
//
//   RELEASE_VERSION=0.26.7 RELEASE_BETA=false node scripts/publish/prepare-release.js
//   RELEASE_VERSION=v0.26.7-beta RELEASE_BETA=true node scripts/publish/prepare-release.js
//
// The scripts after this step (electron-builder, ci-publish.sh) get everything
// from these files, so no version or --beta flag has to be passed by hand.

const fs = require('fs');
const path = require('path');

const { normalizeReleaseInput, ReleaseInputError } = require('./release-inputs');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

function fail(message) {
  const line = 'error: ' + message;
  if (process.env.GITHUB_ACTIONS === 'true') console.error('::error::' + message);
  else console.error(line);
  process.exit(1);
}

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8');
  console.log('  wrote ' + path.relative(REPO_ROOT, file));
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function setOutput(name, value) {
  const file = process.env.GITHUB_OUTPUT;
  if (!file) return;
  fs.appendFileSync(file, `${name}=${value}\n`, 'utf8');
}

let release;
try {
  release = normalizeReleaseInput(process.env.RELEASE_VERSION, process.env.RELEASE_BETA);
} catch (error) {
  if (error instanceof ReleaseInputError) fail(error.message);
  fail(error && error.message ? error.message : String(error));
}

console.log(`Release ${release.version} on the ${release.channel} channel (tag ${release.tag})`);

// package.json drives electron-builder and the built app's version.
const packagePath = path.join(REPO_ROOT, 'package.json');
const pkg = readJson(packagePath);
pkg.version = release.version;
writeJson(packagePath, pkg);

// Keep the lock file's own version fields in step so npm does not see a
// mismatch between package.json and package-lock.json.
const lockPath = path.join(REPO_ROOT, 'package-lock.json');
if (fs.existsSync(lockPath)) {
  const lock = readJson(lockPath);
  lock.version = release.version;
  if (lock.packages && lock.packages['']) lock.packages[''].version = release.version;
  writeJson(lockPath, lock);
}

for (const name of ['versions.json', path.join('napture', 'versions.json')]) {
  const file = path.join(REPO_ROOT, name);
  if (!fs.existsSync(file)) continue;
  const data = readJson(file);
  data.napture = release.version;
  writeJson(file, data);
}

// ci-publish.sh reads the version, channel and tag from this file.
writeJson(path.join(REPO_ROOT, 'scripts', 'publish', 'state.json'), {
  version: release.version,
  channel: release.channel,
  tag: release.tag
});

setOutput('version', release.version);
setOutput('channel', release.channel);
setOutput('tag', release.tag);
setOutput('prerelease', release.prerelease ? 'true' : 'false');
