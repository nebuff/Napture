(function () {
  'use strict';

  // Step by step report form. All state stays in memory. User text is only
  // ever written with textContent, never innerHTML.

  var DEFAULT_SECURITY_URL = 'https://github.com/nebuff/Napture/security/advisories/new';
  var ISSUES_FALLBACK_URL = 'https://github.com/nebuff/Napture/issues';
  var MAX_SCREENSHOT_BYTES = 5 * 1024 * 1024;
  var QUESTION_STEPS = 6;

  var STEP_ORDER = ['affected', 'security', 'kind', 'details', 'environment', 'contact', 'review', 'done'];
  var REVIEW_INDEX = 6;
  var DONE_INDEX = 7;

  var LIMITS = {
    titleMin: 4,
    titleMax: 120,
    affectedOtherMin: 2,
    detailsMin: 3,
    featureWantMin: 10,
    featureWhyMin: 5,
    versionMax: 40,
    osMin: 2,
    osMax: 80
  };

  var AFFECTED_TEXT = {
    browser: 'Napture browser itself',
    website: 'Napture website',
    extension: 'An extension',
    other: 'Something else'
  };

  function $(id) {
    return document.getElementById(id);
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function trimmedLength(value) {
    return typeof value === 'string' ? value.trim().length : 0;
  }

  function formatSize(bytes) {
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    if (bytes >= 1024) return Math.round(bytes / 1024) + ' KB';
    return bytes + ' B';
  }

  var form = $('report-form');
  if (!form) return;

  var steps = Array.prototype.slice.call(form.querySelectorAll('.report-step'));
  var backBtn = $('back-btn');
  var nextBtn = $('next-btn');
  var actions = $('report-actions');
  var progress = $('report-progress');
  var progressLabel = $('progress-label');
  var progressFill = $('progress-fill');
  var progressDots = Array.prototype.slice.call(document.querySelectorAll('#progress-dots .progress-dot'));
  var statusEl = $('form-status');

  var screenshotInput = $('screenshot');
  var screenshotPreview = $('screenshot-preview');
  var screenshotImage = $('screenshot-image');
  var screenshotName = $('screenshot-name');
  var screenshotTrigger = $('screenshot-trigger');
  var screenshotError = $('screenshot-error');
  var turnstileWrap = $('turnstile-wrap');
  var turnstileError = $('turnstile-error');

  function freshState() {
    return {
      step: 0,
      affected: null,
      affectedOther: '',
      isSecurity: null,
      kind: null,
      title: '',
      bug: { steps: '', expected: '', actual: '' },
      feature: { want: '', why: '' },
      version: '',
      versionUnsure: false,
      os: '',
      screenshot: null,
      name: '',
      contact: '',
      turnstileToken: '',
      submitting: false
    };
  }

  var state = freshState();
  var config = {
    reportEnabled: true,
    turnstileEnabled: false,
    turnstileSiteKey: null,
    securityUrl: DEFAULT_SECURITY_URL
  };
  var turnstileWidgetId = null;
  var turnstileScriptState = 'idle';

  // ---- Status line -------------------------------------------------------

  function showStatus(message, kind) {
    statusEl.textContent = message;
    statusEl.className = 'form-status is-' + (kind || 'info');
    statusEl.hidden = false;
  }

  function clearStatus() {
    statusEl.textContent = '';
    statusEl.className = 'form-status';
    statusEl.hidden = true;
  }

  // ---- Validation mirror (the server validates again) --------------------

  function isStepValid(index) {
    var name = STEP_ORDER[index];

    if (name === 'affected') {
      if (!state.affected) return false;
      if (state.affected === 'other') return trimmedLength(state.affectedOther) >= LIMITS.affectedOtherMin;
      return true;
    }

    if (name === 'security') return state.isSecurity === false;
    if (name === 'kind') return state.kind === 'bug' || state.kind === 'feature';

    if (name === 'details') {
      var titleLength = trimmedLength(state.title);
      if (titleLength < LIMITS.titleMin || titleLength > LIMITS.titleMax) return false;
      if (state.kind === 'feature') {
        return trimmedLength(state.feature.want) >= LIMITS.featureWantMin &&
          trimmedLength(state.feature.why) >= LIMITS.featureWhyMin;
      }
      return trimmedLength(state.bug.steps) >= LIMITS.detailsMin &&
        trimmedLength(state.bug.expected) >= LIMITS.detailsMin &&
        trimmedLength(state.bug.actual) >= LIMITS.detailsMin;
    }

    if (name === 'environment') {
      if (!state.versionUnsure) {
        var versionLength = trimmedLength(state.version);
        if (versionLength < 1 || versionLength > LIMITS.versionMax) return false;
      }
      var osLength = trimmedLength(state.os);
      return osLength >= LIMITS.osMin && osLength <= LIMITS.osMax;
    }

    if (name === 'contact') {
      if (config.turnstileEnabled && !state.turnstileToken) return false;
      if (trimmedLength(state.name) > 80 || trimmedLength(state.contact) > 160) return false;
      return true;
    }

    if (name === 'review') return !state.submitting && config.reportEnabled;
    return false;
  }

  // ---- Navigation and progress -------------------------------------------

  function currentStepName() {
    return STEP_ORDER[state.step];
  }

  function currentStepEl() {
    return steps[state.step];
  }

  function updateProgress() {
    var name = currentStepName();
    if (name === 'done') {
      progress.hidden = true;
      return;
    }
    progress.hidden = false;
    var isReview = name === 'review';
    progressLabel.textContent = isReview ? 'Review' : 'Step ' + (state.step + 1) + ' of ' + QUESTION_STEPS;
    var percent = isReview ? 100 : ((state.step + 1) / QUESTION_STEPS) * 100;
    progressFill.style.width = percent + '%';
    progressDots.forEach(function (dot, i) {
      dot.classList.toggle('is-done', isReview ? true : i < state.step);
      dot.classList.toggle('is-current', isReview ? false : i === state.step);
    });
  }

  function updateActions() {
    var name = currentStepName();
    if (name === 'done') {
      actions.hidden = true;
      return;
    }
    actions.hidden = false;
    backBtn.hidden = state.step === 0;
    backBtn.disabled = state.submitting;
    nextBtn.setAttribute('aria-busy', state.submitting ? 'true' : 'false');

    if (state.submitting) {
      nextBtn.textContent = 'Sending…';
    } else if (name === 'review') {
      nextBtn.textContent = 'Submit report';
    } else if (name === 'contact') {
      nextBtn.textContent = 'Review';
    } else {
      nextBtn.textContent = 'Next';
    }

    nextBtn.disabled = state.submitting || (state.step <= REVIEW_INDEX && !isStepValid(state.step));
  }

  function refresh() {
    updateActions();
  }

  function goTo(index, options) {
    var opts = options || {};
    if (index < 0 || index >= STEP_ORDER.length) return;

    state.step = index;
    steps.forEach(function (el, i) {
      el.hidden = i !== index;
    });

    if (!opts.keepStatus) clearStatus();
    if (STEP_ORDER[index] === 'details') applyKind();
    if (STEP_ORDER[index] === 'review') renderReview();

    updateProgress();
    updateActions();

    if (!opts.noFocus) {
      var heading = currentStepEl().querySelector('h2');
      if (heading) {
        try {
          heading.focus({ preventScroll: true });
        } catch (error) {
          heading.focus();
        }
      }
    }

    if (!opts.noScroll && window.scrollY > 48) {
      try {
        window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
      } catch (error) {
        window.scrollTo(0, 0);
      }
    }
  }

  // ---- Choice cards -------------------------------------------------------

  function selectOption(field, value) {
    var buttons = form.querySelectorAll('.option-btn[data-field="' + field + '"]');
    Array.prototype.forEach.call(buttons, function (btn) {
      var selected = btn.getAttribute('data-value') === value;
      btn.classList.toggle('selected', selected);
      btn.setAttribute('aria-checked', selected ? 'true' : 'false');
    });

    if (field === 'affected') {
      state.affected = value;
      $('affected-other-wrap').hidden = value !== 'other';
      if (value === 'other') {
        try {
          $('affected-other').focus();
        } catch (error) {
          // Ignore focus errors on old browsers.
        }
      }
    } else if (field === 'isSecurity') {
      state.isSecurity = value === 'yes' ? true : (value === 'no' ? false : null);
      $('security-note').hidden = state.isSecurity !== true;
      if (state.isSecurity === true) {
        clearStatus();
      }
    } else if (field === 'kind') {
      state.kind = value;
      applyKind();
    }

    refresh();
  }

  function applyKind() {
    var isFeature = state.kind === 'feature';
    $('bug-fields').hidden = isFeature;
    $('feature-fields').hidden = !isFeature;
    $('step-details-title').textContent = isFeature ? 'Tell us your idea' : 'What happened?';
    $('step-details-help').textContent = isFeature
      ? 'Start with a short title, then tell us what you want and why it would help.'
      : 'Start with a short title, then tell us what you did, what you expected and what happened instead.';
  }

  Array.prototype.forEach.call(form.querySelectorAll('.option-btn'), function (btn) {
    btn.addEventListener('click', function () {
      selectOption(btn.getAttribute('data-field'), btn.getAttribute('data-value'));
    });
  });

  // ---- Text fields --------------------------------------------------------

  $('affected-other').addEventListener('input', function (event) {
    state.affectedOther = event.target.value;
    refresh();
  });

  $('title').addEventListener('input', function (event) {
    state.title = event.target.value;
    $('title-count').textContent = String(event.target.value.length);
    refresh();
  });

  $('steps').addEventListener('input', function (event) {
    state.bug.steps = event.target.value;
    refresh();
  });

  $('expected').addEventListener('input', function (event) {
    state.bug.expected = event.target.value;
    refresh();
  });

  $('actual').addEventListener('input', function (event) {
    state.bug.actual = event.target.value;
    refresh();
  });

  $('want').addEventListener('input', function (event) {
    state.feature.want = event.target.value;
    refresh();
  });

  $('why').addEventListener('input', function (event) {
    state.feature.why = event.target.value;
    refresh();
  });

  $('version').addEventListener('input', function (event) {
    state.version = event.target.value;
    refresh();
  });

  $('version-unsure').addEventListener('change', function (event) {
    state.versionUnsure = event.target.checked;
    $('version').disabled = event.target.checked;
    refresh();
  });

  $('os').addEventListener('input', function (event) {
    state.os = event.target.value;
    refresh();
  });

  $('name').addEventListener('input', function (event) {
    state.name = event.target.value;
    refresh();
  });

  $('contact').addEventListener('input', function (event) {
    state.contact = event.target.value;
    refresh();
  });

  // ---- Screenshot ---------------------------------------------------------

  function showScreenshotError(message) {
    screenshotError.textContent = message;
    screenshotError.hidden = false;
  }

  function clearScreenshotError() {
    screenshotError.textContent = '';
    screenshotError.hidden = true;
  }

  function revokePreview() {
    if (state.screenshot && state.screenshot.previewUrl) {
      try {
        URL.revokeObjectURL(state.screenshot.previewUrl);
      } catch (error) {
        // Nothing to clean up.
      }
    }
  }

  function clearScreenshotSelection() {
    revokePreview();
    state.screenshot = null;
    screenshotPreview.hidden = true;
    screenshotImage.removeAttribute('src');
    screenshotName.textContent = '';
    screenshotTrigger.textContent = 'Choose a screenshot';
    screenshotInput.value = '';
  }

  function setScreenshot(file) {
    revokePreview();
    var previewUrl = '';
    try {
      previewUrl = URL.createObjectURL(file);
    } catch (error) {
      previewUrl = '';
    }
    state.screenshot = {
      file: file,
      name: file.name || 'screenshot',
      size: file.size,
      previewUrl: previewUrl
    };
    if (previewUrl) screenshotImage.src = previewUrl;
    screenshotName.textContent = state.screenshot.name + ' (' + formatSize(file.size) + ')';
    screenshotPreview.hidden = false;
    screenshotTrigger.textContent = 'Choose a different screenshot';
    refresh();
  }

  screenshotInput.addEventListener('change', function () {
    clearScreenshotError();
    var file = screenshotInput.files && screenshotInput.files[0];
    if (!file) {
      clearScreenshotSelection();
      refresh();
      return;
    }

    var name = file.name || '';
    var type = String(file.type || '').toLowerCase();
    var isPngOrJpeg = type === 'image/png' || type === 'image/jpeg';
    var nameLooksRight = /\.(png|jpe?g)$/i.test(name);
    var typeIsEmpty = type === '';

    if (!(isPngOrJpeg || (typeIsEmpty && nameLooksRight))) {
      showScreenshotError('Only PNG and JPG images are accepted.');
      clearScreenshotSelection();
      refresh();
      return;
    }
    if (file.size === 0) {
      showScreenshotError('That file is empty. Choose another screenshot.');
      clearScreenshotSelection();
      refresh();
      return;
    }
    if (file.size > MAX_SCREENSHOT_BYTES) {
      showScreenshotError('The screenshot must be 5 MB or smaller.');
      clearScreenshotSelection();
      refresh();
      return;
    }

    setScreenshot(file);
  });

  $('screenshot-remove').addEventListener('click', function () {
    clearScreenshotError();
    clearScreenshotSelection();
    refresh();
  });

  // ---- Turnstile (only when the server has both keys set) -----------------

  function showTurnstileError(message) {
    turnstileError.textContent = message;
    turnstileError.hidden = false;
  }

  function clearTurnstileError() {
    turnstileError.textContent = '';
    turnstileError.hidden = true;
  }

  function renderTurnstile() {
    if (!config.turnstileSiteKey) return;
    if (!window.turnstile || typeof window.turnstile.render !== 'function') return;
    if (turnstileWidgetId !== null) return;
    try {
      turnstileWidgetId = window.turnstile.render('#turnstile-widget', {
        sitekey: config.turnstileSiteKey,
        theme: 'dark',
        callback: function (token) {
          state.turnstileToken = typeof token === 'string' ? token : '';
          clearTurnstileError();
          refresh();
        },
        'expired-callback': function () {
          state.turnstileToken = '';
          refresh();
        },
        'error-callback': function () {
          state.turnstileToken = '';
          showTurnstileError('The spam check failed. Please try again.');
          refresh();
        }
      });
    } catch (error) {
      showTurnstileError('The spam check could not start. Refresh the page and try again.');
    }
  }

  function resetTurnstile() {
    state.turnstileToken = '';
    if (window.turnstile && turnstileWidgetId !== null && typeof window.turnstile.reset === 'function') {
      try {
        window.turnstile.reset(turnstileWidgetId);
      } catch (error) {
        // The next submit will show the spam check error.
      }
    }
  }

  function setupTurnstile() {
    turnstileWrap.hidden = false;
    if (window.turnstile && typeof window.turnstile.render === 'function') {
      renderTurnstile();
      return;
    }
    if (turnstileScriptState !== 'idle') return;
    turnstileScriptState = 'loading';

    var script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.onload = function () {
      turnstileScriptState = 'loaded';
      renderTurnstile();
    };
    script.onerror = function () {
      turnstileScriptState = 'error';
      showTurnstileError('The spam check could not load. Refresh the page and try again.');
    };
    document.head.appendChild(script);
  }

  // ---- Config -------------------------------------------------------------

  function applySecurityLinks() {
    var links = document.querySelectorAll('[data-security-link]');
    Array.prototype.forEach.call(links, function (link) {
      link.setAttribute('href', config.securityUrl);
    });
  }

  function loadConfig() {
    if (typeof window.fetch !== 'function') return;
    window.fetch('/api/config', { headers: { Accept: 'application/json' } })
      .then(function (response) {
        return response.ok ? response.json() : null;
      })
      .then(function (data) {
        if (!data || typeof data !== 'object') return;
        config.reportEnabled = data.reportEnabled !== false;
        config.turnstileEnabled = data.turnstileEnabled === true &&
          typeof data.turnstileSiteKey === 'string' && data.turnstileSiteKey.length > 0;
        config.turnstileSiteKey = config.turnstileEnabled ? data.turnstileSiteKey : null;
        if (typeof data.securityUrl === 'string' && /^https:\/\//.test(data.securityUrl)) {
          config.securityUrl = data.securityUrl;
        }
        applySecurityLinks();
        if (config.turnstileEnabled) setupTurnstile();
        refresh();
      })
      .catch(function () {
        // The form still works offline; submit shows a clear error.
      });
  }

  // ---- Review -------------------------------------------------------------

  function addReviewRow(summary, label, value, gotoStep) {
    var row = document.createElement('div');
    row.className = 'review-row';

    var body = document.createElement('div');
    body.className = 'review-body';

    var labelEl = document.createElement('span');
    labelEl.className = 'review-label';
    labelEl.textContent = label;

    var valueEl = document.createElement('span');
    valueEl.className = 'review-value';
    valueEl.textContent = value;

    body.appendChild(labelEl);
    body.appendChild(valueEl);
    row.appendChild(body);

    if (typeof gotoStep === 'number') {
      var edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'review-edit';
      edit.textContent = 'Edit';
      edit.setAttribute('data-goto', String(gotoStep));
      edit.setAttribute('aria-label', 'Edit ' + label.toLowerCase());
      row.appendChild(edit);
    }
    summary.appendChild(row);
  }

  function renderReview() {
    var summary = $('review-summary');
    while (summary.firstChild) summary.removeChild(summary.firstChild);

    var affected = AFFECTED_TEXT[state.affected] || 'Not chosen';
    if (state.affected === 'other' && trimmedLength(state.affectedOther) > 0) {
      affected = 'Something else: ' + state.affectedOther.trim();
    }
    addReviewRow(summary, 'What is affected', affected, 0);

    addReviewRow(summary, 'Kind of report', state.kind === 'feature' ? 'Feature idea' : 'Bug', 2);
    addReviewRow(summary, 'Title', state.title.trim(), 3);

    if (state.kind === 'feature') {
      addReviewRow(summary, 'What you want', state.feature.want.trim(), 3);
      addReviewRow(summary, 'Why you want it', state.feature.why.trim(), 3);
    } else {
      addReviewRow(summary, 'What you did', state.bug.steps.trim(), 3);
      addReviewRow(summary, 'What you expected', state.bug.expected.trim(), 3);
      addReviewRow(summary, 'What happened instead', state.bug.actual.trim(), 3);
    }

    addReviewRow(summary, 'Napture version', state.versionUnsure ? 'Not sure' : state.version.trim(), 4);
    addReviewRow(summary, 'Operating system', state.os.trim(), 4);
    addReviewRow(
      summary,
      'Screenshot',
      state.screenshot ? state.screenshot.name + ' (' + formatSize(state.screenshot.size) + ')' : 'No screenshot',
      4
    );
    addReviewRow(summary, 'Name or handle', trimmedLength(state.name) > 0 ? state.name.trim() : 'Not given', 5);
    addReviewRow(summary, 'Contact', trimmedLength(state.contact) > 0 ? state.contact.trim() : 'Not given', 5);

    if (!config.reportEnabled) {
      showStatus('Reporting is not available right now. Please try again later.', 'info');
    }
  }

  $('review-summary').addEventListener('click', function (event) {
    var target = event.target;
    while (target && target !== this) {
      if (target.getAttribute && target.getAttribute('data-goto') !== null) {
        var index = Number.parseInt(target.getAttribute('data-goto'), 10);
        if (Number.isFinite(index)) goTo(index);
        return;
      }
      target = target.parentNode;
    }
  });

  // ---- Submit -------------------------------------------------------------

  function buildDetails() {
    if (state.kind === 'feature') {
      return { want: state.feature.want, why: state.feature.why };
    }
    return { steps: state.bug.steps, expected: state.bug.expected, actual: state.bug.actual };
  }

  function readFileBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var result = typeof reader.result === 'string' ? reader.result : '';
        var comma = result.indexOf(',');
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = function () {
        reject(new Error('The screenshot could not be read.'));
      };
      reader.readAsDataURL(file);
    });
  }

  function showDone(data) {
    var link = $('issue-link');
    var issueUrl = typeof data.issueUrl === 'string' && /^https:\/\/github\.com\//.test(data.issueUrl)
      ? data.issueUrl
      : ISSUES_FALLBACK_URL;
    link.href = issueUrl;
    link.textContent = data.issueNumber
      ? 'View issue #' + data.issueNumber + ' on GitHub →'
      : 'View the issue on GitHub →';

    $('done-title').textContent = 'Report sent';
    $('done-text').textContent = 'Thank you. Your report is now a public issue on GitHub. The maintainers will see it there.';

    var note = $('done-screenshot-note');
    if (state.screenshot && data.screenshotUploaded === false) {
      note.textContent = 'Your screenshot could not be attached automatically. You can add it to the issue on GitHub.';
      note.hidden = false;
    } else {
      note.hidden = true;
    }

    clearStatus();
    goTo(DONE_INDEX);
  }

  function submitReport() {
    if (state.submitting) return;
    state.submitting = true;
    clearStatus();
    updateActions();
    showStatus('Sending your report to GitHub…', 'info');

    var payload = {
      affected: state.affected,
      affectedOther: state.affected === 'other' ? state.affectedOther : '',
      isSecurity: state.isSecurity === true,
      kind: state.kind,
      title: state.title,
      details: buildDetails(),
      version: state.versionUnsure ? '' : state.version,
      versionUnsure: state.versionUnsure === true,
      os: state.os,
      name: state.name,
      contact: state.contact,
      turnstileToken: state.turnstileToken || '',
      screenshot: null
    };

    var prepare = state.screenshot
      ? readFileBase64(state.screenshot.file).then(function (base64) {
          payload.screenshot = { name: state.screenshot.name, dataBase64: base64 };
        })
      : Promise.resolve();

    prepare
      .then(function () {
        return window.fetch('/api/report', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(payload)
        });
      })
      .then(function (response) {
        return response.json().catch(function () {
          return null;
        }).then(function (data) {
          return { response: response, data: data };
        });
      })
      .then(function (result) {
        var response = result.response;
        var data = result.data || {};
        state.submitting = false;

        if (response.ok && data.ok) {
          showDone(data);
          return;
        }

        if (data.code === 'SECURITY_REDIRECT') {
          // Should not happen from this UI, but never treat it as a normal error.
          state.isSecurity = true;
          selectOption('isSecurity', 'yes');
          goTo(1);
          showStatus(data.message || 'Security issues are handled privately. Please use the private link.', 'info');
          return;
        }

        updateActions();
        if (config.turnstileEnabled) resetTurnstile();
        var message = typeof data.message === 'string' && data.message
          ? data.message
          : 'The report could not be sent. Please try again.';
        showStatus(message, 'error');
      })
      .catch(function () {
        state.submitting = false;
        updateActions();
        if (config.turnstileEnabled) resetTurnstile();
        showStatus('Could not reach the server. Check your connection and try again.', 'error');
      });
  }

  // ---- Reset --------------------------------------------------------------

  function resetAll() {
    clearScreenshotError();
    clearScreenshotSelection();
    form.reset();
    state = freshState();
    turnstileWidgetId = null;

    Array.prototype.forEach.call(form.querySelectorAll('.option-btn'), function (btn) {
      btn.classList.remove('selected');
      btn.setAttribute('aria-checked', 'false');
    });
    $('version').disabled = false;
    $('affected-other-wrap').hidden = true;
    $('security-note').hidden = true;
    $('title-count').textContent = '0';
    $('turnstile-widget').textContent = '';
    turnstileWrap.hidden = !config.turnstileEnabled;
    clearStatus();
    clearTurnstileError();
    applyKind();
    if (config.turnstileEnabled) {
      setupTurnstile();
    }
    goTo(0);
  }

  // ---- Events -------------------------------------------------------------

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (state.submitting) return;

    if (state.step === REVIEW_INDEX) {
      if (config.reportEnabled) submitReport();
      return;
    }
    if (state.step <= 5) {
      if (!isStepValid(state.step)) {
        updateActions();
        return;
      }
      goTo(state.step + 1);
    }
  });

  backBtn.addEventListener('click', function () {
    if (state.submitting) return;
    if (state.step > 0) goTo(state.step - 1);
  });

  $('done-again-btn').addEventListener('click', function () {
    resetAll();
  });

  // ---- Start --------------------------------------------------------------

  applyKind();
  goTo(0, { noFocus: true, noScroll: true });
  loadConfig();
})();
