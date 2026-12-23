// Settings page script. Values from the server arrive in the JSON block
// #page-data, so this file is static and the page needs no inline script.
var PAGE_DATA = JSON.parse(document.getElementById('page-data').textContent);

PAGE_DATA.releaseNotesSource
    const LAYOUT_PRESETS = PAGE_DATA.panelLayoutThemes;
    const SAVED_PANEL_LAYOUTS = PAGE_DATA.savedPanelLayouts;
    const CURRENT_PANEL_LAYOUT = PAGE_DATA.livePanelLayout;
    const navItems = document.querySelectorAll('.nb-nav__item');
    const sections = document.querySelectorAll('.section');
    const searchInput = document.getElementById('search-filter');

    // The design system paints both the is-active class and the aria-current
    // page marker as the selected row, so switching sections has to move both
    // or the initial page (Appearance) keeps looking selected.
    function activateSection(target) {
      navItems.forEach((el) => {
        const isTarget = !!target && el.getAttribute('data-target') === target;
        el.classList.toggle('is-active', isTarget);
        if (isTarget) el.setAttribute('aria-current', 'page');
        else el.removeAttribute('aria-current');
      });
      sections.forEach((sec) => sec.classList.remove('active'));
      const secEl = target ? document.getElementById('sec-' + target) : null;
      if (secEl) secEl.classList.add('active');
    }

    function escapeHtml(str) {
      if (!str) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    }

    // ipcRenderer.invoke wraps a handler's message in transport text; showing
    // that prefix makes a clear install error look like a crash. The install
    // failures also carry a sudo command on its own line, which should read as
    // copyable code rather than run-on prose.
    function formatUpdateError(err) {
      const message = String((err && err.message) || err || 'Unknown error')
        .replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '');
      return escapeHtml(message)
        .replace(/^(sudo .*)$/gm, '<code>$1</code>')
        .replace(/\n/g, '<br>');
    }

    const toast = document.getElementById('toast-bar');

    // Grimoire link: Settings > Grimoire shows the paired Kindle and opens the
    // shelf, which owns discovery and pairing by comparing a number.
    (function initGrimoireSettings() {
      const statusEl = document.getElementById('grimoire-settings-status');
      const unlinkBtn = document.getElementById('grimoire-unlink');
      const openBtn = document.getElementById('grimoire-open-shelf');
      if (!statusEl || !openBtn || !window.naptureAPI || !window.naptureAPI.grimoireStatus) return;

      let linked = null;
      const noneLabel = PAGE_DATA.grimoire_status_none;
      const linkedLabel = PAGE_DATA.grimoire_status_linked;
      const confirmLabel = PAGE_DATA.grimoire_unlink_confirm;
      const forgetLabel = PAGE_DATA.grimoire_forget_on_kindle;

      function renderGrimoireSettings() {
        if (!linked) {
          statusEl.textContent = noneLabel;
          if (unlinkBtn) unlinkBtn.hidden = true;
          return;
        }
        statusEl.textContent = linkedLabel.replace('{name}', linked.name);
        if (unlinkBtn) unlinkBtn.hidden = false;
      }

      window.naptureAPI.grimoireStatus().then((status) => {
        linked = (status && status.links && status.links[0]) || null;
        renderGrimoireSettings();
      }, () => renderGrimoireSettings());

      openBtn.addEventListener('click', () => window.naptureAPI.openGrimoireShelf());
      if (unlinkBtn) {
        unlinkBtn.addEventListener('click', () => {
          if (!linked) return;
          if (!window.confirm(confirmLabel.replace('{name}', linked.name))) return;
          window.naptureAPI.grimoireUnlink(linked.id).then((res) => {
            linked = null;
            renderGrimoireSettings();
            // The pairing is gone here either way; a Kindle that was not reached forgets it there by hand.
            if (res && res.ok && res.reached === false) statusEl.textContent = forgetLabel;
          }, () => {});
        });
      }
    })();
    // Napture Sync v2 settings. Link with a typed code, choose the starting
    // copy once, then sync or unlink. The server never sees the key.
    (function initSyncSettings() {
      const api = window.naptureAPI;
      if (!api || !api.syncGetStatus) return;
      const unlinkedView = document.getElementById('sync-unlinked-view');
      const linkedView = document.getElementById('sync-linked-view');
      const notice = document.getElementById('sync-unlinked-notice');
      const noticeTitle = document.getElementById('sync-unlinked-title');
      const noticeDesc = document.getElementById('sync-unlinked-desc');
      const issueNotice = document.getElementById('sync-issue-notice');
      const issueLabel = document.getElementById('sync-issue-label');
      const issueDesc = document.getElementById('sync-issue-desc');
      const codeRow = document.getElementById('sync-code-row');
      const codeValue = document.getElementById('sync-code-value');
      const codeInput = document.getElementById('sync-code-input');
      const showCodeBtn = document.getElementById('btn-sync-show-code');
      const enterCodeBtn = document.getElementById('btn-sync-enter-code');
      const statusLabel = document.getElementById('sync-status-label');
      const statusDesc = document.getElementById('sync-status-desc');
      const firstChoiceGroup = document.getElementById('sync-first-choice-group');
      const syncNowBtn = document.getElementById('btn-sync-now');
      const firstThisBtn = document.getElementById('btn-sync-first-this');
      const firstOtherBtn = document.getElementById('btn-sync-first-other');
      const unlinkBtn = document.getElementById('btn-sync-unlink');
      const privacyBtn = document.getElementById('btn-sync-privacy-policy');
      const messageEl = document.getElementById('sync-message');
      if (!unlinkedView || !linkedView) return;
      if (privacyBtn) {
        privacyBtn.addEventListener('click', () => {
          const url = 'https://sync.napture.xyz/privacy';
          if (api && typeof api.openExternal === 'function') api.openExternal(url);
          else window.open(url, '_blank', 'noopener');
        });
      }
      const POLL_MS = 1200;
      let pollTimer = null;
      let busy = false;

      function setMessage(text) {
        if (messageEl) messageEl.textContent = text || '';
      }

      function formatTime(ts) {
        if (!ts) return '';
        try { return new Date(ts).toLocaleString(); } catch (e) { return String(ts); }
      }

      function formatCodeInput(value) {
        const clean = String(value == null ? '' : value).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 25);
        const groups = [];
        for (let i = 0; i < clean.length; i += 5) groups.push(clean.slice(i, i + 5));
        return groups.join('-');
      }

      function cleanCode(value) {
        return formatCodeInput(value).replace(/-/g, '');
      }

      function setChoiceBusy(isBusy) {
        busy = isBusy;
        if (firstThisBtn) firstThisBtn.disabled = isBusy;
        if (firstOtherBtn) firstOtherBtn.disabled = isBusy;
      }

      function schedulePolling(status) {
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = null;
        if (status && (status.pendingLink || status.waitingForOther || status.needsFirstSyncChoice)) {
          pollTimer = setInterval(() => { refreshStatus().catch(() => {}); }, POLL_MS);
        }
      }

      function renderStatus(status) {
        const linked = !!(status && status.linked);
        unlinkedView.hidden = linked;
        linkedView.hidden = !linked;
        if (notice) notice.hidden = !(status && status.unlinked && !linked);
        if (notice && status && status.unlinked && !linked && status.unlinkedReason === 'old_link') {
          if (noticeTitle) noticeTitle.textContent = 'Link from an older version';
          if (noticeDesc) noticeDesc.textContent = status.unlinkedMessage || 'This link cannot be used with the new link code. Link both computers again. Local data stays here.';
        } else if (notice && status && status.unlinked && !linked) {
          if (noticeTitle) noticeTitle.textContent = 'This computer was unlinked';
          if (noticeDesc) noticeDesc.textContent = 'Sync stopped. Your local data is still on this computer. Link again to start a new pair.';
        }
        const issue = status && status.issue;
        const relink = !!(status && status.relinkRequired);
        if (issueNotice) {
          if (relink || (issue && issue.type === 'relink')) {
            issueNotice.hidden = false;
            if (issueLabel) issueLabel.textContent = 'Link this computer again';
            if (issueDesc) issueDesc.textContent = 'The link details for this computer are missing or no longer accepted. Unlink, then link again. Your local data stays here.';
          } else if (issue && issue.type === 'temporary') {
            issueNotice.hidden = false;
            if (issueLabel) issueLabel.textContent = 'Sync will retry';
            if (issueDesc) issueDesc.textContent = 'The sync server could not be reached or gave an unexpected answer. Your local data and pending changes are kept. Sync will try again later.';
          } else {
            issueNotice.hidden = true;
          }
        }
        const pending = !linked && !!(status && status.pendingLink && status.code);
        if (codeRow) codeRow.hidden = !pending;
        if (codeValue) codeValue.textContent = pending ? status.code : '';
        if (showCodeBtn) {
          showCodeBtn.disabled = pending;
          showCodeBtn.textContent = pending ? 'Code ready' : 'Show code';
        }
        if (linked) {
          if (statusLabel) statusLabel.textContent = 'Linked with ' + (status.peerName || 'other computer');
          const parts = [];
          parts.push(status.lastSyncedAt ? 'Last sync: ' + formatTime(status.lastSyncedAt) : 'Not synced yet');
          if (status.needsFirstSyncChoice) parts.push('Choose the starting copy below.');
          if (status.waitingForOther) parts.push('Waiting for the other computer to send its starting copy.');
          if (status.lastError) parts.push(status.lastError);
          if (statusDesc) statusDesc.textContent = parts.join(' · ');
          if (firstChoiceGroup) firstChoiceGroup.hidden = !status.needsFirstSyncChoice;
        } else {
          if (firstChoiceGroup) firstChoiceGroup.hidden = true;
        }
        schedulePolling(status);
      }

      async function refreshStatus(options) {
        const opts = options || {};
        let status = await api.syncGetStatus();
        if (status && status.pendingLink) {
          const checked = await api.syncCheckLink();
          if (checked && checked.linked) status = checked;
          else if (checked) status = { ...status, ...checked };
        }
        // Each poll also pulls so the other computer's starting copy is taken
        // automatically, whether this computer was waiting or still choosing.
        const pullForFirstSync = !!(status && status.linked && (status.waitingForOther || status.needsFirstSyncChoice));
        if (opts.pullWaiting !== false && pullForFirstSync && typeof api.syncNow === 'function') {
          try {
            const wasChoosing = !!status.needsFirstSyncChoice;
            await api.syncNow();
            const next = await api.syncGetStatus();
            if (wasChoosing && next && next.linked && next.firstSyncDone) {
              setMessage('Starting copy received from the other computer.');
            }
            status = next;
          } catch (e) {}
        }
        renderStatus(status);
        return status;
      }

      function normalizeCodeInput(keepCaret) {
        if (!codeInput) return;
        const oldValue = codeInput.value;
        const caret = keepCaret && typeof codeInput.selectionStart === 'number' ? codeInput.selectionStart : oldValue.length;
        const beforeCaret = cleanCode(oldValue.slice(0, caret)).length;
        const next = formatCodeInput(oldValue);
        if (next !== oldValue) codeInput.value = next;
        if (keepCaret && document.activeElement === codeInput) {
          let pos = beforeCaret + Math.floor(beforeCaret / 5);
          if (pos > next.length) pos = next.length;
          try { codeInput.setSelectionRange(pos, pos); } catch (e) {}
        }
      }

      if (codeInput) {
        codeInput.addEventListener('input', () => normalizeCodeInput(true));
        codeInput.addEventListener('blur', () => normalizeCodeInput(false));
        codeInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            if (enterCodeBtn) enterCodeBtn.click();
          }
        });
      }

      if (showCodeBtn) showCodeBtn.addEventListener('click', async () => {
        setMessage('');
        showCodeBtn.disabled = true;
        try {
          const result = await api.syncCreateLinkCode();
          setMessage('Code ready. Type ' + result.code + ' on the other computer.');
          await refreshStatus();
        } catch (e) {
          setMessage(String((e && e.message) || e || 'Could not create a link code'));
          showCodeBtn.disabled = false;
        }
      });

      if (enterCodeBtn) enterCodeBtn.addEventListener('click', async () => {
        normalizeCodeInput(false);
        const code = cleanCode(codeInput ? codeInput.value : '');
        if (!code) { setMessage('Enter a link code first.'); return; }
        if (code.length !== 25) { setMessage('Enter the full 25-character link code.'); return; }
        setMessage('');
        enterCodeBtn.disabled = true;
        try {
          const status = await api.syncJoinLinkCode(code);
          renderStatus(status);
          setMessage('Linked. Choose the starting copy.');
        } catch (e) {
          setMessage(String((e && e.message) || e || 'Could not link'));
        } finally {
          enterCodeBtn.disabled = false;
        }
      });

      if (syncNowBtn) syncNowBtn.addEventListener('click', async () => {
        if (busy) return;
        syncNowBtn.disabled = true;
        setMessage('Syncing…');
        try {
          const result = await api.syncNow();
          if (result && result.canceled) setMessage('Sync canceled. Local data was not changed.');
          else if (result && result.unlinked) setMessage('This computer was unlinked. Local data stays here.');
          else if (result && (result.relinkRequired || result.unauthorized)) setMessage('Link this computer again. Local data stays here.');
          else if (result && result.waitingForOther) setMessage('Waiting for the other computer.');
          else if (result && result.ok === false && result.needsFirstSyncChoice) setMessage('Choose the starting copy first.');
          else if (result && result.ok === false && result.retryable) setMessage('Could not sync right now. Local data and pending changes are kept. Sync will retry later.');
          else if (result && result.ok === false && result.error) setMessage(result.error);
          else if (result && result.pull && result.pull.skipped > 0) setMessage('Synced. Skipped ' + result.pull.skipped + ' unreadable entries.');
          else setMessage('Synced.');
          await refreshStatus({ pullWaiting: false });
        } catch (e) {
          setMessage(String((e && e.message) || e || 'Sync failed'));
        } finally {
          syncNowBtn.disabled = false;
        }
      });

      async function chooseFirst(choice) {
        if (busy) return;
        setChoiceBusy(true);
        setMessage(choice === 'this' ? 'Saving this computer as the starting copy…' : 'Waiting for the other computer to send its starting copy…');
        try {
          const status = await api.syncChooseFirstSync(choice);
          if (status) renderStatus(status);
          const result = await api.syncNow();
          if (result && result.canceled) setMessage('First sync canceled. Local data was not changed.');
          else if (result && result.unlinked) setMessage('This computer was unlinked. Local data stays here.');
          else if (result && (result.relinkRequired || result.unauthorized)) setMessage('Link this computer again. Local data stays here.');
          else if (result && result.waitingForOther) setMessage('Waiting for the other computer to send its starting copy.');
          else if (result && result.ok === false && result.retryable) setMessage('Could not sync right now. Local data and pending changes are kept. Sync will retry later.');
          else if (result && result.ok === false && result.error) setMessage(result.error);
          else setMessage(choice === 'this' ? 'Starting copy saved.' : 'Starting copy received.');
          await refreshStatus({ pullWaiting: false });
        } catch (e) {
          setMessage(String((e && e.message) || e || 'Could not choose the starting copy'));
        } finally {
          setChoiceBusy(false);
        }
      }
      if (firstThisBtn) firstThisBtn.addEventListener('click', () => chooseFirst('this'));
      if (firstOtherBtn) firstOtherBtn.addEventListener('click', () => chooseFirst('other'));

      if (unlinkBtn) unlinkBtn.addEventListener('click', async () => {
        if (!window.confirm('Unlink this computer? The other computer will be refused on its next sync.')) return;
        unlinkBtn.disabled = true;
        try {
          await api.syncUnlink();
          setMessage('This computer was unlinked. Local data stays here.');
          await refreshStatus();
        } catch (e) {
          setMessage(String((e && e.message) || e || 'Could not unlink'));
        } finally {
          unlinkBtn.disabled = false;
        }
      });

      refreshStatus().catch((e) => setMessage(String((e && e.message) || e || 'Could not read sync status')));
    })();

    function showToast(msg) {
      if (!toast) return;
      toast.textContent = msg;
      toast.style.display = 'block';
      setTimeout(() => { toast.style.display = 'none'; }, 2200);
    }

    async function checkDefaultBrowserStatus() {
      if (window.naptureAPI && window.naptureAPI.isDefaultBrowser) {
        const isDefault = await window.naptureAPI.isDefaultBrowser();
        const statusEl = document.getElementById('default-browser-status');
        const btnEl = document.getElementById('btn-make-default');
        const badgeEl = document.getElementById('badge-default-browser');

        if (statusEl && btnEl && badgeEl) {
          if (isDefault) {
            statusEl.textContent = 'Napture is currently your default web browser.';
            btnEl.style.display = 'none';
            badgeEl.style.display = 'inline-flex';
          } else {
            statusEl.textContent = 'Napture is not set as your default web browser.';
            btnEl.style.display = 'inline-block';
            badgeEl.style.display = 'none';
          }
        }
      }
    }

    function widevinePlatformFromStatus(status) {
      if (status && typeof status.platform === 'string' && status.platform) return status.platform;
      const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
      if (/Windows/i.test(ua)) return 'win32';
      if (/Mac OS X|Macintosh/i.test(ua)) return 'darwin';
      if (/Linux/i.test(ua)) return 'linux';
      return 'unknown';
    }

    function widevineHelpHtml(platform, disabled) {
      if (disabled) {
        if (platform === 'win32') {
          return '<p>Widevine is turned off by the <code>NAPTURE_DISABLE_WIDEVINE</code> environment variable.</p>' +
            '<ol>' +
            '<li>Open Start > Settings > System > About > Advanced system settings > Environment Variables.</li>' +
            '<li>Remove <code>NAPTURE_DISABLE_WIDEVINE</code> from your user or system variables.</li>' +
            '<li>Restart Napture and open Settings > About again.</li>' +
            '</ol>';
        }
        if (platform === 'darwin') {
          return '<p>Widevine is turned off by the <code>NAPTURE_DISABLE_WIDEVINE</code> environment variable.</p>' +
            '<ol>' +
            '<li>Remove <code>NAPTURE_DISABLE_WIDEVINE</code> from the shell profile or launch environment that starts Napture (for example <code>~/.zshrc</code>).</li>' +
            '<li>Restart Napture and open Settings > About again.</li>' +
            '</ol>';
        }
        if (platform === 'linux') {
          return '<p>Widevine is turned off by the <code>NAPTURE_DISABLE_WIDEVINE</code> environment variable.</p>' +
            '<ol>' +
            '<li>Remove <code>NAPTURE_DISABLE_WIDEVINE</code> from your shell profile or launch environment (for example <code>~/.bashrc</code> or <code>~/.profile</code>).</li>' +
            '<li>Restart Napture and open Settings > About again.</li>' +
            '</ol>';
        }
        return '<p>Widevine is turned off by the <code>NAPTURE_DISABLE_WIDEVINE</code> environment variable.</p>' +
          '<ol>' +
          '<li>Remove <code>NAPTURE_DISABLE_WIDEVINE</code> from the environment that launches Napture.</li>' +
          '<li>Restart Napture and open Settings > About again.</li>' +
          '</ol>';
      }

      if (platform === 'win32') {
        return '<p><strong>Packaged Napture builds install Widevine automatically.</strong> Connect to the internet and restart Napture so it can download the CDM.</p>' +
          '<ol>' +
          '<li>If Windows Defender Firewall or your antivirus asks, allow Napture to use the network, and do not block <code>widevinecdm.dll</code>.</li>' +
          '<li>Open Settings > About again to recheck the status.</li>' +
          '</ol>' +
          '<p><strong>Running from source?</strong> Install Google Chrome or Microsoft Edge, or set <code>NAPTURE_WIDEVINE_CDM_PATH</code> to the folder containing <code>manifest.json</code>, then restart Napture.</p>' +
          '<p>Protected playback also depends on the service allowing web playback in your account and region.</p>';
      }
      if (platform === 'darwin') {
        return '<p><strong>Packaged Napture builds install Widevine automatically.</strong> Connect to the internet and restart Napture so it can download the CDM.</p>' +
          '<ol>' +
          '<li>Use an official signed Napture build. If macOS blocked the app, allow it in System Settings > Privacy & Security, then reopen it. Releases include the library-validation entitlement Widevine needs.</li>' +
          '<li>Open Settings > About again to recheck the status.</li>' +
          '</ol>' +
          '<p><strong>Running from source?</strong> Install Google Chrome, Microsoft Edge or Brave, or set <code>NAPTURE_WIDEVINE_CDM_PATH</code> to the folder containing <code>manifest.json</code>, then restart Napture.</p>' +
          '<p>Protected playback also depends on the service allowing web playback in your account and region.</p>';
      }
      if (platform === 'linux') {
        return '<p><strong>Packaged Napture builds install Widevine automatically.</strong> Connect to the internet and restart Napture so it can download the CDM.</p>' +
          '<ol>' +
          '<li>Make sure a firewall, VPN or proxy is not blocking Napture from reaching the Google component update service.</li>' +
          '<li>Open Settings > About again to recheck the status.</li>' +
          '</ol>' +
          '<p><strong>Running from source?</strong> Install Google Chrome or Chromium, or set <code>NAPTURE_WIDEVINE_CDM_PATH</code> to the folder containing <code>manifest.json</code>, then restart Napture.</p>' +
          '<p>Protected playback also depends on the service allowing web playback in your account and region.</p>';
      }
      return '<p><strong>Packaged Napture builds install Widevine automatically.</strong> Connect to the internet and restart Napture.</p>' +
        '<ol>' +
        '<li>Allow Napture through your firewall, VPN or proxy so it can reach the Google component update service.</li>' +
        '<li>Open Settings > About again to recheck the status.</li>' +
        '</ol>' +
        '<p><strong>Running from source?</strong> Install Google Chrome, Chromium, Microsoft Edge or Brave, or set <code>NAPTURE_WIDEVINE_CDM_PATH</code> to the folder containing <code>manifest.json</code>.</p>';
    }

    function setWidevineHelp(visible, platform, disabled) {
      const help = document.getElementById('widevine-help');
      const title = document.getElementById('widevine-help-title');
      const body = document.getElementById('widevine-help-body');
      if (!help || !body) return;
      if (!visible) {
        help.style.display = 'none';
        help.open = false;
        return;
      }
      const labels = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
      if (title) title.textContent = labels[platform] ? 'How to fix this on ' + labels[platform] : 'How to fix this';
      body.innerHTML = widevineHelpHtml(platform, !!disabled);
      help.style.display = 'block';
    }

    function setWidevineBadge(state, label) {
      const badge = document.getElementById('badge-widevine-status');
      if (!badge) return;
      const styles = {
        available: ['success', 'rgba(52, 211, 153, 0.1)'],
        unavailable: ['error', 'rgba(248, 113, 113, 0.1)'],
        checking: ['info', 'rgba(129, 140, 248, 0.1)']
      };
      const [className, background] = styles[state] || styles.checking;
      badge.textContent = label;
      badge.className = 'update-status-badge ' + className;
      badge.style.display = 'inline-flex';
      badge.style.background = background;
    }

    async function refreshWidevineStatus() {
      const desc = document.getElementById('widevine-status-desc');
      if (!desc) return;
      desc.textContent = 'Checking installed CDM and protected playback support...';
      setWidevineHelp(false);

      if (!window.naptureAPI || typeof window.naptureAPI.getDrmStatus !== 'function') {
        desc.textContent = 'Widevine status is unavailable. Protected playback may not work.';
        setWidevineBadge('unavailable', 'Unavailable');
        setWidevineHelp(true, widevinePlatformFromStatus(null), false);
        return;
      }

      try {
        const status = await window.naptureAPI.getDrmStatus();
        const platform = widevinePlatformFromStatus(status);
        if (!status) {
          desc.textContent = 'Widevine status is unavailable. Protected playback may not work.';
          setWidevineBadge('unavailable', 'Unavailable');
          setWidevineHelp(true, platform, false);
          return;
        }
        if (status.disabled) {
          desc.textContent = 'Widevine is disabled with NAPTURE_DISABLE_WIDEVINE. Protected playback is unavailable.';
          setWidevineBadge('unavailable', 'Disabled');
          setWidevineHelp(true, platform, true);
          return;
        }
        if (status.pending) {
          desc.textContent = 'Installing the Widevine CDM... Protected playback will be available when it finishes.';
          setWidevineBadge('checking', 'Installing');
          setWidevineHelp(false);
          return;
        }

        const eme = status.eme || {};
        const versionText = status.version ? 'CDM ' + status.version : 'CDM not installed';
        if (eme.supported) {
          desc.textContent = versionText + ' · Protected playback (EME) is available.';
          setWidevineBadge('available', 'Available');
          setWidevineHelp(false);
          return;
        }

        const reason = eme.error ? ' (' + eme.error + ')' : '';
        const statusReason = !status.version && status.error ? ' (' + status.error + ')' : '';
        desc.textContent = versionText + statusReason + ' · Protected playback (EME) is unavailable' + reason + '.';
        setWidevineBadge('unavailable', 'Unavailable');
        setWidevineHelp(true, platform, false);
      } catch (err) {
        desc.textContent = 'Could not check Widevine status. Protected playback may be unavailable.';
        setWidevineBadge('unavailable', 'Unavailable');
        setWidevineHelp(true, widevinePlatformFromStatus(null), false);
      }
    }

    // Check status on load and on window focus
    checkDefaultBrowserStatus();
    window.addEventListener('focus', checkDefaultBrowserStatus);
    refreshWidevineStatus();

    // Check URL hash on load (e.g. napture://settings#about)
    function checkHashTarget() {
      const hashTarget = (window.location.hash || '').replace('#', '');
      if (hashTarget) {
        const itemToActivate = document.querySelector('.nb-nav__item[data-target="' + hashTarget + '"]');
        if (itemToActivate) {
          activateSection(hashTarget);
          if (hashTarget === 'about') refreshWidevineStatus();
        }
      }
    }
    checkHashTarget();
    window.addEventListener('hashchange', checkHashTarget);

    // Sidebar navigation switching
    navItems.forEach(item => {
      item.addEventListener('click', () => {
        if (searchInput && searchInput.value.trim() !== '') {
          searchInput.value = '';
          filterSettings('');
        }
        const target = item.getAttribute('data-target');
        activateSection(target);
        if (target) {
          try { window.location.hash = target; } catch (e) {}
        }
        if (target === 'about') refreshWidevineStatus();
        document.getElementById('viewport').scrollTop = 0;
      });
    });

    // Event delegation backup — catches clicks on any child element inside a nav-item
    const navListEl = document.querySelector('.nb-nav');
    if (navListEl) {
      navListEl.addEventListener('click', (e) => {
        const item = e.target.closest('.nb-nav__item');
        if (!item) return;
        if (searchInput && searchInput.value.trim() !== '') {
          searchInput.value = '';
          filterSettings('');
        }
        const target = item.getAttribute('data-target');
        activateSection(target);
        if (target) {
          try { window.location.hash = target; } catch (e) {}
        }
        if (target === 'about') refreshWidevineStatus();
        document.getElementById('viewport').scrollTop = 0;
      });
    }

    // Real-time live filtering
    function filterSettings(query) {
      const q = query.toLowerCase().trim();
      const allFilterableRows = document.querySelectorAll('.card-row, .radio-card, .metrics-table tr');
      
      let emptyEl = document.getElementById('search-empty-state');
      if (!emptyEl) {
        emptyEl = document.createElement('div');
        emptyEl.id = 'search-empty-state';
        emptyEl.className = 'empty-state';
        emptyEl.innerHTML = '<svg class="empty-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg><div class="empty-title">No matching settings found</div><div>Try searching for a different keyword or setting name.</div>';
        document.querySelector('.settings-container').appendChild(emptyEl);
      }

      if (!q) {
        sections.forEach(sec => {
          sec.classList.remove('search-active');
          const id = sec.getAttribute('id');
          const activeItem = document.querySelector('.nb-nav__item.is-active');
          const actTarget = activeItem ? activeItem.getAttribute('data-target') : '';
          sec.classList.toggle('active', id === ('sec-' + actTarget));
        });
        allFilterableRows.forEach(r => r.style.display = '');
        emptyEl.style.display = 'none';
        return;
      }

      let totalVisible = 0;

      sections.forEach(sec => {
        const secRows = sec.querySelectorAll('.card-row, .radio-card, .metrics-table tr');
        let secMatchCount = 0;

        secRows.forEach(r => {
          const text = r.textContent.toLowerCase();
          const matches = text.includes(q);
          r.style.display = matches ? '' : 'none';
          if (matches) secMatchCount++;
        });

        if (secMatchCount > 0) {
          sec.classList.add('search-active');
          sec.classList.remove('active');
          totalVisible += secMatchCount;
        } else {
          sec.classList.remove('search-active');
          sec.classList.remove('active');
        }
      });

      emptyEl.style.display = totalVisible === 0 ? 'flex' : 'none';
    }

    //  Bolt: Debounce the settings search input by 150ms. The filterSettings function
    // queries and toggles .style.display on numerous DOM nodes. Debouncing prevents
    // forced synchronous layouts and visual stuttering while typing.
    let searchDebounce = null;
    searchInput.addEventListener('input', (e) => {
      clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => {
        filterSettings(e.target.value);
      }, 150);
    });

    // Save setting to SQLite database and apply live locally
    function persistSetting(key, val) {
      if (window.naptureAPI && window.naptureAPI.saveSetting) {
        return window.naptureAPI.saveSetting(key, val);
      }
      return Promise.resolve();
    }

    // Attach event listeners for inputs & toggles (both 'change' and 'input' for instant execution)
    const settingMap = {
      'setting-dynamicBackground': 'dynamicBackground',
      'setting-homeUrl': 'homeUrl',
      'setting-defaultZoom': 'defaultZoom',
      'setting-switchToExistingTab': 'switchToExistingTab',
      'setting-forceDarkMode': 'forceDarkMode',
      'setting-searchEngine': 'searchEngine',
      'setting-addressSuggestions': 'addressSuggestions',
      'setting-inlineAutocomplete': 'inlineAutocomplete',
      'setting-blockCookies': 'blockCookies',
      'setting-cookiePopups': 'cookiePopups',
      'setting-doNotTrack': 'doNotTrack',
      'setting-sendNaptureUserAgent': 'sendNaptureUserAgent',
      'setting-httpsOnly': 'httpsOnly',
      'setting-netwatch': 'netwatch',
      'setting-adBlock': 'adBlock',
      'setting-blockAi': 'blockAi',
      'setting-secureDns': 'secureDns',
      'setting-secureDnsEnabled': 'secureDnsEnabled',
      'setting-customDohUrl': 'customDohUrl',
      'setting-dnsProvider': 'dnsProvider',
      'setting-customDnsPrimary': 'customDnsPrimary',
      'setting-customDnsSecondary': 'customDnsSecondary',
      'setting-dnsOverHttpsMode': 'dnsOverHttpsMode',
      'setting-networkLimiterEnabled': 'networkLimiterEnabled',
      'setting-networkLimiterCap': 'networkLimiterCap',
      'setting-startupMode': 'startupMode',
      'setting-showDownloadsOverlay': 'showDownloadsOverlay',
      'setting-askSaveLocation': 'askSaveLocation',
      'setting-language': 'language',
      'setting-hardwareAcceleration': 'hardwareAcceleration',
      'setting-updateChannel': 'updateChannel',
      'setting-autoDownloadUpdates': 'autoDownloadUpdates'
    };

    Object.keys(settingMap).forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const key = settingMap[id];
      const handleUpdate = () => {
        const value = el.type === 'checkbox' ? el.checked : el.value;
        if (key === 'updateChannel') {
          // Channel changes invalidate any update already found, so reset the card.
          latestUpdateResult = null;
          const checkBtn = document.getElementById('btn-check-update');
          const checkBtnText = document.getElementById('btn-check-update-text');
          const statusEl = document.getElementById('update-card-status');
          if (checkBtn) {
            delete checkBtn.dataset.action;
            checkBtn.classList.remove('btn-success', 'nb-btn--success');
            checkBtn.classList.add('btn-primary', 'nb-btn--primary');
          }
          if (checkBtnText) checkBtnText.textContent = 'Check for Updates';
          if (statusEl) statusEl.textContent = 'Update channel set to ' + (value === 'beta' ? 'Beta' : 'Stable') + '.';
        }
        if (key === 'language') {
          Promise.resolve(persistSetting(key, value)).then(() => {
            try { window.location.hash = 'languages'; } catch (e) {}
            setTimeout(() => { window.location.reload(); }, 50);
          }).catch(() => {
            try { window.location.hash = 'languages'; } catch (e) {}
            setTimeout(() => { window.location.reload(); }, 50);
          });
        } else {
          persistSetting(key, value);
        }
      };

      el.addEventListener('change', handleUpdate);
      if (el.tagName === 'INPUT' && (el.type === 'text' || el.type === 'range')) {
        el.addEventListener('input', handleUpdate);
      }
    });

    // --- DNS settings: reveal only the rows that apply to the chosen options ---
    function updateDnsFieldVisibility() {
      const providerEl = document.getElementById('setting-dnsProvider');
      const isCustomProvider = !!(providerEl && providerEl.value === 'custom');
      document.querySelectorAll('[data-dns-custom]').forEach((row) => {
        row.hidden = !isCustomProvider;
      });

      const dohToggle = document.getElementById('setting-secureDnsEnabled');
      const dohOn = !!(dohToggle && dohToggle.checked);
      const dohProviderEl = document.getElementById('setting-secureDns');
      const isCustomDoh = !!(dohProviderEl && dohProviderEl.value === 'custom');
      document.querySelectorAll('[data-doh-row]').forEach((row) => {
        row.hidden = !dohOn;
      });
      document.querySelectorAll('[data-doh-custom]').forEach((row) => {
        row.hidden = !(dohOn && isCustomDoh);
      });
    }
    updateDnsFieldVisibility();
    ['setting-dnsProvider', 'setting-secureDnsEnabled', 'setting-secureDns'].forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('change', updateDnsFieldVisibility);
      el.addEventListener('input', updateDnsFieldVisibility);
    });

    function isValidDnsAddress(value) {
      const raw = String(value == null ? '' : value).trim();
      if (!raw) return true;
      if (/^\[[0-9a-fA-F:.]+\](?::\d{1,5})?$/.test(raw)) return true;
      if (/^(\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?$/.test(raw)) {
        return raw.split(/[:.]/).slice(0, 4).every((part) => Number(part) <= 255);
      }
      return /^[0-9a-fA-F:]+$/.test(raw) && raw.includes(':');
    }
    function isValidDohUrl(value) {
      const raw = String(value == null ? '' : value).trim();
      if (!raw) return true;
      return /^https:\/\/[^\s]+$/i.test(raw);
    }
    const dnsPrimaryInput = document.getElementById('setting-customDnsPrimary');
    if (dnsPrimaryInput) {
      dnsPrimaryInput.addEventListener('change', () => {
        if (!isValidDnsAddress(dnsPrimaryInput.value)) showToast(PAGE_DATA.dns_invalid_server);
      });
    }
    const dnsSecondaryInput = document.getElementById('setting-customDnsSecondary');
    if (dnsSecondaryInput) {
      dnsSecondaryInput.addEventListener('change', () => {
        if (!isValidDnsAddress(dnsSecondaryInput.value)) showToast(PAGE_DATA.dns_invalid_server);
      });
    }
    const dohUrlInput = document.getElementById('setting-customDohUrl');
    if (dohUrlInput) {
      dohUrlInput.addEventListener('change', () => {
        if (!isValidDohUrl(dohUrlInput.value)) showToast(PAGE_DATA.dns_invalid_doh_url);
      });
    }

    // --- Block AI: global feature toggles ---
    const blockAiFeaturesBox = document.getElementById('setting-blockAiFeatures');
    if (blockAiFeaturesBox) {
      blockAiFeaturesBox.addEventListener('change', () => {
        const features = Array.prototype.slice.call(blockAiFeaturesBox.querySelectorAll('input[type="checkbox"]'))
          .filter((box) => box.checked)
          .map((box) => box.value);
        persistSetting('blockAiFeatures', features);
      });
    }

    // --- Custom ad-block filter rules ---
    const customFiltersInput = document.getElementById('setting-customFilters');
    const saveCustomFiltersBtn = document.getElementById('btn-save-custom-filters');
    if (customFiltersInput && saveCustomFiltersBtn) {
      saveCustomFiltersBtn.addEventListener('click', () => {
        const status = document.getElementById('custom-filters-status');
        Promise.resolve(persistSetting('customFilters', customFiltersInput.value)).then(() => {
          if (!status) return;
          status.textContent = PAGE_DATA.adblock_custom_saved;
          setTimeout(() => { status.textContent = ''; }, 2500);
        });
      });
    }

    // --- Snippets UI Management ---
    let currentSnippets = [];
    (function loadSnippets() {
      const rawSnippets = PAGE_DATA.snippets;
      let value = rawSnippets;
      if (typeof value === 'string') {
        if (!value.trim()) return;
        try { value = JSON.parse(value); } catch (e) { return; }
      }
      if (!Array.isArray(value)) return;
      currentSnippets = value
        .filter(function (item) { return item && typeof item === 'object'; })
        .map(function (item) {
          const rawKey = item.snippet != null ? item.snippet : (item.key != null ? item.key : item.shortcut);
          const rawUrl = item.url != null ? item.url : (item.target != null ? item.target : (item.href != null ? item.href : item.link));
          const rawDesc = item.description != null ? item.description : item.label;
          return {
            snippet: String(rawKey == null ? '' : rawKey).trim().replace(/^\.+/, ''),
            description: rawDesc == null ? '' : String(rawDesc),
            url: rawUrl == null ? '' : String(rawUrl)
          };
        });
    })();

    function normalizeSnippetKey(value) {
      return String(value == null ? '' : value).trim().replace(/^\.+/, '').replace(/\s+/g, '');
    }

    function normalizeSnippetUrl(value) {
      let url = String(value == null ? '' : value).trim();
      if (!url || url === 'https://' || url === 'http://') return '';
      if (url.indexOf('://') === -1) url = 'https://' + url;
      return url;
    }

    // Only complete snippets are persisted. A row that is still being typed, or a
    // duplicate key, must never be written to the settings database.
    function getSavableSnippets() {
      const seen = new Set();
      const list = [];
      currentSnippets.forEach(function (item) {
        const key = normalizeSnippetKey(item.snippet);
        const url = normalizeSnippetUrl(item.url);
        if (!key || !url) return;
        const lower = key.toLowerCase();
        if (seen.has(lower)) return;
        seen.add(lower);
        list.push({
          snippet: key,
          description: String(item.description == null ? '' : item.description).trim(),
          url: url
        });
      });
      return list;
    }

    function saveSnippets() {
      persistSetting('snippets', JSON.stringify(getSavableSnippets()));
    }

    // Snippet keys are stored without the leading dot, but the dot is part of
    // how a snippet is written, so it lives inside the key field itself.
    function stripSnippetDots(value) {
      let key = String(value == null ? '' : value).trim();
      while (key.charAt(0) === '.') key = key.slice(1);
      return key;
    }

    function snippetFieldValue(key) {
      return key ? '.' + key : '.';
    }

    function renderSnippetsList() {
      const container = document.getElementById('snippets-list-container');
      if (!container) return;

      container.textContent = '';

      if (!currentSnippets || currentSnippets.length === 0) {
        const empty = document.createElement('div');
        empty.style.cssText = 'color: var(--text-muted); font-size: 12px; padding: 20px; text-align: center;';
        empty.textContent = 'No snippets set! Add one above, then type its .key in the address bar.';
        container.appendChild(empty);
        return;
      }

      currentSnippets.forEach((item, idx) => {
        const row = document.createElement('div');
        row.className = 'card-row snippet-item-row';
        row.dataset.index = String(idx);
        row.style.cssText = 'display: flex; gap: 10px; align-items: center; flex-wrap: wrap; padding: 14px 20px;';

        const makeInput = (className, value, placeholder) => {
          const input = document.createElement('input');
          input.type = 'text';
          input.className = className;
          input.dataset.index = String(idx);
          input.value = value;
          input.placeholder = placeholder;
          return input;
        };
        const makeCell = (flex, minWidth, label) => {
          const cell = document.createElement('div');
          cell.style.cssText = 'flex: ' + flex + '; min-width: ' + minWidth + ';';
          const title = document.createElement('div');
          title.style.cssText = 'font-size: 10px; color: var(--text-muted); margin-bottom: 2px;';
          title.textContent = label;
          cell.appendChild(title);
          return cell;
        };

        const keyCell = makeCell('1', '130px', PAGE_DATA.snippet_label);
        const keyWrap = document.createElement('div');
        keyWrap.className = 'snippet-prefix-wrapper';
        keyWrap.appendChild(makeInput('snippet-key-input', snippetFieldValue(stripSnippetDots(item.snippet)), '.mail'));
        keyCell.appendChild(keyWrap);
        row.appendChild(keyCell);

        const descCell = makeCell('1.5', '160px', PAGE_DATA.description_label);
        const descInput = makeInput('snippet-desc-input', item.description || '', 'Takes you to gmail');
        descInput.style.width = '100%';
        descCell.appendChild(descInput);
        row.appendChild(descCell);

        const urlCell = makeCell('2', '200px', PAGE_DATA.url_label);
        const urlInput = makeInput('snippet-url-input', item.url || 'https://', 'https://gmail.com');
        urlInput.style.width = '100%';
        urlCell.appendChild(urlInput);
        row.appendChild(urlCell);

        const removeCell = document.createElement('div');
        removeCell.style.cssText = 'display: flex; align-items: flex-end; margin-top: 14px;';
        const removeBtn = document.createElement('button');
        removeBtn.className = 'btn nb-btn btn-danger btn-remove-snippet nb-btn--danger';
        removeBtn.dataset.index = String(idx);
        removeBtn.title = 'Delete Snippet';
        removeBtn.style.cssText = 'padding: 6px 12px; font-size: 14px;';
        removeBtn.textContent = '\u00d7';
        removeCell.appendChild(removeBtn);
        row.appendChild(removeCell);

        container.appendChild(row);
      });

      // Event listeners for inputs
      container.querySelectorAll('.snippet-key-input').forEach(inp => {
        inp.addEventListener('input', () => {
          const idx = parseInt(inp.dataset.index, 10);
          let raw = inp.value;
          if (raw.length > 1 && raw.charAt(0) === '.' && raw.charAt(1) === '.') {
            inp.value = snippetFieldValue(stripSnippetDots(raw));
          }
          if (currentSnippets[idx]) {
            currentSnippets[idx].snippet = stripSnippetDots(inp.value);
            saveSnippets();
          }
        });
        inp.addEventListener('change', () => {
          const idx = parseInt(inp.dataset.index, 10);
          if (!currentSnippets[idx]) return;
          const key = normalizeSnippetKey(inp.value);
          inp.value = snippetFieldValue(key);
          currentSnippets[idx].snippet = key;
          if (!key) {
            showToast('Snippet key cannot be empty');
            return;
          }
          const duplicate = currentSnippets.some((s, i) => i !== idx && normalizeSnippetKey(s.snippet).toLowerCase() === key.toLowerCase());
          if (duplicate) {
            showToast('Another snippet already uses .' + key);
          }
          saveSnippets();
        });
      });

      container.querySelectorAll('.snippet-desc-input').forEach(inp => {
        inp.addEventListener('input', () => {
          const idx = parseInt(inp.dataset.index, 10);
          if (currentSnippets[idx]) {
            currentSnippets[idx].description = inp.value;
            saveSnippets();
          }
        });
        inp.addEventListener('change', () => {
          const idx = parseInt(inp.dataset.index, 10);
          if (currentSnippets[idx]) {
            currentSnippets[idx].description = inp.value.trim();
            saveSnippets();
          }
        });
      });

      container.querySelectorAll('.snippet-url-input').forEach(inp => {
        inp.addEventListener('input', () => {
          const idx = parseInt(inp.dataset.index, 10);
          if (currentSnippets[idx]) {
            currentSnippets[idx].url = inp.value;
            saveSnippets();
          }
        });
        inp.addEventListener('change', () => {
          const idx = parseInt(inp.dataset.index, 10);
          if (!currentSnippets[idx]) return;
          const url = normalizeSnippetUrl(inp.value);
          if (!url) {
            showToast('Enter a destination URL for this snippet');
            return;
          }
          currentSnippets[idx].url = url;
          inp.value = url;
          saveSnippets();
        });
      });

      container.querySelectorAll('.btn-remove-snippet').forEach(btn => {
        btn.addEventListener('click', () => {
          const idx = parseInt(btn.dataset.index, 10);
          if (!isNaN(idx) && idx >= 0 && idx < currentSnippets.length) {
            currentSnippets.splice(idx, 1);
            saveSnippets();
            renderSnippetsList();
          }
        });
      });
    }

    renderSnippetsList();

    const btnAddSnippet = document.getElementById('btn-add-snippet');
    if (btnAddSnippet) {
      btnAddSnippet.addEventListener('click', () => {
        currentSnippets.push({ snippet: '', description: '', url: 'https://' });
        saveSnippets();
        renderSnippetsList();
        const rows = document.querySelectorAll('.snippet-key-input');
        if (rows.length > 0) {
          const lastInput = rows[rows.length - 1];
          lastInput.focus();
          lastInput.setSelectionRange(lastInput.value.length, lastInput.value.length);
        }
      });
    }

    // Radio Grid Selection
    function bindRadioGrid(gridId, settingKey, onSelect) {
      const grid = document.getElementById(gridId);
      if (!grid) return;
      const cards = grid.querySelectorAll('.radio-card');
      cards.forEach(c => {
        c.addEventListener('click', () => {
          cards.forEach(o => o.classList.remove('active'));
          c.classList.add('active');
          const val = c.getAttribute('data-val');
          persistSetting(settingKey, val);
          if (typeof onSelect === 'function') onSelect(val);
        });
      });
    }

    bindRadioGrid('safeBrowsing-selection', 'safeBrowsing');
    bindRadioGrid('performanceMode-selection', 'performanceMode');

    const btnOpenNetwatchBlocklist = document.getElementById('btn-open-netwatch-blocklist');
    if (btnOpenNetwatchBlocklist) {
      btnOpenNetwatchBlocklist.addEventListener('click', () => {
        if (window.naptureAPI && window.naptureAPI.openNetWatchBlocklist) {
          window.naptureAPI.openNetWatchBlocklist();
        }
      });
    }

    // --- Network limiter: live speed readouts and default cap on enable ---
    (function initNetworkLimiterCard() {
      var downloadEl = document.getElementById('network-limiter-download-speed');
      var uploadEl = document.getElementById('network-limiter-upload-speed');
      var card = document.getElementById('network-limiter-card');
      var toggle = document.getElementById('setting-networkLimiterEnabled');
      var capSelect = document.getElementById('setting-networkLimiterCap');
      if (!downloadEl || !uploadEl) return;

      var setSpeeds = function (download, upload) {
        downloadEl.textContent = download || '0.0 KB/s';
        uploadEl.textContent = upload || '0.0 KB/s';
      };
      var isCardVisible = function () {
        if (!card || document.hidden) return false;
        if (typeof card.offsetParent === 'undefined') return true;
        return card.offsetParent !== null;
      };
      var refreshSpeeds = function () {
        if (!window.naptureAPI || typeof window.naptureAPI.getNetworkSpeed !== 'function') return;
        if (!isCardVisible()) {
          setSpeeds('0.0 KB/s', '0.0 KB/s');
          return;
        }
        Promise.resolve(window.naptureAPI.getNetworkSpeed()).then(function (speed) {
          if (!speed) return;
          setSpeeds(speed.downloadText, speed.uploadText);
        }).catch(function () {});
      };
      refreshSpeeds();
      setInterval(refreshSpeeds, 1000);
      document.addEventListener('visibilitychange', function () {
        if (document.hidden) setSpeeds('0.0 KB/s', '0.0 KB/s');
        else refreshSpeeds();
      });

      // Turning the limiter on from Unlimited picks the sensible 1 MB/s default.
      if (toggle && capSelect) {
        toggle.addEventListener('change', function () {
          if (toggle.checked && capSelect.value === 'unlimited') {
            capSelect.value = '1mb';
            persistSetting('networkLimiterCap', '1mb');
          }
        });
      }
    })();

    // Import from File (HTML / JSON)
    const btnImportFile = document.getElementById('btn-import-file');
    if (btnImportFile) {
      btnImportFile.addEventListener('click', () => {
        if (window.naptureAPI && window.naptureAPI.importBookmarksFile) {
          const origText = btnImportFile.textContent;
          btnImportFile.textContent = 'Importing...';
          btnImportFile.disabled = true;
          window.naptureAPI.importBookmarksFile().then(res => {
            btnImportFile.disabled = false;
            if (res && res.success) {
              const count = res.importedBookmarksCount || 0;
              btnImportFile.textContent = 'Imported (' + count + ' Bookmarks)';
              showToast('Successfully imported ' + count + ' bookmarks from file!');
              setTimeout(() => { btnImportFile.textContent = origText; }, 4000);
            } else if (res && res.canceled) {
              btnImportFile.textContent = origText;
            } else {
              btnImportFile.textContent = origText;
              showToast('Failed to import bookmarks file: ' + (res.error || 'Unknown error'));
            }
          }).catch(err => {
            btnImportFile.disabled = false;
            btnImportFile.textContent = origText;
            showToast('Error importing bookmark file');
          });
        }
      });
    }

    function getImportTypes() {
      const isChecked = (id, fallback) => {
        const el = document.getElementById(id);
        return el ? el.checked : fallback;
      };
      return {
        bookmarks: isChecked('import-type-bookmarks', true),
        history: isChecked('import-type-history', true),
        cookies: isChecked('import-type-cookies', true)
      };
    }

    // Individual Import Target Buttons
    document.querySelectorAll('.btn-import-target').forEach(btn => {
      btn.addEventListener('click', () => {
        const browser = btn.getAttribute('data-browser') || 'chrome';
        const origText = btn.textContent;
        const types = getImportTypes();
        if (!types.bookmarks && !types.history && !types.cookies) {
          showToast('Select at least one thing to import (bookmarks, history or cookies).');
          return;
        }
        btn.textContent = 'Importing...';
        btn.disabled = true;
        if (window.naptureAPI && window.naptureAPI.importBrowserData) {
          window.naptureAPI.importBrowserData(browser, types).then(res => {
            if (!res) {
              btn.disabled = false;
              btn.textContent = origText;
              showToast('Import failed for ' + browser.toUpperCase() + '.');
              return;
            }
            const bmCount = res.importedBookmarksCount || 0;
            const histCount = res.importedHistoryCount || 0;
            const cookieCount = res.importedCookiesCount || 0;
            const parts = [];
            if (bmCount > 0) parts.push(bmCount + ' Bookmarks');
            if (histCount > 0) parts.push(histCount + ' History');
            if (cookieCount > 0) parts.push(cookieCount + ' Cookies');
            if (parts.length > 0) {
              btn.textContent = 'Imported (' + parts.join(', ') + ')';
              showToast('Imported ' + parts.join(', ') + ' from ' + browser.toUpperCase() + '.');
            } else {
              btn.textContent = 'No Data Found';
              showToast('No matching ' + (types.cookies ? 'bookmarks, history or cookies' : (types.history ? 'bookmarks or history' : 'bookmarks')) + ' found in ' + browser.toUpperCase() + ' profile.');
              setTimeout(() => { btn.textContent = origText; }, 3000);
            }

            // Merge imported bookmarks tree into renderer customBookmarks & localStorage
            if (res.importedBookmarks && Array.isArray(res.importedBookmarks) && res.importedBookmarks.length > 0) {
              try {
                const existingSaved = localStorage.getItem('napture-bookmarks');
                let currentList = existingSaved ? JSON.parse(existingSaved) : [];
                const existingUrls = new Set();
                const collect = (list) => {
                  list.forEach(item => {
                    if (item.url) existingUrls.add(item.url.trim().toLowerCase());
                    if (item.children) collect(item.children);
                  });
                };
                collect(currentList);

                const filterNew = (nodes) => {
                  return nodes.filter(n => {
                    if (n.type === 'link') {
                      const u = (n.url || '').trim().toLowerCase();
                      if (existingUrls.has(u)) return false;
                      existingUrls.add(u);
                      return true;
                    } else if (n.type === 'folder' && n.children) {
                      n.children = filterNew(n.children);
                      return n.children.length > 0;
                    }
                    return true;
                  });
                };

                const fresh = filterNew(res.importedBookmarks);
                if (fresh.length > 0) {
                  currentList.push(...fresh);
                  localStorage.setItem('napture-bookmarks', JSON.stringify(currentList));
                  if (window.naptureAPI && window.naptureAPI.saveBookmarksTree) {
                    window.naptureAPI.saveBookmarksTree(currentList);
                  }
                  if (typeof loadBookmarks === 'function') {
                    loadBookmarks();
                  } else if (window.parent && typeof window.parent.loadBookmarks === 'function') {
                    window.parent.loadBookmarks();
                  }
                }
              } catch (e) {
                console.error('Error merging imported bookmarks:', e);
              }
            }

            setTimeout(() => { btn.textContent = origText; btn.disabled = false; }, 4000);
          });
        }
      });
    });

    const btnChangeDL = document.getElementById('btn-change-download');
    if (btnChangeDL) {
      btnChangeDL.addEventListener('click', () => {
        if (window.naptureAPI && window.naptureAPI.selectDownloadDirectory) {
          window.naptureAPI.selectDownloadDirectory().then(newPath => {
            if (newPath) {
              const dlDisplay = document.getElementById('display-download-path');
              if (dlDisplay) dlDisplay.textContent = newPath;
              showToast('Download destination updated.');
            }
          });
        }
      });
    }

    const btnReset = document.getElementById('btn-reset-defaults');
    if (btnReset) {
      btnReset.addEventListener('click', () => {
        if (confirm('Are you sure you want to reset all preferences to factory default values?')) {
          if (window.naptureAPI && window.naptureAPI.resetAllSettings) {
            window.naptureAPI.resetAllSettings().then(() => {
              showToast('All preferences restored to factory default.');
              setTimeout(() => { location.reload(); }, 800);
            });
          }
        }
      });
    }

    const btnResetAll = document.getElementById('btn-reset-all');
    if (btnResetAll) {
      btnResetAll.addEventListener('click', () => {
        if (confirm('Are you sure you want to reset EVERYTHING? This will permanently delete all your bookmarks, history, open & pinned tabs, download logs, and restore all preferences to factory defaults. This action cannot be undone.')) {
          if (window.naptureAPI && window.naptureAPI.resetAllData) {
            btnResetAll.disabled = true;
            btnResetAll.textContent = 'Resetting...';
            window.naptureAPI.resetAllData().then(() => {
              showToast('All browser data reset to factory defaults.');
              setTimeout(() => { location.reload(); }, 1000);
            }).catch(() => {
              btnResetAll.disabled = false;
              btnResetAll.textContent = 'Reset All';
              showToast('Failed to reset all data.');
            });
          }
        }
      });
    }

    // Delete Napture: typing DELETE is required before the confirm button works.
    const DELETE_CONFIRM_TEXT = 'DELETE';
    function isDeleteNaptureConfirmed(value) {
      return typeof value === 'string' && value.trim() === DELETE_CONFIRM_TEXT;
    }
    const btnDeleteNapture = document.getElementById('btn-delete-napture');
    const modalDeleteNapture = document.getElementById('modal-delete-napture');
    const inputDeleteNapture = document.getElementById('delete-napture-input');
    const btnConfirmDeleteNapture = document.getElementById('btn-confirm-delete-napture');
    const btnCancelDeleteNapture = document.getElementById('btn-cancel-delete-napture');
    const deleteConfirmDefaultText = btnConfirmDeleteNapture ? btnConfirmDeleteNapture.textContent : '';
    function resetDeleteNaptureModal() {
      if (inputDeleteNapture) inputDeleteNapture.value = '';
      if (btnConfirmDeleteNapture) {
        btnConfirmDeleteNapture.disabled = true;
        btnConfirmDeleteNapture.textContent = deleteConfirmDefaultText;
      }
      if (modalDeleteNapture) modalDeleteNapture.style.display = 'none';
    }
    if (btnDeleteNapture && modalDeleteNapture) {
      btnDeleteNapture.addEventListener('click', () => {
        resetDeleteNaptureModal();
        modalDeleteNapture.style.display = 'flex';
        if (inputDeleteNapture) inputDeleteNapture.focus();
      });
    }
    if (inputDeleteNapture && btnConfirmDeleteNapture) {
      inputDeleteNapture.addEventListener('input', () => {
        btnConfirmDeleteNapture.disabled = !isDeleteNaptureConfirmed(inputDeleteNapture.value);
      });
    }
    if (btnCancelDeleteNapture) {
      btnCancelDeleteNapture.addEventListener('click', resetDeleteNaptureModal);
    }
    if (btnConfirmDeleteNapture) {
      btnConfirmDeleteNapture.addEventListener('click', () => {
        if (!inputDeleteNapture || !isDeleteNaptureConfirmed(inputDeleteNapture.value)) return;
        const api = window.naptureAPI;
        if (!api || typeof api.deleteNapture !== 'function') {
          showToast('Could not delete Napture from this page. Open Settings again and try.');
          resetDeleteNaptureModal();
          return;
        }
        btnConfirmDeleteNapture.disabled = true;
        const deletingText = btnConfirmDeleteNapture.getAttribute('data-deleting-text');
        if (deletingText) btnConfirmDeleteNapture.textContent = deletingText;
        api.deleteNapture(DELETE_CONFIRM_TEXT).catch((err) => {
          const message = String((err && err.message) || err || 'Could not delete Napture.')
            .replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, '');
          showToast(message || 'Could not delete Napture.');
          resetDeleteNaptureModal();
        });
      });
    }

    const btnMakeDefault = document.getElementById('btn-make-default');
    if (btnMakeDefault) {
      btnMakeDefault.addEventListener('click', async () => {
        if (window.naptureAPI && window.naptureAPI.makeDefaultBrowser) {
          btnMakeDefault.disabled = true;
          btnMakeDefault.textContent = 'Setting Default...';
          const success = await window.naptureAPI.makeDefaultBrowser();
          if (success) {
            if (navigator.userAgent.includes('Windows')) {
              showToast('Opening Windows Default Apps Settings. Please set Napture.');
            } else {
              showToast('Napture has been configured as your default web browser!');
            }
          } else {
            showToast('Failed to initiate default browser setup.');
          }
          btnMakeDefault.disabled = false;
          btnMakeDefault.textContent = 'Make Default';
          setTimeout(checkDefaultBrowserStatus, 1000);
        }
      });
    }

    // Update Check logic
    const btnCheckUpdate = document.getElementById('btn-check-update');
    const btnCheckUpdateText = document.getElementById('btn-check-update-text');
    const updateCardStatus = document.getElementById('update-card-status');
    const updateCardNotes = document.getElementById('update-card-notes');
    let latestUpdateResult = null;

    function renderUpdateNotes(notes) {
      if (typeof renderReleaseNotesMarkdown === 'function') {
        return renderReleaseNotesMarkdown(notes);
      }
      return '<p>' + escapeHtml(notes || 'Performance improvements and bug fixes.') + '</p>';
    }

    if (updateCardNotes && typeof updateCardNotes.addEventListener === 'function') {
      updateCardNotes.addEventListener('click', (event) => {
        const target = event.target;
        const link = target && target.closest ? target.closest('a[data-external-url]') : null;
        if (!link) return;
        event.preventDefault();
        const url = link.getAttribute('data-external-url') || '';
        const isHttp = url.indexOf('http://') === 0 || url.indexOf('https://') === 0;
        if (isHttp && window.naptureAPI && window.naptureAPI.openExternal) {
          window.naptureAPI.openExternal(url);
        }
      });
    }

    // Before downloading, show the package size and a rough time based on the
    // last transfer Napture measured. A first run falls back to 5 MB/s; the
    // updater window still shows the live ETA during the download.
    const DEFAULT_UPDATE_SPEED_BPS = 5 * 1024 * 1024;
    function formatUpdateSize(bytes) {
      const value = Number(bytes);
      if (!Number.isFinite(value) || value <= 0) return '';
      if (value >= 1024 * 1024 * 1024) return (value / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
      if (value >= 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + ' MB';
      if (value >= 1024) return Math.round(value / 1024) + ' KB';
      return Math.round(value) + ' B';
    }
    function formatUpdateSpeed(bytesPerSecond) {
      const value = Number(bytesPerSecond);
      if (!Number.isFinite(value) || value <= 0) return '';
      if (value >= 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + ' MB/s';
      if (value >= 1024) return Math.round(value / 1024) + ' KB/s';
      return Math.round(value) + ' B/s';
    }
    function formatUpdateEta(bytes, bytesPerSecond) {
      const value = Number(bytes);
      const speed = Number(bytesPerSecond);
      if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(speed) || speed <= 0) return '';
      const seconds = Math.max(1, Math.round(value / speed));
      if (seconds < 60) return 'about ' + seconds + 's';
      const minutes = Math.floor(seconds / 60);
      const rest = seconds % 60;
      return 'about ' + minutes + 'm' + (rest ? ' ' + rest + 's' : '');
    }
    function formatUpdateDownloadMeta(bytes, lastSpeedBps) {
      const size = formatUpdateSize(bytes);
      if (!size) return '';
      const speed = Number(lastSpeedBps) > 0 ? Number(lastSpeedBps) : DEFAULT_UPDATE_SPEED_BPS;
      const eta = formatUpdateEta(bytes, speed);
      const speedText = formatUpdateSpeed(speed);
      return size + (eta && speedText ? ' · ' + eta + ' at ' + speedText : '');
    }

    function applyBackgroundUpdateState(state) {
      const res = latestUpdateResult;
      if (!res || !res.updateAvailable || res.manual) return;
      if (!state || typeof state !== 'object') return;
      if (state.version && res.version && state.version !== res.version) return;
      res.background_download = state;
      const phase = state.state || 'idle';
      const percent = Math.max(0, Math.min(100, Math.round(Number(state.percent) || 0)));
      if (phase === 'downloading' || phase === 'preparing') {
        btnCheckUpdate.dataset.action = 'install';
        btnCheckUpdate.disabled = true;
        btnCheckUpdate.classList.remove('btn-primary', 'nb-btn--primary');
        btnCheckUpdate.classList.add('btn-success', 'nb-btn--success');
        if (btnCheckUpdateText) {
          btnCheckUpdateText.textContent = phase === 'preparing' ? 'Preparing...' : 'Downloading...';
        }
        if (updateCardStatus) {
          const progressText = phase === 'downloading' && percent > 0 ? ' (' + percent + '%)' : '';
          updateCardStatus.innerHTML = '<span class="update-status-badge info">Downloading version ' + escapeHtml(res.version) + ' in the background' + progressText + '. You can keep browsing.</span>';
        }
      } else if (phase === 'ready') {
        btnCheckUpdate.dataset.action = 'install';
        btnCheckUpdate.disabled = false;
        btnCheckUpdate.classList.remove('btn-primary', 'nb-btn--primary');
        btnCheckUpdate.classList.add('btn-success', 'nb-btn--success');
        if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Restart and Update';
        if (updateCardStatus) {
          updateCardStatus.innerHTML = '<span class="update-status-badge success">Version ' + escapeHtml(res.version) + ' is downloaded and ready. Restart Napture to finish updating.</span>';
        }
      } else if (phase === 'error') {
        btnCheckUpdate.dataset.action = 'install';
        btnCheckUpdate.disabled = false;
        btnCheckUpdate.classList.remove('btn-primary', 'nb-btn--primary');
        btnCheckUpdate.classList.add('btn-success', 'nb-btn--success');
        if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Retry Update';
        if (updateCardStatus) {
          const reason = state.error ? ': ' + escapeHtml(state.error) : '';
          updateCardStatus.innerHTML = '<span class="update-status-badge error">Background download failed' + reason + '. Click to retry.</span>';
        }
      } else if (phase === 'cancelled') {
        btnCheckUpdate.dataset.action = 'install';
        btnCheckUpdate.disabled = false;
        btnCheckUpdate.classList.remove('btn-primary', 'nb-btn--primary');
        btnCheckUpdate.classList.add('btn-success', 'nb-btn--success');
        if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Install and Update';
        if (updateCardStatus) {
          updateCardStatus.innerHTML = '<span class="update-status-badge info">Update download paused. Click to continue.</span>';
        }
      }
    }

    if (window.naptureAPI && typeof window.naptureAPI.onUpdateDownloadState === 'function') {
      window.naptureAPI.onUpdateDownloadState((state) => {
        if (!latestUpdateResult || !latestUpdateResult.updateAvailable || latestUpdateResult.manual) return;
        applyBackgroundUpdateState(state);
      });
    }

    if (btnCheckUpdate) {
      btnCheckUpdate.addEventListener('click', () => {
        // A manual update opens the published installer; nothing can be installed
        // in place on these platforms.
        if (btnCheckUpdate.dataset.action === 'download') {
          const downloadUrl = btnCheckUpdate.dataset.downloadUrl;
          const downloadName = btnCheckUpdate.dataset.downloadName || 'installer';
          const progressWrap = document.getElementById('update-card-progress');
          const progressBar = document.getElementById('update-progress-bar-inner');
          const progressPercent = document.getElementById('update-progress-percent');
          const progressStatus = document.getElementById('update-progress-status');

          // Download inside Napture. Handing the URL to the system browser
          // fails silently when the machine has no default browser configured.
          if (btnCheckUpdate.dataset.downloadPackage === '1' && window.naptureAPI && window.naptureAPI.downloadUpdatePackage) {
            btnCheckUpdate.disabled = true;
            if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Downloading...';
            if (progressWrap) progressWrap.style.display = 'block';
            if (progressBar) progressBar.style.width = '0%';
            if (progressPercent) progressPercent.textContent = '0%';
            if (progressStatus) progressStatus.textContent = 'Downloading ' + downloadName + '...';
            if (updateCardStatus) {
              updateCardStatus.innerHTML = '<span class="update-status-badge info">Downloading ' + downloadName + '...</span>';
            }

            let unsubscribe = null;
            if (window.naptureAPI.onUpdateDownloadProgress) {
              unsubscribe = window.naptureAPI.onUpdateDownloadProgress((data) => {
                const percent = data && Number.isFinite(data.percent) ? data.percent : 0;
                if (progressBar) progressBar.style.width = percent + '%';
                if (progressPercent) progressPercent.textContent = percent + '%';
                const resumedFrom = data && Number(data.resumedFromBytes) > 0 ? Number(data.resumedFromBytes) : 0;
                if (progressStatus && resumedFrom > 0) {
                  progressStatus.textContent = 'Resuming from ' + formatUpdateSize(resumedFrom) + ' already downloaded...';
                }
              });
            }
            const stopProgress = () => {
              if (typeof unsubscribe === 'function') unsubscribe();
              unsubscribe = null;
            };

            window.naptureAPI.downloadUpdatePackage().then((res) => {
              stopProgress();
              btnCheckUpdate.disabled = false;
              if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Download Again';
              if (progressBar) progressBar.style.width = '100%';
              if (progressPercent) progressPercent.textContent = '100%';
              if (progressStatus) progressStatus.textContent = 'Download complete';
              if (updateCardStatus) {
                updateCardStatus.innerHTML = '<span class="update-status-badge success">Downloaded ' + ((res && res.file_name) || downloadName) + '. Open it from your Downloads folder to upgrade.</span>';
              }
            }).catch((err) => {
              stopProgress();
              if (progressWrap) progressWrap.style.display = 'none';
              btnCheckUpdate.disabled = false;
              if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Retry Download';
              if (updateCardStatus) {
                updateCardStatus.innerHTML = '<span class="update-status-badge error">Download failed: ' + ((err && err.message) || 'unknown error') + '</span>';
              }
            });
            return;
          }

          // Fallback for builds whose preload predates downloadUpdatePackage.
          if (downloadUrl && window.naptureAPI && window.naptureAPI.openExternal) {
            window.naptureAPI.openExternal(downloadUrl);
          }
          return;
        }

        // If an update is already ready, install and restart. A verified
        // background copy makes this a restart-only step; otherwise this
        // falls back to downloading the package in the foreground.
        if (btnCheckUpdate.dataset.action === 'install') {
          const progressWrap = document.getElementById('update-card-progress');
          const progressBar = document.getElementById('update-progress-bar-inner');
          const progressPercent = document.getElementById('update-progress-percent');
          const progressStatus = document.getElementById('update-progress-status');
          const backgroundReady = !!(latestUpdateResult && latestUpdateResult.background_download && latestUpdateResult.background_download.state === 'ready');

          btnCheckUpdate.disabled = true;
          if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Installing...';
          if (updateCardStatus) updateCardStatus.innerHTML = '<span class="update-status-badge info">' + (backgroundReady ? 'Restarting to finish the update...' : 'Downloading the update package...') + '</span>';
          if (progressWrap) progressWrap.style.display = 'block';
          if (progressBar) progressBar.style.width = backgroundReady ? '100%' : '0%';
          if (progressPercent) progressPercent.textContent = backgroundReady ? '100%' : '0%';
          if (progressStatus) progressStatus.textContent = backgroundReady ? 'Installing the downloaded update...' : 'Downloading update package...';

          let unsubscribe = null;
          const stopProgress = () => {
            if (typeof unsubscribe === 'function') unsubscribe();
            unsubscribe = null;
          };
          if (window.naptureAPI.onUpdateDownloadProgress) {
            unsubscribe = window.naptureAPI.onUpdateDownloadProgress((data) => {
              if (!data) return;
              const percent = Number.isFinite(data.percent) ? data.percent : 0;
              if (progressBar) progressBar.style.width = percent + '%';
              if (progressPercent) progressPercent.textContent = percent + '%';
              const resumedFrom = Number(data.resumedFromBytes) > 0 ? Number(data.resumedFromBytes) : 0;
              if (resumedFrom > 0) {
                if (progressStatus) progressStatus.textContent = 'Resuming from ' + formatUpdateSize(resumedFrom) + ' already downloaded...';
              } else if (progressStatus && data.status) {
                progressStatus.textContent = data.status;
              }
            });
          }

          if (window.naptureAPI && window.naptureAPI.installUpdate) {
            window.naptureAPI.installUpdate().then((result) => {
              // The dev console's simulated installer ends without a restart.
              if (result && result.simulated) {
                stopProgress();
                if (progressWrap) progressWrap.style.display = 'none';
                if (updateCardStatus) {
                  updateCardStatus.innerHTML = '<span class="update-status-badge success">Simulated update finished. Nothing was changed.</span>';
                }
                btnCheckUpdate.disabled = false;
                if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Install and Update';
                return;
              }
              if (!result || !result.cancelled) return;
              stopProgress();
              if (progressWrap) progressWrap.style.display = 'none';
              if (updateCardStatus) {
                updateCardStatus.innerHTML = '<span class="update-status-badge info">Update cancelled. Nothing was changed. The download will resume next time.</span>';
              }
              btnCheckUpdate.disabled = false;
              if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Install and Update';
            }).catch(err => {
              stopProgress();
              if (progressWrap) progressWrap.style.display = 'none';
              if (updateCardStatus) updateCardStatus.innerHTML = '<span class="update-status-badge error">Update failed: ' + formatUpdateError(err) + '</span>';
              btnCheckUpdate.disabled = false;
              if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Retry Install';
            });
          } else {
            stopProgress();
          }
          return;
        }

        btnCheckUpdate.classList.add('checking');
        btnCheckUpdate.disabled = true;
        if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Checking...';
        if (updateCardStatus) updateCardStatus.textContent = 'Contacting update server...';
        if (updateCardNotes) updateCardNotes.style.display = 'none';
        const checkProgress = document.getElementById('update-card-progress');
        if (checkProgress) checkProgress.style.display = 'none';

        if (window.naptureAPI && window.naptureAPI.checkForUpdates) {
          window.naptureAPI.checkForUpdates().then((res) => {
            btnCheckUpdate.classList.remove('checking');
            btnCheckUpdate.disabled = false;
            latestUpdateResult = res || null;
            
            if (res.updateAvailable && res.manual) {
              const manualUrl = res.installer_url || res.release_url;
              if (manualUrl) {
                btnCheckUpdate.dataset.action = 'download';
                btnCheckUpdate.dataset.downloadUrl = manualUrl;
                btnCheckUpdate.dataset.downloadName = res.installer_name || '';
                btnCheckUpdate.dataset.downloadPackage = res.installer_url ? '1' : '0';
              } else {
                delete btnCheckUpdate.dataset.action;
                delete btnCheckUpdate.dataset.downloadUrl;
                delete btnCheckUpdate.dataset.downloadName;
                delete btnCheckUpdate.dataset.downloadPackage;
              }
              btnCheckUpdate.classList.remove('btn-success', 'nb-btn--success');
              btnCheckUpdate.classList.add('btn-primary', 'nb-btn--primary');
              if (btnCheckUpdateText) {
                btnCheckUpdateText.textContent = res.installer_url ? 'Download' : 'Open Releases';
              }
              if (updateCardStatus) {
                const meta = formatUpdateDownloadMeta(res.installer_size || res.download_size, res.last_download_speed_bps);
                updateCardStatus.innerHTML = res.installer_url
                  ? '<span class="update-status-badge info">Version ' + res.version + ' is available' + (meta ? ' (' + meta + ')' : '') + '. Download the ' + res.installer_name + ' installer and run it to upgrade.</span>'
                  : '<span class="update-status-badge info">Version ' + res.version + ' is available, but this release has no package for your system. Check the release page for other platforms.</span>';
              }
            } else if (res.updateAvailable) {
              btnCheckUpdate.dataset.action = 'install';
              if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Install and Update';
              btnCheckUpdate.classList.remove('btn-primary', 'nb-btn--primary');
              btnCheckUpdate.classList.add('btn-success', 'nb-btn--success');
              if (updateCardStatus) {
                const meta = formatUpdateDownloadMeta(res.download_size || res.installer_size, res.last_download_speed_bps);
                updateCardStatus.innerHTML = '<span class="update-status-badge success">Version ' + res.version + ' is ready' + (meta ? ' (' + meta + ')' : '') + '. Napture will restart and reopen your tabs.</span>';
              }
              if (updateCardNotes) {
                updateCardNotes.style.display = 'block';
                updateCardNotes.innerHTML = '<strong>Release Notes:</strong>' + renderUpdateNotes(res.release_notes);
              }
              if (res.background_download && res.background_download.state && res.background_download.state !== 'idle') {
                applyBackgroundUpdateState(res.background_download);
              }
            } else if (res.error) {
              if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Check Again';
              if (updateCardStatus) updateCardStatus.innerHTML = '<span class="update-status-badge error">Unable to check: ' + res.error + '</span>';
            } else {
              latestUpdateResult = null;
              delete btnCheckUpdate.dataset.action;
              btnCheckUpdate.classList.remove('btn-success', 'nb-btn--success');
              btnCheckUpdate.classList.add('btn-primary', 'nb-btn--primary');
              if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Check for Updates';
              if (updateCardStatus) updateCardStatus.innerHTML = '<span class="update-status-badge success">Napture is up to date</span>';
            }
          }).catch(err => {
            btnCheckUpdate.classList.remove('checking');
            btnCheckUpdate.disabled = false;
            if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Check Again';
            if (updateCardStatus) updateCardStatus.innerHTML = '<span class="update-status-badge error">Failed to check for updates</span>';
          });
        } else {
          btnCheckUpdate.classList.remove('checking');
          btnCheckUpdate.disabled = false;
          if (btnCheckUpdateText) btnCheckUpdateText.textContent = 'Check for Updates';
          if (updateCardStatus) updateCardStatus.textContent = 'Updater API not available in this environment.';
        }
      });
    }

    // Modal dialog handling
    const modalClear = document.getElementById('modal-clear');
    const btnOpenClear = document.getElementById('btn-open-clear');
    const btnCloseModal = document.getElementById('btn-close-modal');
    const btnConfirmClear = document.getElementById('btn-confirm-clear');

    if (btnOpenClear && modalClear) {
      btnOpenClear.addEventListener('click', () => { modalClear.style.display = 'flex'; });
    }
    if (btnCloseModal && modalClear) {
      btnCloseModal.addEventListener('click', () => { modalClear.style.display = 'none'; });
    }
    if (btnConfirmClear && modalClear) {
      btnConfirmClear.addEventListener('click', () => {
        const options = {
          history: document.getElementById('chk-history').checked,
          cookies: document.getElementById('chk-cookies').checked,
          cache: document.getElementById('chk-cache').checked,
          downloads: document.getElementById('chk-downloads').checked
        };
        btnConfirmClear.textContent = 'Clearing...';
        btnConfirmClear.disabled = true;
        if (window.naptureAPI && window.naptureAPI.clearBrowsingData) {
          window.naptureAPI.clearBrowsingData(options).then(() => {
            modalClear.style.display = 'none';
            btnConfirmClear.textContent = 'Clear Data';
            btnConfirmClear.disabled = false;
            showToast('Selected browsing records cleared.');
          });
        }
      });
    }

    // --- Panel layout presets ---
    const layoutPresetSelect = document.getElementById('panel-layout-preset');
    if (layoutPresetSelect) {
      layoutPresetSelect.addEventListener('change', async () => {
        const preset = LAYOUT_PRESETS.find((candidate) => candidate.id === layoutPresetSelect.value);
        if (!preset) return;
        layoutPresetSelect.disabled = true;
        try {
          await persistSetting('panelLayout', JSON.stringify(preset.layout));
          showToast(preset.name + ' layout applied');
        } catch (error) {
          showToast('Could not apply the panel layout');
        } finally {
          layoutPresetSelect.disabled = false;
          layoutPresetSelect.value = '';
        }
      });
    }

    // --- Saved panel layouts ---
    let savedPanelLayouts = SAVED_PANEL_LAYOUTS.slice();
    const savedLayoutsList = document.getElementById('custom-layouts-list');
    const saveLayoutBtn = document.getElementById('btn-save-custom-layout');
    const layoutNameInput = document.getElementById('custom-layout-name');

    function renderSavedLayouts() {
      if (!savedLayoutsList) return;
      if (!savedPanelLayouts.length) {
        savedLayoutsList.innerHTML = '<div class="card-row"><div class="row-info"><div class="row-desc">No saved layouts yet. Arrange the panels in the browser, then save the layout here.</div></div></div>';
        return;
      }
      savedLayoutsList.innerHTML = savedPanelLayouts.map((entry) => (
        '<div class="card-row" data-saved-layout-id="' + escapeHtml(entry.id) + '">' +
          '<div class="row-info"><div class="row-label custom-layout-name">' + escapeHtml(entry.name) + '</div></div>' +
          '<div class="custom-layout-actions">' +
            '<button type="button" class="btn nb-btn" data-apply-saved-layout="' + escapeHtml(entry.id) + '">Apply</button>' +
            '<button type="button" class="btn nb-btn btn-danger nb-btn--danger" data-delete-saved-layout="' + escapeHtml(entry.id) + '">Delete</button>' +
          '</div>' +
        '</div>'
      )).join('');
    }

    // The panel editor persists every change, so reading the setting at save
    // time captures the layout as the user last left it, even if Settings was
    // already open while they arranged it.
    async function readLivePanelLayout() {
      try {
        if (window.naptureAPI && window.naptureAPI.getSettings) {
          const all = await window.naptureAPI.getSettings();
          let parsed = all && all.panelLayout;
          if (typeof parsed === 'string') parsed = JSON.parse(parsed);
          if (parsed && typeof parsed === 'object' && Array.isArray(parsed.panels) && parsed.panels.length) return parsed;
        }
      } catch (error) {}
      return CURRENT_PANEL_LAYOUT;
    }

    function persistSavedLayouts() {
      return persistSetting('customPanelLayouts', JSON.stringify(savedPanelLayouts));
    }

    async function saveCurrentLayout() {
      const name = (layoutNameInput && layoutNameInput.value.trim()) || ('Layout ' + (savedPanelLayouts.length + 1));
      const layout = await readLivePanelLayout();
      if (!layout || !Array.isArray(layout.panels)) {
        showToast('No panel layout to save yet');
        return;
      }
      const copy = JSON.parse(JSON.stringify(layout));
      const existing = savedPanelLayouts.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
      if (existing) {
        savedPanelLayouts = savedPanelLayouts.map((entry) => (
          entry.id === existing.id ? { id: entry.id, name: name, layout: copy } : entry
        ));
      } else {
        savedPanelLayouts = savedPanelLayouts.concat([{ id: 'layout-' + Date.now().toString(36), name: name, layout: copy }]);
      }
      if (saveLayoutBtn) saveLayoutBtn.disabled = true;
      try {
        await persistSavedLayouts();
        if (layoutNameInput) layoutNameInput.value = '';
        renderSavedLayouts();
        showToast(existing ? 'Saved layout updated' : 'Layout saved');
      } catch (error) {
        showToast('Could not save the layout');
      } finally {
        if (saveLayoutBtn) saveLayoutBtn.disabled = false;
      }
    }

    async function applySavedLayout(id) {
      const entry = savedPanelLayouts.find((candidate) => candidate.id === id);
      if (!entry) return;
      try {
        await persistSetting('panelLayout', JSON.stringify(entry.layout));
        showToast(entry.name + ' layout applied');
      } catch (error) {
        showToast('Could not apply the saved layout');
      }
    }

    async function deleteSavedLayout(id) {
      const entry = savedPanelLayouts.find((candidate) => candidate.id === id);
      if (!entry) return;
      savedPanelLayouts = savedPanelLayouts.filter((candidate) => candidate.id !== id);
      try {
        await persistSavedLayouts();
        renderSavedLayouts();
        showToast('Deleted ' + entry.name);
      } catch (error) {
        showToast('Could not delete the saved layout');
      }
    }

    if (saveLayoutBtn) saveLayoutBtn.addEventListener('click', saveCurrentLayout);
    if (layoutNameInput) {
      layoutNameInput.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        saveCurrentLayout();
      });
    }
    if (savedLayoutsList) {
      savedLayoutsList.addEventListener('click', (event) => {
        const applyBtn = event.target.closest('[data-apply-saved-layout]');
        if (applyBtn) { applySavedLayout(applyBtn.dataset.applySavedLayout); return; }
        const deleteBtn = event.target.closest('[data-delete-saved-layout]');
        if (deleteBtn) deleteSavedLayout(deleteBtn.dataset.deleteSavedLayout);
      });
    }
    renderSavedLayouts();

    // --- Toolbar Customizer Visual Builder Controller ---
    const DEFAULT_TOOLBAR_LAYOUT = [
      { id: 'home-btn', type: 'system', name: 'Home Button', enabled: true },
      { id: 'sep-1', type: 'separator', name: 'Fixed Separator', enabled: true },
      { id: 'back-btn', type: 'system', name: 'Back Button', enabled: true },
      { id: 'forward-btn', type: 'system', name: 'Forward Button', enabled: true },
      { id: 'reload-btn', type: 'system', name: 'Reload Button', enabled: true },
      { id: 'margin-1', type: 'margin', name: 'Flexible Space', enabled: true },
      { id: 'address-container', type: 'system', name: 'Address Bar & Search', enabled: true }
    ];

    function validateToolbarLayout(layout, defaultLayout = null) {
      const fallback = defaultLayout || DEFAULT_TOOLBAR_LAYOUT;
      if (!Array.isArray(layout) || layout.length === 0) {
        return JSON.parse(JSON.stringify(fallback));
      }

      const validTypes = new Set(['system', 'link', 'folder', 'margin', 'spacer', 'separator', 'extension']);
      const knownSystemIds = new Set([
        'brand-menu-btn', 'back-btn', 'forward-btn', 'reload-btn', 'home-btn',
        'address-container', 'downloads-btn', 'history-btn', 'bookmarks-btn', 'newtab-btn'
      ]);

      const seenIds = new Set();
      const sanitized = [];
      let hasAddressBar = false;

      for (const item of layout) {
        if (!item || typeof item !== 'object') continue;
        let { id, type, name, url, width, enabled, children, extensionId } = item;

        if (!id || typeof id !== 'string') continue;
        id = id.trim();
        if (!id) continue;

        type = typeof type === 'string' ? type.toLowerCase().trim() : 'system';
        if (!validTypes.has(type)) type = 'system';
        if (type === 'spacer') type = 'margin';

        if (type === 'system' || knownSystemIds.has(id)) {
          if (seenIds.has(id)) continue;
          seenIds.add(id);
        } else {
          if (seenIds.has(id)) {
            id = type + '-' + Date.now() + '-' + Math.random().toString(36).substr(2, 5);
          }
          seenIds.add(id);
        }

        if (id === 'address-container') {
          hasAddressBar = true;
          name = name || 'Address Bar & Search';
        }

        name = typeof name === 'string' && name.trim() ? name.trim() : id;

        const cleanItem = {
          id,
          type,
          name,
          enabled: enabled !== false
        };

        if (type === 'link' && url) cleanItem.url = String(url).trim();
        if (type === 'folder') cleanItem.children = Array.isArray(children) ? children.filter(c => c && c.id) : [];
        if (type === 'extension' && extensionId) cleanItem.extensionId = String(extensionId);
        if (width && typeof width === 'number' && width > 0) cleanItem.width = width;

        sanitized.push(cleanItem);
      }

      if (!hasAddressBar) {
        const addressItem = {
          id: 'address-container',
          type: 'system',
          name: 'Address Bar & Search',
          enabled: true
        };
        if (sanitized.length > 0) {
          sanitized.splice(Math.min(sanitized.length, 5), 0, addressItem);
        } else {
          sanitized.push(addressItem);
        }
      }

      return sanitized;
    }

    const AVAILABLE_TRAY_ITEMS = [
      { id: 'back-btn', type: 'system', name: 'Back', desc: 'Navigate backward', category: 'Navigation', icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><polyline points="15 18 9 12 15 6"></polyline></svg>' },
      { id: 'forward-btn', type: 'system', name: 'Forward', desc: 'Navigate forward', category: 'Navigation', icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><polyline points="9 18 15 12 9 6"></polyline></svg>' },
      { id: 'reload-btn', type: 'system', name: 'Reload', desc: 'Refresh active page', category: 'Navigation', icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><path d="M21.5 2v6h-6M21.34 15.57a10 10 0 1 1-.57-8.38l5.67-5.67"></path></svg>' },
      { id: 'home-btn', type: 'system', name: 'Home', desc: 'Open home page', category: 'Navigation', icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>' },
      { id: 'downloads-btn', type: 'system', name: 'Downloads', desc: 'Recent downloads popup', category: 'Tools', icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>' },
      { id: 'history-btn', type: 'system', name: 'History', desc: 'Browsing history popup', category: 'Tools', icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>' },
      { id: 'newtab-btn', type: 'system', name: 'New Tab', desc: 'Open new browsing tab', category: 'Tools', icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>' },
      { id: 'address-container', type: 'system', name: 'Address Bar & Search', desc: 'URL and search bar', category: 'Address', isAddressBar: true, icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2.5" fill="none"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>' },
      { id: 'template-margin', type: 'margin', name: 'Flexible Space', desc: 'Expanding spacer block', category: 'Layout', isMultiple: true, icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline><polyline points="12 19 5 12 12 5"></polyline></svg>' },
      { id: 'template-separator', type: 'separator', name: 'Fixed Separator', desc: 'Divider line gap', category: 'Layout', isMultiple: true, icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><line x1="12" y1="4" x2="12" y2="20"></line></svg>' },
      { id: 'template-link', type: 'link', name: 'Custom Link', desc: 'Web shortcut button', category: 'Custom', isMultiple: true, isCustomLink: true, icon: '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>' }
    ];

    let extensionDescriptors = [];

    function extensionIconHtml(ext) {
      if (ext && ext.iconDataUrl) {
        return '<img src="' + String(ext.iconDataUrl).replace(/"/g, '&quot;') + '" alt="">';
      }
      return '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" fill="none"><path d="M20.5 11H19V7a2 2 0 0 0-2-2h-4V3.5a2.5 2.5 0 0 0-5 0V5H4a2 2 0 0 0-2 2v4h1.5a2.5 2.5 0 0 1 0 5H2v4a2 2 0 0 0 2 2h4v-1.5a2.5 2.5 0 0 1 5 0V22h4a2 2 0 0 0 2-2v-4h1.5a2.5 2.5 0 0 0 0-5z"></path></svg>';
    }

    function getAvailableTrayItems() {
      const extensionItems = extensionDescriptors.filter(ext => ext.hasAction).map(ext => ({
        id: 'ext:' + ext.id,
        type: 'extension',
        extensionId: ext.id,
        name: ext.name,
        desc: 'Extension action button',
        isMultiple: false,
        icon: extensionIconHtml(ext)
      }));
      return AVAILABLE_TRAY_ITEMS.concat(extensionItems);
    }

    let currentToolbarLayout = [];
    try {
      const raw = PAGE_DATA.toolbarLayout;
      const parsed = raw ? JSON.parse(raw) : DEFAULT_TOOLBAR_LAYOUT;
      currentToolbarLayout = validateToolbarLayout(parsed);
    } catch (e) {
      currentToolbarLayout = JSON.parse(JSON.stringify(DEFAULT_TOOLBAR_LAYOUT));
    }

    let workingToolbarLayout = JSON.parse(JSON.stringify(currentToolbarLayout));
    let draggedSlotIdx = null;
    let draggedTrayItem = null;

    const btnOpenToolbarCustomizer = document.getElementById('btn-customize-toolbar');
    const modalToolbarCustomizer = document.getElementById('modal-toolbar-customizer');
    const btnCloseToolbarModal = document.getElementById('btn-close-toolbar-modal');
    const btnSaveToolbarModal = document.getElementById('btn-save-toolbar-modal');
    const btnResetToolbarDefaults = document.getElementById('btn-reset-toolbar-defaults');
    const tabToolbarVisual = document.getElementById('tab-toolbar-visual');
    const tabToolbarCode = document.getElementById('tab-toolbar-code');
    const toolbarVisualView = document.getElementById('toolbar-visual-view');
    const toolbarCodeView = document.getElementById('toolbar-code-view');
    const toolbarCodeEditor = document.getElementById('toolbar-code-editor');
    const toolbarItemsList = document.getElementById('toolbar-items-list');
    const toolbarAvailableTray = document.getElementById('toolbar-available-tray');
    const toolbarLivePreview = document.getElementById('toolbar-live-preview');
    const activeToolbarCountBadge = document.getElementById('active-toolbar-count-badge');
    const customizerContextMenu = document.getElementById('customizer-context-menu');

    function getItemIconSvg(item) {
      if (item.type === 'extension') {
        const ext = extensionDescriptors.find(e => e.id === item.extensionId);
        return extensionIconHtml(ext);
      }
      if (item.type === 'link') {
        return '<svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2" fill="none"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>';
      }
      if (item.type === 'folder') {
        return '<svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2" fill="none"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>';
      }
      if (item.type === 'margin' || item.type === 'spacer') {
        return '<svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2" fill="none"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline><polyline points="12 19 5 12 12 5"></polyline></svg>';
      }
      if (item.type === 'separator') {
        return '<svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2" fill="none"><line x1="12" y1="4" x2="12" y2="20"></line></svg>';
      }
      const trayDef = AVAILABLE_TRAY_ITEMS.find(t => t.id === item.id);
      if (trayDef) return trayDef.icon;
      return '<svg viewBox="0 0 24 24" width="13" height="13" stroke="currentColor" stroke-width="2" fill="none"><circle cx="12" cy="12" r="8"></circle></svg>';
    }

    function hideCustomizerContextMenu() {
      if (customizerContextMenu) customizerContextMenu.classList.add('hidden');
    }

    document.addEventListener('click', (e) => {
      if (!e.target.closest('#customizer-context-menu')) {
        hideCustomizerContextMenu();
      }
    });

    function showSlotContextMenu(e, item, idx) {
      if (!customizerContextMenu) return;
      e.preventDefault();
      e.stopPropagation();

      customizerContextMenu.innerHTML = '';

      if (idx > 0) {
        const moveLeftBtn = document.createElement('button');
        moveLeftBtn.className = 'customizer-context-item';
        moveLeftBtn.innerHTML = '<span>&larr; Move Left</span>';
        moveLeftBtn.addEventListener('click', () => {
          hideCustomizerContextMenu();
          const temp = workingToolbarLayout[idx - 1];
          workingToolbarLayout[idx - 1] = workingToolbarLayout[idx];
          workingToolbarLayout[idx] = temp;
          renderToolbarCustomizer();
        });
        customizerContextMenu.appendChild(moveLeftBtn);
      }

      if (idx < workingToolbarLayout.length - 1) {
        const moveRightBtn = document.createElement('button');
        moveRightBtn.className = 'customizer-context-item';
        moveRightBtn.innerHTML = '<span>&rarr; Move Right</span>';
        moveRightBtn.addEventListener('click', () => {
          hideCustomizerContextMenu();
          const temp = workingToolbarLayout[idx + 1];
          workingToolbarLayout[idx + 1] = workingToolbarLayout[idx];
          workingToolbarLayout[idx] = temp;
          renderToolbarCustomizer();
        });
        customizerContextMenu.appendChild(moveRightBtn);
      }

      if (item.type === 'link') {
        const editBtn = document.createElement('button');
        editBtn.className = 'customizer-context-item';
        editBtn.innerHTML = '<span>&#9998; Edit Link...</span>';
        editBtn.addEventListener('click', () => {
          hideCustomizerContextMenu();
          const newName = prompt('Enter link title:', item.name || '');
          if (newName === null) return;
          const newUrl = prompt('Enter link URL:', item.url || 'https://');
          if (newUrl === null) return;
          item.name = newName.trim() || 'Link';
          item.url = newUrl.trim() || 'https://';
          renderToolbarCustomizer();
        });
        customizerContextMenu.appendChild(editBtn);
      }

      if (item.type === 'folder') {
        const renameBtn = document.createElement('button');
        renameBtn.className = 'customizer-context-item';
        renameBtn.innerHTML = '<span>&#9998; Rename Folder...</span>';
        renameBtn.addEventListener('click', () => {
          hideCustomizerContextMenu();
          const newName = prompt('Enter folder name:', item.name || 'Folder');
          if (newName && newName.trim()) {
            item.name = newName.trim();
            renderToolbarCustomizer();
          }
        });
        customizerContextMenu.appendChild(renameBtn);
      }

      if (item.type === 'margin' || item.type === 'separator' || item.type === 'link') {
        const dupBtn = document.createElement('button');
        dupBtn.className = 'customizer-context-item';
        dupBtn.innerHTML = '<span>&#43; Duplicate</span>';
        dupBtn.addEventListener('click', () => {
          hideCustomizerContextMenu();
          const copy = JSON.parse(JSON.stringify(item));
          copy.id = item.type + '-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4);
          workingToolbarLayout.splice(idx + 1, 0, copy);
          renderToolbarCustomizer();
        });
        customizerContextMenu.appendChild(dupBtn);
      }

      if (item.id !== 'address-container') {
        const removeBtn = document.createElement('button');
        removeBtn.className = 'customizer-context-item danger';
        removeBtn.innerHTML = '<span>&times; Remove from Toolbar</span>';
        removeBtn.addEventListener('click', () => {
          hideCustomizerContextMenu();
          workingToolbarLayout.splice(idx, 1);
          renderToolbarCustomizer();
        });
        customizerContextMenu.appendChild(removeBtn);
      }

      const resetBtn = document.createElement('button');
      resetBtn.className = 'customizer-context-item';
      resetBtn.innerHTML = '<span>Reset to Defaults</span>';
      resetBtn.addEventListener('click', () => {
        hideCustomizerContextMenu();
        workingToolbarLayout = JSON.parse(JSON.stringify(DEFAULT_TOOLBAR_LAYOUT));
        renderToolbarCustomizer();
        showToast('Reset to default toolbar items');
      });
      customizerContextMenu.appendChild(resetBtn);

      const modalRect = modalToolbarCustomizer.getBoundingClientRect();
      customizerContextMenu.classList.remove('hidden');
      customizerContextMenu.style.left = '0px';
      customizerContextMenu.style.top = '0px';
      const menuWidth = customizerContextMenu.offsetWidth || 190;
      const menuHeight = customizerContextMenu.offsetHeight || 160;
      const x = Math.max(modalRect.left + 8, Math.min(e.clientX, modalRect.right - menuWidth - 8));
      const y = Math.max(modalRect.top + 8, Math.min(e.clientY, modalRect.bottom - menuHeight - 8));
      customizerContextMenu.style.left = x + 'px';
      customizerContextMenu.style.top = y + 'px';
    }

    function clearSlotDropIndicators() {
      if (!toolbarItemsList) return;
      toolbarItemsList.querySelectorAll('.toolbar-slot-card').forEach(c => {
        c.classList.remove('drop-before', 'drop-after');
      });
    }

    function renderToolbarLivePreview() {
      if (!toolbarLivePreview) return;
      toolbarLivePreview.innerHTML = '';

      const brand = document.createElement('div');
      brand.className = 'preview-brand';
      brand.innerHTML = '<span style="color:var(--accent);">N</span><span>Napture</span>';
      toolbarLivePreview.appendChild(brand);

      workingToolbarLayout.forEach(item => {
        if (item.enabled === false) return;
        const el = document.createElement('div');
        el.className = 'preview-item';

        if (item.id === 'address-container') {
          el.classList.add('preview-address');
          el.innerHTML = '<svg viewBox="0 0 24 24" width="11" height="11" stroke="currentColor" stroke-width="2.5" fill="none"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Search or type URL...</span>';
        } else if (item.type === 'margin' || item.type === 'spacer') {
          el.classList.add('preview-spacer');
          el.textContent = 'Flexible Space';
        } else if (item.type === 'separator') {
          el.classList.add('preview-separator');
        } else if (item.type === 'link') {
          el.innerHTML = '<svg viewBox="0 0 24 24" width="11" height="11" stroke="currentColor" stroke-width="2" fill="none"><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg><span>' + escapeHtml(item.name || 'Link') + '</span>';
        } else if (item.type === 'folder') {
          el.innerHTML = '<svg viewBox="0 0 24 24" width="11" height="11" stroke="currentColor" stroke-width="2" fill="none"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg><span>' + escapeHtml(item.name || 'Folder') + '</span>';
        } else {
          el.classList.add('preview-btn');
          el.innerHTML = getItemIconSvg(item);
          el.title = item.name || item.id;
        }

        toolbarLivePreview.appendChild(el);
      });
    }

    function renderActiveToolbarSlots() {
      if (!toolbarItemsList) return;
      toolbarItemsList.innerHTML = '';

      if (activeToolbarCountBadge) {
        activeToolbarCountBadge.textContent = workingToolbarLayout.length + (workingToolbarLayout.length === 1 ? ' item' : ' items');
      }

      workingToolbarLayout.forEach((item, idx) => {
        const card = document.createElement('div');
        card.className = 'toolbar-slot-card';
        if (item.id === 'address-container') card.classList.add('is-address');
        card.setAttribute('draggable', 'true');
        card.dataset.index = idx;
        card.dataset.id = item.id;

        // Grip handle
        const grip = document.createElement('div');
        grip.className = 'slot-drag-handle';
        grip.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2" fill="none"><circle cx="9" cy="5" r="1"></circle><circle cx="9" cy="12" r="1"></circle><circle cx="9" cy="19" r="1"></circle><circle cx="15" cy="5" r="1"></circle><circle cx="15" cy="12" r="1"></circle><circle cx="15" cy="19" r="1"></circle></svg>';
        card.appendChild(grip);

        // Icon
        const iconWrap = document.createElement('div');
        iconWrap.className = 'slot-icon';
        iconWrap.innerHTML = getItemIconSvg(item);
        card.appendChild(iconWrap);

        // Name
        const nameEl = document.createElement('span');
        nameEl.className = 'slot-name';
        nameEl.textContent = item.name || item.id;
        if (item.url) nameEl.title = item.url;
        card.appendChild(nameEl);

        // Type badge
        const badge = document.createElement('span');
        badge.className = 'slot-type-badge';
        badge.textContent = item.type || 'system';
        card.appendChild(badge);

        // Actions wrapper
        const actions = document.createElement('div');
        actions.className = 'slot-actions';

        // Move Left button
        const leftBtn = document.createElement('button');
        leftBtn.className = 'slot-btn';
        leftBtn.innerHTML = '&larr;';
        leftBtn.title = 'Move Left';
        leftBtn.disabled = idx === 0;
        leftBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (idx > 0) {
            const temp = workingToolbarLayout[idx - 1];
            workingToolbarLayout[idx - 1] = workingToolbarLayout[idx];
            workingToolbarLayout[idx] = temp;
            renderToolbarCustomizer();
          }
        });
        actions.appendChild(leftBtn);

        // Move Right button
        const rightBtn = document.createElement('button');
        rightBtn.className = 'slot-btn';
        rightBtn.innerHTML = '&rarr;';
        rightBtn.title = 'Move Right';
        rightBtn.disabled = idx === workingToolbarLayout.length - 1;
        rightBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (idx < workingToolbarLayout.length - 1) {
            const temp = workingToolbarLayout[idx + 1];
            workingToolbarLayout[idx + 1] = workingToolbarLayout[idx];
            workingToolbarLayout[idx] = temp;
            renderToolbarCustomizer();
          }
        });
        actions.appendChild(rightBtn);

        // Edit link button
        if (item.type === 'link') {
          const editBtn = document.createElement('button');
          editBtn.className = 'slot-btn';
          editBtn.innerHTML = '&#9998;';
          editBtn.title = 'Edit Link Title and URL';
          editBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const newName = prompt('Enter link title:', item.name || '');
            if (newName === null) return;
            const newUrl = prompt('Enter link URL:', item.url || 'https://');
            if (newUrl === null) return;
            item.name = newName.trim() || 'Link';
            item.url = newUrl.trim() || 'https://';
            renderToolbarCustomizer();
          });
          actions.appendChild(editBtn);
        }

        // Rename folder button
        if (item.type === 'folder') {
          const editFolderBtn = document.createElement('button');
          editFolderBtn.className = 'slot-btn';
          editFolderBtn.innerHTML = '&#9998;';
          editFolderBtn.title = 'Rename Folder';
          editFolderBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const newName = prompt('Enter folder name:', item.name || 'Folder');
            if (newName && newName.trim()) {
              item.name = newName.trim();
              renderToolbarCustomizer();
            }
          });
          actions.appendChild(editFolderBtn);
        }

        // Remove button (address container cannot be removed)
        if (item.id !== 'address-container') {
          const removeBtn = document.createElement('button');
          removeBtn.className = 'slot-btn remove-btn';
          removeBtn.innerHTML = '&times;';
          removeBtn.title = 'Remove from Toolbar';
          removeBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            workingToolbarLayout.splice(idx, 1);
            renderToolbarCustomizer();
          });
          actions.appendChild(removeBtn);
        }

        card.appendChild(actions);

        // Drag & Drop events on slot card
        card.addEventListener('dragstart', (e) => {
          draggedSlotIdx = idx;
          draggedTrayItem = null;
          card.classList.add('dragging');
          e.dataTransfer.setData('text/plain', String(idx));
          e.dataTransfer.effectAllowed = 'move';
        });

        card.addEventListener('dragend', () => {
          card.classList.remove('dragging');
          clearSlotDropIndicators();
          draggedSlotIdx = null;
        });

        card.addEventListener('dragover', (e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          const rect = card.getBoundingClientRect();
          const isLeft = (e.clientX - rect.left) < (rect.width / 2);
          const needsBefore = isLeft && !card.classList.contains('drop-before');
          const needsAfter = !isLeft && !card.classList.contains('drop-after');
          if (needsBefore || needsAfter) {
            clearSlotDropIndicators();
            if (isLeft) card.classList.add('drop-before');
            else card.classList.add('drop-after');
          }
        });

        card.addEventListener('dragleave', () => {
          card.classList.remove('drop-before', 'drop-after');
        });

        card.addEventListener('drop', (e) => {
          e.preventDefault();
          e.stopPropagation();
          clearSlotDropIndicators();

          const rect = card.getBoundingClientRect();
          const isLeft = (e.clientX - rect.left) < (rect.width / 2);

          if (draggedSlotIdx !== null) {
            if (draggedSlotIdx === idx) return;
            const movedItem = workingToolbarLayout.splice(draggedSlotIdx, 1)[0];
            let insertIdx = idx;
            if (draggedSlotIdx < idx) {
              insertIdx = isLeft ? idx - 1 : idx;
            } else {
              insertIdx = isLeft ? idx : idx + 1;
            }
            workingToolbarLayout.splice(Math.max(0, insertIdx), 0, movedItem);
          } else if (draggedTrayItem !== null) {
            let newItem = null;
            if (draggedTrayItem.isCustomLink) {
              const title = prompt('Enter custom link title (e.g. GitHub):');
              if (!title) return;
              let url = prompt('Enter website URL:', 'https://');
              if (!url) return;
              const lUrl = url.toLowerCase();
              if (!lUrl.startsWith('http://') && !lUrl.startsWith('https://') && !lUrl.startsWith('napture://') && !lUrl.startsWith('file://')) {
                url = 'https://' + url;
              }
              newItem = { id: 'link-' + Date.now(), type: 'link', name: title.trim(), url: url.trim(), enabled: true };
            } else if (draggedTrayItem.type === 'margin') {
              newItem = { id: 'margin-' + Date.now(), type: 'margin', name: 'Flexible Space', enabled: true };
            } else if (draggedTrayItem.type === 'separator') {
              newItem = { id: 'sep-' + Date.now(), type: 'separator', name: 'Fixed Separator', enabled: true };
            } else if (draggedTrayItem.type === 'extension') {
              newItem = { id: draggedTrayItem.id, type: 'extension', extensionId: draggedTrayItem.extensionId, name: draggedTrayItem.name, enabled: true };
            } else {
              newItem = { id: draggedTrayItem.id, type: 'system', name: draggedTrayItem.name, enabled: true };
            }

            if (newItem) {
              const insertIdx = isLeft ? idx : idx + 1;
              workingToolbarLayout.splice(insertIdx, 0, newItem);
            }
          }

          renderToolbarCustomizer();
        });

        // Context Menu
        card.addEventListener('contextmenu', (e) => {
          showSlotContextMenu(e, item, idx);
        });

        toolbarItemsList.appendChild(card);
      });
    }

    function renderAvailableTray() {
      if (!toolbarAvailableTray) return;
      toolbarAvailableTray.innerHTML = '';

      getAvailableTrayItems().forEach(trayItem => {
        const card = document.createElement('div');
        card.className = 'tray-card';

        // Check if single-instance item is already in toolbar
        const isSingleInstance = !trayItem.isMultiple;
        const isAlreadyInUse = isSingleInstance && workingToolbarLayout.some(i => i.id === trayItem.id);

        if (isAlreadyInUse) {
          card.classList.add('in-use');
        } else {
          card.setAttribute('draggable', 'true');
          card.addEventListener('dragstart', (e) => {
            draggedTrayItem = trayItem;
            draggedSlotIdx = null;
            card.classList.add('dragging');
            e.dataTransfer.setData('text/plain', trayItem.id);
            e.dataTransfer.effectAllowed = 'copy';
          });
          card.addEventListener('dragend', () => {
            card.classList.remove('dragging');
            draggedTrayItem = null;
          });
        }

        const left = document.createElement('div');
        left.className = 'tray-card-left';

        const icon = document.createElement('div');
        icon.className = 'tray-card-icon';
        icon.innerHTML = trayItem.icon;
        left.appendChild(icon);

        const info = document.createElement('div');
        info.className = 'tray-card-info';

        const title = document.createElement('div');
        title.className = 'tray-card-title';
        title.textContent = trayItem.name;
        info.appendChild(title);

        const desc = document.createElement('div');
        desc.className = 'tray-card-desc';
        desc.textContent = trayItem.desc;
        info.appendChild(desc);

        left.appendChild(info);
        card.appendChild(left);

        if (isAlreadyInUse) {
          const badge = document.createElement('div');
          badge.className = 'tray-status-badge';
          badge.textContent = 'In Toolbar';
          card.appendChild(badge);
        } else {
          const addBtn = document.createElement('button');
          addBtn.className = 'tray-add-btn';
          addBtn.innerHTML = '+ Add';
          addBtn.title = 'Add to Toolbar';
          addBtn.addEventListener('click', () => {
            if (trayItem.isCustomLink) {
              const title = prompt('Enter custom link title (e.g. GitHub):');
              if (!title) return;
              let url = prompt('Enter website URL:', 'https://');
              if (!url) return;
              const lUrl = url.toLowerCase();
              if (!lUrl.startsWith('http://') && !lUrl.startsWith('https://') && !lUrl.startsWith('napture://') && !lUrl.startsWith('file://')) {
                url = 'https://' + url;
              }
              workingToolbarLayout.push({ id: 'link-' + Date.now(), type: 'link', name: title.trim(), url: url.trim(), enabled: true });
            } else if (trayItem.type === 'margin') {
              workingToolbarLayout.push({ id: 'margin-' + Date.now(), type: 'margin', name: 'Flexible Space', enabled: true });
            } else if (trayItem.type === 'separator') {
              workingToolbarLayout.push({ id: 'sep-' + Date.now(), type: 'separator', name: 'Fixed Separator', enabled: true });
            } else if (trayItem.type === 'extension') {
              workingToolbarLayout.push({ id: trayItem.id, type: 'extension', extensionId: trayItem.extensionId, name: trayItem.name, enabled: true });
            } else {
              workingToolbarLayout.push({ id: trayItem.id, type: 'system', name: trayItem.name, enabled: true });
            }
            renderToolbarCustomizer();
          });
          card.appendChild(addBtn);
        }

        toolbarAvailableTray.appendChild(card);
      });
    }

    // Container drag listeners for dropping at the end or removing items
    if (toolbarItemsList) {
      toolbarItemsList.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
      });

      toolbarItemsList.addEventListener('drop', (e) => {
        if (e.target === toolbarItemsList && draggedTrayItem) {
          e.preventDefault();
          if (draggedTrayItem.isCustomLink) {
            const title = prompt('Enter custom link title (e.g. GitHub):');
            if (!title) return;
            let url = prompt('Enter website URL:', 'https://');
            if (!url) return;
            const lUrl = url.toLowerCase();
            if (!lUrl.startsWith('http://') && !lUrl.startsWith('https://') && !lUrl.startsWith('napture://') && !lUrl.startsWith('file://')) {
              url = 'https://' + url;
            }
            workingToolbarLayout.push({ id: 'link-' + Date.now(), type: 'link', name: title.trim(), url: url.trim(), enabled: true });
          } else if (draggedTrayItem.type === 'margin') {
            workingToolbarLayout.push({ id: 'margin-' + Date.now(), type: 'margin', name: 'Flexible Space', enabled: true });
          } else if (draggedTrayItem.type === 'separator') {
            workingToolbarLayout.push({ id: 'sep-' + Date.now(), type: 'separator', name: 'Fixed Separator', enabled: true });
          } else {
            workingToolbarLayout.push({ id: draggedTrayItem.id, type: 'system', name: draggedTrayItem.name, enabled: true });
          }
          renderToolbarCustomizer();
        }
      });
    }

    // Tray container drag listener for drag-to-remove
    if (toolbarAvailableTray) {
      toolbarAvailableTray.addEventListener('dragover', (e) => {
        if (draggedSlotIdx !== null) {
          const item = workingToolbarLayout[draggedSlotIdx];
          if (item && item.id !== 'address-container') {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }
        }
      });

      toolbarAvailableTray.addEventListener('drop', (e) => {
        if (draggedSlotIdx !== null) {
          const item = workingToolbarLayout[draggedSlotIdx];
          if (item && item.id !== 'address-container') {
            e.preventDefault();
            e.stopPropagation();
            workingToolbarLayout.splice(draggedSlotIdx, 1);
            draggedSlotIdx = null;
            renderToolbarCustomizer();
            showToast('Removed item from toolbar');
          }
        }
      });
    }

    function syncToolbarCodeEditor() {
      if (toolbarCodeEditor) {
        toolbarCodeEditor.value = JSON.stringify(workingToolbarLayout, null, 2);
      }
    }

    function syncToolbarFromCodeEditor() {
      if (!toolbarCodeEditor) return true;
      try {
        const parsed = JSON.parse(toolbarCodeEditor.value);
        if (Array.isArray(parsed)) {
          workingToolbarLayout = validateToolbarLayout(parsed);
          return true;
        } else {
          showToast('Invalid JSON: Must be an array of toolbar items');
          return false;
        }
      } catch (err) {
        showToast('Invalid JSON syntax: ' + err.message);
        return false;
      }
    }

    function renderToolbarCustomizer() {
      workingToolbarLayout = validateToolbarLayout(workingToolbarLayout);
      renderActiveToolbarSlots();
      renderAvailableTray();
      renderToolbarLivePreview();
      syncToolbarCodeEditor();
    }

    if (tabToolbarVisual && tabToolbarCode && toolbarVisualView && toolbarCodeView) {
      tabToolbarVisual.addEventListener('click', () => {
        if (syncToolbarFromCodeEditor()) {
          renderToolbarCustomizer();
          toolbarVisualView.style.display = 'flex';
          toolbarCodeView.style.display = 'none';
          tabToolbarVisual.style.background = 'var(--bg-hover)';
          tabToolbarCode.style.background = '';
        }
      });

      tabToolbarCode.addEventListener('click', () => {
        syncToolbarCodeEditor();
        toolbarVisualView.style.display = 'none';
        toolbarCodeView.style.display = 'flex';
        tabToolbarCode.style.background = 'var(--bg-hover)';
        tabToolbarVisual.style.background = '';
      });
    }

    if (btnResetToolbarDefaults) {
      btnResetToolbarDefaults.addEventListener('click', () => {
        workingToolbarLayout = JSON.parse(JSON.stringify(DEFAULT_TOOLBAR_LAYOUT));
        renderToolbarCustomizer();
        showToast('Reset to default toolbar items');
      });
    }

    function openCustomizerModal() {
      if (!modalToolbarCustomizer) return;
      workingToolbarLayout = JSON.parse(JSON.stringify(currentToolbarLayout));
      renderToolbarCustomizer();
      if (toolbarVisualView) toolbarVisualView.style.display = 'flex';
      if (toolbarCodeView) toolbarCodeView.style.display = 'none';
      if (tabToolbarVisual) tabToolbarVisual.style.background = 'var(--bg-hover)';
      if (tabToolbarCode) tabToolbarCode.style.background = '';
      modalToolbarCustomizer.style.display = 'flex';
    }

    if (btnOpenToolbarCustomizer) {
      btnOpenToolbarCustomizer.addEventListener('click', () => {
        if (window.naptureAPI && window.naptureAPI.triggerToolbarCustomize) {
          window.naptureAPI.triggerToolbarCustomize();
        } else {
          openCustomizerModal();
        }
      });
    }

    if (btnCloseToolbarModal && modalToolbarCustomizer) {
      btnCloseToolbarModal.addEventListener('click', () => {
        hideCustomizerContextMenu();
        modalToolbarCustomizer.style.display = 'none';
      });
    }

    if (btnSaveToolbarModal && modalToolbarCustomizer) {
      btnSaveToolbarModal.addEventListener('click', async () => {
        hideCustomizerContextMenu();
        if (toolbarCodeView && toolbarCodeView.style.display === 'flex') {
          if (!syncToolbarFromCodeEditor()) return;
        }

        currentToolbarLayout = validateToolbarLayout(workingToolbarLayout);
        const jsonStr = JSON.stringify(currentToolbarLayout);

        await persistSetting('toolbarLayout', jsonStr);
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem('napture-toolbar-layout', jsonStr);
        }
        modalToolbarCustomizer.style.display = 'none';
        showToast('Toolbar layout updated');
      });
    }

    // Live-apply settings that arrive from an import
    if (window.naptureAPI && window.naptureAPI.onBrowserDataImported) {
      window.naptureAPI.onBrowserDataImported((data) => {
        if (!data || !data.importedSettings) return;
        for (const [key, val] of Object.entries(data.importedSettings)) {
          const el = document.getElementById('setting-' + key);
          if (el) {
            if (el.type === 'checkbox') {
              el.checked = Boolean(val);
            } else {
              el.value = String(val);
            }
          }
        }
      });
    }

    if (window.naptureAPI && window.naptureAPI.onSettingChanged) {
      window.naptureAPI.onSettingChanged((data) => {
        if (!data) return;
        const key = data.key;
        const val = data.value;

        if (key === 'ALL' && typeof val === 'object' && val !== null) {
          for (const [k, v] of Object.entries(val)) {
            applyLiveSettingUpdate(k, v);
          }
          return;
        }

        applyLiveSettingUpdate(key, val);
      });
    }

    function applyLiveSettingUpdate(key, val) {
      const el = document.getElementById('setting-' + key);
      if (el) {
        if (el.type === 'checkbox') {
          el.checked = Boolean(val);
        } else {
          el.value = String(val);
        }
      }

      if (key === 'dnsProvider' || key === 'secureDnsEnabled' || key === 'secureDns') {
        updateDnsFieldVisibility();
      }

      // Update Radio Grids (performanceMode, safeBrowsing, startupMode)
      const grid = document.getElementById(key + '-selection');
      if (grid) {
        const cards = grid.querySelectorAll('.radio-card');
        cards.forEach(card => {
          const cardVal = card.getAttribute('data-val');
          if (cardVal === String(val)) {
            card.classList.add('active');
          } else {
            card.classList.remove('active');
          }
        });
      }

      if (key === 'batterySaver') {
        const perfGrid = document.getElementById('performanceMode-selection');
        if (perfGrid) {
          const cards = perfGrid.querySelectorAll('.radio-card');
          if (val) {
            cards.forEach(card => {
              if (card.getAttribute('data-val') === 'battery_saver') card.classList.add('active');
              else card.classList.remove('active');
            });
          } else {
            const activeCard = perfGrid.querySelector('.radio-card.active');
            if (activeCard && activeCard.getAttribute('data-val') === 'battery_saver') {
              cards.forEach(card => {
                if (card.getAttribute('data-val') === 'balanced') card.classList.add('active');
                else card.classList.remove('active');
              });
            }
          }
        }
      }
    }





    // --- Chrome Extension install / management ---
    const extensionsListContainer = document.getElementById('extensions-list-container');
    const extensionStoreInput = document.getElementById('extension-store-input');
    const installExtensionBtn = document.getElementById('btn-install-extension');

    function renderExtensionsList() {
      if (!extensionsListContainer) return;
      extensionsListContainer.innerHTML = '';

      if (!extensionDescriptors.length) {
        const empty = document.createElement('div');
        empty.className = 'card-row';
        const info = document.createElement('div');
        info.className = 'row-info';
        const desc = document.createElement('div');
        desc.className = 'row-desc';
        desc.textContent = PAGE_DATA.extension_none_installed;
        info.appendChild(desc);
        empty.appendChild(info);
        extensionsListContainer.appendChild(empty);
        return;
      }

      extensionDescriptors.forEach(ext => {
        const row = document.createElement('div');
        row.className = 'card-row';

        const icon = document.createElement('div');
        icon.className = 'extension-row-icon';
        if (ext.iconDataUrl) {
          const img = document.createElement('img');
          img.src = ext.iconDataUrl;
          img.alt = '';
          icon.appendChild(img);
        } else {
          icon.innerHTML = extensionIconHtml(null);
        }
        row.appendChild(icon);

        const info = document.createElement('div');
        info.className = 'row-info';
        info.style.flex = '1';
        const label = document.createElement('div');
        label.className = 'row-label';
        label.textContent = ext.name;
        const desc = document.createElement('div');
        desc.className = 'row-desc';
        desc.textContent = 'v' + ext.version + ' \u2022 ' + ext.id + (ext.description ? ' \u2014 ' + ext.description : '');
        info.appendChild(label);
        info.appendChild(desc);
        row.appendChild(info);

        const removeBtn = document.createElement('button');
        removeBtn.className = 'btn btn-secondary';
        removeBtn.textContent = PAGE_DATA.extension_remove_btn;
        removeBtn.addEventListener('click', async () => {
          if (!confirm(PAGE_DATA.extension_remove_confirm + ' ' + ext.name + '?')) return;
          removeBtn.disabled = true;
          removeBtn.textContent = PAGE_DATA.extension_removing;
          try {
            const list = await window.naptureAPI.extensionsRemove(ext.id);
            extensionDescriptors = Array.isArray(list) ? list : [];
            renderExtensionsList();
            showToast(PAGE_DATA.extension_removed_toast);
          } catch (err) {
            removeBtn.disabled = false;
            removeBtn.textContent = PAGE_DATA.extension_remove_btn;
            showToast('Remove failed: ' + (err && err.message ? err.message : err));
          }
        });
        row.appendChild(removeBtn);

        extensionsListContainer.appendChild(row);
      });
    }

    async function loadExtensions() {
      if (!window.naptureAPI || !window.naptureAPI.extensionsList) return;
      try {
        const list = await window.naptureAPI.extensionsList();
        extensionDescriptors = Array.isArray(list) ? list : [];
      } catch (e) {
        extensionDescriptors = [];
      }
      renderExtensionsList();
    }

    if (installExtensionBtn) {
      installExtensionBtn.addEventListener('click', async () => {
        const value = extensionStoreInput ? extensionStoreInput.value.trim() : '';
        if (!value) {
          if (extensionStoreInput) extensionStoreInput.focus();
          return;
        }
        installExtensionBtn.disabled = true;
        installExtensionBtn.textContent = PAGE_DATA.extension_installing;
        try {
          const ext = await window.naptureAPI.extensionsInstall(value);
          if (extensionStoreInput) extensionStoreInput.value = '';
          showToast((ext && ext.name ? ext.name : 'Extension') + ' ' + PAGE_DATA.extension_installed_toast);
          await loadExtensions();
        } catch (err) {
          const message = err && err.message ? err.message : String(err);
          showToast('Install failed: ' + message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
        } finally {
          installExtensionBtn.disabled = false;
          installExtensionBtn.textContent = PAGE_DATA.extension_install_btn;
        }
      });
    }

    if (window.naptureAPI && window.naptureAPI.onExtensionsChanged) {
      window.naptureAPI.onExtensionsChanged((list) => {
        extensionDescriptors = Array.isArray(list) ? list : [];
        renderExtensionsList();
      });
    }

    const CONTAINER_COLORS = PAGE_DATA.containerColors;
    const CONTAINER_LABELS = {
      newContainer: PAGE_DATA.containers_new_btn,
      edit: PAGE_DATA.edit,
      delete: PAGE_DATA.delete,
      clear: PAGE_DATA.clear_data_btn,
      save: PAGE_DATA.save,
      cancel: PAGE_DATA.cancel,
      remove: PAGE_DATA.extension_remove_btn,
      noContainers: PAGE_DATA.containers_no_containers,
      noSites: PAGE_DATA.containers_no_sites,
      saved: 'Container saved',
      deleted: 'Container deleted',
      cleared: 'Container data cleared',
      siteSaved: 'Site assignment saved'
    };
    let containerSettingsState = { containers: [], sites: {} };
    let containerFormState = null;

    function renderContainerSettingsList() {
      const list = document.getElementById('containers-settings-list');
      if (!list) return;
      list.innerHTML = '';
      if (containerSettingsState.containers.length === 0) {
        list.innerHTML = '<div class="container-settings-empty">' + escapeHtml(CONTAINER_LABELS.noContainers) + '</div>';
        return;
      }
      containerSettingsState.containers.forEach(function (container) {
        const row = document.createElement('div');
        row.className = 'card-row container-settings-item';
        row.setAttribute('data-container-id', container.id);
        row.innerHTML = '<div class="row-info">' +
          '<div class="row-label"><span class="container-settings-dot" style="background:' + escapeHtml(container.color) + '"></span>' + escapeHtml(container.name) + '</div>' +
          '</div>' +
          '<div class="control-group">' +
          '<button type="button" class="btn nb-btn" data-action="edit">' + escapeHtml(CONTAINER_LABELS.edit) + '</button>' +
          '<button type="button" class="btn nb-btn" data-action="clear">' + escapeHtml(CONTAINER_LABELS.clear) + '</button>' +
          '<button type="button" class="btn nb-btn btn-danger nb-btn--danger" data-action="delete">' + escapeHtml(CONTAINER_LABELS.delete) + '</button>' +
          '</div>';
        list.appendChild(row);
      });
    }

    function renderContainerSettingsSites() {
      const list = document.getElementById('container-sites-settings-list');
      if (!list) return;
      list.innerHTML = '';
      const assigned = Object.keys(containerSettingsState.sites)
        .filter(function (site) {
          const containerId = containerSettingsState.sites[site];
          return containerSettingsState.containers.some(function (container) { return container.id === containerId; });
        })
        .sort(function (a, b) { return a.localeCompare(b); });
      if (assigned.length === 0) {
        list.innerHTML = '<div class="container-settings-empty">' + escapeHtml(CONTAINER_LABELS.noSites) + '</div>';
        return;
      }
      assigned.forEach(function (site) {
        const containerId = containerSettingsState.sites[site];
        const container = containerSettingsState.containers.find(function (item) { return item.id === containerId; });
        if (!container) return;
        const row = document.createElement('div');
        row.className = 'card-row container-settings-item';
        row.setAttribute('data-site', site);
        row.innerHTML = '<div class="row-info">' +
          '<div class="row-label"><span class="container-settings-dot" style="background:' + escapeHtml(container.color) + '"></span>' + escapeHtml(site) + '</div>' +
          '<div class="row-desc">Opens in ' + escapeHtml(container.name) + '</div>' +
          '</div>' +
          '<button type="button" class="btn nb-btn" data-remove-site>Remove</button>';
        list.appendChild(row);
      });
    }

    function renderContainerSettingsSiteSelect() {
      const select = document.getElementById('container-settings-site-container');
      if (!select) return;
      const previous = select.value;
      const containers = containerSettingsState.containers;
      select.innerHTML = '';
      containers.forEach(function (container) {
        const option = document.createElement('option');
        option.value = container.id;
        option.textContent = container.name;
        select.appendChild(option);
      });

      const assignButton = document.getElementById('btn-assign-container-site');
      const hasContainers = containers.length > 0;
      select.disabled = !hasContainers;
      if (assignButton) assignButton.disabled = !hasContainers;
      if (!hasContainers) return;

      const previousStillExists = previous && containers.some(function (container) { return container.id === previous; });
      select.value = previousStillExists ? previous : containers[0].id;
    }

    function renderContainerSettingsForm() {
      const mount = document.getElementById('container-settings-form');
      if (!mount) return;
      if (!containerFormState) {
        mount.innerHTML = '';
        return;
      }
      const state = containerFormState;
      const isNew = state.editingId === '__new__';
      const swatches = CONTAINER_COLORS.map(function (color, index) {
        return '<button type="button" class="container-settings-swatch' + (state.color === color ? ' active' : '') + '" data-color="' + escapeHtml(color) + '" style="background:' + escapeHtml(color) + '" aria-label="Color ' + (index + 1) + '" title="Color ' + (index + 1) + '"></button>';
      }).join('');
      mount.innerHTML = '<div class="card-row container-settings-form">' +
        '<div class="container-settings-form-title">' + (isNew ? escapeHtml(CONTAINER_LABELS.newContainer) : escapeHtml(CONTAINER_LABELS.edit) + ' ' + escapeHtml(state.name)) + '</div>' +
        '<div class="container-settings-form-grid">' +
        '<label class="container-settings-field"><span>Name</span><input type="text" id="container-settings-name" maxlength="32" value="' + escapeHtml(state.name) + '"></label>' +
        '</div>' +
        '<div class="container-settings-field"><span>Color</span><div class="container-settings-swatches" id="container-settings-swatches">' + swatches + '</div></div>' +
        (state.error ? '<div class="container-settings-error">' + escapeHtml(state.error) + '</div>' : '') +
        '<div class="container-settings-form-actions">' +
        (!isNew ? '<button type="button" class="btn nb-btn btn-secondary nb-btn--secondary" data-form-action="clear">' + escapeHtml(CONTAINER_LABELS.clear) + '</button>' : '') +
        '<button type="button" class="btn nb-btn" data-form-action="cancel">' + escapeHtml(CONTAINER_LABELS.cancel) + '</button>' +
        '<button type="button" class="btn nb-btn btn-primary nb-btn--primary" data-form-action="save">' + escapeHtml(CONTAINER_LABELS.save) + '</button>' +
        '</div></div>';

      const nameInput = document.getElementById('container-settings-name');
      if (nameInput) nameInput.addEventListener('input', function () { state.name = nameInput.value; });
      mount.querySelectorAll('.container-settings-swatch').forEach(function (button) {
        button.addEventListener('click', function () {
          state.color = button.getAttribute('data-color');
          mount.querySelectorAll('.container-settings-swatch').forEach(function (item) { item.classList.toggle('active', item === button); });
        });
      });
      mount.querySelectorAll('[data-form-action]').forEach(function (button) {
        button.addEventListener('click', function () {
          const action = button.getAttribute('data-form-action');
          if (action === 'cancel') {
            containerFormState = null;
            renderContainerSettingsForm();
            return;
          }
          if (action === 'clear' && !isNew) {
            if (!confirm('Clear all cookies, storage and cache for this container?')) return;
            if (window.naptureAPI && window.naptureAPI.clearContainerData) {
              window.naptureAPI.clearContainerData(state.editingId)
                .then(function () { showToast(CONTAINER_LABELS.cleared); })
                .catch(function (err) { state.error = String(err && err.message ? err.message : err); renderContainerSettingsForm(); });
            }
            return;
          }
          if (action !== 'save') return;
          const name = nameInput ? nameInput.value.trim() : String(state.name || '').trim();
          if (!name) {
            state.error = 'Enter a container name.';
            renderContainerSettingsForm();
            return;
          }
          const method = isNew ? 'createContainer' : 'updateContainer';
          if (!window.naptureAPI || typeof window.naptureAPI[method] !== 'function') {
            state.error = 'Container management is not available in this window. Open Settings from the main menu and try again.';
            renderContainerSettingsForm();
            return;
          }
          const request = isNew
            ? window.naptureAPI.createContainer({ name: name, color: state.color })
            : window.naptureAPI.updateContainer(state.editingId, { name: name, color: state.color });
          request.then(function (next) {
            containerFormState = null;
            applyContainerSettingsState(next);
            renderContainerSettingsForm();
            showToast(CONTAINER_LABELS.saved);
          }).catch(function (err) {
            state.error = String(err && err.message ? err.message : err);
            renderContainerSettingsForm();
          });
        });
      });
    }

    function applyContainerSettingsState(state) {
      if (!state) return;
      containerSettingsState = {
        containers: Array.isArray(state.containers) ? state.containers : [],
        sites: state.sites && typeof state.sites === 'object' ? state.sites : {}
      };
      renderContainerSettingsList();
      renderContainerSettingsSites();
      renderContainerSettingsSiteSelect();
    }

    function initContainerSettings() {
      const newButton = document.getElementById('btn-new-container');
      if (newButton) {
        newButton.addEventListener('click', function () {
          containerFormState = {
            editingId: '__new__',
            name: '',
            color: CONTAINER_COLORS[containerSettingsState.containers.length % CONTAINER_COLORS.length] || CONTAINER_COLORS[0],
            error: ''
          };
          renderContainerSettingsForm();
        });
      }

      const list = document.getElementById('containers-settings-list');
      if (list) {
        list.addEventListener('click', function (event) {
          const button = event.target.closest('button[data-action]');
          const row = button && button.closest('[data-container-id]');
          if (!button || !row) return;
          const container = containerSettingsState.containers.find(function (item) { return item.id === row.getAttribute('data-container-id'); });
          if (!container) return;
          const action = button.getAttribute('data-action');
          if (action === 'edit') {
            containerFormState = { editingId: container.id, name: container.name, color: container.color, error: '' };
            renderContainerSettingsForm();
          } else if (action === 'clear') {
            if (!confirm('Clear all cookies, storage and cache for ' + container.name + '?')) return;
            if (window.naptureAPI && window.naptureAPI.clearContainerData) {
              window.naptureAPI.clearContainerData(container.id)
                .then(function () { showToast(CONTAINER_LABELS.cleared); })
                .catch(function (err) { showToast(String(err && err.message ? err.message : err)); });
            }
          } else if (action === 'delete') {
            if (!confirm('Delete the ' + container.name + ' container? Its open tabs and local website data will be removed.')) return;
            if (window.naptureAPI && window.naptureAPI.deleteContainer) {
              window.naptureAPI.deleteContainer(container.id).then(function (next) {
                if (containerFormState && containerFormState.editingId === container.id) containerFormState = null;
                applyContainerSettingsState(next);
                renderContainerSettingsForm();
                showToast(CONTAINER_LABELS.deleted);
              }).catch(function (err) { showToast(String(err && err.message ? err.message : err)); });
            }
          }
        });
      }

      const sitesList = document.getElementById('container-sites-settings-list');
      if (sitesList) {
        sitesList.addEventListener('click', function (event) {
          const button = event.target.closest('button[data-remove-site]');
          const row = button && button.closest('[data-site]');
          if (!button || !row) return;
          if (!window.naptureAPI || !window.naptureAPI.setContainerSite) return;
          window.naptureAPI.setContainerSite(row.getAttribute('data-site'), 'none').then(function (next) {
            applyContainerSettingsState(next);
            showToast(CONTAINER_LABELS.siteSaved);
          }).catch(function (err) { showToast(String(err && err.message ? err.message : err)); });
        });
      }

      const assignButton = document.getElementById('btn-assign-container-site');
      const siteInput = document.getElementById('container-settings-site-input');
      const siteSelect = document.getElementById('container-settings-site-container');
      function assignContainerSite() {
        if (!siteInput || !siteSelect || !window.naptureAPI || !window.naptureAPI.setContainerSite) return;
        const site = siteInput.value.trim();
        if (!site) {
          showToast('Enter a site first.');
          siteInput.focus();
          return;
        }
        if (!siteSelect.value) {
          showToast('Create a container first.');
          return;
        }
        window.naptureAPI.setContainerSite(site, siteSelect.value).then(function (next) {
          siteInput.value = '';
          applyContainerSettingsState(next);
          showToast(CONTAINER_LABELS.siteSaved);
        }).catch(function (err) { showToast(String(err && err.message ? err.message : err)); });
      }
      if (assignButton) assignButton.addEventListener('click', assignContainerSite);
      if (siteInput) siteInput.addEventListener('keydown', function (event) { if (event.key === 'Enter') assignContainerSite(); });

      renderContainerSettingsList();
      renderContainerSettingsSites();
      renderContainerSettingsSiteSelect();

      if (window.naptureAPI && window.naptureAPI.getContainers) {
        window.naptureAPI.getContainers().then(applyContainerSettingsState).catch(function () {});
      }
      if (window.naptureAPI && window.naptureAPI.onContainersChanged) {
        window.naptureAPI.onContainersChanged(applyContainerSettingsState);
      }
    }

    // --- Site data and permission controls ---
    let siteSettingsState = { sites: [], supported: {}, selectedHost: '', permissionsOpenHost: '', query: '', containerId: 'none', containers: [] };
    let sitePendingAction = null;
    let siteSettingsRefreshTimer = null;

    function siteMetaText(site) {
      const parts = [];
      if (site.cookieCount > 0) parts.push(site.cookieCount + (site.cookieCount === 1 ? ' cookie' : ' cookies'));
      if (site.historyCount > 0) parts.push(site.historyCount + (site.historyCount === 1 ? ' history entry' : ' history entries'));
      if (site.permissions && site.permissions.length > 0) {
        parts.push(site.permissions.length + (site.permissions.length === 1 ? ' permission' : ' permissions'));
      }
      if (site.adBlockAllowlisted) parts.push('Ads & trackers allowed');
      if (site.blockAi && site.blockAi.override) parts.push('Block AI customized');
      if (site.lastUsed) {
        try { parts.push('Last used ' + new Date(site.lastUsed).toLocaleDateString()); } catch (e) {}
      }
      return parts.length > 0 ? parts.join(' · ') : 'No saved data';
    }

    function getSelectedSite() {
      return siteSettingsState.sites.find(function (site) { return site.host === siteSettingsState.selectedHost; }) || null;
    }

    function siteContainerLabel(containerId) {
      const container = siteSettingsState.containers.find(function (item) { return item.id === containerId; });
      return container ? container.name : 'Default profile';
    }

    function renderSiteContainerSelect() {
      const select = document.getElementById('site-container-select');
      if (!select) return;
      const options = [{ id: 'none', name: 'Default profile' }].concat(siteSettingsState.containers || []);
      select.innerHTML = options.map(function (container) {
        return '<option value="' + escapeHtml(container.id) + '">' + escapeHtml(container.name) + '</option>';
      }).join('');
      select.value = siteSettingsState.containerId;
    }

    function applyContainerChoices(state) {
      siteSettingsState.containers = state && Array.isArray(state.containers) ? state.containers : [];
      const stillExists = siteSettingsState.containers.some(function (item) { return item.id === siteSettingsState.containerId; });
      if (siteSettingsState.containerId !== 'none' && !stillExists) siteSettingsState.containerId = 'none';
      renderSiteContainerSelect();
    }

    function renderSiteSettingsList() {
      const list = document.getElementById('site-settings-list');
      const empty = document.getElementById('site-settings-empty');
      if (!list) return;

      const query = siteSettingsState.query.trim().toLowerCase();
      const visible = siteSettingsState.sites.filter(function (site) {
        return !query || site.host.indexOf(query) !== -1;
      });

      list.innerHTML = visible.map(function (site) {
        const selected = site.host === siteSettingsState.selectedHost;
        return '<div class="card-row site-settings-row' + (selected ? ' site-settings-row-selected' : '') + '" data-site-host="' + escapeHtml(site.host) + '">' +
          '<div class="row-info">' +
            '<div class="row-label">' + escapeHtml(site.host) + '</div>' +
            '<div class="row-desc">' + escapeHtml(siteMetaText(site)) + '</div>' +
          '</div>' +
          '<button class="site-settings-toggle" data-site-open="' + escapeHtml(site.host) + '" aria-expanded="' + (selected ? 'true' : 'false') + '" aria-label="Site data controls">' +
            '<svg class="site-settings-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>' +
          '</button>' +
        '</div>' +
        (selected ? siteDetailHtml(site) : '');
      }).join('');

      if (empty) {
        const emptyTitle = empty.querySelector ? empty.querySelector('.empty-title') : null;
        if (siteSettingsState.sites.length === 0) {
          empty.style.display = 'flex';
          if (emptyTitle) emptyTitle.textContent = 'No sites with saved data';
        } else if (visible.length === 0) {
          empty.style.display = 'flex';
          if (emptyTitle) emptyTitle.textContent = 'No sites match your search';
        } else {
          empty.style.display = 'none';
        }
      }
    }

    function sitePermissionsHtml(site) {
      const permissions = site.permissions || [];
      const open = permissions.length > 0 && siteSettingsState.permissionsOpenHost === site.host;
      const allowed = permissions.filter(function (permission) { return permission.decision !== 'block'; }).length;
      const blocked = permissions.length - allowed;
      const summary = permissions.length === 0
        ? 'No permissions have been requested by this site.'
        : allowed + ' allowed' + (blocked > 0 ? ' · ' + blocked + ' blocked' : '');

      let dropdown = '';
      if (open) {
        const rows = permissions.map(function (permission) {
          const isBlocked = permission.decision === 'block';
          const label = String(permission.label || '').toLowerCase();
          const origin = permission.origin ? String(permission.origin) : '';
          const desc = isBlocked
            ? 'Blocked · this site cannot use ' + label + '. Remove the block to let it ask again.'
            : 'Allowed · this site can use ' + label + ' without asking.';
          return '<div class="card-row site-permission-row">' +
            '<div class="row-info">' +
              '<div class="row-label">' + escapeHtml(permission.label) + '</div>' +
              '<div class="row-desc">' + (origin ? escapeHtml(origin) + ' · ' : '') + escapeHtml(desc) + '</div>' +
            '</div>' +
            '<button class="btn nb-btn" data-site-action="permission" data-site-host="' + escapeHtml(site.host) + '"' +
              (origin ? ' data-permission-origin="' + escapeHtml(origin) + '"' : '') +
              ' data-permission-name="' + escapeHtml(permission.name) + '" data-permission-label="' + escapeHtml(permission.label) + '">' +
              (isBlocked ? 'Remove block' : 'Revoke') +
            '</button>' +
          '</div>';
        }).join('');
        dropdown = '<div class="site-permissions-dropdown">' + rows +
          '<div class="card-row">' +
            '<div class="row-info">' +
              '<div class="row-label">Reset all permissions</div>' +
              '<div class="row-desc">Forget every permission decision recorded for this site.</div>' +
            '</div>' +
            '<button class="btn nb-btn" data-site-action="permissions" data-site-host="' + escapeHtml(site.host) + '">Reset all</button>' +
          '</div>' +
        '</div>';
      }

      return '<div class="card-row site-permissions-row-toggle" data-site-permissions-toggle="' + escapeHtml(site.host) + '"' + (permissions.length === 0 ? ' data-disabled="true"' : '') + '>' +
          '<div class="row-info">' +
            '<div class="row-label">Permissions</div>' +
            '<div class="row-desc">' + escapeHtml(summary) + '</div>' +
          '</div>' +
          '<button class="site-settings-toggle" data-site-permissions-toggle="' + escapeHtml(site.host) + '" aria-expanded="' + (open ? 'true' : 'false') + '" aria-label="Show permissions"' + (permissions.length === 0 ? ' disabled' : '') + '>' +
            '<svg class="site-settings-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>' +
          '</button>' +
        '</div>' +
        dropdown;
    }

    function siteBlockAiHtml(site) {
      const state = site.blockAi;
      if (!state || !Array.isArray(state.features) || state.features.length === 0) return '';
      const enabledNote = state.enabled === false && !state.override
        ? ' Block AI is off in Privacy & Security; these choices apply when you turn it on.'
        : '';
      const desc = 'Choose which AI features to block on this site. Site choices override the global Block AI toggles.' + enabledNote;
      const options = state.features.map(function (feature) {
        return '<label class="site-block-ai-option">' +
          '<input type="checkbox" data-site-block-ai="' + escapeHtml(site.host) + '" value="' + escapeHtml(feature.key) + '"' + (feature.checked ? ' checked' : '') + '>' +
          '<span>' + escapeHtml(feature.label) + '</span>' +
        '</label>';
      }).join('');
      return '<div class="card-row site-block-ai-row">' +
        '<div class="row-info">' +
          '<div class="row-label">AI Blocker</div>' +
          '<div class="row-desc">' + escapeHtml(desc) + '</div>' +
        '</div>' +
        '<div class="site-block-ai-controls">' +
          '<div class="site-block-ai-options">' + options + '</div>' +
          (state.override
            ? '<button class="btn nb-btn site-block-ai-reset" data-site-block-ai-reset="' + escapeHtml(site.host) + '">Use global setting</button>'
            : '') +
        '</div>' +
      '</div>';
    }

    function siteBlockerHtml(site) {
      const aiHtml = siteBlockAiHtml(site);
      const allowDesc = site.adBlockAllowlisted
        ? 'This website is on the allowlist. Ads and trackers can load on ' + escapeHtml(site.host) + '.'
        : 'Ads and trackers are blocked on this website. Turn on to add it to the allowlist.';
      return '<div class="card-row site-blocker-header">' +
          '<div class="row-info">' +
            '<div class="row-label">Site Blocker</div>' +
            '<div class="row-desc">Choose what to block on this website.</div>' +
          '</div>' +
        '</div>' +
        '<div class="site-blocker-section">' +
          '<div class="card-row">' +
            '<div class="row-info">' +
              '<div class="row-label">Allow Ads and Trackers</div>' +
              '<div class="row-desc">' + allowDesc + '</div>' +
            '</div>' +
            '<label class="nb-switch">' +
              '<input type="checkbox" data-site-adblock-allowlist="' + escapeHtml(site.host) + '"' + (site.adBlockAllowlisted ? ' checked' : '') + ' aria-label="Allow ads and trackers on ' + escapeHtml(site.host) + '">' +
              '<span class="nb-switch__track" aria-hidden="true"></span>' +
            '</label>' +
          '</div>' +
          aiHtml +
        '</div>';
    }

    function siteDetailHtml(site) {

      const supportsCache = siteSettingsState.supported && siteSettingsState.supported.cache;
      const supportsHistory = siteSettingsState.supported && siteSettingsState.supported.history;
      const historyText = site.historyCount > 0
        ? site.historyCount + (site.historyCount === 1 ? ' entry' : ' entries') + " in your history for this site. Only this site's entries are removed."
        : 'This site has no history entries.';

      return '<div class="site-settings-detail-dropdown" id="site-settings-detail">' +
        '<div class="card-row">' +
          '<div class="row-info">' +
            '<div class="row-label">' + escapeHtml(site.host) + '</div>' +
            '<div class="row-desc">Site data and permissions stored by Napture for this website in ' + escapeHtml(siteContainerLabel(siteSettingsState.containerId)) + '.</div>' +
          '</div>' +
        '</div>' +
        siteBlockerHtml(site) +
        '<div class="card-row">' +
          '<div class="row-info">' +
            '<div class="row-label">Cookies & site data</div>' +
            '<div class="row-desc">' + escapeHtml(String(site.cookieCount)) + " cookies plus local storage, IndexedDB, service workers and other site storage. Clearing this may sign you out or reset the site's preferences." + '</div>' +
          '</div>' +
          '<button class="btn nb-btn btn-danger nb-btn--danger" data-site-action="cookies" data-site-host="' + escapeHtml(site.host) + '">Clear cookies & data</button>' +
        '</div>' +
        (supportsCache ? '<div class="card-row">' +
          '<div class="row-info">' +
            '<div class="row-label">Cached files</div>' +
            '<div class="row-desc">Cached images, scripts and other files from this site. The next visit downloads them again. Other sites keep their cache.</div>' +
          '</div>' +
          '<button class="btn nb-btn" data-site-action="cache" data-site-host="' + escapeHtml(site.host) + '">Clear cache</button>' +
        '</div>' : '') +
        (supportsHistory ? '<div class="card-row">' +
          '<div class="row-info">' +
            '<div class="row-label">Visit history</div>' +
            '<div class="row-desc">' + escapeHtml(historyText) + '</div>' +
          '</div>' +
          '<button class="btn nb-btn" data-site-action="history" data-site-host="' + escapeHtml(site.host) + '"' + (site.historyCount > 0 ? '' : ' disabled') + '>Clear history</button>' +
        '</div>' : '') +
        sitePermissionsHtml(site) +
      '</div>';
    }

    function openSiteConfirm(title, desc, confirmLabel) {
      const modal = document.getElementById('modal-site-confirm');
      if (!modal) return;
      document.getElementById('site-confirm-title').textContent = title;
      document.getElementById('site-confirm-desc').textContent = desc;
      const confirmButton = document.getElementById('btn-confirm-site-action');
      confirmButton.textContent = confirmLabel || 'Confirm';
      confirmButton.disabled = false;
      modal.style.display = 'flex';
    }

    function closeSiteConfirm() {
      const modal = document.getElementById('modal-site-confirm');
      if (modal) modal.style.display = 'none';
      sitePendingAction = null;
    }

    function applySiteDataPayload(payload) {
      if (!payload || typeof payload !== 'object') return;
      siteSettingsState.sites = Array.isArray(payload.sites) ? payload.sites : [];
      siteSettingsState.supported = payload.supported || {};
      if (siteSettingsState.selectedHost && !getSelectedSite()) {
        siteSettingsState.selectedHost = '';
        siteSettingsState.permissionsOpenHost = '';
      }
      renderSiteSettingsList();
    }

    function refreshSiteSettings() {
      if (!window.naptureAPI || !window.naptureAPI.getSiteData) {
        const empty = document.getElementById('site-settings-empty');
        if (empty) {
          empty.style.display = 'flex';
          const title = empty.querySelector && empty.querySelector('.empty-title');
          if (title) title.textContent = 'Site data is unavailable';
        }
        return Promise.resolve();
      }
      return window.naptureAPI.getSiteData(siteSettingsState.containerId).then(applySiteDataPayload).catch(function () {
        showToast('Could not load site data. Restart Napture and try again.');
      });
    }

    function siteSettingsSectionVisible() {
      const section = document.getElementById('sec-sites');
      return !!(section && section.classList.contains('active'));
    }

    // The site list is built from the whole history table, so loading it just
    // because a settings tab was restored would scan every history row during
    // startup. Fetch it when the section is actually shown instead.
    function refreshSiteSettingsIfVisible() {
      if (siteSettingsSectionVisible()) refreshSiteSettings();
    }

    function clearSiteCategory(host, category) {
      if (!window.naptureAPI || !window.naptureAPI.clearSiteData) return Promise.resolve();
      const labels = {
        cookies: 'Cookies and site data cleared.',
        cache: 'Cached files cleared.',
        history: 'Site history cleared.',
        permissions: 'Site permissions reset.'
      };
      return window.naptureAPI.clearSiteData({ host: host, containerId: siteSettingsState.containerId, categories: [category] }).then(function (payload) {
        applySiteDataPayload(payload);
        showToast(labels[category] || 'Site data cleared.');
      }).catch(function (err) {
        showToast(String(err && err.message ? err.message : err));
      });
    }

    function setSiteAdblockAllowlist(host, allowlisted) {
      if (!window.naptureAPI || typeof window.naptureAPI.setSiteAdblockAllowlist !== 'function') {
        showToast('Could not update the ad blocker allowlist. Restart Napture and try again.');
        return Promise.resolve();
      }
      return window.naptureAPI.setSiteAdblockAllowlist({
        host: host,
        containerId: siteSettingsState.containerId,
        allowlisted: !!allowlisted
      }).then(function (result) {
        if (!result || result.ok === false) {
          showToast((result && result.error) || 'Could not update the ad blocker allowlist.');
          return refreshSiteSettings();
        }
        return refreshSiteSettings().then(function () {
          showToast(allowlisted
            ? 'Ads and trackers are allowed on ' + host + '.'
            : 'Ads and trackers are blocked on ' + host + '.');
        });
      }).catch(function (err) {
        showToast(String(err && err.message ? err.message : err));
        return refreshSiteSettings();
      });
    }

    function setSiteBlockAiRules(host, features, reset) {
      if (!window.naptureAPI || typeof window.naptureAPI.setBlockAiSiteRules !== 'function') {
        showToast('Could not update Block AI settings. Restart Napture and try again.');
        return Promise.resolve();
      }
      return window.naptureAPI.setBlockAiSiteRules({
        host: host,
        features: features,
        reset: !!reset
      }).then(function (result) {
        if (!result || result.ok === false) {
          showToast((result && result.error) || 'Could not update Block AI settings.');
          return refreshSiteSettings();
        }
        return refreshSiteSettings().then(function () {
          showToast(reset
            ? 'Block AI now uses the global setting for ' + host + '.'
            : 'Block AI settings updated for ' + host + '.');
        });
      }).catch(function (err) {
        showToast(String(err && err.message ? err.message : err));
        return refreshSiteSettings();
      });
    }

    function revokeSitePermission(host, permissionName, permissionLabel, origin) {
      if (!window.naptureAPI || !window.naptureAPI.clearSiteData) return Promise.resolve();
      const payload = {
        host: host,
        containerId: siteSettingsState.containerId,
        categories: ['permissions'],
        permission: permissionName
      };
      if (origin) payload.origin = origin;
      return window.naptureAPI.clearSiteData(payload).then(function (payload) {
        applySiteDataPayload(payload);
        showToast((permissionLabel || 'Permission') + ' revoked for ' + host + '.');
      }).catch(function (err) {
        showToast(String(err && err.message ? err.message : err));
      });
    }

    function confirmAndClearSite(host, category) {
      const site = siteSettingsState.sites.find(function (item) { return item.host === host; });
      if (!site) return;
      let title = 'Clear site data';
      let desc = '';
      let label = 'Clear';
      if (category === 'cookies') {
        title = 'Clear cookies and site data for ' + host + '?';
        desc = "This removes cookies, local storage, IndexedDB and service workers for this site. You may be signed out or lose saved preferences. Other sites are not affected.";
        label = 'Clear cookies & data';
      } else if (category === 'cache') {
        title = 'Clear cached files for ' + host + '?';
        desc = 'Cached files for this site will be downloaded again on the next visit. Other sites keep their cache.';
        label = 'Clear cache';
      } else if (category === 'history') {
        title = 'Clear history for ' + host + '?';
        desc = 'This removes ' + site.historyCount + ' history ' + (site.historyCount === 1 ? 'entry' : 'entries') + ' for this site. History for other sites stays intact.';
        label = 'Clear history';
      } else if (category === 'permissions') {
        title = 'Reset permissions for ' + host + '?';
        desc = 'Camera, microphone, location, notification and clipboard decisions recorded for this site will be forgotten.';
        label = 'Reset permissions';
      }
      sitePendingAction = function () { return clearSiteCategory(host, category); };
      openSiteConfirm(title, desc, label);
    }

    function initSiteSettings() {
      const list = document.getElementById('site-settings-list');
      if (list) {
        list.addEventListener('click', function (event) {
          const blockAiReset = event.target.closest('[data-site-block-ai-reset]');
          if (blockAiReset) {
            setSiteBlockAiRules(blockAiReset.getAttribute('data-site-block-ai-reset'), null, true);
            return;
          }
          const permissionToggle = event.target.closest('[data-site-permissions-toggle]');
          if (permissionToggle) {
            if (permissionToggle.disabled) return;
            if (permissionToggle.getAttribute('data-disabled') === 'true') return;
            const toggleHost = siteSettingsState.selectedHost;
            siteSettingsState.permissionsOpenHost = siteSettingsState.permissionsOpenHost === toggleHost ? '' : toggleHost;
            renderSiteSettingsList();
            return;
          }
          const actionButton = event.target.closest('button[data-site-action]');
          if (actionButton) {
            if (actionButton.disabled) return;
            const permissionName = actionButton.getAttribute('data-permission-name');
            if (permissionName) {
              revokeSitePermission(
                actionButton.getAttribute('data-site-host'),
                permissionName,
                actionButton.getAttribute('data-permission-label'),
                actionButton.getAttribute('data-permission-origin')
              );
              return;
            }
            confirmAndClearSite(actionButton.getAttribute('data-site-host'), actionButton.getAttribute('data-site-action'));
            return;
          }
          const row = event.target.closest('[data-site-host]');
          if (!row) return;
          const host = row.getAttribute('data-site-host');
          // The chevron opens the row's dropdown and collapses it again.
          const nextHost = siteSettingsState.selectedHost === host ? '' : host;
          if (nextHost !== siteSettingsState.permissionsOpenHost) siteSettingsState.permissionsOpenHost = '';
          siteSettingsState.selectedHost = nextHost;
          renderSiteSettingsList();
          const detail = document.getElementById('site-settings-detail');
          if (detail && detail.scrollIntoView) detail.scrollIntoView({ block: 'nearest' });
        });
        list.addEventListener('change', function (event) {
          const blockAiToggle = event.target.closest('[data-site-block-ai]');
          if (blockAiToggle) {
            const host = blockAiToggle.getAttribute('data-site-block-ai');
            const detail = document.getElementById('site-settings-detail');
            const features = detail
              ? Array.prototype.slice.call(detail.querySelectorAll('[data-site-block-ai]'))
                .filter(function (box) { return box.checked; })
                .map(function (box) { return box.value; })
              : [];
            if (host) setSiteBlockAiRules(host, features, false);
            return;
          }
          const toggle = event.target.closest('[data-site-adblock-allowlist]');
          if (!toggle) return;
          const host = toggle.getAttribute('data-site-adblock-allowlist');
          if (host) setSiteAdblockAllowlist(host, toggle.checked);
        });
      }

      const search = document.getElementById('site-search-input');
      if (search) {
        search.addEventListener('input', function () {
          siteSettingsState.query = search.value;
          renderSiteSettingsList();
        });
      }

      const containerSelect = document.getElementById('site-container-select');
      if (containerSelect) {
        containerSelect.addEventListener('change', function () {
          siteSettingsState.containerId = containerSelect.value || 'none';
          siteSettingsState.selectedHost = '';
          refreshSiteSettings();
        });
      }

      const clearAllButton = document.getElementById('btn-clear-all-site-data');
      if (clearAllButton) {
        clearAllButton.addEventListener('click', function () {
          const containerLabel = siteContainerLabel(siteSettingsState.containerId);
          const isDefaultProfile = siteSettingsState.containerId === 'none';
          sitePendingAction = function () {
            if (!window.naptureAPI || !window.naptureAPI.clearAllSiteData) return Promise.resolve();
            return window.naptureAPI.clearAllSiteData(siteSettingsState.containerId).then(function (payload) {
              siteSettingsState.selectedHost = '';
              applySiteDataPayload(payload);
              showToast('All site data cleared for ' + containerLabel + '.');
            }).catch(function (err) {
              showToast(String(err && err.message ? err.message : err));
            });
          };
          openSiteConfirm(
            'Clear data for all sites in ' + containerLabel + '?',
            isDefaultProfile
              ? 'This removes cookies, site storage, cached files, visit history and saved permissions for every website in the default profile. You may be signed out of sites.'
              : 'This removes cookies, site storage and cached files for every website in this container. Other containers and the default profile keep their data. You may be signed out of sites.',
            'Clear all site data'
          );
        });
      }

      const confirmButton = document.getElementById('btn-confirm-site-action');
      if (confirmButton) {
        confirmButton.addEventListener('click', function () {
          const action = sitePendingAction;
          sitePendingAction = null;
          if (!action) return;
          confirmButton.disabled = true;
          confirmButton.textContent = 'Clearing...';
          Promise.resolve(action()).then(function () {
            closeSiteConfirm();
          }, function () {
            closeSiteConfirm();
          });
        });
      }

      const cancelButton = document.getElementById('btn-cancel-site-confirm');
      if (cancelButton) cancelButton.addEventListener('click', closeSiteConfirm);
      const siteModal = document.getElementById('modal-site-confirm');
      if (siteModal) {
        siteModal.addEventListener('click', function (event) {
          if (event.target === siteModal) closeSiteConfirm();
        });
      }

      function loadSiteContainers() {
        if (window.naptureAPI && window.naptureAPI.getContainers) {
          window.naptureAPI.getContainers().then(applyContainerChoices).catch(function () {});
        }
      }

      renderSiteContainerSelect();
      loadSiteContainers();
      if (window.naptureAPI && window.naptureAPI.onContainersChanged) {
        window.naptureAPI.onContainersChanged(function (state) {
          applyContainerChoices(state);
          refreshSiteSettingsIfVisible();
        });
      }

      // A permission answered in a page tab (or cleared from another settings
      // surface) refreshes this list, so the Permissions dropdown never shows
      // stale grants.
      if (window.naptureAPI && window.naptureAPI.onSiteDataChanged) {
        window.naptureAPI.onSiteDataChanged(function () {
          if (siteSettingsRefreshTimer) clearTimeout(siteSettingsRefreshTimer);
          siteSettingsRefreshTimer = setTimeout(function () {
            siteSettingsRefreshTimer = null;
            refreshSiteSettingsIfVisible();
          }, 150);
        });
      }

      renderSiteSettingsList();
      // A restored napture://settings#sites tab reaches this point with the
      // section already active; every other section waits for its nav click.
      refreshSiteSettingsIfVisible();

      const navTarget = document.querySelector('.nb-nav__item[data-target="sites"]');
      if (navTarget) {
        navTarget.addEventListener('click', function () {
          loadSiteContainers();
          refreshSiteSettings();
        });
      }
    }

    initContainerSettings();

    initSiteSettings();

    loadExtensions();

    if (window.location.hash && window.location.hash.includes('customize=true')) {
      const tbItem = document.querySelector('.nb-nav__item[data-target="toolbar"]');
      if (tbItem) tbItem.click();
      openCustomizerModal();
    }

    if (PAGE_DATA.devMode) {

    // Settings > Developer. Emitted only while building an unpackaged profile,
    // so a packaged production or beta build contains neither the markup nor
    // this script (and main never registers the IPC it calls).
    if (window.naptureAPI && window.naptureAPI.devGetState) {
      const devMetric = (id, text) => {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
      };
      const devErrorText = (err) => String((err && err.message) || err || 'Action failed.');

      async function refreshDevState() {
        try {
          const state = await window.naptureAPI.devGetState();
          const versions = state.versions || {};
          devMetric('dev-metric-version', 'v' + versions.app + (state.packaged ? ' (packaged)' : ' (dev)'));
          devMetric('dev-metric-channel', state.channel || 'stable');
          devMetric('dev-metric-runtime', 'Electron ' + versions.electron + ' / Chromium ' + versions.chromium);
          const memory = state.memory || {};
          devMetric('dev-metric-memory', (memory.appMB || 0) + ' MB / ' + (memory.targetMB || 0) + ' MB');
          devMetric('dev-metric-pressure', String(memory.pressure || 'normal').toUpperCase());
          devMetric('dev-metric-tabs', state.tabs + ' / ' + state.sleepingTabs);
          devMetric('dev-metric-containers', String(state.containers));
          devMetric('dev-metric-session', String(state.sessions));
          devMetric('dev-metric-profile', state.profilePath || '');
        } catch (err) {
          devMetric('dev-metric-version', 'Unavailable');
        }
      }

      async function runDevAction(button, action, successText) {
        if (button) button.disabled = true;
        try {
          const result = await action();
          if (successText) {
            showToast(typeof successText === 'function' ? successText(result) : successText);
          }
          await refreshDevState();
          return result;
        } catch (err) {
          showToast(devErrorText(err));
        } finally {
          if (button) button.disabled = false;
        }
      }

      document.querySelectorAll('[data-dev-seed]').forEach((button) => {
        button.addEventListener('click', () => {
          const scope = button.getAttribute('data-dev-seed');
          const replaceToggle = document.getElementById('dev-replace-tabs');
          const replaceTabs = !!(replaceToggle && replaceToggle.checked);
          runDevAction(button, () => window.naptureAPI.devSeedTestData({ scope, replaceTabs }), (result) => {
            return 'Seeded ' + result.tabs + ' tabs, ' + result.pins + ' pinned sites, ' +
              result.bookmarkLinks + ' bookmark links in ' + result.bookmarkFolders + ' folders, ' +
                            result.containers + ' containers, ' + result.history + ' history rows, ' +
                  result.settings + ' settings.';
              }).then(() => setTimeout(refreshDevState, 900));
            });
      });

      const devClearSeedBtn = document.getElementById('btn-dev-clear-seed');
      if (devClearSeedBtn) {
        devClearSeedBtn.addEventListener('click', () => {
          if (!window.confirm('Remove the tabs and bookmarks created by the dev seeder?')) return;
          runDevAction(devClearSeedBtn, () => window.naptureAPI.devClearTestData(), (result) => {
            return 'Removed ' + result.removedBookmarks + ' seeded bookmark links and closed the seeded tabs. History and settings were left alone.';
          }).then(() => setTimeout(refreshDevState, 900));
        });
      }

      const devRefreshBtn = document.getElementById('btn-dev-refresh');
      if (devRefreshBtn) devRefreshBtn.addEventListener('click', () => runDevAction(devRefreshBtn, refreshDevState, ''));

      const devMemoryBtn = document.getElementById('btn-dev-memory-pass');
      if (devMemoryBtn) {
        devMemoryBtn.addEventListener('click', () => runDevAction(devMemoryBtn, () => window.naptureAPI.devRunMemorySaver(), (result) => {
          return 'Memory saver slept ' + result.sleptTabIds.length + ' tab(s): ' + result.beforeMB + ' MB to ' + result.afterMB + ' MB (' + result.pressure + ').';
        }));
      }

      const devToolsBtn = document.getElementById('btn-dev-devtools');
      if (devToolsBtn) {
        devToolsBtn.addEventListener('click', () => runDevAction(devToolsBtn, () => window.naptureAPI.devToggleDevTools(), (result) => {
          return result.open ? 'Page DevTools opened.' : 'Page DevTools closed.';
        }));
      }

      const devReloadBtn = document.getElementById('btn-dev-reload-chrome');
      if (devReloadBtn) {
        devReloadBtn.addEventListener('click', () => runDevAction(devReloadBtn, () => window.naptureAPI.devReloadChrome(), (result) => {
          return 'Reloaded ' + result.reloaded + ' browser window(s).';
        }));
      }

      const devArchiveBtn = document.getElementById('btn-dev-clear-archive');
      if (devArchiveBtn) {
        devArchiveBtn.addEventListener('click', () => runDevAction(devArchiveBtn, () => window.naptureAPI.devClearSwapArchive(), (result) => {
          return 'Removed ' + result.removed + ' swap archive file(s).';
        }));
      }

      const devOpenProfileBtn = document.getElementById('btn-dev-open-profile');
      if (devOpenProfileBtn) devOpenProfileBtn.addEventListener('click', () => runDevAction(devOpenProfileBtn, () => window.naptureAPI.devOpenPath('profile'), ''));

      const devOpenArchiveBtn = document.getElementById('btn-dev-open-archive');
      if (devOpenArchiveBtn) devOpenArchiveBtn.addEventListener('click', () => runDevAction(devOpenArchiveBtn, () => window.naptureAPI.devOpenPath('archive'), ''));

      const devNavItem = document.querySelector('.nb-nav__item--dev');
      if (devNavItem) devNavItem.addEventListener('click', refreshDevState);
      refreshDevState();
    }

}

    if (window.naptureAPI && window.naptureAPI.onSettingsNavigate) {
      window.naptureAPI.onSettingsNavigate((options) => {
        if (!options) return;
        if (options.section) {
          const navTarget = document.querySelector('.nb-nav__item[data-target="' + options.section + '"]');
          if (navTarget) navTarget.click();
        }
        if (options.openCustomize && options.section === 'toolbar') {
          openCustomizerModal();
        }
      });
    }
