import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { TLSSocket } from 'node:tls';
import { connect, createServer as createTcpServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { FastifyBaseLogger } from 'fastify';
import { buildApp } from '../server/app.js';
import { loadConfig, localHttpsOrigin, type AppConfig } from '../server/config.js';
import { localHttpsOrigins, publicAccessOrigins } from '../server/auth/request-boundary.js';
import {
  localHttpsStatus,
  startCaddy,
  startLocalHttps,
  systemTrustPems,
  validateLocalHttpsCertificate,
  type CaddyProcess,
  type LocalHttpsOptions,
  type LocalHttpsProcess,
} from '../server/caddy.js';
import { startServer, setupHousehold } from './helpers.js';

const DOMAIN = 'fcc-lan.example.test';
const LAN_ORIGIN = `https://${DOMAIN}:9443`;
const CADDY = process.env.FCC_TEST_CADDY ?? '/usr/bin/caddy';
const CADDY_AVAILABLE = existsSync(CADDY);
const OPENSSL_AVAILABLE = spawnSync('openssl', ['version'], { encoding: 'utf8' }).status === 0;

async function freePort(): Promise<number> {
  const socket = createTcpServer();
  await new Promise<void>((resolve) => socket.listen(0, '127.0.0.1', resolve));
  const address = socket.address();
  assert.ok(address && typeof address !== 'string');
  const port = address.port;
  await new Promise<void>((resolve) => socket.close(() => resolve()));
  return port;
}

function tcpOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port });
    let done = false;
    const finish = (value: boolean) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(value);
    };
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.setTimeout(400, () => finish(false));
  });
}

function udpPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createSocket('udp4');
    socket.once('error', () => resolve(false));
    socket.bind(port, '127.0.0.1', () => {
      socket.close(() => resolve(true));
    });
  });
}

