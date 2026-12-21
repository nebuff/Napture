// Main-process side of the optional Network limiter.
//
// Uses Chromium's built-in session network emulation (Electron's
// session.enableNetworkEmulation) to cap download and upload throughput for
// every browser session. When the limiter is off, emulation is disabled and
// traffic is unlimited. Traffic speed is measured locally from webRequest
// completions and served to the Settings card; nothing leaves the machine.

'use strict';

const limiter = require('../network-limiter');

const SPEED_WINDOW_MS = 1000;
const EVENT_RETENTION_MS = 5000;

function createNetworkLimiter(deps = {}) {
  const {
    ipcMain,
    getSetting,
    getAllBrowserSessions
  } = deps;
  const now = typeof deps.now === 'function' ? deps.now : Date.now;

  const attachedSessions = new WeakSet();
  let downloadEvents = [];
  let uploadEvents = [];

  function readPlan() {
    const enabled = getSetting('networkLimiterEnabled', false) === true;
    const cap = limiter.normalizeCap(getSetting('networkLimiterCap', limiter.DEFAULT_CAP));
    return limiter.evaluateLimiter(enabled, cap);
  }

  function applyToSession(targetSession, plan) {
    if (!targetSession) return;
    const current = plan || readPlan();
    if (current.active) {
      if (typeof targetSession.enableNetworkEmulation === 'function') {
        try {
          targetSession.enableNetworkEmulation({
            offline: false,
            latency: 0,
            downloadThroughput: current.bytesPerSecond,
            uploadThroughput: current.bytesPerSecond
          });
        } catch (e) {}
      }
      return;
    }
    if (typeof targetSession.disableNetworkEmulation === 'function') {
      try { targetSession.disableNetworkEmulation(); } catch (e) {}
    }
  }

  function apply() {
    const plan = readPlan();
    if (typeof getAllBrowserSessions === 'function') {
      let sessions = [];
      try { sessions = getAllBrowserSessions() || []; } catch (e) { sessions = []; }
      for (const targetSession of sessions) applyToSession(targetSession, plan);
    }
    return plan;
  }

  function pruneEvents(events, current) {
    const cutoff = current - EVENT_RETENTION_MS;
    while (events.length && events[0].ts < cutoff) events.shift();
  }

  function recordCompleted(details) {
    try {
      const bytes = limiter.bytesFromRequestDetails(details);
      if (bytes.received > 0) downloadEvents.push({ ts: now(), bytes: bytes.received });
      if (bytes.sent > 0) uploadEvents.push({ ts: now(), bytes: bytes.sent });
      const current = now();
      pruneEvents(downloadEvents, current);
      pruneEvents(uploadEvents, current);
    } catch (e) {}
  }

  function attachSession(targetSession) {
    if (!targetSession || !targetSession.webRequest) return;
    if (typeof targetSession.webRequest.onCompleted !== 'function') return;
    if (attachedSessions.has(targetSession)) return;
    attachedSessions.add(targetSession);
    try {
      targetSession.webRequest.onCompleted(recordCompleted);
    } catch (e) {}
    // A container session created while the limiter is on must inherit the cap.
    applyToSession(targetSession);
  }

  function sumWindow(events, current) {
    const cutoff = current - SPEED_WINDOW_MS;
    let total = 0;
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].ts < cutoff) break;
      total += events[i].bytes;
    }
    return total;
  }

  function getSpeeds() {
    const current = now();
    pruneEvents(downloadEvents, current);
    pruneEvents(uploadEvents, current);
    const download = sumWindow(downloadEvents, current);
    const upload = sumWindow(uploadEvents, current);
    return {
      downloadBytesPerSecond: download,
      uploadBytesPerSecond: upload,
      downloadText: limiter.formatSpeed(download),
      uploadText: limiter.formatSpeed(upload)
    };
  }

  function registerIpc() {
    if (!ipcMain) return;
    ipcMain.handle('network-limiter:get-speed', () => getSpeeds());
  }

  registerIpc();

  return {
    apply,
    applyToSession,
    attachSession,
    recordCompleted,
    getSpeeds,
    isActive: () => readPlan().active,
    getPlan: () => readPlan()
  };
}

module.exports = { createNetworkLimiter, SPEED_WINDOW_MS, EVENT_RETENTION_MS };
