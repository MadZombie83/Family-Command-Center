import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, setupHousehold, login } from './helpers.js';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { get, run } from '../server/db.js';
import { createNotification } from '../server/services/notifications.js';
import {
  flushPushQueue,
  inQuietHours,
  setPushSenderForTests,
  type PushSendOptions,
} from '../server/services/push.js';
import { runNotificationTick } from '../server/services/notification-scheduler.js';
import { localDate, zonedParts } from '../server/lib/time.js';
import { createECDH, randomBytes } from 'node:crypto';
import webpush from 'web-push';
import { getVapidKeys, getPushSubject } from '../server/services/push.js';
import { DEFAULT_PUSH_SUBJECT, normalizePushSubject } from '../server/config.js';

const keys = { p256dh: 'B' + 'x'.repeat(86), auth: 'a'.repeat(22) };

async function makeProfile(admin: any, displayName: string, role: 'parent' | 'child') {
  const res = await admin.post('/api/profiles', { displayName, role, avatar: '🐢', color: '#22c55e', pin: '5678' });
  assert.equal(res.status, 201, await res.clone().text());
  return (await res.json() as any).profile as { id: string; displayName: string };
}

function subscribe(client: any, endpoint: string) {
  return client.post('/api/push/subscribe', { endpoint, keys });
}

test('push VAPID keys are local, saved once, and subscriptions end with the session', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const adminId = body.bootstrap.me.id as string;

  const first = await admin.json<{ publicKey: string }>(await admin.get('/api/push/config'));
  assert.match(first.publicKey, /^[A-Za-z0-9_-]{80,}$/);
  const second = await admin.json<{ publicKey: string }>(await admin.get('/api/push/config'));
  assert.equal(second.publicKey, first.publicKey, 'the household keeps one VAPID key pair');
  // The private key lives in an owner-only file, not in SQLite, so database
  // snapshots cannot carry it.
  const stored = get<{ value: string }>("SELECT value FROM meta WHERE key = 'push_vapid_keys'");
  assert.equal(stored, undefined, 'the VAPID key row is not kept in the database');
  const keyFile = path.join(server.dir, 'push-vapid.json');
  assert.ok(existsSync(keyFile), 'the VAPID key file is created beside the database');
  const fileKeys = JSON.parse(readFileSync(keyFile, 'utf8')) as { publicKey: string; privateKey: string };
  assert.equal(fileKeys.publicKey, first.publicKey);
  assert.ok(fileKeys.privateKey, 'private key stays on the server');
  assert.match((await admin.get('/api/push/config')).headers.get('cache-control') ?? '', /no-store/);

  // Subscription stores against the signed-in profile and session.
  const endpoint = 'https://push.example.test/send/abc';
  const added = await subscribe(admin, endpoint);
  assert.equal(added.status, 200, await added.clone().text());
  const row = get<{ profile_id: string; session_id: string }>(
    'SELECT profile_id, session_id FROM push_subscriptions WHERE endpoint = ?',
    endpoint,
  )!;
  assert.equal(row.profile_id, adminId);
  assert.ok(row.session_id);

  // Wrong protocol, malformed keys and foreign origins are refused.
  assert.equal((await admin.post('/api/push/subscribe', { endpoint: 'http://push.example.test/x', keys })).status, 400);
  assert.equal((await admin.post('/api/push/subscribe', { endpoint: 'https://push.example.test/x', keys: { p256dh: 'short', auth: keys.auth } })).status, 400);
  assert.equal((await admin.post('/api/push/subscribe', { endpoint: 'https://push.example.test/x', keys }, { origin: 'https://foreign.example' })).status, 403);

  // A shared TV session cannot register for push.
  const tv = await login(server, adminId, 'correct-horse-battery', 'tv');
  assert.equal((await subscribe(tv.client, 'https://push.example.test/tv')).status, 403);

  // A browser can see only its own profile's subscriptions without endpoint or keys.
  const listed = await admin.json<{ subscriptions: { id: string; label: string; current: boolean; lastSuccessAt: string | null }[] }>(
    await admin.get('/api/push/subscriptions'),
  );
  assert.equal(listed.subscriptions.length, 1);
  assert.equal(listed.subscriptions[0].current, true);
  assert.match(listed.subscriptions[0].label, /Browser/);
  assert.equal(JSON.stringify(listed).includes('push.example.test'), false, 'endpoints are not listed');
  assert.equal(JSON.stringify(listed).includes('p256dh'), false, 'browser keys are not listed');
  assert.equal((await tv.client.get('/api/push/subscriptions')).status, 403, 'a shared TV cannot list phone subscriptions');

  // Signing out deletes the session and its subscription through the FK cascade.
  assert.equal((await admin.post('/api/auth/logout')).status, 200);
  assert.equal(get<{ c: number }>('SELECT COUNT(*) AS c FROM push_subscriptions')!.c, 0);

  // Signing in again gives a new session. The browser keeps its PushSubscription
  // and the app registers the same endpoint again, so closed-app push returns.
  const signedInAgain = await login(server, adminId, 'correct-horse-battery');
  assert.equal((await subscribe(signedInAgain.client, endpoint)).status, 200);
  const renewed = get<{ profile_id: string; session_id: string }>(
    'SELECT profile_id, session_id FROM push_subscriptions WHERE endpoint = ?',
    endpoint,
  )!;
  assert.equal(renewed.profile_id, adminId);
  assert.notEqual(renewed.session_id, row.session_id, 'the re-login replaces the old session link');
});

