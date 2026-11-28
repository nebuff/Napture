const { renderReleaseNotesMarkdown } = require('../../napture/release-notes');

describe('release note markdown', () => {
  test('renders headers, bold, italics, code, lists and links', () => {
    const html = renderReleaseNotesMarkdown([
      '# What is new',
      '',
      '## Fixes',
      '',
      '- **Faster** *tabs* with `code`',
      '- [Docs](https://example.com/a_b?x=1&y=2)',
      '',
      '1. first',
      '2. second',
      '',
      '> a quote',
      '',
      '---'
    ].join('\n'));

    expect(html).toContain('<h3>What is new</h3>');
    expect(html).toContain('<h4>Fixes</h4>');
    expect(html).toContain('<strong>Faster</strong>');
    expect(html).toContain('<em>tabs</em>');
    expect(html).toContain('<code>code</code>');
    expect(html).toContain('<ul>');
    expect(html).toContain('<ol>');
    expect(html).toContain('<blockquote>a quote</blockquote>');
    expect(html).toContain('<hr>');
    // Underscores in the URL must survive the emphasis pass.
    expect(html).toContain('<a href="#" data-external-url="https://example.com/a_b?x=1&amp;y=2">Docs</a>');
  });

  test('keeps paragraphs and line breaks readable', () => {
    const html = renderReleaseNotesMarkdown('First line\nSecond line\n\nNew paragraph');
    expect(html).toBe('<p>First line<br>Second line</p><p>New paragraph</p>');
  });

  test('escapes raw HTML instead of executing it', () => {
    const html = renderReleaseNotesMarkdown(
      '<img src=x onerror=alert(1)> **safe** <script>alert(2)</script>'
    );

    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;img');
    expect(html).toContain('&lt;script');
    expect(html).toContain('<strong>safe</strong>');
  });

  test('only linkifies http(s) markdown links', () => {
    const html = renderReleaseNotesMarkdown('[bad](javascript:alert(1)) [good](https://example.com)');

    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('[bad](javascript:alert(1))');
    expect(html).toContain('data-external-url="https://example.com"');
  });

  test('linkifies bare URLs from GitHub release bodies', () => {
    const html = renderReleaseNotesMarkdown('**Full Changelog**: https://example.com/a_b. Done');

    expect(html).toContain('<strong>Full Changelog</strong>');
    expect(html).toContain('<a href="#" data-external-url="https://example.com/a_b">https://example.com/a_b</a>.');
    expect(html).not.toContain('data-external-url="https://example.com/a_b.');
  });

  test('renders fenced code without formatting its contents', () => {
    const html = renderReleaseNotesMarkdown('```js\nconst a = 1 < 2 && **not bold**;\n```');

    expect(html).toContain('<pre><code>');
    expect(html).toContain('const a = 1 &lt; 2 &amp;&amp; **not bold**;');
    expect(html).not.toContain('<strong>');
  });

  test('falls back when a release has no notes', () => {
    expect(renderReleaseNotesMarkdown('')).toBe('<p>Performance improvements and bug fixes.</p>');
    expect(renderReleaseNotesMarkdown(null)).toBe('<p>Performance improvements and bug fixes.</p>');
  });
});
