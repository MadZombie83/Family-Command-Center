import { useEffect, useSyncExternalStore } from 'react';
import type { AlertsSnapshot } from '../../../shared/alerts.js';
import { api, type ApiError } from './api.js';

/**
 * The household's one official-alert feed.
 *
 * The banner, the alert-driven sky and the Alerts page read this store instead
 * of calling `/api/alerts` themselves. That is not only about saving requests:
 * three copies could briefly disagree, and each ran its own five-minute timer.
 * Here there is one snapshot, one in-flight request and one poll for as long as
 * at least one screen is reading it.
 *
 * A failed poll keeps the last snapshot, matching the server's rule that an
 * outage is never an all-clear. The feed never reads the offline resource
 * cache, because an alert has to be the official copy rather than a remembered
 * one. A personal TV view mounts none of the readers and does not activate the
 * feed, so it still reads only its own display.
 */

export interface AlertsFeedState {
  data: AlertsSnapshot | null;
  error: ApiError | null;
}

export interface AlertsFeed {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => AlertsFeedState;
  /**
   * Fetch now. Callers that arrive while a request is open share it and ask
   * for one more read when it settles, so a change is never left unseen.
   */
  refresh: () => Promise<void>;
  /** Apply a snapshot the server just returned (for example Check now). */
  replace: (data: AlertsSnapshot) => void;
  /** Register a reader; the feed polls while at least one is active. */
  activate: () => () => void;
}

interface FeedWindow {
  addEventListener: (type: string, listener: (event: Event) => void) => void;
  removeEventListener: (type: string, listener: (event: Event) => void) => void;
  setInterval: (handler: () => void, ms: number) => number;
  clearInterval: (id: number) => void;
}

export interface AlertsFeedOptions {
  load: () => Promise<AlertsSnapshot>;
  /** The browser passes nothing; tests inject a fake target and timer. */
  target?: FeedWindow;
}

const POLL_MS = 5 * 60_000;

export function createAlertsFeed(options: AlertsFeedOptions): AlertsFeed {
  let state: AlertsFeedState = { data: null, error: null };
  const listeners = new Set<() => void>();
  let readers = 0;
  let timer: number | null = null;
  let inFlight: Promise<void> | null = null;
  let queued = false;
  let writes = 0;
  let listening = false;

  const target = (): FeedWindow | null =>
    options.target ?? (typeof window === 'undefined' ? null : (window as unknown as FeedWindow));

  const emit = (patch: Partial<AlertsFeedState>): void => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  const refresh = (): Promise<void> => {
    if (inFlight) {
      // The open read may have been served before the change that prompted this
      // call, or before the feed was reactivated, so ask for one more when it
      // settles. Any number of calls share that single trailing read.
      queued = true;
      return inFlight;
    }
    const token = ++writes;
    // A reload keeps what is already on screen; the snapshot's own `stale` flag
    // reports an outage.
    inFlight = options
      .load()
      .then((data) => {
        if (token === writes) emit({ data, error: null });
      })
      .catch((failure: unknown) => {
        // Keep the last official copy: a failed poll is an outage, not an
        // all-clear. The banner and page continue to show it.
        if (token === writes) emit({ error: failure as ApiError });
      })
      .finally(() => {
        inFlight = null;
        if (queued && readers > 0) {
          queued = false;
          void refresh();
        }
      });
    return inFlight;
  };

  /** Apply a snapshot the server returned from a mutation, such as Check now. */
  const replace = (data: AlertsSnapshot): void => {
    // A poll already in flight was served from the older state, so ignore its
    // answer when it lands.
    writes += 1;
    emit({ data, error: null });
  };

  const reload = (): void => void refresh();
  const onScope = (event: Event): void => {
    const scopes = (event as CustomEvent<{ scopes?: string[] }>).detail?.scopes ?? [];
    if (scopes.includes('all') || scopes.includes('alerts')) reload();
  };
  const onVisible = (): void => {
    if (typeof document === 'undefined' || !document.hidden) reload();
  };

  const start = (): void => {
    if (listening) return;
    const env = target();
    if (!env) return;
    listening = true;
    env.addEventListener('fcc:change', onScope);
    env.addEventListener('fcc:resync', reload);
    env.addEventListener('online', reload);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
    timer = env.setInterval(reload, POLL_MS);
  };

  const stop = (): void => {
    const env = target();
    if (env) {
      env.removeEventListener('fcc:change', onScope);
      env.removeEventListener('fcc:resync', reload);
      env.removeEventListener('online', reload);
      if (timer !== null) env.clearInterval(timer);
    }
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
    // No reader is waiting, so an event queued behind the last request must not
    // start one after a personal TV view has taken the feed out of service.
    queued = false;
    timer = null;
    listening = false;
  };

  const activate = (): (() => void) => {
    readers += 1;
    if (readers === 1) {
      start();
      void refresh();
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      readers = Math.max(0, readers - 1);
      if (readers === 0) stop();
    };
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => state,
    refresh,
    replace,
    activate,
  };
}

const householdAlerts = createAlertsFeed({ load: () => api.get<AlertsSnapshot>('/api/alerts') });

export type AlertsFeedView = AlertsFeedState & Pick<AlertsFeed, 'refresh' | 'replace'>;

/** Read the shared snapshot, and keep the feed polling while `enabled`. */
export function useAlertsFeed(enabled = true): AlertsFeedView {
  const state = useSyncExternalStore(
    householdAlerts.subscribe,
    householdAlerts.getSnapshot,
    householdAlerts.getSnapshot,
  );
  useEffect(() => {
    if (!enabled) return;
    return householdAlerts.activate();
  }, [enabled]);
  return { ...state, refresh: householdAlerts.refresh, replace: householdAlerts.replace };
}
