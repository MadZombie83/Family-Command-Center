/** Shared rules and wording for deleting a television. */

export interface TvDeleteDevice {
  id: string;
  device: string;
  deviceKey: string | null;
}

export interface TvDeletePlan {
  /** True when this person can remove a TV screen, not only a session. */
  deleteTv: boolean;
  screenKey: string | null;
  path: string;
  label: 'Delete TV' | 'Sign out';
}

export function tvScreenDeletePath(key: string): string {
  return `/api/frame/devices/${encodeURIComponent(key)}`;
}

/**
 * A parent or administrator deletes the shared TV screen. Everyone else can
 * only end their own TV session from Signed-in screens.
 */
export function tvDeletePlan(role: string | undefined, device: TvDeleteDevice): TvDeletePlan {
  const manager = role === 'admin' || role === 'parent';
  const deleteTv = device.device === 'tv' && manager;
  const screenKey = deleteTv ? device.deviceKey : null;
  return {
    deleteTv,
    screenKey,
    path: screenKey ? tvScreenDeletePath(screenKey) : `/api/devices/${device.id}`,
    label: deleteTv ? 'Delete TV' : 'Sign out',
  };
}

export function confirmTvDelete(label = 'this TV', removesSettings = true): boolean {
  const settings = removesSettings ? ' and removes its screen settings' : '';
  return window.confirm(`Delete “${label}”? This signs that TV out${settings}. Photos stay in their albums.`);
}
