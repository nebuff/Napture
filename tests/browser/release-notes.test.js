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

describe('release note charts', () => {
  const chartFence = (json) => ['```chart', json, '```'].join('\n');

  test('renders a bar chart from a chart fence', () => {
    const html = renderReleaseNotesMarkdown([
      '## What changed',
      '',
      chartFence(JSON.stringify({
        type: 'bar',
        title: 'Startup time',
        unit: 'ms',
        labels: ['0.23', '0.24'],
        values: [820, 640]
      })),
      '',
      'Faster than ever.'
    ].join('\n'));

    expect(html).toContain('<figure class="release-chart release-chart-bar">');
    expect(html).toContain('<svg class="release-chart-svg" viewBox="0 0 640 220"');
    expect(html).toContain('preserveAspectRatio="xMidYMid meet"');
    expect(html).toContain('role="img"');
    expect(html).toContain('<figcaption class="release-chart-title">Startup time (ms)</figcaption>');
    expect(html).toContain('>0.23<');
    expect(html).toContain('>0.24<');
    expect(html).toContain('>820<');
    expect(html).toContain('<p>Faster than ever.</p>');
    expect((html.match(/class="release-chart-bar"/g) || []).length).toBe(2);
    expect(html).not.toContain('```');
  });

  test('renders a line chart from a chart fence', () => {
    const html = renderReleaseNotesMarkdown(chartFence(JSON.stringify({
      type: 'line',
      title: 'Memory use',
      labels: ['Mon', 'Tue', 'Wed'],
      values: [120, 260, 190]
    })));

    expect(html).toContain('<figure class="release-chart release-chart-line">');
    expect(html).toContain('<polyline class="release-chart-line"');
    expect((html.match(/class="release-chart-point"/g) || []).length).toBe(3);
    expect(html).toContain('aria-label="Memory use chart \u2014 Mon: 120, Tue: 260, Wed: 190"');
  });

  test('accepts numeric strings and defaults a missing type to bars', () => {
    const html = renderReleaseNotesMarkdown(chartFence('{"labels":["a","b"],"values":["3","5"]}'));

    expect(html).toContain('release-chart-bar');
    expect(html).toContain('>3<');
    expect(html).toContain('>5<');
  });

  test('falls back to a table when the data cannot be charted', () => {
    const html = renderReleaseNotesMarkdown(chartFence(JSON.stringify({
      title: 'Open tabs',
      labels: ['Pinned', 'Regular'],
      values: ['many', null]
    })));

    expect(html).toContain('<figure class="release-chart release-chart-fallback">');
    expect(html).toContain('<table class="release-chart-table">');
    expect(html).toContain('<td>Pinned</td><td>many</td>');
    expect(html).toContain('<td>Regular</td><td></td>');
    expect(html).toContain('Chart data is shown as a table.');
    expect(html).not.toContain('<svg');
  });

  test('keeps the raw chart data readable when the JSON is invalid', () => {
    const html = renderReleaseNotesMarkdown(chartFence('{"values": [1, 2}'));

    expect(html).toContain('release-chart-fallback');
    expect(html).toContain('<pre class="release-chart-source">');
    expect(html).toContain('&quot;values&quot;: [1, 2}');
    expect(html).toContain('Chart data is shown as text.');
  });

  test('escapes chart labels and titles', () => {
    const html = renderReleaseNotesMarkdown(chartFence(JSON.stringify({
      title: '<img src=x onerror=alert(1)>',
      labels: ['<script>alert(1)</script>'],
      values: [4]
    })));

    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  test('an unclosed chart fence still renders a chart', () => {
    const html = renderReleaseNotesMarkdown('```chart\n{"values":[1,2]}');

    expect(html).toContain('release-chart');
    expect(html).not.toContain('<pre><code>');
  });

  test('charts do not swallow the markdown around them', () => {
    const html = renderReleaseNotesMarkdown([
      chartFence('{"values":[1,2]}'),
      '',
      '- one',
      '- two'
    ].join('\n'));

    expect(html).toContain('</figure><ul>');
    expect(html).toContain('<li>one</li>');
  });

  test('still renders ordinary fenced code as code', () => {
    const html = renderReleaseNotesMarkdown('```chartlike\n{"values":[1,2]}\n```');

    expect(html).toContain('<pre><code>');
    expect(html).not.toContain('release-chart');
  });

  test('renders raw GitHub image tags with their dimensions', () => {
    const html = renderReleaseNotesMarkdown(
      '<img width="780" height="1032" alt="Napture browser" src="https://github.com/user-attachments/assets/94b00a66-d433-4367-be94-a8fae47731f7" />'
    );

    expect(html).toContain('<img class="release-notes-image"');
    expect(html).toContain('src="https://github.com/user-attachments/assets/94b00a66-d433-4367-be94-a8fae47731f7"');
    expect(html).toContain('width="780"');
    expect(html).toContain('height="1032"');
    expect(html).toContain('alt="Napture browser"');
    expect(html).not.toContain('&lt;img');
  });

  test('drops event handlers and unsafe sources from raw image tags', () => {
    const html = renderReleaseNotesMarkdown(
      '<img src="https://example.com/shot.png" onerror="alert(1)" onclick="evil()">'
    );
    expect(html).toContain('src="https://example.com/shot.png"');
    expect(html).not.toContain('onerror');
    expect(html).not.toContain('onclick');

    const unsafe = renderReleaseNotesMarkdown('<img src="javascript:alert(1)">');
    expect(unsafe).not.toContain('<img');
    expect(unsafe).toContain('&lt;img');
  });

  test('keeps an image tag inside inline code literal', () => {
    const html = renderReleaseNotesMarkdown('`<img src="https://example.com/a.png">`');

    expect(html).toContain('<code>');
    expect(html).not.toContain('<img');
  });

  test('resolves relative raw image tags through the image resolver', () => {
    const html = renderReleaseNotesMarkdown('<img src="./shot.png" alt="Shot">', {
      imageUrl: () => 'https://example.com/resolved.png'
    });

    expect(html).toContain('src="https://example.com/resolved.png"');
    expect(html).toContain('alt="Shot"');
  });
});
