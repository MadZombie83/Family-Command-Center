import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../server/app.js';
import { loadConfig, type AppConfig } from '../server/config.js';

export interface TestServer {
  app: FastifyInstance;
  base: string;
  dir: string;
  close: () => Promise<void>;
}

export interface Client {
  cookie: string;
  get: (url: string, headers?: Record<string, string>) => Promise<Response>;
  post: (url: string, body?: unknown, headers?: Record<string, string>) => Promise<Response>;
  patch: (url: string, body?: unknown, headers?: Record<string, string>) => Promise<Response>;
  put: (url: string, body?: unknown, headers?: Record<string, string>) => Promise<Response>;
  del: (url: string, headers?: Record<string, string>) => Promise<Response>;
  json: <T = any>(res: Response) => Promise<T>;
}

export async function startServer(options: {
  dir?: string;
  dbFile?: string;
  config?: Partial<AppConfig>;
  onRoute?: (route: { method: string | string[]; url: string }) => void;
} = {}): Promise<TestServer> {
  const dir = options.dir ?? mkdtempSync(path.join(tmpdir(), 'fcc-test-'));
  const previousDataDir = process.env.FCC_DATA_DIR;
  process.env.FCC_DATA_DIR = dir;
  let loaded: AppConfig;
  try { loaded = loadConfig(); }
  finally {
    if (previousDataDir === undefined) delete process.env.FCC_DATA_DIR;
    else process.env.FCC_DATA_DIR = previousDataDir;
  }
  const config = {
    ...loaded,
    dataDir: dir,
    databasePath: options.dbFile ?? path.join(dir, 'test.db'),
    backupDir: path.join(dir, 'backups'),
    webDistPath: path.join(dir, 'no-web-build'),
    host: '127.0.0.1',
    port: 0,
    logLevel: 'error' as const,
    ...options.config,
  };
  const app = await buildApp({ config, databasePath: config.databasePath, serveStatic: false, logger: false, onRoute: options.onRoute });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  if (!address || typeof address === 'string') throw new Error('Server did not bind');
  const base = `http://127.0.0.1:${address.port}`;
  return {
    app,
    base,
    dir,
    close: async () => {
      await app.close();
    },
  };
}

/**
 * A server on a fresh file, and the same file opened again after a restart.
 * A limit test opens the second server to check that a restart still counts.
 */
export async function restartableServer(t: TestContext, prefix: string) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  const dbFile = path.join(dir, 'test.db');
  const first = await startServer({ dir, dbFile });
  return {
    first,
    restart: async () => {
      await first.close();
      const second = await startServer({ dir, dbFile });
      t.after(() => second.close());
      return second;
    },
  };
}

export function client(server: TestServer, cookie = '', defaultHeaders: Record<string, string> = {}): Client {
  const request = (url: string, init: RequestInit = {}) => {
    const headers: Record<string, string> = {
      ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...defaultHeaders,
      ...(cookie ? { cookie } : {}),
      ...(init.headers as Record<string, string> | undefined),
    };
    return fetch(`${server.base}${url}`, { ...init, headers, redirect: 'manual' });
  };
  return {
    get cookie() {
      return cookie;
    },
    get: (url, headers) => request(url, { headers }),
    post: (url, body, headers) =>
      request(url, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), headers }),
    patch: (url, body, headers) => request(url, { method: 'PATCH', body: JSON.stringify(body ?? {}), headers }),
    put: (url, body, headers) => request(url, { method: 'PUT', body: JSON.stringify(body ?? {}), headers }),
    del: (url, headers) => request(url, { method: 'DELETE', headers }),
    json: async <T>(res: Response) => (await res.json()) as T,
  };
}

export function cookieFrom(res: Response): string {
  const raw = res.headers.getSetCookie?.() ?? [];
  const first = raw[0] ?? res.headers.get('set-cookie') ?? '';
  return first.split(';')[0] ?? '';
}

export async function setupHousehold(server: TestServer, options: { sample?: boolean } = {}) {
  const anon = client(server);
  const res = await anon.post('/api/setup', {
    householdName: 'Test Household',
    timezone: 'America/Denver',
    adminName: 'Derrick',
    password: 'correct-horse-battery',
    pin: '1234',
    loadSampleData: options.sample ?? false,
  });
  if (res.status !== 200) throw new Error(`setup failed: ${res.status} ${await res.text()}`);
  const cookie = cookieFrom(res);
  const body = (await res.json()) as { bootstrap: any };
  return { cookie, admin: client(server, cookie), body };
}

export async function login(
  server: TestServer,
  profileId: string,
  secret: string,
  device = 'web',
  headers?: Record<string, string>,
) {
  const anon = client(server);
  const res = await anon.post('/api/auth/login', { profileId, secret, device }, headers);
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${await res.text()}`);
  const defaultHeaders: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers ?? {})) {
    if (name.toLowerCase() === 'user-agent') defaultHeaders[name] = value;
  }
  return { cookie: cookieFrom(res), client: client(server, cookieFrom(res), defaultHeaders), body: (await res.json()) as any };
}
