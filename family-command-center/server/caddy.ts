import { readSharedSites, safeSharedSites, type SharedSite } from './shared-sites.js';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, createPrivateKey, X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import * as tls from 'node:tls';
import os from 'node:os';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import { localHttpsOrigin, type AppConfig } from './config.js';

export interface CaddyProcess {
  configPath: string;
  stop(): Promise<void>;
}

export interface CaddyStatus {
  enabled: boolean;
  publicUrl: string | null;
  lanUrl: string | null;
  localUrl: string;
  domain: string | null;
}

export interface LocalHttpsStatus {
  configured: boolean;
  enabled: boolean;
  running: boolean;
  url: string | null;
  domain: string | null;
  port: number;
  certFile: string | null;
  keyFile: string | null;
  certificateExpiresAt: string | null;
  reason: string | null;
}

export interface LocalHttpsCertificateCheck {
  ok: boolean;
  reason: string | null;
  expiresAt: string | null;
  fingerprint: string | null;
}

export interface LocalHttpsProcess {
  status(): LocalHttpsStatus;
  reload(): Promise<LocalHttpsStatus>;
  stop(): Promise<void>;
}

export interface LocalHttpsOptions {
  /** Test seam: trust anchors that replace the system trust store. */
  trustedCAs?: string[];
  /** Test seam: clock used for certificate validity checks. */
  now?: () => Date;
  /** Certificate replacement check interval. Zero disables the timer. */
  checkIntervalMs?: number;
  /** Test seam: override Caddy binary discovery. */
  resolveBinary?: (config: AppConfig) => string | null;
}

const localHttpsStatuses = new Map<string, LocalHttpsStatus>();
const localHttpsControllers = new Map<string, LocalHttpsProcess>();

function localHttpsStatusKey(config: AppConfig): string {
  return [
    config.dataDir,
    config.localHttpsDomain ?? '',
    config.localHttpsPort ?? 9443,
    config.localHttpsCertFile ?? '',
    config.localHttpsKeyFile ?? '',
    config.lanAccess === false ? 'off' : 'on',
  ].join('\0');
}

export type CaddySource = 'configured' | 'bundled' | 'system';

export interface CaddyCandidate {
  path: string;
  source: CaddySource;
  version: string;
}

export interface CaddyInspection {
  available: boolean;
  path: string | null;
  source: CaddySource | null;
  version: string | null;
  candidates: CaddyCandidate[];
}

function caddyRoot(): string {
  return process.env.FCC_ROOT ? path.resolve(process.env.FCC_ROOT) : process.cwd();
}

function caddyVersion(binary: string): string | null {
  const probe = spawnSync(binary, ['version'], { encoding: 'utf8', timeout: 5000 });
  if (probe.error || probe.status !== 0) return null;
  const first = `${probe.stdout || ''} ${probe.stderr || ''}`.trim().split(/\r?\n/)[0] ?? '';
  return first || 'Caddy';
}

function caddyCandidate(binary: string, source: CaddySource): CaddyCandidate | null {
  const absolute = path.resolve(binary);
  if (!existsSync(absolute)) return null;
  let canonical = absolute;
  try {
    canonical = realpathSync(absolute);
  } catch {
    /* A broken symlink is still useful to show if it can run. */
  }
  const version = caddyVersion(canonical);
  return version ? { path: canonical, source, version } : null;
}

function systemCaddyPaths(): string[] {
  const executable = process.platform === 'win32' ? 'caddy.exe' : 'caddy';
  const common = process.platform === 'win32'
    ? [
        'C:\\Program Files\\Caddy\\caddy.exe',
        'C:\\ProgramData\\chocolatey\\bin\\caddy.exe',
        path.join(os.homedir(), 'scoop', 'shims', 'caddy.exe'),
      ]
    : [
        '/usr/bin/caddy',
        '/usr/local/bin/caddy',
        '/opt/homebrew/bin/caddy',
        '/snap/bin/caddy',
        path.join(os.homedir(), 'bin', 'caddy'),
      ];
  const fromPath = (process.env.PATH ?? '')
    .split(path.delimiter)
    .map((directory) => directory.trim().replace(/^"|"$/g, ''))
    .filter(Boolean)
    .map((directory) => path.join(directory, executable));
  return [...common, ...fromPath];
}

