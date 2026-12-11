import assert from 'node:assert/strict';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';

/**
 * A stand-in for a Carribrary server: claim codes, reader state, page saves and
 * revoke. It remembers each reader token so a test can take it away, and it can
 * go offline so a test can exercise the outbox.
 */
export interface FakeEntry {
  entryId: string;
  copyId: string;
  title: string;
  author: string;
  coverUrl?: string;
  status: 'want' | 'reading' | 'finished';
  currentPage: number;
  totalPages: number;
  revision: number;
  updatedAt: string;
  dueDate: string;
  rating?: number;
  startedDate?: string;
  sessions?: { id: string; startedDate: string; finishedDate: string; currentPage: number; totalPages: number; rating: number }[];
}

export interface FakeReader {
  id: string;
  name: string;
  /** The grants the reader made in Carribrary's Connected reading card. */
  scopes?: string[];
  entries: Map<string, FakeEntry>;
  annualGoal?: number;
  loans?: {
    loanId: string; copyId: string; title: string; author: string; coverUrl: string;
    checkoutDate: string; dueDate: string; returnedDate: string; overdue: boolean; renewalCount: number;
  }[];
  holds?: { holdId: string; requestId: string; copyId: string; title: string; author: string; stage: string; status: string; createdAt: string }[];
}

export interface FakeCarribrary {
  base: string;
  readers: Map<string, FakeReader>;
  codes: Map<string, { readerId: string; expires: number; used: boolean }>;
  offline: boolean;
  progressCalls: number;
  revokeCalls: number;
  stateCalls: number;
  close: () => Promise<void>;
  makeCode: (readerId: string, code: string, expires?: number) => void;
  mutate: (readerId: string, entryId: string, page: number) => void;
  revoke: (readerId: string) => void;
  page: (readerId: string, entryId: string) => number;
  revisions: (readerId: string, entryId: string) => number;
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > 100_000) request.destroy(new Error('too large'));
    });
    request.on('end', () => resolve(body));
    request.on('error', reject);
  });
}

function send(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify(value));
}

function entryJson(entry: FakeEntry) {
  return {
    entryId: entry.entryId,
    copyId: entry.copyId,
    title: entry.title,
    author: entry.author,
    coverUrl: entry.coverUrl ?? '',
    status: entry.status,
    currentPage: entry.currentPage,
    totalPages: entry.totalPages,
    unit: 'page',
    revision: entry.revision,
    updatedAt: entry.updatedAt,
    dueDate: entry.dueDate,
    rating: entry.rating ?? 0,
    startedDate: entry.startedDate ?? '',
    sessions: entry.sessions ?? [],
  };
}

