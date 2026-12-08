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

  const HTML_IMAGE_ATTRIBUTES = new Set(['src', 'alt', 'title', 'width', 'height']);

  function decodeHtmlAttribute(value) {
    return String(value == null ? '' : value)
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }

  // GitHub's markdown editor turns a pasted screenshot into a raw HTML tag:
  //   <img width="595" height="844" alt="image" src="https://…" />
  // Accept exactly those image attributes and reject everything else, so a
  // release body can show screenshots without allowing arbitrary HTML.
  function renderReleaseNotesHtmlImage(tag, imageResolver) {
    const attributes = {};
    const attributePattern = /([a-zA-Z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let match;
    while ((match = attributePattern.exec(tag))) {
      const name = match[1].toLowerCase();
      if (!HTML_IMAGE_ATTRIBUTES.has(name)) continue;
      const raw = match[2] != null ? match[2] : (match[3] != null ? match[3] : (match[4] || ''));
      attributes[name] = decodeHtmlAttribute(raw);
    }

    let src = attributes.src ? attributes.src.trim() : '';
    if (!src) return '';
    if (typeof imageResolver === 'function') {
      try {
        src = imageResolver(src, attributes.alt || '');
      } catch (e) {
        src = '';
      }
    }
    if (!src || !/^(?:https?:\/\/|data:image\/)/i.test(String(src))) return '';

    const out = [
      '<img class="release-notes-image" src="' + escapeHtml(src) + '"',
      ' alt="' + escapeHtml(attributes.alt || '') + '"'
    ];
    if (/^\d{1,5}$/.test(attributes.width || '')) out.push(' width="' + attributes.width + '"');
    if (/^\d{1,5}$/.test(attributes.height || '')) out.push(' height="' + attributes.height + '"');
    if (attributes.title) out.push(' title="' + escapeHtml(attributes.title) + '"');
    out.push('>');
    return out.join('');
  }

  function renderReleaseNotesInline(value, imageResolver) {
    const tokens = [];
    const store = (html) => {
      const token = '@@NAPTURETOKEN' + tokens.length + '@@';
      tokens.push(html);
      return token;
    };

    let source = String(value == null ? '' : value);

    // Code spans are stored first so their contents never get formatted, and
    // so an <img> written inside inline code stays literal code.
    source = source.replace(/`([^`]+)`/g, (_, code) => store('<code>' + escapeHtml(code) + '</code>'));

    // Raw HTML is escaped below, except for sanitized release-note images.
    source = source.replace(/<img\b[^>]*>/gi, (tag) => {
      const image = renderReleaseNotesHtmlImage(tag, imageResolver);
      return image ? store(image) : tag;
    });

    let html = escapeHtml(source);

    // Images come before links: ![alt](url) also contains a [alt](url) link
    // shape. Relative URLs are left to the caller's resolver (What's New uses
    // it to find a bundled asset or its GitHub copy); without one, only an
    // absolute http(s) URL or an inline image is rendered.
    html = html.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (match, alt, rawUrl) => {
      let url = rawUrl.replace(/&amp;/g, '&');
      if (typeof imageResolver === 'function') {
        try {
          url = imageResolver(url, alt);
        } catch (e) {
          url = '';
        }
      }
      if (!url || !/^(?:https?:\/\/|data:image\/)/i.test(String(url))) return match;
      return store('<img class="release-notes-image" src="' + escapeHtml(url) + '" alt="' + alt + '">');
    });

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

  // Update announcements can carry a chart in a ```chart fenced block holding
  // JSON, for example:
  //   ```chart
  //   {"type":"bar","title":"Install size","unit":"MB","labels":["0.23","0.24"],"values":[62,78]}
  //   ```
  // Charts are plain inline SVG so they scale with the notes panel, and data that
  // cannot be charted falls back to a readable table or text block instead of a
  // blank spot in the update page.
  const CHART_VIEW_WIDTH = 640;
  const CHART_VIEW_HEIGHT = 220;
  const CHART_PAD_TOP = 18;
  const CHART_PAD_RIGHT = 10;
  const CHART_PAD_BOTTOM = 30;
  const CHART_PAD_LEFT = 10;
  const CHART_VALUE_LABEL_LIMIT = 8;
  const CHART_LABEL_STEP_LIMIT = 12;
  const CHART_AXIS_LABEL_LIMIT = 14;

  function chartNumber(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }

  function formatChartNumber(value) {
    if (!Number.isFinite(value)) return '';
    return String(Math.round(value * 100) / 100);
  }

  function chartAxisLabel(label) {
    const text = String(label == null ? '' : label);
    return text.length > CHART_AXIS_LABEL_LIMIT ? text.slice(0, CHART_AXIS_LABEL_LIMIT - 1) + '\u2026' : text;
  }

  function chartValueText(chart, point) {
    if (point.number === null) return point.value;
    const value = formatChartNumber(point.number);
    return chart.unit ? value + ' ' + chart.unit : value;
  }

  function parseReleaseNotesChart(source) {
    let data;
    try {
      data = JSON.parse(String(source == null ? '' : source));
    } catch (e) {
      return null;
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;

    const rawValues = Array.isArray(data.values) ? data.values : [];
    const labels = Array.isArray(data.labels) ? data.labels : [];
    const points = rawValues.map((raw, index) => ({
      label: labels[index] == null ? String(index + 1) : String(labels[index]),
      value: raw == null ? '' : String(raw),
      number: chartNumber(raw)
    }));

    return {
      title: typeof data.title === 'string' ? data.title.trim() : '',
      unit: typeof data.unit === 'string' ? data.unit.trim() : '',
      type: String(data.type || 'bar').trim().toLowerCase() === 'line' ? 'line' : 'bar',
      points
    };
  }

  function renderReleaseNotesChartFallback(source, chart) {
    const out = [];
    out.push('<figure class="release-chart release-chart-fallback">');
    out.push('<figcaption class="release-chart-title">' + escapeHtml((chart && chart.title) || 'Chart') + '</figcaption>');

    if (chart && chart.points.length > 0) {
      out.push('<table class="release-chart-table"><thead><tr><th>Label</th><th>Value</th></tr></thead><tbody>');
      chart.points.forEach((point) => {
        out.push('<tr><td>' + escapeHtml(point.label) + '</td><td>' + escapeHtml(chartValueText(chart, point)) + '</td></tr>');
      });
      out.push('</tbody></table>');
      out.push('<p class="release-chart-note">Chart data is shown as a table.</p>');
    } else {
      out.push('<pre class="release-chart-source">' + escapeHtml(String(source == null ? '' : source).trim()) + '</pre>');
      out.push('<p class="release-chart-note">Chart data is shown as text.</p>');
    }

    out.push('</figure>');
    return out.join('');
  }

  function renderReleaseNotesChartSvg(chart) {
    const points = chart.points;
    const maxValue = points.reduce((max, point) => (point.number !== null && point.number > max ? point.number : max), 0);
    const plotWidth = CHART_VIEW_WIDTH - CHART_PAD_LEFT - CHART_PAD_RIGHT;
    const plotHeight = CHART_VIEW_HEIGHT - CHART_PAD_TOP - CHART_PAD_BOTTOM;
    const baseline = CHART_PAD_TOP + plotHeight;
    const right = CHART_VIEW_WIDTH - CHART_PAD_RIGHT;
    const slot = plotWidth / points.length;
    const barWidth = Math.max(4, Math.min(56, slot * 0.6));
    const labelStep = Math.max(1, Math.ceil(points.length / CHART_LABEL_STEP_LIMIT));
    const centers = points.map((point, index) => Math.round((CHART_PAD_LEFT + slot * index + slot / 2) * 10) / 10);
    const yFor = (value) => (maxValue > 0 ? baseline - (Math.max(0, value) / maxValue) * plotHeight : baseline);
    const title = chart.title || 'Chart';
    const summaryPoints = points.length > CHART_LABEL_STEP_LIMIT ? points.slice(0, CHART_LABEL_STEP_LIMIT) : points;
    const summary = summaryPoints
      .map((point) => (point.label ? point.label + ': ' : '') + chartValueText(chart, point))
      .join(', ') + (summaryPoints.length < points.length ? ', \u2026' : '');

    const out = [];
    out.push('<figure class="release-chart release-chart-' + chart.type + '">');
    out.push('<figcaption class="release-chart-title">' + escapeHtml(chart.unit ? title + ' (' + chart.unit + ')' : title) + '</figcaption>');
    out.push('<svg class="release-chart-svg" viewBox="0 0 ' + CHART_VIEW_WIDTH + ' ' + CHART_VIEW_HEIGHT + '" preserveAspectRatio="xMidYMid meet" role="img" aria-label="' + escapeHtml(title + ' chart \u2014 ' + summary) + '">');
    out.push('<line class="release-chart-grid" x1="' + CHART_PAD_LEFT + '" y1="' + CHART_PAD_TOP + '" x2="' + right + '" y2="' + CHART_PAD_TOP + '"></line>');
    out.push('<line class="release-chart-axis" x1="' + CHART_PAD_LEFT + '" y1="' + baseline + '" x2="' + right + '" y2="' + baseline + '"></line>');

    if (chart.type === 'line') {
      const coords = points.map((point, index) => {
        const y = point.number === null ? baseline : yFor(point.number);
        return centers[index] + ',' + (Math.round(y * 10) / 10);
      });
      out.push('<polyline class="release-chart-line" points="' + coords.join(' ') + '"></polyline>');
      points.forEach((point, index) => {
        if (point.number === null) return;
        out.push('<circle class="release-chart-point" cx="' + centers[index] + '" cy="' + (Math.round(yFor(point.number) * 10) / 10) + '" r="3"></circle>');
      });
    } else {
      points.forEach((point, index) => {
        const value = point.number === null ? 0 : Math.max(0, point.number);
        const height = maxValue > 0 && value > 0 ? Math.max(1, (value / maxValue) * plotHeight) : 0;
        const x = centers[index] - barWidth / 2;
        out.push('<rect class="release-chart-bar" x="' + (Math.round(x * 10) / 10) + '" y="' + (Math.round((baseline - height) * 10) / 10) + '" width="' + (Math.round(barWidth * 10) / 10) + '" height="' + (Math.round(height * 10) / 10) + '" rx="3"></rect>');
      });
    }

    if (points.length <= CHART_VALUE_LABEL_LIMIT) {
      points.forEach((point, index) => {
        if (point.number === null) return;
        const y = Math.max(10, Math.round(yFor(point.number) - 6));
        out.push('<text class="release-chart-value" x="' + centers[index] + '" y="' + y + '" text-anchor="middle">' + escapeHtml(formatChartNumber(point.number)) + '</text>');
      });
    }

    points.forEach((point, index) => {
      if (index % labelStep !== 0) return;
      out.push('<text class="release-chart-label" x="' + centers[index] + '" y="' + (baseline + 18) + '" text-anchor="middle">' + escapeHtml(chartAxisLabel(point.label)) + '</text>');
    });

    out.push('</svg>');
    out.push('</figure>');
    return out.join('');
  }

  function renderReleaseNotesChart(source) {
    let chart = null;
    try {
      chart = parseReleaseNotesChart(source);
    } catch (e) {
      chart = null;
    }

    const drawable = chart && chart.points.some((point) => point.number !== null && point.number >= 0);
    if (!drawable) return renderReleaseNotesChartFallback(source, chart);

    try {
      return renderReleaseNotesChartSvg(chart);
    } catch (e) {
      return renderReleaseNotesChartFallback(source, chart);
    }
  }

  function renderReleaseNotesMarkdown(markdown, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const imageResolver = typeof opts.imageUrl === 'function' ? opts.imageUrl : null;
    const headingOffset = Number.isFinite(opts.headingOffset) ? opts.headingOffset : 2;
    const inline = (value) => renderReleaseNotesInline(value, imageResolver);
    const text = String(markdown == null ? '' : markdown)
      .replace(/\r\n?/g, '\n')
      .trim();
    if (!text) return '<p>' + (typeof t === 'function' ? t('release_notes_fallback') : 'Performance improvements and bug fixes.') + '</p>';

    const lines = text.split('\n');
    const output = [];
    let paragraph = [];
    let listType = null;
    let codeLines = null;
    let codeFenceInfo = '';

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
          codeFenceInfo = trimmed.slice(3).trim().toLowerCase();
        } else {
          const body = codeLines.join('\n');
          output.push(codeFenceInfo === 'chart'
            ? renderReleaseNotesChart(body)
            : '<pre><code>' + escapeHtml(body) + '</code></pre>');
          codeLines = null;
          codeFenceInfo = '';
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
        const level = Math.max(1, Math.min(6, heading[1].length + headingOffset));
        output.push('<h' + level + '>' + inline(heading[2]) + '</h' + level + '>');
        continue;
      }

      const unordered = trimmed.match(/^[-*+]\s+(.*)$/);
      if (unordered) {
        flushParagraph();
        openList('ul');
        output.push('<li>' + inline(unordered[1]) + '</li>');
        continue;
      }

      const ordered = trimmed.match(/^\d+[.)]\s+(.*)$/);
      if (ordered) {
        flushParagraph();
        openList('ol');
        output.push('<li>' + inline(ordered[1]) + '</li>');
        continue;
      }

      if (/^>\s?/.test(trimmed)) {
        flushParagraph();
        closeList();
        output.push('<blockquote>' + inline(trimmed.replace(/^>\s?/, '')) + '</blockquote>');
        continue;
      }

      if (/^([-*_])\1{2,}$/.test(trimmed.replace(/\s/g, ''))) {
        flushParagraph();
        closeList();
        output.push('<hr>');
        continue;
      }

      closeList();
      paragraph.push(inline(trimmed));
    }

    if (codeLines !== null) {
      const body = codeLines.join('\n');
      output.push(codeFenceInfo === 'chart'
        ? renderReleaseNotesChart(body)
        : '<pre><code>' + escapeHtml(body) + '</code></pre>');
    }
    flushParagraph();
    closeList();
    return output.join('');
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { renderReleaseNotesMarkdown, renderReleaseNotesInline, renderReleaseNotesChart };
  }
  if (global) {
    global.renderReleaseNotesMarkdown = renderReleaseNotesMarkdown;
    global.renderReleaseNotesChart = renderReleaseNotesChart;
  }
})(typeof self !== 'undefined' ? self : this);
