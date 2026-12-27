import { z } from 'zod';
import type {
  ChoreAssignment,
  DashboardData,
  EventOccurrence,
  InventoryItem,
  MealPlanEntry,
  Trip,
  TripItineraryItem,
  TripPackingItem,
  TripTask,
} from './types.js';
import type { WeatherData } from './display-visuals.js';
import type { RewardMember } from './rewards.js';
import type { MealRecipe } from './meal-planning.js';

/**
 * FCC Kiosk Studio — versioned multi-page display model.
 *
 * This file is the single owner of the page shape, the six layout templates,
 * the module registry and the navigation/scheduling rules. The server validates
 * it, the kiosk renders it and the admin Page Manager edits it. Adding a field
 * here means every consumer sees it at once.
 */

export const KIOSK_STUDIO_VERSION = 1;

/** Query pair that marks the Kiosk Studio preview document. */
export const KIOSK_PREVIEW_QUERY = { kiosk: '1', preview: '1' } as const;

/* -------------------------------- layouts -------------------------------- */

export const KIOSK_LAYOUT_IDS = [
  'full',
  'two-columns',
  'four-panels',
  'main-sidebar',
  'main-bottom',
  'six-panels',
] as const;
export type KioskLayoutId = typeof KIOSK_LAYOUT_IDS[number];

export type KioskSlotSize = 'full' | 'column' | 'wide' | 'box';

export interface KioskLayoutTemplate {
  id: KioskLayoutId;
  label: string;
  description: string;
  /** Slot sizes in reading order: main/left region first. */
  slots: KioskSlotSize[];
}

export const KIOSK_LAYOUTS: KioskLayoutTemplate[] = [
  {
    id: 'full',
    label: 'Full screen',
    description: 'One dominant module — calendar, ambient display or recipe.',
    slots: ['full'],
  },
  {
    id: 'two-columns',
    label: 'Two columns',
    description: 'Two equal modules side by side.',
    slots: ['column', 'column'],
  },
  {
    id: 'four-panels',
    label: 'Four panels',
    description: 'The existing 2 × 2 dashboard.',
    slots: ['box', 'box', 'box', 'box'],
  },
  {
    id: 'main-sidebar',
    label: 'Main + sidebar',
    description: 'A dominant left region and two stacked regions on the right.',
    slots: ['full', 'box', 'box'],
  },
  {
    id: 'main-bottom',
    label: 'Main + bottom',
    description: 'A dominant top region over two lower panels.',
    slots: ['wide', 'column', 'column'],
  },
  {
    id: 'six-panels',
    label: 'Six panels',
    description: 'A 3 × 2 grid. Only when the display is large enough to read it.',
    slots: ['box', 'box', 'box', 'box', 'box', 'box'],
  },
];

export function layoutTemplate(id: KioskLayoutId): KioskLayoutTemplate {
  return KIOSK_LAYOUTS.find((layout) => layout.id === id) ?? KIOSK_LAYOUTS[2];
}

export function layoutSlots(id: KioskLayoutId): KioskSlotSize[] {
  return layoutTemplate(id).slots;
}

/* -------------------------------- modules -------------------------------- */

export const KIOSK_MODULE_IDS = [
  'personal',
  'appointments',
  'calendar',
  'chores',
  'goals',
  'groceries',
  'inventory',
  'meals',
  'recipe',
  'cookbook',
  'bills',
  'budgets',
  'trips',
  'packing',
  'weather',
  'clock',
  'photos',
] as const;
export type KioskModuleId = typeof KIOSK_MODULE_IDS[number];

export const KIOSK_PAGE_ACCESS = [
  'any',
  'manage_household',
  'view_finances',
  'manage_rewards',
  'view_recipes',
] as const;
export type KioskPageAccess = typeof KIOSK_PAGE_ACCESS[number];

export type KioskModuleInteraction = 'read-only' | 'actions';

export interface KioskModuleDefinition {
  id: KioskModuleId;
  label: string;
  description: string;
  icon: string;
  /** Slot sizes this module renders well in. */
  sizes: KioskSlotSize[];
  /** Minimum signed-in permission for the module content. Server routes still enforce it. */
  access: KioskPageAccess;
  /** Whether an interactive authorized screen may take actions from this module. */
  interaction: KioskModuleInteraction;
  /** Financial modules respect the server's finance permission and TV lock. */
  financial?: boolean;
  /** Hidden (with an explanatory state) when rewards are switched off. */
  rewards?: boolean;
}

