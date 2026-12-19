/**
 * FCC module registry and organizer rules.
 *
 * A module is one top-level household capability. The registry is the single
 * place a new module is described: its tile, navigation entry, Kiosk Studio
 * modules, dependencies and owned API routes all follow from this record.
 *
 * Household activation and ordering live in `settings.modules`; per-profile
 * and per-display visibility live separately in `settings.moduleVisibility`.
 * Neither one changes data or permissions.
 */
import { z } from 'zod';
import type { HouseholdSettings, PermissionKey } from './types.js';
import type { KioskModuleId, KioskPage } from './kiosk-studio.js';

export const MODULE_IDS = [
  'calendar',
  'chores',
  'groceries',
  'meals',
  'cookbook',
  'weather',
  'pantry',
  'trips',
  'frame',
  'finances',
  'rewards',
  'messages',
  'reading',
  'alerts',
  'dishweaver',
] as const;

export type ModuleId = (typeof MODULE_IDS)[number];

export type ModuleIcon =
  | 'calendar'
  | 'checkSquare'
  | 'cart'
  | 'utensils'
  | 'book'
  | 'sun'
  | 'package'
  | 'compass'
  | 'image'
  | 'receipt'
  | 'wallet'
  | 'trophy'
  | 'message'
  | 'alert'
  | 'repeat';

export interface ModuleNavigation {
  to: string;
  label: string;
  /** Existing display rules stay separate from module activation. */
  excludeTv?: boolean;
  excludeGuest?: boolean;
}

export interface ModuleDefinition {
  id: ModuleId;
  /** Tile name in the Module organizer. */
  name: string;
  description: string;
  icon: ModuleIcon;
  /** Optional approved brand mark shown in place of the generic icon. */
  logo?: string;
  /** A navigation entry exists for modules that own a full page. */
  nav?: ModuleNavigation;
  /** Existing permission still applies on top of module availability. */
  permission?: PermissionKey;
  /** Kiosk Studio module ids supplied by this module. */
  kioskModules: KioskModuleId[];
  defaultActive: boolean;
  /** Default position, including navigation order. */
  defaultOrder: number;
  /** Modules that must be active before this module can be active. */
  dependsOn?: ModuleId[];
  /** Existing feature-toggle setting kept in sync under the organizer. */
  featureFlag?: 'rewardsEnabled';
  /** API prefixes owned by this module, used for availability checks. */
  apiPrefixes?: string[];
}

