import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Household, PermissionKey, Profile } from '../../../shared/types.js';
import { api, ApiError } from './api.js';
import { isTvModeLocked } from './tv-mode.js';
import {
  cacheResource,
  clearCaches,
  enqueue,
  flushQueue,
  isOnline,
  readCachedResource,
  readQueue,
  subscribeQueue,
} from './offline.js';

export interface LoginProfile {
  id: string;
  displayName: string;
  avatar: string;
  color: string;
  role: string;
  hasPin: boolean;
  hasPassword: boolean;
}

export interface Bootstrap {
  version: string;
  serverTime: string;
  setupRequired: boolean;
  /** This server runs as the FCC OS appliance, so it can power the computer off. */
  appliance?: boolean;
  remoteSignIn?: boolean;
  /** Changes whenever the installation branding is saved. */
  brandingRev?: number;
  brandingName?: string;
  household: Household | null;
  profiles: Profile[];
  loginProfiles: LoginProfile[];
  me: Profile | null;
  permissions: Record<PermissionKey, boolean> | null;
  device: string | null;
  /** True when this tablet or browser is locked into Kiosk Studio. */
  kioskLocked?: boolean;
  tvViewerId?: string | null;
  tvViewerMode?: boolean;
  /** The shared family overview: authenticated TV with no personal viewer. */
  tvFamilyMode?: boolean;
  tvViewerAvailable?: boolean;
  /** How this screen is configured: passive, remote or touch. */
  tvInteractionMode?: import('../../../shared/frame.js').TvInteractionMode;
  /** Which PIN input methods this screen offers. */
  tvPinInput?: import('../../../shared/frame.js').TvPinInputMode;
  /** TV sessions are view-only while the household lock is enabled. */
  readOnly: boolean;
  financesLocked: boolean;
  timezoneFallback?: string;
  lanHost?: string | null;
}

export type AppStatus = 'loading' | 'setup' | 'login' | 'ready' | 'error';

export interface Toast {
  id: number;
  message: string;
  kind: 'info' | 'error' | 'success';
}

interface AppContextValue {
  status: AppStatus;
  bootstrap: Bootstrap | null;
  me: Profile | null;
  household: Household | null;
  permissions: Record<PermissionKey, boolean>;
  settings: Household['settings'] | null;
  readOnly: boolean;
  profiles: Profile[];
  timezone: string;
  rev: number;
  brandingRev: number;
  brandingName: string;
  online: boolean;
  queued: number;
  loading: boolean;
  error: string | null;
  toasts: Toast[];
  can: (perm: PermissionKey) => boolean;
  refresh: () => Promise<void>;
  login: (profileId: string, secret: string) => Promise<void>;
  logout: () => Promise<void>;
  unlockFinances: (secret: string) => Promise<void>;
  notify: (message: string, kind?: Toast['kind']) => void;
  dismissToast: (id: number) => void;
  /** Mutation helper with offline queueing for safe operations. */
  mutate: <T>(
    method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
    options?: { offline?: boolean; label?: string; tvInteractive?: boolean },
  ) => Promise<T>;
}

const AppContext = createContext<AppContextValue | null>(null);

const emptyPermissions = {} as Record<PermissionKey, boolean>;