/**
 * Finds a working Caddy in this order: the path saved in Server setup, the
 * copy bundled with the app, then a system installation on PATH. The UI uses
 * the full list so someone who already has Caddy can select it instead of
 * following command-line documentation.
 */
export function findCaddyCandidates(config: AppConfig): CaddyCandidate[] {
  const root = caddyRoot();
  const executable = process.platform === 'win32' ? 'caddy.exe' : 'caddy';
  const bundledName = process.platform === 'darwin' ? `caddy-${process.arch}` : executable;
  const found: CaddyCandidate[] = [];
  const seen = new Set<string>();
  const add = (candidate: CaddyCandidate | null) => {
    if (!candidate || seen.has(candidate.path)) return;
    seen.add(candidate.path);
    found.push(candidate);
  };

  if (config.caddyBinary) add(caddyCandidate(path.resolve(root, config.caddyBinary), 'configured'));
  for (const bundled of [path.join(root, 'caddy', bundledName), path.join(root, 'caddy', executable)]) {
    add(caddyCandidate(bundled, 'bundled'));
  }
  for (const system of systemCaddyPaths()) add(caddyCandidate(system, 'system'));
  return found;
}

export function inspectCaddy(config: AppConfig): CaddyInspection {
  const candidates = findCaddyCandidates(config);
  const selected = candidates[0] ?? null;
  return {
    available: Boolean(selected),
    path: selected?.path ?? null,
    source: selected?.source ?? null,
    version: selected?.version ?? null,
    candidates,
  };
}

export function resolveCaddyBinary(config: AppConfig): string | null {
  return inspectCaddy(config).path;
}

function caddyString(value: string): string {
  return `"${value.replace(/\\/g, '/').replace(/"/g, '\\"')}"`;
}

/**
 * An ACME contact email. It is written into the Caddyfile and the generated
 * https.env file, which launchers read as shell text, so only simple address
 * characters are accepted: no line breaks, spaces, quotes or shell symbols.
 */
const HTTPS_EMAIL = /^[A-Za-z0-9_%+.-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

export function isValidHttpsEmail(value: string): boolean {
  return value.length <= 254 && HTTPS_EMAIL.test(value);
}

export function writeCaddyfile(config: AppConfig, proposed?: SharedSite[]): string {
  if (!config.httpsDomain) throw new Error('HTTPS was requested without a domain');
  const dir = path.join(config.dataDir, 'caddy');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, proposed ? 'Caddyfile.shared-check' : 'Caddyfile');
  const storage = path.join(dir, 'storage');
  const lines = [
    '{',
    '\tadmin off',
    '\tskip_install_trust',
    `\thttp_port ${config.httpPort}`,
    `\thttps_port ${config.httpsPort}`,
    `\tstorage file_system ${caddyString(storage)}`,
  ];
  if (config.httpsEmail) {
    if (!isValidHttpsEmail(config.httpsEmail)) throw new Error('The HTTPS email address is not valid');
    lines.push(`\temail ${caddyString(config.httpsEmail)}`);
  }
  lines.push(
    '}',
    '',
    `${config.httpsDomain} {`,
    '\tencode zstd gzip',
    `\treverse_proxy 127.0.0.1:${config.port}`,
    '}',
    '',
  );
  const sites = safeSharedSites(config, proposed ?? readSharedSites(config));
  for (const site of sites) {
    lines.push(`${site.hostname} {`);
    if (site.kind === 'carribrary') {
      lines.push(`\treverse_proxy 127.0.0.1:${site.port} {`,
        '\t\theader_up X-Shared-Https-Guest carribrary', '\t}');
    } else {
      lines.push(`\treverse_proxy 127.0.0.1:${site.port}`);
    }
    lines.push('}', `http://${site.hostname} {`, `\tredir https://${site.hostname}{uri} 308`, '}', '');
  }
  writeFileSync(file, lines.join('\n'));
  return file;
}