/** Registry order is default order. Add a new module here and it appears everywhere. */
export const MODULES: readonly ModuleDefinition[] = [
  {
    id: 'calendar',
    name: 'Calendar',
    description: 'Events, appointments and shared family plans.',
    icon: 'calendar',
    nav: { to: '/calendar', label: 'Calendar' },
    kioskModules: ['calendar', 'appointments'],
    defaultActive: true,
    defaultOrder: 10,
    apiPrefixes: ['/api/events', '/api/calendar'],
  },
  {
    id: 'chores',
    name: 'Chores',
    description: 'Assigned chores, approvals and daily progress.',
    icon: 'checkSquare',
    nav: { to: '/chores', label: 'Chores' },
    kioskModules: ['chores', 'personal'],
    defaultActive: true,
    defaultOrder: 20,
    apiPrefixes: ['/api/chores', '/api/assignments'],
  },
  {
    id: 'groceries',
    name: 'Groceries',
    description: 'Shopping lists, stores and what is still needed.',
    icon: 'cart',
    nav: { to: '/groceries', label: 'Groceries' },
    kioskModules: ['groceries'],
    defaultActive: true,
    defaultOrder: 30,
    apiPrefixes: ['/api/groceries'],
  },
  {
    id: 'meals',
    name: 'Meal Planning',
    description: 'Weekly meals, servings and ingredient suggestions.',
    icon: 'utensils',
    kioskModules: ['meals', 'recipe'],
    defaultActive: true,
    defaultOrder: 40,
    dependsOn: ['groceries'],
    apiPrefixes: ['/api/meals', '/api/meal-ingredients'],
  },
  {
    id: 'cookbook',
    name: 'Cookbook',
    description: 'Saved recipes, categories and Dishweaver imports.',
    icon: 'utensils',
    nav: { to: '/cookbook', label: 'Cookbook' },
    permission: 'view_recipes',
    kioskModules: ['cookbook'],
    defaultActive: true,
    defaultOrder: 50,
    apiPrefixes: ['/api/recipes'],
  },
  {
    id: 'weather',
    name: 'Weather',
    description: 'Local conditions, forecast and weather scenes.',
    icon: 'sun',
    kioskModules: ['weather'],
    defaultActive: true,
    defaultOrder: 60,
  },
  {
    id: 'pantry',
    name: 'Pantry',
    description: 'Household inventory, low-stock items and restocking.',
    icon: 'package',
    kioskModules: ['inventory'],
    defaultActive: true,
    defaultOrder: 70,
    dependsOn: ['groceries'],
    apiPrefixes: ['/api/inventory'],
  },
  {
    id: 'trips',
    name: 'Trips',
    description: 'Trip plans, packing lists, meals and countdowns.',
    icon: 'compass',
    nav: { to: '/trips', label: 'Trips' },
    kioskModules: ['trips', 'packing'],
    defaultActive: true,
    defaultOrder: 80,
    apiPrefixes: ['/api/trips', '/api/packing-templates'],
  },
  {
    id: 'frame',
    name: 'Family Frame',
    description: 'Family photo albums, TV slideshow and guest uploads.',
    icon: 'image',
    nav: { to: '/frame', label: 'Photos' },
    kioskModules: ['photos'],
    defaultActive: true,
    defaultOrder: 90,
    apiPrefixes: ['/api/frame'],
  },
  {
    id: 'finances',
    name: 'Finances',
    description: 'Bills, budgets and household spending.',
    icon: 'receipt',
    nav: { to: '/bills', label: 'Bills' },
    kioskModules: ['bills', 'budgets'],
    defaultActive: true,
    defaultOrder: 100,
    apiPrefixes: ['/api/bills', '/api/budgets', '/api/expenses'],
  },
  {
    id: 'rewards',
    name: 'Rewards',
    description: 'Points, goals, streaks and reward requests.',
    icon: 'trophy',
    kioskModules: ['goals'],
    defaultActive: true,
    defaultOrder: 110,
    dependsOn: ['chores'],
    featureFlag: 'rewardsEnabled',
    apiPrefixes: ['/api/rewards'],
  },
  {
    id: 'messages',
    name: 'Messaging',
    description: 'Family messages and conversations.',
    icon: 'message',
    nav: { to: '/messages', label: 'Messages' },
    kioskModules: [],
    defaultActive: true,
    defaultOrder: 120,
    apiPrefixes: ['/api/messages'],
  },
  {
    id: 'reading',
    name: 'Carribrary',
    description: 'Private reading lists and reminders from Carribrary.',
    icon: 'book',
    logo: '/brand/carribrary-logo.png',
    nav: { to: '/reading', label: 'My Reading', excludeTv: true, excludeGuest: true },
    kioskModules: [],
    defaultActive: true,
    defaultOrder: 130,
    apiPrefixes: ['/api/reading'],
  },
  {
    id: 'alerts',
    name: 'Alerts',
    description: 'Official weather warnings for the places you watch.',
    icon: 'alert',
    nav: { to: '/alerts', label: 'Alerts' },
    kioskModules: [],
    defaultActive: true,
    defaultOrder: 140,
    apiPrefixes: ['/api/alerts'],
  },
  {
    id: 'dishweaver',
    name: 'Dishweaver',
    description: 'Recipe sync with the Dishweaver phone app.',
    icon: 'repeat',
    logo: '/brand/dishweaver-logo.png',
    permission: 'edit_recipes',
    kioskModules: [],
    defaultActive: true,
    defaultOrder: 150,
    dependsOn: ['cookbook'],
    apiPrefixes: ['/api/reelcipe', '/api/recipes/reelcipe', '/api/app-links/reelcipe', '/api/app-links'],
  },
];

