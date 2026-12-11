import type { PermissionKey, Role } from './types.js';

export const PERMISSIONS: {
  key: PermissionKey;
  label: string;
  description: string;
  roles: Role[];
  /** Roles that get this permission automatically; roles not listed can still be granted it explicitly. */
  defaultRoles?: Role[];
}[] = [
  {
    key: 'create_events',
    label: 'Create events',
    description: 'Add appointments and activities to the household calendar',
    roles: ['admin', 'parent', 'child'],
  },
  {
    key: 'edit_other_events',
    label: 'Edit anyone’s events',
    description: 'Change or cancel events created by other family members',
    roles: ['admin', 'parent'],
  },
  {
    key: 'assign_chores',
    label: 'Assign chores',
    description: 'Create chores and assign them to household members',
    roles: ['admin', 'parent'],
  },
  {
    key: 'edit_chores',
    label: 'Manage chore rules',
    description: 'Edit chore schedules, rotations and points',
    roles: ['admin', 'parent'],
  },
  {
    key: 'approve_chores',
    label: 'Approve completed chores',
    description: 'Approve or send back chores waiting for a parent check',
    roles: ['admin', 'parent'],
  },
  {
    key: 'manage_rewards',
    label: 'Manage chore rewards',
    description: 'Create point rewards, choose household goals and approve reward requests',
    roles: ['admin', 'parent'],
  },
  {
    key: 'edit_groceries',
    label: 'Edit shopping lists',
    description: 'Add, check off and remove grocery items',
    roles: ['admin', 'parent', 'child'],
  },
  {
    key: 'view_recipes',
    label: 'View Cookbook',
    description: 'Read household recipes, photos, sources and notes',
    roles: ['admin', 'parent', 'child'],
  },
  {
    key: 'edit_recipes',
    label: 'Edit Cookbook',
    description: 'Create, edit, favorite and delete household recipes',
    roles: ['admin', 'parent', 'child'],
    defaultRoles: ['admin', 'parent'],
  },
  {
    key: 'import_recipes',
    label: 'Import recipe websites',
    description: 'Ask the household server to retrieve public recipe pages and photos',
    roles: ['admin', 'parent', 'child'],
    defaultRoles: ['admin', 'parent'],
  },
  {
    key: 'view_finances',
    label: 'View bills and budget',
    description: 'See household bills, amounts and spending',
    roles: ['admin', 'parent'],
  },
  {
    key: 'edit_finances',
    label: 'Manage bills and budget',
    description: 'Create bills, record payments and set budgets',
    roles: ['admin', 'parent'],
  },
  {
    key: 'connect_calendars',
    label: 'Connect calendars',
    description: 'Add and manage Google, Microsoft, CalDAV and subscribed calendars for the household',
    roles: ['admin', 'parent', 'child'],
    defaultRoles: ['admin', 'parent'],
  },
  {
    key: 'manage_profiles',
    label: 'Manage profiles',
    description: 'Add family members, set roles and reset PINs',
    roles: ['admin'],
  },
  {
    key: 'manage_household',
    label: 'Household settings',
    description: 'Change household settings, backups and connections',
    roles: ['admin'],
  },
  {
    key: 'invite_guests',
    label: 'Invite outside guests',
    description: 'Invite people outside the household to events',
    roles: ['admin', 'parent'],
  },
  {
    key: 'send_messages',
    label: 'Send family messages',
    description: 'Write in household conversations and groups',
    roles: ['admin', 'parent', 'child'],
  },
  {
    key: 'manage_alert_locations',
    label: 'Manage alert locations',
    description: 'Choose the places the household server watches for official weather alerts',
    roles: ['admin', 'parent'],
  },
];

const BY_KEY = new Map(PERMISSIONS.map((p) => [p.key, p]));

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Administrator',
  parent: 'Parent',
  child: 'Child',
  guest: 'Guest',
};

export function roleDefault(role: Role, key: PermissionKey): boolean {
  const def = BY_KEY.get(key);
  if (!def) return false;
  return (def.defaultRoles ?? def.roles).includes(role);
}

/**
 * Effective permissions for a profile: role defaults, then explicit per-profile
 * overrides. Used by the server for every request and by the client only for
 * deciding what to show. The server never trusts the client's copy.
 */
export function resolvePermissions(
  role: Role,
  overrides: Partial<Record<PermissionKey, boolean>> | null | undefined,
): Record<PermissionKey, boolean> {
  const out = {} as Record<PermissionKey, boolean>;
  for (const p of PERMISSIONS) {
    const override = overrides?.[p.key];
    out[p.key] = typeof override === 'boolean' ? override : roleDefault(role, p.key);
  }
  return out;
}
