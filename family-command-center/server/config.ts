import { isSharedHostname } from './shared-sites.js';
import { chmodSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export interface AppConfig {
  host: string;
  /** Home-network HTTP remains available alongside either HTTPS hosting mode. */
  lanAccess?: boolean;
  /** True when FCC runs as the FCC OS appliance and may power the computer off. */
  appliance: boolean;
  /**
   * How long first-run household setup stays open from a home-network device.
   * 0 keeps setup on the server computer only.
   */
  lanSetupMinutes: number;
  port: number;
  devWebPort?: number;
  databasePath: string;
  dataDir: string;
  backupDir: string;
  webDistPath: string;
  sessionDays: number;
  /** Extra origins allowed to call the API (comma separated). LAN hosts are inferred. */
  allowedOrigins: string[];
  logLevel: 'debug' | 'info' | 'warn' | 'error';
  /** Accept validated HTTPS forwarding headers from a same-machine loopback proxy. */
  trustProxy: boolean;
  /** Exact public origin used for OAuth callbacks; no trailing slash. */
  publicUrl: string;
  /** Public DNS name served by the bundled Caddy process; null keeps plain HTTP. */
  httpsDomain: string | null;
  /** Optional ACME account email. Caddy works without one. */
  httpsEmail: string | null;
  /** Local port Caddy uses for HTTPS. Routers forward external 443 here. */
  httpsPort: number;
  /** Local port Caddy uses for HTTP/ACME. Routers forward external 80 here. */
  httpPort: number;
  /** Optional bare DNS name for the separate LAN-only HTTPS origin. */
  localHttpsDomain: string | null;
  /** TCP port for the LAN-only HTTPS listener; never public. */
  localHttpsPort: number;
  /** Full-chain PEM certificate path; relative paths resolve from dataDir. */
  localHttpsCertFile: string | null;
  /** PEM private key path; relative paths resolve from dataDir. */
  localHttpsKeyFile: string | null;
  /** Optional explicit Caddy binary path; packaged installs use ./caddy/caddy. */
  caddyBinary: string | null;
  sharedHttpsDomain?: string | null;
  googleClientId: string | null;
  googleClientSecret: string | null;
  microsoftClientId: string | null;
  microsoftClientSecret: string | null;
  microsoftTenant: string;
  /** VAPID contact for Web Push: an https: URL or mailto: address. */
  pushSubject?: string;
}

/**
 * The project root is the directory the server is started from (the folder that
 * contains package.json). Resolving from this module's own path breaks once the
 * server is compiled into dist/server, so cwd plus an explicit override it is.
 */
const projectRoot = process.env.FCC_ROOT ? path.resolve(process.env.FCC_ROOT) : process.cwd();

function parseConfigFile(file: string): Partial<AppConfig> {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Partial<AppConfig>;
  } catch (err) {
    throw new Error(`Configuration file ${file} is not valid JSON: ${(err as Error).message}`);
  }
}

function readConfigFile(): Partial<AppConfig> {
  const explicitFile = process.env.FCC_CONFIG_FILE;
  const candidates = [
    explicitFile,
    path.join(projectRoot, 'config', 'fcc.config.json'),
    path.join(projectRoot, 'data', 'config.json'),
  ].filter(Boolean) as string[];
  let config: Partial<AppConfig> = {};
  let loadedFile: string | null = null;
  for (const file of candidates) {
    if (existsSync(file)) {
      config = parseConfigFile(file);
      loadedFile = file;
      break;
    }
  }

  // A config file in the data folder survives package upgrades and works for
  // AppImage/Flatpak installs, where the application folder is read-only. It is
  // deliberately read after the data directory is known; an explicit
  // FCC_CONFIG_FILE remains authoritative on its own.
  if (explicitFile) return config;
  const dataDir = process.env.FCC_DATA_DIR ?? config.dataDir ?? path.join(projectRoot, 'data');
  const dataConfig = path.join(dataDir, 'config.json');
  if (dataConfig !== loadedFile && existsSync(dataConfig)) {
    return { ...config, ...parseConfigFile(dataConfig) };
  }
  return config;
}

