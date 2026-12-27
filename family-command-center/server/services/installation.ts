import { isSharedHostname, readSharedSites, safeSharedSites, type SharedSite } from '../shared-sites.js';
import { chmodSync, existsSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { AppConfig } from '../config.js';
import { connectionHost, localHttpsHostOverlap, localHttpsOrigin, localHttpsPortConflict, loopbackHost } from '../config.js';
import { ApiError } from '../lib/http.js';
import {
  findCaddyCandidates,
  inspectCaddy,
  isValidHttpsEmail,
  localHttpsStatus,
  resolveCaddyBinary,
  writeCaddyfile,
  type CaddyCandidate,
} from '../caddy.js';

export interface InstallationView {
  configFile: string;
  dataDir: string;
  port: number;
  lanAccess: boolean;
  /** FCC_HOST names a loopback bind, so the listener cannot be widened. */
  hostPinned: boolean;
  publicUrl: string;
  https: {
    enabled: boolean;
    sharedDomain: string | null;
    domain: string | null;
    email: string | null;
    httpsPort: number;
    httpPort: number;
    lanUrl: string | null;
    localUrl: string;
    caddyAvailable: boolean;
    caddyPath: string | null;
    caddySource: CaddyCandidate['source'] | null;
    caddyVersion: string | null;
    caddyCandidates: CaddyCandidate[];
  };
  localHttps: {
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
  };
  google: { clientId: string | null; hasSecret: boolean };
  microsoft: { clientId: string | null; hasSecret: boolean; tenant: string };
  environmentOverrides: string[];
}

export interface InstallationPatch {
  lanAccess?: boolean;
  httpsDomain?: string | null;
  sharedHttpsDomain?: string | null;
  httpsEmail?: string | null;
  httpsPort?: number;
  httpPort?: number;
  publicUrl?: string | null;
  localHttpsDomain?: string | null;
  localHttpsPort?: number;
  localHttpsCertFile?: string | null;
  localHttpsKeyFile?: string | null;
  caddyBinary?: string | null;
  googleClientId?: string | null;
  googleClientSecret?: string | null;
  microsoftClientId?: string | null;
  microsoftClientSecret?: string | null;
  microsoftTenant?: string | null;
}

type RawConfig = Record<string, unknown>;

const ENV_KEYS = [
  'FCC_HOST',
  'FCC_LAN_ACCESS',
  'FCC_PUBLIC_URL',
  'FCC_HTTPS_DOMAIN',
  'FCC_HTTPS_EMAIL',
  'FCC_HTTPS_PORT',
  'FCC_HTTP_PORT',
  'FCC_LOCAL_HTTPS_DOMAIN',
  'FCC_LOCAL_HTTPS_PORT',
  'FCC_LOCAL_HTTPS_CERT_FILE',
  'FCC_LOCAL_HTTPS_KEY_FILE',
  'FCC_CADDY_BIN',
  'FCC_GOOGLE_CLIENT_ID',
  'FCC_GOOGLE_CLIENT_SECRET',
  'FCC_MICROSOFT_CLIENT_ID',
  'FCC_MICROSOFT_CLIENT_SECRET',
  'FCC_MICROSOFT_TENANT',
];

export function installationConfigFile(config: AppConfig): string {
  return process.env.FCC_CONFIG_FILE
    ? path.resolve(process.env.FCC_CONFIG_FILE)
    : path.join(config.dataDir, 'config.json');
}

function readRaw(file: string): RawConfig {
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as RawConfig;
  } catch (err) {
    throw ApiError.badRequest(`The saved server configuration is not valid JSON: ${(err as Error).message}`);
  }
}

function writePrivate(file: string, contents: string): void {
  const temporary = `${file}.tmp-${process.pid}`;
  writeFileSync(temporary, contents, { mode: 0o600 });
  renameSync(temporary, file);
  try {
    chmodSync(file, 0o600);
  } catch {
    /* Windows and some filesystems do not expose POSIX modes. */
  }
}

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function nullable(value: unknown): string | null {
  const text = trimmed(value);
  return text || null;
}

function normalizeEmail(value: string | null): string | null {
  if (!value) return null;
  if (!isValidHttpsEmail(value)) {
    throw ApiError.badRequest(
      'Enter one email address such as family@example.com. Use only letters, numbers, dots, plus, hyphen, underscore and percent before the @.',
    );
  }
  return value;
}

