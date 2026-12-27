import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { chmodSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';

export interface DbOptions {
  filename: string;
  readonly?: boolean;
}

let db: DatabaseSync | null = null;
const statementCache = new Map<string, StatementSync>();

export function openDatabase(options: DbOptions): DatabaseSync {
  if (db) return db;
  const filename = options.filename;
  if (filename !== ':memory:') {
    mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  }
  db = new DatabaseSync(filename);
  if (!options.readonly) {
    db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;
    `);
  }
  if (filename !== ':memory:' && process.platform !== 'win32') {
    // SQLite creates the database, WAL and shared-memory files with the
    // process umask. Keep household data readable only by this account.
    for (const file of [filename, `${filename}-wal`, `${filename}-shm`, `${filename}-journal`]) {
      if (!existsSync(file)) continue;
      try {
        chmodSync(file, 0o600);
      } catch {
        /* The file may belong to another account on a shared host. */
      }
    }
  }
  return db;
}

export function getDatabase(): DatabaseSync {
  if (!db) throw new Error('Database has not been opened');
  return db;
}

export function closeDatabase(): void {
  statementCache.clear();
  if (db && db.isOpen !== false) {
    try {
      db.close();
    } catch {
      /* already closed */
    }
  }
  db = null;
}

function stmt(sql: string): StatementSync {
  let cached = statementCache.get(sql);
  if (!cached) {
    cached = getDatabase().prepare(sql);
    statementCache.set(sql, cached);
  }
  return cached;
}

export function all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T[] {
  return stmt(sql).all(...(params as never[])) as unknown as T[];
}

export function get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): T | undefined {
  return stmt(sql).get(...(params as never[])) as unknown as T | undefined;
}

export function run(sql: string, ...params: unknown[]): { changes: number; lastInsertRowid: number } {
  const result = stmt(sql).run(...(params as never[]));
  return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
}

export function exec(sql: string): void {
  getDatabase().exec(sql);
}

let inTransaction = false;

/** Run a function inside an IMMEDIATE transaction; nested calls join the outer one. */
export function tx<T>(fn: () => T): T {
  if (inTransaction) return fn();
  const database = getDatabase();
  database.exec('BEGIN IMMEDIATE');
  inTransaction = true;
  try {
    const result = fn();
    database.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      database.exec('ROLLBACK');
    } catch {
      /* ignore rollback failure */
    }
    throw err;
  } finally {
    inTransaction = false;
  }
}

/** Convert SQLite integers to booleans when reading flags. */
export function bool(value: unknown): boolean {
  return value === 1 || value === true || value === '1';
}

export function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value !== 'string') return value as T;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export function jsonArray(value: unknown): string[] {
  return parseJson<string[]>(value, []);
}

/* -------------------------------------------------------------------------- */
/* Schema                                                                     */
/* -------------------------------------------------------------------------- */

const MIGRATIONS: { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: 'initial household schema',
    sql: `
      CREATE TABLE household (
        id            TEXT PRIMARY KEY,
        name          TEXT NOT NULL,
        timezone      TEXT NOT NULL,
        settings      TEXT NOT NULL DEFAULT '{}',
        created_at    TEXT NOT NULL,
        rev           INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE meta (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE profiles (
        id                 TEXT PRIMARY KEY,
        household_id       TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        display_name       TEXT NOT NULL,
        role               TEXT NOT NULL CHECK (role IN ('admin','parent','child','guest')),
        color              TEXT NOT NULL DEFAULT '#3b82f6',
        avatar             TEXT NOT NULL DEFAULT '🙂',
        email              TEXT,
        pin_hash           TEXT,
        password_hash      TEXT,
        permissions        TEXT NOT NULL DEFAULT '{}',
        notification_prefs TEXT NOT NULL DEFAULT '{}',
        active             INTEGER NOT NULL DEFAULT 1,
        sort_order         INTEGER NOT NULL DEFAULT 0,
        created_at         TEXT NOT NULL,
        updated_at         TEXT NOT NULL,
        version            INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX profiles_household ON profiles(household_id);

      CREATE TABLE sessions (
        id           TEXT PRIMARY KEY,
        token_hash   TEXT NOT NULL UNIQUE,
        profile_id   TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        device       TEXT NOT NULL DEFAULT 'web',
        kind         TEXT NOT NULL DEFAULT 'password',
        created_at   TEXT NOT NULL,
        last_seen_at TEXT NOT NULL,
        expires_at   TEXT NOT NULL
      );
      CREATE INDEX sessions_profile ON sessions(profile_id);

      CREATE TABLE events (
        id          TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        title       TEXT NOT NULL,
        description TEXT,
        location    TEXT,
        starts_at   TEXT NOT NULL,
        ends_at     TEXT NOT NULL,
        all_day     INTEGER NOT NULL DEFAULT 0,
        category    TEXT NOT NULL DEFAULT 'family',
        created_by  TEXT NOT NULL,
        recurrence  TEXT,
        series_id   TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'confirmed',
        invitees    TEXT NOT NULL DEFAULT '[]',
        reminders   TEXT NOT NULL DEFAULT '[]',
        trip_id     TEXT,
        created_at  TEXT NOT NULL,
        updated_at  TEXT NOT NULL,
        version     INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX events_household_start ON events(household_id, starts_at);
      CREATE INDEX events_series ON events(series_id);

      CREATE TABLE event_participants (
        event_id   TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        PRIMARY KEY (event_id, profile_id)
      );

      CREATE TABLE event_exceptions (
        id              TEXT PRIMARY KEY,
        event_id        TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        occurrence_date TEXT NOT NULL,
        action          TEXT NOT NULL,
        payload         TEXT,
        created_at      TEXT NOT NULL,
        UNIQUE (event_id, occurrence_date)
      );

      CREATE TABLE chores (
        id                  TEXT PRIMARY KEY,
        household_id        TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        title               TEXT NOT NULL,
        description         TEXT,
        category            TEXT NOT NULL DEFAULT 'general',
        points              INTEGER NOT NULL DEFAULT 1,
        require_approval    INTEGER NOT NULL DEFAULT 1,
        recurrence          TEXT NOT NULL,
        rotation_enabled    INTEGER NOT NULL DEFAULT 0,
        rotation_member_ids TEXT NOT NULL DEFAULT '[]',
        rotation_index      INTEGER NOT NULL DEFAULT 0,
        active              INTEGER NOT NULL DEFAULT 1,
        created_by          TEXT NOT NULL,
        created_at          TEXT NOT NULL,
        updated_at          TEXT NOT NULL,
        version             INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE chore_subtasks (
        id       TEXT PRIMARY KEY,
        chore_id TEXT NOT NULL REFERENCES chores(id) ON DELETE CASCADE,
        title    TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE chore_assignments (
        id                TEXT PRIMARY KEY,
        chore_id          TEXT NOT NULL REFERENCES chores(id) ON DELETE CASCADE,
        profile_id        TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        due_at            TEXT NOT NULL,
        occurrence_key    TEXT NOT NULL,
        status            TEXT NOT NULL DEFAULT 'todo',
        completed_at      TEXT,
        completed_by      TEXT,
        approved_at       TEXT,
        approved_by       TEXT,
        rejection_reason  TEXT,
        note              TEXT,
        points            INTEGER NOT NULL DEFAULT 0,
        trip_task_id      TEXT,
        created_at        TEXT NOT NULL,
        version           INTEGER NOT NULL DEFAULT 1,
        UNIQUE (chore_id, occurrence_key)
      );
      CREATE INDEX assignments_profile_due ON chore_assignments(profile_id, due_at);
      CREATE INDEX assignments_status ON chore_assignments(status);

      CREATE TABLE grocery_lists (
        id          TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        name        TEXT NOT NULL,
        store       TEXT,
        kind        TEXT NOT NULL DEFAULT 'shopping',
        is_default  INTEGER NOT NULL DEFAULT 0,
        sort_order  INTEGER NOT NULL DEFAULT 0,
        created_at  TEXT NOT NULL
      );

      CREATE TABLE grocery_items (
        id               TEXT PRIMARY KEY,
        list_id          TEXT NOT NULL REFERENCES grocery_lists(id) ON DELETE CASCADE,
        household_id     TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        name             TEXT NOT NULL,
        category         TEXT NOT NULL DEFAULT 'Other',
        quantity         TEXT,
        unit             TEXT,
        note             TEXT,
        done             INTEGER NOT NULL DEFAULT 0,
        done_by          TEXT,
        done_at          TEXT,
        added_by         TEXT NOT NULL,
        est_price_cents  INTEGER,
        created_at       TEXT NOT NULL,
        updated_at       TEXT NOT NULL,
        version          INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX grocery_items_list ON grocery_items(list_id, done);

      CREATE TABLE inventory_items (
        id           TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        name         TEXT NOT NULL,
        quantity     TEXT,
        unit         TEXT,
        location     TEXT,
        low_stock    INTEGER NOT NULL DEFAULT 0,
        note         TEXT,
        updated_at   TEXT NOT NULL
      );

      CREATE TABLE meal_plans (
        id           TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        week_start   TEXT NOT NULL,
        created_at   TEXT NOT NULL,
        UNIQUE (household_id, week_start)
      );

      CREATE TABLE meal_entries (
        id          TEXT PRIMARY KEY,
        plan_id     TEXT NOT NULL REFERENCES meal_plans(id) ON DELETE CASCADE,
        date        TEXT NOT NULL,
        meal_type   TEXT NOT NULL DEFAULT 'dinner',
        title       TEXT NOT NULL,
        notes       TEXT,
        assigned_to TEXT REFERENCES profiles(id) ON DELETE SET NULL,
        ingredients TEXT NOT NULL DEFAULT '[]',
        version     INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX meal_entries_plan ON meal_entries(plan_id);

      CREATE TABLE bills (
        id           TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        name         TEXT NOT NULL,
        provider     TEXT,
        amount_cents INTEGER NOT NULL,
        category     TEXT NOT NULL DEFAULT 'Household',
        recurrence   TEXT NOT NULL DEFAULT 'MONTHLY',
        due_date     TEXT NOT NULL,
        autopay      INTEGER NOT NULL DEFAULT 0,
        notes        TEXT,
        active       INTEGER NOT NULL DEFAULT 1,
        icon         TEXT,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL,
        version      INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE bill_payments (
        id           TEXT PRIMARY KEY,
        bill_id      TEXT NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
        period_key   TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        status       TEXT NOT NULL DEFAULT 'confirmed',
        paid_at      TEXT,
        paid_by      TEXT,
        method       TEXT,
        note         TEXT,
        version      INTEGER NOT NULL DEFAULT 1,
        UNIQUE (bill_id, period_key)
      );

      CREATE TABLE budgets (
        id                 TEXT PRIMARY KEY,
        household_id       TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        category           TEXT NOT NULL,
        monthly_limit_cents INTEGER NOT NULL,
        UNIQUE (household_id, category)
      );

      CREATE TABLE expenses (
        id           TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        category     TEXT NOT NULL DEFAULT 'Household',
        amount_cents INTEGER NOT NULL,
        spent_on     TEXT NOT NULL,
        note         TEXT,
        trip_id      TEXT REFERENCES trips(id) ON DELETE SET NULL,
        created_by   TEXT NOT NULL,
        created_at   TEXT NOT NULL
      );

      CREATE TABLE trips (
        id             TEXT PRIMARY KEY,
        household_id   TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        title          TEXT NOT NULL,
        destination    TEXT NOT NULL,
        start_date     TEXT NOT NULL,
        end_date       TEXT NOT NULL,
        notes          TEXT,
        budget_cents   INTEGER NOT NULL DEFAULT 0,
        cover          TEXT,
        participant_ids TEXT NOT NULL DEFAULT '[]',
        status         TEXT NOT NULL DEFAULT 'planning',
        created_at     TEXT NOT NULL,
        updated_at     TEXT NOT NULL,
        version        INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE trip_itinerary (
        id           TEXT PRIMARY KEY,
        trip_id      TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        date         TEXT NOT NULL,
        time         TEXT,
        title        TEXT NOT NULL,
        notes        TEXT,
        is_reservation INTEGER NOT NULL DEFAULT 0,
        confirmation TEXT,
        cost_cents   INTEGER NOT NULL DEFAULT 0,
        budget_category TEXT NOT NULL DEFAULT 'Other',
        version      INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE trip_meals (
        id          TEXT PRIMARY KEY,
        trip_id     TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        date        TEXT NOT NULL,
        meal_type   TEXT NOT NULL DEFAULT 'dinner',
        title       TEXT NOT NULL,
        assigned_to TEXT REFERENCES profiles(id) ON DELETE SET NULL,
        version     INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE trip_packing (
        id                 TEXT PRIMARY KEY,
        trip_id            TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        name               TEXT NOT NULL,
        category           TEXT NOT NULL DEFAULT 'Miscellaneous',
        quantity           TEXT,
        need_to_buy        INTEGER NOT NULL DEFAULT 0,
        assigned_to        TEXT REFERENCES profiles(id) ON DELETE SET NULL,
        packed             INTEGER NOT NULL DEFAULT 0,
        notes              TEXT,
        grocery_item_id    TEXT,
        chore_assignment_id TEXT,
        version            INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX trip_packing_trip ON trip_packing(trip_id);

      CREATE TABLE trip_tasks (
        id          TEXT PRIMARY KEY,
        trip_id     TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
        title       TEXT NOT NULL,
        assigned_to TEXT REFERENCES profiles(id) ON DELETE SET NULL,
        done        INTEGER NOT NULL DEFAULT 0,
        version     INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE packing_templates (
        id           TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        name         TEXT NOT NULL,
        items        TEXT NOT NULL DEFAULT '[]',
        created_at   TEXT NOT NULL
      );

      CREATE TABLE notifications (
        id          TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        profile_id  TEXT REFERENCES profiles(id) ON DELETE CASCADE,
        kind        TEXT NOT NULL,
        title       TEXT NOT NULL,
        body        TEXT,
        link        TEXT,
        dedupe_key  TEXT UNIQUE,
        created_at  TEXT NOT NULL,
        read_at     TEXT
      );
      CREATE INDEX notifications_profile ON notifications(profile_id, created_at);

      CREATE TABLE idempotency (
        key         TEXT PRIMARY KEY,
        profile_id  TEXT,
        status      INTEGER NOT NULL,
        response    TEXT NOT NULL,
        created_at  TEXT NOT NULL
      );
    `,
  },
  {
    version: 2,
    name: 'tv pairing codes',
    sql: `
      -- One-time codes that let a television sign in without typing a PIN on a
      -- remote. The polling token is stored hashed: it is the only credential
      -- the TV holds, and it is useless once the code is redeemed.
      CREATE TABLE pairing_codes (
        code        TEXT PRIMARY KEY,
        token_hash  TEXT NOT NULL UNIQUE,
        profile_id  TEXT REFERENCES profiles(id) ON DELETE CASCADE,
        status      TEXT NOT NULL DEFAULT 'pending',
        attempts    INTEGER NOT NULL DEFAULT 0,
        created_at  TEXT NOT NULL,
        expires_at  TEXT NOT NULL,
        approved_at TEXT
      );
      CREATE INDEX pairing_codes_expiry ON pairing_codes(expires_at);
    `,
  },
  {
    version: 3,
    name: 'subscribed calendars',
    sql: `
      -- Read-only calendars the household subscribes to. Their events are copied
      -- in, so the schedule keeps working when the source is unreachable.
      CREATE TABLE calendar_feeds (
        id           TEXT PRIMARY KEY,
        name         TEXT NOT NULL,
        url          TEXT NOT NULL,
        color        TEXT NOT NULL DEFAULT '#38bdf8',
        enabled      INTEGER NOT NULL DEFAULT 1,
        last_sync_at TEXT,
        last_status  TEXT,
        last_error   TEXT,
        last_hash    TEXT,
        event_count  INTEGER NOT NULL DEFAULT 0,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
      );

      CREATE TABLE calendar_feed_events (
        feed_id     TEXT NOT NULL REFERENCES calendar_feeds(id) ON DELETE CASCADE,
        uid         TEXT NOT NULL,
        title       TEXT NOT NULL,
        description TEXT,
        location    TEXT,
        starts_at   TEXT NOT NULL,
        ends_at     TEXT NOT NULL,
        all_day     INTEGER NOT NULL DEFAULT 0,
        imported_at TEXT NOT NULL,
        PRIMARY KEY (feed_id, uid)
      );
      CREATE INDEX calendar_feed_events_range ON calendar_feed_events(starts_at, ends_at);
    `,
  },
  {
    version: 4,
    name: 'event invitations',
    sql: `
      -- A guest link opens exactly one event and nothing else. Only the token's
      -- hash is stored, so a copied database cannot be used to open invitations.
      CREATE TABLE event_invites (
        id              TEXT PRIMARY KEY,
        event_id        TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
        occurrence_date TEXT,
        token_hash      TEXT NOT NULL UNIQUE,
        guest_name      TEXT,
        rsvp            TEXT NOT NULL DEFAULT 'pending',
        note            TEXT,
        created_by      TEXT NOT NULL,
        created_at      TEXT NOT NULL,
        responded_at    TEXT,
        expires_at      TEXT NOT NULL,
        last_viewed_at  TEXT,
        revoked         INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX event_invites_event ON event_invites(event_id);
      CREATE INDEX event_invites_expiry ON event_invites(expires_at);
    `,
  },
  {
    version: 5,
    name: 'installation branding',
    sql: `
      -- Installation identity (name, logo, icon, splash, font). Deliberately a
      -- single row separate from household data: a brand can be exported,
      -- imported or reset without touching members or permissions.
      CREATE TABLE branding (
        id         INTEGER PRIMARY KEY CHECK (id = 1),
        json       TEXT NOT NULL,
        rev        INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        updated_by TEXT REFERENCES profiles(id) ON DELETE SET NULL
      );
    `,
  },
  {
    version: 6,
    name: 'write-capable calendar connections',
    sql: `
      -- OAuth and CalDAV connections whose calendars can be written back to.
      -- Credentials are encrypted with the installation key before they land here.
      CREATE TABLE calendar_connections (
        id            TEXT PRIMARY KEY,
        household_id  TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        provider      TEXT NOT NULL CHECK (provider IN ('google', 'microsoft', 'caldav')),
        name          TEXT NOT NULL,
        account_label TEXT,
        calendar_id   TEXT NOT NULL,
        calendar_name TEXT,
        credentials   TEXT NOT NULL,
        color         TEXT NOT NULL DEFAULT '#38bdf8',
        access_role   TEXT,
        writable      INTEGER NOT NULL DEFAULT 1,
        enabled       INTEGER NOT NULL DEFAULT 1,
        last_sync_at  TEXT,
        last_status   TEXT,
        last_error    TEXT,
        event_count   INTEGER NOT NULL DEFAULT 0,
        created_at    TEXT NOT NULL,
        updated_at    TEXT NOT NULL
      );

      CREATE TABLE calendar_connection_events (
        connection_id TEXT NOT NULL REFERENCES calendar_connections(id) ON DELETE CASCADE,
        external_id   TEXT NOT NULL,
        uid           TEXT NOT NULL,
        title         TEXT NOT NULL,
        description   TEXT,
        location      TEXT,
        starts_at     TEXT NOT NULL,
        ends_at       TEXT NOT NULL,
        all_day       INTEGER NOT NULL DEFAULT 0,
        href          TEXT,
        imported_at   TEXT NOT NULL,
        PRIMARY KEY (connection_id, external_id)
      );
      CREATE INDEX calendar_connection_events_range ON calendar_connection_events(starts_at, ends_at);

      -- A local event keeps the provider event it created, so edits and deletes
      -- can be sent upstream instead of only changing this database.
      CREATE TABLE event_external_links (
        event_id      TEXT PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
        connection_id TEXT NOT NULL REFERENCES calendar_connections(id) ON DELETE CASCADE,
        external_id   TEXT NOT NULL,
        etag          TEXT,
        created_at    TEXT NOT NULL
      );
      CREATE INDEX event_external_links_connection ON event_external_links(connection_id, external_id);

      -- One-time OAuth state. The browser carries only the random state value;
      -- the household and requested calendar stay server-side until the callback.
      CREATE TABLE calendar_oauth_states (
        state         TEXT PRIMARY KEY,
        provider      TEXT NOT NULL CHECK (provider IN ('google', 'microsoft')),
        household_id  TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        profile_id    TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        calendar_id   TEXT NOT NULL,
        name          TEXT NOT NULL,
        color         TEXT NOT NULL DEFAULT '#38bdf8',
        created_at    TEXT NOT NULL,
        expires_at    TEXT NOT NULL
      );
    `,
  },
  {
    version: 7,
    name: 'provider account calendar import',
    sql: `
      -- OAuth states remember whether the user asked to import every calendar
      -- in the account, rather than only the one named in the form.
      ALTER TABLE calendar_oauth_states ADD COLUMN all_calendars INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 8,
    name: 'public household admission',
    sql: `
      CREATE TABLE household_invitations (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        redeemed_at TEXT,
        browser_hash TEXT UNIQUE,
        browser_expires_at TEXT,
        revoked_at TEXT
      );
      ALTER TABLE sessions ADD COLUMN household_invite_id TEXT REFERENCES household_invitations(id);
      CREATE INDEX sessions_household_invite ON sessions(household_invite_id);
      INSERT INTO meta (key, value)
        SELECT 'public_access_mode', 'transition' WHERE EXISTS (SELECT 1 FROM household);
      DELETE FROM idempotency;
    `,
  },
  {
    version: 9,
    name: 'household cookbook',
    sql: `
      CREATE TABLE recipes (
        id TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        ingredients TEXT NOT NULL DEFAULT '[]',
        instructions TEXT NOT NULL DEFAULT '[]',
        servings TEXT NOT NULL DEFAULT '',
        prep_minutes INTEGER,
        cook_minutes INTEGER,
        category TEXT NOT NULL DEFAULT '',
        dietary_labels TEXT NOT NULL DEFAULT '[]',
        source_url TEXT NOT NULL DEFAULT '',
        source_attribution TEXT NOT NULL DEFAULT '',
        photo TEXT,
        notes TEXT NOT NULL DEFAULT '',
        favorite INTEGER NOT NULL DEFAULT 0,
        created_by TEXT NOT NULL REFERENCES profiles(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX recipes_household_updated ON recipes(household_id, updated_at DESC);
    `,
  },
  {
    version: 10,
    name: 'chore reward goals and redemptions',
    sql: `
      CREATE TABLE chore_rewards (
        id TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        cost INTEGER NOT NULL CHECK(cost > 0),
        active INTEGER NOT NULL DEFAULT 1,
        created_by TEXT NOT NULL REFERENCES profiles(id),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE reward_goals (
        profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        reward_id TEXT NOT NULL REFERENCES chore_rewards(id),
        updated_at TEXT NOT NULL
      );
      CREATE TABLE reward_requests (
        id TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        profile_id TEXT NOT NULL REFERENCES profiles(id),
        reward_id TEXT NOT NULL REFERENCES chore_rewards(id),
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        cost INTEGER NOT NULL CHECK(cost > 0),
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'declined', 'cancelled')),
        request_key TEXT NOT NULL,
        requested_at TEXT NOT NULL,
        reviewed_at TEXT,
        reviewed_by TEXT REFERENCES profiles(id),
        version INTEGER NOT NULL DEFAULT 1,
        UNIQUE(household_id, profile_id, request_key)
      );
      CREATE INDEX reward_requests_profile_status ON reward_requests(household_id, profile_id, status);
    `,
  },
  {
    version: 11,
    name: 'recipe meal snapshots and reviewed shopping transfers',
    sql: `
      ALTER TABLE meal_entries ADD COLUMN recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL;
      ALTER TABLE meal_entries ADD COLUMN recipe_snapshot TEXT;
      ALTER TABLE meal_entries ADD COLUMN base_servings REAL;
      ALTER TABLE meal_entries ADD COLUMN servings REAL;
      CREATE TABLE ingredient_transfers (
        id TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        profile_id TEXT NOT NULL REFERENCES profiles(id),
        request_key TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        source TEXT NOT NULL,
        result TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(household_id, profile_id, request_key)
      );
    `,
  },
  {
    version: 12,
    name: 'phone approved QR television connections',
    sql: `
      CREATE TABLE device_connections (
        id TEXT PRIMARY KEY,
        token_hash TEXT NOT NULL UNIQUE,
        approval_hash TEXT NOT NULL UNIQUE,
        display_code TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending','approved','redeemed')),
        profile_id TEXT REFERENCES profiles(id) ON DELETE CASCADE,
        approver_session_id TEXT,
        household_invite_id TEXT REFERENCES household_invitations(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL
      );
      CREATE INDEX device_connections_expiry ON device_connections(expires_at);
    `,
  },
  {
    version: 13,
    name: 'paired TV viewer selection',
    sql: `
      ALTER TABLE profiles ADD COLUMN tv_calendar_sources TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE sessions ADD COLUMN tv_viewer_id TEXT;
      ALTER TABLE sessions ADD COLUMN tv_viewer_mode TEXT NOT NULL DEFAULT 'household';
      CREATE TABLE display_weather_cache(location_key TEXT PRIMARY KEY,payload TEXT NOT NULL,updated_at INTEGER NOT NULL,attempt_at INTEGER NOT NULL);
    `,
  },
  {
    version: 14,
    name: 'thanksgiving display effects',
    // The Thanksgiving decorations are new effect values; the data change is
    // the one-time settings backfill that migrate() runs for this version.
    sql: `SELECT 1;`,
  },
  {
    version: 15,
    name: 'family messaging and official weather alerts',
    sql: `
      -- Messaging is deliberately separate from notifications: a message is
      -- household content with its own history, recipients and receipts.
      CREATE TABLE conversations (
        id              TEXT PRIMARY KEY,
        household_id    TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        kind            TEXT NOT NULL CHECK (kind IN ('direct','group','announcement')),
        title           TEXT NOT NULL DEFAULT '',
        created_by      TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL,
        last_message_at TEXT,
        version         INTEGER NOT NULL DEFAULT 1
      );
      CREATE INDEX conversations_household ON conversations(household_id, last_message_at DESC);

      CREATE TABLE conversation_members (
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        profile_id      TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        joined_at       TEXT NOT NULL,
        last_read_at    TEXT,
        PRIMARY KEY (conversation_id, profile_id)
      );
      CREATE INDEX conversation_members_profile ON conversation_members(profile_id);

      CREATE TABLE messages (
        id              TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        sender_id       TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        body            TEXT NOT NULL,
        kind            TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text','emergency')),
        needs_ack       INTEGER NOT NULL DEFAULT 0,
        created_at      TEXT NOT NULL
      );
      CREATE INDEX messages_conversation ON messages(conversation_id, created_at DESC);

      CREATE TABLE message_acks (
        message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
        profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        acked_at   TEXT NOT NULL,
        PRIMARY KEY (message_id, profile_id)
      );

      -- Places the household asked the server to watch. The NWS forecast zone
      -- is resolved once and stored, so polling needs one request per place.
      CREATE TABLE alert_locations (
        id           TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        label        TEXT NOT NULL,
        latitude     REAL NOT NULL,
        longitude    REAL NOT NULL,
        state        TEXT,
        zone         TEXT,
        timezone     TEXT,
        created_by   TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        created_at   TEXT NOT NULL,
        updated_at   TEXT NOT NULL
      );
      CREATE INDEX alert_locations_household ON alert_locations(household_id);

      -- The last official copy of each alert. Alerts disappear from the NWS feed
      -- when they end, so the lifecycle is kept locally: active until the next
      -- successful fetch no longer lists it, or until its stated expiry passes.
      CREATE TABLE alerts (
        id           TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        event        TEXT NOT NULL,
        headline     TEXT NOT NULL,
        description  TEXT NOT NULL DEFAULT '',
        instruction  TEXT NOT NULL DEFAULT '',
        severity     TEXT NOT NULL DEFAULT 'Unknown',
        certainty    TEXT NOT NULL DEFAULT '',
        urgency      TEXT NOT NULL DEFAULT '',
        category     TEXT NOT NULL DEFAULT '',
        area         TEXT NOT NULL DEFAULT '',
        sender_name  TEXT NOT NULL DEFAULT '',
        effective    TEXT,
        expires      TEXT,
        ends         TEXT,
        location_ids TEXT NOT NULL DEFAULT '[]',
        state        TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active','expired')),
        first_seen   TEXT NOT NULL,
        last_seen    TEXT NOT NULL
      );
      CREATE INDEX alerts_household_state ON alerts(household_id, state, expires);
    `,
  },
  {
    version: 16,
    name: 'reelcipe phone pairing and automatic recipe sync',
    sql: `
      -- One row per phone app a parent paired by QR. Only the hash of the
      -- token is stored, so a copy of the database cannot be used to push.
      CREATE TABLE app_links (
        id           TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        profile_id   TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        app          TEXT NOT NULL CHECK (app IN ('reelcipe')),
        name         TEXT NOT NULL DEFAULT '',
        token_hash   TEXT UNIQUE,
        pairing_hash TEXT UNIQUE,
        pairing_code TEXT,
        status       TEXT NOT NULL CHECK (status IN ('pending','active','revoked')),
        created_at   TEXT NOT NULL,
        expires_at   TEXT,
        activated_at TEXT,
        last_sync_at TEXT,
        revoked_at   TEXT
      );
      CREATE INDEX app_links_household ON app_links(household_id, status);

      -- Maps a recipe on the phone to the household row it became, so a repeat
      -- push updates instead of inserting a second copy. A NULL recipe_id is
      -- the tombstone that stops a deleted recipe from coming back, and
      -- synced_household_version is how a two-sided edit is noticed.
      CREATE TABLE recipe_links (
        link_id                  TEXT NOT NULL REFERENCES app_links(id) ON DELETE CASCADE,
        external_id              TEXT NOT NULL,
        recipe_id                TEXT REFERENCES recipes(id) ON DELETE SET NULL,
        external_updated_at      INTEGER NOT NULL DEFAULT 0,
        synced_household_version INTEGER NOT NULL DEFAULT 0,
        deleted_at               TEXT,
        created_at               TEXT NOT NULL,
        updated_at               TEXT NOT NULL,
        PRIMARY KEY (link_id, external_id)
      );
      CREATE INDEX recipe_links_recipe ON recipe_links(recipe_id);
    `,
  },
  {
    version: 17,
    name: 'private Carribrary reader links',
    sql: `
      -- A reader link belongs to one FCC profile. The Carribrary token is
      -- encrypted with the installation key; no household-wide token exists.
      CREATE TABLE reader_links (
        id                TEXT PRIMARY KEY,
        household_id      TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        profile_id        TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        server_url        TEXT NOT NULL,
        library_name      TEXT NOT NULL DEFAULT '',
        remote_reader_id  TEXT NOT NULL,
        remote_reader_name TEXT NOT NULL DEFAULT '',
        credential        TEXT NOT NULL,
        status            TEXT NOT NULL DEFAULT 'active'
                          CHECK (status IN ('active','authorization_lost','disconnected')),
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL,
        last_verified_at  TEXT,
        last_sync_at      TEXT,
        last_error        TEXT,
        revoked_at        TEXT
      );
      CREATE UNIQUE INDEX reader_links_profile ON reader_links(profile_id);

      -- A claimed code is shown for confirmation, then saved. The short-lived
      -- token never reaches the browser.
      CREATE TABLE reader_link_previews (
        id                TEXT PRIMARY KEY,
        household_id      TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        profile_id        TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        server_url        TEXT NOT NULL,
        library_name      TEXT NOT NULL DEFAULT '',
        remote_reader_id  TEXT NOT NULL,
        remote_reader_name TEXT NOT NULL DEFAULT '',
        credential        TEXT NOT NULL,
        created_at        TEXT NOT NULL,
        expires_at        TEXT NOT NULL
      );
      CREATE INDEX reader_link_previews_profile ON reader_link_previews(profile_id, expires_at);

      -- Current title and page only. Notes and history are deliberately absent.
      CREATE TABLE reading_cache (
        link_id          TEXT NOT NULL REFERENCES reader_links(id) ON DELETE CASCADE,
        entry_id         TEXT NOT NULL,
        copy_id          TEXT NOT NULL,
        title            TEXT NOT NULL DEFAULT '',
        author           TEXT NOT NULL DEFAULT '',
        cover_url        TEXT NOT NULL DEFAULT '',
        status           TEXT NOT NULL DEFAULT 'want',
        current_page     INTEGER NOT NULL DEFAULT 0,
        total_pages      INTEGER NOT NULL DEFAULT 0,
        unit             TEXT NOT NULL DEFAULT 'page',
        revision         INTEGER NOT NULL DEFAULT 0,
        remote_updated_at TEXT NOT NULL,
        due_date         TEXT,
        synced_at        TEXT NOT NULL,
        PRIMARY KEY (link_id, entry_id)
      );

      -- Pages are kept at Carribrary. FCC stores only an unsent edit and a
      -- stable request ID so a retry cannot add a second entry.
      CREATE TABLE reading_outbox (
        link_id          TEXT NOT NULL REFERENCES reader_links(id) ON DELETE CASCADE,
        entry_id         TEXT NOT NULL,
        copy_id          TEXT NOT NULL,
        current_page     INTEGER NOT NULL,
        total_pages      INTEGER NOT NULL,
        expected_revision INTEGER NOT NULL,
        request_id       TEXT NOT NULL,
        state            TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','failed')),
        error            TEXT,
        created_at       TEXT NOT NULL,
        updated_at       TEXT NOT NULL,
        PRIMARY KEY (link_id, entry_id)
      );

      CREATE TABLE reading_receipts (
        link_id    TEXT NOT NULL REFERENCES reader_links(id) ON DELETE CASCADE,
        request_id TEXT NOT NULL,
        result     TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (link_id, request_id)
      );
    `,
  },
  {
    version: 18,
    name: 'reading goals, sessions, ratings and circulation display',
    sql: `
      ALTER TABLE reader_links ADD COLUMN goal_year INTEGER;
      ALTER TABLE reader_links ADD COLUMN annual_goal INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE reader_links ADD COLUMN completed_this_year INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE reading_cache ADD COLUMN rating INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE reading_cache ADD COLUMN started_date TEXT NOT NULL DEFAULT '';
      ALTER TABLE reading_cache ADD COLUMN sessions_json TEXT NOT NULL DEFAULT '[]';
      ALTER TABLE reading_cache ADD COLUMN annotation_count INTEGER NOT NULL DEFAULT 0;

      -- Circulation is read-only here. Carribrary stays authoritative and FCC
      -- keeps a copy only for the reader's private dashboard and reminders.
      CREATE TABLE reading_loans (
        link_id       TEXT NOT NULL REFERENCES reader_links(id) ON DELETE CASCADE,
        loan_id       TEXT NOT NULL,
        copy_id       TEXT NOT NULL,
        title         TEXT NOT NULL DEFAULT '',
        author        TEXT NOT NULL DEFAULT '',
        cover_url     TEXT NOT NULL DEFAULT '',
        checkout_date TEXT NOT NULL DEFAULT '',
        due_date      TEXT,
        returned_date TEXT,
        overdue       INTEGER NOT NULL DEFAULT 0,
        renewal_count INTEGER NOT NULL DEFAULT 0,
        synced_at     TEXT NOT NULL,
        PRIMARY KEY (link_id, loan_id)
      );
      CREATE INDEX reading_loans_link_due ON reading_loans(link_id, due_date);

      CREATE TABLE reading_holds (
        link_id    TEXT NOT NULL REFERENCES reader_links(id) ON DELETE CASCADE,
        hold_id    TEXT NOT NULL,
        request_id TEXT NOT NULL DEFAULT '',
        copy_id    TEXT NOT NULL,
        title      TEXT NOT NULL DEFAULT '',
        author     TEXT NOT NULL DEFAULT '',
        stage      TEXT NOT NULL DEFAULT '',
        status     TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT '',
        synced_at  TEXT NOT NULL,
        PRIMARY KEY (link_id, hold_id)
      );
    `,
  },
  {
    version: 19,
    name: 'Carribrary progress consent scopes',
    sql: `
      -- Carribrary tells FCC which grants the reader gave in its own
      -- Connected reading card. An empty value marks a link made before
      -- scopes existed; it keeps the access it was created with.
      ALTER TABLE reader_links ADD COLUMN scopes TEXT NOT NULL DEFAULT '';
      ALTER TABLE reader_link_previews ADD COLUMN scopes TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    version: 20,
    name: 'family frame albums, guest uploads and per-screen photos',
    sql: `
      -- A Family Frame album belongs to one household. Photos live on disk in
      -- <data>/frame; the row keeps only what the TV needs to list them.
      CREATE TABLE frame_albums (
        id                TEXT PRIMARY KEY,
        household_id      TEXT NOT NULL,
        name              TEXT NOT NULL,
        approval_required INTEGER NOT NULL DEFAULT 0,
        rev               INTEGER NOT NULL DEFAULT 1,
        created_by        TEXT,
        created_at        TEXT NOT NULL,
        updated_at        TEXT NOT NULL
      );
      CREATE INDEX frame_albums_household ON frame_albums(household_id, created_at);

      CREATE TABLE frame_photos (
        id           TEXT PRIMARY KEY,
        album_id     TEXT NOT NULL REFERENCES frame_albums(id) ON DELETE CASCADE,
        household_id TEXT NOT NULL,
        status       TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('pending','approved')),
        guest_name   TEXT,
        source       TEXT NOT NULL DEFAULT 'household' CHECK (source IN ('household','invite')),
        file         TEXT NOT NULL,
        content_type TEXT NOT NULL,
        bytes        INTEGER NOT NULL DEFAULT 0,
        width        INTEGER NOT NULL DEFAULT 0,
        height       INTEGER NOT NULL DEFAULT 0,
        uploaded_at  TEXT NOT NULL
      );
      CREATE INDEX frame_photos_album ON frame_photos(album_id, uploaded_at);
      CREATE INDEX frame_photos_household ON frame_photos(household_id);

      -- One invite link adds photos to one album and reads nothing back.
      CREATE TABLE frame_invites (
        id           TEXT PRIMARY KEY,
        household_id TEXT NOT NULL,
        album_id     TEXT NOT NULL REFERENCES frame_albums(id) ON DELETE CASCADE,
        token        TEXT NOT NULL UNIQUE,
        label        TEXT NOT NULL DEFAULT '',
        uploads      INTEGER NOT NULL DEFAULT 0,
        created_by   TEXT,
        created_at   TEXT NOT NULL,
        revoked_at   TEXT
      );
      CREATE INDEX frame_invites_album ON frame_invites(album_id, created_at);

      -- Each television keeps its own album and startup behavior. The key is
      -- random and made by the TV itself, so two screens never share one row.
      CREATE TABLE frame_tv_settings (
        household_id      TEXT NOT NULL,
        device_key        TEXT NOT NULL,
        album_id          TEXT,
        start_on_photos   INTEGER NOT NULL DEFAULT 0,
        idle_minutes      INTEGER NOT NULL DEFAULT 0,
        slideshow_seconds INTEGER NOT NULL DEFAULT 12,
        updated_at        TEXT NOT NULL,
        PRIMARY KEY (household_id, device_key)
      );
    `,
  },
  {
    // 0.11.0: a TV introduces itself, so a phone can list the household's
    // screens and choose which one opens in photos at startup.
    version: 21,
    name: 'frame screen names',
    sql: `
      ALTER TABLE frame_tv_settings ADD COLUMN name TEXT NOT NULL DEFAULT '';
      ALTER TABLE frame_tv_settings ADD COLUMN last_seen_at TEXT;
    `,
  },
  {
    // 0.13.0: Kiosk Studio is the kiosk, so the stored "enabled" flag is true.
    // The flag stays in the shape for older clients; the backfill below sets it.
    version: 22,
    name: 'kiosk studio always on',
    sql: 'SELECT 1;',
  },
  {
    // 0.9.6: cookbook categories. The starter names live in shared/recipes.ts,
    // so the list can grow in a release without another migration. This table
    // holds only the names a household adds itself.
    version: 23,
    name: 'cookbook categories',
    sql: `
      CREATE TABLE recipe_categories (
        household_id TEXT NOT NULL,
        name         TEXT NOT NULL COLLATE NOCASE,
        created_by   TEXT,
        created_at   TEXT NOT NULL,
        PRIMARY KEY (household_id, name)
      );
      -- Every recipe needs a group, so an old blank value joins the fallback.
      UPDATE recipes SET category = 'Miscellaneous' WHERE TRIM(category) = '';
    `,
  },
  {
    // 0.9.6: the pairing limits (phone sync and TV) live in the database, so
    // every server process on the same file counts the same attempts and a
    // restart does not clear them. Rows are short-lived counters, not data.
    version: 24,
    name: 'phone pairing attempts',
    sql: `
      CREATE TABLE IF NOT EXISTS pair_attempts (
        key      TEXT NOT NULL PRIMARY KEY,
        count    INTEGER NOT NULL,
        reset_at INTEGER NOT NULL
      );
    `,
  },
  {
    // 0.9.6: every limit shares one table now — QR connections, sign-in tries,
    // invites, recipe imports and both pairing limits. The counts are already
    // stored, so a rename is enough and every live window stays intact.
    version: 25,
    name: 'shared rate limits',
    sql: 'ALTER TABLE pair_attempts RENAME TO rate_limits;',
  },
  {
    // 0.9.9: a television can be a passive display, a remote-controlled
    // dashboard or a touchscreen. Its PIN entry can use the physical number
    // keys, the on-screen keypad, or both. Existing screens stay passive and
    // keep both PIN methods until an administrator chooses.
    version: 26,
    name: 'TV interaction and PIN preferences',
    sql: `
      ALTER TABLE frame_tv_settings ADD COLUMN interaction_mode TEXT NOT NULL DEFAULT 'display';
      ALTER TABLE frame_tv_settings ADD COLUMN pin_input TEXT NOT NULL DEFAULT 'hybrid';
    `,
  },
  {
    // 0.9.9: a TV session is bound to the screen that paired it. The mode is
    // read from this session, never from a header another client can spoof.
    // A TV session from before this release has no key, so sign it out once
    // and let the TV pair or sign in again. A later header cannot claim it.
    version: 27,
    name: 'bind TV sessions to their screen',
    sql: `
      ALTER TABLE sessions ADD COLUMN device_key TEXT;
      DELETE FROM sessions WHERE device = 'tv';
    `,
  },
  {
    // 0.9.9: weather moved from one Open-Meteo request to NWS/MET Norway with
    // provider-specific cache lifetimes and randomized refresh. Old rows stay
    // readable but are ignored because their key has no provider dimension.
    version: 28,
    name: 'provider-aware weather cache',
    sql: `
      ALTER TABLE display_weather_cache ADD COLUMN provider TEXT NOT NULL DEFAULT '';
      ALTER TABLE display_weather_cache ADD COLUMN refresh_at INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE display_weather_cache ADD COLUMN expires_at INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE display_weather_cache ADD COLUMN last_modified TEXT;
    `,
  },
  {
    version: 29,
    name: 'household landscape scene packs',
    sql: `
      CREATE TABLE scene_packs (
        id TEXT PRIMARY KEY, household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        name TEXT NOT NULL, attribution TEXT NOT NULL DEFAULT '', license TEXT NOT NULL DEFAULT '',
        documents TEXT NOT NULL DEFAULT '{}', weather_mode TEXT NOT NULL DEFAULT 'condition', revision INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );
      CREATE TABLE scene_pack_images (
        pack_id TEXT NOT NULL REFERENCES scene_packs(id) ON DELETE CASCADE,
        condition TEXT NOT NULL, phase TEXT NOT NULL, content_type TEXT NOT NULL,
        width INTEGER NOT NULL, height INTEGER NOT NULL, bytes BLOB NOT NULL,
        PRIMARY KEY(pack_id,condition,phase)
      );
    `,
  },
  {
    // Deleting a reward must keep its request history. The request keeps its
    // own title, description and cost snapshot, so the link becomes optional.
    version: 30,
    name: 'keep reward request history after reward deletion',
    sql: `
      CREATE TABLE reward_requests_new (
        id TEXT PRIMARY KEY,
        household_id TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        profile_id TEXT NOT NULL REFERENCES profiles(id),
        reward_id TEXT REFERENCES chore_rewards(id) ON DELETE SET NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        cost INTEGER NOT NULL CHECK(cost > 0),
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'declined', 'cancelled')),
        request_key TEXT NOT NULL,
        requested_at TEXT NOT NULL,
        reviewed_at TEXT,
        reviewed_by TEXT REFERENCES profiles(id),
        version INTEGER NOT NULL DEFAULT 1,
        UNIQUE(household_id, profile_id, request_key)
      );
      INSERT INTO reward_requests_new
        (id, household_id, profile_id, reward_id, title, description, cost, status, request_key, requested_at, reviewed_at, reviewed_by, version)
      SELECT id, household_id, profile_id, reward_id, title, description, cost, status, request_key, requested_at, reviewed_at, reviewed_by, version
      FROM reward_requests;
      DROP TABLE reward_requests;
      ALTER TABLE reward_requests_new RENAME TO reward_requests;
      CREATE INDEX reward_requests_profile_status ON reward_requests(household_id, profile_id, status);
    `,
  },
  {
    // Only a screen that uses Kiosk Studio counts as a TV. Existing rows that a
    // TV session already uses stay listed; browser-only album preferences stay
    // hidden until someone locks that device into Kiosk Studio.
    version: 31,
    name: 'count only kiosk studio screens as TVs',
    sql: `
      ALTER TABLE frame_tv_settings ADD COLUMN kiosk_locked INTEGER NOT NULL DEFAULT 0;
      UPDATE frame_tv_settings SET kiosk_locked = 1
       WHERE device_key IN (
         SELECT device_key FROM sessions WHERE device = 'tv' AND device_key IS NOT NULL
       );
    `,
  },
  {
    // A locked tablet must stay locked after it clears its browser data or
    // opens another address. Keep the device fingerprint on the lock row and on
    // the session that made the lock, so the server can recognise it without
    // trusting a screen key stored in the browser.
    version: 32,
    name: 'hold tablet kiosk lock on the server',
    sql: `
      ALTER TABLE frame_tv_settings ADD COLUMN kiosk_fingerprint TEXT NOT NULL DEFAULT '';
      ALTER TABLE sessions ADD COLUMN kiosk_fingerprint TEXT NOT NULL DEFAULT '';
    `,
  },
  {
    // Native photo import adds duplicate detection, optimised display and
    // thumbnail copies, and per-household photo storage limits. Existing
    // photos keep an empty hash until their next duplicate check.
    version: 33,
    name: 'family frame photo copies, duplicates and storage limits',
    sql: `
      ALTER TABLE frame_photos ADD COLUMN content_hash TEXT NOT NULL DEFAULT '';
      ALTER TABLE frame_photos ADD COLUMN thumbnail_file TEXT NOT NULL DEFAULT '';
      ALTER TABLE frame_photos ADD COLUMN display_file TEXT NOT NULL DEFAULT '';
      ALTER TABLE frame_photos ADD COLUMN thumbnail_bytes INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE frame_photos ADD COLUMN display_bytes INTEGER NOT NULL DEFAULT 0;
      CREATE INDEX frame_photos_album_hash ON frame_photos(album_id, content_hash);

      CREATE TABLE frame_storage_settings (
        household_id    TEXT PRIMARY KEY,
        max_photo_bytes INTEGER NOT NULL DEFAULT 12582912,
        max_total_bytes INTEGER NOT NULL DEFAULT 2147483648,
        updated_at      TEXT NOT NULL
      );
    `,
  },
  {
    version: 34,
    name: 'web push subscriptions',
    sql: `
      -- One row per browser push subscription. The subscription belongs to a
      -- signed-in phone or computer session, so signing out or ending the session
      -- removes it (ON DELETE CASCADE) and a shared screen cannot keep receiving
      -- another profile's notifications.
      CREATE TABLE push_subscriptions (
        id              TEXT PRIMARY KEY,
        household_id    TEXT NOT NULL REFERENCES household(id) ON DELETE CASCADE,
        profile_id      TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
        session_id      TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        endpoint        TEXT NOT NULL UNIQUE,
        p256dh          TEXT NOT NULL,
        auth            TEXT NOT NULL,
        user_agent      TEXT NOT NULL DEFAULT '',
        created_at      TEXT NOT NULL,
        updated_at      TEXT NOT NULL,
        last_success_at TEXT,
        failure_count   INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX push_subscriptions_profile ON push_subscriptions(profile_id);
      CREATE INDEX push_subscriptions_session ON push_subscriptions(session_id);
    `,
  },
];

/** Add decorations introduced after a household saved its effect list. */
export function backfillSeasonalEffects(): number {
  const row = get<{ settings: string }>('SELECT settings FROM household LIMIT 1');
  if (!row?.settings) return 0;
  let parsed: { displayEffects?: { effects?: unknown } };
  try {
    parsed = JSON.parse(row.settings) as typeof parsed;
  } catch {
    return 0;
  }
  const effects = parsed?.displayEffects?.effects;
  if (!Array.isArray(effects)) return 0;
  const missing = ['turkey', 'harvest', 'pilgrims'].filter((effect) => !effects.includes(effect));
  if (!missing.length) return 0;
  parsed.displayEffects = { ...parsed.displayEffects, effects: [...effects, ...missing] };
  run('UPDATE household SET settings = ? WHERE id = (SELECT id FROM household LIMIT 1)', JSON.stringify(parsed));
  return missing.length;
}

/** Every household runs Kiosk Studio now, so say so in the stored setting. */
export function backfillKioskStudioEnabled(): number {
  const row = get<{ id: string; settings: string }>('SELECT id, settings FROM household LIMIT 1');
  if (!row?.settings) return 0;
  let parsed: { kioskStudio?: { enabled?: boolean } };
  try {
    parsed = JSON.parse(row.settings) as typeof parsed;
  } catch {
    return 0;
  }
  const studio = parsed.kioskStudio;
  if (!studio || typeof studio !== 'object' || studio.enabled === true) return 0;
  studio.enabled = true;
  run('UPDATE household SET settings = ? WHERE id = ?', JSON.stringify(parsed), row.id);
  return 1;
}

/** Screens saved before 0.11.0 have no name yet; give them "TV 1", "TV 2". */
export function backfillFrameScreenNames(): number {
  const rows = all<{ household_id: string; device_key: string }>(
    'SELECT household_id, device_key FROM frame_tv_settings ORDER BY household_id, updated_at, device_key',
  );
  let renamed = 0;
  const seen = new Map<string, number>();
  for (const row of rows) {
    const index = (seen.get(row.household_id) ?? 0) + 1;
    seen.set(row.household_id, index);
    const result = run(
      "UPDATE frame_tv_settings SET name = ? WHERE household_id = ? AND device_key = ? AND name = ''",
      `TV ${index}`,
      row.household_id,
      row.device_key,
    );
    renamed += Number(result.changes ?? 0);
  }
  return renamed;
}

export function migrate(): { applied: number; version: number } {
  const database = getDatabase();
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);
  const applied = new Set(
    all<{ version: number }>('SELECT version FROM schema_migrations').map((r) => r.version),
  );
  let count = 0;
  const appliedNow: number[] = [];
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    tx(() => {
      database.exec(migration.sql);
      run(
        'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
        migration.version,
        migration.name,
        new Date().toISOString(),
      );
    });
    count += 1;
    appliedNow.push(migration.version);
  }
  if (appliedNow.includes(14)) backfillSeasonalEffects();
  if (appliedNow.includes(21)) backfillFrameScreenNames();
  if (appliedNow.includes(22)) backfillKioskStudioEnabled();
  const row = get<{ version: number }>('SELECT MAX(version) AS version FROM schema_migrations');
  return { applied: count, version: row?.version ?? 0 };
}

/** Wipe derived statement cache after schema changes. */
export function resetStatements(): void {
  statementCache.clear();
}

export function databaseExists(filename: string): boolean {
  if (filename === ':memory:') return true;
  return existsSync(filename);
}
