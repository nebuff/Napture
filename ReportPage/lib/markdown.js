'use strict';

// Helpers that turn untrusted report text into safe Markdown / plain text.
// Every user value in an issue body goes through one of these functions.

const MAX_FILENAME_LENGTH = 80;

// Markdown punctuation that could change the structure or styling of the issue.
const MARKDOWN_SPECIAL = /([\\`*_{}\[\]()#+\-.!|~])/g;

function stripControlChars(text, keepNewlines = false) {
  if (keepNewlines) {
    return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  }
  return text.replace(/[\u0000-\u001F\u007F]/g, '');
}

// One line of plain text: tabs and newlines become spaces, runs of spaces collapse.
function singleLine(value) {
  if (typeof value !== 'string') return '';
  const flattened = value.replace(/[\r\n\t]+/g, ' ');
  return stripControlChars(flattened).replace(/\s{2,}/g, ' ').trim();
}

// Several lines of plain text: keep paragraphs, drop control characters and
// collapse runs of blank lines.
function multiline(value) {
  if (typeof value !== 'string') return '';
  const normalized = value.replace(/\r\n?/g, '\n');
  return stripControlChars(normalized, true)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Escape text so GitHub renders it as plain Markdown text, never as HTML.
function escapeMarkdown(value) {
  if (value === null || value === undefined) return '';
  let text = String(value).replace(/\r\n?/g, '\n');
  text = stripControlChars(text, true);
  // Neutralise raw HTML first, so a tag can never survive as markup.
  text = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // Then escape Markdown punctuation, backslash included.
  text = text.replace(MARKDOWN_SPECIAL, '\\$1');
  // Stop @handles from turning into real GitHub mentions.
  text = text.replace(/@/g, '&#64;');
  return text;
}

function escapeInline(value) {
  return escapeMarkdown(singleLine(value));
}

// Issue titles are plain text on GitHub, so they only need flattening.
function escapeTitle(value) {
  return singleLine(value);
}

// A bare file name for the GitHub upload query. The extension always comes
// from the detected image type, never from the uploaded file name.
function sanitizeFilename(name, extension) {
  const ext = String(extension || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  let base = typeof name === 'string' ? name : '';
  base = base.replace(/\\/g, '/').split('/').pop() || '';
  base = base.replace(/\.[^.]*$/, '');
  base = stripControlChars(base).replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');
  if (!base) base = 'screenshot';
  const room = MAX_FILENAME_LENGTH - ext.length - 1;
  if (base.length > room) {
    base = base.slice(0, room).replace(/[-.]+$/g, '') || 'screenshot';
  }
  return `${base}.${ext}`;
}

module.exports = {
  MAX_FILENAME_LENGTH,
  singleLine,
  multiline,
  escapeMarkdown,
  escapeInline,
  escapeTitle,
  sanitizeFilename
};