/** https.env is read as shell text by the launchers, so every value stays plain. */
function envLine(key: string, value: string): string {
  if (!/^[A-Za-z0-9._:/,@%+-]*$/.test(value)) {
    throw new Error(`The ${key} setting contains characters that cannot be saved safely.`);
  }
  return `${key}=${value}`;
}

export function writeHttpsEnvironment(config: AppConfig): string {
  const file = path.join(config.dataDir, 'https.env');
  if (!config.httpsDomain) {
    try {
      unlinkSync(file);
    } catch {
      /* already absent */
    }
    return file;
  }
  if (config.httpsEmail && !isValidHttpsEmail(config.httpsEmail)) {
    throw new Error('The HTTPS email address is not valid');
  }
  const lines = [
    envLine('FCC_HTTPS_DOMAIN', config.httpsDomain),
    ...(config.httpsEmail ? [envLine('FCC_HTTPS_EMAIL', config.httpsEmail)] : []),
    envLine('FCC_HTTPS_PORT', String(config.httpsPort)),
    envLine('FCC_HTTP_PORT', String(config.httpPort)),
    envLine('FCC_LAN_ACCESS', config.lanAccess === false ? '0' : '1'),
    'FCC_TRUST_PROXY=1',
    envLine('FCC_PUBLIC_URL', config.publicUrl),
    envLine('FCC_ALLOWED_ORIGINS', `https://${config.httpsDomain},https://${config.httpsDomain}:${config.httpsPort}`),
  ];
  writePrivate(file, `${lines.join('\n')}\n`);
  return file;
}

function normalizeDomain(value: string | null): string | null {
  const domain = (value ?? '').trim().toLowerCase().replace(/\.$/, '');
  if (!domain) return null;
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(domain)) {
    throw ApiError.badRequest('Use a bare public hostname such as family.example.com, without https:// or a path.');
  }
  return domain;
}

function normalizeLocalHttpsDomain(value: string | null): string | null {
  const domain = (value ?? '').trim().toLowerCase().replace(/\.$/, '');
  if (!domain) return null;
  if (!isSharedHostname(domain)) {
    throw ApiError.badRequest('Use a bare LAN HTTPS host name such as fcc-lan.example.com. Do not use localhost, an IP address, .local or a path.');
  }
  return domain;
}

function resolveLocalHttpsPath(dataDir: string, value: unknown): string | null {
  const raw = nullable(value);
  return raw ? path.resolve(dataDir, raw) : null;
}

function normalizePublicUrl(value: string | null, domain: string | null, port: number): string {
  if (!value) return domain ? `https://${domain}` : `http://localhost:${port}`;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('unsupported');
    if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
      throw new Error('not an origin');
    }
    return url.origin;
  } catch {
    throw ApiError.badRequest('The public address must be a complete origin such as https://family.example.com.');
  }
}

function applyConfig(config: AppConfig, raw: RawConfig): void {
  const domain = normalizeDomain(nullable(raw.httpsDomain));
  const httpsPort = Number(raw.httpsPort ?? 8443);
  const httpPort = Number(raw.httpPort ?? 8080);
  const sharedDomain = nullable(raw.sharedHttpsDomain);
  const publicUrl = sharedDomain ? `https://${sharedDomain}` : normalizePublicUrl(nullable(raw.publicUrl), domain, config.port);
  config.httpsDomain = domain;
  config.sharedHttpsDomain = sharedDomain;
  const rawEmail = nullable(raw.httpsEmail);
  config.httpsEmail = rawEmail && isValidHttpsEmail(rawEmail) ? rawEmail : null;
  config.httpsPort = httpsPort;
  config.httpPort = httpPort;
  config.publicUrl = publicUrl;
  if (!process.env.FCC_CADDY_BIN) config.caddyBinary = nullable(raw.caddyBinary);
  // The running process may have inherited the previous generated https.env.
  // Apply the saved GUI value before regenerating that file for the restart.
  config.lanAccess = raw.lanAccess !== false;
  config.host = connectionHost(config.lanAccess, process.env.FCC_HOST ?? trimmed(raw.host), Boolean(process.env.FCC_HOST));
  config.trustProxy = Boolean(domain || sharedDomain);
  const localHttpsPortRaw = Number(raw.localHttpsPort ?? 9443);
  config.localHttpsDomain = normalizeLocalHttpsDomain(nullable(raw.localHttpsDomain));
  config.localHttpsPort = Number.isInteger(localHttpsPortRaw) ? localHttpsPortRaw : 9443;
  config.localHttpsCertFile = resolveLocalHttpsPath(config.dataDir, raw.localHttpsCertFile);
  config.localHttpsKeyFile = resolveLocalHttpsPath(config.dataDir, raw.localHttpsKeyFile);
  const localOrigin = localHttpsOrigin(config);
  config.allowedOrigins = (config.allowedOrigins ?? []).filter(
    (origin) => !origin.startsWith('https://') || origin === `https://${domain}` ||
      origin === `https://${domain}:${httpsPort}` || origin === localOrigin,
  );
  if (sharedDomain) {
    config.allowedOrigins.push(publicUrl);
  } else if (domain) {
    for (const origin of [`https://${domain}`, `https://${domain}:${httpsPort}`]) {
      if (!config.allowedOrigins.includes(origin)) config.allowedOrigins.push(origin);
    }
  }
  config.googleClientId = nullable(raw.googleClientId);
  config.googleClientSecret = nullable(raw.googleClientSecret);
  config.microsoftClientId = nullable(raw.microsoftClientId);
  config.microsoftClientSecret = nullable(raw.microsoftClientSecret);
  config.microsoftTenant = nullable(raw.microsoftTenant) ?? 'common';
}

