const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const { downloadUpdateToFile } = require('../../napture/update-download');

const BODY = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 251));

let server;
let handler;
let baseUrl;
let tmpDir;
let dest;

beforeAll(async () => {
  server = http.createServer((req, res) => handler(req, res));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  if (server.closeAllConnections) server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-update-download-'));
  dest = path.join(tmpDir, 'napture-0.22.8-x86_64-linux.rpm.part');
  handler = (req, res) => {
    res.writeHead(404, { Connection: 'close' });
    res.end();
  };
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function run(url, options = {}) {
  return new Promise((resolve, reject) => {
    downloadUpdateToFile(url, dest, resolve, reject, options);
  });
}

function serveFullBody(req, res) {
  res.writeHead(200, { 'Content-Length': BODY.length, Connection: 'close' });
  res.end(BODY);
}

describe('update downloads', () => {
  test('downloads the whole package and reports progress up to 100%', async () => {
    const progress = [];
    handler = serveFullBody;

    await run(`${baseUrl}/pkg`, { onProgress: (event) => progress.push(event) });

    expect(fs.readFileSync(dest)).toEqual(BODY);
    expect(progress.length).toBeGreaterThan(0);
    expect(progress[0].resumedFromBytes).toBe(0);
    expect(progress[progress.length - 1].percent).toBe(100);
    expect(progress[progress.length - 1].receivedBytes).toBe(BODY.length);
  });

  test('continues an existing partial file with a Range request', async () => {
    const start = 1000;
    fs.writeFileSync(dest, BODY.subarray(0, start));
    let rangeHeader;
    handler = (req, res) => {
      rangeHeader = req.headers.range;
      res.writeHead(206, {
        'Content-Length': BODY.length - start,
        Connection: 'close'
      });
      res.end(BODY.subarray(start));
    };

    const progress = [];
    await run(`${baseUrl}/pkg`, {
      resume: true,
      onProgress: (event) => progress.push(event)
    });

    expect(rangeHeader).toBe(`bytes=${start}-`);
    expect(progress[0].resumedFromBytes).toBe(start);
    expect(progress[0].receivedBytes).toBe(start);
    expect(fs.readFileSync(dest)).toEqual(BODY);
  });

  test('restarts cleanly when the server ignores the Range header', async () => {
    fs.writeFileSync(dest, BODY.subarray(0, 500));
    handler = serveFullBody;

    await run(`${baseUrl}/pkg`, { resume: true });

    // Not appended twice: the full body replaced the stale partial file.
    expect(fs.readFileSync(dest)).toEqual(BODY);
  });

  test('drops a stale partial file when the server answers 416', async () => {
    fs.writeFileSync(dest, Buffer.from('stale bytes'));
    const requests = [];
    handler = (req, res) => {
      requests.push(req.headers.range);
      if (requests.length === 1) {
        res.writeHead(416, { Connection: 'close' });
        res.end();
      } else {
        serveFullBody(req, res);
      }
    };

    await run(`${baseUrl}/pkg`, { resume: true });

    expect(requests).toHaveLength(2);
    expect(requests[0]).toBe('bytes=11-');
    expect(requests[1]).toBeUndefined();
    expect(fs.readFileSync(dest)).toEqual(BODY);
  });

  test('follows a redirect to the package', async () => {
    handler = (req, res) => {
      if (req.url === '/moved') {
        res.writeHead(302, { Location: '/final', Connection: 'close' });
        res.end();
      } else {
        serveFullBody(req, res);
      }
    };

    await run(`${baseUrl}/moved`);

    expect(fs.readFileSync(dest)).toEqual(BODY);
  });

  test('keeps received bytes when the connection drops, then resumes', async () => {
    const firstChunk = BODY.subarray(0, 1000);
    const requests = [];
    let resumeFrom = null;

    handler = (req, res) => {
      requests.push(req.headers.range);
      if (requests.length === 1) {
        res.writeHead(200, { 'Content-Length': BODY.length, Connection: 'close' });
        res.write(firstChunk);
        setTimeout(() => res.destroy(), 20);
        return;
      }
      resumeFrom = parseInt(String(req.headers.range || '').match(/bytes=(\d+)-/)[1], 10);
      res.writeHead(206, {
        'Content-Length': BODY.length - resumeFrom,
        Connection: 'close'
      });
      res.end(BODY.subarray(resumeFrom));
    };

    await expect(run(`${baseUrl}/pkg`, { resume: true })).rejects.toThrow();

    const partialSize = fs.statSync(dest).size;
    expect(partialSize).toBeGreaterThan(0);
    expect(partialSize).toBeLessThan(BODY.length);

    await run(`${baseUrl}/pkg`, { resume: true });

    expect(requests).toHaveLength(2);
    expect(resumeFrom).toBe(partialSize);
    expect(fs.readFileSync(dest)).toEqual(BODY);
  });

  test('reports an HTTP error without creating a package', async () => {
    await expect(run(`${baseUrl}/missing`)).rejects.toThrow('HTTP 404');
    expect(fs.existsSync(dest)).toBe(false);
  });

  test('aborts an in-progress download when the signal fires', async () => {
    const controller = new AbortController();
    let progressSeen = 0;

    handler = (req, res) => {
      res.writeHead(200, { 'Content-Length': BODY.length, Connection: 'close' });
      res.write(BODY.subarray(0, 512));
      // Keep the response open so the download is genuinely in progress.
    };

    await expect(run(`${baseUrl}/pkg`, {
      signal: controller.signal,
      onProgress: () => {
        progressSeen += 1;
        controller.abort();
      }
    })).rejects.toMatchObject({ name: 'AbortError' });

    expect(progressSeen).toBeGreaterThan(0);
    // Partial bytes stay on disk; the caller decides whether to delete them.
    expect(fs.statSync(dest).size).toBeGreaterThan(0);
    expect(fs.statSync(dest).size).toBeLessThan(BODY.length);
  });

  test('resumes a cancelled download from its partial file', async () => {
    const controller = new AbortController();
    handler = (req, res) => {
      res.writeHead(200, { 'Content-Length': BODY.length, Connection: 'close' });
      res.write(BODY.subarray(0, 1000));
    };

    await expect(run(`${baseUrl}/pkg`, {
      signal: controller.signal,
      onProgress: () => controller.abort()
    })).rejects.toMatchObject({ name: 'AbortError' });

    const partialSize = fs.statSync(dest).size;
    expect(partialSize).toBeGreaterThan(0);
    expect(partialSize).toBeLessThan(BODY.length);

    let rangeHeader;
    handler = (req, res) => {
      rangeHeader = req.headers.range;
      const start = parseInt(String(rangeHeader).match(/bytes=(\d+)-/)[1], 10);
      res.writeHead(206, {
        'Content-Length': BODY.length - start,
        Connection: 'close'
      });
      res.end(BODY.subarray(start));
    };

    const resumedProgress = [];
    await run(`${baseUrl}/pkg`, {
      resume: true,
      onProgress: (event) => resumedProgress.push(event)
    });

    expect(rangeHeader).toBe(`bytes=${partialSize}-`);
    expect(resumedProgress[0].resumedFromBytes).toBe(partialSize);
    expect(fs.readFileSync(dest)).toEqual(BODY);
  });

  test('refuses an unsafe destination entry', async () => {
    const target = path.join(tmpDir, 'victim.bin');
    fs.writeFileSync(target, 'original');
    try {
      fs.symlinkSync(target, dest);
    } catch (e) {
      return;
    }
    handler = serveFullBody;

    await expect(run(`${baseUrl}/pkg`, { resume: true })).rejects.toThrow(/unsafe update file/i);
    expect(fs.readFileSync(target, 'utf8')).toBe('original');
  });

  test('does not start a download when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    let hit = false;
    handler = (req, res) => {
      hit = true;
      serveFullBody(req, res);
    };

    await expect(run(`${baseUrl}/pkg`, { signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });

    expect(hit).toBe(false);
    expect(fs.existsSync(dest)).toBe(false);
  });
});
