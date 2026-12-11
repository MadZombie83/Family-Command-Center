import { FRAME_DEVICE_KEY, FRAME_DEVICE_NAME_KEY } from '../../../shared/frame.js';

/**
 * This screen's Family Frame identity.
 *
 * The key is random and lives in local storage, so a second TV in the same
 * house gets its own settings row. A TV also says hello to the server when it
 * opens FCC (`screen=1`), which puts it in the household's screen list so a
 * phone can choose which TV starts in photos.
 */
export function frameDeviceKey(): string {
  try {
    const saved = window.localStorage.getItem(FRAME_DEVICE_KEY);
    if (saved && saved.length >= 8) return saved;
    const next = crypto.randomUUID?.() ?? `frame_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(FRAME_DEVICE_KEY, next);
    return next;
  } catch {
    // A browser that blocks storage still gets a key for this visit only.
    return 'web-visitor';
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

/** Query string for a TV that reads its settings and introduces itself. */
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
