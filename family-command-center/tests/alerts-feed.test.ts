import test from 'node:test';
import assert from 'node:assert/strict';
import type { AlertsSnapshot, HouseholdAlert } from '../shared/alerts.js';

// The banner, the alert-driven sky and the Alerts page share one feed. These
// tests hold it to one snapshot, one request in flight and one poll however
// many screens read it. The module is loaded by a computed path because it is
// browser code typechecked by the server's Node-only tsconfig.
const MODULE = '../web/src/lib/alerts-feed.js';
const { createAlertsFeed } = await import(MODULE) as FeedModule;

interface FeedState {
  data: AlertsSnapshot | null;
  error: { message: string } | null;
}

interface Feed {
  subscribe(listener: () => void): () => void;
  getSnapshot(): FeedState;
  refresh(): Promise<void>;
  replace(data: AlertsSnapshot): void;
  activate(): () => void;
}

interface FeedModule {
  createAlertsFeed(options: {
    load: () => Promise<AlertsSnapshot>;
    target: FakeWindow;
  }): Feed;
}

/** A window stand-in: manual timers and event dispatch. */
class FakeWindow extends EventTarget {
  private nextTimer = 1;
  readonly timers = new Map<number, () => void>();

  setInterval(handler: () => void): number {
    const id = this.nextTimer++;
    this.timers.set(id, handler);
    return id;
  }
  clearInterval(id: number): void {
    this.timers.delete(id);
  }
  tick(): void {
    for (const handler of [...this.timers.values()]) handler();
  }
  change(scopes: string[]): void {
    const event = new Event('fcc:change');
    Object.defineProperty(event, 'detail', { value: { scopes } });
    this.dispatchEvent(event);
  }
}

const alert = (overrides: Partial<HouseholdAlert> = {}): HouseholdAlert => ({
  id: 'urn:oid:feed-test',
  event: 'Flood Warning',
  headline: 'Flood Warning issued',
  description: '',
  instruction: '',
  severity: 'Severe',
  certainty: 'Likely',
  urgency: 'Immediate',
  category: 'Met',
  area: 'Boulder County',
  senderName: 'NWS Denver/Boulder CO',
  effective: null,
  expires: null,
  ends: null,
  locations: [],
  firstSeen: '',
  lastSeen: '',
  ...overrides,
});

const snapshot = (alerts: HouseholdAlert[] = []): AlertsSnapshot => ({
  configured: true,
  locations: [],
  alerts,
  updatedAt: null,
  stale: false,
  error: null,
  source: 'NWS',
});

interface Pending {
  resolve: (value: AlertsSnapshot) => void;
  reject: (failure: unknown) => void;
}

