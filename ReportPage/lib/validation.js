'use strict';

// Validation for everything the browser sends to POST /api/report.
// Returns a normalised report, or a structured error that the server can map
// to a status code. Security reports are never accepted here.

const { multiline, singleLine } = require('./markdown');
const { SECURITY_ADVISORY_URL } = require('./payload');

const LIMITS = {
  titleMin: 4,
  titleMax: 120,
  affectedOtherMin: 2,
  affectedOtherMax: 120,
  detailMin: 3,
  detailMax: 4000,
  featureWantMin: 10,
  featureWhyMin: 5,
  versionMax: 40,
  osMin: 2,
  osMax: 80,
  nameMax: 80,
  contactMax: 160
};

const AFFECTED_VALUES = ['browser', 'website', 'extension', 'other'];
const KIND_VALUES = ['bug', 'feature'];

function fail(code, message, field) {
  const result = { ok: false, code, message };
  if (field) result.field = field;
  return result;
}

// Returns true, false, or null when the value is not a yes/no answer.
function parseSecurityFlag(value) {
  if (value === true || value === 'true' || value === 1 || value === '1') return true;
  if (value === false || value === 'false' || value === 0 || value === '0' || value === '' || value === undefined || value === null) {
    return false;
  }
  return null;
}

function lengthBetween(value, min, max) {
  return value.length >= min && value.length <= max;
}

function validateDetails(kind, raw, fieldPrefix) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return fail(
      'INVALID_DETAILS',
      kind === 'bug'
        ? 'Describe what you did, what you expected and what happened instead.'
        : 'Describe what you want and why.',
      'details'
    );
  }

  if (kind === 'bug') {
    const fields = [
      ['steps', 'What you did', LIMITS.detailMin],
      ['expected', 'What you expected', LIMITS.detailMin],
      ['actual', 'What happened instead', LIMITS.detailMin]
    ];
    const details = {};
    for (const [key, label, min] of fields) {
      const value = multiline(raw[key]);
      if (!lengthBetween(value, min, LIMITS.detailMax)) {
        return fail(
          'INVALID_DETAILS',
          `${label} must be between ${min} and ${LIMITS.detailMax} characters.`,
          `${fieldPrefix}${key}`
        );
      }
      details[key] = value;
    }
    return { ok: true, value: details };
  }

  const want = multiline(raw.want);
  if (!lengthBetween(want, LIMITS.featureWantMin, LIMITS.detailMax)) {
    return fail(
      'INVALID_DETAILS',
      `What you want must be between ${LIMITS.featureWantMin} and ${LIMITS.detailMax} characters.`,
      `${fieldPrefix}want`
    );
  }
  const why = multiline(raw.why);
  if (!lengthBetween(why, LIMITS.featureWhyMin, LIMITS.detailMax)) {
    return fail(
      'INVALID_DETAILS',
      `Why you want it must be between ${LIMITS.featureWhyMin} and ${LIMITS.detailMax} characters.`,
      `${fieldPrefix}why`
    );
  }
  return { ok: true, value: { want, why } };
}

function validateReport(input, options = {}) {
  const securityUrl = options.securityUrl || SECURITY_ADVISORY_URL;

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return fail('INVALID_BODY', 'The report could not be read.');
  }

  // Security reports never go through the public form. Check this first, so
  // no other field can make a security report look valid.
  const isSecurity = parseSecurityFlag(input.isSecurity);
  if (isSecurity === null) {
    return fail('INVALID_SECURITY_ANSWER', 'Choose yes or no for the security question.', 'isSecurity');
  }
  if (isSecurity) {
    return {
      ok: false,
      code: 'SECURITY_REDIRECT',
      message: 'Security issues are handled privately. Do not submit them through this public form.',
      securityUrl
    };
  }

  const affected = typeof input.affected === 'string' ? input.affected.trim() : '';
  if (!AFFECTED_VALUES.includes(affected)) {
    return fail('INVALID_AFFECTED', 'Choose what is affected.', 'affected');
  }

  let affectedOther = '';
  if (affected === 'other') {
    affectedOther = singleLine(input.affectedOther);
    if (!lengthBetween(affectedOther, LIMITS.affectedOtherMin, LIMITS.affectedOtherMax)) {
      return fail(
        'INVALID_AFFECTED_OTHER',
        `Tell us what is affected (${LIMITS.affectedOtherMin} to ${LIMITS.affectedOtherMax} characters).`,
        'affectedOther'
      );
    }
  }

  const kind = typeof input.kind === 'string' ? input.kind.trim() : '';
  if (!KIND_VALUES.includes(kind)) {
    return fail('INVALID_KIND', 'Choose bug or feature idea.', 'kind');
  }

  const title = singleLine(input.title);
  if (!lengthBetween(title, LIMITS.titleMin, LIMITS.titleMax)) {
    return fail(
      'INVALID_TITLE',
      `The title must be between ${LIMITS.titleMin} and ${LIMITS.titleMax} characters.`,
      'title'
    );
  }

  const details = validateDetails(kind, input.details, 'details.');
  if (!details.ok) return details;

  const versionUnsure = input.versionUnsure === true || input.versionUnsure === 'true';
  let version = { unsure: false, value: '' };
  if (versionUnsure) {
    version = { unsure: true, value: '' };
  } else {
    const value = singleLine(input.version);
    if (!lengthBetween(value, 1, LIMITS.versionMax)) {
      return fail(
        'INVALID_VERSION',
        'Enter your Napture version, or choose "I am not sure".',
        'version'
      );
    }
    version = { unsure: false, value };
  }

  const os = singleLine(input.os);
  if (!lengthBetween(os, LIMITS.osMin, LIMITS.osMax)) {
    return fail('INVALID_OS', `Enter your operating system (${LIMITS.osMin} to ${LIMITS.osMax} characters).`, 'os');
  }

  const name = singleLine(input.name);
  if (name.length > LIMITS.nameMax) {
    return fail('INVALID_NAME', `Name or handle must be ${LIMITS.nameMax} characters or fewer.`, 'name');
  }

  const contact = singleLine(input.contact);
  if (contact.length > LIMITS.contactMax) {
    return fail('INVALID_CONTACT', `Contact must be ${LIMITS.contactMax} characters or fewer.`, 'contact');
  }

  return {
    ok: true,
    report: {
      isSecurity: false,
      affected,
      affectedOther,
      kind,
      title,
      details: details.value,
      version,
      os,
      name,
      contact
    }
  };
}

module.exports = {
  LIMITS,
  AFFECTED_VALUES,
  KIND_VALUES,
  parseSecurityFlag,
  validateReport
};
