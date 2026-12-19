import { FRAME_DEVICE_KEY, FRAME_DEVICE_NAME_KEY } from '../../../shared/frame.js';

const SCREEN_KEY_PARAM = 'screenKey';
const SCREEN_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,80}$/;

/** A stable key passed by the Tizen TV shell from the television's hardware ID. */
function shellScreenKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    const raw = new URLSearchParams(window.location.search).get(SCREEN_KEY_PARAM)?.trim() ?? '';
    return SCREEN_KEY_PATTERN.test(raw) ? raw : '';
  } catch {
    return '';
  }
}

/**
 * This screen's Family Frame identity.
 *
 * A tablet or computer keeps a random key in local storage. A Tizen TV shell
 * supplies a stable key from the television's hardware ID (`screenKey`) when
 * local storage is empty, so an app update keeps the same TV row instead of
 * adding a new TV. An existing saved key is never replaced by a URL parameter,
 * so a locked tablet cannot switch identity just by opening another address.
 * Only screens using Kiosk Studio are counted as TVs on the server.
 */
export function frameDeviceKey(): string {
  const fromShell = shellScreenKey();
  try {
    const saved = window.localStorage.getItem(FRAME_DEVICE_KEY);
    if (saved && saved.length >= 8) return saved;
    if (fromShell) {
      window.localStorage.setItem(FRAME_DEVICE_KEY, fromShell);
      return fromShell;
    }
    const next = crypto.randomUUID?.() ?? `frame_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(FRAME_DEVICE_KEY, next);
    return next;
  } catch {
    // A browser that blocks storage still gets a key for this visit only.
    return fromShell || 'web-visitor';
  }
}

/** The name a person gave this screen, or an empty string. */
export function frameScreenName(): string {
  try {
    return window.localStorage.getItem(FRAME_DEVICE_NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

export function rememberFrameScreenName(name: string): void {
  try {
    window.localStorage.setItem(FRAME_DEVICE_NAME_KEY, name.trim().slice(0, 40));
  } catch {
    /* the server keeps the name either way */
  }
}

/** Query string for a TV that reads its settings and introduces itself. The server only lists a screen that is using Kiosk Studio. */
export function frameScreenQuery(key = frameDeviceKey()): string {
  const params = new URLSearchParams({ key, screen: '1' });
  const name = frameScreenName();
  if (name) params.set('name', name);
  return params.toString();
}

/** Query string for reading settings without joining the screen list. */
export function frameDeviceQuery(key = frameDeviceKey()): string {
  return new URLSearchParams({ key }).toString();
}
