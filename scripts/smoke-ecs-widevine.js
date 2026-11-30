'use strict';

// Smoke test for a packaged castlabs ECS build. It launches the app, waits for
// the component updater to install Widevine, then asks the live preload bridge
// for the CDM version and an EME probe result.
//
// Used by .github/workflows/ecs-widevine-smoke.yml on Windows and macOS. Run it
// locally after `npx electron-builder --dir`:
//
//   node scripts/smoke-ecs-widevine.js
//
// Set NAPTURE_APP_BINARY to test a specific packaged executable and
// NAPTURE_ECS_SMOKE_TIMEOUT_MS to change the overall timeout.

const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const LOG_PATH = path.join(DIST, 'ecs-smoke.log');
const DEFAULT_TIMEOUT_MS = 180000;
const CDP_TIMEOUT_MS = 20000;
const POLL_INTERVAL_MS = 1000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findFile(root, predicate, depth = 0) {
  if (depth > 4) return null;
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (e) {
    return null;
  }
  for (const entry of entries) {
    const candidate = path.join(root, entry.name);
    if (predicate(candidate, entry)) return candidate;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const found = findFile(path.join(root, entry.name), predicate, depth + 1);
    if (found) return found;
  }
  return null;
}

function findExecutable() {
  if (process.env.NAPTURE_APP_BINARY) {
    const explicit = path.resolve(process.env.NAPTURE_APP_BINARY);
    if (fs.existsSync(explicit)) return explicit;
    throw new Error(`NAPTURE_APP_BINARY does not exist: ${explicit}`);
  }

  const candidates = [];
  if (process.platform === 'win32') {
    candidates.push(path.join(DIST, 'win-unpacked', 'Napture.exe'));
    candidates.push(path.join(DIST, 'win-unpacked', 'napture.exe'));
  } else if (process.platform === 'darwin') {
    for (const directory of ['mac-arm64', 'mac', 'mac-x64', 'mac-universal']) {
      candidates.push(path.join(DIST, directory, 'Napture.app', 'Contents', 'MacOS', 'Napture'));
    }
  } else {
    candidates.push(path.join(DIST, 'linux-unpacked', 'napture'));
    candidates.push(path.join(DIST, 'linux-unpacked', 'Napture'));
  }

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }

  const fallback = findFile(DIST, (candidate) => {
    if (process.platform === 'win32') return /[\\/]win-unpacked[\\/](Napture|napture)\.exe$/.test(candidate);
    if (process.platform === 'darwin') return /Napture\.app[\\/]Contents[\\/]MacOS[\\/]Napture$/.test(candidate);
    return /[\\/]linux-unpacked[\\/](napture|Napture)$/.test(candidate);
  });
  if (fallback) return fallback;

  throw new Error(`Packaged app not found under ${DIST}. Run "npx electron-builder --dir" first.`);
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function evaluateCdp(wsUrl, expression) {
  if (typeof WebSocket !== 'function') {
    throw new Error('Node 22 or newer is required (global WebSocket is missing)');
  }

  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try { ws.close(); } catch (e) {}
      reject(new Error('Timed out opening the DevTools socket'));
    }, CDP_TIMEOUT_MS);
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
    ws.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('Could not connect to the DevTools socket'));
    }, { once: true });
  });

  try {
    const response = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('DevTools evaluation timed out')), CDP_TIMEOUT_MS);
      ws.addEventListener('message', (event) => {
        const message = JSON.parse(event.data);
        if (message.id !== 1) return;
        clearTimeout(timer);
        resolve(message);
      });
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: { expression, awaitPromise: true, returnByValue: true }
      }));
    });

    const payload = response.result || {};
    if (payload.exceptionDetails) {
      const details = payload.exceptionDetails;
      throw new Error((details.exception && details.exception.description) || details.text || 'Renderer evaluation failed');
    }
    return payload.result ? payload.result.value : undefined;
  } finally {
    try { ws.close(); } catch (e) {}
  }
}

async function waitForPage(port, child, getSpawnError, deadline) {
  let lastError = null;

  while (Date.now() < deadline) {
    const spawnError = getSpawnError();
    if (spawnError) throw spawnError;
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`App exited early (${child.exitCode !== null ? `code ${child.exitCode}` : child.signalCode})`);
    }

    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(5000)
      });
      if (response.ok) {
        const targets = await response.json();
        for (const target of targets) {
          if (target.type !== 'page' || !target.webSocketDebuggerUrl) continue;
          try {
            const api = await evaluateCdp(target.webSocketDebuggerUrl, 'typeof window.naptureAPI');
            if (api === 'object') return target;
          } catch (error) {
            lastError = error;
          }
        }
      }
    } catch (error) {
      lastError = error;
    }

    await sleep(POLL_INTERVAL_MS);
  }

  throw new Error(`Timed out waiting for the Napture window${lastError ? `: ${lastError.message}` : ''}`);
}

