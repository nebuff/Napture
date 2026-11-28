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

    await run(`${baseUrl}/pkg`, { resume: true });

    expect(rangeHeader).toBe(`bytes=${start}-`);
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
});