export const KIOSK_MODULES: KioskModuleDefinition[] = [
  {
    id: 'personal',
    label: 'My day',
    description: 'The signed-in profile’s own chores, points and important dates.',
    icon: 'user',
    sizes: ['full', 'column', 'wide', 'box'],
    access: 'any',
    interaction: 'actions',
    rewards: true,
  },
  {
    id: 'appointments',
    label: 'Appointments',
    description: 'Today and the week ahead, grouped by day.',
    icon: 'calendar',
    sizes: ['full', 'column', 'wide', 'box'],
    access: 'any',
    interaction: 'read-only',
  },
  {
    id: 'calendar',
    label: 'Full calendar',
    description: 'A month grid, week planner or today view with coming events.',
    icon: 'calendar',
    sizes: ['full', 'column', 'wide', 'box'],
    access: 'any',
    interaction: 'read-only',
  },
  {
    id: 'chores',
    label: 'Chores & rewards',
    description: 'Per-person cards, progress, points and reward goals.',
    icon: 'checkSquare',
    sizes: ['full', 'column', 'wide', 'box'],
    access: 'any',
    interaction: 'actions',
    rewards: true,
  },
  {
    id: 'goals',
    label: 'Goals & points',
    description: 'Points, reward progress and pending requests.',
    icon: 'trophy',
    sizes: ['full', 'column', 'wide', 'box'],
    access: 'any',
    interaction: 'read-only',
    rewards: true,
  },
  {
    id: 'groceries',
    label: 'Groceries',
    description: 'The current shopping list and what is left.',
    icon: 'cart',
    sizes: ['full', 'column', 'wide', 'box'],
    access: 'any',
    interaction: 'actions',
  },
  {
    id: 'inventory',
    label: 'Low stock',
    description: 'Pantry and household items marked low.',
    icon: 'package',
    sizes: ['full', 'column', 'wide', 'box'],
    access: 'any',
    interaction: 'read-only',
  },
  {
    id: 'meals',
    label: 'Meal plan',
    description: "The week's meals, tonight's recipe, cook and servings.",
    icon: 'utensils',
    sizes: ['full', 'column', 'wide'],
    // Meal names stay visible to any profile; recipe details need view_recipes.
    access: 'view_recipes',
    interaction: 'actions',
  },
  {
    id: 'recipe',
    label: 'Tonight’s dinner',
    description: 'The next planned dinner with recipe details, cook and servings.',
    icon: 'utensils',
    sizes: ['full', 'column', 'wide', 'box'],
    access: 'view_recipes',
    interaction: 'actions',
  },
  {
    id: 'cookbook',
    label: 'Cookbook',
    description: 'Every saved recipe. Press one to read it on this screen.',
    icon: 'book',
    // A box is too small to choose from and to read a method, so it stays off.
    sizes: ['full', 'column', 'wide'],
    access: 'view_recipes',
    interaction: 'actions',
  },
  {
    id: 'bills',
    label: 'Upcoming bills',
    description: 'Due dates and amounts. Withheld when finances are locked.',
    icon: 'receipt',
    sizes: ['full', 'column', 'wide', 'box'],
    access: 'view_finances',
    interaction: 'read-only',
    financial: true,
  },
  {
    id: 'budgets',
    label: 'Budgets & spending',
    description: 'Paid this month, remaining budget and category progress.',
    icon: 'wallet',
    sizes: ['full', 'column', 'wide', 'box'],
    access: 'view_finances',
    interaction: 'read-only',
    financial: true,
  },
  {
    id: 'trips',
    label: 'Next trip',
    description: 'Countdown, destination, packing and preparation.',
    icon: 'compass',
    // Box slots keep the countdown and next preparation tasks; the itinerary
    // and camp meals stay on the full trips page. This keeps a legacy
    // four-panel Home (calendar, chores, groceries, trips) valid after opt-in.
    sizes: ['full', 'column', 'wide', 'box'],
    access: 'any',
    interaction: 'read-only',
  },
  {
    id: 'packing',
    label: 'Packing list',
    description: 'Packing progress by category for the next trip.',
    icon: 'shirt',
    sizes: ['full', 'column', 'wide', 'box'],
    access: 'any',
    interaction: 'read-only',
  },
  {
    id: 'weather',
    label: 'Weather & ambient',
    description: 'Clock, conditions and forecast over the approved scenery.',
    icon: 'sun',
    sizes: ['full', 'wide', 'column'],
    access: 'any',
    interaction: 'read-only',
  },
  {
    id: 'clock',
    label: 'Clock',
    description: 'A large clock and date.',
    icon: 'clock',
    sizes: ['full', 'wide', 'column', 'box'],
    access: 'any',
    interaction: 'read-only',
  },
  {
    id: 'photos',
    label: 'Family Frame',
    description: 'The family photo album, one picture at a time.',
    icon: 'image',
    sizes: ['full', 'wide', 'column', 'box'],
    access: 'any',
    interaction: 'read-only',
  },
];

export function moduleDefinition(id: KioskModuleId): KioskModuleDefinition {
  return KIOSK_MODULES.find((module) => module.id === id) ?? KIOSK_MODULES[0];
}

export function moduleAccessAllowed(
  id: KioskModuleId,
  permissions?: Record<string, boolean | undefined>,
): boolean {
  const access = moduleDefinition(id).access;
  return access === 'any' || Boolean(permissions?.[access]);
}

export function moduleFits(id: KioskModuleId, slot: KioskSlotSize): boolean {
  return moduleDefinition(id).sizes.includes(slot);
}

/** Modules that can occupy a slot, for the Page Manager selectors. */
export function modulesForSlot(slot: KioskSlotSize): KioskModuleDefinition[] {
  return KIOSK_MODULES.filter((module) => module.sizes.includes(slot));
}

/* ---------------------------------- pages -------------------------------- */

export const KIOSK_DWELL_OPTIONS = [15, 20, 30, 45, 60, 90, 120, 180, 300] as const;
export type KioskDwell = typeof KIOSK_DWELL_OPTIONS[number];

/* ------------------------------ text scaling ----------------------------- */

export const KIOSK_TEXT_SCALE_MIN = 75;
export const KIOSK_TEXT_SCALE_MAX = 200;
export const KIOSK_TEXT_SCALE_STEP = 5;
export const KIOSK_TEXT_SCALE_OPTIONS: readonly number[] = Array.from(
  { length: (KIOSK_TEXT_SCALE_MAX - KIOSK_TEXT_SCALE_MIN) / KIOSK_TEXT_SCALE_STEP + 1 },
  (_, index) => KIOSK_TEXT_SCALE_MIN + index * KIOSK_TEXT_SCALE_STEP,
);

export const KIOSK_TEXT_PRESETS = [
  { id: 'standard', name: 'Standard', scale: 100 },
  { id: 'comfortable', name: 'Comfortable', scale: 110 },
  { id: 'across-the-room', name: 'Across the Room', scale: 130 },
  { id: 'extra-large', name: 'Extra Large', scale: 150 },
] as const;
export type KioskTextPresetId = typeof KIOSK_TEXT_PRESETS[number]['id'];

export const kioskTextScaleSchema = z
  .number()
  .int()
  .min(KIOSK_TEXT_SCALE_MIN)
  .max(KIOSK_TEXT_SCALE_MAX)
  .multipleOf(KIOSK_TEXT_SCALE_STEP);

export function isKioskTextScale(value: unknown): value is number {
  return typeof value === 'number'
    && Number.isInteger(value)
    && value >= KIOSK_TEXT_SCALE_MIN
    && value <= KIOSK_TEXT_SCALE_MAX
    && value % KIOSK_TEXT_SCALE_STEP === 0;
}

/** Snap any stored value to the nearest allowed 5% step and clamp 75–200. */
export function normalizeKioskTextScale(value: unknown, fallback = 100): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const snapped = Math.round(value / KIOSK_TEXT_SCALE_STEP) * KIOSK_TEXT_SCALE_STEP;
  return Math.min(KIOSK_TEXT_SCALE_MAX, Math.max(KIOSK_TEXT_SCALE_MIN, snapped));
}

export function kioskTextPresetName(scale: number): string | null {
  return KIOSK_TEXT_PRESETS.find((preset) => preset.scale === scale)?.name ?? null;
}

export function kioskTextScaleLabel(scale: number): string {
  const name = kioskTextPresetName(scale);
  return name ? `${name} · ${scale}%` : `${scale}%`;
}

/** Effective typography for a page after display, slide and widget inheritance. */
export interface KioskPageTextStyle {
  pageScale: number;
  strongText: boolean;
  widgetScales: number[];
}

export function kioskPageTextStyle(
  studio: { textScale?: number; strongText?: boolean },
  page: Pick<KioskPage, 'textScale' | 'strongText' | 'moduleTextScales' | 'modules'>,
): KioskPageTextStyle {
  const pageScale = normalizeKioskTextScale(page.textScale ?? studio.textScale ?? 100);
  const strongText = page.strongText ?? studio.strongText ?? false;
  const widgetScales = page.modules.map((_, index) =>
    normalizeKioskTextScale(page.moduleTextScales?.[index] ?? pageScale));
  return { pageScale, strongText, widgetScales };
}