/** Default VAPID contact: the project's published support address. */
export const DEFAULT_PUSH_SUBJECT = 'mailto:chezburbermerch@gmail.com';

/**
 * Push services require a contact URI in the VAPID token. Apple rejects a
 * localhost subject, so accept only a real mailto address or public https URL.
 */
export function normalizePushSubject(value?: string | null): string {
  const raw = (value ?? '').trim();
  if (!raw) return DEFAULT_PUSH_SUBJECT;
  const fail = (): never => {
    throw new Error('FCC_PUSH_SUBJECT (pushSubject) must be a mailto: address or an https: URL that Apple and Mozilla push services accept.');
  };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return fail();
  }
  if (url.protocol === 'mailto:') {
    const address = decodeURIComponent(url.pathname);
    if (!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(address)) return fail();
    const domain = address.slice(address.lastIndexOf('@') + 1).toLowerCase();
    if (domain === 'localhost' || domain.endsWith('.localhost')) return fail();
    return `mailto:${address}`;
  }
  if (url.protocol === 'https:') {
    const host = url.hostname.toLowerCase();
    if (!host.includes('.') || host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1') return fail();
    return url.href;
  }
  return fail();
}

function normalizePublicOrigin(value: string): string {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
        url.pathname !== '/' || url.search || url.hash || url.hostname.endsWith('.')) throw new Error('invalid');
    return url.origin;
  } catch {
    throw new Error('FCC_PUBLIC_URL must be a complete HTTP or HTTPS origin without a path, credentials, query or fragment.');
  }
}

/** Which existing listener port a configured LAN HTTPS port would collide with. */
export function localHttpsPortConflict(
  localHttpsPort: number,
  internalPort: number,
  httpsPort: number,
  httpPort: number,
): 'internal' | 'https' | 'http' | null {
  if (localHttpsPort === internalPort) return 'internal';
  if (localHttpsPort === httpsPort) return 'https';
  if (localHttpsPort === httpPort) return 'http';
  return null;
}