const MODULE_MAP = new Map<ModuleId, ModuleDefinition>(MODULES.map((module) => [module.id, module]));

const MODULE_ID_SET = new Set<string>(MODULE_IDS);

export function isModuleId(value: unknown): value is ModuleId {
  return typeof value === 'string' && MODULE_ID_SET.has(value);
}

export function moduleDefinition(id: ModuleId): ModuleDefinition {
  return MODULE_MAP.get(id) ?? MODULES[0];
}

/* ----------------------------- persisted state --------------------------- */

export interface ModuleState {
  version: 1;
  /** Enabled modules, in navigation / organizer order. */
  active: ModuleId[];
  /** Disabled modules, in organizer order. Data and settings stay intact. */
  inactive: ModuleId[];
}

/**
 * Profile and display visibility is separate from household activation.
 * Each list stores the modules hidden for that target.
 */
export interface ModuleVisibility {
  version: 1;
  profiles: Record<string, ModuleId[]>;
  displays: Record<string, ModuleId[]>;
}

const moduleIdSchema = z.enum(MODULE_IDS);
const moduleIdListSchema = z.array(moduleIdSchema).max(MODULE_IDS.length);
const visibilityMapSchema = z.record(z.string().min(1).max(80), moduleIdListSchema);

export const moduleStateSchema = z.object({
  version: z.literal(1).default(1),
  active: moduleIdListSchema,
  inactive: moduleIdListSchema,
});

export const moduleVisibilitySchema = z.object({
  version: z.literal(1).default(1),
  profiles: visibilityMapSchema.default({}),
  displays: visibilityMapSchema.default({}),
});

export type ModuleSettingsLike =
  | (Pick<HouseholdSettings, 'modules' | 'moduleVisibility' | 'rewardsEnabled'> & {
      modules?: ModuleState | null;
      moduleVisibility?: ModuleVisibility | null;
    })
  | null
  | undefined;

export function defaultModuleState(): ModuleState {
  return {
    version: 1,
    active: MODULES.filter((module) => module.defaultActive).map((module) => module.id),
    inactive: MODULES.filter((module) => !module.defaultActive).map((module) => module.id),
  };
}

export function defaultModuleVisibility(): ModuleVisibility {
  return { version: 1, profiles: {}, displays: {} };
}

function insertByDefaultOrder(list: ModuleId[], id: ModuleId): void {
  const order = moduleDefinition(id).defaultOrder;
  const index = list.findIndex((entry) => moduleDefinition(entry).defaultOrder > order);
  if (index < 0) list.push(id);
  else list.splice(index, 0, id);
}

function uniqueKnownIds(value: unknown): ModuleId[] {
  if (!Array.isArray(value)) return [];
  const result: ModuleId[] = [];
  for (const entry of value) {
    if (isModuleId(entry) && !result.includes(entry)) result.push(entry);
  }
  return result;
}

function enforceDependencies(active: ModuleId[], inactive: ModuleId[]): void {
  let changed = true;
  while (changed) {
    changed = false;
    for (const id of [...active]) {
      const needed = moduleDefinition(id).dependsOn ?? [];
      if (needed.some((dependency) => !active.includes(dependency))) {
        active.splice(active.indexOf(id), 1);
        insertByDefaultOrder(inactive, id);
        changed = true;
      }
    }
  }
}

/**
 * Normalize saved or incoming module state. Every registered module appears
 * exactly once; new modules are inserted automatically at their default
 * position, unknown or duplicate entries are dropped, and a module cannot be
 * active without its dependencies.
 */