export const KIOSK_PRESET_IDS = [
  'overview',
  'calendar',
  'chores',
  'kitchen',
  'cookbook',
  'finances',
  'trips',
  'weather',
  'custom',
] as const;
export type KioskPresetId = typeof KIOSK_PRESET_IDS[number];

const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/;

export const kioskScheduleSchema = z
  .object({
    /** 0 = Sunday … 6 = Saturday. Empty means every day. */
    days: z.array(z.number().int().min(0).max(6)).max(7).default([]),
    /** Local wall-clock window. Both null means all day. */
    start: z.string().regex(timePattern).nullable().default(null),
    end: z.string().regex(timePattern).nullable().default(null),
  })
  .refine((schedule) => (schedule.start === null) === (schedule.end === null), {
    message: 'Give both a start and an end time, or neither.',
  });
export type KioskSchedule = z.infer<typeof kioskScheduleSchema>;

export const KIOSK_CALENDAR_VIEWS = ['month', 'week', 'day'] as const;
export type KioskCalendarView = typeof KIOSK_CALENDAR_VIEWS[number];

export const kioskPageOptionsSchema = z.object({
  calendar: z.object({ view: z.enum(KIOSK_CALENDAR_VIEWS) }).strict().optional(),
}).strict();
export type KioskPageOptions = z.infer<typeof kioskPageOptionsSchema>;

export const kioskPageSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  name: z.string().trim().min(1).max(40),
  preset: z.enum(KIOSK_PRESET_IDS),
  enabled: z.boolean(),
  layout: z.enum(KIOSK_LAYOUT_IDS),
  /** One entry per slot; null leaves the slot empty. */
  modules: z.array(z.enum(KIOSK_MODULE_IDS).nullable()).min(1).max(6),
  /** Per-module options, such as the calendar view. */
  options: kioskPageOptionsSchema.default({}),
  /** Named display ids this page may appear on; empty means every display. */
  visibleOnDisplays: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/)).max(9).default([]),
  dwellSeconds: z.number().int().min(10).max(600),
  transition: z.enum(['slide', 'fade', 'none']).nullable().default(null),
  /** Financial page: excluded from unattended rotation while finances are locked. */
  requiresUnlock: z.boolean().default(false),
  /** Reachable with the pager, but skipped by automatic rotation. */
  manualOnly: z.boolean().default(false),
  /** Signed-in profiles without this permission never see the page. */
  requiredAccess: z.enum(KIOSK_PAGE_ACCESS).default('any'),
  /** Skip the page while its modules have nothing to show. */
  skipWhenEmpty: z.boolean().default(false),
  schedule: kioskScheduleSchema.nullable().default(null),
  /** Slide text scale; null inherits the display default. */
  textScale: kioskTextScaleSchema.nullable().default(null),
  /** Heavier text on this slide; null inherits the display default. */
  strongText: z.boolean().nullable().default(null),
  /** Optional per-panel text scale, in slot order; null inherits the slide. */
  moduleTextScales: z.array(kioskTextScaleSchema.nullable()).max(6).default([]),
});
export type KioskPage = z.infer<typeof kioskPageSchema>;

export const kioskNavigationSchema = z.enum(['manual', 'automatic', 'hybrid']);
export type KioskNavigation = z.infer<typeof kioskNavigationSchema>;

export const kioskDisplaySchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
    name: z.string().trim().min(1).max(40),
    navigation: kioskNavigationSchema,
    idlePauseSeconds: z.number().int().min(10).max(600),
    homePageId: z.string().min(1),
    pages: z.array(kioskPageSchema).min(1).max(12),
    /** Default text scale for this display, independent of other displays. */
    textScale: kioskTextScaleSchema.default(100),
    /** Heavier default font weight for this display. */
    strongText: z.boolean().default(false),
  })
  .superRefine((display, ctx) => validatePageSet(display.pages, display.homePageId, ctx));
export type KioskDisplay = z.infer<typeof kioskDisplaySchema>;

/**
 * One profile's own pages.
 *
 * A profile entry is optional. Without one, that profile sees the household
 * pages; with one, the profile gets its own pages, Home and rotation on every
 * screen it signs in to. `selfEditable` is the household's decision: when it is
 * on, the profile may change these pages itself in Settings → Kiosk Studio.
 */
export const kioskProfilePagesSchema = z
  .object({
    profileId: z.string().min(1).max(64),
    selfEditable: z.boolean().default(false),
    navigation: kioskNavigationSchema,
    idlePauseSeconds: z.number().int().min(10).max(600),
    homePageId: z.string().min(1),
    pages: z.array(kioskPageSchema).min(1).max(12),
  })
  .superRefine((profile, ctx) => validatePageSet(profile.pages, profile.homePageId, ctx));
export type KioskProfilePages = z.infer<typeof kioskProfilePagesSchema>;

/** Roles that may edit their own pages when the admin turns self-edit on. */
export const KIOSK_SELF_EDIT_ROLES: readonly string[] = ['admin', 'parent'];

export const kioskStudioSchema = z
  .object({
    version: z.literal(KIOSK_STUDIO_VERSION),
    enabled: z.boolean(),
    navigation: kioskNavigationSchema,
    /** Resume automatic rotation this long after the last interaction. */
    idlePauseSeconds: z.number().int().min(10).max(600),
    homePageId: z.string().min(1),
    pages: z.array(kioskPageSchema).min(1).max(12),
    /** Household default text scale; named displays keep their own defaults. */
    textScale: kioskTextScaleSchema.default(100),
    strongText: z.boolean().default(false),
    /** Optional independent page sets for named displays/rooms. */
    displays: z.array(kioskDisplaySchema).max(8).default([]),
    /** Optional page sets per household profile. */
    profiles: z.array(kioskProfilePagesSchema).max(20).default([]),
  })
  .superRefine((studio, ctx) => {
    validatePageSet(studio.pages, studio.homePageId, ctx);
    const displayIds = new Set<string>();
    for (const display of studio.displays) {
      if (displayIds.has(display.id)) {
        ctx.addIssue({ code: 'custom', path: ['displays'], message: `Display id “${display.id}” is used twice.` });
      }
      displayIds.add(display.id);
    }
    const profileIds = new Set<string>();
    for (const profile of studio.profiles) {
      if (profileIds.has(profile.profileId)) {
        ctx.addIssue({ code: 'custom', path: ['profiles'], message: `Profile “${profile.profileId}” has two page sets.` });
      }
      profileIds.add(profile.profileId);
    }
  });

