'use strict';

// Validation for everything the browser sends to POST /api/report.
// Returns a normalised report, or a structured error that the server can map
// to a status code. Security reports are never accepted here.

const { multiline, singleLine, sanitizeFilename } = require('./markdown');
const { SECURITY_ADVISORY_URL } = require('./payload');

const MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;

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
  contactMax: 160,
  screenshotMaxBytes: MAX_SCREENSHOT_BYTES
};

const AFFECTED_VALUES = ['browser', 'website', 'extension', 'other'];
const KIND_VALUES = ['bug', 'feature'];

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);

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

function detectImageType(bytes) {
  if (bytes.length >= PNG_SIGNATURE.length && bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    return { contentType: 'image/png', extension: 'png' };
  }
  if (bytes.length >= JPEG_SIGNATURE.length && bytes.subarray(0, JPEG_SIGNATURE.length).equals(JPEG_SIGNATURE)) {
    return { contentType: 'image/jpeg', extension: 'jpg' };
  }
  return null;
}

// Linear scan instead of one big regex: a long RegExp.test on multi-megabyte
// input can overflow the stack in some JavaScript runtimes.
function isBase64Text(text) {
  const firstPad = text.indexOf('=');
  const bodyEnd = firstPad === -1 ? text.length : firstPad;
  if (text.length - bodyEnd > 2) return false;
  for (let i = bodyEnd; i < text.length; i += 1) {
    if (text.charCodeAt(i) !== 61) return false;
  }
  for (let i = 0; i < bodyEnd; i += 1) {
    const code = text.charCodeAt(i);
    const isAlpha = (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
    const isDigit = code >= 48 && code <= 57;
    const isSymbol = code === 43 || code === 47;
    if (!isAlpha && !isDigit && !isSymbol) return false;
  }
  return true;
}

function decodeScreenshotBase64(input) {
  if (typeof input !== 'string') return { ok: false, reason: 'invalid' };
  let text = input.trim();
  const dataUrl = /^data:([^;,]*)(;base64)?,/i.exec(text);
  if (dataUrl) {
    if (!dataUrl[2]) return { ok: false, reason: 'invalid' };
    text = text.slice(dataUrl[0].length);
  }
  text = text.replace(/\s+/g, '');
  if (!text || text.length % 4 !== 0 || !isBase64Text(text)) {
    return { ok: false, reason: 'invalid' };
  }
  // Reject oversized input before allocating the decoded buffer.
  const maxEncodedLength = Math.ceil(MAX_SCREENSHOT_BYTES / 3) * 4 + 4;
  if (text.length > maxEncodedLength) return { ok: false, reason: 'too_large' };
  const bytes = Buffer.from(text, 'base64');
  if (bytes.length === 0) return { ok: false, reason: 'empty' };
  if (bytes.length > MAX_SCREENSHOT_BYTES) return { ok: false, reason: 'too_large' };
  return { ok: true, bytes };
}

function normalizeScreenshot(screenshot) {
  if (screenshot === undefined || screenshot === null) return { ok: true, value: null };
  if (typeof screenshot !== 'object' || Array.isArray(screenshot)) {
    return fail('INVALID_SCREENSHOT', 'The screenshot could not be read. Use a PNG or JPG image.', 'screenshot');
  }

  const decoded = decodeScreenshotBase64(screenshot.dataBase64);
  if (!decoded.ok) {
    if (decoded.reason === 'too_large') {
      return fail('INVALID_SCREENSHOT', 'The screenshot must be 5 MB or smaller.', 'screenshot');
    }
    return fail('INVALID_SCREENSHOT', 'The screenshot could not be read. Use a PNG or JPG image.', 'screenshot');
  }

  // Check the real file type from the bytes, never the declared name or type.
  const detected = detectImageType(decoded.bytes);
  if (!detected) {
    return fail('INVALID_SCREENSHOT', 'Only PNG and JPG images are accepted.', 'screenshot');
  }

  return {
    ok: true,
    value: {
      bytes: decoded.bytes,
      contentType: detected.contentType,
      extension: detected.extension,
      name: sanitizeFilename(screenshot.name, detected.extension),
      size: decoded.bytes.length
    }
  };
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

  const screenshot = normalizeScreenshot(input.screenshot);
  if (!screenshot.ok) return screenshot;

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
      contact,
      screenshot: screenshot.value
    }
  };
}

module.exports = {
  LIMITS,
  MAX_SCREENSHOT_BYTES,
  AFFECTED_VALUES,
  KIND_VALUES,
  parseSecurityFlag,
  detectImageType,
  decodeScreenshotBase64,
  validateReport
};
