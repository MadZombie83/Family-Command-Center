import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GITHUB_ISSUE_BASE,
  MAX_ISSUE_BODY,
  TRUNCATION_NOTE,
  buildIssueUrl,
  collectEnvironment,
  createErrorLog,
  defaultIssueTitle,
  formatBugReport,
  formatDiagnostics,
  installErrorCapture,
  redactSensitive,
  reportFileName,
  safeViewPath,
} from '../web/src/lib/bug-report.js';

test('redactSensitive removes private strings but keeps normal text', () => {
  const raw = [
    'Failed to load calendar',
    'mail alice@example.com',
    'url https://example.com/private?token=abc',
    'ip 192.168.1.20 and [2001:db8::1]',
    'path C:\\Users\\alice\\Documents\\household.db',
    'path /home/alice/family/calendar.json',
    'token abcdefghijklmnopqrstuvwxyz123456',
    'hex 0123456789abcdef0123',
    'share \\\\server\\household',
  ].join(' | ');
  const clean = redactSensitive(raw);
  for (const secret of [
    'alice@example.com',
    'example.com',
    '192.168.1.20',
    '2001:db8::1',
    'C:\\Users\\alice',
    '/home/alice',
    'abcdefghijklmnopqrstuvwxyz123456',
    '0123456789abcdef0123',
    '\\\\server\\household',
  ]) {
    assert.equal(clean.includes(secret), false, `still contains ${secret}`);
  }
  assert.match(clean, /^Failed to load calendar/);
  assert.match(clean, /\[redacted-email\]/);
  assert.match(clean, /\[redacted-url\]/);
  assert.match(clean, /\[redacted-ip\]/);
  assert.match(clean, /\[redacted-path\]/);
  assert.match(clean, /\[redacted-token\]/);
});

test('redactSensitive leaves user-agent and clock text alone', () => {
  const ua = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
  assert.equal(redactSensitive(ua), ua);
  assert.equal(redactSensitive('Retry at 12:34:56 after 2 tries'), 'Retry at 12:34:56 after 2 tries');
});

test('safeViewPath keeps route words and hides parameters, queries and hashes', () => {
  assert.equal(safeViewPath('/'), '/');
  assert.equal(safeViewPath('/settings/network?tab=backup#top'), '/settings/network');
  assert.equal(safeViewPath('/cookbook/recipe-42'), '/cookbook/:id');
  assert.equal(safeViewPath('/invite/secret-token-value'), '/invite/:id');
  assert.equal(safeViewPath('/frame-upload/abc123'), '/frame-upload/:id');
  assert.equal(safeViewPath('/UPPER/name@example.com'), '/:id/:id');
  assert.equal(safeViewPath(undefined), '/');
});

test('collectEnvironment uses only allowlisted readings', () => {
  const env = collectEnvironment({
    userAgent: 'TestBrowser/1.0 alice@example.com',
    platform: 'Linux',
    language: 'en-US',
    onLine: false,
    standalone: true,
    screenWidth: 1280.4,
    screenHeight: 720,
    viewportWidth: 390,
    viewportHeight: 844,
    pixelRatio: 2.5,
    path: '/messages?thread=private',
    mode: 'web',
    // Extra readings that must never be copied into the report.
    householdName: 'The Private Family',
    token: 'secret-token-value',
    localStorage: { household: 'private' },
  } as unknown as Parameters<typeof collectEnvironment>[0]);

  assert.deepEqual(env, {
    context: 'pwa',
    userAgent: 'TestBrowser/1.0 [redacted-email]',
    platform: 'Linux',
    language: 'en-US',
    online: false,
    standalone: true,
    screen: '1280x720',
    viewport: '390x844',
    pixelRatio: 3,
    view: '/messages',
  });
  assert.equal(JSON.stringify(env).includes('Private'), false);
  assert.equal(JSON.stringify(env).includes('secret-token-value'), false);
  assert.equal(collectEnvironment({ mode: 'tv', standalone: true }).context, 'tv');
  assert.equal(collectEnvironment({}).context, 'web');
  assert.equal(collectEnvironment({}).screen, 'unknown');
});

test('createErrorLog keeps the last messages, redacts and caps length', () => {
  const log = createErrorLog(3);
  log.add('first error');
  log.add('mail bob@example.com at https://example.com/a');
  log.add('path /home/bob/private/file.txt');
  log.add('token ABCDEFGHIJKLMNOPQRSTUVWXYZ012345');
  assert.equal(log.list().length, 3);
  assert.equal(log.list().some((item) => item === 'first error'), false);
  assert.equal(log.list()[0], 'mail [redacted-email] at [redacted-url]');
  assert.equal(log.list()[1], 'path [redacted-path]');
  assert.equal(log.list()[2], 'token [redacted-token]');
  log.clear();
  log.add('');
  assert.deepEqual(log.list(), []);
  log.add(`x${'y'.repeat(400)}`);
  assert.ok((log.list()[0] ?? '').length <= 200);
});

test('installErrorCapture records uncaught errors and rejections, and can be removed', () => {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const target = {
    addEventListener(type: string, listener: (event: unknown) => void) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(listener);
    },
    removeEventListener(type: string, listener: (event: unknown) => void) {
      listeners.get(type)?.delete(listener);
    },
  };
  const fire = (type: string, event: unknown) => {
    for (const listener of listeners.get(type) ?? []) listener(event);
  };
  const log = createErrorLog(5);
  const stop = installErrorCapture(target, log);
  fire('error', { message: 'Boom at /home/alice/app.js' });
  fire('unhandledrejection', { reason: new Error('Network failed for alice@example.com') });
  assert.deepEqual(log.list(), ['Boom at [redacted-path]', 'Network failed for [redacted-email]']);
  stop();
  assert.equal((listeners.get('error') ?? new Set()).size, 0);
  assert.equal((listeners.get('unhandledrejection') ?? new Set()).size, 0);
  assert.equal(installErrorCapture(undefined, log)() === undefined, true);
});