export function normalizeModuleState(
  input: unknown,
  options: { legacyRewardsEnabled?: boolean } = {},
): ModuleState {
  const startedObject = input && typeof input === 'object' ? input as Partial<ModuleState> : null;
  const hasShape = Boolean(startedObject && (Array.isArray(startedObject.active) || Array.isArray(startedObject.inactive)));
  if (!hasShape) {
    const fallback = defaultModuleState();
    if (options.legacyRewardsEnabled === false && fallback.active.includes('rewards')) {
      fallback.active = fallback.active.filter((id) => id !== 'rewards');
      insertByDefaultOrder(fallback.inactive, 'rewards');
    }
    enforceDependencies(fallback.active, fallback.inactive);
    return fallback;
  }

  const active = uniqueKnownIds(startedObject?.active);
  const inactive = uniqueKnownIds(startedObject?.inactive).filter((id) => !active.includes(id));

  for (const module of MODULES) {
    if (active.includes(module.id) || inactive.includes(module.id)) continue;
    const legacyOff = module.featureFlag === 'rewardsEnabled' && options.legacyRewardsEnabled === false;
    const enable = module.defaultActive && !legacyOff;
    insertByDefaultOrder(enable ? active : inactive, module.id);
  }

  enforceDependencies(active, inactive);
  return { version: 1, active, inactive };
}

/** Build a full state from an ordered list of active module ids. */
export function moduleStateFromActive(input: unknown): ModuleState {
  const active = uniqueKnownIds(input);
  const addDependencies = (id: ModuleId): void => {
    for (const dependency of moduleDefinition(id).dependsOn ?? []) {
      if (!active.includes(dependency)) {
        const index = active.indexOf(id);
        if (index >= 0) active.splice(index, 0, dependency);
        else active.push(dependency);
      }
      addDependencies(dependency);
    }
  };
  for (const id of [...active]) addDependencies(id);
  const inactive = MODULES.map((module) => module.id).filter((id) => !active.includes(id));
  return normalizeModuleState({ version: 1, active, inactive });
}

export function normalizeModuleVisibility(input: unknown): ModuleVisibility {
  const source = input && typeof input === 'object' ? input as Partial<ModuleVisibility> : {};
  const cleanMap = (value: unknown): Record<string, ModuleId[]> => {
    const result: Record<string, ModuleId[]> = {};
    if (!value || typeof value !== 'object') return result;
    for (const [key, list] of Object.entries(value as Record<string, unknown>)) {
      if (typeof key !== 'string' || !key || key.length > 80) continue;
      const hidden = uniqueKnownIds(list);
      if (hidden.length) result[key] = hidden;
    }
    return result;
  };
  return {
    version: 1,
    profiles: cleanMap(source.profiles),
    displays: cleanMap(source.displays),
  };
}

export function resolveModuleState(source: ModuleSettingsLike): ModuleState {
  return normalizeModuleState(source?.modules, { legacyRewardsEnabled: source?.rewardsEnabled });
}

export function resolveModuleVisibility(source: ModuleSettingsLike): ModuleVisibility {
  return normalizeModuleVisibility(source?.moduleVisibility);
}

/* ------------------------------- queries -------------------------------- */

export interface ModuleVisibilityTarget {
  profileId?: string | null;
  displayId?: string | null;
}

export function isModuleActive(source: ModuleSettingsLike, id: ModuleId): boolean {
  return resolveModuleState(source).active.includes(id);
}

export function hiddenModulesFor(source: ModuleSettingsLike, target?: ModuleVisibilityTarget): Set<ModuleId> {
  const visibility = resolveModuleVisibility(source);
  const hidden = new Set<ModuleId>();
  if (target?.profileId) {
    for (const id of visibility.profiles[target.profileId] ?? []) hidden.add(id);
  }
  if (target?.displayId) {
    for (const id of visibility.displays[target.displayId] ?? []) hidden.add(id);
  }
  return hidden;
}

/** Household activation AND the profile/display visibility both apply. */
export function isModuleAvailable(
  source: ModuleSettingsLike,
  id: ModuleId,
  target?: ModuleVisibilityTarget,
): boolean {
  if (!isModuleActive(source, id)) return false;
  return !hiddenModulesFor(source, target).has(id);
}

