import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../config.js';

export interface SupervisorStatus {
  available: boolean;
  state?: string;
  pid?: number | null;
  port?: number;
  url?: string;
  startedAt?: string | null;
  lastError?: string | null;
  health?: boolean;
  version?: string | null;
  controlPort?: number;
}

export function controlPort(): number {
  const value = Number(process.env.FCC_CONTROL_PORT ?? 8124);
  return Number.isInteger(value) && value > 0 && value < 65536 ? value : 8124;
}

function controlToken(config: AppConfig): string | null {
  try {
    const token = readFileSync(path.join(config.dataDir, 'control.token'), 'utf8').trim();
    return token || null;
  } catch {
    return null;
  }
}

function available(config: AppConfig): boolean {
  return Boolean(controlToken(config));
}

async function request(
  config: AppConfig,
  method: 'GET' | 'POST',
  endpoint: string,
  timeoutMs = 2500,
): Promise<{ ok: boolean; status: number; data: unknown } | null> {
  const token = controlToken(config);
  if (!token) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`http://127.0.0.1:${controlPort()}${endpoint}`, {
      method,
      headers: { 'x-fcc-control-token': token },
      signal: controller.signal,
    });
    const text = await response.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    return { ok: response.ok, status: response.status, data };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getSupervisorStatus(config: AppConfig): Promise<SupervisorStatus> {
  if (!available(config)) return { available: false, controlPort: controlPort() };
  const result = await request(config, 'GET', '/status', 1200);
  if (!result || !result.ok || !result.data || typeof result.data !== 'object') {
    return { available: false, controlPort: controlPort() };
  }
  return { available: true, ...(result.data as Omit<SupervisorStatus, 'available'>) };
}

export async function supervisorAction(
  config: AppConfig,
  action: 'start' | 'stop' | 'restart' | 'shutdown',
): Promise<{ ok: boolean; status: number; data: unknown } | null> {
  return request(config, 'POST', `/${action}`);
}

export function supervisorFiles(config: AppConfig): { tokenFile: string; pidFile: string } {
  return {
    tokenFile: path.join(config.dataDir, 'control.token'),
    pidFile: path.join(config.dataDir, 'supervisor.pid'),
  };
}

/** True when a supervisor token file exists; the process may still be starting. */
export function supervisorConfigured(config: AppConfig): boolean {
  return available(config) && existsSync(path.join(config.dataDir, 'control.token'));
}
