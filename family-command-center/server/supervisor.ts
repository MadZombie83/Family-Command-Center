import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { chmodSync, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';

/**
 * Desktop lifecycle supervisor.
 *
 * The browser app stays an ordinary Fastify server. This small parent process
 * owns that server so the tray, the Start-menu launcher and the Settings page
 * can start, stop and restart it without a terminal or a service manager.
 *
 * It listens only on loopback. Every request must carry the random token in
 * <data>/control.token; the token is created with owner-only permissions.
 */

if (process.platform !== 'win32') process.umask(0o077);

const root = process.env.FCC_ROOT ? path.resolve(process.env.FCC_ROOT) : process.cwd();
const dataDir = process.env.FCC_DATA_DIR ? path.resolve(process.env.FCC_DATA_DIR) : path.join(root, 'data');
const port = Number(process.env.FCC_PORT ?? 8123);
const controlPort = Number(process.env.FCC_CONTROL_PORT ?? 8124);
const serverEntry = path.join(root, 'dist', 'server', 'index.js');
const tokenFile = path.join(dataDir, 'control.token');
const pidFile = path.join(dataDir, 'supervisor.pid');
const logFile = path.join(dataDir, 'logs', 'server.log');

for (const dir of [dataDir, path.join(dataDir, 'logs'), path.dirname(logFile)]) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') {
    try {
      chmodSync(dir, 0o700);
    } catch {
      /* The folder may belong to another account on a shared host. */
    }
  }
}

if (!existsSync(serverEntry)) {
  console.error(`Family Command Center server build is missing: ${serverEntry}`);
  process.exit(1);
}

const token = randomBytes(32).toString('base64url');
writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });
writeFileSync(pidFile, `${process.pid}\n`, { mode: 0o600 });

let child: ChildProcess | null = null;
let state: 'starting' | 'running' | 'stopping' | 'stopped' | 'restarting' | 'error' = 'stopped';
let intentionalStop = false;
let shuttingDown = false;
let startedAt: string | null = null;
let lastError: string | null = null;
let restartCount = 0;
let restartTimer: NodeJS.Timeout | null = null;
let adopted = false;

const log = createWriteStream(logFile, { flags: 'a', mode: 0o600 });
if (process.platform !== 'win32') {
  for (const file of [tokenFile, pidFile, logFile]) {
    try {
      chmodSync(file, 0o600);
    } catch {
      /* file may not exist yet */
    }
  }
}
log.write(`\n[${new Date().toISOString()}] supervisor ${process.pid} starting\n`);

function writeLog(message: string): void {
  log.write(`[${new Date().toISOString()}] ${message}\n`);
}

function readEnvFile(): Record<string, string> {
  const file = path.join(dataDir, 'https.env');
  if (!existsSync(file)) return {};
  const values: Record<string, string> = {};
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const equals = line.indexOf('=');
    if (equals <= 0) continue;
    values[line.slice(0, equals)] = line.slice(equals + 1);
  }
  return values;
}

function childEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // The launcher may have been started before the GUI changed the HTTPS
  // settings. Treat https.env as authoritative for these keys on every start.
  // FCC_HOST is not written there, so it is left in place: an explicit bind
  // address from the launcher's environment has to reach the server.
  for (const key of [
    'FCC_HTTPS_DOMAIN',
    'FCC_HTTPS_EMAIL',
    'FCC_HTTPS_PORT',
    'FCC_HTTP_PORT',
    'FCC_LAN_ACCESS',
    'FCC_TRUST_PROXY',
    'FCC_PUBLIC_URL',
    'FCC_ALLOWED_ORIGINS',
  ]) {
    delete env[key];
  }
  Object.assign(env, readEnvFile());
  env.FCC_ROOT = root;
  env.FCC_DATA_DIR = dataDir;
  env.FCC_PORT = String(port);
  env.FCC_CONTROL_PORT = String(controlPort);
  env.FCC_SUPERVISED = '1';
  env.NODE_ENV = 'production';
  return env;
}

async function health(): Promise<{ ok: boolean; version?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 900);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: controller.signal });
    if (!response.ok) return { ok: false };
    const body = (await response.json()) as { version?: string };
    return { ok: true, version: body.version };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}

function publicUrl(): string {
  const env = readEnvFile();
  if (env.FCC_HTTPS_DOMAIN) {
    return `https://${env.FCC_HTTPS_DOMAIN}:${env.FCC_HTTPS_PORT ?? 8443}`;
  }
  return `http://localhost:${port}`;
}

async function waitForHealth(timeoutMs = 30_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await health()).ok) return true;
    if (child && child.exitCode !== null) return false;
    await new Promise((resolve) => setTimeout(resolve, 350));
  }
  return false;
}

function scheduleRestart(reason: string): void {
  if (shuttingDown || intentionalStop || restartTimer) return;
  restartCount += 1;
  if (restartCount > 5) {
    state = 'error';
    lastError = `${reason}; automatic restart limit reached`;
    writeLog(lastError);
    return;
  }
  state = 'restarting';
  writeLog(`${reason}; restarting in 2.5 seconds (attempt ${restartCount})`);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    void startServer().catch((err) => {
      state = 'error';
      lastError = (err as Error).message;
      writeLog(`restart failed: ${lastError}`);
      scheduleRestart('server failed to start');
    });
  }, 2500);
  restartTimer.unref?.();
}