/** Active module definitions in the active tile order, with visibility applied. */
export function availableModules(
  source: ModuleSettingsLike,
  target?: ModuleVisibilityTarget,
): ModuleDefinition[] {
  const state = resolveModuleState(source);
  const hidden = hiddenModulesFor(source, target);
  return state.active
    .filter((id) => !hidden.has(id))
    .map((id) => moduleDefinition(id));
}

/** Navigation entries in the household active tile order. */
export function visibleNavigationModules(
  source: ModuleSettingsLike,
  target?: ModuleVisibilityTarget,
): { module: ModuleDefinition; nav: ModuleNavigation }[] {
  return availableModules(source, target)
    .filter((module): module is ModuleDefinition & { nav: ModuleNavigation } => Boolean(module.nav))
    .map((module) => ({ module, nav: module.nav }));
}

function dependencyClosure(id: ModuleId): ModuleId[] {
  const result: ModuleId[] = [];
  const visit = (current: ModuleId) => {
    for (const dependency of moduleDefinition(current).dependsOn ?? []) {
      if (result.includes(dependency)) continue;
      result.push(dependency);
      visit(dependency);
    }
  };
  visit(id);
  return result;
}

/** Active modules that would become invalid if `id` were disabled. */
export function activeDependents(state: ModuleState, id: ModuleId): ModuleDefinition[] {
  return state.active
    .filter((other) => other !== id)
    .filter((other) => dependencyClosure(other).includes(id))
    .map((other) => moduleDefinition(other));
}

/* ------------------------------- editing -------------------------------- */

function clampIndex(index: number, length: number): number {
  if (!Number.isFinite(index)) return length;
  return Math.max(0, Math.min(Math.trunc(index), length));
}

/**
 * Move a tile without changing its enabled state. `toIndex` is the final index
 * in the destination section; values beyond the end append the tile.
 */
export function moveModule(
  state: ModuleState,
  id: ModuleId,
  toSection: 'active' | 'inactive',
  toIndex: number,
): ModuleState {
  const normalized = normalizeModuleState(state);
  const active = normalized.active.filter((entry) => entry !== id);
  const inactive = normalized.inactive.filter((entry) => entry !== id);
  const target = toSection === 'active' ? active : inactive;
  target.splice(clampIndex(toIndex, target.length), 0, id);
  return { version: 1, active, inactive };
}

/** Disable one module and any active modules that depend on it. */
export function disableWithDependents(
  state: ModuleState,
  id: ModuleId,
  toIndex?: number,
): { state: ModuleState; disabled: ModuleDefinition[] } {
  const normalized = normalizeModuleState(state);
  if (!normalized.active.includes(id)) return { state: normalized, disabled: [] };
  const dependents = activeDependents(normalized, id);
  const dependentIds = dependents.map((module) => module.id);
  const active = normalized.active.filter((entry) => entry !== id && !dependentIds.includes(entry));
  const inactive = [...normalized.inactive];
  const index = clampIndex(toIndex ?? inactive.length, inactive.length);
  inactive.splice(index, 0, id, ...dependentIds);
  return {
    state: { version: 1, active, inactive },
    disabled: [moduleDefinition(id), ...dependents],
  };
}

/** Enable a module and automatically enable any missing dependencies. */
export function enableWithDependencies(
  state: ModuleState,
  id: ModuleId,
  toIndex?: number,
): { state: ModuleState; enabled: ModuleDefinition[] } {
  const normalized = normalizeModuleState(state);
  const enabled: ModuleDefinition[] = [];
  if (normalized.active.includes(id)) return { state: normalized, enabled };

  const missingDependencies: ModuleId[] = [];
  for (const dependency of dependencyClosure(id)) {
    if (!normalized.active.includes(dependency) && !missingDependencies.includes(dependency)) {
      missingDependencies.push(dependency);
    }
  }
  missingDependencies.sort((a, b) => moduleDefinition(a).defaultOrder - moduleDefinition(b).defaultOrder);

  const active = [...normalized.active];
  const inactive = normalized.inactive.filter((entry) => entry !== id && !missingDependencies.includes(entry));
  const index = clampIndex(toIndex ?? active.length, active.length);
  const added: ModuleId[] = [...missingDependencies, id];
  active.splice(index, 0, ...added);
  for (const entry of added) enabled.push(moduleDefinition(entry));
  return { state: { version: 1, active, inactive }, enabled };
}

