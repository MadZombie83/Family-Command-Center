/**
 * The one owner of what a no-PIN family TV session may reach.
 *
 * A family session is authenticated as the TV's device owner, but it has no
 * personal viewer. It can read the shared display and choose a profile; every
 * other route is refused. Keep this table fail-closed and method-specific: a
 * new route gets no family access until it is added here on purpose.
 */

type FamilyRouteAccess = 'read' | 'choice' | 'session' | 'denied';

interface FamilyRouteRule {
  method: 'GET' | 'POST';
  path: string;
  access: Exclude<FamilyRouteAccess, 'denied'>;
}

const FAMILY_ROUTE_RULES: FamilyRouteRule[] = [
  // Shared display data.
  { method: 'GET', path: '/api/kiosk/studio', access: 'read' },
  { method: 'GET', path: '/api/kiosk/me', access: 'read' },
  { method: 'GET', path: '/api/tv/display', access: 'read' },
  { method: 'GET', path: '/api/sync/state', access: 'read' },
  { method: 'GET', path: '/api/sync/stream', access: 'read' },
  { method: 'GET', path: '/api/branding', access: 'read' },
  { method: 'GET', path: '/api/weather', access: 'read' },
  { method: 'GET', path: '/api/scene-packs/:id/images/:condition/:phase', access: 'read' },
  { method: 'GET', path: '/api/display-effects', access: 'read' },
  { method: 'GET', path: '/api/alerts', access: 'read' },

  // The shared display's own Family Frame reads and the cookbook. Management
  // reads are deliberately absent: the invite list contains guest upload
  // tokens, and the album, invite and screen lists belong on a phone.
  { method: 'GET', path: '/api/frame/photos/:id/file', access: 'read' },
  { method: 'GET', path: '/api/frame/device', access: 'read' },
  { method: 'GET', path: '/api/frame/slideshow', access: 'read' },
  { method: 'GET', path: '/api/recipes', access: 'read' },
  { method: 'GET', path: '/api/recipes/categories', access: 'read' },
  { method: 'GET', path: '/api/recipes/:id', access: 'read' },
  { method: 'GET', path: '/api/recipes/:id/photo', access: 'read' },

  // The chooser can lock the old view and select a personal or family viewer.
  { method: 'GET', path: '/api/tv/profiles', access: 'choice' },
  { method: 'POST', path: '/api/tv/lock', access: 'choice' },
  { method: 'POST', path: '/api/tv/profile', access: 'choice' },

  // Leaving the TV session is not a household change.
  { method: 'POST', path: '/api/auth/logout', access: 'session' },
];

export const FAMILY_READ_ONLY_MESSAGE = 'The family overview is read-only. Choose a profile to make changes.';

function matchesPath(pattern: string, path: string): boolean {
  const expected = pattern.split('/');
  const actual = path.split('/');
  if (expected.length !== actual.length) return false;
  return expected.every((part, index) => part.startsWith(':') ? actual[index].length > 0 : part === actual[index]);
}

export function familyRouteAccess(method: string, url: string): FamilyRouteAccess {
  const path = url.split('?')[0] ?? '';
  const rule = FAMILY_ROUTE_RULES.find((entry) => entry.method === method && matchesPath(entry.path, path));
  return rule?.access ?? 'denied';
}
