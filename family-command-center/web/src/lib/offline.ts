import { api, newIdempotencyKey, ApiError } from './api.js';

export interface QueuedMutation {
  id: string;
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  body?: unknown;
  createdAt: number;
  label: string;
}

const QUEUE_KEY = 'fcc.offline.queue.v1';
const CACHE_PREFIX = 'fcc.cache.';
const listeners = new Set<() => void>();

export function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

export function subscribeQueue(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function readQueue(): QueuedMutation[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedMutation[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: QueuedMutation[]): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    /* storage full or blocked — the UI still works, just without queueing */
  }
  emit();
}

/**
 * Queue a change made while offline. Only used for changes that are safe to
 * replay: checking off groceries, completing a chore, adding an item. Anything
 * involving money or deleting data requires a live connection.
 */
export function enqueue(mutation: Omit<QueuedMutation, 'id' | 'createdAt'>): QueuedMutation {
  const entry: QueuedMutation = {
    ...mutation,
    id: newIdempotencyKey(),
    createdAt: Date.now(),
  };
  writeQueue([...readQueue(), entry]);
  return entry;
}

let flushing = false;

export async function flushQueue(): Promise<{ applied: number; failed: number }> {
  if (flushing || !isOnline()) return { applied: 0, failed: 0 };
  const queue = readQueue();
  if (queue.length === 0) return { applied: 0, failed: 0 };
  flushing = true;
  let applied = 0;
  let failed = 0;
  try {
    for (const entry of queue) {
      try {
        await api.post(`/api/sync/replay`, entry, { idempotencyKey: entry.id });
        applied += 1;
        writeQueue(readQueue().filter((q) => q.id !== entry.id));
      } catch (err) {
        const error = err as ApiError;
        if (error.isNetworkError) break; // still offline; keep the rest queued
        failed += 1;
        // Conflicts and validation failures cannot be replayed; drop them and
        // tell the user rather than blocking everything behind one bad change.
        writeQueue(readQueue().filter((q) => q.id !== entry.id));
      }
    }
  } finally {
    flushing = false;
    emit();
  }
  return { applied, failed };
}

/* --------------------------- last-known-good cache ------------------------ */

export function cacheResource<T>(path: string, data: T): void {
  try {
    localStorage.setItem(
      CACHE_PREFIX + path,
      JSON.stringify({ at: Date.now(), data }),
    );
  } catch {
    /* ignore quota errors */
  }
}

export function readCachedResource<T>(path: string): { at: number; data: T } | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + path);
    if (!raw) return null;
    return JSON.parse(raw) as { at: number; data: T };
  } catch {
    return null;
  }
}

export function dropCachedResource(path: string): void {
  try {
    localStorage.removeItem(CACHE_PREFIX + path);
  } catch {
    /* ignore unavailable storage */
  }
}

export function clearCaches(): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(CACHE_PREFIX) || key === QUEUE_KEY) localStorage.removeItem(key);
    }
  } catch {
    /* ignore */
  }
}