async function spawnCaddyChild(
  binary: string,
  configPath: string,
  logger: FastifyBaseLogger,
  logPrefix: string,
  onUnexpectedExit?: (reason: string) => void,
): Promise<CaddyProcess> {
  const child = spawn(binary, ['run', '--config', configPath, '--adapter', 'caddyfile'], {
    cwd: process.env.FCC_ROOT ? path.resolve(process.env.FCC_ROOT) : process.cwd(),
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stopping = false;
  let notified = false;
  const notify = (reason: string) => {
    if (notified) return;
    notified = true;
    onUnexpectedExit?.(reason);
  };
  if (child.stdout) child.stdout.setEncoding('utf8');
  if (child.stderr) child.stderr.setEncoding('utf8');
  const relay = (stream: NodeJS.ReadableStream) => {
    let buffered = '';
    stream.on('data', (chunk: string) => {
      buffered += chunk;
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim()) logger.info(`${logPrefix}${line.trim()}`);
      }
    });
  };
  if (child.stdout) relay(child.stdout);
  if (child.stderr) relay(child.stderr);

  child.once('error', (error) => {
    if (!stopping) {
      logger.error(`${logPrefix}${error.message}`);
      notify(error.message);
    }
  });
  child.once('exit', (code, signal) => {
    if (!stopping) {
      const reason = `Caddy stopped unexpectedly (${signal ?? `exit ${code ?? 'unknown'}`})`;
      logger.error(`${logPrefix}${reason}`);
      notify(reason);
    }
  });

  // Give Caddy a moment to fail immediately (a bad port, for example) instead
  // of reporting a working server while nothing is listening on HTTPS.
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => {
      clearTimeout(timer);
      reject(error);
    };
    const timer = setTimeout(() => {
      child.off('error', onError);
      resolve();
    }, 350);
    child.once('error', onError);
  });
  if (child.exitCode !== null) {
    throw new Error(`Caddy exited during startup with code ${child.exitCode}. Check the server log for the address or port problem.`);
  }

  return {
    configPath,
    async stop() {
      if (stopping) return;
      stopping = true;
      if (child.exitCode !== null) return;
      child.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 5_000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
    },
  };
}

/**
 * Starts Caddy as a child of the household server. Caddy owns the public-facing
 * ports and obtains/renews the certificate; Fastify stays on loopback behind it.
 */
export async function startCaddy(config: AppConfig, logger: FastifyBaseLogger): Promise<CaddyProcess | null> {
  if (!config.httpsDomain) return null;

  const binary = resolveCaddyBinary(config);
  if (!binary) {
    throw new Error(
      'HTTPS is configured, but Caddy was not found. Choose an existing Caddy in Settings → Server setup, or reinstall the packaged app.',
    );
  }

  const configPath = writeCaddyfile(config);
  const checked = spawnSync(binary, ['validate', '--config', configPath, '--adapter', 'caddyfile'], {
    encoding: 'utf8',
    timeout: 15_000,
  });
  if (checked.error) throw new Error(`Caddy could not be started: ${checked.error.message}`);
  if (checked.status !== 0) {
    const detail = (checked.stderr || checked.stdout || '').trim().split('\n').slice(-4).join(' ');
    throw new Error(`Caddy rejected its configuration${detail ? `: ${detail}` : ''}`);
  }

  return spawnCaddyChild(binary, configPath, logger, 'caddy: ');
}

