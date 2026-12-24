'use strict';

// Startup sync runner. When this computer is linked, the startup loading
// screen waits for the normal sync (or a unfinished starting copy) to finish
// before the browser window opens. The app still opens if the sync fails, is
// canceled, or the server does not answer in time.
const i18n = require('../i18n');

const STARTUP_SYNC_TIMEOUT_MS = 45000;

function t(key) {
  try {
    return i18n.tr(key);
  } catch (e) {
    return key;
  }
}

function shouldRunStartupSync(status) {
  if (!status || typeof status !== 'object') return false;
  if (!status.linked) return false;
  if (status.relinkRequired) return false;
  if (status.firstSyncDone === true) return true;
  return status.firstSyncChoice === 'this' || status.firstSyncChoice === 'other';
}

function progressToStartupStatus(data) {
  if (!data || typeof data !== 'object') return {};
  const hasTotal = typeof data.total === 'number' && Number.isFinite(data.total) && data.total > 0;
  const done = typeof data.done === 'number' && Number.isFinite(data.done) ? data.done : 0;
  const completed = data.isComplete === true;
  let status = t('startup_syncing_status');
  if (completed) {
    if (data.canceled) status = t('startup_sync_canceled_status');
    else if (data.error) status = t('startup_sync_error_status');
    else status = t('startup_sync_done_status');
  }
  const update = {};
  if (data.title) update.title = data.title;
  const subtitle = data.activity || data.summary || data.subtitle;
  if (subtitle) update.subtitle = subtitle;
  update.status = status;
  update.progress = {
    indeterminate: !hasTotal,
    canCancel: !completed,
    percent: hasTotal ? Math.max(0, Math.min(100, Math.round((done / data.total) * 100))) : null,
    time: completed
      ? status
      : (hasTotal ? done + ' / ' + data.total : t('startup_sync_working'))
  };
  return update;
}

function createStartupSync(options = {}) {
  const engine = options.engine;
  const startupWindow = options.startupWindow || {};
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
    ? options.timeoutMs
    : STARTUP_SYNC_TIMEOUT_MS;
  let running = false;
  let activeCancel = null;

  function setStatus(update) {
    if (!startupWindow || typeof startupWindow.setStatus !== 'function') return;
    try { startupWindow.setStatus(update); } catch (e) {}
  }

  function cancel() {
    if (!running) return { canceled: false };
    if (activeCancel) activeCancel();
    return { canceled: true };
  }

  function isRunning() {
    return running;
  }

  async function run() {
    if (!engine || typeof engine.getSyncStatus !== 'function' || typeof engine.syncNow !== 'function') {
      return { skipped: true };
    }
    let status;
    try {
      status = engine.getSyncStatus();
    } catch (e) {
      return { skipped: true };
    }
    if (!shouldRunStartupSync(status)) return { skipped: true };

    const firstSync = status.firstSyncDone !== true;
    running = true;
    let finishCancel = null;
    activeCancel = () => {
      try {
        if (firstSync) {
          if (typeof engine.cancelFirstSync === 'function') engine.cancelFirstSync();
        } else if (typeof engine.cancelNormalSync === 'function') {
          engine.cancelNormalSync();
        } else if (typeof engine.cancelSync === 'function') {
          engine.cancelSync();
        }
      } catch (e) {}
      if (finishCancel) finishCancel();
    };

    setStatus({
      title: t(firstSync ? 'startup_sync_first_title' : 'startup_syncing_title'),
      subtitle: t(firstSync ? 'startup_sync_first_subtitle' : 'startup_syncing_subtitle'),
      status: t('startup_syncing_status'),
      progress: { indeterminate: true, canCancel: true, percent: null, time: t('startup_sync_working') }
    });

    let timer = null;
    let finishTimeout = null;
    const cancelPromise = new Promise((resolve) => {
      finishCancel = () => resolve({ type: 'canceled' });
    });
    const timeoutPromise = new Promise((resolve) => {
      finishTimeout = () => resolve({ type: 'timeout' });
      timer = setTimeout(finishTimeout, timeoutMs);
    });
    let outcome;
    try {
      outcome = await Promise.race([
        Promise.resolve()
          .then(() => engine.syncNow())
          .then((result) => ({ type: 'result', result }))
          .catch((error) => ({ type: 'error', error })),
        cancelPromise,
        timeoutPromise
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      activeCancel = null;
    }

    if (outcome.type === 'canceled') {
      setStatus({
        title: t('startup_sync_canceled_title'),
        subtitle: t('startup_sync_canceled_subtitle'),
        status: t('startup_sync_canceled_status'),
        progress: { indeterminate: true, canCancel: false, percent: null, time: t('startup_sync_canceled_status') }
      });
      running = false;
      return { started: true, ok: false, canceled: true, firstSync };
    }

    if (outcome.type === 'timeout') {
      try {
        if (firstSync) {
          if (typeof engine.cancelFirstSync === 'function') engine.cancelFirstSync();
        } else if (typeof engine.cancelNormalSync === 'function') {
          engine.cancelNormalSync();
        }
      } catch (e) {}
      setStatus({
        title: t('startup_sync_offline_title'),
        subtitle: t('startup_sync_timeout_subtitle'),
        status: t('startup_sync_error_status'),
        progress: { indeterminate: true, canCancel: false, percent: null, time: t('startup_sync_error_status') }
      });
      running = false;
      return { started: true, ok: false, timedOut: true, firstSync };
    }

    if (outcome.type === 'error') {
      setStatus({
        title: t('startup_sync_offline_title'),
        subtitle: t('startup_sync_offline_subtitle'),
        status: t('startup_sync_error_status'),
        progress: { indeterminate: true, canCancel: false, percent: null, time: t('startup_sync_error_status') }
      });
      const message = (outcome.error && outcome.error.message) || '';
      running = false;
      return { started: true, ok: false, error: message, retryable: true, firstSync };
    }

    const result = outcome.result || {};
    if (result.ok === false && !result.waitingForOther) {
      const relink = result.relinkRequired === true || result.unauthorized === true;
      setStatus({
        title: t('startup_sync_offline_title'),
        subtitle: t(relink ? 'startup_sync_relink_subtitle' : 'startup_sync_offline_subtitle'),
        status: t('startup_sync_error_status'),
        progress: { indeterminate: true, canCancel: false, percent: null, time: t('startup_sync_error_status') }
      });
      running = false;
      return {
        started: true,
        ok: false,
        relinkRequired: relink,
        retryable: result.retryable !== false,
        firstSync,
        result
      };
    }

    if (result.waitingForOther) {
      setStatus({
        title: t('startup_sync_waiting_title'),
        subtitle: t('startup_sync_waiting_subtitle'),
        status: t('startup_syncing_status'),
        progress: { indeterminate: true, canCancel: false, percent: null, time: t('startup_syncing_status') }
      });
    } else {
      setStatus({
        title: t('startup_sync_done_title'),
        subtitle: t('startup_sync_done_subtitle'),
        status: t('startup_sync_done_status'),
        progress: { indeterminate: false, canCancel: false, percent: 100, time: t('startup_sync_done_status') }
      });
    }
    running = false;
    return {
      started: true,
      ok: result.ok !== false,
      waitingForOther: !!result.waitingForOther,
      firstSync,
      result
    };
  }

  return { run, cancel, isRunning };
}

module.exports = {
  shouldRunStartupSync,
  progressToStartupStatus,
  createStartupSync,
  STARTUP_SYNC_TIMEOUT_MS
};