/** True when a LAN HTTPS host name matches any public host or public URL host. */
export function localHttpsHostOverlap(
  localHttpsDomain: string | null | undefined,
  publicHosts: Array<string | null | undefined>,
  publicUrl?: string | null,
): boolean {
  if (!localHttpsDomain) return false;
  const domain = localHttpsDomain.toLowerCase();
  if (publicHosts.some((host) => host && host.toLowerCase() === domain)) return true;
  if (!publicUrl) return false;
  try {
    return new URL(publicUrl).hostname.toLowerCase() === domain;
  } catch {
    return false;
  }
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const file = readConfigFile();
  const dataDir = process.env.FCC_DATA_DIR ?? file.dataDir ?? path.join(projectRoot, 'data');
  const port = Number(process.env.FCC_PORT ?? file.port ?? 8123);
  const httpsDomain = (
    process.env.FCC_HTTPS_DOMAIN ??
    file.httpsDomain ??
    ''
  )
    .trim()
    .toLowerCase()
    .replace(/\.$/, '') || null;
  if (httpsDomain && !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(httpsDomain)) {
    throw new Error(
      `FCC_HTTPS_DOMAIN must be a bare public hostname such as family.example.com (received ${httpsDomain})`,
    );
  }
  const localHttpsDomain = (process.env.FCC_LOCAL_HTTPS_DOMAIN ?? file.localHttpsDomain ?? '')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '') || null;
  if (localHttpsDomain && !isSharedHostname(localHttpsDomain)) {
    throw new Error(
      `FCC_LOCAL_HTTPS_DOMAIN must be a bare DNS hostname such as fcc-lan.example.com (received ${localHttpsDomain})`,
    );
  }
  const httpsPort = Number(process.env.FCC_HTTPS_PORT ?? file.httpsPort ?? 8443);
  const httpPort = Number(process.env.FCC_HTTP_PORT ?? file.httpPort ?? 8080);
  const localHttpsPort = Number(process.env.FCC_LOCAL_HTTPS_PORT ?? file.localHttpsPort ?? 9443);
  for (const [label, value] of [
    ['FCC_HTTPS_PORT', httpsPort],
    ['FCC_HTTP_PORT', httpPort],
    ['FCC_LOCAL_HTTPS_PORT', localHttpsPort],
  ] as const) {
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      throw new Error(`${label} must be a port between 1 and 65535`);
    }
  }
  if (httpsDomain && httpsPort === port) {
    throw new Error('The HTTPS port cannot be the same as the internal server port');
  }
  if (httpsDomain && httpPort === httpsPort) {
    throw new Error('The HTTP and HTTPS ports must be different');
  }
  if (localHttpsDomain) {
    const conflict = localHttpsPortConflict(localHttpsPort, port, httpsPort, httpPort);
    if (conflict === 'internal') throw new Error('The LAN HTTPS port cannot be the same as the internal server port');
    if (conflict === 'https') throw new Error('The LAN HTTPS port and public HTTPS port must be different');
    if (conflict === 'http') throw new Error('The LAN HTTPS port and public HTTP port must be different');
  }

  const sharedHttpsDomain = file.sharedHttpsDomain ?? null;
  if (sharedHttpsDomain && !isSharedHostname(sharedHttpsDomain)) {
    throw new Error('Shared HTTPS needs a public hostname.');
  }
  if (sharedHttpsDomain && httpsDomain) throw new Error('Choose either shared HTTPS or FCC-managed HTTPS.');
  const rawPublicUrl = (process.env.FCC_PUBLIC_URL ?? file.publicUrl ?? '').trim();
  const configuredPublicUrl = rawPublicUrl ? normalizePublicOrigin(rawPublicUrl) : '';
  // A copied example config still says http://localhost:8123. When a public
  // domain is configured, that old placeholder must not become the OAuth
  // callback or the address the UI advertises.
  const localPlaceholder = !configuredPublicUrl || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(configuredPublicUrl);
  const publicUrl =
    sharedHttpsDomain ? `https://${sharedHttpsDomain}` : httpsDomain && localPlaceholder
      ? `https://${httpsDomain}`
      : configuredPublicUrl || `http://localhost:${port}`;
  if (localHttpsHostOverlap(localHttpsDomain, [httpsDomain, sharedHttpsDomain], publicUrl)) {
    throw new Error('The LAN HTTPS host name must differ from every public host name');
  }
  const localHttpsCertRaw = String(process.env.FCC_LOCAL_HTTPS_CERT_FILE ?? file.localHttpsCertFile ?? '').trim();
  const localHttpsKeyRaw = String(process.env.FCC_LOCAL_HTTPS_KEY_FILE ?? file.localHttpsKeyFile ?? '').trim();
  const localHttpsCertFile = localHttpsCertRaw ? path.resolve(dataDir, localHttpsCertRaw) : null;
  const localHttpsKeyFile = localHttpsKeyRaw ? path.resolve(dataDir, localHttpsKeyRaw) : null;
  const allowedOrigins = (process.env.FCC_ALLOWED_ORIGINS ?? file.allowedOrigins?.join(',') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (httpsDomain) {
    for (const origin of [`https://${httpsDomain}`, `https://${httpsDomain}:${httpsPort}`]) {
      if (!allowedOrigins.includes(origin)) allowedOrigins.push(origin);
    }
  }

  if (sharedHttpsDomain && !allowedOrigins.includes(publicUrl)) allowedOrigins.push(publicUrl);

  const lanAccess = process.env.FCC_LAN_ACCESS === undefined ? file.lanAccess !== false : process.env.FCC_LAN_ACCESS === '1';
  const lanSetupMinutes = Math.max(
    0,
    Math.min(1440, Number(process.env.FCC_SETUP_WINDOW_MINUTES ?? file.lanSetupMinutes ?? 60) || 0),
  );
  const config: AppConfig = {
    // Direct HTTP is accepted only from a trusted LAN by the request boundary.
    // HTTPS forwarding is still trusted exclusively from a loopback proxy.
    host: connectionHost(lanAccess, process.env.FCC_HOST ?? file.host, Boolean(process.env.FCC_HOST)),
    lanAccess,
    appliance: process.env.FCC_APPLIANCE === '1',
    lanSetupMinutes,
    port,
    devWebPort: process.env.FCC_DEV_WEB_PORT ? Number(process.env.FCC_DEV_WEB_PORT) : undefined,
    dataDir,
    databasePath:
      process.env.FCC_DB ?? file.databasePath ?? path.join(dataDir, 'family-command-center.db'),
    backupDir: process.env.FCC_BACKUP_DIR ?? file.backupDir ?? path.join(dataDir, 'backups'),
    webDistPath: process.env.FCC_WEB_DIST ?? file.webDistPath ?? path.join(projectRoot, 'dist', 'web'),
    sessionDays: Number(process.env.FCC_SESSION_DAYS ?? file.sessionDays ?? 30),
    allowedOrigins,
    logLevel: (process.env.FCC_LOG_LEVEL as AppConfig['logLevel']) ?? file.logLevel ?? 'info',
    trustProxy: process.env.FCC_TRUST_PROXY === '1' || file.trustProxy === true || Boolean(httpsDomain || sharedHttpsDomain),
    publicUrl,
    httpsDomain,
    sharedHttpsDomain,
    httpsEmail: (process.env.FCC_HTTPS_EMAIL ?? file.httpsEmail ?? '').trim() || null,
    httpsPort,
    httpPort,
    localHttpsDomain,
    localHttpsPort,
    localHttpsCertFile,
    localHttpsKeyFile,
    caddyBinary: process.env.FCC_CADDY_BIN ?? file.caddyBinary ?? null,
    googleClientId: process.env.FCC_GOOGLE_CLIENT_ID ?? file.googleClientId ?? null,
    googleClientSecret: process.env.FCC_GOOGLE_CLIENT_SECRET ?? file.googleClientSecret ?? null,
    microsoftClientId: process.env.FCC_MICROSOFT_CLIENT_ID ?? file.microsoftClientId ?? null,
    microsoftClientSecret: process.env.FCC_MICROSOFT_CLIENT_SECRET ?? file.microsoftClientSecret ?? null,
    microsoftTenant: process.env.FCC_MICROSOFT_TENANT ?? file.microsoftTenant ?? 'common',
    pushSubject: normalizePushSubject(process.env.FCC_PUSH_SUBJECT ?? file.pushSubject),
    ...overrides,
  };
  return config;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);

