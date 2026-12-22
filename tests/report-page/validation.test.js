'use strict';

const {
  validateReport,
  LIMITS,
  MAX_SCREENSHOT_BYTES,
  detectImageType
} = require('../../ReportPage/lib/validation');
const {
  PNG_BYTES,
  JPEG_BYTES,
  validBugReport,
  validFeatureReport,
  screenshotPayload
} = require('./fixtures');

describe('ReportPage form validation', () => {
  test('accepts and normalises a complete bug report', () => {
    const result = validateReport(validBugReport({
      title: '  Tabs freeze   after a video  ',
      os: '  Fedora 45  ',
      name: '  Neru  ',
      contact: '  neru@example.com  '
    }));

    expect(result.ok).toBe(true);
    expect(result.report).toMatchObject({
      isSecurity: false,
      affected: 'browser',
      affectedOther: '',
      kind: 'bug',
      title: 'Tabs freeze after a video',
      os: 'Fedora 45',
      name: 'Neru',
      contact: 'neru@example.com',
      version: { unsure: false, value: '0.28.0' },
      screenshot: null
    });
    expect(result.report.details.steps).toContain('Open a new tab');
  });

  test('accepts a feature report with what and why', () => {
    const result = validateReport(validFeatureReport());

    expect(result.ok).toBe(true);
    expect(result.report.kind).toBe('feature');
    expect(result.report.details).toEqual({
      want: 'A keyboard shortcut that mutes the current tab.',
      why: 'I join calls all day and need to mute a noisy tab quickly.'
    });
  });

  test('rejects bodies that are not objects', () => {
    for (const bad of [null, undefined, 'text', 42, [], true]) {
      const result = validateReport(bad);
      expect(result.ok).toBe(false);
      expect(result.code).toBe('INVALID_BODY');
    }
  });

  test('requires a known affected choice and text for "something else"', () => {
    expect(validateReport(validBugReport({ affected: '' })).code).toBe('INVALID_AFFECTED');
    expect(validateReport(validBugReport({ affected: 'printer' })).code).toBe('INVALID_AFFECTED');

    const missingOther = validateReport(validBugReport({ affected: 'other', affectedOther: '' }));
    expect(missingOther.ok).toBe(false);
    expect(missingOther.code).toBe('INVALID_AFFECTED_OTHER');
    expect(missingOther.field).toBe('affectedOther');

    const withOther = validateReport(validBugReport({ affected: 'other', affectedOther: '  the install script  ' }));
    expect(withOther.ok).toBe(true);
    expect(withOther.report.affected).toBe('other');
    expect(withOther.report.affectedOther).toBe('the install script');
  });

  test('requires bug or feature as the kind', () => {
    expect(validateReport(validBugReport({ kind: '' })).code).toBe('INVALID_KIND');
    expect(validateReport(validBugReport({ kind: 'question' })).code).toBe('INVALID_KIND');
  });

  test('rejects empty, too short, too long and multi-line-unsafe titles', () => {
    expect(validateReport(validBugReport({ title: '' })).code).toBe('INVALID_TITLE');
    expect(validateReport(validBugReport({ title: '   ' })).code).toBe('INVALID_TITLE');
    expect(validateReport(validBugReport({ title: 'abc' })).code).toBe('INVALID_TITLE');
    expect(validateReport(validBugReport({ title: 'x'.repeat(LIMITS.titleMax + 1) })).code).toBe('INVALID_TITLE');

    // Newlines are flattened so the issue title stays one line.
    const flattened = validateReport(validBugReport({ title: 'Tabs freeze\nafter a video' }));
    expect(flattened.ok).toBe(true);
    expect(flattened.report.title).toBe('Tabs freeze after a video');
    expect(flattened.report.title).not.toContain('\n');
  });

  test('rejects empty or missing bug detail fields', () => {
    const base = validBugReport();

    const missing = validateReport({ ...base, details: undefined });
    expect(missing.code).toBe('INVALID_DETAILS');
    expect(missing.field).toBe('details');

    for (const key of ['steps', 'expected', 'actual']) {
      const result = validateReport({ ...base, details: { ...base.details, [key]: '   ' } });
      expect(result.ok).toBe(false);
      expect(result.code).toBe('INVALID_DETAILS');
      expect(result.field).toBe(`details.${key}`);
    }

    const tooLong = validateReport({
      ...base,
      details: { ...base.details, steps: 'x'.repeat(LIMITS.detailMax + 1) }
    });
    expect(tooLong.code).toBe('INVALID_DETAILS');
    expect(tooLong.field).toBe('details.steps');
  });

  test('rejects empty feature details', () => {
    const base = validFeatureReport();

    const noWant = validateReport({ ...base, details: { ...base.details, want: '  ' } });
    expect(noWant.code).toBe('INVALID_DETAILS');
    expect(noWant.field).toBe('details.want');

    const noWhy = validateReport({ ...base, details: { ...base.details, why: '' } });
    expect(noWhy.code).toBe('INVALID_DETAILS');
    expect(noWhy.field).toBe('details.why');

    // Bug-shaped details do not pass for a feature report.
    const wrongShape = validateReport({ ...base, details: { steps: 'a', expected: 'b', actual: 'c' } });
    expect(wrongShape.code).toBe('INVALID_DETAILS');
    expect(wrongShape.field).toBe('details.want');
  });

  test('requires a version unless "not sure" is chosen', () => {
    expect(validateReport(validBugReport({ version: '', versionUnsure: false })).code).toBe('INVALID_VERSION');
    expect(validateReport(validBugReport({ version: 'v'.repeat(LIMITS.versionMax + 1) })).code).toBe('INVALID_VERSION');

    const unsure = validateReport(validBugReport({ version: '', versionUnsure: true }));
    expect(unsure.ok).toBe(true);
    expect(unsure.report.version).toEqual({ unsure: true, value: '' });

    const unsureWithText = validateReport(validBugReport({ version: '0.28.0', versionUnsure: true }));
    expect(unsureWithText.ok).toBe(true);
    expect(unsureWithText.report.version.unsure).toBe(true);
  });

  test('requires an operating system and caps optional fields', () => {
    expect(validateReport(validBugReport({ os: '' })).code).toBe('INVALID_OS');
    expect(validateReport(validBugReport({ os: 'x' })).code).toBe('INVALID_OS');
    expect(validateReport(validBugReport({ os: 'x'.repeat(LIMITS.osMax + 1) })).code).toBe('INVALID_OS');

    expect(validateReport(validBugReport({ name: 'n'.repeat(LIMITS.nameMax + 1) })).code).toBe('INVALID_NAME');
    expect(validateReport(validBugReport({ contact: 'c'.repeat(LIMITS.contactMax + 1) })).code).toBe('INVALID_CONTACT');

    const noContact = validateReport(validBugReport({ name: '', contact: '' }));
    expect(noContact.ok).toBe(true);
    expect(noContact.report.name).toBe('');
    expect(noContact.report.contact).toBe('');
  });

  describe('screenshots', () => {
    test('accepts a PNG checked by magic bytes and keeps only the detected type', () => {
      const result = validateReport(validBugReport({
        screenshot: { name: 'shot.PNG', dataBase64: PNG_BYTES.toString('base64') }
      }));

      expect(result.ok).toBe(true);
      expect(result.report.screenshot).toMatchObject({
        contentType: 'image/png',
        extension: 'png',
        name: 'shot.png',
        size: PNG_BYTES.length
      });
      expect(Buffer.compare(result.report.screenshot.bytes, PNG_BYTES)).toBe(0);
    });

    test('accepts a JPEG with a data URL prefix and ignores a misleading file name', () => {
      const result = validateReport(validBugReport({
        screenshot: {
          name: 'not-really.txt',
          dataBase64: `data:image/png;base64,${JPEG_BYTES.toString('base64')}`
        }
      }));

      expect(result.ok).toBe(true);
      expect(result.report.screenshot.contentType).toBe('image/jpeg');
      expect(result.report.screenshot.extension).toBe('jpg');
      expect(result.report.screenshot.name).toBe('not-really.jpg');
    });

    test('rejects text, HTML and SVG disguised as an image', () => {
      for (const fake of ['<html><script>alert(1)</script></html>', '<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'just text']) {
        const result = validateReport(validBugReport({
          screenshot: { name: 'fake.png', dataBase64: Buffer.from(fake).toString('base64') }
        }));
        expect(result.ok).toBe(false);
        expect(result.code).toBe('INVALID_SCREENSHOT');
        expect(result.field).toBe('screenshot');
      }
    });

    test('rejects malformed, empty and oversized screenshots', () => {
      expect(validateReport(validBugReport({ screenshot: { dataBase64: '' } })).code).toBe('INVALID_SCREENSHOT');
      expect(validateReport(validBugReport({ screenshot: { dataBase64: '!!!!' } })).code).toBe('INVALID_SCREENSHOT');
      expect(validateReport(validBugReport({ screenshot: { dataBase64: 123 } })).code).toBe('INVALID_SCREENSHOT');
      expect(validateReport(validBugReport({ screenshot: 'shot.png' })).code).toBe('INVALID_SCREENSHOT');
      expect(validateReport(validBugReport({ screenshot: { dataBase64: PNG_BYTES.toString('base64').slice(0, 4) } })).code).toBe('INVALID_SCREENSHOT');
      expect(validateReport(validBugReport({ screenshot: { dataBase64: 'abc' } })).code).toBe('INVALID_SCREENSHOT');

      const tooBig = Buffer.concat([PNG_BYTES, Buffer.alloc(MAX_SCREENSHOT_BYTES)]);
      const result = validateReport(validBugReport({ screenshot: screenshotPayload(tooBig) }));
      expect(result.ok).toBe(false);
      expect(result.code).toBe('INVALID_SCREENSHOT');
      expect(result.message).toMatch(/5 MB/);
    });

    test('accepts an image exactly at the 5 MB limit', () => {
      const exact = Buffer.concat([PNG_BYTES, Buffer.alloc(MAX_SCREENSHOT_BYTES - PNG_BYTES.length)]);
      const result = validateReport(validBugReport({ screenshot: screenshotPayload(exact) }));
      expect(result.ok).toBe(true);
      expect(result.report.screenshot.size).toBe(MAX_SCREENSHOT_BYTES);
    });

    test('sanitises the upload file name and points to the real type', () => {
      const result = validateReport(validBugReport({
        screenshot: screenshotPayload(PNG_BYTES, '../../etc/my shot!.png')
      }));
      expect(result.ok).toBe(true);
      expect(result.report.screenshot.name).toBe('my-shot.png');
    });

    test('detectImageType only matches PNG and JPEG signatures', () => {
      expect(detectImageType(PNG_BYTES)).toEqual({ contentType: 'image/png', extension: 'png' });
      expect(detectImageType(JPEG_BYTES)).toEqual({ contentType: 'image/jpeg', extension: 'jpg' });
      expect(detectImageType(Buffer.from('GIF89a'))).toBeNull();
      expect(detectImageType(Buffer.alloc(0))).toBeNull();
    });
  });
});