function validatePageSet(pages: KioskPage[], homePageId: string, ctx: z.RefinementCtx): void {
  const ids = new Set<string>();
  for (const page of pages) {
    if (ids.has(page.id)) {
      ctx.addIssue({ code: 'custom', path: ['pages'], message: `Page id “${page.id}” is used twice.` });
    }
    ids.add(page.id);
    validatePageSlots(page, ctx);
  }
  const home = pages.find((page) => page.id === homePageId);
  if (!home) {
    ctx.addIssue({ code: 'custom', path: ['homePageId'], message: 'Home must be one of the configured pages.' });
  } else if (!home.enabled) {
    ctx.addIssue({ code: 'custom', path: ['homePageId'], message: 'The Home page must stay enabled.' });
  } else if (home.manualOnly) {
    ctx.addIssue({ code: 'custom', path: ['homePageId'], message: 'The Home page cannot be manual-only.' });
  } else if (home.requiresUnlock) {
    ctx.addIssue({ code: 'custom', path: ['homePageId'], message: 'The Home page cannot require a finance unlock.' });
  } else if (home.requiredAccess !== 'any') {
    ctx.addIssue({ code: 'custom', path: ['homePageId'], message: 'The Home page cannot require a restricted access level.' });
  } else if (home.visibleOnDisplays.length) {
    ctx.addIssue({ code: 'custom', path: ['homePageId'], message: 'The Home page must stay visible on every display.' });
  }
}

function validatePageSlots(page: KioskPage, ctx: z.RefinementCtx): void {
  const slots = layoutSlots(page.layout);
  if (page.modules.length !== slots.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['pages', page.id, 'modules'],
      message: `${layoutTemplate(page.layout).label} needs exactly ${slots.length} slot${slots.length === 1 ? '' : 's'}.`,
    });
    return;
  }
  const used = new Set<string>();
  page.modules.forEach((moduleId, index) => {
    if (!moduleId) return;
    if (used.has(moduleId)) {
      ctx.addIssue({
        code: 'custom',
        path: ['pages', page.id, 'modules', index],
        message: 'Each module can appear once on a page.',
      });
    }
    used.add(moduleId);
    if (!moduleFits(moduleId, slots[index])) {
      ctx.addIssue({
        code: 'custom',
        path: ['pages', page.id, 'modules', index],
        message: `${moduleDefinition(moduleId).label} does not fit the ${slots[index]} slot.`,
      });
    }
  });
}

export type KioskStudio = z.infer<typeof kioskStudioSchema>;

export interface KioskMealEntry extends MealPlanEntry {
  /** Saved recipe snapshot, sent only when the viewer may see recipes. */
  recipe?: MealRecipe;
}

export interface KioskDisplayData {
  dashboard: DashboardData;
  month: { month: string; first: string; last: string; events: EventOccurrence[] };
  /** Six-week grid window (inclusive dates) so month, week and day views share events. */
  calendar?: { from: string; to: string; events: EventOccurrence[] };
  meals: { weekStart: string; entries: KioskMealEntry[] } | null;
  inventory: InventoryItem[];
  trip: KioskTrip | null;
  rewards: RewardMember[];
  weather: WeatherData | null;
  finance: KioskFinance | null;
  /** Another member's chores waiting for the signed-in parent. Empty for a child. */
  approvals: ChoreAssignment[];
  members: { id: string; name: string; color: string; avatar: string }[];
}

export interface KioskBudgetLine {
  category: string;
  limitCents: number;
  spentCents: number;
  percent: number;
}

export interface KioskFinance {
  locked: boolean;
  canView: boolean;
  month: string;
  dueThisMonthCents: number;
  confirmedThisMonthCents: number;
  totalBudgetCents: number;
  spentThisMonthCents: number;
  budgetRemainingCents: number | null;
  budgetPercentUsed: number;
  budgetLines: KioskBudgetLine[];
  byCategory: Record<string, number>;
  upcomingCount: number;
  overdueCount: number;
  autopayUpcoming: number;
}

export interface KioskTrip {
  trip: Trip;
  daysUntil: number | null;
  itinerary: TripItineraryItem[];
  packing: TripPackingItem[];
  tasks: TripTask[];
  meals: { id: string; date: string; mealType: string; title: string; assignedTo: string | null }[];
  stats: {
    total: number;
    packed: number;
    needToBuy: number;
    percent: number;
    byCategory: { category: string; total: number; packed: number }[];
  };
}

/* -------------------------------- presets -------------------------------- */

export interface KioskPreset {
  id: Exclude<KioskPresetId, 'custom'>;
  name: string;
  layout: KioskLayoutId;
  modules: (KioskModuleId | null)[];
  dwellSeconds: KioskDwell;
  enabled: boolean;
  requiresUnlock: boolean;
  skipWhenEmpty: boolean;
  description: string;
}

/**
 * The design-handoff presets plus the later Cookbook preset. Overview is the
 * newer Family overview (chores and calendar); an untouched pre-0.9.8 Studio
 * overview page is upgraded to it by normalizeKioskStudio().
 */
export const KIOSK_PRESETS: KioskPreset[] = [
  {
    id: 'overview',
    name: 'Family overview',
    layout: 'two-columns',
    modules: ['chores', 'calendar'],
    dwellSeconds: 60,
    enabled: true,
    requiresUnlock: false,
    skipWhenEmpty: false,
    description: 'Family chores and the full calendar, side by side.',
  },
  {
    id: 'calendar',
    name: 'Family calendar',
    layout: 'full',
    modules: ['calendar'],
    dwellSeconds: 30,
    enabled: true,
    requiresUnlock: false,
    skipWhenEmpty: false,
    description: 'Month, week or day calendar with category colours and the next events.',
  },
  {
    id: 'chores',
    name: 'Chores & rewards',
    layout: 'full',
    modules: ['chores'],
    dwellSeconds: 30,
    enabled: true,
    requiresUnlock: false,
    skipWhenEmpty: false,
    description: 'Per-person work, points and reward progress.',
  },
  {
    id: 'kitchen',
    name: 'Kitchen',
    layout: 'main-sidebar',
    modules: ['meals', 'groceries', 'inventory'],
    dwellSeconds: 30,
    enabled: true,
    requiresUnlock: false,
    skipWhenEmpty: false,
    description: "This week's meals, tonight's recipe, the shopping list and low stock.",
  },
  {
    id: 'cookbook',
    name: 'Cookbook',
    layout: 'full',
    modules: ['cookbook'],
    dwellSeconds: 60,
    enabled: true,
    requiresUnlock: false,
    skipWhenEmpty: false,
    description: 'Browse the saved recipes and open one to cook from on this screen.',
  },
  {
    id: 'finances',
    name: 'Household finances',
    layout: 'two-columns',
    modules: ['bills', 'budgets'],
    dwellSeconds: 30,
    enabled: false,
    requiresUnlock: true,
    skipWhenEmpty: false,
    description: 'Bills and budgets. Never rotates unattended while locked.',
  },
  {
    id: 'trips',
    name: 'Trips & camping',
    layout: 'two-columns',
    modules: ['trips', 'packing'],
    dwellSeconds: 30,
    enabled: false,
    requiresUnlock: false,
    skipWhenEmpty: true,
    description: 'The next trip, packing progress and camp meals.',
  },
  {
    id: 'weather',
    name: 'Weather & ambient',
    layout: 'full',
    modules: ['weather'],
    dwellSeconds: 60,
    enabled: true,
    requiresUnlock: false,
    skipWhenEmpty: false,
    description: 'Clock, conditions and forecast over the approved scenery.',
  },
];

