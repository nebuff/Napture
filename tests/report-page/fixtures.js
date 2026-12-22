'use strict';

// Shared fixtures for the ReportPage tests.

function validBugReport(overrides = {}) {
  return {
    affected: 'browser',
    isSecurity: false,
    kind: 'bug',
    title: 'Tabs freeze after opening a video',
    details: {
      steps: 'Open a new tab, load a page with a video and press play.',
      expected: 'The video plays normally.',
      actual: 'The tab freezes and Napture must be closed.'
    },
    version: '0.28.0',
    versionUnsure: false,
    os: 'Fedora 45',
    name: 'Neru',
    contact: 'neru@example.com',
    ...overrides
  };
}

function validFeatureReport(overrides = {}) {
  return {
    affected: 'browser',
    isSecurity: false,
    kind: 'feature',
    title: 'Mute the current tab with a shortcut',
    details: {
      want: 'A keyboard shortcut that mutes the current tab.',
      why: 'I join calls all day and need to mute a noisy tab quickly.'
    },
    version: '0.28.0',
    versionUnsure: false,
    os: 'macOS 15',
    ...overrides
  };
}

// A report as validation returns it, for payload and GitHub client tests.
function normalizedBugReport(overrides = {}) {
  return {
    isSecurity: false,
    affected: 'browser',
    affectedOther: '',
    kind: 'bug',
    title: 'Tabs freeze after opening a video',
    details: {
      steps: 'Open a new tab and press play.',
      expected: 'The video plays.',
      actual: 'The tab freezes.'
    },
    version: { unsure: false, value: '0.28.0' },
    os: 'Fedora 45',
    name: '',
    contact: '',
    ...overrides
  };
}

function normalizedFeatureReport(overrides = {}) {
  return {
    ...normalizedBugReport(),
    kind: 'feature',
    title: 'Mute the current tab',
    details: {
      want: 'A mute shortcut for the current tab.',
      why: 'I join calls all day.'
    },
    ...overrides
  };
}

module.exports = {
  validBugReport,
  validFeatureReport,
  normalizedBugReport,
  normalizedFeatureReport
};
