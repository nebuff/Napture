// Turns the two values the maintainer types in the manual release workflow
// (a plain version number and a beta toggle) into the package version, the git
// tag, the channel and the prerelease flag.
//
// The typed number is the source of truth; the toggle decides the channel. A
// leading "v" and a typed "-beta" suffix are tolerated and removed, so
// "v0.26.7" and "0.26.7-beta" both mean the same release as "0.26.7".
//
// Pure, so the workflow can be tested without GitHub Actions.

'use strict';

const CORE_VERSION_RE = /^\d+\.\d+\.\d+$/;

class ReleaseInputError extends Error {}

function isBetaValue(value) {
  if (value === true) return true;
  const text = String(value == null ? '' : value).trim().toLowerCase();
  return text === 'true' || text === '1' || text === 'yes';
}

/**
 * normalizeReleaseInput(versionInput, betaInput)
 *
 * Returns { version, core, channel, tag, prerelease }.
 * Throws ReleaseInputError with a sentence the maintainer can act on.
 */
function normalizeReleaseInput(versionInput, betaInput) {
  const raw = String(versionInput == null ? '' : versionInput).trim();
  if (!raw) {
    throw new ReleaseInputError('Version is required. Type a version number such as 0.26.7.');
  }

  const withoutV = raw.replace(/^[vV]/, '').trim();
  // A typed beta suffix is tolerated; the toggle decides the channel, so the
  // suffix never adds or removes beta by itself.
  const core = withoutV.replace(/-beta(?:\.[0-9A-Za-z.-]+)?$/i, '').trim();

  if (!CORE_VERSION_RE.test(core)) {
    throw new ReleaseInputError(
      `"${raw}" is not a version number. Use numbers and dots only, for example 0.26.7.`
    );
  }

  const beta = isBetaValue(betaInput);
  const version = beta ? `${core}-beta` : core;
  return {
    version,
    core,
    channel: beta ? 'beta' : 'stable',
    tag: `v${version}`,
    prerelease: beta
  };
}

module.exports = {
  ReleaseInputError,
  normalizeReleaseInput,
  isBetaValue,
  CORE_VERSION_RE
};