/**
 * The profile's own page: chores, points and dates for the person signed in.
 *
 * It carries no household data of its own — the module reads the signed-in
 * profile's day — so the same page is safe on any screen and shows a sign-in
 * hint where nobody is signed in.
 */
export function personalPage(id = 'my-day'): KioskPage {
  return {
    id,
    name: 'My day',
    preset: 'custom',
    enabled: true,
    layout: 'full',
    modules: ['personal'],
    options: {},
    visibleOnDisplays: [],
    dwellSeconds: 45,
    transition: null,
    requiresUnlock: false,
    manualOnly: false,
    requiredAccess: 'any',
    skipWhenEmpty: false,
    schedule: null,
    textScale: null,
    strongText: null,
    moduleTextScales: [],
  };
}

/** Whether any page in this set already shows the personal module. */
export function usesPersonalPage(pages: KioskPage[]): boolean {
  return pages.some((page) => page.modules.includes('personal'));
}

export function presetPage(
  preset: Exclude<KioskPresetId, 'custom'>,
  options: { id?: string } = {},
): KioskPage {
  const definition = KIOSK_PRESETS.find((item) => item.id === preset) ?? KIOSK_PRESETS[0];
  return {
    id: options.id ?? preset,
    name: definition.name,
    preset: definition.id,
    enabled: definition.enabled,
    layout: definition.layout,
    modules: [...definition.modules],
    options: {},
    visibleOnDisplays: [],
    dwellSeconds: definition.dwellSeconds,
    transition: null,
    requiresUnlock: definition.requiresUnlock,
    manualOnly: false,
    requiredAccess: 'any',
    skipWhenEmpty: definition.skipWhenEmpty,
    schedule: null,
    textScale: null,
    strongText: null,
    moduleTextScales: [],
  };
}

/**
 * The starting page set. Kiosk Studio is the kiosk: there is no other setup, so
 * it is always on. Home is the family overview: everyone's chores and the
 * full calendar side by side.
 */
export function defaultKioskStudio(): KioskStudio {
  const pages = KIOSK_PRESETS.map((preset) => presetPage(preset.id));
  return {
    version: KIOSK_STUDIO_VERSION,
    enabled: true,
    navigation: 'hybrid',
    idlePauseSeconds: 45,
    homePageId: 'overview',
    pages,
    textScale: 100,
    strongText: false,
    displays: [],
    profiles: [],
  };
}

/** Apply a named display's independent page set over the household defaults. */
export function kioskStudioForDisplay(studio: KioskStudio, displayId: string | null | undefined): KioskStudio {
  const display = displayId ? studio.displays.find((item) => item.id === displayId) : null;
  if (!display) return studio;
  return {
    ...studio,
    navigation: display.navigation,
    idlePauseSeconds: display.idlePauseSeconds,
    homePageId: display.homePageId,
    pages: display.pages,
    textScale: normalizeKioskTextScale(display.textScale, normalizeKioskTextScale(studio.textScale)),
    strongText: display.strongText ?? studio.strongText ?? false,
  };
}

/** The saved page set for one profile, or null when it uses the household pages. */
export function profilePageSet(studio: KioskStudio, profileId: string | null | undefined): KioskProfilePages | null {
  if (!profileId) return null;
  return studio.profiles.find((entry) => entry.profileId === profileId) ?? null;
}

/**
 * Apply a profile's own page set over whatever the screen would show. A
 * signed-in profile outranks a room display: the person is in front of the TV.
 */
export function kioskStudioForProfile(studio: KioskStudio, profileId: string | null | undefined): KioskStudio {
  const profile = profilePageSet(studio, profileId);
  if (!profile) return studio;
  return {
    ...studio,
    navigation: profile.navigation,
    idlePauseSeconds: profile.idlePauseSeconds,
    homePageId: profile.homePageId,
    pages: profile.pages,
  };
}

/**
 * The pages a person sees after signing in on a screen.
 *
 * A profile with saved pages shows them. A profile without saved pages keeps
 * the household pages and gains My day as Home, so every person who signs in
 * gets the Kiosk Studio display rather than a separate fixed screen.
 */
export function kioskStudioForSignedInProfile(
  studio: KioskStudio,
  profileId: string | null | undefined,
): KioskStudio {
  if (!profileId) return studio;
  if (profilePageSet(studio, profileId)) return kioskStudioForProfile(studio, profileId);
  const set = newProfilePageSet(studio, profileId);
  return {
    ...studio,
    navigation: set.navigation,
    idlePauseSeconds: set.idlePauseSeconds,
    homePageId: set.homePageId,
    pages: set.pages,
  };
}

/** Whether this profile may change its own pages. */
export function profileCanEditOwn(studio: KioskStudio, profileId: string | null | undefined): boolean {
  return profilePageSet(studio, profileId)?.selfEditable === true;
}

function clonePages(pages: KioskPage[]): KioskPage[] {
  return pages.map((page) => ({
    ...page,
    modules: [...page.modules],
    options: page.options?.calendar ? { calendar: { ...page.options.calendar } } : {},
    visibleOnDisplays: [...(page.visibleOnDisplays ?? [])],
    schedule: page.schedule ? { ...page.schedule, days: [...page.schedule.days] } : null,
    moduleTextScales: [...(page.moduleTextScales ?? [])],
  }));
}

export function calendarViewForPage(page?: Pick<KioskPage, 'options'> | null): KioskCalendarView {
  const view = page?.options?.calendar?.view;
  return (KIOSK_CALENDAR_VIEWS as readonly string[]).includes(String(view))
    ? (view as KioskCalendarView)
    : 'month';
}

/**
 * Internal key for the household default screens (no display key). A page may
 * be visible there and on selected named displays at the same time.
 */
export const HOUSEHOLD_DEFAULT_DISPLAY = 'default';

/**
 * Keep only real display keys (plus the household default marker) and fold
 * "every screen" back to the empty list. Stale or duplicate ids are dropped;
 * a stale-only list falls back to every screen instead of hiding the page.
 */
export function canonicalDisplayVisibility(
  visible: readonly string[],
  displayIds: readonly string[],
): string[] {
  const allowed = new Set<string>([HOUSEHOLD_DEFAULT_DISPLAY, ...displayIds]);
  const next = [...new Set(visible.filter((id) => allowed.has(id)))];
  if (!next.length) return [];
  if (next.includes(HOUSEHOLD_DEFAULT_DISPLAY) && displayIds.every((id) => next.includes(id))) return [];
  return next;
}