export async function startFakeCarribrary(): Promise<FakeCarribrary> {
  const readers = new Map<string, FakeReader>();
  const codes = new Map<string, { readerId: string; expires: number; used: boolean }>();
  const tokens = new Map<string, string>();
  const receipts = new Map<string, { body: string; result: unknown }>();
  let base = '';
  let offline = false;
  let progressCalls = 0;
  let revokeCalls = 0;
  let stateCalls = 0;

  // A 1×1 PNG is enough to prove that FCC loads a linked image itself.
  const onePixelPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAFgwJ/lk5P8wAAAABJRU5ErkJggg==',
    'base64',
  );

  const server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', base || 'http://127.0.0.1');
    if (offline) {
      response.writeHead(503).end();
      return;
    }
    if (request.method === 'GET' && url.pathname === '/cover-redirect') {
      response.writeHead(302, { location: '/cover.png' });
      response.end();
      return;
    }
    if (request.method === 'GET' && url.pathname === '/cover.txt') {
      response.writeHead(200, { 'content-type': 'text/plain' });
      response.end('not an image');
      return;
    }
    if (request.method === 'GET' && url.pathname === '/cover-big.png') {
      response.writeHead(200, { 'content-type': 'image/png', 'content-length': 3_000_000 });
      response.end(onePixelPng);
      return;
    }
    if (request.method === 'GET' && (url.pathname === '/cover.png' || url.pathname === '/account/library-icon-192.png')) {
      response.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' });
      response.end(onePixelPng);
      return;
    }
    if (request.method === 'POST' && url.pathname === '/reader-link/claim') {
      const body = JSON.parse(await readBody(request)) as { code?: string };
      const code = (body.code ?? '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      const found = codes.get(code);
      if (!found || found.used || found.expires < Date.now()) {
        send(response, 401, { error: 'This link code is invalid or has expired.' });
        return;
      }
      const reader = readers.get(found.readerId);
      if (!reader) {
        send(response, 401, { error: 'Reader unavailable.' });
        return;
      }
      found.used = true;
      const token = randomBytes(32).toString('base64url');
      tokens.set(token, reader.id);
      send(response, 200, {
        linkId: `link_${reader.id}`,
        serverUrl: base,
        libraryName: 'Carribrary Test Library',
        readerId: reader.id,
        readerName: reader.name,
        token,
        // Progress is the only default grant. Loans, holds, ratings and the
        // goal are separate permissions a reader can add in Carribrary.
        scopes: reader.scopes ?? ['reading:read', 'reading:write'],
      });
      return;
    }
    const token = (request.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    const readerId = tokens.get(token);
    if (url.pathname.startsWith('/reader-link/') && !readerId) {
      send(response, 401, { error: 'This reading link is invalid or was revoked.' });
      return;
    }
    const reader = readerId ? readers.get(readerId) : undefined;
    if (!reader) {
      send(response, 401, { error: 'Reader unavailable.' });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/reader-link/state') {
      stateCalls += 1;
      send(response, 200, {
        serverUrl: base,
        libraryName: 'Carribrary Test Library',
        readerId: reader.id,
        readerName: reader.name,
        year: new Date().getUTCFullYear(),
        annualGoal: reader.annualGoal ?? 0,
        completedThisYear: [...reader.entries.values()].filter((entry) => entry.status === 'finished').length,
        loans: reader.loans ?? [],
        holds: reader.holds ?? [],
        entries: [...reader.entries.values()].map(entryJson),
      });
      return;
    }
    if (request.method === 'POST' && url.pathname === '/reader-link/revoke') {
      tokens.delete(token);
      revokeCalls += 1;
      send(response, 200, { revoked: true });
      return;
    }
    if (request.method === 'POST' && url.pathname === '/reader-link/progress') {
      progressCalls += 1;
      const raw = await readBody(request);
      const body = JSON.parse(raw) as {
        entryId: string; copyId: string; currentPage: number; totalPages: number;
        expectedRevision: number; requestId: string;
      };
      const key = `${reader.id}:${body.requestId}`;
      const prior = receipts.get(key);
      if (prior) {
        if (prior.body !== raw) {
          send(response, 409, { error: 'This request ID was already used for a different change.' });
          return;
        }
        send(response, 200, prior.result);
        return;
      }
      const entry = reader.entries.get(body.entryId);
      if (!entry || entry.copyId !== body.copyId) {
        send(response, 404, { error: 'This book is not on the linked shelf.' });
        return;
      }
      if (entry.revision !== body.expectedRevision) {
        send(response, 409, { error: 'Reading progress changed in Carribrary.', current: entryJson(entry) });
        return;
      }
      entry.currentPage = body.currentPage;
      if (body.totalPages > 0) entry.totalPages = body.totalPages;
      entry.status = entry.totalPages > 0 && entry.currentPage >= entry.totalPages ? 'finished' : 'reading';
      entry.revision += 1;
      entry.updatedAt = new Date().toISOString();
      // Carribrary creates a real ReadingEntries record for a loan-only title
      // on its first page save, so the entry ID changes.
      if (entry.entryId.startsWith('loan:')) {
        const realId = `real:${entry.entryId.slice(5)}`;
        reader.entries.delete(entry.entryId);
        entry.entryId = realId;
        reader.entries.set(realId, entry);
      }
      const result = entryJson(entry);
      receipts.set(key, { body: raw, result });
      send(response, 200, result);
      return;
    }
    send(response, 404, { error: 'Not found' });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('fake Carribrary did not bind');
  base = `http://127.0.0.1:${address.port}`;

  return {
    base,
    readers,
    codes,
    get offline() {
      return offline;
    },
    set offline(value: boolean) {
      offline = value;
    },
    get progressCalls() {
      return progressCalls;
    },
    get revokeCalls() {
      return revokeCalls;
    },
    get stateCalls() {
      return stateCalls;
    },
    close: () => new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    }),
    makeCode(readerId, code, expires = Date.now() + 600_000) {
      codes.set(code, { readerId, expires, used: false });
    },
    mutate(readerId, entryId, page) {
      const entry = readers.get(readerId)?.entries.get(entryId);
      assert.ok(entry, 'fake entry exists');
      entry.currentPage = page;
      entry.revision += 1;
      entry.updatedAt = new Date().toISOString();
    },
    revoke(readerId) {
      for (const [token, owner] of tokens) if (owner === readerId) tokens.delete(token);
    },
    page(readerId, entryId) {
      return readers.get(readerId)!.entries.get(entryId)!.currentPage;
    },
    revisions(readerId, entryId) {
      return readers.get(readerId)!.entries.get(entryId)!.revision;
    },
  } as FakeCarribrary;
}
