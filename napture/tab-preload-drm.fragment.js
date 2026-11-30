// DRM bridge helper: keep this copy in sync with napture/preload.js.
async function getDrmStatus() {
  const status = { version: null, source: null, disabled: false, pending: false, error: null };
  try {
    const base = await ipcRenderer.invoke('get-widevine-status');
    if (base && typeof base === 'object') Object.assign(status, base);
  } catch (err) {
    status.error = (err && err.message) || 'Widevine status unavailable';
  }

  if (typeof navigator === 'undefined' || typeof navigator.requestMediaKeySystemAccess !== 'function') {
    status.eme = { supported: false, error: 'Encrypted Media Extensions are unavailable' };
    return status;
  }

  try {
    const access = await navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{
      initDataTypes: ['cenc'],
      audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.2"' }]
    }]);
    status.eme = {
      supported: !!access,
      keySystem: (access && access.keySystem) || 'com.widevine.alpha'
    };
  } catch (err) {
    status.eme = { supported: false, error: (err && err.name) || 'NotSupportedError' };
  }
  return status;
}