/** Exact LAN HTTPS origin, or null when no LAN HTTPS host name is configured. */
export function localHttpsOrigin(config: Pick<AppConfig, 'localHttpsDomain' | 'localHttpsPort'>): string | null {
  if (!config.localHttpsDomain) return null;
  const port = config.localHttpsPort ?? 9443;
  return port === 443
    ? `https://${config.localHttpsDomain}`
    : `https://${config.localHttpsDomain}:${port}`;
}

/** A host name that can only reach this machine. */
export function loopbackHost(host?: string | null): boolean {
  return Boolean(host && LOOPBACK_HOSTS.has(host));
}

export function connectionHost(lanAccess: boolean, requested?: string, explicit = false): string {
  // LAN access off keeps the listener on loopback. That bind is the only thing
  // enforcing it: nothing downstream refuses a LAN peer.
  if (!lanAccess) return '127.0.0.1';
  // An explicit FCC_HOST wins over the upgrade rule below, loopback included.
  // A server started for one machine must stay on that machine.
  if (explicit && requested) return requested;
  // Older HTTPS installers wrote loopback into the config file. The LAN toggle
  // owns that choice, so those installations regain LAN access on upgrade.
  return !requested || loopbackHost(requested) ? '0.0.0.0' : requested;
}

export function ensureDirs(config: AppConfig): void {
  for (const dir of new Set([config.dataDir, config.backupDir, path.dirname(config.databasePath)])) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') {
      try {
        chmodSync(dir, 0o700);
      } catch {
        /* The folder may belong to another account on a shared host. */
      }
    }
  }
}

export function thisHostSummary(config: AppConfig): { hostname: string; addresses: string[] } {
  const addresses: string[] = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) addresses.push(net.address);
    }
  }
  return { hostname: os.hostname(), addresses };
}
