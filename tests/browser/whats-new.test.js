const fs = require('fs');
const os = require('os');
const path = require('path');
const whatsNew = require('../../napture/whats-new');
const { renderReleaseNotesMarkdown } = require('../../napture/release-notes');

const PNG_BYTES = Buffer.from('89504e470d0a1a0a', 'hex');

function makeRoot(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-whatsnew-'));
  for (const [relative, content] of Object.entries(files)) {
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    if (Buffer.isBuffer(content)) fs.writeFileSync(full, content);
    else fs.writeFileSync(full, content, 'utf8');
  }
  return root;
}

describe("What's New content", () => {
  test('matches stable and beta version directories exactly', () => {
    const root = makeRoot({
      'WHATSNEW/0.23.1/NEW.md': '# Stable release',
      'WHATSNEW/0.23.1-beta/NEW.md': '# Beta release'
    });

    const stable = whatsNew.getWhatsNew('0.23.1', { root });
    const beta = whatsNew.getWhatsNew('v0.23.1-beta', { root });

    expect(stable.available).toBe(true);
    expect(stable.directory).toBe('0.23.1');
    expect(stable.html).toContain('<h1>Stable release</h1>');

    expect(beta.available).toBe(true);
    expect(beta.directory).toBe('0.23.1-beta');
    expect(beta.html).toContain('<h1>Beta release</h1>');
  });

  test('a stable version never borrows a beta announcement', () => {
    const root = makeRoot({ 'WHATSNEW/0.23.1-beta/NEW.md': '# Beta only' });

    const stable = whatsNew.getWhatsNew('0.23.1', { root });

    expect(stable.available).toBe(false);
    expect(stable.reason).toBe('no-version-directory');
  });

  test('skips versions without NEW.md or with an empty one', () => {
    const root = makeRoot({
      'WHATSNEW/1.0.0/README.md': 'not the release file',
      'WHATSNEW/1.0.1/NEW.md': '   '
    });

    expect(whatsNew.getWhatsNew('1.0.0', { root })).toMatchObject({
      available: false,
      reason: 'no-markdown'
    });
    expect(whatsNew.getWhatsNew('1.0.1', { root })).toMatchObject({
      available: false,
      reason: 'empty-markdown'
    });
    expect(whatsNew.getWhatsNew('9.9.9', { root }).available).toBe(false);
  });

  test('uses a bundled image when it exists', () => {
    const root = makeRoot({
      'WHATSNEW/2.0.0/NEW.md': '# Release\n\n![Shot](./images/shot.png)',
      'WHATSNEW/2.0.0/images/shot.png': PNG_BYTES
    });

    const result = whatsNew.getWhatsNew('2.0.0', { root });

    expect(result.available).toBe(true);
    expect(result.html).toContain('src="data:image/png;base64,');
    expect(result.html).toContain('alt="Shot"');
  });

  test('falls back to the GitHub raw URL for a missing bundled image', () => {
    const root = makeRoot({
      'WHATSNEW/2.0.0/NEW.md': '![Shot](./images/shot.png)'
    });

    const result = whatsNew.getWhatsNew('2.0.0', { root });

    expect(result.html).toContain(
      'src="https://raw.githubusercontent.com/nebuff/Napture/main/WHATSNEW/2.0.0/images/shot.png"'
    );
  });

  test('rewrites GitHub blob image links to raw URLs', () => {
    const root = makeRoot({
      'WHATSNEW/2.0.0/NEW.md': '![Shot](https://github.com/nebuff/Napture/blob/main/WHATSNEW/2.0.0/shot.png)'
    });

    const result = whatsNew.getWhatsNew('2.0.0', { root });

    expect(result.html).toContain(
      'src="https://raw.githubusercontent.com/nebuff/Napture/main/WHATSNEW/2.0.0/shot.png"'
    );
    expect(result.html).not.toContain('github.com/nebuff/Napture/blob');
  });

  test('does not render unsafe image URLs', () => {
    const root = makeRoot({
      'WHATSNEW/2.0.0/NEW.md': '![Bad](javascript:alert(1))'
    });

    const result = whatsNew.getWhatsNew('2.0.0', { root });

    expect(result.html).not.toContain('<img');
    expect(result.html).toContain('![Bad](javascript:alert(1))');
  });

  test('reports auto-show, card, and dismissed states per version', () => {
    const available = { available: true };

    expect(whatsNew.resolveWhatsNewState('1.2.3', available, '', '')).toMatchObject({
      autoShow: true,
      showCard: false
    });
    expect(whatsNew.resolveWhatsNewState('1.2.3', available, '1.2.3', '')).toMatchObject({
      autoShow: false,
      showCard: true
    });
    expect(whatsNew.resolveWhatsNewState('1.2.3', available, '1.2.3', '1.2.3')).toMatchObject({
      autoShow: false,
      showCard: false
    });
    expect(whatsNew.resolveWhatsNewState('1.2.3', { available: false }, '', '')).toMatchObject({
      autoShow: false,
      showCard: false
    });
    // A new version restarts the cycle even if an older one was dismissed.
    expect(whatsNew.resolveWhatsNewState('1.2.4', available, '1.2.3', '1.2.3')).toMatchObject({
      autoShow: true
    });
  });

  test('markdown rendering supports a heading offset and image resolver', () => {
    const html = renderReleaseNotesMarkdown('# Title\n\n![Shot](./shot.png)', {
      headingOffset: 0,
      imageUrl: () => 'https://example.com/shot.png'
    });

    expect(html).toContain('<h1>Title</h1>');
    expect(html).toContain('<img class="release-notes-image" src="https://example.com/shot.png"');
  });

  test('the app wires the card, window, and packaged content together', () => {
    const root = path.resolve(__dirname, '..', '..');
    const index = fs.readFileSync(path.join(root, 'napture', 'renderer', 'index.html'), 'utf8');
    const preload = fs.readFileSync(path.join(root, 'napture', 'preload.js'), 'utf8');
    const whatsNewPreload = fs.readFileSync(path.join(root, 'napture', 'whats-new-preload.js'), 'utf8');
    const whatsNewUi = fs.readFileSync(path.join(root, 'napture', 'pages', 'whats-new-page.js'), 'utf8');
    const main = fs.readFileSync(path.join(root, 'napture', 'main.js'), 'utf8');
    const mainIpc = fs.readFileSync(path.join(root, 'napture', 'main', 'ipc', 'whats-new.js'), 'utf8');
    const renderer = fs.readFileSync(path.join(root, 'napture', 'renderer', 'renderer.js'), 'utf8');
    const panelLayout = fs.readFileSync(path.join(root, 'napture', 'renderer', 'panel-layout.js'), 'utf8');
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

    expect(index).toContain('id="whats-new-card"');
    expect(index).toContain('id="whats-new-open-btn"');
    expect(index).toContain('class="nb-btn nb-btn--primary nb-btn--block"');
    expect(preload).toContain("'whats-new:get-card-state'");
    expect(preload).toContain("'whats-new:dismiss-card'");
    expect(whatsNewPreload).toContain("'whats-new:close', options");
    expect(whatsNewUi).toContain('acknowledged: !!acknowledged');
    // X must close without acknowledging; passing the click event here used to
    // make it truthy and silently behave like "Got it".
    expect(whatsNewUi).toContain("closeBtn.addEventListener('click', function () { close(false); })");
    expect(whatsNewUi).toContain("if (event.key === 'Escape') close(false);");
    expect(preload).toContain("'whats-new:open', options");
    expect(mainIpc).toContain('preview: !!(options && options.preview)');
    expect(main).toContain('notifyWhatsNewCard(owner, !acknowledged, version, { preview: true })');
    expect(main).toContain("require('./main/ipc/whats-new')");
    expect(main).toContain('scheduleWhatsNewPrompt');
    expect(main).toContain('acknowledgeWhatsNewWindow');
    expect(main).toContain('if (acknowledged)');
    expect(main).toContain("setSetting('whatsNewWidgetDismissedVersion', normalized)");
    expect(renderer).toContain('whatsNewCardPreview');
    expect(renderer).toContain('openWhatsNew({ preview: whatsNewCardPreview })');
    expect(panelLayout).toContain("'whats-new-card'");
    expect(pkg.build.files).toContain('WHATSNEW/**/*');
  });
});
