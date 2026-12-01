// Regenerates INFORMATION/to-translate.md, the volunteer-facing list of strings
// each language still needs. English (en-US) is the source of truth and every
// other locale in napture/i18n.js is compared against it, so adding a language
// starts getting checked without touching this script or the workflow.
//
//   node scripts/check-translations.js
//
// The report is written even when strings are missing, and the process then
// exits 1 so a local run shows the gap; the Translations workflow reports it as
// a warning instead of failing.
const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const i18nPath = path.join(rootDir, 'napture', 'i18n.js');
const reportPath = path.join(rootDir, 'INFORMATION', 'to-translate.md');
const SOURCE_LOCALE = 'en-US';

const { TRANSLATIONS, getLanguages } = require(i18nPath);

const english = TRANSLATIONS[SOURCE_LOCALE] || {};
const englishKeys = Object.keys(english);

// Every t('key') call in the app, keyed by token, so a translator can jump
// straight to the screen that shows a string.
function collectUsages() {
  const usages = new Map();
  const skippedDirs = new Set(['bin', 'build']);

  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!skippedDirs.has(entry.name)) walk(full);
        continue;
      }
      if (!entry.name.endsWith('.js') || path.resolve(full) === path.resolve(i18nPath)) continue;

      fs.readFileSync(full, 'utf8')
        .split('\n')
        .forEach((line, index) => {
          for (const match of line.matchAll(/\bt\(\s*(['"`])([A-Za-z0-9_]+)\1/g)) {
            const where = `${path.relative(rootDir, full).split(path.sep).join('/')}:${index + 1}`;
            if (!usages.has(match[2])) usages.set(match[2], []);
            if (!usages.get(match[2]).includes(where)) usages.get(match[2]).push(where);
          }
        });
    }
  }

  walk(path.join(rootDir, 'napture'));
  return usages;
}

function percent(part, total) {
  if (!total) return '100.0%';
  return `${((part / total) * 100).toFixed(1)}%`;
}

// Markdown table cells break on pipes, newlines and backticks, and several
// English strings contain all three (adblock rules, DNT headers, quotes).
// Backslashes are escaped too, in the same pass, so an existing `\|` or `\n`
// in a string cannot swallow the backslash and leave a live pipe or newline.
function cell(value) {
  return String(value)
    .replace(/\r\n/g, '\n')
    .replace(/[\\|`\n]/g, (char) => {
      if (char === '\\') return '\\\\';
      if (char === '|') return '\\|';
      if (char === '`') return "'";
      return '\\n';
    });
}

function render(reports, usages, registration) {
  const total = englishKeys.length;
  const lines = [];

  lines.push('# Translation status');
  lines.push('');
  lines.push(`English (\`${SOURCE_LOCALE}\`) is the source of truth with ${total} strings. Every other locale in`);
  lines.push('`napture/i18n.js` is compared against it, so a new language appears here as soon as it is');
  lines.push('added.');
  lines.push('');
  lines.push('## Coverage');
  lines.push('');
  lines.push('| Language | Code | Translated | Completeness | Identical to English |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const report of reports) {
    const name = registration.names[report.code] || report.code;
    const same = report.code === SOURCE_LOCALE ? '—' : String(report.identical);
    lines.push(`| ${cell(name)} | \`${report.code}\` | ${report.translated}/${total} | ${report.completeness} | ${same} |`);
  }
  lines.push('');

  if (registration.problems.length) {
    lines.push('## Settings UI language list');
    lines.push('');
    lines.push('The Language picker keeps its own hardcoded list in `LANGUAGES` / `getLanguages()` inside');
    lines.push('`napture/i18n.js`, so these need an update:');
    lines.push('');
    for (const problem of registration.problems) lines.push(`- ${problem}`);
    lines.push('');
  }

  for (const report of reports) {
    if (report.code === SOURCE_LOCALE) continue;

    const name = registration.names[report.code] || report.code;

    if (!report.missing.length && !report.extra.length) {
      lines.push(`## ${name} — \`${report.code}\``);
      lines.push('');
      lines.push('Nothing to translate');
      lines.push('');
      continue;
    }

    lines.push(`## ${name} — \`${report.code}\``);
    lines.push('');
    lines.push(`${report.missing.length} ${report.missing.length === 1 ? 'string is' : 'strings are'} missing.`);
    lines.push('');

    if (report.missing.length) {
      lines.push('| Key | English | Used in |');
      lines.push('| --- | --- | --- |');
      for (const key of report.missing) {
        const where = (usages.get(key) || []).map((place) => `\`${place}\``).join('<br>') || '—';
        lines.push(`| \`${key}\` | ${cell(english[key])} | ${where} |`);
      }
      lines.push('');
    }

    if (report.extra.length) {
      lines.push(`### Keys English does not have (${report.extra.length} ${report.extra.length === 1 ? 'key' : 'keys'})`);
      lines.push('');
      lines.push('Rename or remove these; `t()` ignores them.');
      lines.push('');
      lines.push('| Key | Value |');
      lines.push('| --- | --- |');
      for (const key of report.extra) {
        lines.push(`| \`${key}\` | ${cell(report.locale[key])} |`);
      }
      lines.push('');
    }
  }

  const unknownKeys = [...usages.keys()].filter((key) => !(key in english)).sort();
  if (unknownKeys.length) {
    lines.push('## Strings used in code but missing from English');
    lines.push('');
    lines.push('`t()` renders the raw key for these, so add them to `en-US` in `napture/i18n.js`:');
    lines.push('');
    lines.push('| Key | Used in |');
    lines.push('| --- | --- |');
    for (const key of unknownKeys) {
      lines.push(`| \`${key}\` | ${usages.get(key).map((place) => `\`${place}\``).join('<br>')} |`);
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

const usages = collectUsages();
const locales = Object.keys(TRANSLATIONS);

// The Language picker in the settings UI keeps its own hardcoded list, so a
// locale added to TRANSLATIONS alone would never appear there.
const registered = typeof getLanguages === 'function'
  ? getLanguages().map((language) => ({ code: language.code, name: language.name, completeness: language.completeness }))
  : [];
const registeredCodes = registered.map((language) => language.code);
const names = Object.fromEntries(registered.map((language) => [language.code, language.name]));

const reports = locales.map((code) => {
  const locale = TRANSLATIONS[code] || {};
  const localeKeys = Object.keys(locale);
  const missing = englishKeys.filter((key) => !(key in locale));
  const extra = localeKeys.filter((key) => !(key in english));
  const identical = englishKeys.filter((key) => key in locale && locale[key] === english[key]).length;

  return {
    code,
    locale,
    missing,
    extra,
    identical,
    translated: englishKeys.length - missing.length,
    completeness: percent(englishKeys.length - missing.length, englishKeys.length)
  };
});

const registration = {
  names,
  problems: [
    ...locales
      .filter((code) => !registeredCodes.includes(code))
      .map((code) => `\`${code}\` exists in \`TRANSLATIONS\` but not in \`LANGUAGES\` / \`getLanguages()\`.`),
    ...registeredCodes
      .filter((code) => !locales.includes(code))
      .map((code) => `\`${code}\` is offered by \`getLanguages()\` but has no \`TRANSLATIONS\` block.`),
    ...registered
      .filter((language) => {
        const report = reports.find((entry) => entry.code === language.code);
        return report && language.completeness !== report.completeness;
      })
      .map((language) => {
        const report = reports.find((entry) => entry.code === language.code);
        return `\`${language.code}\` is listed as ${language.completeness} complete but is ${report.completeness}; update \`getLanguages()\`.`;
      })
  ]
};

