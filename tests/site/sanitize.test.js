// The site sanitizer is the only thing between GitHub's Markdown and the page,
// so these cases pin down what survives and what is removed.
const { JSDOM } = require('jsdom');

const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>');
global.window = dom.window;
global.document = dom.window.document;
global.DOMParser = dom.window.DOMParser;
global.URL = dom.window.URL;

const { html, safeUrl } = require('../../Site/sanitize');

describe('site HTML sanitizer', () => {
  it('keeps the markup release notes use', () => {
    const input = [
      '<h2>What changed</h2>',
      '<p>A <strong>bold</strong> and <em>quiet</em> change with <code>npm i</code>.</p>',
      '<ul><li>One</li><li>Two <a href="https://example.com/notes">link</a></li></ul>',
      '<pre><code class="language-js">const a = 1;</code></pre>',
      '<blockquote><p>Quoted</p></blockquote>',
      '<table><thead><tr><th>Key</th></tr></thead><tbody><tr><td>Value</td></tr></tbody></table>'
    ].join('');

    const output = html(input);

    expect(output).toContain('<h2>What changed</h2>');
    expect(output).toContain('<strong>bold</strong>');
    expect(output).toContain('<em>quiet</em>');
    expect(output).toContain('<code>npm i</code>');
    expect(output).toContain('<li>One</li>');
    expect(output).toContain('href="https://example.com/notes"');
    expect(output).toContain('class="language-js"');
    expect(output).toContain('<blockquote>');
    expect(output).toContain('<table>');
    expect(output).toContain('<td>Value</td>');
  });

  it('drops script elements and their contents', () => {
    const output = html('<p>Before</p><script>alert(1)</script><p>After</p>');

    expect(output).toBe('<p>Before</p><p>After</p>');
    expect(output).not.toContain('alert');
  });

  it('drops event handler attributes but keeps the element', () => {
    const output = html('<p onclick="alert(2)" onmouseover="alert(3)">Text</p>');

    expect(output).toBe('<p>Text</p>');
  });

  it('removes javascript: and other non-web links', () => {
    const output = html([
      '<a href="javascript:alert(1)">one</a>',
      '<a href="  JaVaScRiPt:alert(2)">two</a>',
      '<a href="data:text/html,hi">three</a>',
      '<a href="vbscript:msgbox(1)">four</a>',
      '<a href="https://example.com/ok">five</a>'
    ].join(''));

    expect(output).not.toContain('javascript');
    expect(output).not.toContain('data:');
    expect(output).not.toContain('vbscript');
    expect(output).toContain('<a>one</a>');
    expect(output).toContain('href="https://example.com/ok"');
    expect(output).toContain('rel="noopener noreferrer"');
  });

  it('drops iframes, objects, styles and embedded documents', () => {
    const output = html([
      '<p>Kept</p>',
      '<iframe src="https://example.test/"></iframe>',
      '<object data="x.swf"></object>',
      '<embed src="x.swf">',
      '<style>body { display: none }</style>',
      '<svg><script>alert(1)</script></svg>',
      '<form action="https://example.test/"><input name="a"></form>'
    ].join(''));

    expect(output).toBe('<p>Kept</p>');
  });

  it('removes image handlers and keeps a plain src', () => {
    const output = html('<img src="assets/logo.png" onerror="alert(1)" width="48" height="48" alt="Logo">');

    expect(output).toContain('src="assets/logo.png"');
    expect(output).toContain('alt="Logo"');
    expect(output).not.toContain('onerror');
  });

  it('unwraps unknown wrappers and keeps their text', () => {
    const output = html('<section><custom-tag>Text</custom-tag></section>');

    expect(output).toBe('Text');
  });

  it('returns an empty string for empty input', () => {
    expect(html('')).toBe('');
    expect(html(null)).toBe('');
  });

  it('accepts web and mail links and rejects the rest', () => {
    expect(safeUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeUrl('mailto:someone@example.com')).toBe('mailto:someone@example.com');
    expect(safeUrl('/legal.html')).toBe('/legal.html');
    expect(safeUrl('javascript:alert(1)')).toBe('');
    expect(safeUrl('java\nscript:alert(1)')).toBe('');
    expect(safeUrl('file:///etc/passwd')).toBe('');
  });
});
