// Extracts inline <script> source by parsing the document, so script tags with
// attributes or unusual casing are still found (a regex over HTML is not).
const { JSDOM } = require('jsdom');

function getInlineScripts(html) {
  const dom = new JSDOM(html);
  try {
    return Array.from(dom.window.document.querySelectorAll('script'))
      .filter((script) => !script.hasAttribute('src'))
      .map((script) => script.textContent);
  } finally {
    dom.window.close();
  }
}

function getFirstInlineScript(html) {
  const scripts = getInlineScripts(html);
  if (scripts.length === 0) {
    throw new Error('Expected the page to contain an inline <script> element');
  }
  return scripts[0];
}

module.exports = { getInlineScripts, getFirstInlineScript };
