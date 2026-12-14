const {
  icon,
  button,
  iconButton,
  switchControl,
  navItem,
  nav,
  sidebar,
  segmented,
  searchField,
  emptyState
} = require('../../napture/src/components/elements');

describe('Global elements library', () => {
  it('renders design-system button variants and keeps attributes escaped', () => {
    const html = button({
      label: 'Save & close',
      variant: 'primary',
      size: 'sm',
      id: 'save',
      attrs: { 'data-mode': 'a"b', hidden: true }
    });

    expect(html).toContain('class="nb-btn nb-btn--primary nb-btn--sm"');
    expect(html).toContain('id="save"');
    expect(html).toContain('data-mode="a&quot;b"');
    expect(html).toContain('hidden');
    expect(html).toContain('Save &amp; close');
  });

  it('requires an accessible name for icon-only buttons', () => {
    const html = button({ icon: 'x', iconOnly: true, label: 'Close' });
    expect(html).toContain('nb-btn--icon');
    expect(html).toContain('aria-label="Close"');
    expect(html).toContain('<svg');
    expect(iconButton({ icon: 'x', label: 'Close' })).toContain('nb-icon-btn');
  });

  it('builds switches that match the design system selectors', () => {
    const html = switchControl({ id: 'setting', checked: true, attrs: { 'data-setting': 'adBlock' } });
    expect(html).toMatch(/^<label class="nb-switch"/);
    expect(html).toContain('<input type="checkbox" id="setting" checked data-setting="adBlock">');
    expect(html).toContain('<span class="nb-switch__track" aria-hidden="true"></span>');

    // Inside another label (settings rows) the switch must not nest <label>.
    expect(switchControl({ wrapper: 'span' })).toMatch(/^<span class="nb-switch"/);
  });

  it('renders nav rows and the shared sidebar shell', () => {
    const html = sidebar({
      title: 'Downloads',
      icon: 'downloads',
      ariaLabel: 'Download filters',
      items: [
        { label: 'All', icon: 'downloads', active: true, id: 'nav-all', attrs: { 'data-filter': 'all' }, badge: { text: 4, id: 'badge-all' } },
        { label: 'Open folder', icon: 'folder', id: 'btn-open-folder' }
      ],
      footer: 'Saved on this computer'
    });

    expect(html).toContain('class="nb-sidebar"');
    expect(html).toContain('class="nb-sidebar__header"');
    expect(html).toContain('class="nb-nav nb-scroll"');
    expect(html).toContain('aria-label="Download filters"');
    expect(html).toContain('class="nb-nav__item is-active"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('id="badge-all">4</span>');
    expect(html).toContain('class="nb-sidebar__footer"');
    expect(html).toContain('Saved on this computer');
  });

  it('supports button nav rows for rails', () => {
    const html = navItem({ tag: 'button', label: 'Welcome', icon: 'check', active: true, attrs: { 'data-step-label': 0 } });
    expect(html).toMatch(/^<button type="button" class="nb-nav__item is-active"/);
    expect(html).toContain('aria-current="step"');
  });

  it('wraps nav items in a labelled navigation region', () => {
    const html = nav({ ariaLabel: 'Steps', items: [{ label: 'One' }, { label: 'Two', active: true }] });
    expect(html).toContain('<nav aria-label="Steps">');
    expect(html).toContain('<ul class="nb-nav nb-scroll">');
    expect(html).toContain('is-active');
  });

  it('builds segmented controls with pressed state', () => {
    const html = segmented({
      id: 'experience-grid',
      ariaLabel: 'Privacy preset',
      items: [{ label: 'Balanced', active: true, attrs: { 'data-experience': 'balanced' } }]
    });
    expect(html).toContain('class="nb-segmented"');
    expect(html).toContain('id="experience-grid"');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('data-experience="balanced"');
    expect(html).not.toContain('role="group" aria-pressed');
  });

  it('builds one shared search field with a leading icon and unstyled inner input', () => {
    const html = searchField({
      id: 'search-filter',
      placeholder: 'Search "settings"',
      label: 'Search settings',
      className: 'search-field',
      attrs: { 'data-scope': 'settings' }
    });

    expect(html).toContain('class="nb-input-group search-field"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('class="nb-input"');
    expect(html).toContain('id="search-filter"');
    expect(html).toContain('placeholder="Search &quot;settings&quot;"');
    expect(html).toContain('aria-label="Search settings"');
    expect(html).toContain('data-scope="settings"');
    expect(html).toContain('autocomplete="off"');
  });

  it('builds empty states and escapes user-facing copy', () => {
    const html = emptyState({ icon: 'search', title: 'No <results>', description: 'Try “cats”' });
    expect(html).toContain('class="nb-empty"');
    expect(html).toContain('No &lt;results&gt;');
    expect(html).toContain('Try “cats”');
  });

  it('renders registry icons and accepts raw markup for one-offs', () => {
    expect(icon('search')).toContain('<circle cx="11" cy="11" r="8"></circle>');
    expect(icon('<path d="M1 2"></path>', { size: 20 })).toContain('width="20"');
  });
});
