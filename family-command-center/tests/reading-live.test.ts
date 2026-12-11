import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import dns from 'node:dns';
import test from 'node:test';
import { client, setupHousehold, startServer, type TestServer } from './helpers.js';

dns.setDefaultResultOrder('ipv4first');

/**
 * Optional live contract check against a real Carribrary server.
 *
 * The normal test suite uses tests/reading.test.ts. Set
 * CARRIBRARY_LIVE_MANIFEST to the JSON written by
 * `HomeLibrary.Tests --prepare-reader-link-live` and trust that server's test
 * CA with NODE_EXTRA_CA_CERTS to run this check.
 */
const manifestPath = process.env.CARRIBRARY_LIVE_MANIFEST ?? '';
const manifest = manifestPath
  ? JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      serverUrl: string;
      readers: { name: string; code: string; title: string; copyId: string }[];
    }
  : null;
const liveDir = manifestPath ? dirname(manifestPath) : '';

function carribraryLinkRevoked(copyId: string): boolean | null {
  const db = new DatabaseSync(join(liveDir, 'reader-links.sqlite'), { readOnly: true });
  try {
    const row = db.prepare(
      'SELECT l.revoked FROM links l JOIN progress p ON p.reader = l.reader WHERE p.copy = ? ORDER BY l.created DESC LIMIT 1',
    ).get(copyId) as { revoked: number } | undefined;
    return row ? row.revoked !== 0 : null;
  } finally {
    db.close();
  }
}

function carribraryProgress(copyId: string): { current: number; revision: number } | null {
  const db = new DatabaseSync(join(liveDir, 'reader-links.sqlite'), { readOnly: true });
  try {
    const row = db.prepare('SELECT current, revision FROM progress WHERE copy = ?').get(copyId) as
      | { current: number; revision: number }
      | undefined;
    return row ?? null;
  } finally {
    db.close();
  }
}

function carribraryTrackerPage(copyId: string): number | null {
  const db = new DatabaseSync(join(liveDir, 'library.sqlite'), { readOnly: true });
  try {
    const row = db.prepare('SELECT data FROM library WHERE id = 1').get() as { data: string } | undefined;
    if (!row) return null;
    const state = JSON.parse(row.data) as { readingEntries?: { copyId: string; currentPage: number }[] };
    return state.readingEntries?.find((entry) => entry.copyId === copyId)?.currentPage ?? null;
  } finally {
    db.close();
  }
}

test('real Carribrary contract links two independent FCC households', {
  skip: !manifest && 'Set CARRIBRARY_LIVE_MANIFEST to run the live check.',
  timeout: 60_000,
}, async (t) => {
  if (!manifest) return;
  assert.ok(manifest.readers.length >= 2, 'manifest has two readers');
  let householdA: TestServer | undefined;
  let householdB: TestServer | undefined;
  t.after(async () => {
    await householdA?.close().catch(() => undefined);
    await householdB?.close().catch(() => undefined);
  });

  householdA = await startServer();
  const setupA = await setupHousehold(householdA);
  const adminA = client(householdA, setupA.cookie);
  const [ada, bea] = manifest.readers;
  const previewA = await adminA.post('/api/reading/link/preview', {
    serverUrl: manifest.serverUrl,
    code: ada.code,
  });
  assert.equal(previewA.status, 200, await previewA.clone().text());
  const linkedA = await adminA.post('/api/reading/link', {
    previewId: ((await previewA.json()) as { previewId: string }).previewId,
  });
  assert.equal(linkedA.status, 200, await linkedA.clone().text());
  const readA = (await linkedA.json()) as any;
  assert.equal(readA.entries[0].title, ada.title);
  assert.equal(readA.entries[0].dueDate, '2099-01-15');

  const requestId = 'live_reading_0001';
  const saved = await adminA.post('/api/reading/progress', {
    entryId: readA.entries[0].entryId,
    currentPage: 42,
    requestId,
  });
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.equal(((await saved.json()) as any).committed, true);
  const afterUpdate = carribraryProgress(ada.copyId);
  assert.equal(afterUpdate?.current, 42, 'FCC update reached the Carribrary link revision');
  assert.equal(carribraryTrackerPage(ada.copyId), 42, 'FCC update reached Carribrary ReadingEntries');

  const repeated = await adminA.post('/api/reading/progress', {
    entryId: readA.entries[0].entryId,
    currentPage: 42,
    requestId,
  });
  assert.equal(repeated.status, 200);
  assert.equal(((await repeated.json()) as any).replayed, true);
  assert.equal(carribraryProgress(ada.copyId)?.revision, afterUpdate?.revision, 'repeat did not advance Carribrary');

  const reused = await adminA.post('/api/reading/link/preview', { serverUrl: manifest.serverUrl, code: ada.code });
  assert.equal(reused.status, 400, 'one-time code cannot be reused');

  await householdA.close();

  householdB = await startServer();
  const setupB = await setupHousehold(householdB);
  const adminB = client(householdB, setupB.cookie);
  const previewB = await adminB.post('/api/reading/link/preview', {
    serverUrl: manifest.serverUrl,
    code: bea.code,
  });
  assert.equal(previewB.status, 200, await previewB.clone().text());
  const linkedB = await adminB.post('/api/reading/link', {
    previewId: ((await previewB.json()) as { previewId: string }).previewId,
  });
  assert.equal(linkedB.status, 200, await linkedB.clone().text());
  const readB = (await linkedB.json()) as any;
  assert.equal(readB.entries[0].title, bea.title);
  assert.equal(readB.entries.some((entry: any) => entry.title === ada.title), false, 'household B sees only its reader');

  const disconnected = await adminB.del('/api/reading/link');
  assert.equal(disconnected.status, 200);
  assert.equal(((await disconnected.json()) as any).revokedRemotely, true, 'FCC confirmed the remote revoke');
  assert.equal(carribraryLinkRevoked(bea.copyId), true, 'FCC disconnect revokes its token in Carribrary');
  assert.equal(carribraryProgress(bea.copyId)?.current, 0, 'FCC disconnect does not delete Carribrary progress');

  await householdB.close();

  householdA = await startServer({ dir: householdA.dir });
  const reloaded = client(householdA, setupA.cookie);
  const afterRestart = (await (await reloaded.get('/api/reading')).json()) as any;
  assert.equal(afterRestart.linked, true);
  assert.equal(afterRestart.entries[0].currentPage, 42);
});