export function caddyStatus(config: AppConfig): CaddyStatus {
  if (!config.httpsDomain) {
    return {
      enabled: false,
      publicUrl: null,
      lanUrl: null,
      localUrl: `http://localhost:${config.port}`,
      domain: null,
    };
  }
  return {
    enabled: true,
    publicUrl: config.publicUrl,
    lanUrl: `https://${config.httpsDomain}:${config.httpsPort}`,
    localUrl: `http://localhost:${config.port}`,
    domain: config.httpsDomain,
  };
}

/**
 * Builds the dedicated LAN HTTPS Caddyfile. This child never redirects HTTP,
 * never runs ACME, never binds HTTP/3 UDP, and uses its own storage folder.
 */
export function writeLocalHttpsCaddyfile(config: AppConfig): string {
  const origin = localHttpsOrigin(config);
  if (!origin || !config.localHttpsCertFile || !config.localHttpsKeyFile) {
    throw new Error('LAN HTTPS is not configured');
  }
  const dir = path.join(config.dataDir, 'caddy-local-https');
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'Caddyfile');
  const storage = path.join(dir, 'storage');
  const bindHost = config.host === 'localhost' ? '127.0.0.1' : config.host;
  const lines = [
    '{',
    '\tadmin off',
    '\tauto_https disable_redirects',
    '\tservers {',
    '\t\tprotocols h1 h2',
    '\t}',
    `\tstorage file_system ${caddyString(storage)}`,
    '}',
    '',
    `${origin} {`,
    `\tbind ${caddyString(bindHost)}`,
    `\ttls ${caddyString(config.localHttpsCertFile)} ${caddyString(config.localHttpsKeyFile)}`,
    `\treverse_proxy 127.0.0.1:${config.port}`,
    '}',
    '',
  ];
  writeFileSync(file, lines.join('\n'));
  return file;
}

function parsePemCertificates(pem: string): X509Certificate[] {
  const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g) ?? [];
  return blocks.map((block) => new X509Certificate(block));
}

let systemRootCache: X509Certificate[] | null = null;

export interface SystemTrustSources {
  /** Test seam: replacement for tls.getCACertificates('system'). */
  systemCertificates?: () => unknown;
  /** Test seam: platform used for bundle paths. */
  platform?: NodeJS.Platform;
  /** Test seam: reader for common Unix CA bundle files. */
  readTextFile?: (file: string) => string;
  /** Test seam: replacement for tls.rootCertificates. */
  bundledRoots?: unknown;
}

export function systemTrustPems(sources: SystemTrustSources = {}): string[] {
  const systemCertificates = sources.systemCertificates ?? (() => {
    const api = (tls as unknown as { getCACertificates?: (type: string) => unknown }).getCACertificates;
    return typeof api === 'function' ? api('system') : undefined;
  });
  try {
    const list = systemCertificates();
    if (Array.isArray(list) && list.length > 0 && list.every((item) => typeof item === 'string')) {
      return list as string[];
    }
  } catch {
    /* Fall back to common system bundle paths below. */
  }
  const platform = sources.platform ?? process.platform;
  if (platform !== 'win32') {
    const readText = sources.readTextFile ?? ((file: string) => readFileSync(file, 'utf8'));
    for (const file of [
      '/etc/ssl/certs/ca-certificates.crt',
      '/etc/pki/tls/certs/ca-bundle.crt',
      '/etc/ssl/cert.pem',
      '/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem',
    ]) {
      try {
        const data = readText(file);
        if (data.includes('-----BEGIN CERTIFICATE-----')) return [data];
      } catch {
        /* try the next common trust store */
      }
    }
  }
  // Node versions without getCACertificates() still ship the Mozilla bundle.
  // It is a safe fallback for Windows, where no PEM bundle path is standard.
  const bundled = sources.bundledRoots ?? (tls as unknown as { rootCertificates?: unknown }).rootCertificates;
  if (Array.isArray(bundled) && bundled.length > 0 && bundled.every((item) => typeof item === 'string')) {
    return bundled as string[];
  }
  return [];
}