export function getInstallationView(config: AppConfig): InstallationView {
  const file = installationConfigFile(config);
  let raw: RawConfig = {};
  try {
    raw = readRaw(file);
  } catch {
    /* The effective config is still useful even if the saved file is broken. */
  }
  const caddy = inspectCaddy(config);
  return {
    configFile: file,
    dataDir: config.dataDir,
    port: config.port,
    lanAccess: config.lanAccess !== false,
    hostPinned: loopbackHost(process.env.FCC_HOST),
    publicUrl: config.publicUrl,
    https: {
      enabled: Boolean(config.httpsDomain),
      sharedDomain: config.sharedHttpsDomain ?? null,
      domain: config.httpsDomain,
      email: config.httpsEmail,
      httpsPort: config.httpsPort,
      httpPort: config.httpPort,
      lanUrl: config.httpsDomain ? `https://${config.httpsDomain}:${config.httpsPort}` : null,
      localUrl: `http://localhost:${config.port}`,
      caddyAvailable: caddy.available,
      caddyPath: caddy.path,
      caddySource: caddy.source,
      caddyVersion: caddy.version,
      caddyCandidates: caddy.candidates,
    },
    localHttps: localHttpsStatus(config, caddy.available),
    google: { clientId: config.googleClientId, hasSecret: Boolean(config.googleClientSecret) },
    microsoft: {
      clientId: config.microsoftClientId,
      hasSecret: Boolean(config.microsoftClientSecret),
      tenant: config.microsoftTenant,
    },
    environmentOverrides: ENV_KEYS.filter((key) => Boolean(process.env[key])),
  };
}

