// Small, dependency-free markdown renderer for GitHub release notes. Raw HTML
// is escaped before any formatting, and links are exposed as data attributes so
// the settings page can open them in the real browser.
(function (global) {
  'use strict';

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderReleaseNotesInline(value) {
    const tokens = [];
    const store = (html) => {
      const token = '@@NAPTURETOKEN' + tokens.length + '@@';
      tokens.push(html);
      return token;
    };

    let html = escapeHtml(value);

    // Code spans are stored first so their contents never get formatted.
    html = html.replace(/`([^`]+)`/g, (_, code) => store('<code>' + code + '</code>'));

    // Only http(s) links; stored so URL characters are not treated as markup.
    html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) =>
      store('<a href="#" data-external-url="' + url + '">' + label + '</a>')
    );

    // GitHub release bodies often contain bare compare/changelog URLs.
    html = html.replace(/(^|[\s(])(https?:\/\/[^\s<]+)/g, (_, prefix, rawUrl) => {
      let url = rawUrl;
      let suffix = '';
      const trailing = url.match(/[.,;:!?]+$/);
      if (trailing) {
        suffix = trailing[0];
        url = url.slice(0, -suffix.length);
      }
      if (!url) return prefix + rawUrl;
      return prefix + store('<a href="#" data-external-url="' + url + '">' + url + '</a>') + suffix;
    });

    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/__([^_]+)__/g, '<strong>$1</strong>');
    html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    html = html.replace(/(^|[^_])_([^_\n]+)_/g, '$1<em>$2</em>');
    html = html.replace(/~~([^~]+)~~/g, '<del>$1</del>');

    return html.replace(/@@NAPTURETOKEN(\d+)@@/g, (_, index) => tokens[Number(index)]);
  }

  function renderReleaseNotesMarkdown(markdown) {
    const text = String(markdown == null ? '' : markdown)
      .replace(/\r\n?/g, '\n')
      .trim();
    if (!text) return '<p>' + (typeof t === 'function' ? t('release_notes_fallback') : 'Performance improvements and bug fixes.') + '</p>';

    const lines = text.split('\n');
    const output = [];
    let paragraph = [];
    let listType = null;
    let codeLines = null;

    function flushParagraph() {
      if (paragraph.length === 0) return;
      output.push('<p>' + paragraph.join('<br>') + '</p>');
      paragraph = [];
    }

    function closeList() {
      if (!listType) return;
      output.push('</' + listType + '>');
      listType = null;
    }

    function openList(type) {
      if (listType === type) return;
      closeList();
      listType = type;
      output.push('<' + type + '>');
    }

    for (const rawLine of lines) {
      const line = rawLine.replace(/\s+$/, '');
      const trimmed = line.trim();

      if (trimmed.indexOf('```') === 0) {
        if (codeLines === null) {
          flushParagraph();
          closeList();
          codeLines = [];
        } else {
          output.push('<pre><code>' + escapeHtml(codeLines.join('\n')) + '</code></pre>');
          codeLines = null;
        }
        continue;
      }
      if (codeLines !== null) {
        codeLines.push(rawLine);
        continue;
      }

      if (!trimmed) {
        flushParagraph();
        closeList();
        continue;
      }

      const heading = trimmed.match(/^(#{1,6})\s+(.*)$/);
      if (heading) {
        flushParagraph();
        closeList();
        const level = Math.min(6, heading[1].length + 2);
        output.push('<h' + level + '>' + renderReleaseNotesInline(heading[2]) + '</h' + level + '>');
        continue;
      }

      const unordered = trimmed.match(/^[-*+]\s+(.*)$/);
      if (unordered) {
        flushParagraph();
        openList('ul');
        output.push('<li>' + renderReleaseNotesInline(unordered[1]) + '</li>');
        continue;
      }

      const ordered = trimmed.match(/^\d+[.)]\s+(.*)$/);
      if (ordered) {
        flushParagraph();
        openList('ol');
        output.push('<li>' + renderReleaseNotesInline(ordered[1]) + '</li>');
        continue;
      }

      if (/^>\s?/.test(trimmed)) {
        flushParagraph();
        closeList();
        output.push('<blockquote>' + renderReleaseNotesInline(trimmed.replace(/^>\s?/, '')) + '</blockquote>');
        continue;
      }

      if (/^([-*_])\1{2,}$/.test(trimmed.replace(/\s/g, ''))) {
        flushParagraph();
        closeList();
        output.push('<hr>');
        continue;
      }

      closeList();
      paragraph.push(renderReleaseNotesInline(trimmed));
    }

    if (codeLines !== null) {
      output.push('<pre><code>' + escapeHtml(codeLines.join('\n')) + '</code></pre>');
    }
    flushParagraph();
    closeList();
    return output.join('');
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { renderReleaseNotesMarkdown, renderReleaseNotesInline };
  }
  if (global) global.renderReleaseNotesMarkdown = renderReleaseNotesMarkdown;
})(typeof self !== 'undefined' ? self : this);
