import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { client, setupHousehold, startServer, type TestServer } from './helpers.js';
import { startFakeCarribrary, type FakeReader } from './fake-carribrary.js';
import { legacyRewardRequestsIndexSql, legacyRewardRequestsTableSql } from './reward-migration-fixture.js';

/**
 * 0.9.3 shipped migrations 1–18. 0.9.4 adds migration 19, which stores the
 * reader's Carribrary consent scopes. A household that already had reading
 * links must come through that migration with every link, book, loan, hold,
 * receipt and queued edit intact, and the link must keep working: an empty
 * scope list marks a link that predates the column, so it keeps the access it
 * was created with.
 *
 * The fixture is a real household with a real link to the shared fake
 * Carribrary, then downgraded to the 0.9.3 shape: both scope columns dropped
 * and migration 19 forgotten. That is exactly the state an upgraded household
 * is in when the new server starts.
 */
const SCOPE_MIGRATION = 'Carribrary progress consent scopes';
const LAST_LEGACY_MIGRATION = 18;
const ENTRY_ID = 'entry-legacy';
const CODE = 'LEGACY01';

/** The columns that must not change when the household is upgraded. */
function readingRows(file: string) {
  const db = new DatabaseSync(file);
  try {
    return {
      household: db.prepare('SELECT id, name, timezone FROM household ORDER BY id').all(),
      profiles: db.prepare('SELECT id, display_name, role FROM profiles ORDER BY id').all(),
      links: db
        .prepare(
          `SELECT id, household_id, profile_id, server_url, library_name, remote_reader_id,
                  remote_reader_name, credential, status, created_at, goal_year, annual_goal,
                  completed_this_year
             FROM reader_links ORDER BY id`,
        )
        .all(),
      cache: db
        .prepare(
          `SELECT link_id, entry_id, copy_id, title, author, status, current_page, total_pages,
                  revision, due_date, rating, annotation_count
             FROM reading_cache ORDER BY link_id, entry_id`,
        )
        .all(),
      loans: db.prepare('SELECT link_id, loan_id, title, due_date FROM reading_loans ORDER BY loan_id').all(),
      holds: db.prepare('SELECT link_id, hold_id, title, stage FROM reading_holds ORDER BY hold_id').all(),
      receipts: db.prepare('SELECT link_id, request_id, result FROM reading_receipts ORDER BY request_id').all(),
      outbox: db
        .prepare('SELECT link_id, entry_id, current_page, request_id, state FROM reading_outbox ORDER BY request_id')
        .all(),
    };
  } finally {
    db.close();
  }
}

