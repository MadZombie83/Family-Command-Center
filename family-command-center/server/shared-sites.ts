import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AppConfig } from './config.js';
import { ApiError } from './lib/http.js';

export type SharedSite = { name: string; hostname: string; port: number; kind?: 'carribrary' | 'other' };

export function isSharedHostname(hostname: string): boolean {
  return hostname.length <= 253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(hostname)
    && !hostname.endsWith('.localhost') && !hostname.endsWith('.local');
}

const knownPrivatePorts = [2019, 4173, 7443, 7445, 7446, 8124];

export function validateSharedSite(config: AppConfig, input: SharedSite, claimed: string[]): SharedSite {
  const name = input.name.trim();
  const hostname = input.hostname.trim().toLowerCase();
  const kind = input.kind ?? 'other';
  if (!name || name.length > 80 || /[\x00-\x1f\x7f]/.test(name)) throw ApiError.badRequest('Enter an app name from 1 to 80 characters.');
  if (!isSharedHostname(hostname)) throw ApiError.badRequest('Enter a separate public hostname without https:// or a path.');
  const reserved = [...knownPrivatePorts, config.port, config.httpPort, config.httpsPort, Number(process.env.FCC_CONTROL_PORT)];
  if (!Number.isInteger(input.port) || input.port < 1024 || input.port > 65535 || reserved.includes(input.port) ||
      (kind === 'other' && input.port === 4174)) throw ApiError.badRequest('Enter the app’s local web port. Private administration and reserved ports are blocked.');
  if ([config.httpsDomain, ...claimed].some(host => host?.toLowerCase() === hostname)) throw ApiError.badRequest('That hostname is already in use.');
  return { name, hostname, port: input.port, kind };
}

export function readSharedSites(config: AppConfig): SharedSite[] {
  const file = path.join(config.dataDir, 'shared-https-sites.json');
  if (!existsSync(file)) return [];
  const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(data) || data.length > 20) throw ApiError.badRequest('The saved shared HTTPS sites are invalid.');
  return data;
}

export function saveSharedSites(config: AppConfig, sites: SharedSite[]) {
  const file = path.join(config.dataDir, 'shared-https-sites.json');
  const temp = file + '.tmp';
  writeFileSync(temp, JSON.stringify(sites, null, 2) + '\n', { mode: 0o600 });
  renameSync(temp, file);
}

export function safeSharedSites(config: AppConfig, saved: SharedSite[]): SharedSite[] {
  const checked: SharedSite[] = [];
  for (const site of saved) checked.push(validateSharedSite(config, site, checked.map(item => item.hostname)));
  return checked;
}

export async function detectCarribrary(port: number): Promise<string> {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/shared-https-probe`, {
      redirect: 'error', signal: AbortSignal.timeout(2500),
    });
    if (!response.ok || !response.body) return '';
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let body = '';
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 4096) { await reader.cancel(); return ''; }
      body += decoder.decode(value, { stream: true });
    }
    const result = JSON.parse(body + decoder.decode());
    if (result.product !== 'carribrary') return '';
    const origin = new URL(result.sharedHttpsOrigin);
    return result.sharedHttpsOrigin === `https://${origin.hostname}` ? origin.hostname : '';
  } catch { return ''; }
}
