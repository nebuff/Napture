// Setup page script. Values arrive in the JSON block #page-data.
var PAGE_DATA = JSON.parse(document.getElementById('page-data').textContent);

(function () {
  var DATA = PAGE_DATA.payload;
  var STEP_COUNT = 6;
  var FINAL_STEP = STEP_COUNT - 1;
  var state = {
    step: 0,
    layout: PAGE_DATA.defaultLayoutId,
    widgets: { pinned: true, bookmarks: true, activeWidgets: true, downloads: true, history: true },
    experience: Object.assign({ preset: PAGE_DATA.defaultExperiencePreset }, DATA.experienceDefaults),
    importTypes: { bookmarks: true, history: true, cookies: false },
    importTarget: null,
    busy: false
  };

  var screens = Array.prototype.slice.call(document.querySelectorAll('[data-screen]'));
  var dots = Array.prototype.slice.call(document.querySelectorAll('.ob-dot'));
  var stepCount = document.getElementById('step-count');
  var startButton = document.getElementById('start');
  var footer = document.getElementById('footer');
  var dotsRow = document.getElementById('dots');
  var backButton = document.getElementById('back');
  var nextButton = document.getElementById('next');
  var status = document.getElementById('status');
  var experienceDesc = document.getElementById('experience-desc');
  var overlay = document.getElementById('overlay');
  var overlayTitle = document.getElementById('overlay-title');
  var overlayDesc = document.getElementById('overlay-desc');
  var overlaySpinner = document.getElementById('overlay-spinner');
  var overlayOk = document.getElementById('overlay-ok');
  // The welcome screen owns its own button; every later step uses the footer.
  var labels = ['', 'Next', 'Next', 'Next', 'Next', 'Start browsing'];
  // The standalone window bridge; the wizard never loads as a tab.
  var api = window.naptureOnboarding || null;

  function escapeText(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function setStatus(message, isError) {
    status.textContent = message || '';
    status.className = isError ? 'nb-error nb-u-text-xs ob-status' : 'nb-u-muted nb-u-text-xs ob-status';
  }

  // A spinning modal means work in progress (no button); otherwise it shows a
  // result and waits for the user to dismiss it.
  function showOverlay(title, desc, spinning) {
    overlayTitle.textContent = title;
    overlayDesc.textContent = desc;
    overlaySpinner.style.display = spinning === false ? 'none' : 'block';
    overlayOk.hidden = spinning !== false;
    overlay.classList.remove('is-hidden');
  }

  function hideOverlay() {
    overlay.classList.add('is-hidden');
  }

  function overlayVisible() {
    return !overlay.classList.contains('is-hidden');
  }

  function onOff(value) {
    return value ? 'On' : 'Off';
  }

  // Name the widgets that will actually appear, not just how many switches are
  // left on, so the last step matches the choices just made.
  function enabledWidgetNames() {
    var names = DATA.widgetChoices.filter(function (choice) {
      return state.widgets[choice.key];
    }).map(function (choice) {
      return choice.name;
    });
    return names.length ? names.join(', ') : 'None';
  }

  function currentExperiencePreset() {
    return DATA.experiencePresets.filter(function (entry) { return entry.id === state.experience.preset; })[0];
  }

  function cookieLabel() {
    var labels = {
      incognito: 'Block in private windows only',
      all: 'Block all third-party cookies',
      allow: 'Allow all cookies'
    };
    return labels[state.experience.blockCookies] || labels.incognito;
  }

  function importDataTypeNames() {
    if (!state.importTarget) return '';
    if (state.importTarget === 'file') return 'bookmarks';
    var names = [];
    if (state.importTypes.bookmarks) names.push('bookmarks');
    if (state.importTypes.history) names.push('history');
    if (state.importTypes.cookies) names.push('cookies and sign-ins');
    return names.join(', ');
  }

  function renderSummary() {
    var preset = DATA.presets.filter(function (entry) { return entry.id === state.layout; })[0] || DATA.presets[0];
    var engine = DATA.searchEngines.filter(function (entry) { return entry.id === state.experience.searchEngine; })[0];
    var importLabel = 'Start fresh \u2014 no import';
    if (state.importTarget) {
      if (state.importTarget === 'file') importLabel = 'Bookmarks from a file';
      else {
        var browser = DATA.browsers.filter(function (entry) { return entry.id === state.importTarget; })[0];
        importLabel = browser ? browser.name : state.importTarget;
      }
    }
    var importedTypes = importDataTypeNames();
    if (importedTypes) importLabel += ' \u2014 ' + importedTypes;
    var rows = [
      ['Panel layout', preset.name],
      ['Widgets', enabledWidgetNames()],
      ['Search engine', engine ? engine.name : state.experience.searchEngine],
      ['Ad & tracker blocker', onOff(state.experience.adBlock)],
      ['HTTPS-only mode', onOff(state.experience.httpsOnly)],
      ['Do Not Track', onOff(state.experience.doNotTrack)],
      ['Third-party cookies', cookieLabel()],
      ['Interface animations', onOff(state.experience.enableAnimations)],
      ['Import', importLabel]
    ];
    document.getElementById('summary').innerHTML = rows.map(function (row) {
      return '<div class="nb-list-item"><span class="nb-list-item__body"><span class="nb-list-item__title">' + escapeText(row[0]) + '</span></span><span class="nb-list-item__trailing nb-u-text-xs">' + escapeText(row[1]) + '</span></div>';
    }).join('');
  }

  function renderExperienceDesc() {
    var preset = currentExperiencePreset();
    experienceDesc.textContent = preset ? preset.description : '';
  }

  function render() {
    var welcome = state.step === 0;
    screens.forEach(function (screen, index) {
      if (index === state.step) screen.removeAttribute('hidden');
      else screen.setAttribute('hidden', '');
    });
    // The welcome screen has no progress row or footer: its single button is
    // the way in, and setup always continues into the configuration screens.
    footer.hidden = welcome;
    dotsRow.hidden = welcome;
    stepCount.textContent = welcome ? '' : 'Step ' + state.step + ' of ' + FINAL_STEP;
    dots.forEach(function (dot, index) {
      dot.classList.toggle('is-active', index === state.step - 1);
    });
    backButton.hidden = state.step <= 1;
    nextButton.textContent = labels[state.step];
    nextButton.disabled = state.busy;
    if (state.step === FINAL_STEP) renderSummary();
  }

  function advance() {
    if (state.busy) return;
    if (state.step < FINAL_STEP) {
      state.step += 1;
      setStatus('');
      render();
      return;
    }
    finish();
  }

  function goBack() {
    if (state.step > 1 && !state.busy) {
      state.step -= 1;
      setStatus('');
      render();
    }
  }

  // Layout and engine rows are single-choice cards: the click sets the value
  // and moves the filled check, exactly like the aria-pressed state says.
  function selectLayout(id) {
    state.layout = id;
    Array.prototype.forEach.call(document.querySelectorAll('[data-layout]'), function (card) {
      var active = card.getAttribute('data-layout') === id;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function selectEngine(id) {
    state.experience.searchEngine = id;
    Array.prototype.forEach.call(document.querySelectorAll('[data-engine]'), function (card) {
      var active = card.getAttribute('data-engine') === id;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function applyExperiencePreset(id) {
    var preset = DATA.experiencePresets.filter(function (entry) { return entry.id === id; })[0];
    if (!preset) return;
    state.experience.preset = id;
    Object.keys(preset.values).forEach(function (key) { state.experience[key] = preset.values[key]; });
    syncExperienceInputs();
    renderExperienceDesc();
    Array.prototype.forEach.call(document.querySelectorAll('[data-experience]'), function (button) {
      var active = button.getAttribute('data-experience') === id;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  function syncExperienceInputs() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-setting]'), function (input) {
      var key = input.getAttribute('data-setting');
      input.checked = state.experience[key] !== false;
    });
    document.getElementById('block-cookies').value = state.experience.blockCookies;
  }

  function choicesPayload() {
    return {
      layout: state.layout,
      widgets: state.widgets,
      experience: state.experience
    };
  }

  // Saves the choices, then lets the main process close this window and open the
  // browser. Finishing setup is the only way out.
  function leave() {
    if (!api || typeof api.finish !== 'function') {
      return Promise.reject(new Error('Napture setup bridge is unavailable'));
    }
    return api.finish(choicesPayload());
  }

  function finish() {
    if (state.busy) return;
    state.busy = true;
    setStatus('');
    showOverlay('Finishing up', 'Saving your layout and preferences\u2026', true);
    leave().then(function () {
      hideOverlay();
    }).catch(function (error) {
      state.busy = false;
      hideOverlay();
      setStatus((error && error.message) || 'Could not save your choices.', true);
      render();
    });
  }

  // The importer window that Settings uses shows progress and results here too,
  // so the wizard only waits for it and then goes back to its own window.
  function startImport(target) {
    if (state.busy) return;
    if (!api) {
      showOverlay('Import unavailable', 'This window cannot reach the importer.', false);
      return;
    }
    state.busy = true;
    state.importTarget = target;
    var pending = target === 'file'
      ? api.importBookmarksFile()
      : api.importBrowserData(target, state.importTypes);
    pending.then(function (result) {
      state.busy = false;
      if (result && result.canceled) state.importTarget = null;
    }).catch(function (error) {
      state.busy = false;
      state.importTarget = null;
      showOverlay('Import failed', (error && error.message) || 'The import could not start.', false);
    });
  }

  document.getElementById('layout-grid').addEventListener('click', function (event) {
    var card = event.target.closest('[data-layout]');
    if (card) selectLayout(card.getAttribute('data-layout'));
  });

  document.getElementById('engine-grid').addEventListener('click', function (event) {
    var card = event.target.closest('[data-engine]');
    if (card) selectEngine(card.getAttribute('data-engine'));
  });

  document.getElementById('widget-list').addEventListener('change', function (event) {
    var input = event.target.closest('[data-widget]');
    if (input) state.widgets[input.getAttribute('data-widget')] = input.checked;
  });

  document.getElementById('experience-grid').addEventListener('click', function (event) {
    var button = event.target.closest('[data-experience]');
    if (button) applyExperiencePreset(button.getAttribute('data-experience'));
  });

  Array.prototype.forEach.call(document.querySelectorAll('[data-setting]'), function (input) {
    input.addEventListener('change', function () {
      state.experience[input.getAttribute('data-setting')] = input.checked;
      Array.prototype.forEach.call(document.querySelectorAll('[data-experience]'), function (button) {
        button.classList.remove('is-active');
        button.setAttribute('aria-pressed', 'false');
      });
    });
  });

  document.getElementById('block-cookies').addEventListener('change', function (event) {
    state.experience.blockCookies = event.target.value;
  });

  Array.prototype.forEach.call(document.querySelectorAll('[data-import]'), function (input) {
    input.addEventListener('change', function () {
      state.importTypes[input.getAttribute('data-import')] = input.checked;
    });
  });

  document.getElementById('browser-grid').addEventListener('click', function (event) {
    var button = event.target.closest('[data-browser]');
    if (button) startImport(button.getAttribute('data-browser'));
  });

  document.getElementById('import-file').addEventListener('click', function () {
    startImport('file');
  });

  startButton.addEventListener('click', advance);
  backButton.addEventListener('click', goBack);
  nextButton.addEventListener('click', advance);

  overlayOk.addEventListener('click', hideOverlay);

  // Closing the window asks the main process to close it; there is no skip
  // action in the wizard itself.
  var closeButton = document.getElementById('close');
  if (closeButton && api && typeof api.closeWindow === 'function') {
    closeButton.addEventListener('click', function () { api.closeWindow(); });
  }
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    // A finished import waits for dismissal; a running one does not. Setup
    // itself has no keyboard shortcut out.
    if (overlayVisible() && !overlayOk.hidden) hideOverlay();
  });

  renderExperienceDesc();
  syncExperienceInputs();
  render();
})();