export function AppProvider({ children }: { children: ReactNode }) {
  const [bootstrap, setBootstrap] = useState<Bootstrap | null>(null);
  const [status, setStatus] = useState<AppStatus>('loading');
  const [error, setError] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  const [online, setOnline] = useState(isOnline());
  const [queued, setQueued] = useState(readQueue().length);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [loading, setLoading] = useState(true);
  const toastId = useRef(1);

  const notify = useCallback((message: string, kind: Toast['kind'] = 'info') => {
    const id = toastId.current++;
    setToasts((current) => [...current, { id, message, kind }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((t) => t.id !== id));
    }, kind === 'error' ? 6500 : 3800);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const applyBootstrap = useCallback((next: Bootstrap) => {
    if (!next.me) clearCaches();
    setBootstrap(next);
    setRev(next.household?.rev ?? 0);
    if (next.setupRequired) setStatus('setup');
    else if (!next.me) setStatus('login');
    else setStatus('ready');
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await api.get<Bootstrap>('/api/bootstrap');
      applyBootstrap(next);
      setError(null);
    } catch (err) {
      const apiError = err as ApiError;
      if (apiError.code === 'invitation_required' && !window.location.pathname.startsWith('/invite/')) {
        clearCaches();
        setBootstrap(null);
        setStatus('loading');
        window.location.replace('/');
        return;
      }
      setError(apiError.message);
      if (!bootstrap) setStatus('error');
    } finally {
      setLoading(false);
    }
  }, [applyBootstrap, bootstrap]);

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ------------------------------- realtime -------------------------------- */

  useEffect(() => {
    if (status !== 'ready') return;
    let source: EventSource | null = null;
    let retry: number | undefined;
    let closed = false;

    const connect = () => {
      if (closed) return;
      source = new EventSource('/api/sync/stream');
      source.addEventListener('ready', () => {
        window.dispatchEvent(new CustomEvent('fcc:resync'));
      });
      source.addEventListener('change', (event) => {
        try {
          const payload = JSON.parse((event as MessageEvent).data) as {
            scopes: string[];
            rev: number;
            actorId?: string;
          };
          setRev(payload.rev);
          window.dispatchEvent(new CustomEvent('fcc:change', { detail: payload }));
        } catch {
          /* ignore malformed frames */
        }
      });
      source.onerror = () => {
        source?.close();
        source = null;
        if (!closed) retry = window.setTimeout(connect, 4000);
      };
    };

    connect();
    return () => {
      closed = true;
      if (retry) window.clearTimeout(retry);
      source?.close();
    };
  }, [status]);

  // Settings and role changes alter what this screen is allowed to do. A TV
  // especially needs to notice when an administrator turns its editing lock off
  // (or back on) without waiting for a full reload.
  useEffect(() => {
    if (status !== 'ready') return;
    const onSettingsChange = (event: Event) => {
      const scopes = (event as CustomEvent<{ scopes?: string[] }>).detail?.scopes ?? [];
      if (scopes.includes('all') || scopes.includes('settings') || scopes.includes('profiles')) {
        void refresh();
      }
    };
    window.addEventListener('fcc:change', onSettingsChange);
    return () => window.removeEventListener('fcc:change', onSettingsChange);
  }, [refresh, status]);

  /* --------------------------- connectivity / queue ------------------------ */

  useEffect(() => {
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    const unsubscribe = subscribeQueue(() => setQueued(readQueue().length));
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!online || status !== 'ready') return;
    let cancelled = false;
    void (async () => {
      const result = await flushQueue();
      if (cancelled) return;
      if (result.applied > 0) {
        notify(
          `${result.applied} offline change${result.applied === 1 ? '' : 's'} synced`,
          'success',
        );
        window.dispatchEvent(new CustomEvent('fcc:change', { detail: { scopes: ['all'], rev: Date.now() } }));
      }
      if (result.failed > 0) {
        notify(`${result.failed} offline change${result.failed === 1 ? '' : 's'} could not be applied`, 'error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [online, status, notify]);

  // Fallback refresh loop: keeps a TV or kiosk current even if SSE is blocked.
  useEffect(() => {
    if (status !== 'ready') return;
    const timer = window.setInterval(() => {
      void api
        .get<{ rev: number }>('/api/sync/state')
        .then((state) => {
          setRev((current) => {
            if (state.rev !== current) {
              window.dispatchEvent(new CustomEvent('fcc:change', { detail: { scopes: ['all'], rev: state.rev } }));
            }
            return state.rev;
          });
        })
        .catch(() => undefined);
    }, 45_000);
    return () => window.clearInterval(timer);
  }, [status]);

  const login = useCallback(
    async (profileId: string, secret: string) => {
      await api.post('/api/auth/login', {
        profileId,
        secret,
        // A locked tablet signs back in as a tablet, not as a TV display. TV
        // mode comes from the server lock, so this must not create a TV row.
        // A kiosk preview on an ordinary browser is not a TV either.
        device: bootstrap?.kioskLocked
          ? 'web'
          : document.documentElement.dataset.mode === 'tv'
            && (isTvModeLocked()
              || bootstrap?.device === 'tv'
              || new URLSearchParams(window.location.search).get('tv') === '1'
              || new URLSearchParams(window.location.search).get('mode') === 'tv')
            ? 'tv'
            : 'web',
      });
      await refresh();
    },
    [bootstrap?.kioskLocked, refresh],
  );

  const logout = useCallback(async () => {
    await api.post('/api/auth/logout');
    clearCaches();
    setBootstrap(null);
    setStatus('login');
    await refresh();
  }, [refresh]);

  const unlockFinances = useCallback(
    async (secret: string) => {
      await api.post('/api/auth/tv-unlock', { secret });
      await refresh();
    },
    [refresh],
  );

  const mutate = useCallback(
    async <T,>(
      method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
      path: string,
      body?: unknown,
      options?: { offline?: boolean; label?: string; tvInteractive?: boolean },
    ): Promise<T> => {
      if (bootstrap?.readOnly && !options?.tvInteractive) {
        const message = 'TV mode is view-only. Make changes from a phone or computer.';
        notify(message, 'info');
        throw new ApiError(403, 'tv_read_only', message);
      }
      try {
        let result: T;
        if (method === 'DELETE') result = await api.del<T>(path);
        else if (method === 'POST') result = await api.post<T>(path, body);
        else if (method === 'PATCH') result = await api.patch<T>(path, body);
        else result = await api.put<T>(path, body);
        return result;
      } catch (err) {
        const apiError = err as ApiError;
        if (apiError.isNetworkError && options?.offline) {
          enqueue({ method, path, body, label: options.label ?? 'Change' });
          notify('Saved offline — it will sync when the connection returns', 'info');
          return {} as T;
        }
        notify(apiError.message, 'error');
        throw err;
      }
    },
    [bootstrap?.readOnly, notify],
  );

  const value = useMemo<AppContextValue>(() => {
    const permissions = bootstrap?.permissions ?? emptyPermissions;
    return {
      status,
      bootstrap,
      me: bootstrap?.me ?? null,
      household: bootstrap?.household ?? null,
      permissions,
      settings: bootstrap?.household?.settings ?? null,
      readOnly: bootstrap?.readOnly ?? false,
      profiles: bootstrap?.profiles ?? [],
      timezone: bootstrap?.household?.timezone ?? 'America/Denver',
      rev,
      brandingRev: bootstrap?.brandingRev ?? 0,
      brandingName: bootstrap?.brandingName ?? 'Family Command Center',
      online,
      queued,
      loading,
      error,
      toasts,
      can: (perm) => permissions[perm] === true,
      refresh,
      login,
      logout,
      unlockFinances,
      notify,
      dismissToast,
      mutate,
    };
  }, [
    status,
    bootstrap,
    rev,
    online,
    queued,
    loading,
    error,
    toasts,
    refresh,
    login,
    logout,
    unlockFinances,
    notify,
    dismissToast,
    mutate,
  ]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

/* -------------------------------------------------------------------------- */
/* Data resources                                                             */
/* -------------------------------------------------------------------------- */

interface ResourceOptions {
  cache?: boolean;
  scopes?: string[];
  enabled?: boolean;
  /** Re-poll while the tab is visible (agenda/TV screens). */
  pollMs?: number;
}

export interface Resource<T> {
  data: T | null;
  loading: boolean;
  error: ApiError | null;
  stale: boolean;
  refresh: () => Promise<ApiError | null>;
  setData: (updater: (current: T | null) => T | null) => void;
}

export function useResource<T>(path: string | null, deps: unknown[] = [], options: ResourceOptions = {}): Resource<T> {
  const { rev } = useApp();
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [error, setError] = useState<ApiError | null>(null);
  const [stale, setStale] = useState(false);
  const scopes = options.scopes ?? [];
  const scopeKey = scopes.join(',');
  const requestId = useRef(0);
  const depsKey = JSON.stringify(deps);

  const load = useCallback(
    async (showLoading: boolean): Promise<ApiError | null> => {
      if (!path) return null;
      const id = ++requestId.current;
      if (showLoading) setLoading(true);
      try {
        const result = await api.get<T>(path);
        if (requestId.current !== id) return null;
        setData(result);
        setError(null);
        setStale(false);
        if (options.cache !== false) cacheResource(path, result);
        return null;
      } catch (err) {
        if (requestId.current !== id) return null;
        const apiError = err as ApiError;
        if (apiError.isNetworkError) {
          const cached = options.cache === false ? null : readCachedResource<T>(path);
          if (cached) {
            setData(cached.data);
            setStale(true);
            setError(null);
            return null;
          }
        }
        setError(apiError);
        return apiError;
      } finally {
        if (requestId.current === id) setLoading(false);
      }
    },
    [path, options.cache],
  );

  useEffect(() => {
    if (options.enabled === false) {
      setLoading(false);
      return;
    }
    void load(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, depsKey, options.enabled]);

  // Refresh whenever the server reports a change in one of our scopes.
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ scopes: string[] }>).detail;
      const scopesInEvent = detail?.scopes ?? [];
      if (scopesInEvent.includes('all') || scopes.length === 0 || scopesInEvent.some((s) => scopeKey.split(',').includes(s))) {
        void load(false);
      }
    };
    const resync = () => void load(false);
    const online = () => void load(false);
    window.addEventListener('fcc:change', handler);
    window.addEventListener('fcc:resync', resync);
    window.addEventListener('online', online);
    return () => {
      window.removeEventListener('fcc:change', handler);
      window.removeEventListener('fcc:resync', resync);
      window.removeEventListener('online', online);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, scopeKey]);

  // Visibility refresh: a TV or phone that was asleep catches up immediately.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load(false);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  useEffect(() => {
    if (!options.pollMs) return;
    const timer = window.setInterval(() => void load(false), options.pollMs);
    return () => window.clearInterval(timer);
  }, [options.pollMs, load]);

  useEffect(() => {
    if (!rev) return;
    // rev changes independent of scope events (e.g. fallback polling)
  }, [rev]);

  const refresh = useCallback(async () => load(false), [load]);

  const update = useCallback((updater: (current: T | null) => T | null) => {
    setData((current) => updater(current));
  }, []);

  return { data, loading, error, stale, refresh, setData: update };
}

export { ApiError };
