import assert from 'node:assert/strict';
import test from 'node:test';
import { client, login, setupHousehold, startServer, type TestServer } from './helpers.js';
import { all, run } from '../server/db.js';
import { normalizeReaderOrigin } from '../server/services/reading.js';
import { startFakeCarribrary, type FakeReader } from './fake-carribrary.js';

async function addProfile(server: TestServer, cookie: string, name = 'Bea Reader'): Promise<{ id: string; name: string }> {
  const admin = client(server, cookie);
  const created = await admin.post('/api/profiles', {
    displayName: name,
    role: 'child',
    avatar: '📚',
    pin: '2468',
  });
  assert.ok([200, 201].includes(created.status), await created.clone().text());
  const list = await admin.get('/api/profiles');
  const body = (await list.json()) as { profiles: { id: string; displayName: string }[] };
  const profile = body.profiles.find((item) => item.displayName === name);
  assert.ok(profile, 'second household reader exists');
  return { id: profile.id, name: profile.displayName };
}

test('two independent households link one Carribrary with private two-way progress', { timeout: 90_000 }, async (t) => {
  const carribrary = await startFakeCarribrary();
  let householdA!: TestServer;
  let householdB!: TestServer;
  t.after(async () => {
    await householdA?.close().catch(() => undefined);
    await householdB?.close().catch(() => undefined);
    await carribrary.close();
  });
  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const a1: FakeReader = {
    id: 'reader-a1', name: 'Ada Reader', annualGoal: 12,
    // A reader who allowed progress plus each extra permission separately.
    scopes: ['reading:read', 'reading:write', 'reading:ratings', 'reading:goal', 'circulation:read', 'circulation:holds'],
    entries: new Map([['ea1', {
      entryId: 'ea1', copyId: 'BK-0001', title: 'The Lantern Keeper', author: 'Mara Vale',
      coverUrl: `${carribrary.base}/cover-redirect`,
      status: 'reading', currentPage: 10, totalPages: 100, revision: 1,
      updatedAt: '2026-12-01T12:00:00.000Z', dueDate: tomorrow, rating: 4,
      startedDate: '2026-11-20',
      sessions: [{ id: 'es1', startedDate: '2026-11-20', finishedDate: '2026-11-30', currentPage: 60, totalPages: 100, rating: 0 }],
    }]]),
    loans: [{
      loanId: 'loan-a1', copyId: 'BK-0001', title: 'The Lantern Keeper', author: 'Mara Vale',
      coverUrl: `${carribrary.base}/cover.png`,
      checkoutDate: today, dueDate: tomorrow, returnedDate: '', overdue: false, renewalCount: 0,
    }],
    holds: [{ holdId: 'hold-a1', requestId: 'request-a1', copyId: 'BK-0002', title: 'River Maps', author: 'Jon Reed', stage: 'ready', status: 'approved', createdAt: '2026-12-01T12:00:00.000Z' }],
  };
  const a2: FakeReader = {
    id: 'reader-a2', name: 'Bea Reader',
    entries: new Map([['loan:loan-a2', {
      entryId: 'loan:loan-a2', copyId: 'BK-0002', title: 'River Maps', author: 'Jon Reed',
      status: 'reading', currentPage: 0, totalPages: 80, revision: 1,
      updatedAt: '2026-12-02T12:00:00.000Z', dueDate: '',
    }]]),
  };
  const b1: FakeReader = {
    id: 'reader-b1', name: 'Friend Reader',
    // Progress only. The fake still answers with a goal, a rating and a loan,
    // the way a Carribrary server would; FCC must not copy any of them.
    scopes: ['reading:read', 'reading:write'],
    annualGoal: 30,
    entries: new Map([['eb1', {
      entryId: 'eb1', copyId: 'BK-0009', title: 'A Friend’s Book', author: 'Sam Cole',
      status: 'reading', currentPage: 5, totalPages: 50, revision: 1,
      updatedAt: '2026-12-03T12:00:00.000Z', dueDate: '2026-12-31', rating: 5,
      startedDate: '2026-12-01',
      sessions: [{ id: 'b-s1', startedDate: '2026-12-01', finishedDate: '2026-12-02', currentPage: 20, totalPages: 50, rating: 0 }],
    }]]),
    loans: [{
      loanId: 'loan-b1', copyId: 'BK-0009', title: 'A Friend’s Book', author: 'Sam Cole', coverUrl: '',
      checkoutDate: today, dueDate: tomorrow, returnedDate: '', overdue: false, renewalCount: 0,
    }],
    holds: [{ holdId: 'hold-b1', requestId: 'request-b1', copyId: 'BK-0010', title: 'Private Hold', author: 'Sam Cole', stage: 'ready', status: 'approved', createdAt: '2026-12-01T12:00:00.000Z' }],
  };
  carribrary.readers.set(a1.id, a1);
  carribrary.readers.set(a2.id, a2);
  carribrary.readers.set(b1.id, b1);
  carribrary.makeCode(a1.id, 'AAAA1111');
  carribrary.makeCode(a2.id, 'BBBB2222');
  carribrary.makeCode(b1.id, 'CCCC3333');
  carribrary.makeCode(a1.id, 'DDDD4444', Date.now() - 1000);

  // ---- Household A: one server, two separate household readers ----------
  householdA = await startServer();
  let setupA = await setupHousehold(householdA);
  const adminA = client(householdA, setupA.cookie);

  const expired = await adminA.post('/api/reading/link/preview', {
    serverUrl: carribrary.base,
    code: 'DDDD-4444',
  });
  assert.equal(expired.status, 400, 'expired code is refused');

  const previewA = await adminA.post('/api/reading/link/preview', {
    serverUrl: carribrary.base,
    code: 'AAAA-1111',
  });
  assert.equal(previewA.status, 200, await previewA.clone().text());
  const previewABody = (await previewA.json()) as { previewId: string; reader: { name: string }; profile: { name: string }; serverUrl: string };
  assert.equal(previewABody.reader.name, 'Ada Reader');
  assert.equal(previewABody.profile.name, 'Derrick');
  assert.equal(previewABody.serverUrl, carribrary.base);

  const linkedA = await adminA.post('/api/reading/link', { previewId: previewABody.previewId });
  assert.equal(linkedA.status, 200, await linkedA.clone().text());
  let readingA = (await linkedA.json()) as any;
  assert.equal(readingA.linked, true);
  assert.equal(readingA.reader.name, 'Ada Reader');
  assert.equal(readingA.entries.length, 1);
  assert.equal(readingA.entries[0].title, 'The Lantern Keeper');
  assert.equal(readingA.entries[0].dueDate, tomorrow);
  assert.equal(readingA.entries[0].rating, 4);
  assert.equal(readingA.entries[0].sessions.length, 1, 'Carribrary reading sessions reach FCC without notes');
  assert.equal(readingA.annualGoal, 12);
  assert.equal(readingA.loans[0].dueDate, tomorrow);
  assert.equal(readingA.holds[0].stage, 'ready');
  assert.equal(readingA.entries[0].coverUrl, `${carribrary.base}/cover-redirect`, 'the cover address reaches FCC with its title');
  assert.ok(!JSON.stringify(readingA).includes('token'), 'the reader token is never returned to the browser');
  const linkedCover = await adminA.get('/api/reading/cover/ea1');
  assert.equal(linkedCover.status, 200, 'the linked reader receives the cover through FCC, including a redirect');
  assert.match(linkedCover.headers.get('cache-control') ?? '', /no-store/, 'a private cover is never kept in the browser cache');
  assert.match(linkedCover.headers.get('content-type') ?? '', /^image\/png/);
  assert.ok((await linkedCover.arrayBuffer()).byteLength > 20, 'the cover has image bytes');
  const linkedLoanCover = await adminA.get('/api/reading/loan-cover/loan-a1');
  assert.equal(linkedLoanCover.status, 200, 'a loan with the loan grant shows its cover');
  assert.match(linkedLoanCover.headers.get('content-type') ?? '', /^image\/png/);
  assert.ok((await linkedLoanCover.arrayBuffer()).byteLength > 20, 'the loan cover has image bytes');
  run('UPDATE reading_cache SET cover_url = ? WHERE entry_id = ?', `${carribrary.base}/cover.txt`, 'ea1');
  assert.equal((await adminA.get('/api/reading/cover/ea1')).status, 404, 'a non-image response is refused');
  run('UPDATE reading_cache SET cover_url = ? WHERE entry_id = ?', `${carribrary.base}/cover-big.png`, 'ea1');
  assert.equal((await adminA.get('/api/reading/cover/ea1')).status, 404, 'an oversized cover is refused');
  run('UPDATE reading_cache SET cover_url = ? WHERE entry_id = ?', carribrary.base.replace('127.0.0.1', 'localhost') + '/cover.png', 'ea1');
  assert.equal((await adminA.get('/api/reading/cover/ea1')).status, 404, 'a home-network image on a different host is refused');
  run('UPDATE reading_cache SET cover_url = ? WHERE entry_id = ?', `${carribrary.base}/cover-redirect`, 'ea1');
  const linkedMark = await adminA.get('/api/reading/library-icon');
  assert.equal(linkedMark.status, 200, 'the connected library mark is shown with the library name');
  assert.match(linkedMark.headers.get('content-type') ?? '', /^image\/png/);
  assert.ok((await linkedMark.arrayBuffer()).byteLength > 20, 'the library mark has image bytes');
  const profileA = setupA.body.bootstrap.me.id as string;
  const dueNotes = () => all<{ id: string }>("SELECT id FROM notifications WHERE profile_id = ? AND kind = 'reading_due'", profileA).length;
  assert.equal(dueNotes(), 1, 'a due-tomorrow loan creates one private reminder');
  await adminA.get('/api/reading');
  assert.equal(dueNotes(), 1, 'repeated sync does not duplicate the reminder');
  a1.loans![0].returnedDate = today;
  a1.loans![0].overdue = false;
  await adminA.get('/api/reading');
  assert.equal(dueNotes(), 0, 'returning the book resolves the reminder');
  a1.loans![0].returnedDate = '';
  await adminA.get('/api/reading');
  assert.equal(dueNotes(), 1, 'renewing or rechecking out the book restores its reminder');

  const reused = await adminA.post('/api/reading/link/preview', { serverUrl: carribrary.base, code: 'AAAA-1111' });
  assert.equal(reused.status, 400, 'a claimed code cannot be used again');

  const bea = await addProfile(householdA, setupA.cookie);
  const beaLogin = await login(householdA, bea.id, '2468');
  const childSelf = await beaLogin.client.post('/api/reading/link/preview', { serverUrl: carribrary.base, code: 'DDDD-4444' });
  assert.equal(childSelf.status, 403, 'a child cannot create a Carribrary link without a parent');
  const previewA2 = await adminA.post('/api/reading/link/preview', {
    serverUrl: carribrary.base, code: 'BBBB-2222', profileId: bea.id,
  });
  assert.equal(previewA2.status, 200, await previewA2.clone().text());
  assert.equal(((await previewA2.clone().json()) as any).profile.name, 'Bea Reader', 'a parent authorizes the child profile');
  const linkedA2 = await adminA.post('/api/reading/link', {
    previewId: ((await previewA2.json()) as { previewId: string }).previewId, profileId: bea.id,
  });
  assert.equal(linkedA2.status, 200, await linkedA2.clone().text());
  const readingA2 = (await (await beaLogin.client.get('/api/reading')).json()) as any;
  assert.deepEqual(readingA2.entries.map((entry: any) => entry.title), ['River Maps']);
  assert.equal(readingA2.entries[0].dueDate, null, 'no due date is invented');
  assert.equal(readingA2.entries[0].entryId, 'loan:loan-a2', 'a current loan without a reading entry is shown');
  const loanPage = await beaLogin.client.post('/api/reading/progress', {
    entryId: 'loan:loan-a2', currentPage: 20, requestId: 'bea_reading_0001',
  });
  assert.equal(loanPage.status, 200, await loanPage.clone().text());
  const loanPageBody = (await loanPage.json()) as any;
  assert.equal(loanPageBody.entry.entryId, 'real:loan-a2', 'the first page save creates the real Carribrary entry');
  const cachedBook = all<{ entry_id: string }>('SELECT entry_id FROM reading_cache WHERE copy_id = ?', 'BK-0002');
  assert.equal(cachedBook.length, 1, 'the real entry replaces the temporary loan row in the FCC cache');
  assert.equal(cachedBook[0].entry_id, 'real:loan-a2');
  const loanRepeat = await beaLogin.client.post('/api/reading/progress', {
    entryId: 'loan:loan-a2', currentPage: 20, requestId: 'bea_reading_0001',
  });
  assert.equal(loanRepeat.status, 200, await loanRepeat.clone().text());
  const loanRepeatBody = (await loanRepeat.json()) as any;
  assert.equal(loanRepeatBody.replayed, true, 'a retry with the old temporary ID returns the saved result');
  assert.equal(loanRepeatBody.entry.entryId, 'real:loan-a2');

  readingA = (await (await adminA.get('/api/reading')).json()) as any;
  assert.equal(readingA.entries[0].title, 'The Lantern Keeper', 'two household readers stay separate');

  // Once the cache policy expires, a due reminder must not keep the hidden title.
  const staleAt = new Date(Date.now() - 20 * 60_000).toISOString();
  run('UPDATE reader_links SET last_verified_at = ? WHERE profile_id = ?', staleAt, profileA);
  carribrary.offline = true;
  const expiredReading = (await (await adminA.get('/api/reading')).json()) as any;
  assert.equal(expiredReading.cacheExpired, true);
  assert.equal(expiredReading.entries.length, 0);
  assert.equal(dueNotes(), 0, 'expired cache removes due reminders too');
  carribrary.offline = false;
  await adminA.get('/api/reading');
  assert.equal(dueNotes(), 1, 'freshly verified data restores the reminder');

  // A change made in Carribrary reaches the correct FCC profile.
  carribrary.mutate(a1.id, 'ea1', 25);
  readingA = (await (await adminA.get('/api/reading')).json()) as any;
  assert.equal(readingA.entries[0].currentPage, 25);
  assert.equal(readingA.entries[0].dueDate, tomorrow);

  // A change made in FCC reaches Carribrary, and a repeat is idempotent.
  const requestId = 'retry_reading_0001';
  const firstWrite = await adminA.post('/api/reading/progress', { entryId: 'ea1', currentPage: 30, requestId });
  assert.equal(firstWrite.status, 200, await firstWrite.clone().text());
  assert.equal(((await firstWrite.json()) as any).committed, true);
  assert.equal(carribrary.page(a1.id, 'ea1'), 30);
  const revisionsAfterFirst = carribrary.revisions(a1.id, 'ea1');
  const repeatedWrite = await adminA.post('/api/reading/progress', { entryId: 'ea1', currentPage: 30, requestId });
  assert.equal(repeatedWrite.status, 200);
  assert.equal(((await repeatedWrite.json()) as any).replayed, true);
  assert.equal(carribrary.page(a1.id, 'ea1'), 30);
  assert.equal(carribrary.revisions(a1.id, 'ea1'), revisionsAfterFirst, 'a repeated submission does not add another change');

  // An outage queues the edit and never claims success.
  carribrary.offline = true;
  const queued = await adminA.post('/api/reading/progress', {
    entryId: 'ea1', currentPage: 31, requestId: 'offline_reading_0001',
  });
  assert.equal(queued.status, 200, await queued.clone().text());
  const queuedBody = (await queued.json()) as any;
  assert.equal(queuedBody.committed, false);
  assert.equal(queuedBody.pending, true);
  let offlineView = (await (await adminA.get('/api/reading')).json()) as any;
  assert.equal(offlineView.stale, true);
  assert.equal(offlineView.pending[0].state, 'pending');
  assert.equal(offlineView.entries[0].currentPage, 30, 'last verified reading stays visible inside the cache policy');

  // After the chosen 15-minute cache policy, cached reading is hidden.
  run("UPDATE reader_links SET last_verified_at = ? WHERE profile_id = ?",
    new Date(Date.now() - 20 * 60_000).toISOString(), setupA.body.bootstrap.me.id);
  offlineView = (await (await adminA.get('/api/reading')).json()) as any;
  assert.equal(offlineView.cacheExpired, true);
  assert.equal(offlineView.entries.length, 0, 'expired verification hides cached titles and due dates');

  // Reconnect and retry: the pending edit is sent once.
  carribrary.offline = false;
  const recovered = (await (await adminA.post('/api/reading/sync', {})).json()) as any;
  assert.equal(recovered.pending.length, 0);
  assert.equal(carribrary.page(a1.id, 'ea1'), 31);
  assert.equal(recovered.entries[0].currentPage, 31);

  // A concurrent Carribrary edit wins. FCC reports the conflict and keeps 40.
  carribrary.mutate(a1.id, 'ea1', 40);
  const conflict = await adminA.post('/api/reading/progress', { entryId: 'ea1', currentPage: 45 });
  assert.equal(conflict.status, 409);
  assert.match(((await conflict.json()) as any).message, /newer progress/i);
  assert.equal(carribrary.page(a1.id, 'ea1'), 40, 'a stale FCC edit does not overwrite newer Carribrary progress');
  const afterConflict = (await (await adminA.get('/api/reading')).json()) as any;
  assert.equal(afterConflict.entries[0].currentPage, 40);

  // An unlinked profile, a TV session and another household get no private data.
  const cal = await addProfile(householdA, setupA.cookie, 'Cal Reader');
  const calLogin = await login(householdA, cal.id, '2468');
  const unlinked = (await (await calLogin.client.get('/api/reading')).json()) as any;
  assert.equal(unlinked.linked, false);
  assert.equal(unlinked.entries, undefined);
  assert.equal((await calLogin.client.get('/api/reading/cover/ea1')).status, 404, 'an unlinked profile cannot fetch a cover');
  assert.equal((await calLogin.client.get('/api/reading/library-icon')).status, 404, 'an unlinked profile cannot fetch a library mark');

  const tvLogin = await login(householdA, setupA.body.bootstrap.me.id, '1234', 'tv');
  assert.equal((await tvLogin.client.get('/api/reading')).status, 403, 'shared TV sessions are refused');
  assert.equal((await tvLogin.client.post('/api/reading/progress', { entryId: 'ea1', currentPage: 99 })).status, 403);
  const tvInbox = (await (await tvLogin.client.get('/api/notifications')).json()) as any;
  assert.equal(tvInbox.notifications.some((note: any) => note.kind === 'reading_due'), false, 'a shared TV inbox hides due reminders');

  // B cannot address A's stable entry ID even if it guesses it.
  const wrongEntry = await beaLogin.client.post('/api/reading/progress', { entryId: 'ea1', currentPage: 12 });
  assert.equal(wrongEntry.status, 404);

  await householdA.close();

  // ---- Household B: a friend links their own borrower account ----------
  householdB = await startServer();
  const setupB = await setupHousehold(householdB);
  const adminB = client(householdB, setupB.cookie);
  const previewB = await adminB.post('/api/reading/link/preview', { serverUrl: carribrary.base, code: 'CCCC-3333' });
  assert.equal(previewB.status, 200, await previewB.clone().text());
  const linkedB = await adminB.post('/api/reading/link', {
    previewId: ((await previewB.json()) as { previewId: string }).previewId,
  });
  assert.equal(linkedB.status, 200, await linkedB.clone().text());
  let readingB = (await linkedB.json()) as any;
  assert.deepEqual(readingB.entries.map((entry: any) => entry.title), ['A Friend’s Book']);
  assert.equal(readingB.entries[0].dueDate, '2026-12-31');
  assert.deepEqual(readingB.grants, { progress: true, ratings: false, goal: false, loans: false, holds: false });
  assert.equal(readingB.entries[0].rating, 0, 'a progress-only grant does not copy the rating');
  assert.equal(readingB.entries[0].sessions.length, 0, 'a progress-only grant does not copy earlier sessions');
  assert.equal(readingB.annualGoal, 0, 'the yearly goal needs its own grant');
  assert.deepEqual(readingB.loans, [], 'loans never ride on the progress grant');
  assert.deepEqual(readingB.holds, [], 'holds never ride on the progress grant');
  const bProfile = setupB.body.bootstrap.me.id as string;
  assert.equal(
    all<{ id: string }>('SELECT loan_id AS id FROM reading_loans WHERE link_id IN (SELECT id FROM reader_links WHERE profile_id = ?)', bProfile).length,
    0,
    'no loan row is stored without the circulation grant',
  );
  assert.equal(
    all<{ id: string }>("SELECT id FROM notifications WHERE profile_id = ? AND kind = 'reading_due'", bProfile).length,
    0,
    'an unauthorized due date does not create a reminder',
  );

  // Revoking the friend's Carribrary link clears only B.
  carribrary.revoke(b1.id);
  readingB = (await (await adminB.get('/api/reading')).json()) as any;
  assert.equal(readingB.linked, false);
  assert.equal(readingB.status, 'authorization_lost');
  assert.ok(Array.isArray(readingB.entries) === false);
  assert.equal(carribrary.readers.get(b1.id)?.entries.size, 1, 'revocation leaves Carribrary records intact');
  assert.equal((await adminB.get('/api/dashboard')).status, 200, 'FCC keeps working after a lost link');

  await householdB.close();

  // Household A restarts from its own database and still has both links.
  householdA = await startServer({ dir: householdA.dir });
  const restartedA = client(householdA, setupA.cookie);
  readingA = (await (await restartedA.get('/api/reading')).json()) as any;
  assert.equal(readingA.linked, true);
  assert.equal(readingA.entries[0].currentPage, 40);
  const beaReload = await login(householdA, bea.id, '2468');
  const beaReading = (await (await beaReload.client.get('/api/reading')).json()) as any;
  assert.equal(beaReading.entries[0].title, 'River Maps', 'profile switch and reload keep the correct private reading');

  // Disconnecting in FCC removes linked data here and changes nothing in Carribrary.
  const disconnected = await beaReload.client.del('/api/reading/link');
  assert.equal(disconnected.status, 200);
  assert.equal(carribrary.revokeCalls, 1, 'FCC disconnect revokes the reader token in Carribrary');
  const afterDisconnect = (await (await beaReload.client.get('/api/reading')).json()) as any;
  assert.equal(afterDisconnect.linked, false);
  assert.ok(afterDisconnect.lastSyncAt, 'last sync time remains after disconnect');
  assert.equal(carribrary.readers.get(a2.id)?.entries.size, 1, 'FCC disconnect does not delete Carribrary records');
  const stillA = (await (await restartedA.get('/api/reading')).json()) as any;
  assert.equal(stillA.linked, true, 'one household link does not disturb another');

  await householdA.close();
});

