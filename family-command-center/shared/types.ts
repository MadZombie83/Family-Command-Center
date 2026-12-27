/**
 * Shared domain types. These are the contract between the household server,
 * the browser/PWA client and the Tizen TV client.
 */

export type Role = 'admin' | 'parent' | 'child' | 'guest';

export const ROLES: Role[] = ['admin', 'parent', 'child', 'guest'];

export type PermissionKey =
  | 'create_events'
  | 'edit_other_events'
  | 'assign_chores'
  | 'edit_chores'
  | 'approve_chores'
  | 'manage_rewards'
  | 'manage_rewards'
  | 'edit_groceries'
  | 'view_recipes'
  | 'edit_recipes'
  | 'import_recipes'
  | 'view_finances'
  | 'edit_finances'
  | 'connect_calendars'
  | 'manage_profiles'
  | 'manage_household'
  | 'invite_guests'
  | 'send_messages'
  | 'manage_alert_locations';

export interface Profile {
  id: string;
  displayName: string;
  role: Role;
  color: string;
  avatar: string;
  email: string | null;
  active: boolean;
  sortOrder: number;
  hasPin: boolean;
  hasPassword: boolean;
  permissions: Partial<Record<PermissionKey, boolean>>;
  notificationPrefs: Record<string, boolean>;
  tvCalendarSources?: string[];
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface Household {
  id: string;
  name: string;
  timezone: string;
  createdAt: string;
  settings: HouseholdSettings;
  rev: number;
}

export interface HouseholdSettings {
  weather?: import('./display-visuals.js').WeatherSettings;
  displayEffects?: import('./display-visuals.js').EffectSettings;
  /** Default notification lead times, in minutes. */
  reminderLeadMinutes: number[];
  /** Quiet hours suppress non-critical notifications: "21:00" – "07:00". */
  quietHours: { start: string; end: string; enabled: boolean };
  /** Automatic server-side database backup schedule and retention. */
  backupSchedule: import('./backup.js').BackupSchedule;
  /** Require a parent PIN to reveal financial data on shared screens (TV). */
  tvFinancePrivacy: boolean;
  /** Keep TV sessions view-only; household changes belong on a phone or computer. */
  tvReadOnly: boolean;
  /** The kiosk pages. Kiosk Studio is the kiosk, so this is always present. */
  kioskStudio?: import('./kiosk-studio.js').KioskStudio;
  /** Household module activation and navigation order. */
  modules?: import('./modules.js').ModuleState;
  /** Separate per-profile and per-display module visibility. */
  moduleVisibility?: import('./modules.js').ModuleVisibility;
  /**
   * Revision of the saved kiosk pages.
   *
   * A save sends the revision it started from. If another screen saved first,
   * the server refuses the stale save instead of dropping the other change.
   */
  kioskStudioRev?: number;
  displayAppearance?: import('./display.js').DisplayAppearance;
  /**
   * Whether TVs and kiosks show the look saved in Settings → Display.
   *
   * On (the default), one saved look covers every connected display. Off, each
   * television and kiosk keeps the look saved on that screen.
   */
  displayAppearanceShared: boolean;
  /**
   * Whether phones and computers also follow the household look.
   *
   * Off (the default), phones and computers keep their own private look. On,
   * every signed-in device follows displayAppearance; each browser keeps its
   * private look saved for when this is turned off again.
   */
  displayAppearanceSharedAll: boolean;
  kioskDisplayProtection: boolean;
  /** How often the kiosk moves its panels: 2, 5 or 10 minutes. */
  kioskRotationMinutes: 2 | 5 | 10;
  kioskTransition: 'slide' | 'fade' | 'none';
  kioskPixelShift: boolean;
  kioskDimEnabled: boolean;
  kioskDimStart: string;
  kioskDimEnd: string;
  kioskScreenOffEnabled: boolean;
  kioskScreenOffStart: string;
  kioskScreenOffEnd: string;
  /** Show chore points/rewards. */
  rewardsEnabled: boolean;
  /** Default chore approval requirement for new chores. */
  requireChoreApproval: boolean;
  weekStartsOn: 0 | 1;
  /** 24h clock in day/agenda views. */
  use24Hour: boolean;
  /** Categories available for events, with colors. */
  eventCategories: { id: string; label: string; color: string }[];
  /** Bills categories. */
  billCategories: string[];
  theme: 'midnight' | 'aurora';
  serverName: string;
}

export type EventCategory = string;

export interface FamilyEvent {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  /** UTC ISO timestamps. */
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  category: string;
  createdBy: string;
  participantIds: string[];
  recurrence: RecurrenceRule | null;
  /** Series identifier shared by recurring occurrences (equals id for series root). */
  seriesId: string;
  status: 'confirmed' | 'tentative' | 'cancelled';
  createdAt: string;
  updatedAt: string;
  version: number;
  /** External invitee emails for cross-household invitations. */
  invitees: { email: string; name?: string; rsvp: RsvpStatus }[];
  reminders: number[];
  tripId: string | null;
}

export type RsvpStatus = 'pending' | 'accepted' | 'declined' | 'tentative';

export interface EventInvite {
  id: string;
  eventId: string;
  /** The single occurrence invited, or null for a one-off event. */
  occurrenceDate: string | null;
  guestName: string | null;
  rsvp: RsvpStatus;
  note: string | null;
  createdAt: string;
  respondedAt: string | null;
  expiresAt: string;
  lastViewedAt: string | null;
}

/** What a guest sees behind a link: one event, no household data. */
export interface InviteView {
  invite: { guestName: string | null; rsvp: RsvpStatus; note: string | null; respondedAt: string | null };
  event: {
    title: string;
    startsAt: string;
    endsAt: string;
    allDay: boolean;
    location: string | null;
    description: string | null;
    category: string;
    recurring: boolean;
    hostName: string;
  };
  household: { name: string };
  timezone: string;
  expiresAt: string;
}

export interface CalendarFeed {
  id: string;
  name: string;
  url: string;
  color: string;
  enabled: boolean;
  lastSyncAt: string | null;
  lastStatus: 'ok' | 'error' | null;
  lastError: string | null;
  eventCount: number;
  createdAt: string;
  updatedAt: string;
}

export type CalendarProvider = 'google' | 'microsoft' | 'caldav';

/** A write-capable connection to a calendar the household account can edit. */
export interface CalendarConnection {
  id: string;
  provider: CalendarProvider;
  name: string;
  accountLabel: string | null;
  calendarId: string;
  calendarName: string | null;
  color: string;
  enabled: boolean;
  accessRole: string | null;
  writable: boolean;
  lastSyncAt: string | null;
  lastStatus: 'ok' | 'error' | null;
  lastError: string | null;
  eventCount: number;
  /** Oldest and newest cached event starts, or null before the first sync. */
  firstEventAt: string | null;
  lastEventAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A calendar the connected account can write to, used by the calendar picker. */
export interface CalendarOption {
  id: string;
  name: string;
  primary: boolean;
  color: string | null;
  accessRole: string | null;
  writable: boolean;
}

/** An occurrence of an event that came from a subscribed, read-only calendar. */
export interface ImportedOccurrence {
  uid: string;
  feedId: string;
  feedName: string;
  feedColor: string;
  title: string;
  description: string | null;
  location: string | null;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  occurrenceDate: string;
  /** Present only for a write-capable provider connection. */
  externalId?: string;
  writable?: boolean;
}

export type RecurrenceFreq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';

export interface RecurrenceRule {
  freq: RecurrenceFreq;
  interval: number;
  byweekday?: number[]; // 0 = Sunday
  until?: string | null; // YYYY-MM-DD (household local)
  count?: number | null;
}

export interface EventOccurrence extends FamilyEvent {
  occurrenceId: string;
  occurrenceDate: string; // YYYY-MM-DD local
  isRecurring: boolean;
  overridden?: boolean;
}

export type AssignmentStatus =
  | 'todo'
  | 'in_progress'
  | 'awaiting_approval'
  | 'done'
  | 'rejected'
  | 'skipped';

export interface Chore {
  id: string;
  title: string;
  description: string | null;
  category: string;
  points: number;
  requireApproval: boolean;
  recurrence: ChoreRecurrence;
  rotationEnabled: boolean;
  rotationMemberIds: string[];
  rotationIndex: number;
  active: boolean;
  subtasks: { id: string; title: string }[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface ChoreRecurrence {
  freq: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'ONCE';
  interval: number;
  byweekday?: number[];
  /** Household-local time of day the chore is due. */
  dueTime: string;
  /** For ONE-OFF chores: the local date. */
  date?: string;
}

export interface ChoreAssignment {
  id: string;
  choreId: string;
  profileId: string;
  dueAt: string; // UTC ISO
  occurrenceKey: string;
  status: AssignmentStatus;
  completedAt: string | null;
  completedBy: string | null;
  approvedAt: string | null;
  approvedBy: string | null;
  rejectionReason: string | null;
  note: string | null;
  points: number;
  tripTaskId: string | null;
  createdAt: string;
  version: number;
  /** Present on joined reads (dashboard, chore lists) for convenience. */
  choreTitle?: string;
  choreCategory?: string;
  requireApproval?: boolean;
}

export interface GroceryList {
  id: string;
  name: string;
  store: string | null;
  kind: 'shopping' | 'meal';
  isDefault: boolean;
  sortOrder: number;
  createdAt: string;
}

export interface GroceryItem {
  id: string;
  listId: string;
  name: string;
  category: string;
  quantity: string | null; // "2", "1 bunch" free-text quantity
  unit: string | null;
  note: string | null;
  done: boolean;
  doneBy: string | null;
  doneAt: string | null;
  addedBy: string;
  estPriceCents: number | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface InventoryItem {
  id: string;
  name: string;
  quantity: string | null;
  unit: string | null;
  location: string | null;
  lowStock: boolean;
  note: string | null;
  updatedAt: string;
}

export interface MealPlanEntry {
  id: string;
  planId: string;
  date: string; // YYYY-MM-DD
  mealType: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  title: string;
  notes: string | null;
  assignedTo: string | null;
  ingredients: string[];
  version: number;
  hasRecipe: boolean;
  recipeId: string | null;
  servings: number | null;
}

export type BillRecurrence = 'MONTHLY' | 'QUARTERLY' | 'ANNUAL' | 'WEEKLY' | 'ONCE';

export interface Bill {
  id: string;
  name: string;
  provider: string | null;
  amountCents: number;
  category: string;
  recurrence: BillRecurrence;
  /** First due date, YYYY-MM-DD local. */
  dueDate: string;
  autopay: boolean;
  notes: string | null;
  active: boolean;
  icon: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export type PaymentStatus = 'scheduled' | 'confirmed' | 'skipped';

export interface BillPayment {
  id: string;
  billId: string;
  periodKey: string; // YYYY-MM-DD of the occurrence
  amountCents: number;
  status: PaymentStatus;
  paidAt: string | null;
  paidBy: string | null;
  method: string | null;
  note: string | null;
  version: number;
}

export interface BillOccurrence {
  bill: Bill;
  dueDate: string; // YYYY-MM-DD local
  periodKey: string;
  payment: BillPayment | null;
  daysUntilDue: number;
  overdue: boolean;
}

export interface Budget {
  id: string;
  category: string;
  monthlyLimitCents: number;
}

export interface Trip {
  id: string;
  title: string;
  destination: string;
  startDate: string;
  endDate: string;
  notes: string | null;
  budgetCents: number;
  cover: string | null;
  participantIds: string[];
  status: 'planning' | 'confirmed' | 'completed' | 'cancelled';
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface TripItineraryItem {
  id: string;
  tripId: string;
  date: string;
  time: string | null;
  title: string;
  notes: string | null;
  isReservation: boolean;
  confirmation: string | null;
  costCents: number;
  budgetCategory: string;
  version: number;
}

export interface TripPackingItem {
  id: string;
  tripId: string;
  name: string;
  category: string;
  quantity: string | null;
  needToBuy: boolean;
  assignedTo: string | null;
  packed: boolean;
  notes: string | null;
  groceryItemId: string | null;
  choreAssignmentId: string | null;
  version: number;
}

export interface TripTask {
  id: string;
  tripId: string;
  title: string;
  assignedTo: string | null;
  done: boolean;
  version: number;
}

export interface AppNotification {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  profileId: string | null;
  link: string | null;
  createdAt: string;
  readAt: string | null;
}

export interface DashboardData {
  now: string;
  today: string;
  appointments: EventOccurrence[];
  upcoming: EventOccurrence[];
  choresByProfile: {
    profileId: string;
    name: string;
    avatar: string;
    color: string;
    total: number;
    done: number;
    items: ChoreAssignment[];
  }[];
  choresDueToday: number;
  choresDoneToday: number;
  awaitingApproval: number;
  grocery: {
    canView: boolean;
    listId: string | null;
    total: number;
    remaining: number;
    items: GroceryItem[];
    categories: { name: string; items: GroceryItem[] }[];
  };
  bills: {
    canView: boolean;
    locked: boolean;
    count: number;
    items: (BillOccurrence & { label: string })[];
    overdueCount: number;
    monthTotalCents: number;
    budgetRemainingCents: number | null;
  };
  trips: { id: string; title: string; daysUntil: number | null; packed: number; total: number }[];
  streak: { days: number; points: number } | null;
  weather: null;
}

export interface ApiError {
  error: string;
  message: string;
  details?: unknown;
  current?: unknown;
}