export function saveInstallation(config: AppConfig, patch: InstallationPatch): InstallationView {
  const file = installationConfigFile(config);
  const raw = readRaw(file);
  const next: RawConfig = { ...raw };
  if (!Object.prototype.hasOwnProperty.call(next, 'lanAccess')) next.lanAccess = config.lanAccess !== false;
  if (patch.lanAccess !== undefined) next.lanAccess = patch.lanAccess;

  // A package may have been configured by an installer or an environment
  // override before the GUI was ever used. Saving one form must not erase the
  // other effective values, especially a working HTTPS domain.
  const has = (key: string) => Object.prototype.hasOwnProperty.call(next, key);
  if (!has('sharedHttpsDomain')) next.sharedHttpsDomain = config.sharedHttpsDomain ?? null;
  if (!has('httpsDomain')) next.httpsDomain = config.httpsDomain;
  if (!has('httpsEmail')) next.httpsEmail = config.httpsEmail;
  if (!has('httpsPort')) next.httpsPort = config.httpsPort;
  if (!has('httpPort')) next.httpPort = config.httpPort;
  if (!has('publicUrl')) next.publicUrl = config.publicUrl;
  if (!has('localHttpsDomain')) next.localHttpsDomain = config.localHttpsDomain;
  if (!has('localHttpsPort')) next.localHttpsPort = config.localHttpsPort;
  if (!has('localHttpsCertFile')) next.localHttpsCertFile = config.localHttpsCertFile;
  if (!has('localHttpsKeyFile')) next.localHttpsKeyFile = config.localHttpsKeyFile;
  if (!has('caddyBinary')) next.caddyBinary = config.caddyBinary;
  if (!has('googleClientId')) next.googleClientId = config.googleClientId;
  if (!has('googleClientSecret')) next.googleClientSecret = config.googleClientSecret;
  if (!has('microsoftClientId')) next.microsoftClientId = config.microsoftClientId;
  if (!has('microsoftClientSecret')) next.microsoftClientSecret = config.microsoftClientSecret;
  if (!has('microsoftTenant')) next.microsoftTenant = config.microsoftTenant;

  if (patch.sharedHttpsDomain !== undefined) {
    const shared = normalizeDomain(patch.sharedHttpsDomain);
    if (shared && config.httpsDomain) throw ApiError.badRequest('FCC already serves HTTPS. Open Shared HTTPS and add the other app there. Turn off FCC-managed HTTPS first only if you intend to change hosts.');
    if (shared && !isSharedHostname(shared)) {
      throw ApiError.badRequest('Enter a public hostname such as family.duckdns.org.');
    }
    if (shared && config.port !== 8123) throw ApiError.badRequest('Shared HTTPS requires Family Command Center’s default port, 8123.');
    next.sharedHttpsDomain = shared;
    next.httpsDomain = null;
    next.publicUrl = shared ? `https://${shared}` : null;
  }
  if (patch.httpsDomain !== undefined) next.httpsDomain = normalizeDomain(patch.httpsDomain);
  if (patch.httpsEmail !== undefined) next.httpsEmail = normalizeEmail(nullable(patch.httpsEmail));
  if (patch.httpsPort !== undefined) next.httpsPort = patch.httpsPort;
  if (patch.httpPort !== undefined) next.httpPort = patch.httpPort;
  if (patch.publicUrl !== undefined) next.publicUrl = nullable(patch.publicUrl);
  if (patch.caddyBinary !== undefined) {
    const chosen = nullable(patch.caddyBinary);
    if (chosen) {
      const root = process.env.FCC_ROOT ? path.resolve(process.env.FCC_ROOT) : process.cwd();
      const absolute = path.resolve(root, chosen.replace(/^"|"$/g, '').trim());
      let canonical: string;
      try {
        canonical = realpathSync(absolute);
      } catch {
        canonical = '';
      }
      // Only a Caddy program the server itself found in a bundled, system or
      // PATH location may be selected. A path typed into the form must not run
      // an arbitrary file on the server.
      const candidates = findCaddyCandidates({ ...config, caddyBinary: null });
      const match = canonical ? candidates.find((candidate) => candidate.path === canonical) : undefined;
      if (!match) {
        throw ApiError.badRequest(
          'Choose a Caddy program from the detected list, or use the included Caddy. A program in another folder is not accepted.',
        );
      }
      next.caddyBinary = match.path;
    } else {
      next.caddyBinary = null;
    }
  }

  if (patch.localHttpsDomain !== undefined) next.localHttpsDomain = normalizeLocalHttpsDomain(patch.localHttpsDomain);
  if (patch.localHttpsPort !== undefined) next.localHttpsPort = patch.localHttpsPort;
  if (patch.localHttpsCertFile !== undefined) next.localHttpsCertFile = nullable(patch.localHttpsCertFile);
  if (patch.localHttpsKeyFile !== undefined) next.localHttpsKeyFile = nullable(patch.localHttpsKeyFile);

  const storedEmail = nullable(next.httpsEmail);
  next.httpsEmail = storedEmail && isValidHttpsEmail(storedEmail) ? storedEmail : null;

  const httpsPort = Number(next.httpsPort ?? config.httpsPort ?? 8443);
  const httpPort = Number(next.httpPort ?? config.httpPort ?? 8080);
  for (const [label, value] of [
    ['HTTPS port', httpsPort],
    ['HTTP port', httpPort],
  ] as const) {
    if (!Number.isInteger(value) || value < 1 || value > 65535) {
      throw ApiError.badRequest(`${label} must be a whole number between 1 and 65535.`);
    }
  }
  if (httpsPort === config.port) {
    throw ApiError.badRequest('The HTTPS port cannot be the same as the internal server port.');
  }
  if (httpsPort === httpPort) throw ApiError.badRequest('The HTTPS and HTTP ports must be different.');

  const localHttpsDomain = normalizeLocalHttpsDomain(nullable(next.localHttpsDomain));
  next.localHttpsDomain = localHttpsDomain;
  const localHttpsPort = Number(next.localHttpsPort ?? 9443);
  if (!Number.isInteger(localHttpsPort) || localHttpsPort < 1 || localHttpsPort > 65535) {
    throw ApiError.badRequest('LAN HTTPS port must be a whole number between 1 and 65535.');
  }
  next.localHttpsPort = localHttpsPort;
  if (localHttpsDomain) {
    const conflict = localHttpsPortConflict(localHttpsPort, config.port, httpsPort, httpPort);
    if (conflict === 'internal') {
      throw ApiError.badRequest('The LAN HTTPS port cannot be the same as the internal server port.');
    }
    if (conflict === 'https') {
      throw ApiError.badRequest('The public HTTPS port and LAN HTTPS port must be different.');
    }
    if (conflict === 'http') {
      throw ApiError.badRequest('The public HTTP port and LAN HTTPS port must be different.');
    }
  }

  const domain = normalizeDomain(nullable(next.httpsDomain));
  if (localHttpsHostOverlap(localHttpsDomain, [domain, nullable(next.sharedHttpsDomain)], String(next.publicUrl ?? ''))) {
    throw ApiError.badRequest('The LAN HTTPS host name must differ from every public host name.');
  }
  if (!domain && patch.publicUrl === undefined && String(next.publicUrl ?? '').startsWith('https://')) {
    // Turning Caddy off should not leave the old public HTTPS origin behind as
    // the OAuth callback and the address shown to the household.
    next.publicUrl = null;
  }
  if (domain && next.sharedHttpsDomain) throw ApiError.badRequest('Turn off Join Carribrary HTTPS before setting up a separate Caddy.');
  const caddySelection = process.env.FCC_CADDY_BIN ?? nullable(next.caddyBinary);
  if (domain && !inspectCaddy({ ...config, caddyBinary: caddySelection }).available) {
    throw ApiError.badRequest(
      'Public HTTPS needs a Caddy program. Choose “Use an existing Caddy installation” and select the detected caddy program, or reinstall the packaged app.',
    );
  }

  for (const key of ['googleClientId', 'googleClientSecret', 'microsoftClientId', 'microsoftClientSecret', 'microsoftTenant'] as const) {
    if (patch[key] !== undefined) {
      next[key] = nullable(patch[key]);
    }
  }

  if (domain) safeSharedSites({ ...config, httpsDomain: domain, httpPort, httpsPort }, readSharedSites(config));
  // Keep only installation keys the GUI owns; unknown advanced keys stay in
  // the file for operators who already use them.
  writePrivate(file, `${JSON.stringify(next, null, 2)}\n`);
  applyConfig(config, next);
  writeHttpsEnvironment(config);
  return getInstallationView(config);
}

