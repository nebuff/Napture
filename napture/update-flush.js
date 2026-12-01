// Flushes the browser profile before the built-in updater restarts Napture.
//
// Chromium keeps cookies, localStorage and the rest of a site's DOM storage in
// memory and only writes them to the profile periodically - and on a graceful
// shutdown. Every automatic update path has to let the platform replace the
// app files, so it exits through app.exit() (or hands off to a detached helper
// that kills the process). That skips before-quit/will-quit and tears down the
// network service with nothing written, so the cookies and storage created
// since the last periodic write were missing from the profile the new build
// opened: users came back signed out, and browser data looked broken after an
// update. Flushing every session first makes the new version open exactly the
// profile the old one was using.
//
// Kept free of Electron (it only touches the session objects it is given) so
// the flush order and its timeout stay testable with plain fakes.

const DEFAULT_TIMEOUT_MS = 3000;

// Resolves once this session's cookie store is on disk. DOM storage has no
// promise-based flush, so flushStorageData() is called synchronously and its
// own failures stay best effort: a page that cannot flush must never abort the
// update.
function flushSession(targetSession) {
  const pending = [];

  try {
    const cookies = targetSession && targetSession.cookies;
    if (cookies && typeof cookies.flushStore === 'function') {
      pending.push(Promise.resolve(cookies.flushStore()));
    }
  } catch (e) {
    pending.push(Promise.reject(e));
  }

  try {
    if (targetSession && typeof targetSession.flushStorageData === 'function') {
      targetSession.flushStorageData();
    }
  } catch (e) {
    // Cookie persistence is what keeps users signed in; report it, ignore this.
  }

  return Promise.all(pending);
}

/**
 * Flushes cookies and DOM storage for every given session.
 *
 * Resolves with { sessions, flushed, failed, timedOut }. A session that throws
 * or rejects counts as failed without stopping the others, and a flush that
 * takes longer than `timeoutMs` is reported instead of delaying the restart
 * forever.
 */
function flushBrowserData(sessions, options = {}) {
  const list = [];
  for (const targetSession of Array.isArray(sessions) ? sessions : []) {
    if (targetSession && !list.includes(targetSession)) list.push(targetSession);
  }

  if (list.length === 0) {
    return Promise.resolve({ sessions: 0, flushed: 0, failed: 0, timedOut: false });
  }

  const requested = Number(options.timeoutMs);
  const timeoutMs = Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_TIMEOUT_MS;

  const work = Promise.all(list.map((targetSession) => flushSession(targetSession).then(
    () => true,
    () => false
  )));

  let timer = null;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
    // Nothing wakes this timer once the updater exits, so it must not be able
    // to keep the event loop alive on a path that does not restart.
    if (timer && typeof timer.unref === 'function') timer.unref();
  });

  return Promise.race([work, deadline]).then((results) => {
    if (timer) clearTimeout(timer);
    if (!Array.isArray(results)) {
      return { sessions: list.length, flushed: 0, failed: list.length, timedOut: true };
    }
    const flushed = results.filter(Boolean).length;
    return { sessions: list.length, flushed, failed: list.length - flushed, timedOut: false };
  });
}

module.exports = {
  flushBrowserData,
  flushSession,
  DEFAULT_TIMEOUT_MS
};