test('push delivery mirrors inbox permission rules, prefs, quiet hours and drops dead endpoints', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin, body } = await setupHousehold(server);
  const adminId = body.bootstrap.me.id as string;
  const parent = await makeProfile(admin, 'Sam', 'parent');
  const child = await makeProfile(admin, 'Emma', 'child');
  const parentSession = await login(server, parent.id, '5678');
  const childSession = await login(server, child.id, '5678');
  const calls: { endpoint: string; payload: any; options: PushSendOptions }[] = [];
  let rejectEndpoint: string | null = null;
  setPushSenderForTests(async (subscription, payload, options) => {
    if (rejectEndpoint && subscription.endpoint === rejectEndpoint) {
      const error = new Error('gone') as Error & { statusCode: number };
      error.statusCode = 410;
      throw error;
    }
    calls.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload), options });
    return { statusCode: 201 };
  });
  t.after(() => setPushSenderForTests(null));

  assert.equal((await subscribe(admin, 'https://push.example.test/admin')).status, 200);
  assert.equal((await subscribe(parentSession.client, 'https://push.example.test/parent')).status, 200);
  assert.equal((await subscribe(childSession.client, 'https://push.example.test/child')).status, 200);

  const householdId = get<{ id: string }>('SELECT id FROM household')!.id;

  // A household bill reaches adults with finance access, never the child.
  createNotification({
    householdId, profileId: null, kind: 'bill_due',
    title: 'Card bill is due today', body: '$42.00', link: '/bills', dedupeKey: 'bill:push-test:1',
  });
  await flushPushQueue();
  assert.deepEqual(calls.map((call) => call.endpoint).sort(), [
    'https://push.example.test/admin',
    'https://push.example.test/parent',
  ]);
  assert.equal(calls[0]!.payload.title, 'Card bill is due today');
  assert.equal(calls[0]!.payload.url, '/bills');
  assert.equal(calls[0]!.options.contentEncoding, 'aes128gcm');
  assert.ok(calls[0]!.options.vapidDetails.privateKey, 'delivery signs with the local VAPID key');
  assert.equal(calls[0]!.options.vapidDetails.subject, getPushSubject(), 'delivery uses the configured VAPID contact');
  assert.equal(getPushSubject(), DEFAULT_PUSH_SUBJECT);

  // Turning the bill pref off stops it for that profile only.
  calls.length = 0;
  run('UPDATE profiles SET notification_prefs = ? WHERE id = ?', JSON.stringify({ bill_due: false }), parent.id);
  createNotification({
    householdId, profileId: null, kind: 'bill_due',
    title: 'Water bill is due today', body: '$30.00', link: '/bills', dedupeKey: 'bill:push-test:2',
  });
  await flushPushQueue();
  assert.deepEqual(calls.map((call) => call.endpoint), ['https://push.example.test/admin']);

  // A direct notification reaches only its own profile.
  calls.length = 0;
  createNotification({
    householdId, profileId: child.id, kind: 'message',
    title: 'New message from Sam', body: 'Dinner at six', link: '/messages', dedupeKey: 'message:push-test:1',
  });
  await flushPushQueue();
  assert.deepEqual(calls.map((call) => call.endpoint), ['https://push.example.test/child']);

  // Quiet hours hold non-urgent reminders, but never emergency messages.
  const tz = 'America/Denver';
  const now = zonedParts(new Date(), tz);
  const wrap = (minutes: number) => `${String(Math.floor(((minutes % 1440) + 1440) % 1440 / 60)).padStart(2, '0')}:${String(((minutes % 60) + 60) % 60).padStart(2, '0')}`;
  const minutes = now.hour * 60 + now.minute;
  const settings = get<{ settings: string }>('SELECT settings FROM household WHERE id = ?', householdId)!.settings;
  const parsed = JSON.parse(settings);
  parsed.quietHours = { enabled: true, start: wrap(minutes - 1), end: wrap(minutes + 1) };
  run('UPDATE household SET settings = ? WHERE id = ?', JSON.stringify(parsed), householdId);
  calls.length = 0;
  createNotification({
    householdId, profileId: null, kind: 'event_soon',
    title: 'Today: Dentist', body: null, link: '/calendar', dedupeKey: 'event:push-test:quiet',
  });
  await flushPushQueue();
  assert.equal(calls.length, 0, 'non-urgent reminder is held in quiet hours');
  createNotification({
    householdId, profileId: null, kind: 'emergency_message',
    title: 'Emergency message from Sam', body: 'Check the garage', link: '/messages', dedupeKey: 'message:push-test:emergency',
  });
  await flushPushQueue();
  assert.equal(calls.length, 3, 'emergency message overrides quiet hours');
  assert.equal(calls[0]!.options.urgency, 'high');
  parsed.quietHours.enabled = false;
  run('UPDATE household SET settings = ? WHERE id = ?', JSON.stringify(parsed), householdId);

  // A test push from Settings reaches only the caller's own browsers.
  calls.length = 0;
  const testPush = await admin.json<{ sent: number }>(await admin.post('/api/push/test', {}));
  assert.equal(testPush.sent, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.endpoint, 'https://push.example.test/admin');
  assert.equal(calls[0]!.payload.kind, 'test');

  // A 410 Gone response removes the dead subscription and still delivers to the rest.
  assert.equal((await subscribe(admin, 'https://push.example.test/admin-old')).status, 200);
  rejectEndpoint = 'https://push.example.test/admin-old';
  calls.length = 0;
  const second = await admin.json<{ sent: number; ok: boolean }>(await admin.post('/api/push/test', {}));
  assert.equal(second.sent, 1);
  assert.equal(get<{ c: number }>("SELECT COUNT(*) AS c FROM push_subscriptions WHERE endpoint = 'https://push.example.test/admin-old'")!.c, 0);
  assert.ok(adminId);
});

