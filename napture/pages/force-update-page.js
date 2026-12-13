// Force update page script. The translated text arrives in the JSON block
// #page-data, so this file holds no text from the main process.
var PAGE_DATA = JSON.parse(document.getElementById('page-data').textContent);

(function () {
  const statusEl = document.getElementById('status');

  async function runForceUpdate() {
    if (!window.naptureAPI || !window.naptureAPI.checkForUpdates) {
      if (statusEl) statusEl.textContent = PAGE_DATA.force_update_api_unavailable;
      return;
    }

    try {
      const res = await window.naptureAPI.checkForUpdates();
      if (res && res.updateAvailable) {
        if (statusEl) {
          statusEl.textContent =
            PAGE_DATA.force_update_found_prefix +
            (res.version || PAGE_DATA.force_update_new_version) +
            PAGE_DATA.force_update_installing;
        }
        if (window.naptureAPI.installUpdate) {
          await window.naptureAPI.installUpdate();
        }
      } else if (res && res.error) {
        if (statusEl) statusEl.textContent = PAGE_DATA.force_update_check_failed + res.error;
      } else {
        if (statusEl) statusEl.textContent = PAGE_DATA.force_update_up_to_date;
      }
    } catch (err) {
      if (statusEl) {
        statusEl.textContent =
          PAGE_DATA.force_update_error +
          (err && err.message ? err.message : PAGE_DATA.force_update_unknown_error);
      }
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', runForceUpdate);
  } else {
    runForceUpdate();
  }
})();
