import { randomBytes, randomUUID } from 'node:crypto';

/** Short, sortable-ish identifiers that stay readable in logs and backups. */
export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 20)}`;
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

export function newNumericCode(digits = 6): string {
  const max = 10 ** digits;
  const n = randomBytes(4).readUInt32BE(0) % max;
  return n.toString().padStart(digits, '0');
}