/** Change a module's visibility for one profile or display. */
export function setModuleHidden(
  visibility: ModuleVisibility,
  scope: 'profiles' | 'displays',
  targetId: string,
  moduleId: ModuleId,
  hidden: boolean,
): ModuleVisibility {
  const normalized = normalizeModuleVisibility(visibility);
  const current = normalized[scope][targetId] ?? [];
  const next = hidden
    ? (current.includes(moduleId) ? current : [...current, moduleId])
    : current.filter((entry) => entry !== moduleId);
  const copy: ModuleVisibility = {
    version: 1,
    profiles: { ...normalized.profiles },
    displays: { ...normalized.displays },
  };
  if (next.length) copy[scope][targetId] = next;
  else delete copy[scope][targetId];
  return normalizeModuleVisibility(copy);
}

/** Feature flags that mirror a module's household activation. */
export function moduleFeatureFlags(state: ModuleState): { rewardsEnabled: boolean } {
  return { rewardsEnabled: state.active.includes('rewards') };
}

/* ----------------------------- API ownership ---------------------------- */

/** The module that owns an API path; the longest matching prefix wins. */
export function moduleForApiPath(url: string): ModuleDefinition | null {
  const path = url.split('?')[0] ?? url;
  let best: { module: ModuleDefinition; length: number } | null = null;
  for (const module of MODULES) {
    for (const prefix of module.apiPrefixes ?? []) {
      if (path !== prefix && !path.startsWith(`${prefix}/`)) continue;
      if (!best || prefix.length > best.length) best = { module, length: prefix.length };
    }
  }
  return best?.module ?? null;
}

/* ------------------------------ Kiosk Studio ---------------------------- */

/**
 * Which top-level module owns each Kiosk Studio module, derived from the
 * registry's `kioskModules` lists. A future module declares its kiosk panels
 * once in the registry; unmapped kiosk modules (such as clock) stay on.
 */
export const KIOSK_MODULE_OWNERS: Partial<Record<KioskModuleId, ModuleId>> = (() => {
  const owners: Partial<Record<KioskModuleId, ModuleId>> = {};
  for (const module of MODULES) {
    for (const kioskId of module.kioskModules) owners[kioskId] = module.id;
  }
  return owners;
})();

export function moduleForKioskModule(id: KioskModuleId): ModuleId | null {
  return KIOSK_MODULE_OWNERS[id] ?? null;
}

export function isKioskModuleAvailable(
  id: KioskModuleId,
  source: ModuleSettingsLike,
  target?: ModuleVisibilityTarget,
): boolean {
  const owner = moduleForKioskModule(id);
  return !owner || isModuleAvailable(source, owner, target);
}

/**
 * Remove unavailable Kiosk modules from each page's slots without mutating the
 * saved pages. Pages with all their chosen modules turned off are then skipped.
 */
export function filterKioskPagesByModules(
  pages: KioskPage[],
  source: ModuleSettingsLike,
  target?: ModuleVisibilityTarget,
): KioskPage[] {
  return pages.map((page) => ({
    ...page,
    modules: page.modules.map((id) => (id && isKioskModuleAvailable(id, source, target) ? id : null)),
  }));
}

/** True when the page still has a module to show, or never had one chosen. */
export function kioskPageHasAvailableModule(
  page: KioskPage,
  source: ModuleSettingsLike,
  target?: ModuleVisibilityTarget,
): boolean {
  const chosen = page.modules.filter((id): id is KioskModuleId => Boolean(id));
  if (chosen.length === 0) return true;
  return chosen.some((id) => isKioskModuleAvailable(id, source, target));
}
