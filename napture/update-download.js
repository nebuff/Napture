// Resumable downloader for update packages. Kept free of Electron so the
// Range/retry behaviour can be tested against a real HTTP server.

const fs = require('fs');
const http = require('http');
const https = require('https');

const { UPDATE_UNVERIFIED_MESSAGE } = require('./update-signature');
const {
  isOwnedByCurrentUser,
  openUpdateFileForWrite
} = require('./update-cache');

const MAX_REDIRECTS = 5;

// Streams url into destPath. With { resume: true } an existing destPath is
// treated as a partial download and continued with a Range request. A failed
// or interrupted attempt leaves the received bytes on disk so the next call
// can pick up where it stopped.
//
// With { verify: (filePath) => {ok, reason} } the completed file is checked
// before done() runs. The verifier reads the bytes on disk, so the exact file
// that would be installed is the file that was checked. When the check fails,
// the file is deleted and fail() gets an error with code UPDATE_UNVERIFIED.
function downloadUpdateToFile(url, destPath, done, fail, options = {}) {
  const redirectCount = options.redirectCount || 0;
  if (redirectCount > MAX_REDIRECTS) {
    fail(new Error('Too many redirects while downloading update.'));
    return;
  }

  // Only write to a safe regular file for this process. The check runs before
  // the request, and openUpdateFileForWrite checks again at open time without
  // following links.
  let existing = null;
  try {
    existing = fs.lstatSync(destPath);
  } catch (e) {
    existing = null;
  }
  if (existing && (existing.isSymbolicLink() || !existing.isFile() || !isOwnedByCurrentUser(existing))) {
    fail(new Error('Refusing to write to an unsafe update file.'));
    return;
  }
  let startAt = 0;
  if (options.resume && existing && existing.isFile() && existing.size > 0) {
    startAt = existing.size;
  }

  // A package is fetched once, so do not keep the socket alive afterwards.
  const headers = { 'User-Agent': options.userAgent || 'Napture', Connection: 'close' };
  if (startAt > 0) headers.Range = `bytes=${startAt}-`;

  const reqProto = url.startsWith('https') ? https : http;
  const signal = options.signal;
  let finished = false;
  let abortResponse = null;

  const abortError = () => {
    const err = new Error('Update download cancelled');
    err.name = 'AbortError';
    return err;
  };

  let abortListener = null;
  const cleanupAbortListener = () => {
    if (signal && abortListener) signal.removeEventListener('abort', abortListener);
    abortListener = null;
  };

  const failOnce = (err) => {
    if (finished) return;
    finished = true;
    cleanupAbortListener();
    fail(err);
  };

  if (signal && signal.aborted) {
    fail(abortError());
    return;
  }

  const req = reqProto.get(url, { headers }, (res) => {
    if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
      res.resume();
      let nextUrl = res.headers.location;
      if (nextUrl.startsWith('/')) {
        const parsed = new URL(url);
        nextUrl = `${parsed.protocol}//${parsed.host}${nextUrl}`;
      }
      // This attempt is over; a late socket error must not fail the redirect.
      finished = true;
      cleanupAbortListener();
      downloadUpdateToFile(nextUrl, destPath, done, fail, {
        ...options,
        redirectCount: redirectCount + 1
      });
      return;
    }

    // The partial file no longer lines up with the remote one: start over.
    if (res.statusCode === 416 && startAt > 0) {
      res.resume();
      try { fs.unlinkSync(destPath); } catch (e) {}
      finished = true;
      cleanupAbortListener();
      downloadUpdateToFile(url, destPath, done, fail, {
        ...options,
        redirectCount: redirectCount + 1
      });
      return;
    }

    const appending = res.statusCode === 206 && startAt > 0;
    if (res.statusCode !== 200 && !appending) {
      res.resume();
      failOnce(new Error('Failed to download update (HTTP ' + res.statusCode + ')'));
      return;
    }

    let outputFd;
    try {
      outputFd = openUpdateFileForWrite(destPath, { append: appending });
    } catch (openError) {
      res.resume();
      failOnce(openError);
      return;
    }
    const file = fs.createWriteStream(destPath, { fd: outputFd, autoClose: true });
    let settled = false;
    let failure = null;

    // The file is complete here. A bad package must never reach the point
    // where the platform can run it, so the check runs before done().
    const settleDownloadedFile = () => {
      if (typeof options.verify !== 'function') {
        done();
        return;
      }
      const rejectUnverified = (reason) => {
        const error = new Error(UPDATE_UNVERIFIED_MESSAGE);
        error.code = 'UPDATE_UNVERIFIED';
        error.reason = reason || 'signature-mismatch';
        try { fs.unlinkSync(destPath); } catch (e) {}
        fail(error);
      };
      Promise.resolve()
        .then(() => options.verify(destPath))
        .then((result) => {
          if (result && result.ok) done();
          else rejectUnverified(result && result.reason);
        })
        .catch((verifyError) => rejectUnverified(verifyError && verifyError.reason));
    };

    const finish = (err) => {
      if (settled) return;
      settled = true;
      cleanupAbortListener();
      if (err) fail(err);
      else settleDownloadedFile();
    };

    // Flush whatever arrived before reporting the failure, so a retry can
    // resume instead of starting from zero.
    const abortWith = (err) => {
      if (settled || failure) return;
      failure = err || new Error('Download interrupted');
      try {
        file.end();
      } catch (e) {
        try { file.destroy(); } catch (e2) {}
        finish(failure);
      }
    };

    abortResponse = abortWith;
    file.on('close', () => finish(failure));
    file.on('error', (err) => {
      failure = failure || err;
      finish(failure);
    });

    const contentLength = parseInt(res.headers['content-length'] || '0', 10);
    const totalBytes = appending ? startAt + contentLength : contentLength;
    let receivedBytes = appending ? startAt : 0;
    const startTime = Date.now();

    const reportProgress = () => {
      if (typeof options.onProgress !== 'function') return;
      const percent = totalBytes ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : 0;
      const elapsedMs = Date.now() - startTime;
      const downloaded = receivedBytes - (appending ? startAt : 0);
      const speedBps = elapsedMs > 0 ? downloaded / (elapsedMs / 1000) : 0;
      const remainingSeconds = totalBytes && speedBps > 0
        ? Math.round((totalBytes - receivedBytes) / speedBps)
        : 0;
      // resumedFromBytes is the offset this attempt continued from, so the UI
      // can tell a resumed download apart from a fresh one that just started.
      options.onProgress({
        percent,
        receivedBytes,
        totalBytes,
        speedBps,
        remainingSeconds,
        resumedFromBytes: appending ? startAt : 0,
        isExtracting: false
      });
    };

    if (appending) reportProgress();

    res.on('data', (chunk) => {
      if (settled) return;
      receivedBytes += chunk.length;
      file.write(chunk);
      reportProgress();
    });

    res.on('end', () => {
      if (settled) return;
      try { file.end(); } catch (e) { finish(e); }
    });
    res.on('aborted', () => abortWith(new Error('Download interrupted')));
    res.on('error', (err) => abortWith(err));
  });

  req.on('error', (err) => {
    if (finished) return;
    if (abortResponse) abortResponse(err);
    else failOnce(err);
  });
  req.setTimeout(60000, () => req.destroy(new Error('Timed out downloading update')));

  // Cancel works both before headers (destroy the request) and while bytes are
  // flowing (close the file stream, which reports the partial download).
  if (signal) {
    abortListener = () => {
      if (finished) return;
      if (abortResponse) {
        abortResponse(abortError());
        return;
      }
      finished = true;
      cleanupAbortListener();
      try { req.destroy(); } catch (e) {}
      fail(abortError());
    };
    signal.addEventListener('abort', abortListener, { once: true });
    if (signal.aborted) abortListener();
  }
}

module.exports = { downloadUpdateToFile, MAX_REDIRECTS };