export interface CaddyCheck {
  ok: boolean;
  message: string;
}

export function checkCaddyConfiguration(config: AppConfig, sites?: SharedSite[]): CaddyCheck {
  if (config.sharedHttpsDomain) {
    return { ok: true, message: 'Family Command Center is set to use Carribrary HTTPS. Finish and check the public address in Carribrary.' };
  }
  if (!config.httpsDomain) {
    return { ok: true, message: 'Public HTTPS is off. The household server will use plain HTTP on the local network.' };
  }
  const binary = resolveCaddyBinary(config);
  if (!binary) {
    return {
      ok: false,
      message: 'No Caddy program was found. Choose “Use an existing Caddy installation” above, or reinstall the packaged app.',
    };
  }
  // The route already validates the user-facing fields; this check proves the
  // generated Caddyfile is valid before a restart takes the household offline.
  const file = writeCaddyfile(config, sites);
  const result = spawnSync(binary, ['validate', '--config', file, '--adapter', 'caddyfile'], {
    encoding: 'utf8',
    timeout: 15_000,
  });
  if (sites) unlinkSync(file);
  if (result.error) return { ok: false, message: result.error.message };
  if (result.status !== 0) {
    return {
      ok: false,
      message: (result.stderr || result.stdout || 'Caddy rejected the configuration').trim().slice(0, 500),
    };
  }
  return { ok: true, message: 'Caddy accepted the public HTTPS configuration.' };
}
