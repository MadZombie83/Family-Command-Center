#!/usr/bin/env node
/**
 * A short load and soak check against a running household server.
 *
 *   FCC_SOAK_SECRET=1234 node scripts/soak.mjs --base http://localhost:8123 --seconds 30
 *
 * It signs in like a browser, then mixes the reads the dashboard and main pages
 * make with periodic grocery writes, and prints latency percentiles and error
 * counts. Exit status is non-zero if anything failed or p95 exceeded the budget,
 * so it can be used before a release or from cron.
 *
 * Options: --base, --user, --secret, --seconds, --concurrency, --max-p95 (ms).
 */
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    base: { type: 'string', default: process.env.FCC_SOAK_BASE ?? 'http://localhost:8123' },
    user: { type: 'string', default: process.env.FCC_SOAK_USER ?? '' },
    secret: { type: 'string', default: process.env.FCC_SOAK_SECRET ?? '' },
    seconds: { type: 'string', default: '20' },
    concurrency: { type: 'string', default: '4' },
    'max-p95': { type: 'string', default: '750' },
  },
});

const base = values.base.replace(/\/$/, '');
const seconds = Math.max(5, Number(values.seconds) || 20);
const concurrency = Math.min(16, Math.max(1, Number(values.concurrency) || 4));
const maxP95 = Math.max(50, Number(values['max-p95']) || 750);

function fail(message) {
  console.error(`soak: ${message}`);
  process.exit(2);
}

if (!values.secret) fail('pass --secret or set FCC_SOAK_SECRET (the PIN/password of an administrator)');

const json = (path, init = {}) => fetch(`${base}${path}`, init);

const bootstrap = await json('/api/bootstrap');
if (!bootstrap.ok) fail(`cannot read /api/bootstrap (HTTP ${bootstrap.status}); is the server running?`);
const boot = await bootstrap.json();
const profiles = boot.loginProfiles ?? [];
const profile = values.user
  ? profiles.find((item) => item.displayName.toLowerCase() === values.user.toLowerCase())
  : profiles.find((item) => item.role === 'admin') ?? profiles[0];

if (!profile) fail(values.user ? `no profile named "${values.user}"` : 'no profiles are available to sign in');

const login = await json('/api/auth/login', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ profileId: profile.id, secret: values.secret, device: 'web' }),
});
if (!login.ok) fail(`sign-in failed for ${profile.displayName} (HTTP ${login.status}); check the secret`);

const cookie = (login.headers.getSetCookie?.() ?? []).join('; ').split('; ')[0];
if (!cookie) fail('the server did not set a session cookie');

const headers = { cookie, 'content-type': 'application/json' };
const today = new Date().toISOString().slice(0, 10);
const range = `from=${today}&to=${today}`;

const reads = [
  ['dashboard', () => json('/api/dashboard', { headers })],
  ['events', () => json(`/api/events?${range}`, { headers })],
  ['chores', () => json(`/api/chores?${range}`, { headers })],
  ['groceries', () => json('/api/groceries', { headers })],
  ['settings', () => json('/api/settings', { headers })],
  ['notifications', () => json('/api/notifications', { headers })],
];

let writeSequence = 0;
async function writeCycle() {
  writeSequence += 1;
  const name = `Soak check ${Date.now()}-${writeSequence}`;
  const created = await json('/api/groceries/items', {
    method: 'POST',
    headers,
    body: JSON.stringify({ name }),
  });
  if (!created.ok) return created;
  const { item } = await created.json();
  return json(`/api/groceries/items/${item.id}`, { method: 'DELETE', headers });
}

const stopAt = Date.now() + seconds * 1000;
const durations = [];
const statuses = new Map();
const failures = [];
let requests = 0;

async function worker(workerIndex) {
  let iteration = 0;
  while (Date.now() < stopAt) {
    iteration += 1;
    const isWrite = iteration % 20 === workerIndex + 1;
    const label = isWrite ? 'grocery-write' : reads[(iteration + workerIndex) % reads.length][0];
    const started = performance.now();
    try {
      const response = isWrite
        ? await writeCycle()
        : await reads[(iteration + workerIndex) % reads.length][1]();
      const elapsed = performance.now() - started;
      // Read the body so serialisation and transfer are part of the measurement.
      await response.arrayBuffer();
      requests += 1;
      durations.push(elapsed);
      statuses.set(response.status, (statuses.get(response.status) ?? 0) + 1);
      if (!response.ok) failures.push(`${label}: HTTP ${response.status}`);
    } catch (error) {
      const elapsed = performance.now() - started;
      requests += 1;
      durations.push(elapsed);
      failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

console.log(
  `soak: ${profile.displayName} on ${base}, ${concurrency} workers for ${seconds}s (reads + grocery writes)`,
);
await Promise.all(Array.from({ length: concurrency }, (_, index) => worker(index)));

durations.sort((a, b) => a - b);
const percentile = (p) => durations[Math.min(durations.length - 1, Math.floor((durations.length - 1) * p))] ?? 0;
const summary = {
  requests,
  requestsPerSecond: Number((requests / seconds).toFixed(1)),
  p50: Number(percentile(0.5).toFixed(1)),
  p95: Number(percentile(0.95).toFixed(1)),
  p99: Number(percentile(0.99).toFixed(1)),
  max: Number((durations[durations.length - 1] ?? 0).toFixed(1)),
  statuses: Object.fromEntries([...statuses].sort((a, b) => a[0] - b[0])),
  failures: failures.length,
  samples: failures.slice(0, 5),
};

console.log(
  `soak: ${summary.requests} requests, ${summary.requestsPerSecond}/s, ` +
    `p50 ${summary.p50}ms, p95 ${summary.p95}ms, p99 ${summary.p99}ms, max ${summary.max}ms, ` +
    `failures ${summary.failures}`,
);
console.log(`soak: ${JSON.stringify(summary)}`);

if (failures.length > 0) {
  console.error(`soak: ${failures.length} request(s) failed; first: ${failures.slice(0, 3).join(' | ')}`);
  process.exit(1);
}
if (summary.p95 > maxP95) {
  console.error(`soak: p95 ${summary.p95}ms exceeded the ${maxP95}ms budget`);
  process.exit(1);
}