test('the server scheduler creates reminders without a browser open and pushes them', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  const { admin } = await setupHousehold(server);
  const calls: { endpoint: string; payload: any }[] = [];
  setPushSenderForTests(async (subscription, payload) => {
    calls.push({ endpoint: subscription.endpoint, payload: JSON.parse(payload) });
    return { statusCode: 201 };
  });
  t.after(() => setPushSenderForTests(null));
  assert.equal((await subscribe(admin, 'https://push.example.test/scheduler')).status, 200);

  const today = localDate(new Date(), 'America/Denver');
  const created = await admin.post('/api/events', {
    title: 'Scheduler check', date: today, startTime: '09:00', endTime: '10:00',
  });
  assert.equal(created.status, 201, await created.clone().text());

  runNotificationTick();
  await flushPushQueue();
  const pushed = calls.find((call) => call.payload.title === 'Today: Scheduler check');
  assert.ok(pushed, 'the scheduler generated and pushed the event reminder');
  assert.equal(pushed.payload.url, '/calendar');
  assert.ok(get<{ id: string }>("SELECT id FROM notifications WHERE kind = 'event_soon' AND title = 'Today: Scheduler check'"));
});

test('web-push encrypts the payload and signs the request with the local VAPID keys', async (t) => {
  const server = await startServer();
  t.after(() => server.close());
  await setupHousehold(server);
  const keys = getVapidKeys();
  const receiver = createECDH('prime256v1');
  receiver.generateKeys();
  const subscription = {
    endpoint: 'https://push.example.test/send/browser-keys',
    keys: {
      p256dh: receiver.getPublicKey().toString('base64url'),
      auth: randomBytes(16).toString('base64url'),
    },
  };
  const details = webpush.generateRequestDetails(
    subscription,
    JSON.stringify({ title: 'Encrypted reminder' }),
    {
      vapidDetails: { subject: getPushSubject(), publicKey: keys.publicKey, privateKey: keys.privateKey },
      TTL: 60,
      urgency: 'high',
      contentEncoding: 'aes128gcm',
    },
  );
  assert.ok(details.body && details.body.length > 0, 'payload is encrypted into a body');
  assert.equal(details.headers['Content-Encoding'], 'aes128gcm');
  assert.match(details.headers.Authorization ?? '', /^vapid t=/);
  assert.equal(Number(details.headers.TTL), 60);
  assert.equal(details.headers.Urgency, 'high');
  assert.ok(!details.body!.toString('utf8').includes('Encrypted reminder'), 'notification text is not sent in readable form');
});

