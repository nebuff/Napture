// Permission prompt overlay.
//
// The card is rendered in its own WebContentsView above the active page. The
// main process sends one prompt at a time and waits for `respondPermission`;
// device previews are real media streams, which the main process auto-grants
// for this overlay only.

(function () {
  const card = document.getElementById('permission-card');
  const hostEl = document.getElementById('permission-host');
  const wantsEl = document.getElementById('permission-wants-to');
  const iconEl = document.getElementById('permission-icon');
  const labelEl = document.getElementById('permission-label');
  const panelEl = document.getElementById('permission-device-panel');
  const previewEl = document.getElementById('permission-preview');
  const audioEl = document.getElementById('permission-audio');
  const videoEl = document.getElementById('permission-video');
  const previewChip = document.getElementById('permission-preview-chip');
  const previewLabel = document.getElementById('permission-preview-label');
  const meterFill = document.getElementById('permission-meter-fill');
  const selectEl = document.getElementById('permission-device-select');
  const actionsEl = document.getElementById('permission-actions');
  const closeBtn = document.getElementById('permission-close');
  const sharePanel = document.getElementById('permission-share-panel');
  const shareScreenBtn = document.getElementById('permission-share-screen');
  const shareScreenLabel = document.getElementById('permission-share-screen-label');
  const shareTabBtn = document.getElementById('permission-share-tab');
  const shareTabLabel = document.getElementById('permission-share-tab-label');
  const shareCancelBtn = document.getElementById('permission-share-cancel');
  const tabPanel = document.getElementById('permission-tab-panel');
  const tabHeading = document.getElementById('permission-tab-heading');
  const tabListEl = document.getElementById('permission-tab-list');
  const tabEmpty = document.getElementById('permission-tab-empty');

  if (!card) return;

  const ICONS = {
    camera: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="6" width="14" height="12" rx="2"></rect><polygon points="16 10 22 7 22 17 16 14"></polygon></svg>',
    microphone: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" y1="19" x2="12" y2="23"></line><line x1="8" y1="23" x2="16" y2="23"></line></svg>',
    notifications: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.7 21a2 2 0 0 1-3.4 0"></path></svg>',
    geolocation: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"></path><circle cx="12" cy="10" r="3"></circle></svg>',
    clipboard: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"></path><rect x="8" y="2" width="8" height="4" rx="1" ry="1"></rect></svg>',
    bluetooth: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m7 7 10 10-5 4V3l5 4L7 17"></path></svg>',
    'encrypted-media': '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"></rect><path d="m10 9 5 3-5 3z"></path></svg>',
    nfc: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8.5a8 8 0 0 0 0 7"></path><path d="M9.5 6a12 12 0 0 0 0 12"></path><path d="M13 3.5a16 16 0 0 1 0 17"></path><path d="M16.5 2v2"></path></svg>',
    screen: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="13" rx="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>',
    'extension-install': '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4a2 2 0 0 0-2 2v4h1.5a2.5 2.5 0 0 1 0 5H2v4a2 2 0 0 0 2 2h4v-1.5a2.5 2.5 0 0 1 5 0V22h4a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5z"></path></svg>'
  };

  let current = null;
  let answered = false;
  let previewStream = null;
  let previewing = false;

  function api() {
    return window.naptureAPI || {};
  }

  function translate(key) {
    if (api().translate) return api().translate(key);
    return key;
  }

  function sendHeight() {
    const height = Math.ceil((card.getBoundingClientRect ? card.getBoundingClientRect().height : 0) + 24);
    if (api().setPermissionPromptHeight) {
      api().setPermissionPromptHeight(Math.max(160, height));
    }
  }

  function stopPreview() {
    previewing = false;
    if (previewStream) {
      for (const track of previewStream.getTracks()) {
        try { track.stop(); } catch (e) {}
      }
      previewStream = null;
    }
    if (videoEl) videoEl.srcObject = null;
    if (meterFill) meterFill.style.width = '0%';
    if (previewLabel && current) previewLabel.textContent = current.labels.preview;
  }

  function selectedDeviceId() {
    return selectEl && selectEl.value ? selectEl.value : '';
  }

  async function startCameraPreview() {
    stopPreview();
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') return false;
    const deviceId = selectedDeviceId();
    const constraints = {
      video: deviceId ? { deviceId: { exact: deviceId } } : true,
      audio: false
    };
    try {
      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      previewStream = stream;
      previewing = true;
      if (videoEl) {
        videoEl.srcObject = stream;
        try { await videoEl.play(); } catch (e) {}
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  async function toggleCameraPreview() {
    if (previewing) {
      stopPreview();
      if (previewLabel) previewLabel.textContent = current ? current.labels.preview : translate('permission_preview');
      return;
    }
    const started = await startCameraPreview();
    if (started) {
      if (previewLabel) previewLabel.textContent = current ? current.labels.stopPreview : translate('permission_stop_preview');
      refreshDeviceLabels();
    }
  }

  function renderDeviceOptions(devices) {
    if (!selectEl || !current) return;
    const previousValue = selectEl.value;
    const kind = current.deviceKind;
    const fallbackLabel = kind === 'videoinput' ? current.labels.camera : current.labels.microphone;
    const rows = Array.isArray(devices) ? devices : [];
    const options = [];
    if (kind === 'audioinput') {
      options.push({ value: '', label: current.labels.systemDefault });
    }
    rows.forEach((device, index) => {
      if (!device || !device.deviceId) return;
      options.push({
        value: device.deviceId,
        label: String(device.label || '').trim() || `${fallbackLabel} ${index + 1}`
      });
    });
    if (options.length === 0 || (kind === 'videoinput' && options.length === 0)) {
      options.push({ value: '', label: `${fallbackLabel} 1` });
    }
    selectEl.innerHTML = '';
    for (const option of options) {
      const el = document.createElement('option');
      el.value = option.value;
      el.textContent = option.label;
      selectEl.appendChild(el);
    }
    if (previousValue && options.some((option) => option.value === previousValue)) {
      selectEl.value = previousValue;
    } else {
      selectEl.selectedIndex = 0;
    }
    if (current.labelTemplate) {
      const count = Math.max(1, rows.length);
      labelEl.textContent = current.labelTemplate.replace('{count}', String(count));
    }
  }

  // Device names stay hidden until a media stream exists, so refresh the rows
  // once a preview has been granted and the labels become readable.
  async function refreshDeviceLabels() {
    if (!current || !current.deviceKind) return;
    try {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (!current) return;
      const matching = (devices || []).filter((device) => device && device.kind === current.deviceKind);
      if (!matching.some((device) => String(device.label || '').trim())) return;
      renderDeviceOptions(matching);
      sendHeight();
    } catch (e) {}
  }

  async function loadDevices() {
    if (!current || !current.deviceKind) return;
    let devices = [];
    try {
      if (navigator.mediaDevices && typeof navigator.mediaDevices.enumerateDevices === 'function') {
        devices = await navigator.mediaDevices.enumerateDevices();
      }
    } catch (e) {
      devices = [];
    }
    if (!current) return;
    const matching = (devices || []).filter((device) => device && device.kind === current.deviceKind);
    renderDeviceOptions(matching);
    sendHeight();
  }

  function clearScreenPrompt() {
    if (tabListEl) tabListEl.innerHTML = '';
    if (tabPanel) tabPanel.hidden = true;
  }

  // Screen mirroring asks for a source instead of an allow/block decision: the
  // two buttons map to the OS screen flow or one of Napture's own tabs.
  function renderScreenPrompt(payload) {
    const labels = payload.labels || {};
    const tabs = Array.isArray(payload.tabs) ? payload.tabs : [];
    if (shareScreenLabel) shareScreenLabel.textContent = labels.shareScreen || translate('permission_share_your_screen');
    if (shareTabLabel) shareTabLabel.textContent = labels.shareTab || translate('permission_share_napture_tab');
    if (shareCancelBtn) shareCancelBtn.textContent = labels.cancel || translate('permission_cancel');
    if (tabHeading) tabHeading.textContent = labels.chooseTab || translate('permission_select_tab');
    if (tabEmpty) tabEmpty.textContent = labels.noTabs || translate('permission_no_shareable_tabs');
    clearScreenPrompt();

    if (shareTabBtn) shareTabBtn.disabled = tabs.length === 0;
    if (tabEmpty) tabEmpty.hidden = tabs.length > 0;
    if (tabListEl) {
      for (const tab of tabs) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'permission-tab';
        button.setAttribute('role', 'option');
        button.dataset.tabId = tab.id;
        button.textContent = tab.title || tab.id;
        button.addEventListener('click', () => respond('allow', { source: 'tab', tabId: tab.id }));
        tabListEl.appendChild(button);
      }
    }
  }

  function renderActions(payload) {
    actionsEl.innerHTML = '';
    if (payload.kind === 'screen') {
      actionsEl.classList.remove('is-stacked');
      actionsEl.hidden = true;
      return;
    }
    actionsEl.hidden = false;
    const stacked = payload.kind === 'camera' || payload.kind === 'microphone';
    actionsEl.classList.toggle('is-stacked', stacked);
    const choices = Array.isArray(payload.choices) ? payload.choices : [];
    for (const choice of choices) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.choice = choice;
      const variant = choice === 'allow' || choice === 'install'
        ? 'nb-btn nb-btn--primary'
        : choice === 'once'
          ? 'nb-btn nb-btn--secondary'
          : stacked
            ? 'nb-btn nb-btn--ghost'
            : 'nb-btn nb-btn--secondary';
      button.className = `permission-btn ${variant}${stacked ? ' nb-btn--block' : ''}`;
      if (choice === 'allow') button.textContent = stacked ? payload.labels.allowWhileVisiting : payload.labels.allow;
      else if (choice === 'install') button.textContent = payload.labels.install || 'Install';
      else if (choice === 'cancel') button.textContent = payload.labels.cancel || 'Cancel';
      else if (choice === 'once') button.textContent = payload.labels.allowOnce;
      else if (choice === 'block') button.textContent = stacked ? payload.labels.neverAllow : payload.labels.block;
      button.addEventListener('click', () => respond(choice));
      actionsEl.appendChild(button);
    }
  }

  function respond(choice, extra) {
    if (answered || !current) return;
    answered = true;
    stopPreview();
    const requestId = current.requestId;
    if (api().respondPermission) {
      api().respondPermission(Object.assign({ requestId, choice }, extra || {}));
    }
    card.hidden = true;
  }

  function dismiss() {
    respond('dismiss');
  }

  function show(payload) {
    if (!payload || !payload.requestId) return;
    current = payload;
    answered = false;
    stopPreview();

    hostEl.textContent = payload.host || '';
    wantsEl.textContent = payload.labels.wantsTo;
    labelEl.textContent = payload.label || '';
    iconEl.innerHTML = ICONS[payload.kind] || ICONS.notifications;
    closeBtn.setAttribute('aria-label', payload.labels.close || 'Close');

    const mediaPanel = payload.kind === 'camera' || payload.kind === 'microphone';
    const screenPrompt = payload.kind === 'screen';
    panelEl.hidden = !mediaPanel;
    if (sharePanel) sharePanel.hidden = !screenPrompt;
    if (screenPrompt) renderScreenPrompt(payload);
    else clearScreenPrompt();
    previewEl.hidden = payload.kind !== 'camera';
    audioEl.hidden = payload.kind !== 'microphone';
    previewLabel.textContent = payload.labels.preview;
    if (selectEl) selectEl.setAttribute('aria-label', payload.labels.device || 'Device');
    if (selectEl) selectEl.innerHTML = '';

    renderActions(payload);
    card.hidden = false;
    sendHeight();
    requestAnimationFrame(sendHeight);
    setTimeout(sendHeight, 30);

    if (mediaPanel) loadDevices();
  }

  window.showPermissionPrompt = show;
  window.hidePermissionPrompt = function () {
    stopPreview();
    answered = true;
    current = null;
    card.hidden = true;
  };

  if (api().onPermissionPrompt) {
    api().onPermissionPrompt((payload) => show(payload));
  }

  if (closeBtn) closeBtn.addEventListener('click', dismiss);
  if (previewChip) {
    previewChip.addEventListener('click', () => {
      if (current && current.kind === 'camera') toggleCameraPreview();
    });
  }
  if (shareScreenBtn) {
    shareScreenBtn.addEventListener('click', () => respond('allow', { source: 'screen' }));
  }
  if (shareTabBtn) {
    shareTabBtn.addEventListener('click', () => {
      if (!tabPanel || shareTabBtn.disabled) return;
      tabPanel.hidden = !tabPanel.hidden;
      sendHeight();
    });
  }
  if (shareCancelBtn) shareCancelBtn.addEventListener('click', dismiss);
  if (selectEl) {
    selectEl.addEventListener('change', () => {
      if (!current || !previewing) return;
      if (current.kind === 'camera') {
        startCameraPreview().then((started) => {
          if (started && previewLabel) previewLabel.textContent = current.labels.stopPreview;
        });
      }
    });
  }
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') dismiss();
  });
})();