function captureLogger() {
  const logs: string[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const text = (args: unknown[]) => args.map((arg) => {
    if (typeof arg === 'string') return arg;
    if (arg instanceof Error) return arg.message;
    try { return JSON.stringify(arg); } catch { return String(arg); }
  }).join(' ');
  const logger = {
    info: (...args: unknown[]) => logs.push(text(args)),
    warn: (...args: unknown[]) => warnings.push(text(args)),
    error: (...args: unknown[]) => errors.push(text(args)),
    debug: () => {},
    trace: () => {},
    fatal: (...args: unknown[]) => errors.push(text(args)),
    child() { return logger; },
  } as unknown as FastifyBaseLogger;
  return { logger, logs, warnings, errors };
}

function runOpenSsl(args: string[], cwd: string): string {
  const result = spawnSync('openssl', args, { cwd, encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`openssl ${args.join(' ')} failed: ${result.stderr || result.stdout}`);
  }
  return result.stdout;
}

interface LeafMaterial {
  certPem: string;
  keyPem: string;
  fullChainPem: string;
}

interface CertFixture {
  dir: string;
  rootPem: string;
  intermediatePem: string;
  unrelatedRootPem: string;
  leafA: LeafMaterial;
  leafB: LeafMaterial;
  wrongHost: LeafMaterial;
}

let certFixture: CertFixture | null = null;

function certificates(): CertFixture {
  if (certFixture) return certFixture;
  assert.ok(OPENSSL_AVAILABLE, 'openssl is required for LAN HTTPS certificate fixtures');
  const dir = mkdtempSync(path.join(tmpdir(), 'fcc-local-https-certs-'));
  runOpenSsl([
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'root.key', '-out', 'root.pem',
    '-days', '3650', '-subj', '/CN=FCC Test Root',
    '-addext', 'basicConstraints=critical,CA:TRUE',
    '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
  ], dir);
  runOpenSsl([
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'other-root.key', '-out', 'other-root.pem',
    '-days', '3650', '-subj', '/CN=FCC Unrelated Root',
    '-addext', 'basicConstraints=critical,CA:TRUE',
    '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
  ], dir);
  runOpenSsl([
    'req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'int.key', '-out', 'int.csr',
    '-subj', '/CN=FCC Test Intermediate',
  ], dir);
  writeFileSync(path.join(dir, 'int.ext'), [
    'basicConstraints=critical,CA:TRUE',
    'keyUsage=critical,keyCertSign,cRLSign',
    'subjectKeyIdentifier=hash',
    'authorityKeyIdentifier=keyid,issuer',
    '',
  ].join('\n'));
  runOpenSsl([
    'x509', '-req', '-in', 'int.csr', '-CA', 'root.pem', '-CAkey', 'root.key', '-CAcreateserial',
    '-out', 'int.pem', '-days', '1825', '-sha256', '-extfile', 'int.ext',
  ], dir);
  writeFileSync(path.join(dir, 'int.srl'), '1000\n');
  const issueLeaf = (name: string, domain: string, days: number): LeafMaterial => {
    runOpenSsl([
      'req', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${name}.key`, '-out', `${name}.csr`,
      '-subj', `/CN=${domain}`,
    ], dir);
    writeFileSync(path.join(dir, `${name}.ext`), [
      'basicConstraints=critical,CA:FALSE',
      'keyUsage=critical,digitalSignature,keyEncipherment',
      'extendedKeyUsage=serverAuth',
      `subjectAltName=DNS:${domain}`,
      '',
    ].join('\n'));
    runOpenSsl([
      'x509', '-req', '-in', `${name}.csr`, '-CA', 'int.pem', '-CAkey', 'int.key', '-CAserial', 'int.srl',
      '-out', `${name}.pem`, '-days', String(days), '-sha256', '-extfile', `${name}.ext`,
    ], dir);
    const certPem = readFileSync(path.join(dir, `${name}.pem`), 'utf8');
    const keyPem = readFileSync(path.join(dir, `${name}.key`), 'utf8');
    return { certPem, keyPem, fullChainPem: certPem + readFileSync(path.join(dir, 'int.pem'), 'utf8') };
  };
  const leafA = issueLeaf('leaf-a', DOMAIN, 90);
  const leafB = issueLeaf('leaf-b', DOMAIN, 120);
  const wrongHost = issueLeaf('leaf-wrong', 'other.example.test', 90);
  certFixture = {
    dir,
    rootPem: readFileSync(path.join(dir, 'root.pem'), 'utf8'),
    intermediatePem: readFileSync(path.join(dir, 'int.pem'), 'utf8'),
    unrelatedRootPem: readFileSync(path.join(dir, 'other-root.pem'), 'utf8'),
    leafA,
    leafB,
    wrongHost,
  };
  return certFixture;
}

function writePair(certFile: string, keyFile: string, material: LeafMaterial, fullChain = true): void {
  writeFileSync(certFile, fullChain ? material.fullChainPem : material.certPem);
  writeFileSync(keyFile, material.keyPem);
}

function makeConfigDir(): string {
  return mkdtempSync(path.join(tmpdir(), 'fcc-local-https-config-'));
}

const MANAGED_ENV = [
  'FCC_CONFIG_FILE', 'FCC_DATA_DIR', 'FCC_PORT', 'FCC_HTTPS_DOMAIN', 'FCC_HTTPS_PORT', 'FCC_HTTP_PORT',
  'FCC_PUBLIC_URL', 'FCC_LAN_ACCESS', 'FCC_LOCAL_HTTPS_DOMAIN', 'FCC_LOCAL_HTTPS_PORT',
  'FCC_LOCAL_HTTPS_CERT_FILE', 'FCC_LOCAL_HTTPS_KEY_FILE',
] as const;

function withConfig(dir: string, raw: object, fn: (config: AppConfig) => void, env: Record<string, string> = {}): void {
  const saved = Object.fromEntries(MANAGED_ENV.map((key) => [key, process.env[key]]));
  const file = path.join(dir, `config-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(file, JSON.stringify({ dataDir: dir, ...raw }));
  for (const key of MANAGED_ENV) delete process.env[key];
  process.env.FCC_CONFIG_FILE = file;
  for (const [key, value] of Object.entries(env)) process.env[key] = value;
  try {
    fn(loadConfig());
  } finally {
    for (const key of MANAGED_ENV) {
      const value = saved[key];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('LAN HTTPS config parses fields, resolves relative files, and rejects bad domains, overlaps and port conflicts', () => {
  const dir = makeConfigDir();
  withConfig(dir, {}, (config) => {
    assert.equal(config.localHttpsDomain, null);
    assert.equal(config.localHttpsPort, 9443);
    assert.equal(config.localHttpsCertFile, null);
    assert.equal(config.localHttpsKeyFile, null);
    assert.equal(localHttpsOrigin(config), null);
    assert.equal(localHttpsStatus(config).configured, false);
  });

  withConfig(dir, {
    localHttpsDomain: 'Fcc-Lan.Example.Test.',
    localHttpsPort: 9555,
    localHttpsCertFile: 'certs/fullchain.pem',
    localHttpsKeyFile: path.join(dir, 'keys/privkey.pem'),
  }, (config) => {
    assert.equal(config.localHttpsDomain, 'fcc-lan.example.test');
    assert.equal(config.localHttpsPort, 9555);
    assert.equal(config.localHttpsCertFile, path.join(dir, 'certs/fullchain.pem'));
    assert.equal(config.localHttpsKeyFile, path.join(dir, 'keys/privkey.pem'));
    assert.equal(localHttpsOrigin(config), 'https://fcc-lan.example.test:9555');
    assert.deepEqual([...localHttpsOrigins(config)], ['https://fcc-lan.example.test:9555']);
    assert.equal(publicAccessOrigins(config).has('https://fcc-lan.example.test:9555'), false);
  });

  withConfig(dir, { localHttpsDomain: 'fcc-lan.example.test', localHttpsPort: 443 }, (config) => {
    assert.equal(localHttpsOrigin(config), 'https://fcc-lan.example.test');
  });

  withConfig(dir, {}, (config) => {
    assert.equal(config.localHttpsDomain, 'env-lan.example.test');
    assert.equal(config.localHttpsPort, 9666);
    assert.equal(config.localHttpsCertFile, path.join(dir, 'env/fullchain.pem'));
    assert.equal(config.localHttpsKeyFile, path.join(dir, 'env/privkey.pem'));
  }, {
    FCC_LOCAL_HTTPS_DOMAIN: 'env-lan.example.test',
    FCC_LOCAL_HTTPS_PORT: '9666',
    FCC_LOCAL_HTTPS_CERT_FILE: 'env/fullchain.pem',
    FCC_LOCAL_HTTPS_KEY_FILE: 'env/privkey.pem',
  });

  for (const bad of [
    'https://fcc-lan.example.test',
    'fcc-lan.example.test/path',
    '192.168.1.10',
    'fcc-lan.local',
    'localhost',
  ]) {
    assert.throws(
      () => withConfig(dir, { localHttpsDomain: bad }, () => {}),
      /FCC_LOCAL_HTTPS_DOMAIN must be a bare DNS hostname/,
      bad,
    );
  }
  assert.throws(
    () => withConfig(dir, { httpsDomain: 'family.example.test', localHttpsDomain: 'family.example.test' }, () => {}),
    /must differ/,
  );
  assert.throws(
    () => withConfig(dir, { sharedHttpsDomain: 'shared.duckdns.org', localHttpsDomain: 'shared.duckdns.org' }, () => {}),
    /must differ/,
  );
  assert.throws(
    () => withConfig(dir, { publicUrl: 'https://custom.example.test', localHttpsDomain: 'custom.example.test' }, () => {}),
    /must differ/,
  );
  assert.throws(
    () => withConfig(dir, { port: 9443, localHttpsDomain: DOMAIN }, () => {}),
    /internal server port/,
  );
  assert.throws(
    () => withConfig(dir, { httpsDomain: 'family.example.test', httpsPort: 9443, localHttpsDomain: DOMAIN }, () => {}),
    /public HTTPS port/,
  );
  assert.throws(
    () => withConfig(dir, { httpPort: 9443, localHttpsDomain: DOMAIN }, () => {}),
    /public HTTP port/,
  );
  assert.throws(
    () => withConfig(dir, { localHttpsDomain: DOMAIN, localHttpsPort: 70000 }, () => {}),
    /between 1 and 65535/,
  );
  withConfig(dir, { localHttpsDomain: DOMAIN }, (config) => {
    assert.equal(config.localHttpsCertFile, null);
    assert.equal(config.localHttpsKeyFile, null);
    assert.match(localHttpsStatus(config).reason ?? '', /needs a certificate file and a key file/);
  });
});

test('LAN HTTPS boundary classifies LAN, sets secure cookies and HSTS, and rejects forged requests', async (t) => {
  const server = await startServer({
    config: {
      port: 8123,
      trustProxy: false,
      httpsDomain: null,
      sharedHttpsDomain: null,
      publicUrl: 'http://localhost:8123',
      localHttpsDomain: DOMAIN,
      localHttpsPort: 9443,
      localHttpsCertFile: null,
      localHttpsKeyFile: null,
    },
  });
  t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const adminId = body.bootstrap.me.id as string;
  const baseHeaders = () => ({
    host: `${DOMAIN}:9443`,
    'x-forwarded-host': `${DOMAIN}:9443`,
    'x-forwarded-proto': 'https',
    'x-forwarded-for': '192.168.1.60',
  });
  const lanInject = (
    url: string,
    method: 'GET' | 'POST' = 'GET',
    extra: Record<string, string | undefined> = {},
    payload?: object,
    remoteAddress = '127.0.0.1',
  ) => {
    const headers: Record<string, string> = baseHeaders();
    for (const [key, value] of Object.entries(extra)) {
      if (value === undefined) delete headers[key];
      else headers[key] = value;
    }
    return server.app.inject({ method, url, remoteAddress, headers, payload });
  };

  const health = await lanInject('/api/health');
  assert.equal(health.statusCode, 200, health.body);
  assert.ok(health.json().version, 'LAN HTTPS keeps the local version');
  assert.ok(health.json().time, 'LAN HTTPS keeps the local time');
  assert.match(String(health.headers['strict-transport-security'] ?? ''), /max-age=/);

  const write = await lanInject('/api/groceries/items', 'POST', {
    cookie: admin.cookie,
    origin: LAN_ORIGIN,
    'content-type': 'application/json',
  }, { name: 'LAN HTTPS milk' });
  assert.equal(write.statusCode, 201, write.body);
  const wrongOrigin = await lanInject('/api/groceries/items', 'POST', {
    cookie: admin.cookie,
    origin: 'https://evil.example',
    'content-type': 'application/json',
  }, { name: 'Wrong origin' });
  assert.equal(wrongOrigin.statusCode, 403);

  const login = await lanInject('/api/auth/login', 'POST', {
    origin: LAN_ORIGIN,
    'content-type': 'application/json',
  }, { profileId: adminId, secret: '1234', device: 'web' });
  assert.equal(login.statusCode, 200, login.body);
  assert.match(String(login.headers['set-cookie']), /;\s*Secure/i);
  const loginCookie = String(login.headers['set-cookie']).split(';')[0];
  const unlock = await lanInject('/api/auth/tv-unlock', 'POST', {
    origin: LAN_ORIGIN,
    cookie: loginCookie,
    'content-type': 'application/json',
  }, { secret: '1234' });
  assert.equal(unlock.statusCode, 200, unlock.body);
  const logout = await lanInject('/api/auth/logout', 'POST', {
    origin: LAN_ORIGIN,
    cookie: loginCookie,
  });
  assert.equal(logout.statusCode, 200, logout.body);
  assert.match(String(logout.headers['set-cookie']), /Max-Age=0/);
  assert.match(String(logout.headers['set-cookie']), /;\s*Secure/i);

  const redeem = await lanInject('/api/household-access/redeem', 'POST', {
    origin: LAN_ORIGIN,
    'content-type': 'application/json',
  }, { token: 'a'.repeat(43) });
  assert.equal(redeem.statusCode, 403, 'public invitation redemption stays public-only');

  const lanHttpLogin = await server.app.inject({
    method: 'POST',
    url: '/api/auth/login',
    remoteAddress: '192.168.1.60',
    headers: { host: '192.168.1.10:8123', origin: 'http://192.168.1.10:8123', 'content-type': 'application/json' },
    payload: { profileId: adminId, secret: '1234', device: 'web' },
  });
  assert.equal(lanHttpLogin.statusCode, 200, lanHttpLogin.body);
  assert.doesNotMatch(String(lanHttpLogin.headers['set-cookie']), /;\s*Secure/i);
  const lanHttpHealth = await server.app.inject({
    url: '/api/health', remoteAddress: '192.168.1.60', headers: { host: '192.168.1.10:8123' },
  });
  assert.equal(lanHttpHealth.statusCode, 200);
  assert.equal(lanHttpHealth.headers['strict-transport-security'], undefined);

  const rejected: Array<[string, Record<string, string | undefined>, string?]> = [
    ['public forwarded address', { 'x-forwarded-for': '198.51.100.20' }],
    ['missing forwarded address', { 'x-forwarded-for': undefined }],
    ['malformed forwarded address', { 'x-forwarded-for': 'not-an-ip' }],
    ['multiple forwarded addresses', { 'x-forwarded-for': '192.168.1.60, 127.0.0.1' }],
    ['wrong Host', { host: 'other.example.test:9443' }],
    ['missing Host port', { host: DOMAIN }],
    ['wrong X-Forwarded-Host', { 'x-forwarded-host': 'other.example.test:9443' }],
    ['wrong proto', { 'x-forwarded-proto': 'http' }],
    ['missing proto', { 'x-forwarded-proto': undefined }],
    ['shared HTTPS marker 1', { 'x-carribrary-shared-https': '1' }],
    ['shared HTTPS marker empty', { 'x-carribrary-shared-https': '' }],
    ['unconfigured host', { host: 'unknown.example.test:9443', 'x-forwarded-host': 'unknown.example.test:9443' }],
    ['non-loopback peer with forged headers', {}, '192.168.1.60'],
    ['direct Node port with forged host', { host: '127.0.0.1:8123', 'x-forwarded-host': '127.0.0.1:8123' }],
    ['direct Node Host with no forwarding headers', {
      'x-forwarded-host': undefined,
      'x-forwarded-proto': undefined,
      'x-forwarded-for': undefined,
    }],
  ];
  for (const [name, headers, remoteAddress] of rejected) {
    const response = await lanInject('/api/health', 'GET', headers, undefined, remoteAddress ?? '127.0.0.1');
    assert.equal(response.statusCode, 421, `${name}: ${response.body}`);
  }
});

test('public and LAN HTTPS origins keep separate boundaries', async (t) => {
  const server = await startServer({
    config: {
      port: 8123,
      httpsDomain: 'public.example.test',
      publicUrl: 'https://public.example.test',
      trustProxy: true,
      localHttpsDomain: DOMAIN,
      localHttpsPort: 9443,
      localHttpsCertFile: null,
      localHttpsKeyFile: null,
    },
  });
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const publicHeaders = {
    host: 'public.example.test',
    'x-forwarded-host': 'public.example.test',
    'x-forwarded-proto': 'https',
    'x-forwarded-for': '192.168.1.60',
  };
  const lanHeaders = {
    host: `${DOMAIN}:9443`,
    'x-forwarded-host': `${DOMAIN}:9443`,
    'x-forwarded-proto': 'https',
    'x-forwarded-for': '192.168.1.60',
  };
  const inject = (url: string, headers: Record<string, string>, extra: Record<string, string> = {}) =>
    server.app.inject({ url, remoteAddress: '127.0.0.1', headers: { ...headers, ...extra } });

  const publicHealth = await inject('/api/health', publicHeaders);
  assert.equal(publicHealth.statusCode, 200);
  assert.deepEqual(publicHealth.json(), { ok: true });
  assert.equal((await inject('/api/health', publicHeaders)).headers['strict-transport-security'] !== undefined, true);

  const lanHealth = await inject('/api/health', lanHeaders);
  assert.equal(lanHealth.statusCode, 200);
  assert.ok(lanHealth.json().version);
  assert.ok(lanHealth.json().time);

  const publicUnlock = await server.app.inject({
    method: 'POST', url: '/api/auth/tv-unlock', remoteAddress: '127.0.0.1',
    headers: {
      ...publicHeaders, cookie: admin.cookie, origin: 'https://public.example.test', 'content-type': 'application/json',
    },
    payload: { secret: '1234' },
  });
  assert.equal(publicUnlock.statusCode, 403);
  const lanUnlock = await server.app.inject({
    method: 'POST', url: '/api/auth/tv-unlock', remoteAddress: '127.0.0.1',
    headers: {
      ...lanHeaders, cookie: admin.cookie, origin: LAN_ORIGIN, 'content-type': 'application/json',
    },
    payload: { secret: '1234' },
  });
  assert.equal(lanUnlock.statusCode, 200, lanUnlock.body);
});

test('LAN HTTPS certificate validation rejects missing files, bad chains, wrong hosts, mismatched keys and expiry', { skip: !OPENSSL_AVAILABLE }, () => {
  const fixture = certificates();
  const dir = makeConfigDir();
  const certFile = path.join(dir, 'fullchain.pem');
  const keyFile = path.join(dir, 'privkey.pem');
  writePair(certFile, keyFile, fixture.leafA);
  const options = { trustedCAs: [fixture.rootPem] };

  const valid = validateLocalHttpsCertificate(certFile, keyFile, DOMAIN, options);
  assert.equal(valid.ok, true, valid.reason ?? '');
  assert.ok(valid.expiresAt);
  assert.ok(valid.fingerprint);

  const leafOnly = validateLocalHttpsCertificate(
    (() => { writeFileSync(path.join(dir, 'leaf-only.pem'), fixture.leafA.certPem); return path.join(dir, 'leaf-only.pem'); })(),
    keyFile,
    DOMAIN,
    options,
  );
  assert.equal(leafOnly.ok, false);
  assert.match(leafOnly.reason ?? '', /incomplete|intermediate/i);

  writePair(certFile, keyFile, fixture.wrongHost);
  const wrongHost = validateLocalHttpsCertificate(certFile, keyFile, DOMAIN, options);
  assert.equal(wrongHost.ok, false);
  assert.match(wrongHost.reason ?? '', /does not match/);

  writePair(certFile, keyFile, fixture.leafA);
  writeFileSync(keyFile, fixture.wrongHost.keyPem);
  const wrongKey = validateLocalHttpsCertificate(certFile, keyFile, DOMAIN, options);
  assert.equal(wrongKey.ok, false);
  assert.match(wrongKey.reason ?? '', /private key does not match/);

  writePair(certFile, keyFile, fixture.leafA);
  const expired = validateLocalHttpsCertificate(certFile, keyFile, DOMAIN, {
    ...options,
    now: new Date(Date.parse(valid.expiresAt!) + 60_000),
  });
  assert.equal(expired.ok, false);
  assert.match(expired.reason ?? '', /expired/);
  assert.equal(expired.expiresAt, valid.expiresAt);

  const untrusted = validateLocalHttpsCertificate(certFile, keyFile, DOMAIN, {
    trustedCAs: [fixture.unrelatedRootPem],
  });
  assert.equal(untrusted.ok, false);
  assert.match(untrusted.reason ?? '', /trusted root/);
  assert.equal(untrusted.expiresAt, valid.expiresAt);

  const missing = validateLocalHttpsCertificate(path.join(dir, 'missing.pem'), keyFile, DOMAIN, options);
  assert.equal(missing.ok, false);
  assert.match(missing.reason ?? '', /could not be read/);

  writeFileSync(path.join(dir, 'garbage.pem'), 'not a certificate');
  const garbage = validateLocalHttpsCertificate(path.join(dir, 'garbage.pem'), keyFile, DOMAIN, options);
  assert.equal(garbage.ok, false);
  assert.match(garbage.reason ?? '', /valid PEM certificate/);

  // The production system trust store is read and rejects the private test root
  // with a trust error, not an "could not be read" error.
  writePair(certFile, keyFile, fixture.leafA);
  const productionTrust = validateLocalHttpsCertificate(certFile, keyFile, DOMAIN);
  assert.equal(productionTrust.ok, false);
  assert.match(productionTrust.reason ?? '', /trusted root/);

  assert.deepEqual(systemTrustPems({ systemCertificates: () => ['PEM-ROOT'], platform: 'win32' }), ['PEM-ROOT']);
  assert.deepEqual(
    systemTrustPems({
      systemCertificates: () => { throw new Error('unavailable'); },
      platform: 'linux',
      readTextFile: (file) => file.endsWith('ca-certificates.crt') ? '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----' : '',
    }),
    ['-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----'],
  );
  assert.deepEqual(
    systemTrustPems({ systemCertificates: () => [], platform: 'win32', bundledRoots: ['BUNDLED-ROOT'] }),
    ['BUNDLED-ROOT'],
  );
  assert.deepEqual(systemTrustPems({ systemCertificates: () => ['bad', 1], platform: 'win32', bundledRoots: [] }), []);
});

test('LAN HTTPS startup failures leave Node and LAN HTTP working and report status', { skip: !OPENSSL_AVAILABLE }, async (t) => {
  const fixture = certificates();
  const dir = makeConfigDir();
  const appPort = await freePort();
  const localPort = await freePort();
  const config = loadConfig({
    dataDir: dir,
    databasePath: path.join(dir, 'test.db'),
    backupDir: path.join(dir, 'backups'),
    webDistPath: path.join(dir, 'web'),
    host: '127.0.0.1',
    port: appPort,
    logLevel: 'error',
    lanAccess: true,
    localHttpsDomain: DOMAIN,
    localHttpsPort: localPort,
    localHttpsCertFile: path.join(dir, 'missing-fullchain.pem'),
    localHttpsKeyFile: path.join(dir, 'missing-key.pem'),
  });
  const app = await buildApp({ config, databasePath: config.databasePath, serveStatic: false, logger: false });
  await app.listen({ host: '127.0.0.1', port: appPort });
  let local: LocalHttpsProcess | null = null;
  t.after(async () => {
    await local?.stop();
    await app.close();
  });
  const base = `http://127.0.0.1:${appPort}`;
  const setup = await fetch(`${base}/api/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      householdName: 'LAN HTTPS Family', timezone: 'America/Denver',
      adminName: 'Admin', password: 'correct-horse-battery', pin: '1234',
    }),
  });
  assert.equal(setup.status, 200, await setup.clone().text());
  const cookie = setup.headers.get('set-cookie')!.split(';')[0];

  const logs = captureLogger();
  local = await startLocalHttps(config, logs.logger, {
    trustedCAs: [fixture.rootPem], checkIntervalMs: 0,
  });
  assert.ok(local);
  assert.equal(local!.status().enabled, false);
  assert.match(local!.status().reason ?? '', /certificate file could not be read/);
  assert.ok(logs.warnings.some((line) => line.includes('LAN HTTPS')));

  assert.equal((await fetch(`${base}/api/health`)).status, 200);
  const lanHttp = await app.inject({
    url: '/api/health', remoteAddress: '192.168.1.60', headers: { host: `192.168.1.10:${appPort}` },
  });
  assert.equal(lanHttp.statusCode, 200, lanHttp.body);
  const view = await fetch(`${base}/api/installation`, { headers: { cookie } });
  assert.equal(view.status, 200);
  const body = await view.json() as { installation: { localHttps: { configured: boolean; enabled: boolean; reason: string } } };
  assert.equal(body.installation.localHttps.configured, true);
  assert.equal(body.installation.localHttps.enabled, false);
  assert.match(body.installation.localHttps.reason, /certificate file could not be read/);

  const validCert = path.join(dir, 'fullchain.pem');
  const validKey = path.join(dir, 'privkey.pem');
  writePair(validCert, validKey, fixture.leafA);
  const validCheck = validateLocalHttpsCertificate(validCert, validKey, DOMAIN, {
    trustedCAs: [fixture.rootPem],
  });
  assert.equal(validCheck.ok, true, validCheck.reason ?? '');
  await local!.stop();

  // Bad certificate material, missing Caddy, LAN access off and an expired leaf
  // all fail at startup while Node stays up and installation reports the reason.
  const badCases: Array<{
    name: string;
    pattern: RegExp;
    write: () => void;
    lanAccess?: boolean;
    options?: Partial<LocalHttpsOptions>;
  }> = [
    { name: 'wrong host', pattern: /does not match/, write: () => writePair(validCert, validKey, fixture.wrongHost) },
    {
      name: 'mismatched key',
      pattern: /private key does not match/,
      write: () => {
        writeFileSync(validCert, fixture.leafA.fullChainPem);
        writeFileSync(validKey, fixture.wrongHost.keyPem);
      },
    },
    { name: 'leaf-only chain', pattern: /incomplete/, write: () => writePair(validCert, validKey, fixture.leafA, false) },
    { name: 'missing Caddy', pattern: /Caddy/, write: () => writePair(validCert, validKey, fixture.leafA), options: { resolveBinary: () => null } },
    { name: 'LAN access off', pattern: /LAN access is off/, write: () => writePair(validCert, validKey, fixture.leafA), lanAccess: false },
    {
      name: 'expired leaf',
      pattern: /expired/,
      write: () => writePair(validCert, validKey, fixture.leafA),
      options: { now: () => new Date(Date.parse(validCheck.expiresAt!) + 60_000) },
    },
  ];
  for (const bad of badCases) {
    bad.write();
    config.lanAccess = bad.lanAccess ?? true;
    config.localHttpsPort = await freePort();
    config.localHttpsCertFile = validCert;
    config.localHttpsKeyFile = validKey;
    const proc = await startLocalHttps(config, logs.logger, {
      trustedCAs: [fixture.rootPem], checkIntervalMs: 0, ...bad.options,
    });
    assert.ok(proc, bad.name);
    assert.equal(proc!.status().enabled, false, bad.name);
    assert.match(proc!.status().reason ?? '', bad.pattern, bad.name);
    assert.equal((await fetch(`${base}/api/health`)).status, 200, bad.name);
    const lanHttpBad = await app.inject({
      url: '/api/health', remoteAddress: '192.168.1.60', headers: { host: `192.168.1.10:${appPort}` },
    });
    assert.equal(lanHttpBad.statusCode, 200, `${bad.name}: ${lanHttpBad.body}`);
    const badView = await fetch(`${base}/api/installation`, { headers: { cookie } });
    assert.equal(badView.status, 200, bad.name);
    const badBody = await badView.json() as { installation: { localHttps: { enabled: boolean; reason: string } } };
    assert.equal(badBody.installation.localHttps.enabled, false, bad.name);
    assert.match(badBody.installation.localHttps.reason, bad.pattern, bad.name);
    await proc!.stop();
  }
  config.lanAccess = true;
});

test('real LAN-only Caddy listener binds one TCP port, forwards LAN requests, reloads certificates and fails closed on invalid or expired files', { skip: !CADDY_AVAILABLE || !OPENSSL_AVAILABLE, timeout: 30_000 }, async (t) => {
  const fixture = certificates();
  const dir = makeConfigDir();
  const appPort = await freePort();
  const localPort = await freePort();
  const publicHttpPort = await freePort();
  const publicHttpsPort = await freePort();
  const certFile = path.join(dir, 'fullchain.pem');
  const keyFile = path.join(dir, 'privkey.pem');
  writePair(certFile, keyFile, fixture.leafA);
  const config = loadConfig({
    dataDir: dir,
    databasePath: path.join(dir, 'test.db'),
    backupDir: path.join(dir, 'backups'),
    webDistPath: path.join(dir, 'web'),
    host: '127.0.0.1',
    port: appPort,
    logLevel: 'error',
    lanAccess: true,
    trustProxy: false,
    publicUrl: `http://localhost:${appPort}`,
    httpsDomain: null,
    sharedHttpsDomain: null,
    httpPort: publicHttpPort,
    httpsPort: publicHttpsPort,
    localHttpsDomain: DOMAIN,
    localHttpsPort: localPort,
    localHttpsCertFile: certFile,
    localHttpsKeyFile: keyFile,
  });
  const app = await buildApp({ config, databasePath: config.databasePath, serveStatic: false, logger: false });
  await app.listen({ host: '127.0.0.1', port: appPort });
  const logs = captureLogger();
  let clock = new Date();
  let local: LocalHttpsProcess | null = null;
  t.after(async () => {
    await local?.stop();
    await app.close();
  });
  const base = `http://127.0.0.1:${appPort}`;
  const setup = await fetch(`${base}/api/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      householdName: 'Caddy LAN Family', timezone: 'America/Denver',
      adminName: 'Admin', password: 'correct-horse-battery', pin: '1234',
    }),
  });
  assert.equal(setup.status, 200, await setup.clone().text());
  const cookie = setup.headers.get('set-cookie')!.split(';')[0];

  local = await startLocalHttps(config, logs.logger, {
    trustedCAs: [fixture.rootPem],
    checkIntervalMs: 0,
    now: () => clock,
  });
  assert.ok(local);
  assert.equal(local!.status().enabled, true, local!.status().reason ?? logs.warnings.join('\n'));
  assert.equal(local!.status().url, `https://${DOMAIN}:${localPort}`);
  assert.equal(localHttpsStatus(config).enabled, true);

  const caddyfile = readFileSync(path.join(dir, 'caddy-local-https', 'Caddyfile'), 'utf8');
  assert.match(caddyfile, /\badmin off\b/);
  assert.match(caddyfile, /auto_https disable_redirects/);
  assert.match(caddyfile, /servers\s*\{[\s\S]*protocols h1 h2/);
  assert.match(caddyfile, new RegExp(`https://${DOMAIN.replace(/\./g, '\\.')}:${localPort} \\{`));
  assert.match(caddyfile, /bind "127\.0\.0\.1"/);
  assert.match(caddyfile, new RegExp(`tls "${certFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" "${keyFile.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`));
  assert.match(caddyfile, new RegExp(`reverse_proxy 127\\.0\\.0\\.1:${appPort}`));
  assert.match(caddyfile, /storage file_system ".*caddy-local-https\/storage"/);
  assert.doesNotMatch(caddyfile, /\n\s*redir\b/);
  assert.doesNotMatch(caddyfile, /http:\/\//);
  assert.doesNotMatch(caddyfile, new RegExp(`${publicHttpPort}|${publicHttpsPort}`));

  const httpsCall = (callPath: string, method = 'GET', headers: Record<string, string> = {}, payload?: object) =>
    new Promise<{ status: number; headers: IncomingHttpHeaders; body: string; cert: Buffer | null }>((resolve, reject) => {
      const encoded = payload === undefined ? undefined : JSON.stringify(payload);
      const req = httpsRequest({
        host: '127.0.0.1',
        port: localPort,
        path: callPath,
        method,
        servername: DOMAIN,
        rejectUnauthorized: false,
        headers: {
          host: `${DOMAIN}:${localPort}`,
          ...(encoded ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(encoded) } : {}),
          ...headers,
        },
      }, (response) => {
        const chunks: Buffer[] = [];
        const peer = (response.socket as TLSSocket).getPeerCertificate?.();
        const cert = peer?.raw ?? null;
        response.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        response.on('end', () => resolve({
          status: response.statusCode ?? 0,
          headers: response.headers,
          body: Buffer.concat(chunks).toString('utf8'),
          cert,
        }));
      });
      req.on('error', reject);
      req.end(encoded);
    });

  let health: Awaited<ReturnType<typeof httpsCall>> | null = null;
  for (let attempt = 0; attempt < 120 && !health; attempt += 1) {
    try {
      const response = await httpsCall('/api/health');
      if (response.status === 200) health = response;
    } catch {
      await delay(50);
    }
  }
  assert.ok(health, `LAN HTTPS listener did not become ready\n${logs.logs.join('\n')}\n${logs.errors.join('\n')}`);
  assert.ok(health!.headers['strict-transport-security'], 'HSTS is set on LAN HTTPS');
  assert.ok(JSON.parse(health!.body).version, 'LAN HTTPS keeps local health details');
  const leafA = new X509Certificate(fixture.leafA.certPem);
  assert.ok(health!.cert?.equals(leafA.raw), 'Caddy serves the validated leaf certificate');

  const connections = await httpsCall('/api/connections', 'GET', { cookie });
  assert.equal(connections.status, 200, connections.body);
  assert.equal(JSON.parse(connections.body).currentOrigin, `https://${DOMAIN}:${localPort}`);
  const installation = await httpsCall('/api/installation', 'GET', { cookie });
  assert.equal(installation.status, 200, installation.body);
  assert.equal(JSON.parse(installation.body).installation.localHttps.enabled, true);

  assert.equal(await tcpOpen(appPort), true);
  assert.equal(await tcpOpen(publicHttpPort), false, 'no HTTP redirect listener');
  assert.equal(await tcpOpen(publicHttpsPort), false, 'no public HTTPS fallback listener');
  assert.equal(await udpPortFree(localPort), true, 'no HTTP/3 UDP listener');

  const initialExpiry = local!.status().certificateExpiresAt;
  writePair(certFile, keyFile, fixture.leafB);
  const reloadResponse = await fetch(`${base}/api/installation/local-https/reload`, {
    method: 'POST', headers: { cookie },
  });
  assert.equal(reloadResponse.status, 200, await reloadResponse.clone().text());
  const reloadBody = await reloadResponse.json() as {
    ok: boolean;
    localHttps: { enabled: boolean; certificateExpiresAt: string | null };
    installation: { localHttps: { enabled: boolean } };
  };
  assert.equal(reloadBody.ok, true);
  assert.equal(reloadBody.localHttps.enabled, true);
  assert.equal(reloadBody.installation.localHttps.enabled, true);
  const reloaded = local!.status();
  assert.equal(reloaded.enabled, true, reloaded.reason ?? '');
  assert.equal(reloaded.reason, null);
  assert.notEqual(reloaded.certificateExpiresAt, initialExpiry);
  const remoteReload = await app.inject({
    method: 'POST', url: '/api/installation/local-https/reload', remoteAddress: '192.168.1.60',
    headers: { host: `192.168.1.10:${appPort}`, cookie },
  });
  assert.equal(remoteReload.statusCode, 403, 'Reload certificate stays localhost-only');
  let afterReload: Awaited<ReturnType<typeof httpsCall>> | null = null;
  for (let attempt = 0; attempt < 100 && !afterReload; attempt += 1) {
    try {
      const response = await httpsCall('/api/health');
      if (response.status === 200) afterReload = response;
    } catch {
      await delay(50);
    }
  }
  assert.ok(afterReload, 'LAN HTTPS restarted after a valid certificate replacement');
  const leafB = new X509Certificate(fixture.leafB.certPem);
  assert.ok(afterReload!.cert?.equals(leafB.raw), 'the new leaf certificate is served after reload');

  // A bad replacement is logged and ignored while the previous certificate is still valid.
  writePair(certFile, keyFile, fixture.wrongHost);
  const rejected = await local!.reload();
  assert.equal(rejected.enabled, true, rejected.reason ?? '');
  assert.match(rejected.reason ?? '', /previous certificate is still in use/i);
  assert.ok(logs.warnings.some((line) => line.includes('does not match') && line.includes('previous certificate is still in use')));
  const stillOld = await httpsCall('/api/health');
  assert.equal(stillOld.status, 200);
  assert.ok(stillOld.cert?.equals(leafB.raw), 'invalid replacement does not replace the served certificate');

  writePair(certFile, keyFile, fixture.leafB);
  const restored = await local!.reload();
  assert.equal(restored.enabled, true);
  assert.equal(restored.reason, null);

  // Once the loaded certificate expires, the next check stops only the LAN child.
  clock = new Date(Date.parse(restored.certificateExpiresAt!) + 60_000);
  const expired = await local!.reload();
  assert.equal(expired.enabled, false);
  assert.match(expired.reason ?? '', /expired/);
  assert.equal(expired.certificateExpiresAt, restored.certificateExpiresAt);
  for (let attempt = 0; attempt < 60 && await tcpOpen(localPort); attempt += 1) await delay(50);
  assert.equal(await tcpOpen(localPort), false, 'expired LAN HTTPS listener is stopped');
  const stillHttp = await fetch(`${base}/api/health`);
  assert.equal(stillHttp.status, 200, 'Node and LAN HTTP stay up when LAN HTTPS expires');
});

test('periodic LAN HTTPS check reloads only the LAN child while a public Caddy child keeps running', { skip: !CADDY_AVAILABLE || !OPENSSL_AVAILABLE, timeout: 30_000 }, async (t) => {
  const fixture = certificates();
  const dir = makeConfigDir();
  const appPort = await freePort();
  const localPort = await freePort();
  const publicHttpPort = await freePort();
  const publicHttpsPort = await freePort();
  const certFile = path.join(dir, 'fullchain.pem');
  const keyFile = path.join(dir, 'privkey.pem');
  writePair(certFile, keyFile, fixture.leafA);
  const config = loadConfig({
    dataDir: dir,
    databasePath: path.join(dir, 'test.db'),
    backupDir: path.join(dir, 'backups'),
    webDistPath: path.join(dir, 'web'),
    host: '127.0.0.1',
    port: appPort,
    logLevel: 'error',
    lanAccess: true,
    trustProxy: false,
    publicUrl: `http://localhost:${appPort}`,
    httpsDomain: null,
    sharedHttpsDomain: null,
    httpPort: publicHttpPort,
    httpsPort: publicHttpsPort,
    localHttpsDomain: DOMAIN,
    localHttpsPort: localPort,
    localHttpsCertFile: certFile,
    localHttpsKeyFile: keyFile,
  });
  const app = await buildApp({ config, databasePath: config.databasePath, serveStatic: false, logger: false });
  await app.listen({ host: '127.0.0.1', port: appPort });
  const logs = captureLogger();
  let publicCaddy: CaddyProcess | null = null;
  let local: LocalHttpsProcess | null = null;
  t.after(async () => {
    await local?.stop();
    await publicCaddy?.stop();
    await app.close();
  });
  const base = `http://127.0.0.1:${appPort}`;
  const publicConfig = {
    ...config,
    httpsDomain: 'public.example.test',
    publicUrl: 'https://public.example.test',
    httpsPort: publicHttpsPort,
    httpPort: publicHttpPort,
  };
  publicCaddy = await startCaddy(publicConfig, logs.logger);
  assert.ok(publicCaddy, 'public Caddy child started');
  let publicReady = false;
  for (let attempt = 0; attempt < 100 && !publicReady; attempt += 1) {
    publicReady = await tcpOpen(publicHttpPort);
    if (!publicReady) await delay(50);
  }
  assert.ok(publicReady, 'public Caddy listens on its HTTP port');
  const publicCaddyfile = readFileSync(publicCaddy!.configPath, 'utf8');

  const httpsCall = (callPath: string) => new Promise<{ status: number; cert: Buffer | null }>((resolve, reject) => {
    const req = httpsRequest({
      host: '127.0.0.1', port: localPort, path: callPath, method: 'GET',
      servername: DOMAIN, rejectUnauthorized: false,
      headers: { host: `${DOMAIN}:${localPort}` },
    }, (response) => {
      const chunks: Buffer[] = [];
      const peer = (response.socket as TLSSocket).getPeerCertificate?.();
      response.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, cert: peer?.raw ?? null }));
    });
    req.on('error', reject);
    req.end();
  });
  local = await startLocalHttps(config, logs.logger, { trustedCAs: [fixture.rootPem], checkIntervalMs: 80 });
  assert.ok(local);
  assert.equal(local!.status().enabled, true, local!.status().reason ?? '');
  let health: Awaited<ReturnType<typeof httpsCall>> | null = null;
  for (let attempt = 0; attempt < 100 && !health; attempt += 1) {
    try {
      const response = await httpsCall('/api/health');
      if (response.status === 200) health = response;
    } catch {
      await delay(50);
    }
  }
  assert.ok(health, 'LAN HTTPS becomes ready');
  assert.ok(health!.cert?.equals(new X509Certificate(fixture.leafA.certPem).raw));

  const expectedExpiry = new X509Certificate(fixture.leafB.certPem).validToDate.toISOString();
  writePair(certFile, keyFile, fixture.leafB);
  let reloaded = false;
  for (let attempt = 0; attempt < 120 && !reloaded; attempt += 1) {
    const status = local!.status();
    reloaded = status.enabled && status.certificateExpiresAt === expectedExpiry;
    if (!reloaded) await delay(100);
  }
  assert.ok(reloaded, `periodic check reloaded the certificate\n${logs.warnings.join('\n')}`);
  let servedNew = false;
  for (let attempt = 0; attempt < 80 && !servedNew; attempt += 1) {
    try {
      const response = await httpsCall('/api/health');
      servedNew = response.status === 200 && Boolean(response.cert?.equals(new X509Certificate(fixture.leafB.certPem).raw));
    } catch {
      /* the LAN child is restarting */
    }
    if (!servedNew) await delay(50);
  }
  assert.ok(servedNew, 'the reloaded LAN child serves the new certificate');
  assert.equal((await fetch(`${base}/api/health`)).status, 200, 'Node was not restarted');
  assert.equal(await tcpOpen(publicHttpPort), true, 'public Caddy is still listening');
  assert.equal(readFileSync(publicCaddy!.configPath, 'utf8'), publicCaddyfile, 'public Caddy configuration was not rewritten');
});
