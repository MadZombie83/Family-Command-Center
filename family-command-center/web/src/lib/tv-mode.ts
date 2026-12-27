const TRUSTED_SHELLS = new Set(['tizen', 'google-tv']);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const TV_SHELL_KEY = 'fcc.tvShell';

/**
 * Accept only the launcher pages this TV can trust: the same origin as the
 * household app, or a loopback address used by the packaged shell. A query
 * parameter must never send the TV to an unrelated website.
 */
export function trustedShellUrl(value: string | null): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value, window.location.href);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  if (url.origin !== window.location.origin && !LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) return null;
  return url.href;
}

/**
 * Leave the TV app. Samsung TVs keep a widget's memory until it is explicitly
 * terminated, so this has to end the application rather than navigate. A page
 * served by the household server has no Tizen API (Samsung only exposes it to
 * packaged documents), so when that API is missing the app returns to the
 * packaged launcher, which closes the application on restore.
 */
export function exitTvApp(): void {
  const native = (window as Window & { FCCGoogleTV?: { exitApp?: () => void } }).FCCGoogleTV;
  if (native?.exitApp) { native.exitApp(); return; }
  try {
    const tizen = (window as Window & {
      tizen?: { application?: { getCurrentApplication?: () => { exit?: () => void } } };
    }).tizen;
    const current = tizen?.application?.getCurrentApplication?.();
    if (current?.exit) {
      current.exit();
      return;
    }
  } catch {
    /* fall through: a hosted page has no Tizen API */
  }
  // The packaged launcher is the only page that can close a Tizen app, so
  // return there and let it exit. Only a known launcher page is accepted.
  const shell = trustedShellUrl(new URLSearchParams(window.location.search).get('shellUrl'));
  if (shell) {
    window.location.assign(shell);
    return;
  }
  // The launcher entry sits one place before the app's first route entry, and
  // the router's `idx` counts only the app's own entries from zero.
  const depth = Number((window.history.state as { idx?: number } | null)?.idx ?? 0) + 1;
  window.setTimeout(() => window.history.go(-depth), 150);
  window.close();
}

// Exiting ends the widget, which the remote's Back button cannot undo, so every
// Exit control asks first. One prompt serves the whole app, wherever it is open.
let exitPromptOpen = false;
const exitPromptListeners = new Set<(open: boolean) => void>();

export function hasNativeTvConnectionSettings(): boolean {
  return typeof (window as Window & { FCCGoogleTV?: { connectionSettings?: unknown } }).FCCGoogleTV?.connectionSettings === 'function';
}
export function openNativeTvConnectionSettings(): void {
  (window as Window & { FCCGoogleTV?: { connectionSettings?: () => void } }).FCCGoogleTV?.connectionSettings?.();
}

function setExitPrompt(open: boolean): void {
  if (exitPromptOpen === open) return;
  exitPromptOpen = open;
  for (const listener of exitPromptListeners) listener(open);
}

export function isExitPromptOpen(): boolean {
  return exitPromptOpen;
}

export function subscribeExitPrompt(listener: (open: boolean) => void): () => void {
  exitPromptListeners.add(listener);
  return () => {
    exitPromptListeners.delete(listener);
  };
}

/** What an Exit button does: ask before leaving. */
export function requestExitTvApp(): void {
  setExitPrompt(true);
}

export function cancelExitTvApp(): void {
  setExitPrompt(false);
}

export function confirmExitTvApp(): void {
  setExitPrompt(false);
  exitTvApp();
}

/** Tizen is always a TV surface, including after a remote Back or page reload. */
export function isTvModeLocked(): boolean {
  if (/Tizen|FCCGoogleTV/i.test(navigator.userAgent)) return true;
  const params = new URLSearchParams(window.location.search);
  if (params.get('tv') === '1') {
    const shell = params.get('shell') ?? '';
    if (!TRUSTED_SHELLS.has(shell)) return false;
    // Keep the lock across SPA navigation, but only after the explicit TV
    // address named an allowed shell.
    try {
      sessionStorage.setItem(TV_SHELL_KEY, shell);
    } catch {
      /* storage is unavailable: this page is still locked */
    }
    return true;
  }
  try {
    return TRUSTED_SHELLS.has(sessionStorage.getItem(TV_SHELL_KEY) ?? '');
  } catch {
    return false;
  }
}
