import { all, get, bool, parseJson } from '../db.js';
import type { PermissionKey, Profile, Role } from '../../shared/types.js';
import { resolvePermissions } from '../../shared/permissions.js';

export interface ProfileRow {
  id: string;
  household_id: string;
  display_name: string;
  role: Role;
  color: string;
  avatar: string;
  email: string | null;
  pin_hash: string | null;
  password_hash: string | null;
  permissions: string;
  notification_prefs: string;
  tv_calendar_sources?: string;
  active: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
  version: number;
}

export function toProfile(row: ProfileRow): Profile {
  return {
    id: row.id,
    displayName: row.display_name,
    role: row.role,
    color: row.color,
    avatar: row.avatar,
    email: row.email,
    active: bool(row.active),
    sortOrder: row.sort_order,
    hasPin: Boolean(row.pin_hash),
    hasPassword: Boolean(row.password_hash),
    permissions: parseJson<Partial<Record<PermissionKey, boolean>>>(row.permissions, {}),
    notificationPrefs: parseJson<Record<string, boolean>>(row.notification_prefs, {}),
    tvCalendarSources:parseJson<string[]>(row.tv_calendar_sources,[]),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version,
  };
}

export function listProfileRows(includeInactive = false): ProfileRow[] {
  return all<ProfileRow>(
    `SELECT * FROM profiles ${includeInactive ? '' : 'WHERE active = 1'} ORDER BY sort_order, display_name`,
  );
}

export function listProfiles(includeInactive = false): Profile[] {
  return listProfileRows(includeInactive).map(toProfile);
}

export function getProfileRow(id: string): ProfileRow | undefined {
  return get<ProfileRow>('SELECT * FROM profiles WHERE id = ?', id);
}

export function getProfile(id: string): Profile | undefined {
  const row = getProfileRow(id);
  return row ? toProfile(row) : undefined;
}

export function profileMap(): Map<string, Profile> {
  return new Map(listProfiles(true).map((p) => [p.id, p]));
}

export function permissionsFor(row: ProfileRow): Record<PermissionKey, boolean> {
  return resolvePermissions(row.role, parseJson<Partial<Record<PermissionKey, boolean>>>(row.permissions, {}));
}