test('remote reader origins refuse private-looking domain names', () => {
  for (const raw of ['http://127.evil.example', 'http://10.evil.example', 'http://192.168.evil.example']) {
    assert.throws(() => normalizeReaderOrigin(raw), /need HTTPS/i, raw);
  }
  assert.equal(normalizeReaderOrigin('http://127.0.0.1:5095'), 'http://127.0.0.1:5095');
  assert.equal(normalizeReaderOrigin('http://192.168.1.4:5095'), 'http://192.168.1.4:5095');
  assert.equal(normalizeReaderOrigin('https://10.evil.example'), 'https://10.evil.example', 'HTTPS is always allowed');
});

test('an unreadable local credential loses authorization instead of showing cached reading', { timeout: 30_000 }, async (t) => {
  const carribrary = await startFakeCarribrary();
  let household: TestServer | undefined;
  t.after(async () => {
    await household?.close().catch(() => undefined);
    await carribrary.close();
  });
  carribrary.readers.set('reader-x', {
    id: 'reader-x', name: 'Ada Reader',
    entries: new Map([['ex', {
      entryId: 'ex', copyId: 'BK-0001', title: 'The Lantern Keeper', author: 'Mara Vale',
      status: 'reading', currentPage: 12, totalPages: 100, revision: 1,
      updatedAt: '2026-12-01T12:00:00.000Z', dueDate: '2026-12-20',
    }]]),
  });
  carribrary.makeCode('reader-x', 'XXXX1111');
  household = await startServer();
  const setup = await setupHousehold(household);
  const admin = client(household, setup.cookie);
  const preview = await admin.post('/api/reading/link/preview', { serverUrl: carribrary.base, code: 'XXXX-1111' });
  assert.equal(preview.status, 200, await preview.clone().text());
  const linked = await admin.post('/api/reading/link', {
    previewId: ((await preview.json()) as { previewId: string }).previewId,
  });
  assert.equal(linked.status, 200, await linked.clone().text());
  run('UPDATE reader_links SET credential = ? WHERE profile_id = ?', 'v1.broken', setup.body.bootstrap.me.id);

  const after = (await (await admin.get('/api/reading')).json()) as any;
  assert.equal(after.linked, false);
  assert.equal(after.status, 'authorization_lost');
  assert.equal(after.entries, undefined, 'cached titles are gone when the credential cannot be read');
});