function schemaState(file: string) {
  const db = new DatabaseSync(file);
  try {
    const columns = (table: string) =>
      (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((row) => row.name);
    const version = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get() as {
      version: number;
    };
    const scopeMigrations = db
      .prepare('SELECT name FROM schema_migrations WHERE version = 19')
      .all() as { name: string }[];
    const linkColumns = columns('reader_links');
    return {
      version: version.version,
      scopeMigrations: scopeMigrations.map((row) => row.name),
      linkColumns,
      previewColumns: columns('reader_link_previews'),
      linkScopes: linkColumns.includes('scopes')
        ? (db.prepare('SELECT scopes FROM reader_links').all() as { scopes: string }[]).map((row) => row.scopes)
        : null,
    };
  } finally {
    db.close();
  }
}

/**
 * Turn the file back into the database 0.9.3 left behind. 0.9.3 knew nothing
 * about the scope columns (19), the Family Frame tables (20–22), the cookbook
 * category table (23), the rate limit table (24–25), the TV interaction
 * columns (26), the bound TV session key (27), the weather-provider cache
 * columns (28), the scene pack tables (29), the reward-history foreign key
 * change (30), the kiosk screen lock (31), the server-held tablet kiosk lock
 * (32), photo copies and storage limits (33) or Web Push subscriptions (34),
 * so all of them are undone: this is what a household held before those
 * releases.
 */
function downgradeToLegacy(file: string) {
  const db = new DatabaseSync(file);
  try {
    db.exec(`
      ALTER TABLE reader_links DROP COLUMN scopes;
      ALTER TABLE reader_link_previews DROP COLUMN scopes;
      DROP TABLE IF EXISTS frame_storage_settings;
      DROP TABLE IF EXISTS frame_tv_settings;
      DROP TABLE IF EXISTS frame_invites;
      DROP TABLE IF EXISTS frame_photos;
      DROP TABLE IF EXISTS frame_albums;
      DROP TABLE IF EXISTS recipe_categories;
      DROP TABLE IF EXISTS rate_limits;
      ALTER TABLE sessions DROP COLUMN device_key;
      ALTER TABLE sessions DROP COLUMN kiosk_fingerprint;
      ALTER TABLE display_weather_cache DROP COLUMN provider;
      ALTER TABLE display_weather_cache DROP COLUMN refresh_at;
      ALTER TABLE display_weather_cache DROP COLUMN expires_at;
      ALTER TABLE display_weather_cache DROP COLUMN last_modified;
      DROP TABLE IF EXISTS scene_pack_images;
      DROP TABLE IF EXISTS scene_packs;
      DROP TABLE reward_requests;
      ${legacyRewardRequestsTableSql()};
      ${legacyRewardRequestsIndexSql()};
      DROP TABLE IF EXISTS push_subscriptions;
      DELETE FROM schema_migrations WHERE version IN (19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34);
    `);
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally {
    db.close();
  }
}

test('a 0.9.3 household keeps its Carribrary links and data through the scopes migration', { timeout: 90_000 }, async (t) => {
  const carribrary = await startFakeCarribrary();
  const dir = mkdtempSync(path.join(tmpdir(), 'fcc-legacy-reading-'));
  const dbFile = path.join(dir, 'test.db');
  let legacyHousehold!: TestServer;
  let upgradedHousehold!: TestServer;
  t.after(async () => {
    await legacyHousehold?.close().catch(() => undefined);
    await upgradedHousehold?.close().catch(() => undefined);
    await carribrary.close();
  });

  // A reader who allowed every grant, as a 0.9.3 link did.
  const reader: FakeReader = {
    id: 'reader-legacy',
    name: 'Ada Reader',
    scopes: [
      'reading:read',
      'reading:write',
      'reading:ratings',
      'reading:goal',
      'circulation:read',
      'circulation:holds',
    ],
    annualGoal: 30,
    entries: new Map([[ENTRY_ID, {
      entryId: ENTRY_ID,
      copyId: 'copy-legacy',
      title: 'The Long Winter',
      author: 'Laura Ingalls Wilder',
      status: 'reading',
      currentPage: 40,
      totalPages: 320,
      revision: 3,
      updatedAt: '2026-11-30T12:00:00.000Z',
      dueDate: '2026-12-20',
    }]]),
    loans: [{
      loanId: 'loan-legacy',
      copyId: 'copy-legacy',
      title: 'The Long Winter',
      author: 'Laura Ingalls Wilder',
      coverUrl: '',
      checkoutDate: '2026-12-06',
      dueDate: '2026-12-20',
      returnedDate: '',
      overdue: false,
      renewalCount: 0,
    }],
    holds: [{
      holdId: 'hold-legacy',
      requestId: 'req-legacy',
      copyId: 'copy-hold',
      title: 'Winter Holiday',
      author: 'Arthur Ransome',
      stage: 'in_transit',
      status: 'ready',
      createdAt: '2026-12-08T12:00:00.000Z',
    }],
  };
  carribrary.readers.set(reader.id, reader);
  carribrary.makeCode(reader.id, CODE);
  const unclaimedPreview = carribrary.codes.get(CODE);
  assert.ok(unclaimedPreview, 'the fake issued the link code');

  /* ------------------------- the household before ------------------------- */

  legacyHousehold = await startServer({ dir, dbFile });
  const { cookie } = await setupHousehold(legacyHousehold);
  const admin = client(legacyHousehold, cookie);

  const preview = await admin.post('/api/reading/link/preview', {
    serverUrl: carribrary.base,
    code: CODE,
  });
  assert.equal(preview.status, 200, await preview.clone().text());
  const claimed = (await preview.json()) as { previewId: string; progressConsent: boolean };
  assert.equal(claimed.progressConsent, true, 'the fake reader allows progress');

  const linked = await admin.post('/api/reading/link', { previewId: claimed.previewId });
  assert.equal(linked.status, 200, await linked.clone().text());
  const afterLink = (await linked.json()) as { linked: boolean; loans: unknown[]; holds: unknown[] };
  assert.equal(afterLink.linked, true);
  assert.equal(afterLink.loans.length, 1, 'the loan is cached while the reader allows loans');
  assert.equal(afterLink.holds.length, 1, 'the hold is cached while the reader allows holds');

  // A page edit saved while Carribrary is offline stays in the outbox.
  carribrary.offline = true;
  const queued = await admin.post('/api/reading/progress', {
    entryId: ENTRY_ID,
    currentPage: 55,
    requestId: 'legacy-queued-write',
  });
  assert.equal(queued.status, 200, await queued.clone().text());
  carribrary.offline = false;

  await legacyHousehold.close();

  /* --------------------- turn the file into a 0.9.3 one -------------------- */

  const before = readingRows(dbFile);
  assert.equal(before.links.length, 1, 'one link is stored');
  assert.equal(before.cache[0]?.current_page, 40, 'the cached page is the last synced one');
  assert.equal(before.loans.length, 1);
  assert.equal(before.holds.length, 1);
  assert.equal(before.outbox.length, 1, 'the queued page edit is stored');

  downgradeToLegacy(dbFile);
  const legacy = schemaState(dbFile);
  assert.equal(legacy.version, LAST_LEGACY_MIGRATION, 'the file now looks like 0.9.3');
  assert.deepEqual(legacy.scopeMigrations, [], 'migration 19 is not recorded');
  assert.equal(legacy.linkColumns.includes('scopes'), false, 'reader_links has no scopes column');
  assert.equal(legacy.previewColumns.includes('scopes'), false, 'reader_link_previews has no scopes column');

  /* ------------------------ start the new server on it --------------------- */

  upgradedHousehold = await startServer({ dir, dbFile });

  const applied = schemaState(dbFile);
  // 0.9.4 and later migrations run in order; the reading data is the point.
  assert.equal(applied.version, 34, 'the new server applied every migration after 0.9.3');
  assert.deepEqual(applied.scopeMigrations, [SCOPE_MIGRATION]);
  assert.equal(applied.linkColumns.includes('scopes'), true, 'reader_links gained the scopes column');
  assert.equal(applied.previewColumns.includes('scopes'), true, 'reader_link_previews gained the scopes column');
  assert.deepEqual(applied.linkScopes, [''], 'a link made before scopes existed is marked with an empty list');

  // Nothing else moved. The link row, its encrypted credential, the cached book,
  // the loan, the hold, the receipts and the queued edit are all unchanged.
  const after = readingRows(dbFile);
  assert.deepEqual(after, before, 'the upgrade changed no reading data');

  /* ------------------------- the link still works ------------------------- */

  const upgraded = client(upgradedHousehold, cookie);
  const reading = await upgraded.get('/api/reading');
  assert.equal(reading.status, 200, await reading.clone().text());
  const state = (await reading.json()) as {
    linked: boolean;
    status: string;
    grants: Record<string, boolean>;
    entries: { entryId: string; title: string; currentPage: number }[];
    loans: { loanId: string }[];
    holds: { holdId: string }[];
    pending: unknown[];
    reader: { id: string; name: string };
  };
  assert.equal(state.linked, true, 'the legacy link is still linked');
  assert.equal(state.status, 'active');
  assert.equal(state.reader.id, reader.id, 'the same Carribrary reader');
  assert.deepEqual(
    state.grants,
    { progress: true, ratings: true, goal: true, loans: true, holds: true },
    'an empty scope list keeps the access the link was created with',
  );
  assert.equal(state.entries.length, 1);
  assert.equal(state.entries[0]?.title, 'The Long Winter', 'the cached book survived');
  assert.equal(state.loans.length, 1, 'the loan survived');
  assert.equal(state.holds.length, 1, 'the hold survived');
  assert.deepEqual(state.pending, [], 'the queued page edit was sent, not dropped');
  assert.equal(state.entries[0]?.currentPage, 55, 'the queued page reached Carribrary');
  assert.equal(carribrary.page(reader.id, ENTRY_ID), 55, 'Carribrary received the page from the old outbox');
  assert.ok(carribrary.progressCalls >= 1, 'Carribrary accepted a page save');

  // A new edit written after the upgrade still travels both ways.
  const written = await upgraded.post('/api/reading/progress', {
    entryId: ENTRY_ID,
    currentPage: 61,
    requestId: 'after-migration-write',
  });
  assert.equal(written.status, 200, await written.clone().text());
  assert.equal(carribrary.page(reader.id, ENTRY_ID), 61, 'a post-upgrade edit reaches Carribrary');

  // And the household can still disconnect the legacy link.
  const disconnected = await upgraded.del('/api/reading/link');
  assert.equal(disconnected.status, 200, await disconnected.clone().text());
  const afterDisconnect = (await disconnected.json()) as { linked: boolean };
  assert.equal(afterDisconnect.linked, false);
  const cleared = readingRows(dbFile);
  assert.equal(cleared.links[0]?.status, 'disconnected', 'the link row is kept as disconnected');
  assert.equal(cleared.cache.length, 0, 'only the cached copies are removed');
});