function trustedRootCertificates(override?: string[]): X509Certificate[] {
  if (override !== undefined) {
    const roots: X509Certificate[] = [];
    for (const pem of override) {
      try {
        roots.push(...parsePemCertificates(pem));
      } catch {
        /* ignore an unreadable test root */
      }
    }
    return roots;
  }
  if (systemRootCache) return systemRootCache;
  const roots: X509Certificate[] = [];
  for (const pem of systemTrustPems()) {
    try {
      roots.push(...parsePemCertificates(pem));
    } catch {
      /* skip malformed entries in the system store */
    }
  }
  systemRootCache = roots;
  return roots;
}

/**
 * Validates the owner-supplied full chain and key before LAN HTTPS uses them.
 * The leaf must match the host name and key, every presented certificate must
 * be current, the chain must include its issuer and lead to a system-trusted
 * root. A leaf-only chain is rejected.
 */
export function validateLocalHttpsCertificate(
  certFile: string,
  keyFile: string,
  domain: string,
  options: { now?: Date; trustedCAs?: string[] } = {},
): LocalHttpsCertificateCheck {
  let knownExpiry: string | null = null;
  const fail = (reason: string): LocalHttpsCertificateCheck => ({
    ok: false,
    reason,
    expiresAt: knownExpiry,
    fingerprint: null,
  });
  let certPem: string;
  let keyPem: string;
  try {
    certPem = readFileSync(certFile, 'utf8');
  } catch (error) {
    return fail(`The LAN HTTPS certificate file could not be read: ${(error as Error).message}`);
  }
  try {
    keyPem = readFileSync(keyFile, 'utf8');
  } catch (error) {
    return fail(`The LAN HTTPS key file could not be read: ${(error as Error).message}`);
  }
  let certificates: X509Certificate[];
  try {
    certificates = parsePemCertificates(certPem);
  } catch {
    return fail('The LAN HTTPS certificate file does not contain a valid PEM certificate.');
  }
  if (certificates.length === 0) {
    return fail('The LAN HTTPS certificate file does not contain a valid PEM certificate.');
  }
  let privateKey;
  try {
    privateKey = createPrivateKey(keyPem);
  } catch {
    return fail('The LAN HTTPS key file does not contain a valid PEM private key.');
  }
  if (certificates.length < 2) {
    return fail('The LAN HTTPS certificate chain is incomplete. Use the full chain with the intermediate certificate.');
  }
  const leaf = certificates[0];
  knownExpiry = leaf.validToDate.toISOString();
  const now = options.now ?? new Date();
  const nowMs = now.getTime();
  try {
    if (!leaf.checkHost(domain)) return fail(`The LAN HTTPS certificate does not match ${domain}.`);
  } catch {
    return fail(`The LAN HTTPS certificate does not match ${domain}.`);
  }
  if (nowMs < leaf.validFromDate.getTime()) return fail('The LAN HTTPS certificate is not valid yet.');
  if (nowMs >= leaf.validToDate.getTime()) return fail('The LAN HTTPS certificate has expired.');
  for (let index = 1; index < certificates.length; index += 1) {
    const issuer = certificates[index];
    if (!issuer.ca) return fail('The LAN HTTPS certificate chain contains a certificate that is not a CA.');
    if (nowMs < issuer.validFromDate.getTime()) {
      return fail('The LAN HTTPS certificate chain contains a certificate that is not valid yet.');
    }
    if (nowMs >= issuer.validToDate.getTime()) {
      return fail('The LAN HTTPS certificate chain contains an expired certificate.');
    }
  }
  try {
    if (!leaf.checkPrivateKey(privateKey)) {
      return fail('The LAN HTTPS private key does not match the certificate.');
    }
  } catch {
    return fail('The LAN HTTPS private key does not match the certificate.');
  }
  for (let index = 0; index < certificates.length - 1; index += 1) {
    const child = certificates[index];
    const issuer = certificates[index + 1];
    let valid = false;
    try {
      valid = child.checkIssued(issuer) && child.verify(issuer.publicKey);
    } catch {
      valid = false;
    }
    if (!valid) return fail('The LAN HTTPS certificate chain is incomplete or out of order.');
  }
  const roots = trustedRootCertificates(options.trustedCAs);
  if (roots.length === 0) return fail('The system trust store could not be read.');
  const last = certificates[certificates.length - 1];
  const anchored = roots.some((root) => {
    try {
      if (!root.ca) return false;
      if (nowMs < root.validFromDate.getTime() || nowMs >= root.validToDate.getTime()) return false;
      if (root.raw.equals(last.raw)) return true;
      return last.checkIssued(root) && last.verify(root.publicKey);
    } catch {
      return false;
    }
  });
  if (!anchored) {
    return fail('The LAN HTTPS certificate chain does not lead to a trusted root certificate.');
  }
  const fingerprint = createHash('sha256').update(certPem).update('\0').update(keyPem).digest('hex');
  return { ok: true, reason: null, expiresAt: leaf.validToDate.toISOString(), fingerprint };
}

