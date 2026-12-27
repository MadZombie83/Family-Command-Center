import { useCallback, useEffect, useMemo, useState } from 'react';
import type { KioskDisplayData, KioskLayoutId, KioskMealEntry, KioskModuleId, KioskPage, KioskSlotSize } from '../../../../shared/kiosk-studio.js';
import { calendarViewForPage, moduleAccessAllowed } from '../../../../shared/kiosk-studio.js';
import type { FrameSlideshow } from '../../../../shared/frame.js';
import type { IngredientSource, MealRecipe } from '../../../../shared/meal-planning.js';
import { useResource } from '../../lib/store.js';
import { frameDeviceKey, frameDeviceQuery } from '../../lib/frame-device.js';
import type { ChoreAssignment, EventOccurrence, GroceryItem, HouseholdSettings } from '../../../../shared/types.js';
import type { Recipe, RecipeCollection } from '../../../../shared/recipes.js';
import type { TvPersonalData } from '../../../../shared/tv-profiles.js';
import { groupTvChores } from '../../../../shared/tv-profiles.js';
import { WEATHER_LABELS, WEATHER_MODIFICATION_NOTICE, conditionFor, type WeatherEmergency } from '../../../../shared/display-visuals.js';
import { Icon } from '../Icon.js';
import { WeatherIcon } from '../WeatherIcon.js';
import { KioskWeatherScene } from './KioskWeatherScene.js';
import { KioskScrollBody, KioskPagedList, type KioskPageInfo, type KioskPagedRow } from './KioskScrollBody.js';
import { IngredientReview } from '../IngredientReview.js';
import { addDays, cents, dateLabel, longDate, monthLabel, relativeDay, startOfWeekDate, timeLabel, weekdayShort } from '../../lib/format.js';
import { useEventAccent } from '../../lib/useThemeTokens.js';

export interface KioskPanelContext {
  data: KioskDisplayData | null;
  settings: HouseholdSettings | null;
  timezone: string;
  today: string;
  now: Date;
  time: string;
  slot: KioskSlotSize;
  compact: boolean;
  /** The screen is asleep or dimmed; decorative motion should stop. */
  paused?: boolean;
  /** Nobody has touched the display recently; seasonal scenes may start. */
  idle?: boolean;
  /** Official Severe/Extreme tornado, flood or wildfire warning, if any. */
  hazard?: WeatherEmergency | null;
  /** The signed-in profile's own day, for the My day module. */
  personal?: { data: TvPersonalData | null; loading: boolean; available: boolean };
  /** The page that owns this module, for per-page options such as calendar view. */
  page?: KioskPage;
  /** Signed-in profile permissions, for declared module access. */
  permissions?: Record<string, boolean | undefined>;
  /** Refresh the kiosk feed after a reviewed ingredient transfer. */
  onIngredientSaved?: () => void | Promise<unknown>;
  /** Configured dwell for the current page; sub-pages share it equally. */
  dwellSeconds?: number;
  /** This screen is configured for remote or touch actions. */
  interactive?: boolean;
  /** The signed-in profile; null on a family display. */
  meId?: string | null;
  canApproveChores?: boolean;
  canEditGroceries?: boolean;
  /** Other members' chores waiting for this signed-in parent. */
  approvals?: ChoreAssignment[];
  onChoreAction?: (item: ChoreAssignment) => void;
  onApproveChore?: (item: ChoreAssignment) => void;
  onGroceryAction?: (item: GroceryItem) => void;
  /** The id of the action currently saving, so its row can show it. */
  actionBusy?: string | null;
}

const CHORE_LABELS: Record<string, string> = {
  todo: 'To do',
  in_progress: 'Doing',
  awaiting_approval: 'Waiting',
  done: 'Done',
  rejected: 'Redo',
  skipped: 'Skipped',
};

function memberFor(context: KioskPanelContext, id: string | undefined) {
  return context.data?.members.find((member) => member.id === id) ?? null;
}

function categoryFor(context: KioskPanelContext, event: EventOccurrence) {
  return context.settings?.eventCategories.find((item) => item.id === event.category) ?? null;
}

/**
 * The calendar uses one language on every screen: the leading bar names the
 * event category, and member colours live on avatars. Unknown categories fall
 * back to the first member's colour so an old event still has a visible mark.
 */
function eventColor(
  context: KioskPanelContext,
  event: EventOccurrence,
  accent: (hex: string) => string,
): string {
  const category = categoryFor(context, event);
  if (category?.color) return accent(category.color);
  const person = memberFor(context, event.participantIds[0]);
  if (person?.color) return accent(person.color);
  return 'var(--accent)';
}

function eventCategoryLabel(context: KioskPanelContext, event: EventOccurrence): string {
  return categoryFor(context, event)?.label ?? 'Uncategorised';
}

function eventMembers(context: KioskPanelContext, event: EventOccurrence) {
  return event.participantIds
    .map((id) => memberFor(context, id))
    .filter((member): member is NonNullable<typeof member> => member !== null);
}

function Panel({
  title,
  subtitle,
  icon,
  aside,
  children,
  className = '',
  paged,
}: {
  title: string;
  subtitle?: string;
  icon: string;
  aside?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  paged?: {
    rows: KioskPagedRow[];
    rotateSeconds?: number;
    storageKey?: string;
    paused?: boolean;
    onPageChange?: (info: KioskPageInfo) => void;
  };
}) {
  return (
    <section className={`kiosk-panel kiosk-panel--studio ${className}`}>
      <header className="kiosk-panel__head">
        <span className="kiosk-panel__icon">
          <Icon name={icon as never} size={26} />
        </span>
        <div className="kiosk-panel__title">
          <h2>{title}</h2>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
        {aside ? <span className="kiosk-count">{aside}</span> : null}
      </header>
      {paged ? <KioskPagedList label={title} {...paged} /> : <KioskScrollBody label={title}>{children}</KioskScrollBody>}
    </section>
  );
}

function Empty({ icon, title, detail }: { icon: string; title: string; detail: string }) {
  return (
    <div className="kiosk-message">
      <Icon name={icon as never} size={32} />
      <strong>{title}</strong>
      <span>{detail}</span>
    </div>
  );
}

function Loading() {
  return <div className="kiosk-message">Loading the household…</div>;
}

/* ------------------------------ appointments ----------------------------- */

function AppointmentsPanel(context: KioskPanelContext) {
  const { data, timezone, today, settings } = context;
  const accent = useEventAccent();
  const groups = useMemo(() => {
    if (!data) return [];
    const unique = new Map<string, EventOccurrence>();
    for (const event of [...data.dashboard.appointments, ...data.dashboard.upcoming]) {
      unique.set(event.occurrenceId, event);
    }
    const byDay = new Map<string, EventOccurrence[]>();
    for (const event of [...unique.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt))) {
      const day = byDay.get(event.occurrenceDate) ?? [];
      day.push(event);
      byDay.set(event.occurrenceDate, day);
    }
    return [...byDay.entries()];
  }, [data, context.compact]);

  if (!data) return <Loading />;
  return (
    <Panel
      title="Appointments"
      subtitle="Today and the week ahead"
      icon="calendar"
      aside={`${data.dashboard.appointments.length} today`}
    >
      {groups.length === 0 ? (
        <Empty icon="sun" title="Nothing scheduled" detail="Enjoy the open space." />
      ) : (
        groups.map(([day, events]) => (
          <div className="kiosk-day" key={day}>
            <div className="kiosk-day__label">
              <span>{relativeDay(day, today)}</span>
              <small>{day.slice(5).replace('-', '/')}</small>
            </div>
            <div className="kiosk-day__events">
              {events.map((event) => (
                <div
                  className="kiosk-event"
                  key={event.occurrenceId}
                  style={{ ['--event-colour' as string]: eventColor(context, event, accent) }}
                >
                  <span className="kiosk-event__time">
                    {event.allDay ? 'All day' : timeLabel(event.startsAt, timezone, settings?.use24Hour)}
                  </span>
                  <span className="kiosk-event__title">{event.title}</span>
                  {event.location ? <span className="kiosk-event__where">{event.location}</span> : null}
                </div>
              ))}
            </div>
          </div>
        ))
      )}
    </Panel>
  );
}

/* -------------------------------- calendar ------------------------------- */

function eventOrder(a: EventOccurrence, b: EventOccurrence): number {
  return a.startsAt.localeCompare(b.startsAt) || a.title.localeCompare(b.title);
}

