import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../config.js';

/**
 * Calendar OAuth refresh tokens and CalDAV app passwords are long-lived
 * credentials. They are encrypted before being stored in SQLite.
 *
 * FCC_SECRET is the portable option: set the same value when restoring a
 * database on another machine. Without it, a random installation key is kept
 * in the data directory. Back up that key with the database.
 */
function installationKey(config: AppConfig): Buffer {
  const explicit = process.env.FCC_SECRET?.trim();
  if (explicit) return createHash('sha256').update(explicit).digest();
  const file = path.join(config.dataDir, 'integration.key');
  try {
    if (existsSync(file)) return readFileSync(file);
    mkdirSync(path.dirname(file), { recursive: true });
    const key = randomBytes(32);
    writeFileSync(file, key, { mode: 0o600 });
    try {
      chmodSync(file, 0o600);
    } catch {
      /* Windows does not use POSIX modes */
    }
    return key;
  } catch (err) {
    throw new Error(`Could not read or create the calendar credential key: ${(err as Error).message}`);
  }
}

export function encryptCredentials(value: unknown, config: AppConfig): string {
  const key = installationKey(config);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptCredentials<T>(stored: string, config: AppConfig): T {
  const [version, ivRaw, tagRaw, dataRaw] = stored.split('.');
  if (version !== 'v1' || !ivRaw || !tagRaw || !dataRaw) {
    throw new Error('Stored calendar credentials have an unknown format');
  }
  const decipher = createDecipheriv('aes-256-gcm', installationKey(config), Buffer.from(ivRaw, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagRaw, 'base64url'));
  const plain = Buffer.concat([decipher.update(Buffer.from(dataRaw, 'base64url')), decipher.final()]).toString('utf8');
  return JSON.parse(plain) as T;
}