function defaultLocalHttpsStatus(config: AppConfig): LocalHttpsStatus {
  const base: LocalHttpsStatus = {
    configured: Boolean(config.localHttpsDomain),
    enabled: false,
    running: false,
    url: localHttpsOrigin(config),
    domain: config.localHttpsDomain ?? null,
    port: config.localHttpsPort ?? 9443,
    certFile: config.localHttpsCertFile ?? null,
    keyFile: config.localHttpsKeyFile ?? null,
    certificateExpiresAt: null,
    reason: null,
  };
  if (!base.configured) return { ...base, reason: 'LAN HTTPS is not configured.' };
  if (!base.certFile || !base.keyFile) return { ...base, reason: 'LAN HTTPS needs a certificate file and a key file.' };
  if (config.lanAccess === false) return { ...base, reason: 'LAN access is off.' };
  return { ...base, reason: 'The LAN HTTPS listener has not started.' };
}

export function localHttpsStatus(config: AppConfig, caddyAvailable?: boolean): LocalHttpsStatus {
  const status = localHttpsStatuses.get(localHttpsStatusKey(config));
  if (status) return status;
  const base = defaultLocalHttpsStatus(config);
  const caddyReady = caddyAvailable ?? inspectCaddy(config).available;
  if (base.configured && base.certFile && base.keyFile && config.lanAccess !== false && !caddyReady) {
    return { ...base, reason: 'LAN HTTPS needs a working Caddy program.' };
  }
  return base;
}

/** Reload the certificate files for the running LAN HTTPS controller, if present. */
export async function reloadLocalHttps(config: AppConfig): Promise<LocalHttpsStatus | null> {
  const controller = localHttpsControllers.get(localHttpsStatusKey(config));
  if (!controller) return null;
  return controller.reload();
}

/**
 * Runs the separate LAN-only Caddy listener. Certificate or Caddy failures keep
 * only LAN HTTPS off; they never throw into server startup. The returned
 * process revalidates files on an interval and on reload().
 */