/** A load that answers only when the test says so. */
function controllable() {
  const calls: Pending[] = [];
  const load = () => new Promise<AlertsSnapshot>((resolve, reject) => {
    calls.push({ resolve, reject });
  });
  return { calls, load };
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A feed over a fake window whose loads the test releases by hand. */
const setup = () => {
  const target = new FakeWindow();
  const source = controllable();
  return { target, source, feed: createAlertsFeed({ load: source.load, target }) };
};

test('every reader shares one snapshot, one request and one poll', async () => {
  const { target, source, feed } = setup();
  let bannerUpdates = 0;
  let pageUpdates = 0;
  feed.subscribe(() => bannerUpdates += 1);
  feed.subscribe(() => pageUpdates += 1);

  const releaseBanner = feed.activate();
  const releaseSky = feed.activate();
  const releasePage = feed.activate();
  assert.equal(source.calls.length, 1, 'three readers share the first request');
  assert.equal(target.timers.size, 1, 'three readers share one poll timer');

  const payload = snapshot([alert()]);
  source.calls[0].resolve(payload);
  await settle();

  assert.equal(bannerUpdates, 1);
  assert.equal(pageUpdates, 1);
  assert.equal(feed.getSnapshot().data, payload, 'every reader holds the same object');

  target.tick();
  assert.equal(source.calls.length, 2, 'one poll ticks one request, not one per reader');
  source.calls[1].resolve(payload);
  await settle();

  releaseBanner();
  assert.equal(target.timers.size, 1, 'polling continues while any reader remains');
  releaseSky();
  releasePage();
  assert.equal(target.timers.size, 0, 'the timer stops with the last reader');
  target.tick();
  assert.equal(source.calls.length, 2, 'an inactive feed does not poll');
});

test('a burst of refresh requests shares the request already in flight', async () => {
  const { source, feed } = setup();
  feed.activate();

  const checkNow = feed.refresh();
  const broadcast = feed.refresh();
  assert.equal(source.calls.length, 1, 'the burst shares the open request');

  source.calls[0].resolve(snapshot());
  await Promise.all([checkNow, broadcast]);
  await settle();
  assert.equal(source.calls.length, 2, 'the burst asks for one trailing read');

  const payload = snapshot();
  source.calls[1].resolve(payload);
  await settle();
  assert.equal(feed.getSnapshot().data, payload);
});

test('returning to the feed fetches past an older open request', async () => {
  const { source, feed } = setup();
  const release = feed.activate();
  release();
  feed.activate();
  assert.equal(source.calls.length, 1, 'the old read is still the only one');

  const stale = snapshot([alert({ id: 'urn:oid:before-leaving' })]);
  source.calls[0].resolve(stale);
  await settle();
  assert.equal(source.calls.length, 2, 'a fresh read follows the old one');

  const fresh = snapshot([alert({ id: 'urn:oid:after-returning' })]);
  source.calls[1].resolve(fresh);
  await settle();
  assert.equal(feed.getSnapshot().data, fresh, 'the reactivated feed ends on the newer snapshot');
});

test('a failed poll keeps the last official copy and clears on the next success', async () => {
  const { target, source, feed } = setup();
  feed.activate();

  const payload = snapshot([alert()]);
  source.calls[0].resolve(payload);
  await settle();

  target.tick();
  source.calls[1].reject(new Error('NWS is unreachable'));
  await settle();

  assert.equal(feed.getSnapshot().data, payload, 'the last official copy stays on screen');
  assert.equal(feed.getSnapshot().error?.message, 'NWS is unreachable');

  target.tick();
  source.calls[2].resolve(payload);
  await settle();
  assert.equal(feed.getSnapshot().error, null, 'a successful poll clears the outage');
});

test('server broadcasts refresh the shared feed only for alert changes', async () => {
  const { target, source, feed } = setup();
  feed.activate();
  source.calls[0].resolve(snapshot());
  await settle();

  target.change(['messages']);
  assert.equal(source.calls.length, 1, 'an unrelated scope does not reload alerts');

  target.change(['alerts']);
  assert.equal(source.calls.length, 2);

  source.calls[1].resolve(snapshot());
  await settle();
  target.change(['all']);
  assert.equal(source.calls.length, 3);

  source.calls[2].resolve(snapshot());
  await settle();

  target.dispatchEvent(new Event('fcc:resync'));
  assert.equal(source.calls.length, 4);
  source.calls[3].resolve(snapshot());
  await settle();

  target.dispatchEvent(new Event('online'));
  assert.equal(source.calls.length, 5);
  source.calls[4].resolve(snapshot());
  await settle();
});

test('a broadcast during a poll runs one trailing refresh', async () => {
  const { target, source, feed } = setup();
  feed.activate();
  source.calls[0].resolve(snapshot());
  await settle();

  target.tick();
  assert.equal(source.calls.length, 2, 'the poll is open');
  target.change(['alerts']);
  target.change(['alerts']);
  assert.equal(source.calls.length, 2, 'events wait for the request already in flight');

  const fresh = snapshot([alert({ id: 'urn:oid:newer' })]);
  source.calls[1].resolve(snapshot());
  await settle();
  assert.equal(source.calls.length, 3, 'the events share one trailing refresh');

  source.calls[2].resolve(fresh);
  await settle();
  assert.equal(feed.getSnapshot().data, fresh, 'the newer broadcast is not dropped');
});

test('a deactivated feed starts no trailing refresh', async () => {
  const { target, source, feed } = setup();
  const release = feed.activate();
  source.calls[0].resolve(snapshot());
  await settle();

  target.tick();
  target.change(['alerts']);
  release();
  source.calls[1].resolve(snapshot());
  await settle();
  assert.equal(source.calls.length, 2, 'the last reader leaving cancels the queued refresh');

  feed.activate();
  assert.equal(source.calls.length, 3, 'returning to the feed asks for a current snapshot');
});

test('a checked snapshot cannot be overwritten by an older poll', async () => {
  const { target, source, feed } = setup();
  feed.activate();
  assert.equal(source.calls.length, 1, 'the first poll is open');

  const checked = snapshot([alert({ id: 'urn:oid:checked' })]);
  feed.replace(checked);
  assert.equal(feed.getSnapshot().data, checked);

  source.calls[0].resolve(snapshot());
  await settle();
  assert.equal(feed.getSnapshot().data, checked, 'the older answer is ignored');

  target.tick();
  source.calls[1].resolve(snapshot());
  await settle();
  assert.equal(feed.getSnapshot().data?.alerts.length, 0, 'a later poll still updates the feed');
});