/** Effective selected screens for the Page Manager checkboxes. */
export function pageDisplaySelection(
  visible: readonly string[],
  displayIds: readonly string[],
): string[] {
  const canonical = canonicalDisplayVisibility(visible, displayIds);
  return canonical.length ? canonical : [HOUSEHOLD_DEFAULT_DISPLAY, ...displayIds];
}

/** Toggle one screen, keeping at least one screen visible. */
export function togglePageDisplayVisibility(
  visible: readonly string[],
  displayIds: readonly string[],
  target: string,
  checked: boolean,
): string[] {
  const selected = pageDisplaySelection(visible, displayIds);
  if (checked) {
    if (selected.includes(target)) return canonicalDisplayVisibility(visible, displayIds);
    return canonicalDisplayVisibility([...selected, target], displayIds);
  }
  if (selected.length <= 1) return canonicalDisplayVisibility(visible, displayIds);
  return canonicalDisplayVisibility(selected.filter((id) => id !== target), displayIds);
}

/** Prune display visibility after a display is removed or a studio is repaired. */
export function pruneDisplayVisibility(studio: KioskStudio): void {
  const displayIds = studio.displays.map((display) => display.id);
  const prunePages = (pages: KioskPage[], homePageId: string) => {
    for (const page of pages) {
      page.visibleOnDisplays = page.id === homePageId
        ? []
        : canonicalDisplayVisibility(page.visibleOnDisplays, displayIds);
    }
  };
  prunePages(studio.pages, studio.homePageId);
  for (const display of studio.displays) prunePages(display.pages, display.homePageId);
  for (const profile of studio.profiles) prunePages(profile.pages, profile.homePageId);
}

export function pageVisibleOnDisplay(
  page: Pick<KioskPage, 'visibleOnDisplays'>,
  displayId: string | null | undefined,
): boolean {
  if (page.visibleOnDisplays.length === 0) return true;
  return page.visibleOnDisplays.includes(displayId ?? HOUSEHOLD_DEFAULT_DISPLAY);
}

/**
 * A new profile starts from the household pages plus its own My day page,
 * which becomes Home: the person in front of the screen always opens on their
 * own chores, points and dates. Self-edit is set by role.
 */
export function newProfilePageSet(
  studio: KioskStudio,
  profileId: string,
  role?: string,
): KioskProfilePages {
  const pages = clonePages(studio.pages);
  let homePageId = studio.homePageId;
  if (!usesPersonalPage(pages)) {
    const page = personalPage(uniquePageId('my-day', pages.map((item) => item.id)));
    pages.unshift(page);
    homePageId = page.id;
  }
  return {
    profileId,
    selfEditable: role ? KIOSK_SELF_EDIT_ROLES.includes(role) : false,
    navigation: studio.navigation,
    idlePauseSeconds: studio.idlePauseSeconds,
    homePageId,
    pages: pages.slice(0, 12),
  };
}

/** The pages a profile gets back after Reset: every preset, My day first. */
export function suggestedProfilePages(): KioskPage[] {
  return [personalPage(), ...KIOSK_PRESETS.map((preset) => presetPage(preset.id))];
}

/** Replace one profile's page set, keeping its self-edit choice. */
export function withProfilePageSet(
  studio: KioskStudio,
  set: Omit<KioskProfilePages, 'selfEditable'> & { selfEditable?: boolean },
): KioskStudio {
  const existing = profilePageSet(studio, set.profileId);
  const entry: KioskProfilePages = {
    profileId: set.profileId,
    selfEditable: set.selfEditable ?? existing?.selfEditable ?? false,
    navigation: set.navigation,
    idlePauseSeconds: set.idlePauseSeconds,
    homePageId: set.homePageId,
    pages: clonePages(set.pages),
  };
  return {
    ...studio,
    profiles: [...studio.profiles.filter((item) => item.profileId !== entry.profileId), entry],
  };
}

/* ------------------------------ normalization ---------------------------- */

function clampDwell(value: unknown): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : 30;
  return Math.min(600, Math.max(10, numeric));
}

function migrateLegacyOverview(page: KioskPage): KioskPage {
  // The old Home was the two-panel household overview. Move only that exact
  // untouched page to the new family Home; a page someone edited stays as-is.
  if (page.id === 'overview' && page.preset === 'overview' && page.name === 'Household overview'
    && page.layout === 'two-columns' && page.modules.length === 2
    && page.modules[0] === 'appointments' && page.modules[1] === 'chores') {
    return { ...page, name: 'Family overview', modules: ['chores', 'calendar'] };
  }
  return page;
}

function normalizePage(raw: unknown, fallback: KioskPage): KioskPage {
  if (!raw || typeof raw !== 'object') return fallback;
  const item = raw as Record<string, unknown>;
  const layout = (KIOSK_LAYOUT_IDS as readonly string[]).includes(String(item.layout))
    ? (item.layout as KioskLayoutId)
    : fallback.layout;
  const slots = layoutSlots(layout);
  const modules = Array.isArray(item.modules) ? item.modules : fallback.modules;
  const seen = new Set<string>();
  const normalizedModules: (KioskModuleId | null)[] = slots.map((slot, index) => {
    const value = modules[index];
    if (typeof value !== 'string') return null;
    if (!(KIOSK_MODULE_IDS as readonly string[]).includes(value)) return null;
    const moduleId = value as KioskModuleId;
    if (seen.has(moduleId) || !moduleFits(moduleId, slot)) return null;
    seen.add(moduleId);
    return moduleId;
  });
  const schedule = item.schedule && typeof item.schedule === 'object'
    ? (() => {
        const candidate = item.schedule as Record<string, unknown>;
        const days = Array.isArray(candidate.days)
          ? candidate.days.filter((day): day is number => Number.isInteger(day) && (day as number) >= 0 && (day as number) <= 6)
          : [];
        const start = typeof candidate.start === 'string' && timePattern.test(candidate.start) ? candidate.start : null;
        const end = typeof candidate.end === 'string' && timePattern.test(candidate.end) ? candidate.end : null;
        if (start === null || end === null) return null;
        return { days: [...new Set(days)], start, end };
      })()
    : null;
  const transition = item.transition === 'slide' || item.transition === 'fade' || item.transition === 'none'
    ? item.transition
    : null;
  const rawOptions = item.options && typeof item.options === 'object'
    ? item.options as Record<string, unknown>
    : {};
  const rawCalendar = rawOptions.calendar && typeof rawOptions.calendar === 'object'
    ? rawOptions.calendar as Record<string, unknown>
    : null;
  const options: KioskPageOptions = rawCalendar && (KIOSK_CALENDAR_VIEWS as readonly string[]).includes(String(rawCalendar.view))
    ? { calendar: { view: rawCalendar.view as KioskCalendarView } }
    : {};
  const visibleOnDisplays = Array.isArray(item.visibleOnDisplays)
    ? [...new Set(item.visibleOnDisplays.filter((id): id is string =>
      typeof id === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(id)))].slice(0, 9)
    : [];
  const rawModuleScales = Array.isArray(item.moduleTextScales) ? item.moduleTextScales : [];
  const moduleTextScales = slots.map((_, index) =>
    isKioskTextScale(rawModuleScales[index]) ? rawModuleScales[index] as number : null);
  return migrateLegacyOverview({
    id: typeof item.id === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(item.id) ? item.id : fallback.id,
    name: typeof item.name === 'string' && item.name.trim() ? item.name.trim().slice(0, 40) : fallback.name,
    preset: typeof item.preset === 'string' && (KIOSK_PRESET_IDS as readonly string[]).includes(item.preset)
      ? (item.preset as KioskPresetId)
      : fallback.preset,
    enabled: typeof item.enabled === 'boolean' ? item.enabled : fallback.enabled,
    layout,
    modules: normalizedModules,
    options,
    visibleOnDisplays,
    dwellSeconds: clampDwell(item.dwellSeconds),
    transition,
    requiresUnlock: typeof item.requiresUnlock === 'boolean' ? item.requiresUnlock : fallback.requiresUnlock,
    manualOnly: typeof item.manualOnly === 'boolean' ? item.manualOnly : false,
    requiredAccess: (KIOSK_PAGE_ACCESS as readonly string[]).includes(String(item.requiredAccess))
      ? (item.requiredAccess as KioskPageAccess)
      : 'any',
    skipWhenEmpty: typeof item.skipWhenEmpty === 'boolean' ? item.skipWhenEmpty : fallback.skipWhenEmpty,
    schedule,
    textScale: isKioskTextScale(item.textScale) ? item.textScale : null,
    strongText: typeof item.strongText === 'boolean' ? item.strongText : null,
    moduleTextScales,
  });
}