async function waitForDrm(wsUrl, deadline) {
  let lastStatus = null;

  while (Date.now() < deadline) {
    lastStatus = await evaluateCdp(wsUrl, 'window.naptureAPI.getDrmStatus()');
    if (lastStatus && lastStatus.version && lastStatus.eme && lastStatus.eme.supported === true) {
      return lastStatus;
    }
    await sleep(POLL_INTERVAL_MS * 2);
  }

  return lastStatus;
}

function assertStatus(status) {
  if (!status || typeof status !== 'object') {
    throw new Error('The preload bridge returned no Widevine status');
  }
  if (status.disabled) {
    throw new Error('Widevine is disabled by NAPTURE_DISABLE_WIDEVINE');
  }
  if (status.platform !== process.platform) {
    throw new Error(`Expected platform ${process.platform}, got ${status.platform || 'none'}`);
  }
  if (!status.componentUpdater) {
    throw new Error('The packaged app is not using the ECS component updater');
  }
  if (status.source !== 'component-updater') {
    throw new Error(`Expected a component-updater CDM, got ${status.source || 'none'}`);
  }
  if (!status.version) {
    throw new Error(`No Widevine CDM version installed${status.error ? `: ${status.error}` : ''}`);
  }
  if (!status.eme) {
    throw new Error('The preload bridge did not run the EME probe');
  }
  if (status.eme.supported !== true) {
    throw new Error(`Widevine EME is not usable${status.eme.error ? `: ${status.eme.error}` : ''}`);
  }
}

function saveLog(output) {
  try {
    fs.mkdirSync(DIST, { recursive: true });
    fs.writeFileSync(LOG_PATH, output || '');
  } catch (e) {}
}

async function stopApp(child) {
  if (!child || child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;

  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch (e) {}
    return;
  }

  try { child.kill('SIGTERM'); } catch (e) {}
  await Promise.race([
    new Promise((resolve) => child.once('exit', resolve)),
    sleep(5000)
  ]);
  if (child.exitCode === null) {
    try { child.kill('SIGKILL'); } catch (e) {}
  }
}

async function main() {
  if (typeof fetch !== 'function') {
    throw new Error('Node 22 or newer is required (global fetch is missing)');
  }

  const executable = findExecutable();
  const port = await getFreePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'napture-ecs-smoke-'));
  const timeoutMs = Number(process.env.NAPTURE_ECS_SMOKE_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
  const deadline = Date.now() + timeoutMs;

  const env = { ...process.env };
  delete env.NAPTURE_DISABLE_WIDEVINE;
  delete env.NAPTURE_WIDEVINE_CDM_PATH;
  delete env.WIDEVINE_CDM_PATH;
  env.ELECTRON_DISABLE_HW_ACCEL = '1';

  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--disable-gpu'
  ];
  if (process.platform === 'linux') {
    args.push('--no-sandbox', '--ozone-platform=headless');
  }

  console.log(`[ecs-smoke] Launching ${executable}`);
  const child = spawn(executable, args, {
    cwd: path.dirname(executable),
    env,
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let output = '';
  const record = (chunk) => {
    output += chunk.toString();
    if (output.length > 200000) output = output.slice(-200000);
  };
  child.stdout.on('data', record);
  child.stderr.on('data', record);

  let spawnError = null;
  child.on('error', (error) => {
    spawnError = error;
  });

  try {
    const target = await waitForPage(port, child, () => spawnError, deadline);
    console.log(`[ecs-smoke] Window: ${target.url}`);

    const status = await waitForDrm(target.webSocketDebuggerUrl, deadline);
    assertStatus(status);

    console.log('[ecs-smoke] Widevine status:');
    console.log(JSON.stringify(status, null, 2));
    console.log('[ecs-smoke] PASS');
  } catch (error) {
    console.error(`[ecs-smoke] FAIL: ${error.message}`);
    const tail = output.slice(-12000);
    if (tail) {
      console.error('--- app output (tail) ---');
      console.error(tail);
    }
    process.exitCode = 1;
  } finally {
    saveLog(output);
    await stopApp(child);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {}
  }
}

main().catch((error) => {
  console.error(`[ecs-smoke] FAIL: ${error.message}`);
  process.exit(1);
});
