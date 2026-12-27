import type { FastifyInstance } from 'fastify';
import { addDays, endOfMonth, localDate, monthKey, nowIso, startOfMonth, startOfWeek } from '../lib/time.js';
import { requireAuth } from '../auth/guards.js';
import { listProfiles } from '../services/profiles.js';
import { getSettings, updateSettings } from '../services/household.js';
import { commit } from '../http/helpers.js';
import { ApiError } from '../lib/http.js';
import { z } from 'zod';
import {
  kioskNavigationSchema,
  kioskPageSchema,
  kioskStudioSchema,
  normalizeKioskStudio,
  previewAccessAllowed,
  profilePageSet,
  withProfilePageSet,
} from '../../shared/kiosk-studio.js';
import { buildDashboard, financesLockedForDevice, mergedCalendarOccurrences } from '../services/dashboard.js';
import { getMealPlan, listInventory } from '../services/groceries.js';
import { mealSource } from '../services/meal-planning.js';
import { listTrips, tripDetail } from '../services/trips.js';
import { summary } from '../services/bills.js';
import { rewardMembers } from '../services/rewards.js';
import { currentWeather } from '../services/weather.js';
import { awaitingApproval } from '../services/chores.js';
import type { KioskDisplayData, KioskMealEntry, KioskTrip } from '../../shared/kiosk-studio.js';
import { personalDay } from '../services/tv-personal.js';
import type { TvPersonalData } from '../../shared/tv-profiles.js';

/**
 * One request for a whole Kiosk Studio cycle.
 *
 * Reuse over reimplementation: the dashboard builder already applies profile
 * permissions, TV calendar grants and the shared-TV finance lock, and every
 * other service here is the same one its normal route uses. The kiosk never
 * gets a private data path that could drift from the rest of FCC.
 */
const profilePagesSchema = z.object({
  navigation: kioskNavigationSchema,
  idlePauseSeconds: z.number().int().min(10).max(600),
  homePageId: z.string().min(1).max(40),
  pages: z.array(kioskPageSchema).min(1).max(12),
});