/**
 * Repair a stored studio without ever throwing: unknown values fall back to the
 * suggested profile. Used by both settings readers and the kiosk itself, so a
 * hand-edited settings row cannot blank the wall display.
 */
export function normalizeKioskStudio(raw: unknown): KioskStudio {
  const fallback = defaultKioskStudio();
  if (!raw || typeof raw !== 'object') {
    return fallback;
  }
  const item = raw as Record<string, unknown>;
  const pagesRaw = Array.isArray(item.pages) ? item.pages : [];
  const pages: KioskPage[] = [];
  for (const [index, entry] of pagesRaw.slice(0, 12).entries()) {
    const fallbackPage = fallback.pages[index] ?? presetPage('overview', { id: `page-${index + 1}` });
    const page = normalizePage(entry, fallbackPage);
    if (pages.some((existing) => existing.id === page.id)) {
      page.id = uniquePageId(page.preset === 'custom' ? page.id : `${page.preset}`, pages.map((p) => p.id));
    }
    pages.push(page);
  }
  if (!pages.length) pages.push(...fallback.pages);
  let homePageId = typeof item.homePageId === 'string' ? item.homePageId : 'overview';
  let home = pages.find((page) => page.id === homePageId);
  if (!home) {
    home = pages[0];
    homePageId = home.id;
  }
  if (!home.enabled) home.enabled = true;
  // Home is the crash-safe fallback: never let a stored restriction hide it.
  home.requiresUnlock = false;
  home.requiredAccess = 'any';
  home.manualOnly = false;
  home.visibleOnDisplays = [];
  const navigation = item.navigation === 'manual' || item.navigation === 'automatic' || item.navigation === 'hybrid'
    ? item.navigation
    : 'hybrid';
  const textScale = normalizeKioskTextScale(item.textScale, 100);
  const strongText = typeof item.strongText === 'boolean' ? item.strongText : false;
  const displays: KioskDisplay[] = [];
  if (Array.isArray(item.displays)) {
    for (const rawDisplay of item.displays.slice(0, 8)) {
      if (!rawDisplay || typeof rawDisplay !== 'object') continue;
      const candidate = rawDisplay as Record<string, unknown>;
      const id = typeof candidate.id === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(candidate.id)
        ? candidate.id
        : uniquePageId('display', displays.map((entry) => entry.id));
      if (displays.some((entry) => entry.id === id)) continue;
      const displayPagesRaw = Array.isArray(candidate.pages) ? candidate.pages : [];
      const displayPages: KioskPage[] = [];
      for (const [index, entry] of displayPagesRaw.slice(0, 12).entries()) {
        const fallbackPage = pages[index] ?? fallback.pages[index] ?? presetPage('overview');
        const page = normalizePage(entry, fallbackPage);
        if (displayPages.some((existing) => existing.id === page.id)) {
          page.id = uniquePageId(page.preset, displayPages.map((p) => p.id));
        }
        displayPages.push(page);
      }
      if (!displayPages.length) displayPages.push(...clonePages(pages));
      let displayHome = typeof candidate.homePageId === 'string' ? candidate.homePageId : 'overview';
      if (!displayPages.some((page) => page.id === displayHome)) displayHome = displayPages[0].id;
      const displayHomePage = displayPages.find((page) => page.id === displayHome)!;
      displayHomePage.enabled = true;
      displayHomePage.manualOnly = false;
      displayHomePage.visibleOnDisplays = [];
      displays.push({
        id,
        name: typeof candidate.name === 'string' && candidate.name.trim()
          ? candidate.name.trim().slice(0, 40)
          : `Display ${displays.length + 1}`,
        navigation: candidate.navigation === 'manual' || candidate.navigation === 'automatic' || candidate.navigation === 'hybrid'
          ? candidate.navigation
          : navigation,
        idlePauseSeconds: typeof candidate.idlePauseSeconds === 'number' && Number.isFinite(candidate.idlePauseSeconds)
          ? Math.min(600, Math.max(10, Math.round(candidate.idlePauseSeconds)))
          : 45,
        homePageId: displayHome,
        pages: displayPages,
        textScale: normalizeKioskTextScale(candidate.textScale, textScale),
        strongText: typeof candidate.strongText === 'boolean' ? candidate.strongText : strongText,
      });
    }
  }
  const profiles: KioskProfilePages[] = [];
  if (Array.isArray(item.profiles)) {
    for (const rawProfile of item.profiles.slice(0, 20)) {
      if (!rawProfile || typeof rawProfile !== 'object') continue;
      const candidate = rawProfile as Record<string, unknown>;
      const profileId = typeof candidate.profileId === 'string' && candidate.profileId.trim()
        ? candidate.profileId.trim().slice(0, 64)
        : '';
      if (!profileId) continue;
      if (profiles.some((entry) => entry.profileId === profileId)) continue;
      const profilePagesRaw = Array.isArray(candidate.pages) ? candidate.pages : [];
      const profilePages: KioskPage[] = [];
      for (const [index, entry] of profilePagesRaw.slice(0, 12).entries()) {
        const fallbackPage = pages[index] ?? fallback.pages[index] ?? presetPage('overview');
        const page = normalizePage(entry, fallbackPage);
        if (profilePages.some((existing) => existing.id === page.id)) {
          page.id = uniquePageId(page.preset, profilePages.map((p) => p.id));
        }
        profilePages.push(page);
      }
      if (!profilePages.length) profilePages.push(...clonePages(pages));
      let profileHome = typeof candidate.homePageId === 'string' ? candidate.homePageId : homePageId;
      if (!profilePages.some((page) => page.id === profileHome)) profileHome = profilePages[0].id;
      const profileHomePage = profilePages.find((page) => page.id === profileHome)!;
      profileHomePage.enabled = true;
      profileHomePage.manualOnly = false;
      profileHomePage.requiresUnlock = false;
      profileHomePage.requiredAccess = 'any';
      profileHomePage.visibleOnDisplays = [];
      profiles.push({
        profileId,
        selfEditable: candidate.selfEditable === true,
        navigation: candidate.navigation === 'manual' || candidate.navigation === 'automatic' || candidate.navigation === 'hybrid'
          ? candidate.navigation
          : navigation,
        idlePauseSeconds: typeof candidate.idlePauseSeconds === 'number' && Number.isFinite(candidate.idlePauseSeconds)
          ? Math.min(600, Math.max(10, Math.round(candidate.idlePauseSeconds)))
          : 45,
        homePageId: profileHome,
        pages: profilePages,
      });
    }
  }
  const studio: KioskStudio = {
    version: KIOSK_STUDIO_VERSION,
    // Studio is the kiosk, so a studio saved while the old switch was off still
    // runs its pages. The stored flag is ignored.
    enabled: true,
    navigation,
    idlePauseSeconds: typeof item.idlePauseSeconds === 'number' && Number.isFinite(item.idlePauseSeconds)
      ? Math.min(600, Math.max(10, Math.round(item.idlePauseSeconds)))
      : 45,
    homePageId,
    pages,
    textScale,
    strongText,
    displays,
    profiles,
  };
  pruneDisplayVisibility(studio);
  return studio;
}

