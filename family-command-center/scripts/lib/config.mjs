/**
 * Shared config lookup for the maintenance scripts. Mirrors the precedence in
 * server/config.ts (environment first, then config/fcc.config.json) so scripts
 * and server always agree on where the database lives.
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function readConfigFile() {
  const file = process.env.FCC_CONFIG_FILE ?? path.join(projectRoot, 'config', 'fcc.config.json');
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Configuration file ${file} is not valid JSON: ${err.message}`);
  }
}

export function loadConfig() {
  const file = readConfigFile();
  const dataDir = process.env.FCC_DATA_DIR ?? file.dataDir ?? path.join(projectRoot, 'data');
  return {
    dataDir,
    databasePath: process.env.FCC_DB ?? file.databasePath ?? path.join(dataDir, 'family-command-center.db'),
    backupDir: process.env.FCC_BACKUP_DIR ?? file.backupDir ?? path.join(dataDir, 'backups'),
    port: Number(process.env.FCC_PORT ?? file.port ?? 8123),
  };
}

export function stamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
