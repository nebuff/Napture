'use strict';

const {
  escapeMarkdown,
  escapeInline,
  escapeTitle,
  singleLine,
  multiline
} = require('../../ReportPage/lib/markdown');

describe('ReportPage markdown escaping', () => {
  test('renders HTML tags as plain text', () => {
    const output = escapeMarkdown('<script>alert("x")</script>');
    expect(output).not.toContain('<');
    expect(output).not.toContain('>');
    expect(output).toContain('&lt;script&gt;');
    expect(output).toContain('alert\\("x"\\)');
  });

  test('escapes markdown punctuation so text cannot change structure', () => {
    const output = escapeMarkdown('**bold** _em_ `code` [link](https://a.b) # heading\n- item | ~');

    expect(output).toContain('\\*\\*bold\\*\\*');
    expect(output).toContain('\\_em\\_');
    expect(output).toContain('\\`code\\`');
    expect(output).toContain('\\[link\\]\\(https://a\\.b\\)');
    expect(output).toContain('\\# heading');
    expect(output).toContain('\\- item');
    expect(output).toContain('\\|');
    expect(output).toContain('\\~');
    expect(output).toContain('\n');
  });

  test('escapes ampersands, backslashes and headings', () => {
    expect(escapeMarkdown('a & b < c > d')).toBe('a &amp; b &lt; c &gt; d');
    expect(escapeMarkdown('C:\\temp')).toBe('C:\\\\temp');
    expect(escapeMarkdown('### Title')).toBe('\\#\\#\\# Title');
  });

  test('neutralises @handles so they cannot ping people', () => {
    expect(escapeMarkdown('@neru says hi')).toBe('&#64;neru says hi');
    expect(escapeMarkdown('mail me at neru@example.com')).toBe('mail me at neru&#64;example\\.com');
  });

  test('keeps newlines, drops control characters and handles empty input', () => {
    expect(escapeMarkdown('one\n\ntwo')).toBe('one\n\ntwo');
    expect(escapeMarkdown('a\u0000b\u0007c\u001bd')).toBe('abcd');
    expect(escapeMarkdown('')).toBe('');
    expect(escapeMarkdown(null)).toBe('');
    expect(escapeMarkdown(undefined)).toBe('');
  });

  test('escapeInline collapses whitespace to one line', () => {
    expect(escapeInline('  a\n\tb   c  ')).toBe('a b c');
    expect(escapeInline('x < y')).toBe('x &lt; y');
    expect(escapeInline(42)).toBe('');
  });

  test('escapeTitle flattens titles and strips control characters', () => {
    expect(escapeTitle('  My\n title\t here  ')).toBe('My title here');
    expect(escapeTitle('bad\u0000 title')).toBe('bad title');
    expect(escapeTitle(undefined)).toBe('');
  });

  test('singleLine and multiline normalise text', () => {
    expect(singleLine('a\r\n\r\nb')).toBe('a b');
    expect(multiline('a\r\nb')).toBe('a\nb');
    expect(multiline('  line  \n\n\n\nline2  ')).toBe('line\n\nline2');
  });
});
