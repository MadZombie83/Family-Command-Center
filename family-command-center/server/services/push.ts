/**
 * Web Push delivery to closed apps.
 *
 * Identity and subscriptions stay on the household server. VAPID keys are
 * generated here on first use and stored in the local database; the server has
 * no cloud account or subscription with any push vendor. A notification payload
 * is encrypted for the subscribed browser (RFC 8291 / aes128gcm) and then handed
 * to that browser's own push service (Google, Mozilla or Apple) for delivery.
 * The push service can see the endpoint and timing, but not the notification
 * text in readable form.
 */
import webpush from 'web-push';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { all, get, run } from '../db.js';
import { newId } from '../lib/ids.js';
import { nowIso, zonedParts } from '../lib/time.js';
import { DEFAULT_PUSH_SUBJECT, normalizePushSubject } from '../config.js';
import { resolvePermissions } from '../../shared/permissions.js';
import type { Profile } from '../../shared/types.js';
import { listProfiles } from './profiles.js';

const VAPID_META_KEY = 'push_vapid_keys';
let vapidKeyFile: string | null = null;
let pushSubject = DEFAULT_PUSH_SUBJECT;

/**
 * Store the VAPID key pair in an owner-only file beside the database, not in
 * SQLite. Database snapshots then never carry the push private key. Existing
 * databases and old backups still migrate their key row into this file.
 */
export function setPushKeyFile(file: string | null): void {
  vapidKeyFile = file;
}
const URGENT_KINDS = new Set(['emergency_message', 'weather_alert', 'test']);

/** Apply the configured VAPID contact from the server config. */
export function setPushSubject(value?: string | null): void {
  pushSubject = normalizePushSubject(value);
}

export function getPushSubject(): string {
  return pushSubject;
}

export interface NotificationRow {
  id: string;
  household_id: string;
  profile_id: string | null;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  created_at: string;
  read_at: string | null;
}

export interface PushSubscriptionRecord {
  id: string;
  household_id: string;
  profile_id: string;
  session_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent: string;
  created_at: string;
  updated_at: string;
  last_success_at: string | null;
  failure_count: number;
}

export interface PushSendOptions {
  TTL: number;
  urgency: 'very-low' | 'low' | 'normal' | 'high';
  contentEncoding: 'aes128gcm';
  timeout: number;
  vapidDetails: { subject: string; publicKey: string; privateKey: string };
}

export type PushSender = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options: PushSendOptions,
) => Promise<{ statusCode?: number }>;

const defaultSender: PushSender = (subscription, payload, options) =>
  webpush.sendNotification(subscription, payload, options);
let sender: PushSender = defaultSender;

/** Tests replace the network call; production always uses web-push. */
export function setPushSenderForTests(next: PushSender | null): void {
  sender = next ?? defaultSender;
}

type VapidKeys = { publicKey: string; privateKey: string };