export default async function kioskRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/kiosk/studio', async (request, reply) => {
    const ctx = requireAuth(request);
    const tz = ctx.household.timezone;
    const settings = getSettings();
    const profiles = listProfiles();
    const today = localDate(nowIso(), tz);
    // A person signed in on the television sees their own chores and the events
    // they take part in. The household display has no viewer, so it keeps the
    // whole household. An event with no participants stays visible to everyone,
    // the same rule the TV calendar grants use.
    const viewer = ctx.tvViewerMode ? ctx.profile.id : null;
    const visibleEvent = (event: { participantIds?: string[] }) =>
      !viewer || !event.participantIds?.length || event.participantIds.includes(viewer);

    // A kiosk panel scrolls, so it gets every row instead of the compact
    // dashboard's preview caps.
    const full = buildDashboard(ctx, profiles, { fullLists: true });
    const mine = viewer ? full.choresByProfile.filter((group) => group.profileId === viewer) : null;
    const dashboard = mine
      ? {
          ...full,
          appointments: full.appointments.filter(visibleEvent),
          upcoming: full.upcoming.filter(visibleEvent),
          choresByProfile: mine,
          choresDueToday: mine[0]?.total ?? 0,
          choresDoneToday: mine[0]?.done ?? 0,
          awaitingApproval: mine[0]?.items.filter((item) => item.status === 'awaiting_approval').length ?? 0,
        }
      : full;

    // A parent signed in on a TV sees other members' waiting chores here. This
    // is the data behind the kiosk Approve button, so the approval permission
    // has a matching action and a child still sees nobody else's work.
    const approvals = viewer && ctx.permissions.approve_chores
      ? awaitingApproval().filter((item) => item.profileId !== viewer)
      : [];

    const first = startOfMonth(today);
    const last = endOfMonth(first);
    const firstWeekday = new Date(`${first}T12:00:00Z`).getUTCDay();
    const lead = (firstWeekday - settings.weekStartsOn + 7) % 7;
    const daysInMonth = Number(last.slice(8, 10));
    const rows = Math.max(5, Math.ceil((lead + daysInMonth) / 7));
    const gridStart = addDays(first, -lead);
    const gridEnd = addDays(gridStart, rows * 7);
    // One six-week window feeds the month, week and day calendar views. The
    // existing month payload stays month-only for compatibility.
    const gridEvents = mergedCalendarOccurrences(gridStart, gridEnd, tz, ctx).filter(visibleEvent);
    const monthEvents = gridEvents.filter((event) => event.occurrenceDate >= first && event.occurrenceDate <= last);
    const calendar = { from: gridStart, to: addDays(gridEnd, -1), events: gridEvents };

    const weekStart = startOfWeek(today, settings.weekStartsOn);
    const meals = getMealPlan(ctx.household.id, weekStart);
    // Recipe snapshots are cooking details, not meal-plan names. Send them only
    // when the viewer has recipe access; the same service backs preview/review.
    const mealEntries: KioskMealEntry[] = meals.entries.map((entry) => {
      if (!entry.hasRecipe || !ctx.permissions.view_recipes) return entry;
      try {
        const details = mealSource(ctx.household.id, { mealId: entry.id, version: entry.version }, () => {});
        return details.recipe ? { ...entry, recipe: details.recipe } : entry;
      } catch {
        return entry;
      }
    });

    const inventory = listInventory().filter((item) => item.lowStock);

    const locked = financesLockedForDevice(ctx);
    const canViewFinance = ctx.permissions.view_finances && !locked;

    const nextTrip = listTrips()
      .filter((trip) => trip.endDate >= today && trip.status !== 'cancelled' && trip.status !== 'completed')
      .sort((a, b) => a.startDate.localeCompare(b.startDate))[0];
    const detail = nextTrip ? tripDetail(nextTrip.id) : null;
    const trip: KioskTrip | null = detail
      ? {
          trip: canViewFinance ? detail.trip : { ...detail.trip, budgetCents: 0 },
          daysUntil: Math.max(
            0,
            Math.round(
              (Date.parse(`${detail.trip.startDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
            ),
          ),
          // A shared TV with finances locked gets the trip story it needs for
          // packing, not budget figures or reservation confirmation numbers.
          itinerary: canViewFinance
            ? detail.itinerary
            : detail.itinerary.map((item) => ({ ...item, confirmation: null, costCents: 0 })),
          packing: detail.packing,
          tasks: detail.tasks,
          meals: detail.meals,
          stats: {
            total: detail.packingStats.total,
            packed: detail.packingStats.packed,
            needToBuy: detail.packingStats.needToBuy,
            percent: detail.packingStats.percent,
            byCategory: detail.packingStats.byCategory,
          },
        }
      : null;

    const financeSummary = canViewFinance ? summary(monthKey(today), today) : null;

    const rewardsEnabled = settings.rewardsEnabled !== false;
    const canManageRewards =
      (ctx.profile.role === 'admin' || ctx.profile.role === 'parent') && ctx.permissions.manage_rewards;
    const rewards = rewardsEnabled
      ? rewardMembers(ctx.household.id, ctx.tvFamilyMode || canManageRewards ? undefined : ctx.profile.id)
      : [];

    const weather = await currentWeather(settings.weather, tz);

    const payload: KioskDisplayData = {
      dashboard,
      month: { month: monthKey(today), first, last, events: monthEvents },
      calendar,
      meals: { weekStart: meals.weekStart, entries: mealEntries },
      inventory,
      trip,
      rewards,
      weather,
      approvals,
      finance: {
        locked,
        canView: canViewFinance,
        month: monthKey(today),
        dueThisMonthCents: financeSummary?.dueThisMonthCents ?? 0,
        confirmedThisMonthCents: financeSummary?.confirmedThisMonthCents ?? 0,
        totalBudgetCents: financeSummary?.totalBudgetCents ?? 0,
        spentThisMonthCents: financeSummary?.spentThisMonthCents ?? 0,
        budgetRemainingCents: financeSummary?.budgetRemainingCents ?? null,
        budgetPercentUsed: financeSummary?.budgetPercentUsed ?? 0,
        budgetLines: financeSummary?.budgetLines ?? [],
        byCategory: financeSummary?.byCategory ?? {},
        upcomingCount: dashboard.bills.count,
        overdueCount: dashboard.bills.overdueCount,
        autopayUpcoming: financeSummary?.autopayUpcoming ?? 0,
      },
      members: profiles
        .filter((profile) => profile.active && profile.role !== 'guest')
        .map((profile) => ({
          id: profile.id,
          name: profile.displayName,
          color: profile.color,
          avatar: profile.avatar,
        })),
    };

    // Personalized, permission-filtered data: never let a proxy or browser
    // history keep a copy after the session ends.
    reply.header('cache-control', 'private, no-store');
    return payload;
  });

  /**
   * The signed-in profile's own day for the My day page.
   *
   * A kiosk on the household TV has nobody signed in, so it gets a clear 409
   * instead of the device owner's chores. The personal payload is the same one
   * the TV's personal screen shows.
   */
  app.get('/api/kiosk/me', async (request, reply): Promise<TvPersonalData> => {
    const ctx = requireAuth(request);
    if (ctx.device === 'tv' && !ctx.tvViewerMode) {
      throw new ApiError(409, 'no_profile', 'Sign in with a profile to see your own day.');
    }
    reply.header('cache-control', 'private, no-store');
    // A manager previewing another profile's pages sees that profile's day, not
    // their own chores under somebody else's name. The same manager check the
    // kiosk applies to the preview key applies here.
    const query = request.query as { profile?: string; preview?: string };
    if (query.preview === '1' && query.profile && previewAccessAllowed(ctx.permissions)) {
      const subject = listProfiles().find((profile) => profile.id === query.profile && profile.active);
      if (!subject) throw ApiError.notFound('That profile is no longer available.');
      return personalDay(ctx, subject);
    }
    return personalDay(ctx);
  });

  /**
   * A profile edits its own kiosk pages.
   *
   * This is the one kiosk write a household member may make without the
   * household-management permission, and only when a manager has turned
   * self-edit on for that profile. The household pages, the named displays and
   * every other profile stay untouched: the entry is replaced, then the whole
   * studio is validated before it is stored.
   */
  app.patch('/api/kiosk/pages', async (request) => {
    const ctx = requireAuth(request);
    const body = profilePagesSchema.parse(request.body);
    const settings = getSettings();
    const studio = normalizeKioskStudio(settings.kioskStudio);
    const existing = profilePageSet(studio, ctx.profile.id);
    if (!existing || !existing.selfEditable) {
      throw new ApiError(403, 'self_edit_not_allowed', 'A household manager must let this profile change its own pages.');
    }
    const next = withProfilePageSet(studio, { profileId: ctx.profile.id, ...body });
    const parsed = kioskStudioSchema.safeParse(next);
    if (!parsed.success) {
      throw ApiError.badRequest(parsed.error.issues[0]?.message ?? 'Check the page settings.');
    }
    // The household editor compares revisions, so this write moves it on too.
    updateSettings({ kioskStudio: parsed.data, kioskStudioRev: (settings.kioskStudioRev ?? 0) + 1 });
    commit(['settings'], ctx.profile.id);
    return { ok: true, studio: parsed.data };
  });
}
