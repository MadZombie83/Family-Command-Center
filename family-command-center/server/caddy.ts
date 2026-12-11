import { readSharedSites, safeSharedSites, type SharedSite } from './shared-sites.js';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyBaseLogger } from 'fastify';
import type { AppConfig } from './config.js';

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
  if (config.httpsEmail) lines.push(`\temail ${config.httpsEmail}`);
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

  const child = spawn(binary, ['run', '--config', configPath, '--adapter', 'caddyfile'], {
    cwd: process.env.FCC_ROOT ? path.resolve(process.env.FCC_ROOT) : process.cwd(),
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stopping = false;
  if (child.stdout) child.stdout.setEncoding('utf8');
  if (child.stderr) child.stderr.setEncoding('utf8');
  const relay = (stream: NodeJS.ReadableStream) => {
    let buffered = '';
    stream.on('data', (chunk: string) => {
      buffered += chunk;
      const lines = buffered.split('\n');
      buffered = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim()) logger.info(`caddy: ${line.trim()}`);
      }
    });
  };
  if (child.stdout) relay(child.stdout);
  if (child.stderr) relay(child.stderr);

  child.once('error', (error) => {
    if (!stopping) logger.error(`Caddy failed: ${error.message}`);
  });
  child.once('exit', (code, signal) => {
    if (!stopping) logger.error(`Caddy stopped unexpectedly (${signal ?? `exit ${code ?? 'unknown'}`})`);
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
