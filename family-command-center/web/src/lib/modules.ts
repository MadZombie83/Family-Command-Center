import type { ModuleVisibilityTarget } from '../../../shared/modules.js';

function queryDisplayId(): string | null {
  try {
    return new URLSearchParams(window.location.search).get('display');
  } catch {
    return null;
  }
}

/**
 * The display key named by ?display= or remembered on a kiosk/TV screen.
 * A normal phone or computer does not inherit a remembered kiosk key, so
 * previewing a display once never changes the household navigation around it.
 */
export function currentDisplayId(): string | null {
  const query = queryDisplayId();
  if (query) return query;
  let tvContext = false;
  try {
    tvContext =
      document.documentElement.dataset.mode === 'tv' ||
      new URLSearchParams(window.location.search).get('kiosk') === '1';
  } catch {
    tvContext = false;
  }
  if (!tvContext) return null;
  try {
    return window.localStorage.getItem('fcc.kiosk.display');
  } catch {
    return null;
  }
}

/**
 * Which profile and display visibility apply to the current screen. The TV
 * family overview is shared by everyone, so it uses only the display key.
 */
export function viewerModuleTarget(
  bootstrap?: { me?: { id: string } | null; tvFamilyMode?: boolean; device?: string | null } | null,
): ModuleVisibilityTarget {
  let displayId = queryDisplayId();
  if (!displayId) {
    let tvContext = bootstrap?.device === 'tv';
    try {
      tvContext =
        tvContext ||
        document.documentElement.dataset.mode === 'tv' ||
        new URLSearchParams(window.location.search).get('kiosk') === '1';
    } catch {
      /* keep the bootstrap decision */
    }
    if (tvContext) {
      try {
        displayId = window.localStorage.getItem('fcc.kiosk.display');
      } catch {
        displayId = null;
      }
    }
  }
  return {
    profileId: bootstrap?.tvFamilyMode ? null : bootstrap?.me?.id ?? null,
    displayId: displayId ?? null,
  };
}