export async function startLocalHttps(
  config: AppConfig,
  logger: FastifyBaseLogger,
  options: LocalHttpsOptions = {},
): Promise<LocalHttpsProcess | null> {
  if (!config.localHttpsDomain) return null;
  // Keep the settings this controller started with. A saved config edit is
  // applied by a server restart, so the interval reload checks certificate
  // contents at these paths without switching host, port or trusted origin.
  const settingsConfig: AppConfig = {
    ...config,
    localHttpsDomain: config.localHttpsDomain,
    localHttpsPort: config.localHttpsPort ?? 9443,
    localHttpsCertFile: config.localHttpsCertFile,
    localHttpsKeyFile: config.localHttpsKeyFile,
    lanAccess: config.lanAccess !== false,
  };
  const controllerKey = localHttpsStatusKey(settingsConfig);

  const makeStatus = (overrides: Partial<LocalHttpsStatus>): LocalHttpsStatus => {
    const status: LocalHttpsStatus = {
      configured: Boolean(settingsConfig.localHttpsDomain),
      enabled: false,
      running: false,
      url: localHttpsOrigin(settingsConfig),
      domain: settingsConfig.localHttpsDomain,
      port: settingsConfig.localHttpsPort,
      certFile: settingsConfig.localHttpsCertFile,
      keyFile: settingsConfig.localHttpsKeyFile,
      certificateExpiresAt: null,
      reason: null,
      ...overrides,
    };
    localHttpsStatuses.set(controllerKey, status);
    return status;
  };
  const now = () => options.now?.() ?? new Date();
  let active: CaddyProcess | null = null;
  let activeFingerprint: string | null = null;
  let lastValid: { expiresAt: string; expiresAtMs: number } | null = null;
  let generation = 0;
  let stopping = false;
  let interval: NodeJS.Timeout | null = null;
  let expiryTimer: NodeJS.Timeout | null = null;
  let lastLoggedIssue = '';
  let chain: Promise<LocalHttpsStatus> = Promise.resolve(makeStatus({ reason: 'The LAN HTTPS listener has not started.' }));

  const logIssue = (message: string) => {
    if (lastLoggedIssue === message) return;
    lastLoggedIssue = message;
    logger.warn(`LAN HTTPS: ${message}`);
  };
  const clearExpiry = () => {
    if (expiryTimer) {
      clearTimeout(expiryTimer);
      expiryTimer = null;
    }
  };
  const scheduleExpiry = () => {
    clearExpiry();
    if (!lastValid || stopping) return;
    const delay = Math.min(Math.max(0, lastValid.expiresAtMs - Date.now()) + 1000, 2_147_000_000);
    expiryTimer = setTimeout(() => {
      expiryTimer = null;
      void reload();
    }, delay);
    expiryTimer.unref?.();
  };
  const stopActive = async () => {
    const current = active;
    active = null;
    activeFingerprint = null;
    generation += 1;
    clearExpiry();
    if (current) {
      try {
        await current.stop();
      } catch (error) {
        logger.warn(`LAN HTTPS: The LAN Caddy child did not stop cleanly: ${(error as Error).message}`);
      }
    }
  };

  const doReload = async (): Promise<LocalHttpsStatus> => {
    let knownExpiresAt: string | null = null;
    try {
      if (stopping) return makeStatus({ reason: 'The LAN HTTPS listener is stopped.' });
      const domain = settingsConfig.localHttpsDomain;
      if (!domain) {
        await stopActive();
        lastValid = null;
        const reason = 'LAN HTTPS is not configured.';
        logIssue(reason);
        return makeStatus({ reason });
      }
      const certFile = settingsConfig.localHttpsCertFile;
      const keyFile = settingsConfig.localHttpsKeyFile;
      if (!certFile || !keyFile) {
        await stopActive();
        lastValid = null;
        const reason = 'LAN HTTPS needs a certificate file and a key file.';
        logIssue(reason);
        return makeStatus({ reason });
      }
      if (settingsConfig.lanAccess === false) {
        await stopActive();
        lastValid = null;
        const reason = 'LAN access is off.';
        logIssue(reason);
        return makeStatus({ reason });
      }
      const checked = validateLocalHttpsCertificate(certFile, keyFile, domain, {
        now: now(),
        trustedCAs: options.trustedCAs,
      });
      knownExpiresAt = checked.expiresAt;
      if (!checked.ok || !checked.expiresAt || !checked.fingerprint) {
        const reason = checked.reason ?? 'The LAN HTTPS certificate is not valid.';
        if (active && lastValid && lastValid.expiresAtMs > now().getTime()) {
          scheduleExpiry();
          const warning = `${reason} The previous certificate is still in use.`;
          logIssue(warning);
          return makeStatus({
            enabled: true,
            running: true,
            certificateExpiresAt: lastValid.expiresAt,
            reason: warning,
          });
        }
        await stopActive();
        lastValid = null;
        logIssue(reason);
        return makeStatus({ reason, certificateExpiresAt: checked.expiresAt });
      }
      const resolveBinary = options.resolveBinary ?? resolveCaddyBinary;
      const binary = resolveBinary(settingsConfig);
      if (!binary) {
        await stopActive();
        lastValid = null;
        const reason = 'LAN HTTPS needs a working Caddy program.';
        logIssue(reason);
        return makeStatus({ reason, certificateExpiresAt: knownExpiresAt });
      }
      if (active && activeFingerprint === checked.fingerprint && lastValid && lastValid.expiresAt === checked.expiresAt) {
        scheduleExpiry();
        lastLoggedIssue = '';
        return makeStatus({
          enabled: true,
          running: true,
          certificateExpiresAt: checked.expiresAt,
          reason: null,
        });
      }
      const configPath = writeLocalHttpsCaddyfile(settingsConfig);
      const validated = spawnSync(binary, ['validate', '--config', configPath, '--adapter', 'caddyfile'], {
        encoding: 'utf8',
        timeout: 15_000,
      });
      if (validated.error) throw new Error(`Caddy could not be validated: ${validated.error.message}`);
      if (validated.status !== 0) {
        const detail = (validated.stderr || validated.stdout || '').trim().split('\n').slice(-4).join(' ');
        throw new Error(`Caddy rejected the LAN HTTPS configuration${detail ? `: ${detail}` : ''}`);
      }
      await stopActive();
      lastValid = { expiresAt: checked.expiresAt, expiresAtMs: Date.parse(checked.expiresAt) };
      const myGeneration = ++generation;
      const child = await spawnCaddyChild(binary, configPath, logger, 'lan-https-caddy: ', (reason) => {
        if (stopping || myGeneration !== generation) return;
        active = null;
        activeFingerprint = null;
        clearExpiry();
        const message = `The LAN HTTPS listener stopped: ${reason}`;
        logIssue(message);
        makeStatus({ reason: message, certificateExpiresAt: checked.expiresAt });
      });
      if (stopping || myGeneration !== generation) {
        await child.stop();
        return makeStatus({ reason: 'The LAN HTTPS listener is stopped.' });
      }
      active = child;
      activeFingerprint = checked.fingerprint;
      lastLoggedIssue = '';
      scheduleExpiry();
      logger.info(`LAN HTTPS is available at ${localHttpsOrigin(settingsConfig)}`);
      return makeStatus({
        enabled: true,
        running: true,
        certificateExpiresAt: checked.expiresAt,
        reason: null,
      });
    } catch (error) {
      const reason = `LAN HTTPS could not start: ${(error as Error).message}`;
      await stopActive();
      lastValid = null;
      logIssue(reason);
      return makeStatus({ reason, certificateExpiresAt: knownExpiresAt });
    }
  };

  const reload = (): Promise<LocalHttpsStatus> => {
    chain = chain.then(() => doReload(), () => doReload());
    return chain;
  };
  let controller!: LocalHttpsProcess;
  const stop = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    if (interval) {
      clearInterval(interval);
      interval = null;
    }
    clearExpiry();
    await chain.catch(() => undefined);
    await stopActive();
    lastValid = null;
    if (localHttpsControllers.get(controllerKey) === controller) {
      localHttpsControllers.delete(controllerKey);
    }
    makeStatus({ reason: 'The LAN HTTPS listener is stopped.' });
  };
  controller = {
    status: () => localHttpsStatus(settingsConfig),
    reload,
    stop,
  };
  localHttpsControllers.set(controllerKey, controller);
  const intervalMs = options.checkIntervalMs ?? 5 * 60_000;
  if (intervalMs > 0) {
    interval = setInterval(() => {
      void reload();
    }, intervalMs);
    interval.unref?.();
  }
  await reload();
  return controller;
}