test('formatDiagnostics shows the collected fields and no household data', () => {
  const environment = collectEnvironment({
    userAgent: 'TestBrowser/1.0',
    platform: 'Linux',
    language: 'en-GB',
    onLine: true,
    screenWidth: 1024,
    screenHeight: 768,
    viewportWidth: 800,
    viewportHeight: 600,
    pixelRatio: 1,
    path: '/chores',
    mode: 'web',
  });
  const text = formatDiagnostics({
    version: '1.0.0',
    environment,
    errors: [],
    time: new Date('2026-12-22T01:02:03.000Z'),
  });
  assert.match(text, /^Family Command Center bug report$/m);
  assert.match(text, /^Version: 1\.0\.0$/m);
  assert.match(text, /^Time \(UTC\): 2026-12-22T01:02:03\.000Z$/m);
  assert.match(text, /^Context: web$/m);
  assert.match(text, /^Current view: \/chores$/m);
  assert.match(text, /^User agent: TestBrowser\/1\.0$/m);
  assert.match(text, /^Screen: 1024x768$/m);
  assert.match(text, /^Viewport: 800x600$/m);
  assert.match(text, /Recent errors:\n\(none\)/);
  for (const forbidden of ['Household', 'member', 'invite', 'token', 'localStorage', 'password']) {
    assert.equal(text.toLowerCase().includes(forbidden.toLowerCase()), false, `unexpected ${forbidden}`);
  }

  const withErrors = formatDiagnostics({
    version: '1.0.0',
    environment,
    errors: ['one', 'two', 'three', 'four', 'five', 'six at alice@example.com'],
  });
  assert.equal(withErrors.includes('\n- one'), false);
  assert.equal(withErrors.includes('\n- two'), true);
  assert.equal(withErrors.includes('\n- six at [redacted-email]'), true);
});

test('formatBugReport appends the notes under the diagnostics', () => {
  const environment = collectEnvironment({ path: '/calendar' });
  const report = formatBugReport({
    version: '1.0.0',
    environment,
    errors: ['Boom'],
    notes: '  Steps:\n1. Open calendar\n2. Press save\n',
    time: new Date('2026-12-22T01:02:03.000Z'),
  });
  const diagnostics = formatDiagnostics({
    version: '1.0.0',
    environment,
    errors: ['Boom'],
    time: new Date('2026-12-22T01:02:03.000Z'),
  });
  assert.ok(report.startsWith(diagnostics));
  assert.match(report, /What happened \(added by the user\):\nSteps:\n1\. Open calendar\n2\. Press save\n/);
  assert.match(report, /Nothing was sent automatically\.$/);
  const empty = formatBugReport({ version: '1.0.0', environment });
  assert.match(empty, /What happened \(added by the user\):\n\(not provided\)/);
  const long = formatBugReport({ version: '1.0.0', environment, notes: 'z'.repeat(5000) });
  assert.ok(long.length < 5000 + 2000);
  assert.equal(long.includes('z'.repeat(4001)), false);
});

test('defaultIssueTitle uses the first line and redacts long tokens', () => {
  assert.equal(defaultIssueTitle(''), '[Bug] Bug report');
  assert.equal(defaultIssueTitle('\n  Calendar will not save  \nmore detail'), '[Bug] Calendar will not save');
  assert.equal(defaultIssueTitle('token ABCDEFGHIJKLMNOPQRSTUVWXYZ012345'), '[Bug] token [redacted-token]');
  assert.ok(defaultIssueTitle('a'.repeat(200)).length <= 76);
});

test('buildIssueUrl encodes the report and caps the body length', () => {
  const url = buildIssueUrl({
    title: '[Bug] Save & close',
    body: 'Report body with spaces & symbols\n/v1?x=1',
  });
  assert.ok(url.startsWith(`${GITHUB_ISSUE_BASE}?title=`));
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('title'), '[Bug] Save & close');
  assert.equal(parsed.searchParams.get('body'), 'Report body with spaces & symbols\n/v1?x=1');

  const huge = buildIssueUrl({ title: 'Big', body: 'a'.repeat(MAX_ISSUE_BODY + 500) });
  const body = new URL(huge).searchParams.get('body') ?? '';
  assert.ok(body.length <= MAX_ISSUE_BODY);
  assert.ok(body.endsWith(TRUNCATION_NOTE));
  assert.equal(body.includes('a'.repeat(MAX_ISSUE_BODY + 1)), false);

  const small = buildIssueUrl({ title: 'Small', body: 'b'.repeat(300), maxBody: 250 });
  const smallBody = new URL(small).searchParams.get('body') ?? '';
  assert.ok(smallBody.length <= 250);
  assert.ok(smallBody.endsWith(TRUNCATION_NOTE));
  assert.equal(new URL(small).searchParams.get('title'), 'Small');
});

test('reportFileName uses the app slug, safe version and UTC stamp', () => {
  assert.equal(
    reportFileName('1.0.0', new Date('2026-12-22T01:02:03.004Z')),
    'bug-report-family-command-center-1.0.0-20261222T010203Z.txt',
  );
  assert.equal(
    reportFileName('1.0 beta/2', new Date('2026-12-22T01:02:03.004Z')),
    'bug-report-family-command-center-1.0-beta-2-20261222T010203Z.txt',
  );
});
