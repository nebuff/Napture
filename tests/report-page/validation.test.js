'use strict';

const { validateReport, LIMITS } = require('../../ReportPage/lib/validation');
const { validBugReport, validFeatureReport } = require('./fixtures');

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
      version: { unsure: false, value: '0.28.0' }
    });
    expect(result.report).not.toHaveProperty('screenshot');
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

  test('ignores a screenshot field and never stores image data', () => {
    const result = validateReport(validBugReport({
      screenshot: { name: 'shot.png', dataBase64: 'AAAA' }
    }));

    expect(result.ok).toBe(true);
    expect(result.report).not.toHaveProperty('screenshot');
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
});