function CalendarPanel(context: KioskPanelContext) {
  const { data, settings, timezone, today } = context;
  const accent = useEventAccent();
  const weekStartsOn = settings?.weekStartsOn ?? 0;
  const view = calendarViewForPage(context.page);
  const calendar = useMemo(() => {
    if (!data) return null;
    const allEvents = data.calendar?.events ?? data.month.events;
    const [year, month] = data.month.month.split('-').map(Number);
    const first = `${data.month.month}-01`;
    const firstWeekday = new Date(`${first}T12:00:00Z`).getUTCDay();
    const lead = (firstWeekday - weekStartsOn + 7) % 7;
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const rows = Math.max(5, Math.ceil((lead + daysInMonth) / 7));
    const byDate = new Map<string, EventOccurrence[]>();
    for (const event of allEvents) {
      const list = byDate.get(event.occurrenceDate) ?? [];
      list.push(event);
      byDate.set(event.occurrenceDate, list);
    }
    const cells = Array.from({ length: rows * 7 }, (_, index) => {
      const date = addDays(first, index - lead);
      return { date, inMonth: date.startsWith(data.month.month), events: byDate.get(date) ?? [] };
    });
    // The agenda is the fallback when the month grid is hidden on a narrow
    // or large-text layout, so it uses the same grid event window.
    const agendaEvents = data.calendar?.events ?? data.month.events;
    const agenda = agendaEvents
      .filter((event) => event.occurrenceDate >= today)
      .sort(eventOrder);
    const todayAgenda = agenda.filter((event) => event.occurrenceDate === today);
    const laterAgenda = agenda.filter((event) => event.occurrenceDate > today);
    // Keep earlier-month events reachable with full titles on the TV too; the
    // month grid can only show a compact preview of each busy day.
    const pastAgenda = agendaEvents
      .filter((event) => event.occurrenceDate < today)
      .sort((a, b) => b.occurrenceDate.localeCompare(a.occurrenceDate) || eventOrder(a, b));
    const pastOutsideMonth = pastAgenda.some((event) => !event.occurrenceDate.startsWith(data.month.month));
    const presentCategories = (settings?.eventCategories ?? []).filter((category) =>
      agendaEvents.some((event) => event.category === category.id),
    );
    const weekStart = startOfWeekDate(today, weekStartsOn);
    const weekDays = Array.from({ length: 7 }, (_, index) => {
      const date = addDays(weekStart, index);
      return { date, events: [...(byDate.get(date) ?? [])].sort(eventOrder) };
    });
    const weekCategories = (settings?.eventCategories ?? []).filter((category) =>
      weekDays.some((day) => day.events.some((event) => event.category === category.id)),
    );
    const dayEvents = [...(byDate.get(today) ?? [])].sort(eventOrder);
    return { cells, eventCount: agendaEvents.length, agenda, todayAgenda, laterAgenda, pastAgenda, pastOutsideMonth, presentCategories, weekStart, weekDays, weekCategories, dayEvents };
  }, [data, weekStartsOn, today, settings]);

  if (!data || !calendar) return <Loading />;
  const weekdayNames = Array.from({ length: 7 }, (_, index) =>
    weekdayShort(addDays('2024-01-07', index + weekStartsOn)),
  );
  const chipLimit = context.slot === 'box' ? 1 : context.slot === 'full' ? 3 : 2;
  const renderAgendaItem = (event: EventOccurrence) => {
    const members = eventMembers(context, event);
    const category = eventCategoryLabel(context, event);
    const when = event.allDay ? 'All day' : timeLabel(event.startsAt, context.timezone, settings?.use24Hour);
    const spoken = `${event.title}, ${when}, ${category}${event.location ? `, ${event.location}` : ''}${
      members.length ? `, with ${members.map((member) => member.name).join(', ')}` : ''
    }`;
    return (
      <div
        className="kiosk-agenda__item"
        key={event.occurrenceId}
        style={{ ['--event-colour' as string]: eventColor(context, event, accent) }}
        role="group"
        aria-label={spoken}
      >
        <div className="kiosk-agenda__when">
          <span className="kiosk-agenda__date">{relativeDay(event.occurrenceDate, context.today)}</span>
          <span className="kiosk-agenda__time">{when}</span>
        </div>
        <div className="kiosk-agenda__main">
          <span className="kiosk-agenda__title" title={event.title}>{event.title}</span>
          <span className="kiosk-agenda__meta">
            <span className="kiosk-agenda__category">
              <span className="kiosk-agenda__swatch" aria-hidden="true" />
              {category}
            </span>
            {event.location ? <span className="kiosk-agenda__where">{event.location}</span> : null}
          </span>
        </div>
        {members.length ? (
          <div className="kiosk-agenda__people" role="group" aria-label={`Assigned to ${members.map((member) => member.name).join(', ')}`}>
            {members.slice(0, 3).map((member) => (
              <span
                className="kiosk-agenda__person"
                key={member.id}
                title={member.name}
                style={{ ['--member-colour' as string]: accent(member.color) }}
              >
                {member.avatar}
              </span>
            ))}
            {members.length > 3 ? <span className="kiosk-agenda__more-people">+{members.length - 3}</span> : null}
          </div>
        ) : null}
      </div>
    );
  };
  const renderEventLegends = (categories: { id: string; label: string; color: string }[]) => (
    <>
      {categories.length ? (
        <div className="kiosk-agenda__legend" role="list" aria-label="Event categories">
          {categories.map((category) => (
            <span key={category.id} role="listitem">
              <span
                className="kiosk-calendar__dot"
                style={{ background: accent(category.color) }}
                aria-hidden="true"
              />
              {category.label}
            </span>
          ))}
        </div>
      ) : null}
      {data.members.length ? (
        <div className="kiosk-agenda__legend kiosk-agenda__members" role="list" aria-label="Family members">
          {data.members.map((member) => (
            <span key={member.id} role="listitem">
              <span
                className="kiosk-agenda__legend-avatar"
                style={{ ['--member-colour' as string]: accent(member.color) }}
                aria-hidden="true"
              >
                {member.avatar}
              </span>
              {member.name}
            </span>
          ))}
        </div>
      ) : null}
    </>
  );

  if (view === 'week') {
    const weekEnd = addDays(calendar.weekStart, 6);
    const weekEventCount = calendar.weekDays.reduce((total, day) => total + day.events.length, 0);
    return (
      <Panel
        title="Family calendar"
        subtitle={`${dateLabel(calendar.weekStart, 'UTC', { month: 'short', day: 'numeric' })} – ${dateLabel(weekEnd, 'UTC', { month: 'short', day: 'numeric', year: 'numeric' })}`}
        icon="calendar"
        aside={`${weekEventCount} event${weekEventCount === 1 ? '' : 's'}`}
        className="kiosk-panel--calendar-board kiosk-panel--calendar-week"
      >
        <div className="kiosk-calendar-week-board">
          <div className="kiosk-calendar-week__legend">
            {renderEventLegends(calendar.weekCategories)}
          </div>
          <div
            className="kiosk-calendar-week"
            role="grid"
            aria-label={`Week of ${dateLabel(calendar.weekStart, 'UTC', { month: 'short', day: 'numeric' })}`}
            data-calendar-view="week"
          >
            {calendar.weekDays.map((day) => {
              const isToday = day.date === today;
              const spoken = day.events
                .map((event) => {
                  const names = eventMembers(context, event).map((member) => member.name);
                  return `${event.title}, ${eventCategoryLabel(context, event)}${names.length ? `, with ${names.join(', ')}` : ''}`;
                })
                .join('; ');
              return (
                <div
                  key={day.date}
                  className={`kiosk-calendar-week__day ${isToday ? 'kiosk-calendar-week__day--today' : ''}`}
                  role="gridcell"
                  aria-label={`${weekdayShort(day.date)} ${Number(day.date.slice(8))}${spoken ? `: ${spoken}` : ', no events'}`}
                >
                  <div className="kiosk-calendar-week__head">
                    <span>{weekdayShort(day.date)}</span>
                    <strong>{Number(day.date.slice(8))}</strong>
                  </div>
                  <div className="kiosk-calendar-week__events">
                    {day.events.map((event) => {
                      const members = eventMembers(context, event);
                      const category = eventCategoryLabel(context, event);
                      return (
                        <div
                          className="kiosk-calendar-event"
                          key={event.occurrenceId}
                          style={{ ['--event-colour' as string]: eventColor(context, event, accent) }}
                          title={`${event.title}, ${category}`}
                        >
                          <span className="kiosk-calendar-event__time">
                            {event.allDay ? 'All day' : timeLabel(event.startsAt, timezone, settings?.use24Hour)}
                          </span>
                          <span className="kiosk-calendar-event__title">{event.title}</span>
                          <div className="kiosk-calendar-event__foot">
                            <span className="kiosk-calendar-event__meta">
                              {[category, event.location].filter(Boolean).join(' · ')}
                            </span>
                            {members.length ? (
                              <span
                                className="kiosk-calendar-event__people"
                                role="group"
                                aria-label={`Assigned to ${members.map((member) => member.name).join(', ')}`}
                              >
                                {members.slice(0, 2).map((member) => (
                                  <span
                                    className="kiosk-calendar-event__person"
                                    key={member.id}
                                    title={member.name}
                                    style={{ ['--member-colour' as string]: accent(member.color) }}
                                  >
                                    {member.avatar}
                                  </span>
                                ))}
                                {members.length > 2 ? (
                                  <span className="kiosk-calendar-event__more-people">+{members.length - 2}</span>
                                ) : null}
                              </span>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                    {day.events.length === 0 ? <span className="kiosk-calendar-week__empty" aria-hidden="true">—</span> : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </Panel>
    );
  }

  if (view === 'day') {
    const dayCategories = (settings?.eventCategories ?? []).filter((category) =>
      calendar.dayEvents.some((event) => event.category === category.id),
    );
    return (
      <Panel
        title="Family calendar"
        subtitle={longDate(today, timezone)}
        icon="calendar"
        aside={`${calendar.dayEvents.length} event${calendar.dayEvents.length === 1 ? '' : 's'}`}
        className="kiosk-panel--calendar-board kiosk-panel--calendar-day"
      >
        <div className="kiosk-calendar-day" data-calendar-view="day">
          <aside className="kiosk-agenda kiosk-calendar-day__agenda" aria-label="Today">
            {renderEventLegends(dayCategories)}
          </aside>
          {calendar.dayEvents.length === 0 ? (
            <Empty icon="calendar" title="Nothing scheduled" detail="No appointments today." />
          ) : (
            <div className="kiosk-calendar-day__list">
              {calendar.dayEvents.map(renderAgendaItem)}
            </div>
          )}
        </div>
      </Panel>
    );
  }

  const agendaPagedRows: KioskPagedRow[] = [];
  agendaPagedRows.push({
    key: 'agenda-legends',
    content: <div className="kiosk-agenda__legends">{renderEventLegends(calendar.presentCategories)}</div>,
  });
  if (calendar.todayAgenda.length) {
    agendaPagedRows.push({ key: 'agenda-today', keepWithNext: true, content: <h3>Today</h3> });
    for (const event of calendar.todayAgenda) {
      agendaPagedRows.push({ key: `agenda-today-${event.occurrenceId}`, content: renderAgendaItem(event) });
    }
  }
  if (calendar.laterAgenda.length) {
    agendaPagedRows.push({
      key: 'agenda-later',
      keepWithNext: true,
      content: <h3>{calendar.todayAgenda.length ? 'Coming up' : 'Upcoming'}</h3>,
    });
    for (const event of calendar.laterAgenda) {
      agendaPagedRows.push({ key: `agenda-later-${event.occurrenceId}`, content: renderAgendaItem(event) });
    }
  }
  if (calendar.pastAgenda.length) {
    agendaPagedRows.push({
      key: 'agenda-past',
      keepWithNext: true,
      content: <h3>{calendar.pastOutsideMonth ? 'Earlier' : 'Earlier this month'}</h3>,
    });
    for (const event of calendar.pastAgenda) {
      agendaPagedRows.push({ key: `agenda-past-${event.occurrenceId}`, content: renderAgendaItem(event) });
    }
  }
  if (agendaPagedRows.length === 1) {
    agendaPagedRows.push({
      key: 'agenda-empty',
      content: <p className="kiosk-agenda__empty">Nothing on the calendar.</p>,
    });
  }

  return (
    <Panel
      title="Family calendar"
      subtitle={monthLabel(data.month.month)}
      icon="calendar"
      aside={`${calendar.eventCount} event${calendar.eventCount === 1 ? '' : 's'}`}
      className="kiosk-panel--calendar-board"
    >
      <div className="kiosk-calendar-layout" data-calendar-view="month">
        <div className="kiosk-calendar" role="grid" aria-label={monthLabel(data.month.month)}>
          {weekdayNames.map((day) => (
            <div className="kiosk-calendar__weekday" key={day} role="columnheader">{day}</div>
          ))}
          {calendar.cells.map((cell) => {
            const spoken = cell.events
              .map((event) => `${event.title}, ${eventCategoryLabel(context, event)}`)
              .join('; ');
            return (
              <div
                className={`kiosk-calendar__cell ${cell.inMonth ? '' : 'kiosk-calendar__cell--out'} ${
                  cell.date === context.today ? 'kiosk-calendar__cell--today' : ''
                }`}
                key={cell.date}
                role="gridcell"
                aria-label={`${cell.date}${spoken ? `: ${spoken}` : ', no events'}`}
              >
                <span className="kiosk-calendar__day">{Number(cell.date.slice(8))}</span>
                <div className="kiosk-calendar__chips">
                  {cell.events.slice(0, chipLimit).map((event) => {
                    const label = `${event.title}, ${eventCategoryLabel(context, event)}`;
                    return (
                      <span
                        className="kiosk-calendar__chip"
                        key={event.occurrenceId}
                        style={{ ['--event-colour' as string]: eventColor(context, event, accent) }}
                        title={label}
                      >
                        {event.title}
                      </span>
                    );
                  })}
                  {cell.events.length > chipLimit ? (
                    <span className="kiosk-calendar__more">+{cell.events.length - chipLimit} more</span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
        <aside className="kiosk-agenda" aria-label="Today, coming up and earlier this month">
          <KioskPagedList
            label="Calendar agenda"
            rows={agendaPagedRows}
            rotateSeconds={Math.max(10, context.dwellSeconds ?? 60)}
            storageKey={`fcc.kiosk.agenda.${context.meId ?? 'family'}.${context.page?.id ?? 'page'}`}
            paused={Boolean(context.actionBusy)}
            className="kiosk-agenda__paged"
          />
        </aside>
      </div>
    </Panel>
  );
}

/* --------------------------------- chores -------------------------------- */

function choreActionLabel(context: KioskPanelContext, item: ChoreAssignment, own: boolean): string | null {
  if (!context.interactive || context.meId == null) return null;
  if (!own && !context.canApproveChores) return null;
  if (item.status === 'skipped') return null;
  if (item.status === 'awaiting_approval') return own ? 'Reopen' : 'Approve';
  if (item.status === 'done') return 'Reopen';
  return 'Complete';
}

function ChoresPanel(context: KioskPanelContext) {
  const { data, settings, page } = context;
  const [pager, setPager] = useState<KioskPageInfo>({ page: 0, count: 1, firstLabels: [] });
  if (!data) return <Loading />;
  const people = data.dashboard.choresByProfile;
  const rewards = new Map(data.rewards.map((member) => [member.profileId, member]));
  const canAct = Boolean(context.interactive && context.meId != null);
  const approvals = context.approvals ?? [];
  const showApprovals = Boolean(context.interactive && context.canApproveChores && approvals.length);
  const total = data.dashboard.choresDueToday;
  const done = data.dashboard.choresDoneToday;
  const left = Math.max(0, total - done);
  const rows: KioskPagedRow[] = [];

  for (const item of showApprovals ? approvals : []) {
    const person = memberFor(context, item.profileId);
    const title = item.choreTitle ?? 'Chore';
    const name = person?.name ?? 'Family member';
    const busy = context.actionBusy === `chore:${item.id}`;
    rows.push({
      key: `approval-${item.id}`,
      pageLabel: name,
      content: (
        <button
          type="button"
          className="kiosk-chore kiosk-chore--action kiosk-chore--approval"
          onClick={() => context.onApproveChore?.(item)}
          disabled={busy}
          aria-label={`Approve ${title} for ${name}`}
          data-focusable
          data-focus-default
          data-focus-key={`approval-${item.id}`}
        >
          <span className="kiosk-chore__dot"><Icon name="check" size={11} /></span>
          <span>{title}</span>
          <small>{busy ? 'Saving…' : `${name} · ${item.points} pts`}</small>
          <span className="kiosk-chore__action">{busy ? 'Saving…' : 'Approve'}</span>
        </button>
      ),
    });
  }

  if (people.length === 0 && rows.length === 0) {
    rows.push({
      key: 'empty',
      content: (
        <Empty
          icon="check"
          title={showApprovals ? 'No chores for you today' : 'All clear'}
          detail={showApprovals ? 'Waiting chores are above.' : 'No chores are assigned today.'}
        />
      ),
    });
  }

  for (const person of people) {
    const percent = person.total > 0 ? Math.round((person.done / person.total) * 100) : 0;
    const reward = rewards.get(person.profileId);
    const personLeft = Math.max(0, person.total - person.done);
    const header = (
      <div className="kiosk-chore-flow__head">
        <span className="kiosk-person__avatar" style={{ borderColor: person.color }}>{person.avatar}</span>
        <div className="kiosk-chore-flow__who">
          <strong>{person.name}</strong>
          <small>{person.done}/{person.total} done · {personLeft} left</small>
        </div>
        <span className="kiosk-person-card__percent">{percent}%</span>
        <div className="kiosk-progress" aria-hidden="true">
          <span style={{ width: `${percent}%`, background: person.color }} />
        </div>
      </div>
    );
    rows.push({
      key: `head-${person.profileId}`,
      keepWithNext: true,
      pageLabel: person.name,
      group: person.profileId,
      groupHeader: header,
      content: header,
    });
    for (const item of person.items) {
      const itemDone = item.status === 'done' || item.status === 'awaiting_approval';
      const own = item.profileId === context.meId;
      const label = choreActionLabel(context, item, own);
      const busy = context.actionBusy === `chore:${item.id}`;
      const content = (
        <>
          <span className="kiosk-chore__dot">
            {itemDone ? <Icon name="check" size={11} /> : null}
          </span>
          <span>{item.choreTitle ?? 'Chore'}</span>
          <small>{busy ? 'Saving…' : CHORE_LABELS[item.status] ?? item.status}</small>
          {label ? <span className="kiosk-chore__action">{label}</span> : null}
        </>
      );
      rows.push({
        key: `item-${item.id}`,
        pageLabel: person.name,
        group: person.profileId,
        content: label ? (
          <button
            type="button"
            className={`kiosk-chore kiosk-chore--action ${itemDone ? 'kiosk-chore--done' : ''}`}
            onClick={() => context.onChoreAction?.(item)}
            disabled={busy}
            aria-label={`${label} ${item.choreTitle ?? 'chore'} for ${person.name}`}
            data-focusable
            data-focus-default
            data-focus-key={`chore-${item.id}`}
          >
            {content}
          </button>
        ) : (
          <div className={`kiosk-chore ${itemDone ? 'kiosk-chore--done' : ''}`}>{content}</div>
        ),
      });
    }
    // Collapse empty reward footers before they take space from tasks.
    const hasRewardDetail = Boolean(reward && (reward.goal || reward.available > 0 || reward.earned > 0));
    if (settings?.rewardsEnabled && reward && hasRewardDetail) {
      rows.push({
        key: `foot-${person.profileId}`,
        keepWithPrevious: true,
        pageLabel: person.name,
        group: person.profileId,
        content: (
          <footer className="kiosk-person-card__reward kiosk-chore-flow__foot">
            <div className="kiosk-points">
              <div><span>Available</span><strong>{reward.available} pts</strong></div>
              <div><span>Earned</span><strong>{reward.earned} pts</strong></div>
            </div>
            {reward.goal ? (
              <>
                <div className="kiosk-goal">
                  <span><Icon name="trophy" size={13} /> {reward.goal.title}</span>
                  <strong>{reward.available} / {reward.goal.cost}</strong>
                </div>
                <div className="kiosk-progress">
                  <span
                    style={{
                      width: `${Math.min(100, Math.round((reward.available / reward.goal.cost) * 100))}%`,
                      background: person.color,
                    }}
                  />
                </div>
              </>
            ) : (
              <div className="kiosk-goal"><span><Icon name="star" size={13} /> Points</span><strong>{reward.available}</strong></div>
            )}
          </footer>
        ),
      });
    }
  }

  const count = pager.count;
  const current = Math.min(pager.page, Math.max(0, count - 1));
  const nextLabel = count > 1 ? pager.firstLabels[(current + 1) % count] : null;
  const subtitle = `${left} left of ${total}${
    count > 1 ? ` · Chore panel ${current + 1} of ${count}${nextLabel ? ` · Next · ${nextLabel}` : ''}` : ''
  }`;
  return (
    <Panel
      title="Chores"
      subtitle={subtitle}
      icon="checkSquare"
      aside={canAct ? `${data.dashboard.awaitingApproval} to check · OK ticks` : `${data.dashboard.awaitingApproval} to check`}
      className="kiosk-panel--chores-board"
      paged={{
        rows,
        rotateSeconds: Math.max(10, context.dwellSeconds ?? 60),
        storageKey: `fcc.kiosk.chores.${context.meId ?? 'family'}.${page?.id ?? 'page'}`,
        paused: Boolean(context.actionBusy),
        onPageChange: setPager,
      }}
    />
  );
}

/* ---------------------------------- goals -------------------------------- */

function GoalsPanel(context: KioskPanelContext) {
  const { data, settings } = context;
  if (!data) return <Loading />;
  if (!settings?.rewardsEnabled) {
    return (
      <Panel title="Goals & points" subtitle="Rewards are switched off" icon="trophy">
        <Empty icon="trophy" title="Rewards are off" detail="Turn on Rewards in Settings to use points and goals." />
      </Panel>
    );
  }
  return (
    <Panel title="Goals & points" subtitle="Earned chores, reward progress" icon="trophy" aside={`${data.rewards.length} people`}>
      {data.rewards.length === 0 ? (
        <Empty icon="star" title="No points yet" detail="Completed chores will appear here." />
      ) : (
        <div className="kiosk-goals">
          {data.rewards.map((member) => {
            const progress = member.goal ? Math.min(100, Math.round((member.available / member.goal.cost) * 100)) : 0;
            const pending = member.requests.filter((request) => request.status === 'pending').length;
            return (
              <article className="kiosk-goal-card" key={member.profileId}>
                <header>
                  <strong>{member.name}</strong>
                  <span className="kiosk-goal-card__points">{member.available} pts</span>
                </header>
                {member.goal ? (
                  <>
                    <div className="kiosk-goal-card__goal">
                      <Icon name="trophy" size={14} /> {member.goal.title}
                      <small>{member.available} / {member.goal.cost}</small>
                    </div>
                    <div className="kiosk-progress"><span style={{ width: `${progress}%` }} /></div>
                  </>
                ) : (
                  <p className="kiosk-goal-card__none">No reward goal chosen.</p>
                )}
                {pending ? <span className="kiosk-goal-card__pending">{pending} request{pending === 1 ? '' : 's'} waiting</span> : null}
              </article>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

/* -------------------------------- groceries ------------------------------ */

function GroceriesPanel(context: KioskPanelContext) {
  const { data } = context;
  if (!data) return <Loading />;
  const grocery = data.dashboard.grocery;
  const remaining = grocery.items.filter((item) => !item.done);
  const interactive = Boolean(context.interactive && context.canEditGroceries && context.meId);
  const visible = interactive ? grocery.items : remaining;
  return (
    <Panel
      title="Groceries"
      subtitle={`${grocery.remaining} of ${grocery.total} left`}
      icon="cart"
      aside={interactive ? (remaining.length ? `${remaining.length} on the list · OK ticks` : 'All done · OK unticks') : (remaining.length ? `${remaining.length} on the list` : 'All done')}
    >
      {!grocery.canView ? (
        <Empty icon="lock" title="Not available" detail="Groceries are unavailable for this profile." />
      ) : visible.length === 0 ? (
        <Empty icon="check" title="All caught up" detail="Nothing left on the shopping list." />
      ) : (
        <div className="kiosk-list">
          {visible.map((item) => {
            const busy = context.actionBusy === `grocery:${item.id}`;
            const content = (
              <>
                <span className={`kiosk-list__dot ${item.done ? 'kiosk-list__dot--done' : ''}`}>
                  {item.done ? <Icon name="check" size={11} /> : null}
                </span>
                <span className="kiosk-list__name">{item.name}</span>
                <small>{busy ? 'Saving…' : [item.quantity, item.unit].filter(Boolean).join(' ')}</small>
                {interactive ? <span className="kiosk-list__check" aria-hidden="true">{item.done ? '✓' : ''}</span> : null}
              </>
            );
            return interactive ? (
              <button
                type="button"
                className={`kiosk-list__row kiosk-list__row--action ${item.done ? 'kiosk-list__row--done' : ''}`}
                key={item.id}
                onClick={() => context.onGroceryAction?.(item)}
                disabled={busy}
                aria-pressed={item.done}
                aria-label={`${item.done ? 'Uncheck' : 'Check'} ${item.name}`}
                data-focusable
                data-focus-default
                data-focus-key={`grocery-${item.id}`}
              >
                {content}
              </button>
            ) : (
              <div className={`kiosk-list__row ${item.done ? 'kiosk-list__row--done' : ''}`} key={item.id}>
                {content}
              </div>
            );
          })}
        </div>
      )}
    </Panel>
  );
}

function InventoryPanel(context: KioskPanelContext) {
  const { data } = context;
  if (!data) return <Loading />;
  return (
    <Panel title="Low stock" subtitle="Pantry and household" icon="package" aside={`${data.inventory.length} items`}>
      {data.inventory.length === 0 ? (
        <Empty icon="package" title="Stocked up" detail="Nothing is marked low right now." />
      ) : (
        <div className="kiosk-list">
          {data.inventory.map((item) => (
            <div className="kiosk-list__row" key={item.id}>
              <span className="kiosk-list__dot kiosk-list__dot--amber" />
              <span className="kiosk-list__name">{item.name}</span>
              <small>{[item.quantity, item.unit].filter(Boolean).join(' ') || item.location || 'Low'}</small>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

/* ---------------------------------- meals -------------------------------- */

/** One recipe line as the cook reads it: amount first, then the ingredient. */
function ingredientLine(item: { name: string; quantity?: string; unit?: string }): string {
  return [item.quantity, item.unit, item.name].filter(Boolean).join(' ');
}

function MealDays(context: KioskPanelContext) {
  const { data } = context;
  if (!data?.meals) return [];
  const cookName = (id: string | null) => memberFor(context, id ?? undefined)?.name ?? null;
  return Array.from({ length: 7 }, (_, index) => {
    const date = addDays(data.meals!.weekStart, index);
    const entries = data.meals!.entries.filter((entry) => entry.date === date);
    const dinner = entries.find((entry) => entry.mealType === 'dinner') ?? null;
    return {
      date,
      entries,
      dinner,
      cook: cookName(dinner?.assignedTo ?? null),
    };
  });
}

function canReviewMealIngredients(
  context: KioskPanelContext,
  entry: KioskMealEntry,
  recipe: MealRecipe | null,
): boolean {
  if (!context.interactive || context.meId == null || !context.canEditGroceries) return false;
  // Recipe details and reviewed ingredient sources need the recipe permission.
  if (entry.hasRecipe && !moduleAccessAllowed('recipe', context.permissions)) return false;
  return (recipe?.ingredients.length ?? 0) > 0 || entry.ingredients.length > 0;
}

function useIngredientReview(context: KioskPanelContext) {
  const [source, setSource] = useState<IngredientSource | null>(null);
  const close = useCallback(() => setSource(null), []);
  const dialog = source ? (
    <IngredientReview
      source={source}
      onClose={close}
      onSaved={() => { void context.onIngredientSaved?.(); }}
    />
  ) : null;
  return { open: setSource, close, dialog };
}

function RecipeDetails({ recipe }: { recipe: MealRecipe }) {
  return (
    <div className="kiosk-recipe__sections kiosk-recipe__sections--kitchen">
      {recipe.ingredients.length ? (
        <section className="kiosk-recipe__section">
          <h3>Ingredients</h3>
          <ul className="kiosk-recipe__ingredients">
            {recipe.ingredients.map((item, index) => (
              <li key={`${item.name}-${index}`}>{ingredientLine(item)}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {recipe.instructions.length ? (
        <section className="kiosk-recipe__section">
          <h3>Method</h3>
          <ol className="kiosk-recipe__ingredients kiosk-recipe__steps">
            {recipe.instructions.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        </section>
      ) : null}
      {recipe.notes ? <p className="kiosk-recipe__note">{recipe.notes}</p> : null}
    </div>
  );
}

function MealsPanel(context: KioskPanelContext) {
  const review = useIngredientReview(context);
  const { data } = context;
  if (!data) return <Loading />;
  const days = MealDays(context);
  const todayMeals = days.find((day) => day.date === context.today);
  const dinner = todayMeals?.dinner ?? null;
  const recipe = dinner?.recipe ?? null;
  const canReview = Boolean(dinner && canReviewMealIngredients(context, dinner, recipe));
  const hasRecipeSection = Boolean(dinner && (recipe || dinner.hasRecipe || dinner.ingredients.length));
  return (
    <>
      <Panel
        title="Kitchen"
        subtitle="This week at a glance"
        icon="utensils"
        aside={dinner ? `${dinner.title}` : 'No dinner planned'}
        className="kiosk-panel--kitchen"
      >
        {data.meals && data.meals.entries.length === 0 ? (
          <Empty icon="utensils" title="No meals planned" detail="Plan the week in FCC's Kitchen." />
        ) : (
          <div className={`kiosk-kitchen ${hasRecipeSection ? 'kiosk-kitchen--with-recipe' : ''}`}>
            <article className="kiosk-tonight">
              <span className="kiosk-tonight__label">Tonight</span>
              <strong>{dinner?.title ?? 'No dinner planned'}</strong>
              <div className="kiosk-tonight__meta">
                {dinner?.servings ? <span><Icon name="users" size={14} /> Serves {dinner.servings}</span> : null}
                {todayMeals?.cook ? <span><Icon name="user" size={14} /> {todayMeals.cook} cooks</span> : null}
                {dinner?.notes ? <span className="kiosk-tonight__notes">{dinner.notes}</span> : null}
              </div>
              {canReview && dinner ? (
                <div className="kiosk-recipe__actions">
                  <button
                    type="button"
                    className="kiosk-recipe__action"
                    onClick={() => review.open({ mealId: dinner.id, version: dinner.version })}
                    data-focusable
                  >
                    <Icon name="cart" size={15} /> Review ingredients &amp; add to groceries
                  </button>
                </div>
              ) : null}
            </article>
            {hasRecipeSection ? (
              <section className="kiosk-kitchen__recipe" aria-label="Tonight's recipe">
                <div className="kiosk-recipe__title">
                  <h3>Tonight&apos;s recipe</h3>
                  {recipe ? <strong>{recipe.title}</strong> : null}
                </div>
                {recipe ? <RecipeDetails recipe={recipe} /> : null}
                {!recipe && dinner?.ingredients.length ? (
                  <ul className="kiosk-recipe__ingredients">
                    {dinner.ingredients.map((ingredient, index) => (
                      <li key={`${ingredient}-${index}`}>{ingredient}</li>
                    ))}
                  </ul>
                ) : null}
                {dinner?.hasRecipe && !recipe ? (
                  <p className="kiosk-recipe__notice">Recipe details are not available for this profile.</p>
                ) : null}
              </section>
            ) : null}
            <div className="kiosk-week">
              {days.map((day) => (
                <div className={`kiosk-week__day ${day.date === context.today ? 'kiosk-week__day--today' : ''}`} key={day.date}>
                  <span className="kiosk-week__name">{weekdayShort(day.date)}</span>
                  <small>{dateLabel(day.date, 'UTC')}</small>
                  <strong>{day.dinner?.title ?? '—'}</strong>
                  {day.cook ? <span className="kiosk-week__cook">{day.cook}</span> : null}
                </div>
              ))}
            </div>
          </div>
        )}
      </Panel>
      {review.dialog}
    </>
  );
}

function RecipePanel(context: KioskPanelContext) {
  const review = useIngredientReview(context);
  const { data } = context;
  if (!data) return <Loading />;
  const days = MealDays(context);
  const next = days.find((day) => day.dinner && day.date >= context.today) ?? days.find((day) => day.dinner);
  const entry = next?.dinner ?? null;
  const recipe = entry?.recipe ?? null;
  const canReview = Boolean(entry && canReviewMealIngredients(context, entry, recipe));
  return (
    <>
      <Panel title="Tonight’s dinner" subtitle={next ? relativeDay(next.date, context.today) : undefined} icon="utensils">
        {!entry ? (
          <Empty icon="utensils" title="Nothing planned" detail="Add a dinner to the meal plan in FCC's Kitchen." />
        ) : (
          <div className="kiosk-recipe kiosk-recipe--panel">
            <strong>{entry.title}</strong>
            <div className="kiosk-recipe__meta">
              {entry.servings ? <span><Icon name="users" size={15} /> {entry.servings} servings</span> : null}
              {next?.cook ? <span><Icon name="user" size={15} /> {next.cook}</span> : null}
              {entry.hasRecipe ? <span><Icon name="utensils" size={15} /> Saved recipe</span> : null}
            </div>
            {entry.notes ? <p>{entry.notes}</p> : null}
            {canReview && entry ? (
              <div className="kiosk-recipe__actions">
                <button
                  type="button"
                  className="kiosk-recipe__action"
                  onClick={() => review.open({ mealId: entry.id, version: entry.version })}
                  data-focusable
                >
                  <Icon name="cart" size={15} /> Review ingredients &amp; add to groceries
                </button>
              </div>
            ) : null}
            {recipe ? <RecipeDetails recipe={recipe} /> : null}
            {!recipe && entry.ingredients.length ? (
              <ul className="kiosk-recipe__ingredients">
                {entry.ingredients.map((ingredient, index) => (
                  <li key={`${ingredient}-${index}`}>{ingredient}</li>
                ))}
              </ul>
            ) : null}
            {entry.hasRecipe && !recipe ? (
              <p className="kiosk-recipe__notice">Recipe details are not available for this profile.</p>
            ) : null}
          </div>
        )}
      </Panel>
      {review.dialog}
    </>
  );
}

/* -------------------------------- cookbook ------------------------------- */

function cookTime(recipe: Pick<Recipe, 'prepMinutes' | 'cookMinutes'>): string | null {
  const total = (recipe.prepMinutes ?? 0) + (recipe.cookMinutes ?? 0);
  if (!total) return null;
  return total < 60 ? `${total} min` : `${Math.floor(total / 60)} h${total % 60 ? ` ${total % 60} min` : ''}`;
}

/**
 * The household cookbook on the wall.
 *
 * The list is read from the ordinary recipe routes, so this page shows exactly
 * what the Cookbook shows and hides itself from a profile that may not see
 * recipes. Pressing a recipe opens it; while it is open the page carries
 * `data-kiosk-pause`, so the wall waits instead of rotating away in the middle
 * of a sentence.
 */
function CookbookPanel(context: KioskPanelContext) {
  const [openId, setOpenId] = useState<string | null>(null);
  const review = useIngredientReview(context);
  const closeReview = review.close;
  const canViewRecipes = moduleAccessAllowed('cookbook', context.permissions);
  // Back closes the open recipe first. Only the next Back leaves the kiosk.
  useEffect(() => {
    if (!openId) return;
    const close = (event: Event) => {
      event.preventDefault();
      closeReview();
      setOpenId(null);
    };
    window.addEventListener('fcc:kiosk-back', close);
    return () => window.removeEventListener('fcc:kiosk-back', close);
  }, [openId, closeReview]);
  const list = useResource<RecipeCollection>(
    canViewRecipes && !openId ? '/api/recipes?sort=title&limit=48' : null,
    [openId, canViewRecipes],
    { scopes: ['recipes'], pollMs: 120_000, cache: false },
  );
  const open = useResource<{ recipe: Recipe }>(canViewRecipes && openId ? `/api/recipes/${openId}` : null, [openId, canViewRecipes], {
    scopes: ['recipes'],
    cache: false,
  });

  if (!canViewRecipes) {
    return (
      <Panel title="Cookbook" icon="book">
        <Empty icon="book" title="Cookbook unavailable" detail="This profile is not allowed to show the family recipes." />
      </Panel>
    );
  }

  if (openId) {
    const recipe = open.data?.recipe ?? null;
    const canReview = Boolean(
      recipe && recipe.ingredients.length > 0 && context.interactive && context.meId != null && context.canEditGroceries,
    );
    return (
      <Panel
        title={recipe?.title ?? 'Recipe'}
        subtitle={recipe?.category || undefined}
        icon="book"
        aside={recipe?.favorite ? 'Favourite' : undefined}
        className="kiosk-panel--cookbook"
      >
        <div className="kiosk-cookbook kiosk-cookbook--open" data-kiosk-pause>
          <button type="button" className="kiosk-cookbook__back" onClick={() => { review.close(); setOpenId(null); }} data-focusable>
            <Icon name="arrowLeft" size={18} /> All recipes
          </button>
          {open.loading && !recipe ? <Loading /> : null}
          {open.error ? (
            <Empty icon="book" title="That recipe did not open" detail="Try another recipe from the list." />
          ) : null}
          {recipe ? (
            <div className="kiosk-recipe kiosk-recipe--open">
              <div className="kiosk-recipe__text">
                <div className="kiosk-recipe__meta">
                  {recipe.servings ? <span><Icon name="users" size={19} /> {recipe.servings}</span> : null}
                  {cookTime(recipe) ? <span><Icon name="clock" size={19} /> {cookTime(recipe)}</span> : null}
                  {recipe.category ? <span><Icon name="tag" size={19} /> {recipe.category}</span> : null}
                </div>
                {canReview ? (
                  <div className="kiosk-recipe__actions">
                    <button
                      type="button"
                      className="kiosk-recipe__action"
                      onClick={() => review.open({ recipeId: recipe.id, version: recipe.version })}
                      data-focusable
                    >
                      <Icon name="cart" size={18} /> Review ingredients &amp; add to groceries
                    </button>
                  </div>
                ) : null}
                <div className="kiosk-recipe__sections">
                  {recipe.ingredients.length ? (
                    <section className="kiosk-recipe__section">
                      <h3>Ingredients</h3>
                      <ul className="kiosk-recipe__ingredients">
                        {recipe.ingredients.map((item, index) => (
                          <li key={`${item.name}-${index}`}>{ingredientLine(item)}</li>
                        ))}
                      </ul>
                    </section>
                  ) : null}
                  {recipe.instructions.length ? (
                    <section className="kiosk-recipe__section">
                      <h3>Method</h3>
                      <ol className="kiosk-recipe__ingredients kiosk-cookbook__steps">
                        {recipe.instructions.map((step, index) => (
                          <li key={index}>{step}</li>
                        ))}
                      </ol>
                    </section>
                  ) : null}
                </div>
                {recipe.notes ? <p className="kiosk-cookbook__notes">{recipe.notes}</p> : null}
              </div>
              {recipe.photo ? (
                <figure className="kiosk-recipe__photo">
                  <img src={`/api/recipes/${recipe.id}/photo?v=${recipe.version}`} alt="" />
                </figure>
              ) : null}
            </div>
          ) : null}
          {review.dialog}
        </div>
      </Panel>
    );
  }

  if (list.loading && !list.data) return <Loading />;
  if (list.error) {
    return (
      <Panel title="Cookbook" icon="book">
        <Empty icon="book" title="Cookbook unavailable" detail="This screen is not allowed to show the family recipes." />
      </Panel>
    );
  }
  const recipes = list.data?.recipes ?? [];
  const days = MealDays(context);
  const dinner = days.find((day) => day.date === context.today && day.dinner)?.dinner
    ?? days.find((day) => day.dinner && day.date > context.today)?.dinner
    ?? null;
  const featured = dinner
    ? recipes.find((recipe) => recipe.title.trim().toLowerCase() === dinner.title.trim().toLowerCase()) ?? null
    : null;
  return (
    <Panel
      title="Cookbook"
      subtitle={featured || dinner ? 'Dinner tonight and family recipes' : 'Choose a recipe to read it here'}
      icon="book"
      aside={`${list.data?.total ?? recipes.length} recipe${(list.data?.total ?? recipes.length) === 1 ? '' : 's'}`}
      className="kiosk-panel--cookbook"
    >
      {recipes.length === 0 && !dinner ? (
        <Empty icon="book" title="No recipes yet" detail="Add a recipe in FCC's Cookbook and it shows here." />
      ) : (
        <div className="kiosk-cookbook__wrap">
          {dinner ? (
            <button
              type="button"
              className="kiosk-cookbook__featured"
              onClick={() => {
                if (featured) {
                  review.close();
                  setOpenId(featured.id);
                }
              }}
              disabled={!featured}
              data-focusable={featured ? true : undefined}
              aria-label={featured ? `Dinner tonight: ${featured.title}. Open recipe.` : `Dinner tonight: ${dinner.title}`}
            >
              <span className="kiosk-cookbook__featured-label">Dinner tonight</span>
              <strong>{featured?.title ?? dinner.title}</strong>
              <span className="kiosk-cookbook__featured-meta">
                {featured
                  ? [cookTime(featured), featured.servings ? `Serves ${featured.servings}` : null, featured.category]
                      .filter(Boolean)
                      .join(' · ')
                  : 'Planned in Kitchen'}
              </span>
              {featured ? (
                <span className="kiosk-cookbook__featured-open">Open recipe <Icon name="chevronRight" size={16} /></span>
              ) : null}
            </button>
          ) : null}
          <h3>Family recipes</h3>
          <div className="kiosk-list kiosk-cookbook__list">
            {recipes.map((recipe) => (
              <button
                type="button"
                className="kiosk-list__row kiosk-cookbook__row"
                key={recipe.id}
                onClick={() => {
                  review.close();
                  setOpenId(recipe.id);
                }}
                data-focusable
              >
                <span className="kiosk-list__dot" />
                <span className="kiosk-list__name">{recipe.title}</span>
                <small>{recipe.category || 'Miscellaneous'}</small>
              </button>
            ))}
          </div>
        </div>
      )}
    </Panel>
  );
}

/* --------------------------------- finance ------------------------------- */

function BillsPanel(context: KioskPanelContext) {
  const { data } = context;
  if (!data) return <Loading />;
  const bills = data.dashboard.bills;
  if (bills.locked) {
    return (
      <Panel title="Upcoming bills" subtitle="Protected on this display" icon="receipt" aside={`${bills.count} upcoming`}>
        <Empty
          icon="lock"
          title="Finances are locked"
          detail="Amounts stay hidden on a shared or TV display until an authorized parent unlocks them in FCC."
        />
      </Panel>
    );
  }
  if (!bills.canView) {
    return (
      <Panel title="Upcoming bills" icon="receipt">
        <Empty icon="lock" title="Not available" detail="This profile cannot view household finances." />
      </Panel>
    );
  }
  return (
    <Panel
      title="Upcoming bills"
      subtitle={bills.overdueCount ? `${bills.overdueCount} overdue` : 'Next 30 days'}
      icon="receipt"
      aside={cents(bills.monthTotalCents)}
    >
      <div className="kiosk-finance__totals">
        <div><span>Due this month</span><strong>{cents(bills.monthTotalCents)}</strong></div>
        <div><span>Overdue</span><strong>{bills.overdueCount}</strong></div>
        <div><span>Upcoming</span><strong>{bills.count}</strong></div>
      </div>
      {bills.items.length === 0 ? (
        <Empty icon="check" title="Bills are clear" detail="No upcoming payments need attention." />
      ) : (
        <div className="kiosk-list">
          {bills.items.map((item) => (
            <div className="kiosk-list__row" key={`${item.bill.id}-${item.dueDate}`}>
              <span className={`kiosk-list__dot ${item.overdue ? 'kiosk-list__dot--red' : 'kiosk-list__dot--amber'}`} />
              <span className="kiosk-list__name">{item.bill.name}</span>
              <small>{item.label}</small>
              <strong>{cents(item.payment?.amountCents ?? item.bill.amountCents)}</strong>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

function BudgetsPanel(context: KioskPanelContext) {
  const { data } = context;
  if (!data) return <Loading />;
  const finance = data.finance;
  if (!finance || finance.locked) {
    return (
      <Panel title="Budgets & spending" subtitle="Protected on this display" icon="wallet">
        <Empty
          icon="lock"
          title="Finances are locked"
          detail="Paid totals and remaining budget appear only after an authorized parent unlocks finances in FCC."
        />
      </Panel>
    );
  }
  if (!finance.canView) {
    return (
      <Panel title="Budgets & spending" icon="wallet">
        <Empty icon="lock" title="Not available" detail="This profile cannot view household finances." />
      </Panel>
    );
  }
  const remaining = finance.budgetRemainingCents;
  return (
    <Panel
      title="Budgets & spending"
      subtitle={monthLabel(finance.month)}
      icon="wallet"
      aside={remaining === null ? undefined : `${cents(remaining)} left`}
    >
      <div className="kiosk-finance">
        <div className="kiosk-finance__totals">
          <div><span>Spent this month</span><strong>{cents(finance.spentThisMonthCents)}</strong></div>
          <div><span>Planned</span><strong>{cents(finance.totalBudgetCents)}</strong></div>
          <div><span>Left</span><strong>{remaining === null ? '—' : cents(remaining)}</strong></div>
        </div>
        {finance.totalBudgetCents > 0 ? (
          <div className="kiosk-budget-overview">
            <div className="kiosk-progress kiosk-progress--lg">
              <span
                className={finance.budgetPercentUsed > 100 ? 'kiosk-progress--over' : ''}
                style={{ width: `${Math.min(100, finance.budgetPercentUsed)}%` }}
              />
            </div>
            <small>
              {finance.budgetPercentUsed}% of {cents(finance.totalBudgetCents)} planned used
              {finance.autopayUpcoming ? ` · ${finance.autopayUpcoming} on autopay` : ''}
            </small>
          </div>
        ) : null}
        {finance.budgetLines.length ? (
          <div className="kiosk-budget-lines">
            {finance.budgetLines.map((line) => (
              <div className="kiosk-budget-line" key={line.category}>
                <div>
                  <span>{line.category}</span>
                  <small>{cents(line.spentCents)} of {cents(line.limitCents)}</small>
                </div>
                <div className="kiosk-progress">
                  <span
                    style={{ width: `${line.percent}%`, background: line.percent >= 100 ? 'var(--red)' : 'var(--accent)' }}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="kiosk-agenda__empty">No category budgets are set.</p>
        )}
      </div>
    </Panel>
  );
}

/* ---------------------------------- trips -------------------------------- */

function TripPanel(context: KioskPanelContext) {
  const { data } = context;
  if (!data) return <Loading />;
  const trip = data.trip;
  if (!trip) {
    return (
      <Panel title="Next trip" icon="compass">
        <Empty icon="compass" title="No trip planned" detail="Plan a trip in FCC and its countdown appears here." />
      </Panel>
    );
  }
  const tasksLeft = trip.tasks.filter((task) => !task.done);
  return (
    <Panel
      title={trip.trip.title}
      subtitle={`${dateLabel(trip.trip.startDate, 'UTC', { month: 'short', day: 'numeric' })} – ${dateLabel(trip.trip.endDate, 'UTC', { month: 'short', day: 'numeric' })}`}
      icon="compass"
      aside={trip.daysUntil === 0 ? 'Today' : `${trip.daysUntil ?? '—'} days`}
      className="kiosk-panel--trip"
    >
      <div className="kiosk-trip">
        <div className="kiosk-trip__hero">
          <span className="kiosk-trip__destination">{trip.trip.destination}</span>
          <strong>{trip.daysUntil === 0 ? 'Leaving today' : trip.daysUntil === 1 ? 'Tomorrow' : `${trip.daysUntil ?? '—'} days away`}</strong>
          <div className="kiosk-progress"><span style={{ width: `${trip.stats.percent}%` }} /></div>
          <small>{trip.stats.packed} of {trip.stats.total} packed · {tasksLeft.length} preparation task{tasksLeft.length === 1 ? '' : 's'} left</small>
        </div>
        {tasksLeft.length ? (
          <div className="kiosk-trip__tasks">
            <h3>Getting ready</h3>
            {tasksLeft.map((task) => (
              <div className="kiosk-list__row" key={task.id}>
                <span className="kiosk-list__dot" />
                <span className="kiosk-list__name">{task.title}</span>
                {task.assignedTo ? <small>{memberFor(context, task.assignedTo)?.name}</small> : null}
              </div>
            ))}
          </div>
        ) : null}
        {trip.itinerary.length && context.slot !== 'box' ? (
          <div className="kiosk-trip__tasks">
            <h3>Plan</h3>
            {trip.itinerary.map((item) => (
              <div className="kiosk-list__row" key={item.id}>
                <span className="kiosk-list__dot kiosk-list__dot--amber" />
                <span className="kiosk-list__name">{item.title}</span>
                <small>
                  {item.date.slice(5).replace('-', '/')}
                  {item.time ? ` · ${item.time}` : ''}
                  {item.isReservation ? ' · reserved' : ''}
                </small>
              </div>
            ))}
          </div>
        ) : null}
        {trip.meals.length && context.slot !== 'box' ? (
          <div className="kiosk-trip__tasks">
            <h3>Camp meals</h3>
            {trip.meals.map((meal) => (
              <div className="kiosk-list__row" key={meal.id}>
                <span className="kiosk-list__dot kiosk-list__dot--amber" />
                <span className="kiosk-list__name">{meal.title}</span>
                <small>{meal.mealType} · {meal.date.slice(5).replace('-', '/')}</small>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </Panel>
  );
}

function PackingPanel(context: KioskPanelContext) {
  const { data } = context;
  if (!data) return <Loading />;
  const trip = data.trip;
  if (!trip) {
    return (
      <Panel title="Packing list" icon="shirt">
        <Empty icon="shirt" title="Nothing to pack" detail="Packing appears once a trip is planned." />
      </Panel>
    );
  }
  const unpacked = trip.packing.filter((item) => !item.packed);
  return (
    <Panel title="Packing list" subtitle={trip.trip.title} icon="shirt" aside={`${trip.stats.packed}/${trip.stats.total}`}>
      <div className="kiosk-progress kiosk-progress--lg"><span style={{ width: `${trip.stats.percent}%` }} /></div>
      {trip.stats.byCategory.length ? (
        <div className="kiosk-packing__categories">
          {trip.stats.byCategory.map((category) => (
            <span key={category.category}>{category.category} {category.packed}/{category.total}</span>
          ))}
        </div>
      ) : null}
      {unpacked.length === 0 ? (
        <Empty icon="check" title="All packed" detail="Everything on the list is ready to go." />
      ) : (
        <div className="kiosk-list">
          {unpacked.map((item) => (
            <div className="kiosk-list__row" key={item.id}>
              <span className="kiosk-list__dot" />
              <span className="kiosk-list__name">{item.name}</span>
              <small>{item.category}</small>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}

/* --------------------------------- weather ------------------------------- */

function WeatherPanel(context: KioskPanelContext) {
  const { data, now, timezone } = context;
  const weather = data?.weather ?? null;
  // Weather is configured when it is switched on (which requires a location).
  // A configured provider that cannot answer is an outage, not a setup step.
  const configured = Boolean(weather?.enabled);
  const unit = weather?.units === 'fahrenheit' ? 'F' : 'C';
  const round = (value: number) => `${Math.round(value)}°`;
  const wind = weather?.windSpeed == null
    ? null
    : weather.units === 'celsius'
      ? `${Math.round(weather.windSpeed)} km/h`
      : `${Math.round(weather.windSpeed * 0.621371)} mph`;
  const phase = weather?.isDay ? 'day' : weather?.phase ?? 'day';
  const dateText = longDate(context.today, timezone);

  return (
    <section className="kiosk-ambient">
      <KioskWeatherScene
        weather={weather}
        settings={context.settings}
        hazard={context.hazard}
        paused={context.paused}
        idle={context.idle}
      />
      <div className="kiosk-ambient__veil" aria-hidden="true" />
            <div className="kiosk-ambient__content">
        <div className="kiosk-ambient__clock">
          <strong>{context.time}</strong>
          <span>{dateText}</span>
        </div>
        {weather?.available ? (
          <>
            <div className="kiosk-ambient__now">
              <WeatherIcon condition={weather.condition} phase={phase} size={96} title={WEATHER_LABELS[weather.condition]} />
              <div>
                <strong className="kiosk-ambient__temp">
                  {weather.temperature == null ? '' : round(weather.temperature)}
                  {weather.temperature == null ? null : <small>{unit}</small>}
                </strong>
                <span>{WEATHER_LABELS[weather.condition]}</span>
                {weather.stale ? (
                  <em className="kiosk-ambient__stale">
                    Last known conditions · updated{' '}
                    {weather.updatedAt
                      ? `${relativeDay(weather.updatedAt.slice(0, 10), context.today)} ${timeLabel(weather.updatedAt, timezone)}`
                      : 'earlier'}
                  </em>
                ) : null}
                {weather.fallback ? <em>Backup provider</em> : null}
              </div>
            </div>
            {weather.forecast.length ? (
              <div className="kiosk-ambient__forecast">
                {weather.forecast.slice(0, 3).map((day) => {
                  const condition = conditionFor(day.code);
                  return (
                    <div key={day.date}>
                      <span>{weekdayShort(day.date)}</span>
                      <WeatherIcon condition={condition} phase="day" size={30} title={WEATHER_LABELS[condition]} />
                      <strong>{round(day.high)} <small>/ {round(day.low)}</small></strong>
                    </div>
                  );
                })}
              </div>
            ) : null}
            <div className="kiosk-ambient__meta">
              {wind ? <span>{wind}</span> : null}
              {weather.precipitation != null ? <span>{weather.precipitation} mm</span> : null}
              <span>
                <a href={weather.attributionUrl} target="_blank" rel="noreferrer" tabIndex={-1} data-focus-skip>{weather.providerLabel}</a>
                {' · '}
                <a href={weather.attributionLicenseUrl} target="_blank" rel="noreferrer" tabIndex={-1} data-focus-skip>{weather.attributionLicense}</a>
                {' · '}{WEATHER_MODIFICATION_NOTICE}
              </span>
            </div>
          </>
        ) : configured ? (
          <div className="kiosk-ambient__setup">
            <WeatherIcon condition={weather?.condition ?? 'cloudy'} phase={phase} size={72} title="Weather is temporarily unavailable" />
            <div>
              <strong>Weather is temporarily unavailable</strong>
              <span>
                {weather?.updatedAt
                  ? `Last known conditions · updated ${relativeDay(weather.updatedAt.slice(0, 10), context.today)} ${timeLabel(weather.updatedAt, timezone)}. FCC will try again automatically.`
                  : 'FCC could not reach the weather provider. It will try again automatically.'}
              </span>
            </div>
          </div>
        ) : (
          <div className="kiosk-ambient__setup">
            <WeatherIcon condition="cloudy" phase={phase} size={72} title="Weather is not set up" />
            <div>
              <strong>Set up local weather</strong>
              <span>Choose a location in FCC settings on your phone.</span>
              <a className="kiosk-ambient__setup-link" href="/settings?section=display" data-focusable>Open FCC settings</a>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

function ClockPanel(context: KioskPanelContext) {
  return (
    <section className="kiosk-clock-page">
      <strong>{context.time}</strong>
      <span>{longDate(context.today, context.timezone)}</span>
      <small>{context.now.toLocaleDateString(undefined, { weekday: 'long' })}</small>
    </section>
  );
}

/* ------------------------------ family frame ------------------------------ */

/**
 * Family Frame as a page.
 *
 * The album belongs to the screen, not the page, so two televisions that run
 * the same kiosk page can still show different albums. Photos arrive without a
 * reload and the page advances by itself.
 */
function PhotosPanel(_context: KioskPanelContext) {
  const key = useMemo(() => frameDeviceKey(), []);
  const { data } = useResource<FrameSlideshow>(`/api/frame/slideshow?${frameDeviceQuery(key)}`, [key], {
    scopes: ['frame'],
    pollMs: 30_000,
  });
  const photos = data?.photos ?? [];
  const [index, setIndex] = useState(0);

  useEffect(() => {
    setIndex((current) => (photos.length ? current % photos.length : 0));
  }, [photos.length]);

  useEffect(() => {
    if (photos.length < 2) return;
    const timer = window.setInterval(() => {
      setIndex((current) => (current + 1) % photos.length);
    }, 8_000);
    return () => window.clearInterval(timer);
  }, [photos.length]);

  const photo = photos[index] ?? null;
  if (!photo) {
    return (
      <Panel title="Family Frame" icon="image">
        <Empty
          icon="image"
          title="No photos yet"
          detail="Add photos from a phone in Settings → Family Frame, then they appear here."
        />
      </Panel>
    );
  }

  return (
    <section className="kiosk-photo-page">
      <img key={photo.id} src={photo.fileUrl} alt="" draggable={false} />
      <footer>
        <strong>{data?.album?.name ?? 'Family photos'}</strong>
        {photo.guestName ? <span>Sent by {photo.guestName}</span> : null}
      </footer>
    </section>
  );
}

/* --------------------------------- my day -------------------------------- */

/**
 * The My day page.
 *
 * A profile with its own pages still needs its own chores, points and dates:
 * this panel shows exactly the day the TV's personal screen shows, and it
 * never falls back to another person's data — with nobody signed in it asks
 * for a profile instead.
 */
function PersonalPanel(context: KioskPanelContext) {
  const state = context.personal;
  const compact = context.slot === 'box' || context.slot === 'column';
  if (!state || !state.available) {
    return (
      <Panel title="My day" icon="user">
        <Empty
          icon="user"
          title="No profile signed in"
          detail="Sign in with your profile on this screen to see your own chores, points and dates."
        />
      </Panel>
    );
  }
  const personal = state.data;
  if (!personal) {
    return (
      <Panel title="My day" icon="user">
        {state.loading
          ? <Loading />
          : <Empty icon="user" title="Your day is unavailable" detail="This page fills in when the display reconnects." />}
      </Panel>
    );
  }
  const grouped = groupTvChores(personal.chores, personal.today);
  const myChores = [...grouped.overdue, ...grouped.dueToday];
  const done = myChores.filter((chore) => chore.status === 'done').length;
  const waiting = myChores.filter((chore) => chore.status === 'awaiting_approval').length;
  const member = personal.rewardsEnabled ? personal.member : null;
  const canAct = Boolean(context.interactive && context.meId != null);
  const memberInfo = memberFor(context, context.meId ?? undefined);
  const displayName = memberInfo?.name ?? null;
  const hour = context.now.getHours();
  const greeting = hour < 12 ? 'Morning' : hour < 18 ? 'Afternoon' : 'Evening';
  const openChores = myChores.filter((chore) =>
    chore.status === 'todo' || chore.status === 'in_progress' || chore.status === 'rejected');
  const nextChore = openChores[0] ?? null;
  const finishedChores = myChores.filter((chore) =>
    chore.status === 'done' || chore.status === 'awaiting_approval');
  const nextEvent = personal.events[0] ?? null;
  const laterEvents = personal.events.slice(1, compact ? 3 : 5);
  const percent = myChores.length ? Math.round((done / myChores.length) * 100) : 0;
  const choreRow = (chore: (typeof myChores)[number], primary: boolean) => {
    const doneChore = chore.status === 'done' || chore.status === 'awaiting_approval';
    const waitingApproval = chore.status === 'awaiting_approval';
    const overdue = chore.occurrenceKey.slice(0, 10) < personal.today;
    const label = canAct && chore.status !== 'skipped' ? (doneChore ? 'Reopen' : 'Complete') : null;
    const busy = context.actionBusy === `chore:${chore.id}`;
    const content = (
      <>
        <span className={`kiosk-list__dot ${doneChore ? 'kiosk-list__dot--done' : ''}`}>
          {doneChore ? <Icon name="check" size={11} /> : null}
        </span>
        <span className="kiosk-list__name">{chore.choreTitle}</span>
        {primary && !doneChore && chore.points ? (
          <span className="kiosk-mydays__points">+{chore.points} pts</span>
        ) : null}
        <small>
          {busy ? 'Saving…' : waitingApproval ? 'Waiting for approval' : doneChore ? 'Done' : (
            <>
              {overdue ? 'Overdue · ' : ''}
              {CHORE_LABELS[chore.status] ?? chore.status}
              {!primary && chore.points ? ` · ${chore.points} ${chore.points === 1 ? 'pt' : 'pts'}` : ''}
            </>
          )}
        </small>
        {label ? <span className="kiosk-chore__action">{label}</span> : null}
      </>
    );
    const className = primary
      ? `kiosk-mydays__focus${doneChore ? ' kiosk-mydays__focus--done' : ''}`
      : `kiosk-list__row${label ? ' kiosk-list__row--action' : ''}${doneChore ? ' kiosk-list__row--done' : ''}`;
    return label ? (
      <button
        type="button"
        key={chore.id}
        className={className}
        onClick={() => context.onChoreAction?.(chore)}
        disabled={busy}
        aria-label={`${label} ${chore.choreTitle ?? 'chore'}${primary && chore.points && !doneChore ? `, ${chore.points} points` : ''}`}
        data-focusable
        data-focus-default={primary ? true : undefined}
        data-focus-key={`chore-${chore.id}`}
      >
        {content}
      </button>
    ) : (
      <div className={className} key={chore.id}>{content}</div>
    );
  };
  return (
    <Panel
      title="My day"
      subtitle={`${done} of ${myChores.length} chores done`}
      icon="user"
      aside={canAct ? 'OK completes the focused chore' : member ? `${member.available} pts` : undefined}
      className="kiosk-panel--my-day"
    >
      <span className="visually-hidden" aria-live="polite">
        {done} of {myChores.length} chores done.{waiting ? ` ${waiting} waiting for approval.` : ''}
      </span>
      <div className="kiosk-mydays">
        <section className="kiosk-mydays__mine">
          <div className="kiosk-mydays__hello">
            {memberInfo ? (
              <span className="kiosk-person__avatar" style={{ borderColor: memberInfo.color }}>{memberInfo.avatar}</span>
            ) : null}
            <h1>{greeting}{displayName ? `, ${displayName}` : ''}!</h1>
          </div>
          <div className="kiosk-mydays__progress">
            <div className="kiosk-mydays__progress-label">
              <strong>My chores</strong>
              <span>{done} of {myChores.length} done</span>
            </div>
            <div className="kiosk-progress">
              <span style={{ width: `${percent}%`, background: memberInfo?.color ?? 'var(--accent)' }} />
            </div>
          </div>
          {nextChore ? (
            choreRow(nextChore, true)
          ) : myChores.length === 0 ? (
            <Empty icon="check" title="Nothing today" detail="No chores are assigned to you today." />
          ) : (
            <div className="kiosk-mydays__clear">
              <Icon name="check" size={28} />
              <strong>{waiting ? 'Waiting for approval' : 'All chores done for today'}</strong>
            </div>
          )}
          {finishedChores.length ? (
            <div className="kiosk-mydays__done">
              <h3>Completed</h3>
              <div className="kiosk-list">{finishedChores.map((chore) => choreRow(chore, false))}</div>
            </div>
          ) : null}
        </section>
        <div className="kiosk-mydays__side">
          <section className="kiosk-mydays__card kiosk-mydays__upnext">
            <span className="kiosk-tag">Up next</span>
            {nextEvent ? (
              <>
                <h2>{nextEvent.title}</h2>
                <p>
                  {relativeDay(nextEvent.occurrenceDate, personal.today)}
                  {nextEvent.allDay ? ' · All day' : ` · ${timeLabel(nextEvent.startsAt, context.timezone, context.settings?.use24Hour)}`}
                  {nextEvent.location ? ` · ${nextEvent.location}` : ''}
                </p>
              </>
            ) : (
              <p>Nothing coming up.</p>
            )}
            {laterEvents.length ? (
              <div className="kiosk-list kiosk-mydays__events">
                {laterEvents.map((event) => (
                  <div className="kiosk-list__row" key={event.occurrenceId}>
                    <span className="kiosk-list__dot" />
                    <span className="kiosk-list__name">{event.title}</span>
                    <small>
                      {relativeDay(event.occurrenceDate, personal.today)}
                      {event.allDay ? '' : ` · ${timeLabel(event.startsAt, context.timezone, context.settings?.use24Hour)}`}
                    </small>
                  </div>
                ))}
              </div>
            ) : null}
          </section>
          {member ? (
            <section className="kiosk-mydays__card kiosk-mydays__reward">
              <span className="kiosk-tag">My reward</span>
              {member.goal ? (
                <>
                  <h2>{member.goal.title}</h2>
                  <p>{member.available} of {member.goal.cost} points</p>
                  <div className="kiosk-progress">
                    <span
                      style={{
                        width: `${Math.min(100, Math.round((member.available / member.goal.cost) * 100))}%`,
                      }}
                    />
                  </div>
                </>
              ) : (
                <>
                  <h2>{member.available} pts</h2>
                  <p>Earned {member.earned} pts · Choose a reward goal from your phone.</p>
                </>
              )}
            </section>
          ) : null}
        </div>
      </div>
    </Panel>
  );
}

/* -------------------------------- registry ------------------------------- */

export function renderKioskModule(moduleId: KioskModuleId, context: KioskPanelContext) {
  switch (moduleId) {
    case 'personal':
      return <PersonalPanel {...context} />;
    case 'appointments':
      return <AppointmentsPanel {...context} />;
    case 'calendar':
      return <CalendarPanel {...context} />;
    case 'chores':
      return <ChoresPanel {...context} />;
    case 'goals':
      return <GoalsPanel {...context} />;
    case 'groceries':
      return <GroceriesPanel {...context} />;
    case 'inventory':
      return <InventoryPanel {...context} />;
    case 'meals':
      return <MealsPanel {...context} />;
    case 'recipe':
      return <RecipePanel {...context} />;
    case 'cookbook':
      return <CookbookPanel {...context} />;
    case 'bills':
      return <BillsPanel {...context} />;
    case 'budgets':
      return <BudgetsPanel {...context} />;
    case 'trips':
      return <TripPanel {...context} />;
    case 'packing':
      return <PackingPanel {...context} />;
    case 'weather':
      return <WeatherPanel {...context} />;
    case 'clock':
      return <ClockPanel {...context} />;
    case 'photos':
      return <PhotosPanel {...context} />;
    default:
      return null;
  }
}

/** Should a page be skipped while its modules have nothing to show? */
export function pageIsEmpty(
  page: KioskPage,
  data: KioskDisplayData | null,
  personal?: TvPersonalData | null,
  today?: string,
  weekStartsOn: 0 | 1 = 0,
): boolean {
  if (!data) return false;
  const modules = page.modules.filter((id): id is KioskModuleId => Boolean(id));
  if (!modules.length) return true;
  return modules.every((moduleId) => {
    switch (moduleId) {
      case 'trips':
      case 'packing':
        return !data.trip;
      case 'meals':
      case 'recipe':
        return !data.meals || data.meals.entries.length === 0;
      case 'chores':
        return data.dashboard.choresByProfile.length === 0
          && !(data.rewards.length > 0);
      case 'goals':
        return data.rewards.length === 0;
      case 'calendar': {
        const view = calendarViewForPage(page);
        const events = data.calendar?.events ?? data.month.events;
        if (view === 'day' && today) {
          return !events.some((event) => event.occurrenceDate === today);
        }
        if (view === 'week' && today) {
          const start = startOfWeekDate(today, weekStartsOn);
          const end = addDays(start, 6);
          return !events.some((event) => event.occurrenceDate >= start && event.occurrenceDate <= end);
        }
        return data.month.events.length === 0;
      }
      case 'appointments':
        return data.dashboard.appointments.length === 0 && data.dashboard.upcoming.length === 0;
      case 'groceries':
        return data.dashboard.grocery.remaining === 0;
      case 'inventory':
        return data.inventory.length === 0;
      case 'bills':
        return data.dashboard.bills.count === 0;
      case 'budgets':
        return data.finance?.budgetLines.length === 0;
      case 'photos':
        // The panel itself says when the album is empty; a page may still show
        // its other modules.
        return false;
      case 'personal':
        return !personal
          || (groupTvChores(personal.chores, personal.today).dueToday.length === 0
            && groupTvChores(personal.chores, personal.today).overdue.length === 0
            && personal.events.length === 0);
      default:
        return false;
    }
  });
}

export function layoutClass(layout: KioskLayoutId): string {
  return `kiosk-grid kiosk-grid--${layout}`;
}