test('a pairing code alone shares nothing and a revoke drops queued writes', { timeout: 60_000 }, async (t) => {
  const carribrary = await startFakeCarribrary();
  let household: TestServer | undefined;
  t.after(async () => {
    await household?.close().catch(() => undefined);
    await carribrary.close();
  });

  const today = new Date().toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  // This reader has not allowed progress in Carribrary yet.
  carribrary.readers.set('reader-locked', {
    id: 'reader-locked', name: 'Locked Reader', scopes: [],
    annualGoal: 40,
    entries: new Map([['lock-1', {
      entryId: 'lock-1', copyId: 'BK-LOCK', title: 'Secret Shelf Book', author: 'Anon',
      status: 'reading', currentPage: 3, totalPages: 60, revision: 1,
      updatedAt: '2026-12-01T12:00:00.000Z', dueDate: tomorrow, rating: 3,
    }]]),
    loans: [{
      loanId: 'loan-lock', copyId: 'BK-LOCK', title: 'Secret Shelf Book', author: 'Anon', coverUrl: '',
      checkoutDate: today, dueDate: tomorrow, returnedDate: '', overdue: false, renewalCount: 0,
    }],
    holds: [{ holdId: 'hold-lock', requestId: 'request-lock', copyId: 'BK-LOCK2', title: 'Locked Hold', author: 'Anon', stage: 'ready', status: 'approved', createdAt: today }],
  });
  // This reader allowed progress only, in Carribrary, after pairing started.
  carribrary.readers.set('reader-ready', {
    id: 'reader-ready', name: 'Ready Reader', scopes: ['reading:read', 'reading:write'],
    entries: new Map([['ready-1', {
      entryId: 'ready-1', copyId: 'BK-READY', title: 'Shared Progress Book', author: 'Ivy Lane',
      status: 'reading', currentPage: 8, totalPages: 80, revision: 1,
      updatedAt: '2026-12-02T12:00:00.000Z', dueDate: '', rating: 5,
    }]]),
    loans: [{
      loanId: 'loan-ready', copyId: 'BK-READY', title: 'Shared Progress Book', author: 'Ivy Lane', coverUrl: '',
      checkoutDate: today, dueDate: tomorrow, returnedDate: '', overdue: false, renewalCount: 0,
    }],
  });
  carribrary.makeCode('reader-locked', 'LOCK1111');
  carribrary.makeCode('reader-ready', 'FREE2222');

  household = await startServer();
  const setup = await setupHousehold(household);
  const admin = client(household, setup.cookie);
  const profileId = setup.body.bootstrap.me.id as string;
  const linkRows = () => all<{ id: string }>('SELECT id FROM reader_links');
  const cacheRows = () => all<{ entry_id: string }>('SELECT entry_id FROM reading_cache');
  const outboxRows = () => all<{ entry_id: string }>('SELECT entry_id FROM reading_outbox');

  // (a) A code on its own shares nothing. The pairing form reports that
  // Carribrary has not allowed progress, and confirming is refused.
  const lockedPreview = await admin.post('/api/reading/link/preview', { serverUrl: carribrary.base, code: 'LOCK-1111' });
  assert.equal(lockedPreview.status, 200, await lockedPreview.clone().text());
  const lockedBody = (await lockedPreview.json()) as any;
  assert.equal(lockedBody.progressConsent, false, 'pairing shows that progress is not allowed yet');
  assert.deepEqual(lockedBody.grants, { progress: false, ratings: false, goal: false, loans: false, holds: false });
  assert.equal(lockedBody.openInCarribrary, `${carribrary.base}/account`);
  const stateBefore = carribrary.stateCalls;
  const refused = await admin.post('/api/reading/link', { previewId: lockedBody.previewId });
  assert.equal(refused.status, 409, await refused.clone().text());
  const refusedBody = (await refused.json()) as any;
  assert.equal(refusedBody.error, 'reading_consent_required');
  assert.match(refusedBody.message, /progress/i);
  assert.equal(carribrary.stateCalls, stateBefore, 'no reading request is made without the consent');
  assert.equal(linkRows().length, 0, 'no link row is saved without consent');
  assert.equal(cacheRows().length, 0, 'no book is copied without consent');
  const stillUnlinked = (await (await admin.get('/api/reading')).json()) as any;
  assert.equal(stillUnlinked.linked, false);
  assert.equal(stillUnlinked.entries, undefined);

  // The private-list passphrase and recovery code are refused outright and
  // never stored, because FCC must keep using Carribrary for that list.
  for (const field of ['passphrase', 'recoveryCode', 'recoveryPhrase', 'masterPassword']) {
    const attempt = await admin.post('/api/reading/link/preview', {
      serverUrl: carribrary.base,
      code: 'FREE-2222',
      [field]: 'vault-secret-9876',
    });
    assert.equal(attempt.status, 400, `${field} is refused`);
    assert.match(((await attempt.json()) as any).message, /never asks/i);
  }
  const storedText = JSON.stringify([
    all('SELECT * FROM reader_links'),
    all('SELECT * FROM reader_link_previews'),
    all('SELECT * FROM reading_cache'),
  ]);
  assert.ok(!storedText.includes('vault-secret-9876'), 'the passphrase is never stored');

  // (b) A reader who allowed progress in Carribrary syncs both ways.
  const readyPreview = await admin.post('/api/reading/link/preview', { serverUrl: carribrary.base, code: 'FREE-2222' });
  assert.equal(readyPreview.status, 200, await readyPreview.clone().text());
  const readyBody = (await readyPreview.json()) as any;
  assert.equal(readyBody.progressConsent, true);
  assert.deepEqual(readyBody.grants, { progress: true, ratings: false, goal: false, loans: false, holds: false });
  const linked = await admin.post('/api/reading/link', { previewId: readyBody.previewId });
  assert.equal(linked.status, 200, await linked.clone().text());
  let reading = (await linked.json()) as any;
  assert.deepEqual(reading.entries.map((entry: any) => entry.title), ['Shared Progress Book']);
  assert.equal(reading.entries[0].rating, 0, 'the rating is not copied under a progress grant');
  assert.deepEqual(reading.loans, [], 'the loan needs its own grant');
  assert.equal(reading.annualGoal, 0);
  assert.equal(carribrary.page('reader-ready', 'ready-1'), 8);

  // Carribrary to FCC.
  carribrary.mutate('reader-ready', 'ready-1', 21);
  reading = (await (await admin.get('/api/reading')).json()) as any;
  assert.equal(reading.entries[0].currentPage, 21);

  // FCC to Carribrary.
  const write = await admin.post('/api/reading/progress', {
    entryId: 'ready-1', currentPage: 30, requestId: 'consent_reading_0001',
  });
  assert.equal(write.status, 200, await write.clone().text());
  assert.equal(carribrary.page('reader-ready', 'ready-1'), 30);

  // (c) A queued write is dropped by a revoke and never reaches the source.
  carribrary.offline = true;
  const queued = await admin.post('/api/reading/progress', {
    entryId: 'ready-1', currentPage: 44, requestId: 'consent_reading_0002',
  });
  assert.equal(queued.status, 200, await queued.clone().text());
  assert.equal(((await queued.json()) as any).pending, true);
  assert.equal(outboxRows().length, 1, 'the edit waits in the outbox');
  const disconnected = await admin.del('/api/reading/link');
  assert.equal(disconnected.status, 200, await disconnected.clone().text());
  assert.equal(outboxRows().length, 0, 'revoking clears the queued write');
  carribrary.offline = false;
  const afterRevoke = await admin.post('/api/reading/progress', {
    entryId: 'ready-1', currentPage: 55, requestId: 'consent_reading_0003',
  });
  assert.equal(afterRevoke.status, 409, 'a revoked link cannot write progress');
  assert.equal(carribrary.page('reader-ready', 'ready-1'), 30, 'the queued edit never reached Carribrary');
  assert.equal(carribrary.readers.get('reader-ready')?.entries.size, 1, 'revoking leaves the Carribrary records intact');
  assert.equal(all<{ id: string }>('SELECT id FROM reader_links WHERE profile_id = ?', profileId)[0] !== undefined, true);
});