export function uniquePageId(base: string, existing: string[]): string {
  const clean = base.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36) || 'page';
  if (!existing.includes(clean)) return clean;
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${clean.slice(0, 36)}-${suffix}`;
    if (!existing.includes(candidate)) return candidate;
  }
  return `${clean.slice(0, 30)}-${Date.now().toString(36)}`;
}

/* --------------------------- scheduling & rotation ----------------------- */

export function zonedMinuteOfDay(date: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? 0);
  return hour * 60 + minute;
}

export function zonedWeekday(date: Date, timezone: string): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short' }).format(date);
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(name);
}

function timeToMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return (hours || 0) * 60 + (minutes || 0);
}

export function scheduleAllows(schedule: KioskSchedule | null, date: Date, timezone: string): boolean {
  if (!schedule) return true;
  if (schedule.days.length && !schedule.days.includes(zonedWeekday(date, timezone))) return false;
  if (schedule.start === null || schedule.end === null) return true;
  const start = timeToMinutes(schedule.start);
  const end = timeToMinutes(schedule.end);
  const now = zonedMinuteOfDay(date, timezone);
  if (start === end) return true;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

export interface KioskPageContext {
  date: Date;
  timezone: string;
  /** Server says amounts are withheld (shared TV / kiosk without permission). */
  financeLocked: boolean;
  rewardsEnabled: boolean;
  /** Optional emptiness test for pages that opted into skipWhenEmpty. */
  isEmpty?: (page: KioskPage) => boolean;
  /** Page-level permission check. */
  allowed?: (page: KioskPage) => boolean;
  /** Explicit named display key; pages limited to other displays stay out. */
  displayId?: string | null;
}

/** The one page-level permission rule used by browsing, rotation and preview. */
export function pageAccessAllowed(
  page: Pick<KioskPage, 'requiredAccess'>,
  permissions?: Record<string, boolean | undefined>,
): boolean {
  return page.requiredAccess === 'any' || Boolean(permissions?.[page.requiredAccess]);
}

/** Only a household manager may open the Page Manager's preview bypass. */
export function previewAccessAllowed(
  permissions?: Record<string, boolean | undefined>,
): boolean {
  return Boolean(permissions?.manage_household);
}

/**
 * Which page a preview request may open. A preview may show a disabled or
 * ineligible page without changing the unattended playlist, but it never
 * bypasses the page's access rule and it does nothing without a manager.
 */
export function previewPageFor(
  studio: KioskStudio,
  pageId: string,
  permissions: Record<string, boolean | undefined> | undefined,
  preview: boolean,
): KioskPage | null {
  if (!preview || !previewAccessAllowed(permissions)) return null;
  return studio.pages.find((page) => page.id === pageId && pageAccessAllowed(page, permissions)) ?? null;
}

/**
 * Enabled, scheduled, authorized and non-empty pages in display order. When
 * nothing is eligible, Home is returned if its own schedule and access allow.
 */
export function eligiblePages(studio: KioskStudio, context: KioskPageContext): KioskPage[] {
  const pages = studio.pages.filter((page) => {
    if (!page.enabled) return false;
    if (!pageVisibleOnDisplay(page, context.displayId)) return false;
    if (!scheduleAllows(page.schedule, context.date, context.timezone)) return false;
    if (page.requiresUnlock && context.financeLocked) return false;
    if (context.allowed && !context.allowed(page)) return false;
    if (page.skipWhenEmpty && context.isEmpty?.(page)) return false;
    return true;
  });
  if (pages.length) return pages;
  const home = studio.pages.find((page) => page.id === studio.homePageId);
  if (!home) return [];
  // Home is the safe fallback, but policy still wins: a schedule that turns
  // the wall off, or a profile that cannot see Home, gets no page rather than
  // a bypass.
  if (!pageVisibleOnDisplay(home, context.displayId)) return [];
  if (!scheduleAllows(home.schedule, context.date, context.timezone)) return [];
  if (context.allowed && !context.allowed(home)) return [];
  if (home.requiresUnlock && context.financeLocked) return [];
  return [home];
}

export function rotationPages(pages: KioskPage[]): KioskPage[] {
  return pages.filter((page) => !page.manualOnly);
}

export function nextPageId(pages: KioskPage[], currentId: string, direction: 1 | -1): string {
  if (!pages.length) return currentId;
  const index = pages.findIndex((page) => page.id === currentId);
  if (index < 0) return pages[0].id;
  return pages[(index + direction + pages.length) % pages.length].id;
}

export function nominalRotationSeconds(pages: KioskPage[]): number {
  return pages.reduce((total, page) => total + page.dwellSeconds, 0);
}

export function pageTransition(page: KioskPage, decision: 'slide' | 'fade' | 'none', reducedMotion: boolean): 'slide' | 'fade' | 'none' {
  if (reducedMotion) return 'none';
  return page.transition ?? decision;
}

/** Human label for the rotation summary in the manager and kiosk footer. */
export function formatDuration(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
}