test('VAPID subject defaults to a public contact and accepts operator overrides only when valid', () => {
  assert.equal(DEFAULT_PUSH_SUBJECT, 'mailto:chezburbermerch@gmail.com');
  assert.equal(normalizePushSubject(undefined), DEFAULT_PUSH_SUBJECT);
  assert.equal(normalizePushSubject('  '), DEFAULT_PUSH_SUBJECT);
  assert.equal(normalizePushSubject('mailto:family@example.org'), 'mailto:family@example.org');
  assert.equal(normalizePushSubject('https://family.example.org/contact'), 'https://family.example.org/contact');
  // Apple rejects localhost and non-URI subjects with BadJwtToken.
  assert.throws(() => normalizePushSubject('mailto:family@localhost'), /FCC_PUSH_SUBJECT/);
  assert.throws(() => normalizePushSubject('https://localhost/contact'), /FCC_PUSH_SUBJECT/);
  assert.throws(() => normalizePushSubject('http://family.example.org/contact'), /FCC_PUSH_SUBJECT/);
  assert.throws(() => normalizePushSubject('not-a-uri'), /FCC_PUSH_SUBJECT/);
  assert.throws(() => normalizePushSubject('mailto:not-an-email'), /FCC_PUSH_SUBJECT/);
});

test('quiet hours handle a window that crosses midnight', () => {
  const quiet = { enabled: true, start: '21:30', end: '07:00' };
  assert.equal(inQuietHours('America/Denver', quiet, new Date('2026-12-27T22:00:00-07:00')), true);
  assert.equal(inQuietHours('America/Denver', quiet, new Date('2026-12-27T06:59:00-07:00')), true);
  assert.equal(inQuietHours('America/Denver', quiet, new Date('2026-12-27T07:00:00-07:00')), false);
  assert.equal(inQuietHours('America/Denver', quiet, new Date('2026-12-27T12:00:00-07:00')), false);
  assert.equal(inQuietHours('America/Denver', { ...quiet, enabled: false }, new Date('2026-12-27T22:00:00-07:00')), false);
});