function parseVapidKeys(raw: string): VapidKeys | null {
  try {
    const parsed = JSON.parse(raw) as { publicKey?: unknown; privateKey?: unknown };
    if (typeof parsed.publicKey === 'string' && parsed.publicKey && typeof parsed.privateKey === 'string' && parsed.privateKey) {
      return { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
    }
  } catch {
    /* damaged key data */
  }
  return null;
}

function keyFilePath(): string {
  if (!vapidKeyFile) throw new Error('Push key storage is not configured.');
  return vapidKeyFile;
}

function readKeyFile(file: string): VapidKeys | null {
  try {
    if (!existsSync(file)) return null;
    return parseVapidKeys(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeKeyFile(file: string, keys: VapidKeys): void {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(keys), { mode: 0o600 });
  try {
    chmodSync(temp, 0o600);
  } catch {
    /* Windows does not use POSIX modes */
  }
  renameSync(temp, file);
  try {
    chmodSync(file, 0o600);
  } catch {
    /* Windows does not use POSIX modes */
  }
}

function legacyKeyFromMeta(): VapidKeys | null {
  const row = get<{ value: string }>('SELECT value FROM meta WHERE key = ?', VAPID_META_KEY);
  return row ? parseVapidKeys(row.value) : null;
}

function deleteLegacyKeyRow(): void {
  run('DELETE FROM meta WHERE key = ?', VAPID_META_KEY);
}

/** Move a key stored by an older version (or an old backup) into the key file. */
export function migrateLegacyPushKey(): boolean {
  if (!vapidKeyFile) return false;
  let keys = readKeyFile(vapidKeyFile);
  const legacy = legacyKeyFromMeta();
  if (!keys && legacy) {
    keys = legacy;
    writeKeyFile(vapidKeyFile, keys);
  }
  if (legacy) deleteLegacyKeyRow();
  // Restoring a new snapshot into a clean folder leaves subscriptions but no
  // key file. They can never work with the new key, so clear them on start.
  if (!keys && !legacy) {
    const count = get<{ c: number }>('SELECT COUNT(*) AS c FROM push_subscriptions')?.c ?? 0;
    if (count > 0) run('DELETE FROM push_subscriptions');
  }
  return Boolean(keys);
}

/** Read or create the household's VAPID key pair. It never leaves the server. */
export function getVapidKeys(): VapidKeys {
  const file = keyFilePath();
  let keys = readKeyFile(file);
  if (!keys) {
    const legacy = legacyKeyFromMeta();
    if (legacy) {
      keys = legacy;
    } else {
      keys = webpush.generateVAPIDKeys();
    }
    writeKeyFile(file, keys);
  }
  const legacyRow = get<{ key: string }>('SELECT key FROM meta WHERE key = ?', VAPID_META_KEY);
  if (legacyRow) deleteLegacyKeyRow();
  return keys;
}

export function savePushSubscription(input: {
  householdId: string;
  profileId: string;
  sessionId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string;
}): string {
  const now = nowIso();
  const userAgent = (input.userAgent ?? '').replace(/[\r\n]+/g, ' ').slice(0, 200);
  const existing = get<{ id: string }>('SELECT id FROM push_subscriptions WHERE endpoint = ?', input.endpoint);
  if (existing) {
    run(
      `UPDATE push_subscriptions
          SET household_id = ?, profile_id = ?, session_id = ?, p256dh = ?, auth = ?,
              user_agent = ?, updated_at = ?, failure_count = 0
        WHERE id = ?`,
      input.householdId,
      input.profileId,
      input.sessionId,
      input.p256dh,
      input.auth,
      userAgent,
      now,
      existing.id,
    );
    return existing.id;
  }
  const id = newId('psh');
  run(
    `INSERT INTO push_subscriptions
       (id, household_id, profile_id, session_id, endpoint, p256dh, auth, user_agent, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    input.householdId,
    input.profileId,
    input.sessionId,
    input.endpoint,
    input.p256dh,
    input.auth,
    userAgent,
    now,
    now,
  );
  return id;
}

export function removePushSubscription(input: { sessionId: string; endpoint: string }): number {
  return run(
    'DELETE FROM push_subscriptions WHERE session_id = ? AND endpoint = ?',
    input.sessionId,
    input.endpoint,
  ).changes;
}

export interface PushSubscriptionView {
  id: string;
  label: string;
  current: boolean;
  createdAt: string;
  lastSuccessAt: string | null;
  failureCount: number;
}

function browserLabel(userAgent: string): string {
  const ua = userAgent || '';
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) || /CriOS\//.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari'
    : 'Browser';
  const system = /Android/i.test(ua) ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua) ? 'iPhone or iPad'
    : /Windows/i.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/i.test(ua) ? 'Mac'
    : /Linux/i.test(ua) ? 'Linux'
    : '';
  return system ? `${browser} on ${system}` : browser;
}

/** List this profile's active push subscriptions without endpoints or keys. */
export function listPushSubscriptions(input: {
  householdId: string;
  profileId: string;
  sessionId: string;
}): PushSubscriptionView[] {
  const rows = all<PushSubscriptionRecord>(
    `SELECT s.* FROM push_subscriptions s
       JOIN sessions ss ON ss.id = s.session_id
      WHERE s.household_id = ? AND s.profile_id = ? AND ss.expires_at > ?`,
    input.householdId,
    input.profileId,
    nowIso(),
  );
  return rows
    .map((row) => ({
      id: row.id,
      label: browserLabel(row.user_agent),
      current: row.session_id === input.sessionId,
      createdAt: row.created_at,
      lastSuccessAt: row.last_success_at,
      failureCount: row.failure_count,
    }))
    .sort((a, b) => Number(b.current) - Number(a.current) || b.createdAt.localeCompare(a.createdAt));
}

export function inQuietHours(
  tz: string,
  quiet: { start: string; end: string; enabled: boolean } | undefined,
  now = new Date(),
): boolean {
  if (!quiet?.enabled) return false;
  const parts = zonedParts(now, tz);
  const minutes = parts.hour * 60 + parts.minute;
  const parse = (value: string) => {
    const [h, m] = value.split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
  };
  const start = parse(quiet.start);
  const end = parse(quiet.end);
  if (start === null || end === null || start === end) return false;
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

function canReceive(profile: Profile, kind: string): boolean {
  if (profile.notificationPrefs[kind] === false) return false;
  // Bills are household finances; keep the same server-side rule as the inbox.
  if (kind === 'bill_due') return resolvePermissions(profile.role, profile.permissions).view_finances;
  return true;
}

function activeSubscriptions(profileId: string, householdId: string, now = nowIso()): PushSubscriptionRecord[] {
  return all<PushSubscriptionRecord>(
    `SELECT s.* FROM push_subscriptions s
       JOIN sessions ss ON ss.id = s.session_id
      WHERE s.profile_id = ? AND s.household_id = ? AND ss.expires_at > ?`,
    profileId,
    householdId,
    now,
  );
}

/** Subscriptions allowed to receive this notification, mirroring the inbox rules. */
export function subscriptionsForNotification(row: NotificationRow): PushSubscriptionRecord[] {
  const profiles = listProfiles();
  const eligible = row.profile_id ? profiles.filter((profile) => profile.id === row.profile_id) : profiles;
  const seen = new Set<string>();
  const result: PushSubscriptionRecord[] = [];
  for (const profile of eligible) {
    if (!canReceive(profile, row.kind)) continue;
    for (const subscription of activeSubscriptions(profile.id, row.household_id)) {
      if (seen.has(subscription.id)) continue;
      seen.add(subscription.id);
      result.push(subscription);
    }
  }
  return result;
}

function payloadFor(row: { id: string; kind: string; title: string; body: string | null; link: string | null }): string {
  return JSON.stringify({
    title: row.title,
    body: row.body ?? '',
    url: row.link ?? '/',
    kind: row.kind,
    id: row.id,
    tag: `fcc-${row.id}`.slice(0, 60),
  });
}

function optionsFor(kind: string): PushSendOptions {
  const urgent = kind === 'emergency_message' || kind === 'weather_alert';
  const keys = getVapidKeys();
  return {
    TTL: urgent ? 6 * 3600 : 24 * 3600,
    urgency: urgent ? 'high' : 'normal',
    contentEncoding: 'aes128gcm',
    timeout: 10_000,
    vapidDetails: { subject: pushSubject, publicKey: keys.publicKey, privateKey: keys.privateKey },
  };
}

async function sendToSubscriptions(
  subscriptions: PushSubscriptionRecord[],
  payload: string,
  options: PushSendOptions,
): Promise<number> {
  let sent = 0;
  await Promise.all(
    subscriptions.map(async (subscription) => {
      try {
        await sender(
          { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
          payload,
          options,
        );
        sent += 1;
        run(
          'UPDATE push_subscriptions SET last_success_at = ?, failure_count = 0 WHERE id = ?',
          nowIso(),
          subscription.id,
        );
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          // The browser dropped this subscription; stop sending to it.
          run('DELETE FROM push_subscriptions WHERE id = ?', subscription.id);
        } else {
          run('UPDATE push_subscriptions SET failure_count = failure_count + 1 WHERE id = ?', subscription.id);
        }
      }
    }),
  );
  return sent;
}

export async function dispatchPushRow(row: NotificationRow): Promise<number> {
  const household = get<{ timezone: string; settings: string }>(
    'SELECT timezone, settings FROM household WHERE id = ?',
    row.household_id,
  );
  if (household && !URGENT_KINDS.has(row.kind)) {
    let quiet: { start: string; end: string; enabled: boolean } | undefined;
    try {
      quiet = (JSON.parse(household.settings) as { quietHours?: typeof quiet }).quietHours;
    } catch {
      /* keep default behaviour if stored settings are damaged */
    }
    if (inQuietHours(household.timezone, quiet)) return 0;
  }
  const subscriptions = subscriptionsForNotification(row);
  if (!subscriptions.length) return 0;
  return sendToSubscriptions(subscriptions, payloadFor(row), optionsFor(row.kind));
}

export async function dispatchNotificationPush(notificationId: string): Promise<number> {
  const row = get<NotificationRow>('SELECT * FROM notifications WHERE id = ?', notificationId);
  if (!row) return 0;
  return dispatchPushRow(row);
}

/** Send a test push only to the caller's own signed-in browsers. */
export async function dispatchTestPush(profileId: string): Promise<number> {
  const profile = get<{ household_id: string }>(
    'SELECT household_id FROM profiles WHERE id = ? AND active = 1',
    profileId,
  );
  if (!profile) return 0;
  const subscriptions = activeSubscriptions(profileId, profile.household_id);
  if (!subscriptions.length) return 0;
  const payload = JSON.stringify({
    title: 'Family Command Center',
    body: 'Push notifications are working on this device.',
    url: '/',
    kind: 'test',
    id: `test-${Date.now()}`,
    tag: 'fcc-test',
  });
  return sendToSubscriptions(subscriptions, payload, optionsFor('test'));
}

const pending = new Set<Promise<unknown>>();

/** Queue delivery after the notification row is committed; never blocks writes. */
export function scheduleNotificationPush(notificationId: string): void {
  const task = Promise.resolve()
    .then(() => dispatchNotificationPush(notificationId))
    .catch(() => undefined);
  pending.add(task);
  void task.finally(() => {
    pending.delete(task);
  });
}

/** Tests await all scheduled push sends. */
export async function flushPushQueue(): Promise<void> {
  while (pending.size) await Promise.allSettled([...pending]);
}