async function startServer(): Promise<boolean> {
  if (child && child.exitCode === null) return true;
  if ((await health()).ok) {
    adopted = true;
    state = 'running';
    startedAt = startedAt ?? new Date().toISOString();
    writeLog('a server is already answering; adopting it for status only');
    return true;
  }
  if (shuttingDown) return false;
  intentionalStop = false;
  adopted = false;
  state = 'starting';
  lastError = null;
  const output = createWriteStream(logFile, { flags: 'a' });
  const spawned = spawn(process.execPath, [serverEntry], {
    cwd: root,
    env: childEnvironment(),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child = spawned;
  writeLog(`started server pid ${spawned.pid ?? 'unknown'}`);
  spawned.stdout?.pipe(output);
  spawned.stderr?.pipe(output);
  spawned.once('error', (err) => {
    lastError = err.message;
    writeLog(`server process error: ${err.message}`);
  });
  spawned.once('exit', (code, signal) => {
    output.end();
    child = null;
    if (shuttingDown) return;
    if (intentionalStop) {
      state = 'stopped';
      return;
    }
    const detail = signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`;
    lastError = `The server exited unexpectedly (${detail}).`;
    writeLog(lastError);
    scheduleRestart('server exited unexpectedly');
  });
  const ready = await waitForHealth();
  if (!ready) {
    lastError = 'The server did not answer its health check. See the server log for details.';
    state = 'error';
    writeLog(lastError);
    return false;
  }
  state = 'running';
  startedAt = new Date().toISOString();
  restartCount = 0;
  writeLog(`server is healthy at ${publicUrl()}`);
  return true;
}

async function stopServer(): Promise<boolean> {
  intentionalStop = true;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  if (!child) {
    state = adopted ? 'running' : 'stopped';
    if (adopted) {
      lastError = 'This server was started outside the desktop tray, so the tray cannot stop it.';
      return false;
    }
    return true;
  }
  state = 'stopping';
  const running = child;
  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    running.once('exit', finish);
    if (process.platform === 'win32' && running.pid) {
      // Node's child.kill() terminates only node.exe on Windows; Caddy is a
      // separate child and would keep the HTTPS port. Kill this app's tree.
      spawnSync('taskkill', ['/PID', String(running.pid), '/T', '/F'], { windowsHide: true });
    } else {
      running.kill('SIGTERM');
    }
    setTimeout(() => {
      if (running.exitCode === null) running.kill('SIGKILL');
      finish();
    }, 8_000).unref?.();
  });
  child = null;
  state = 'stopped';
  writeLog('server stopped');
  return true;
}

let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const next = queue.then(operation, operation);
  queue = next.catch(() => undefined);
  return next;
}

async function status(): Promise<Record<string, unknown>> {
  const serverHealth = await health();
  return {
    state,
    pid: child?.pid ?? null,
    port,
    controlPort,
    url: publicUrl(),
    startedAt,
    lastError,
    health: serverHealth.ok,
    version: serverHealth.version ?? null,
    adopted,
  };
}

function send(response: ServerResponse, code: number, value: unknown): void {
  const body = JSON.stringify(value);
  response.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  response.end(body);
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.headers['x-fcc-control-token'] !== token) {
    send(response, 401, { error: 'unauthorized' });
    return;
  }
  const url = new URL(request.url ?? '/', 'http://127.0.0.1');
  const action = `${request.method ?? 'GET'} ${url.pathname}`;
  try {
    if (action === 'GET /status' || action === 'GET /health') {
      send(response, 200, await status());
      return;
    }
    if (action === 'POST /start') {
      const ok = await enqueue(startServer);
      send(response, ok ? 200 : 500, { ok, ...(await status()) });
      return;
    }
    if (action === 'POST /stop') {
      void enqueue(stopServer);
      send(response, 202, { ok: true, state: 'stopping' });
      return;
    }
    if (action === 'POST /restart') {
      state = 'restarting';
      void enqueue(async () => {
        await stopServer();
        await startServer();
      });
      send(response, 202, { ok: true, state: 'restarting' });
      return;
    }
    if (action === 'POST /shutdown') {
      void enqueue(async () => {
        await stopServer();
        shuttingDown = true;
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
        cleanup();
        process.exit(0);
      });
      send(response, 202, { ok: true, state: 'stopping' });
      return;
    }
    send(response, 404, { error: 'not_found' });
  } catch (err) {
    lastError = (err as Error).message;
    writeLog(`control request failed: ${lastError}`);
    send(response, 500, { error: 'control_failed', message: lastError });
  }
}

const httpServer = createServer((request, response) => {
  void handle(request, response);
});

function cleanup(): void {
  try {
    if (readFileSync(pidFile, 'utf8').trim() === String(process.pid)) rmSync(pidFile, { force: true });
  } catch {
    /* already gone */
  }
  try {
    if (readFileSync(tokenFile, 'utf8').trim() === token) rmSync(tokenFile, { force: true });
  } catch {
    /* already gone */
  }
  log.end();
}

httpServer.once('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Family Command Center control port ${controlPort} is already in use; another tray is running.`);
    process.exit(0);
  }
  console.error(`Family Command Center supervisor failed: ${err.message}`);
  process.exit(1);
});

httpServer.listen(controlPort, '127.0.0.1', () => {
  writeLog(`control endpoint listening on 127.0.0.1:${controlPort}`);
  void startServer().catch((err) => {
    state = 'error';
    lastError = (err as Error).message;
    writeLog(`initial server start failed: ${lastError}`);
  });
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    writeLog(`${signal} received; stopping server`);
    void enqueue(async () => {
      await stopServer();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      cleanup();
      process.exit(0);
    });
  });
}

process.on('uncaughtException', (err) => {
  writeLog(`supervisor uncaught exception: ${err.stack ?? err.message}`);
});
process.on('unhandledRejection', (err) => {
  writeLog(`supervisor unhandled rejection: ${(err as Error)?.stack ?? String(err)}`);
});
