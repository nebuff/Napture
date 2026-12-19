(function () {
  const T = (key, params) => (window.NaptureI18n ? window.NaptureI18n.t(key, params) : key);
  function translate(key, fallback) {
    const text = T(key);
    return text && text !== key ? text : fallback;
  }

  const titleEl = document.getElementById('prompt-title');
  const subtitleEl = document.getElementById('prompt-subtitle');
  const installBtn = document.getElementById('update-install-btn');
  const laterBtn = document.getElementById('update-later-btn');
  const errorEl = document.getElementById('prompt-error');

  if (titleEl) titleEl.textContent = translate('update_prompt_title', 'Update available');
  if (subtitleEl) {
    subtitleEl.textContent = translate(
      'update_prompt_message',
      'A new version of Napture has been downloaded. Restart Napture to install it.'
    );
  }
  if (installBtn) installBtn.textContent = translate('restart_and_update', 'Restart and Update');
  if (laterBtn) laterBtn.textContent = translate('update_prompt_later', 'Later');
  const installLabel = installBtn ? installBtn.textContent : 'Restart and Update';

  function dismiss() {
    if (window.naptureAPI && typeof window.naptureAPI.dismissUpdatePrompt === 'function') {
      Promise.resolve(window.naptureAPI.dismissUpdatePrompt()).catch(function () {});
      return;
    }
    window.close();
  }

  function showError(message) {
    if (!errorEl) return;
    errorEl.hidden = false;
    errorEl.textContent = message;
  }

  if (laterBtn) laterBtn.addEventListener('click', dismiss);

  if (installBtn) {
    installBtn.addEventListener('click', function () {
      if (installBtn.disabled) return;
      installBtn.disabled = true;
      if (laterBtn) laterBtn.disabled = true;
      installBtn.textContent = translate('update_installing', 'Installing...');
      if (errorEl) {
        errorEl.hidden = true;
        errorEl.textContent = '';
      }
      if (!window.naptureAPI || typeof window.naptureAPI.installUpdate !== 'function') {
        installBtn.disabled = false;
        if (laterBtn) laterBtn.disabled = false;
        installBtn.textContent = installLabel;
        showError('Updater API not available.');
        return;
      }
      Promise.resolve(window.naptureAPI.installUpdate()).then(function (result) {
        if (result && (result.cancelled || result.simulated)) {
          installBtn.disabled = false;
          if (laterBtn) laterBtn.disabled = false;
          installBtn.textContent = installLabel;
        }
      }).catch(function (err) {
        installBtn.disabled = false;
        if (laterBtn) laterBtn.disabled = false;
        installBtn.textContent = installLabel;
        showError((err && err.message) ? err.message : 'Could not start the update.');
      });
    });
  }

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      dismiss();
    }
  });
})();