const problems = [
  ...reports
    .filter((report) => report.code !== SOURCE_LOCALE && report.missing.length)
    .map((report) => `${report.code} is missing ${report.missing.length} of ${englishKeys.length} strings.`),
  ...reports
    .filter((report) => report.extra.length)
    .map((report) => `${report.code} has ${report.extra.length} ${report.extra.length === 1 ? 'key' : 'keys'} that English does not have.`),
  ...[...usages.keys()]
    .filter((key) => !(key in english))
    .sort()
    .map((key) => `t('${key}') is used in ${usages.get(key)[0]} but English has no such key.`),
  ...registration.problems
];

fs.mkdirSync(path.dirname(reportPath), { recursive: true });
fs.writeFileSync(reportPath, render(reports, usages, registration));

console.log(`English (${SOURCE_LOCALE}): ${englishKeys.length} strings`);
for (const report of reports) {
  const gap = report.missing.length ? `, ${report.missing.length} missing` : '';
  console.log(`  ${report.code}: ${report.translated}/${englishKeys.length} (${report.completeness})${gap}`);
}
console.log(`\nWrote ${path.relative(rootDir, reportPath)}.`);

if (problems.length) {
  console.log('\nNeeds attention:');
  for (const problem of problems) console.log(`  ! ${problem}`);
  process.exitCode = 1;
}
