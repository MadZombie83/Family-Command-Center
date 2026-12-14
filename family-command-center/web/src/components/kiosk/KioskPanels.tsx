import { useEffect, useMemo, useState } from 'react';
import type { KioskDisplayData, KioskLayoutId, KioskModuleId, KioskPage, KioskSlotSize } from '../../../../shared/kiosk-studio.js';
import type { FrameSlideshow } from '../../../../shared/frame.js';
import { useResource } from '../../lib/store.js';
import { frameDeviceKey, frameDeviceQuery } from '../../lib/frame-device.js';
import type { ChoreAssignment, EventOccurrence, GroceryItem, HouseholdSettings } from '../../../../shared/types.js';
import type { Recipe, RecipeCollection } from '../../../../shared/recipes.js';
import type { TvPersonalData } from '../../../../shared/tv-profiles.js';
import { groupTvChores } from '../../../../shared/tv-profiles.js';
import { WEATHER_LABELS, conditionFor, type WeatherEmergency } from '../../../../shared/display-visuals.js';
import { Icon } from '../Icon.js';
import { WeatherIcon } from '../WeatherIcon.js';
import { KioskWeatherScene } from './KioskWeatherScene.js';
import { KioskScrollBody } from './KioskScrollBody.js';
import { addDays, cents, dateLabel, longDate, monthLabel, relativeDay, timeLabel, weekdayShort } from '../../lib/format.js';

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

function eventColor(context: KioskPanelContext, event: EventOccurrence): string {
  const person = memberFor(context, event.participantIds[0]);
  if (person) return person.color;
  const category = context.settings?.eventCategories.find((item) => item.id === event.category);
  return category?.color ?? 'var(--accent)';
}

function Panel({
  title,
  subtitle,
  icon,
  aside,
  children,
  className = '',
}: {
  title: string;
  subtitle?: string;
  icon: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`kiosk-panel kiosk-panel--studio ${className}`}>
      <header className="kiosk-panel__head">
        <span className="kiosk-panel__icon">
          <Icon name={icon as never} size={26} />
        </span>
        <div>
          <h2>{title}</h2>
          {subtitle ? <p>{subtitle}</p> : null}
        </div>
        {aside ? <span className="kiosk-count">{aside}</span> : null}
      </header>
      <KioskScrollBody label={title}>{children}</KioskScrollBody>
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
                <div className="kiosk-event" key={event.occurrenceId}>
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

function CalendarPanel(context: KioskPanelContext) {
  const { data, settings } = context;
  const weekStartsOn = settings?.weekStartsOn ?? 0;
  const grid = useMemo(() => {
    if (!data) return null;
    const [year, month] = data.month.month.split('-').map(Number);
    const first = `${data.month.month}-01`;
    const firstWeekday = new Date(`${first}T12:00:00Z`).getUTCDay();
    const lead = (firstWeekday - weekStartsOn + 7) % 7;
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const rows = Math.max(5, Math.ceil((lead + daysInMonth) / 7));
    const byDate = new Map<string, EventOccurrence[]>();
    for (const event of data.month.events) {
      const list = byDate.get(event.occurrenceDate) ?? [];
      list.push(event);
      byDate.set(event.occurrenceDate, list);
    }
    const cells = Array.from({ length: rows * 7 }, (_, index) => {
      const date = addDays(first, index - lead);
      return { date, inMonth: date.startsWith(data.month.month), events: byDate.get(date) ?? [] };
    });
    const agenda = data.month.events
      .filter((event) => event.occurrenceDate >= context.today)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    return { first, cells, agenda, rows };
  }, [data, weekStartsOn, context.today, context.compact]);

  if (!data || !grid) return <Loading />;
  const weekdayNames = Array.from({ length: 7 }, (_, index) =>
    weekdayShort(addDays('2024-01-07', index + weekStartsOn)),
  );
  const chipLimit = context.slot === 'box' ? 1 : context.slot === 'full' || context.slot === 'wide' ? 2 : 2;

  return (
    <Panel
      title="Family calendar"
      subtitle={monthLabel(data.month.month)}
      icon="calendar"
      aside={`${data.month.events.length} events`}
      className="kiosk-panel--calendar-board"
    >
      <div className="kiosk-calendar-layout">
        <div className="kiosk-calendar" role="grid" aria-label={monthLabel(data.month.month)}>
          {weekdayNames.map((day) => (
            <div className="kiosk-calendar__weekday" key={day} role="columnheader">{day}</div>
          ))}
          {grid.cells.map((cell) => (
            <div
              className={`kiosk-calendar__cell ${cell.inMonth ? '' : 'kiosk-calendar__cell--out'} ${
                cell.date === context.today ? 'kiosk-calendar__cell--today' : ''
              }`}
              key={cell.date}
              role="gridcell"
              aria-label={`${cell.date}, ${cell.events.length} events`}
            >
              <span className="kiosk-calendar__day">{Number(cell.date.slice(8))}</span>
              <div className="kiosk-calendar__chips">
                {cell.events.slice(0, chipLimit).map((event) => (
                  <span
                    className="kiosk-calendar__chip"
                    key={event.occurrenceId}
                    style={{ borderLeftColor: eventColor(context, event) }}
                  >
                    {event.title}
                  </span>
                ))}
                {cell.events.length > chipLimit ? (
                  <span className="kiosk-calendar__more">+{cell.events.length - chipLimit}</span>
                ) : null}
              </div>
            </div>
          ))}
        </div>
        <aside className="kiosk-agenda" aria-label="Coming up">
          {data.members.length ? (
            <div className="kiosk-agenda__legend" aria-label="Family colours">
              {data.members.map((member) => (
                <span key={member.id}>
                  <span className="kiosk-calendar__dot" style={{ background: member.color }} />
                  {member.name}
                </span>
              ))}
            </div>
          ) : null}
          <h3>Coming up</h3>
          {grid.agenda.length === 0 ? <p className="kiosk-agenda__empty">Nothing on the calendar.</p> : null}
          {grid.agenda.map((event) => (
            <div
              className="kiosk-agenda__item"
              key={event.occurrenceId}
              style={{ borderLeftColor: eventColor(context, event) }}
            >
              <span className="kiosk-agenda__date">{relativeDay(event.occurrenceDate, context.today)}</span>
              <span className="kiosk-agenda__title">{event.title}</span>
              <span className="kiosk-agenda__time">
                {event.allDay ? 'All day' : timeLabel(event.startsAt, context.timezone, settings?.use24Hour)}
              </span>
            </div>
          ))}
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
  const { data, settings } = context;
  if (!data) return <Loading />;
  const people = data.dashboard.choresByProfile;
  const rewards = new Map(data.rewards.map((member) => [member.profileId, member]));
  const canAct = Boolean(context.interactive && context.meId != null);
  const approvals = context.approvals ?? [];
  const showApprovals = Boolean(context.interactive && context.canApproveChores && approvals.length);
  return (
    <Panel
      title="Chores & rewards"
      subtitle={`${data.dashboard.choresDoneToday} of ${data.dashboard.choresDueToday} complete`}
      icon="checkSquare"
      aside={canAct ? `${data.dashboard.awaitingApproval} to check · OK ticks` : `${data.dashboard.awaitingApproval} to check`}
      className="kiosk-panel--chores-board"
    >
      {showApprovals ? (
        <div className="kiosk-approvals" role="group" aria-label="Chores waiting for approval">
          <h3>Waiting for approval</h3>
          {approvals.map((item) => {
            const person = memberFor(context, item.profileId);
            const title = item.choreTitle ?? 'Chore';
            const name = person?.name ?? 'Family member';
            const busy = context.actionBusy === `chore:${item.id}`;
            return (
              <button
                type="button"
                className="kiosk-chore kiosk-chore--action kiosk-chore--approval"
                key={item.id}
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
            );
          })}
        </div>
      ) : null}
      {people.length === 0 ? (
        <Empty
          icon="check"
          title={showApprovals ? 'No chores for you today' : 'All clear'}
          detail={showApprovals ? 'Waiting chores are above.' : 'No chores are assigned today.'}
        />
      ) : (
        <div className="kiosk-people">
          {people.map((person) => {
            const percent = person.total > 0 ? Math.round((person.done / person.total) * 100) : 0;
            const reward = rewards.get(person.profileId);
            return (
              <article className="kiosk-person-card" key={person.profileId}>
                <header>
                  <span className="kiosk-person__avatar" style={{ borderColor: person.color }}>{person.avatar}</span>
                  <div>
                    <strong>{person.name}</strong>
                    <small>{person.done}/{person.total} done</small>
                  </div>
                  <span className="kiosk-person-card__percent">{percent}%</span>
                </header>
                <div className="kiosk-person-card__main">
                  <div className="kiosk-progress" aria-hidden="true">
                    <span style={{ width: `${percent}%`, background: person.color }} />
                  </div>
                  <div className="kiosk-person__items">
                    {person.items.map((item) => {
                      const done = item.status === 'done' || item.status === 'awaiting_approval';
                      const own = item.profileId === context.meId;
                      const label = choreActionLabel(context, item, own);
                      const busy = context.actionBusy === `chore:${item.id}`;
                      const content = (
                        <>
                          <span className="kiosk-chore__dot">
                            {done ? <Icon name="check" size={11} /> : null}
                          </span>
                          <span>{item.choreTitle ?? 'Chore'}</span>
                          <small>{busy ? 'Saving…' : CHORE_LABELS[item.status] ?? item.status}</small>
                          {label ? <span className="kiosk-chore__action">{label}</span> : null}
                        </>
                      );
                      return label ? (
                        <button
                          type="button"
                          key={item.id}
                          className={`kiosk-chore kiosk-chore--action ${done ? 'kiosk-chore--done' : ''}`}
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
                        <div className={`kiosk-chore ${done ? 'kiosk-chore--done' : ''}`} key={item.id}>
                          {content}
                        </div>
                      );
                    })}
                  </div>
                </div>
                <footer className="kiosk-person-card__reward">
                  {settings?.rewardsEnabled && reward ? (
                    <div className="kiosk-points">
                      <div><span>Available</span><strong>{reward.available} pts</strong></div>
                      <div><span>Earned</span><strong>{reward.earned} pts</strong></div>
                    </div>
                  ) : null}
                  {settings?.rewardsEnabled && reward?.goal ? (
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
                  ) : settings?.rewardsEnabled && reward ? (
                    <div className="kiosk-goal"><span><Icon name="star" size={13} /> Points</span><strong>{reward.available}</strong></div>
                  ) : null}
                </footer>
              </article>
            );
          })}
        </div>
      )}
    </Panel>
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

function MealsPanel(context: KioskPanelContext) {
  const { data } = context;
  if (!data) return <Loading />;
  const days = MealDays(context);
  const todayMeals = days.find((day) => day.date === context.today);
  const dinner = todayMeals?.dinner ?? null;
  return (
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
        <div className="kiosk-kitchen">
          <article className="kiosk-tonight">
            <span className="kiosk-tonight__label">Tonight</span>
            <strong>{dinner?.title ?? 'No dinner planned'}</strong>
            <div className="kiosk-tonight__meta">
              {dinner?.servings ? <span><Icon name="users" size={14} /> Serves {dinner.servings}</span> : null}
              {todayMeals?.cook ? <span><Icon name="user" size={14} /> {todayMeals.cook} cooks</span> : null}
              {dinner?.notes ? <span className="kiosk-tonight__notes">{dinner.notes}</span> : null}
            </div>
          </article>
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
  );
}

function RecipePanel(context: KioskPanelContext) {
  const { data } = context;
  if (!data) return <Loading />;
  const days = MealDays(context);
  const next = days.find((day) => day.dinner && day.date >= context.today) ?? days.find((day) => day.dinner);
  const entry = next?.dinner ?? null;
  return (
    <Panel title="Tonight’s dinner" subtitle={next ? relativeDay(next.date, context.today) : undefined} icon="utensils">
      {!entry ? (
        <Empty icon="utensils" title="Nothing planned" detail="Add a dinner to the meal plan in FCC's Kitchen." />
      ) : (
        <div className="kiosk-recipe">
          <strong>{entry.title}</strong>
          <div className="kiosk-recipe__meta">
            {entry.servings ? <span><Icon name="users" size={15} /> {entry.servings} servings</span> : null}
            {next?.cook ? <span><Icon name="user" size={15} /> {next.cook}</span> : null}
            {entry.hasRecipe ? <span><Icon name="utensils" size={15} /> Saved recipe</span> : null}
          </div>
          {entry.notes ? <p>{entry.notes}</p> : null}
          {entry.ingredients.length ? (
            <ul className="kiosk-recipe__ingredients">
              {entry.ingredients.map((ingredient, index) => (
                <li key={`${ingredient}-${index}`}>{ingredient}</li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </Panel>
  );
}

/* -------------------------------- cookbook ------------------------------- */

/** One recipe line as the cook reads it: amount first, then the ingredient. */
function ingredientLine(item: Recipe['ingredients'][number]): string {
  return [item.quantity, item.unit, item.name].filter(Boolean).join(' ');
}

function cookTime(recipe: Recipe): string | null {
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
function CookbookPanel(_props: KioskPanelContext) {
  const [openId, setOpenId] = useState<string | null>(null);
  // Back closes the open recipe first. Only the next Back leaves the kiosk.
  useEffect(() => {
    if (!openId) return;
    const close = (event: Event) => {
      event.preventDefault();
      setOpenId(null);
    };
    window.addEventListener('fcc:kiosk-back', close);
    return () => window.removeEventListener('fcc:kiosk-back', close);
  }, [openId]);
  const list = useResource<RecipeCollection>(
    openId ? null : '/api/recipes?sort=title&limit=48',
    [],
    { scopes: ['recipes'], pollMs: 120_000, cache: false },
  );
  const open = useResource<{ recipe: Recipe }>(openId ? `/api/recipes/${openId}` : null, [openId], {
    scopes: ['recipes'],
    cache: false,
  });

  if (openId) {
    const recipe = open.data?.recipe ?? null;
    return (
      <Panel
        title={recipe?.title ?? 'Recipe'}
        subtitle={recipe?.category || undefined}
        icon="book"
        aside={recipe?.favorite ? 'Favourite' : undefined}
        className="kiosk-panel--cookbook"
      >
        <div className="kiosk-cookbook kiosk-cookbook--open" data-kiosk-pause>
          <button type="button" className="kiosk-cookbook__back" onClick={() => setOpenId(null)} data-focusable>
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
  return (
    <Panel
      title="Cookbook"
      subtitle="Choose a recipe to read it here"
      icon="book"
      aside={`${list.data?.total ?? recipes.length} recipe${(list.data?.total ?? recipes.length) === 1 ? '' : 's'}`}
      className="kiosk-panel--cookbook"
    >
      {recipes.length === 0 ? (
        <Empty icon="book" title="No recipes yet" detail="Add a recipe in FCC's Cookbook and it shows here." />
      ) : (
        <div className="kiosk-list kiosk-cookbook__list">
          {recipes.map((recipe) => (
            <button
              type="button"
              className="kiosk-list__row kiosk-cookbook__row"
              key={recipe.id}
              onClick={() => setOpenId(recipe.id)}
              data-focusable
            >
              <span className="kiosk-list__dot" />
              <span className="kiosk-list__name">{recipe.title}</span>
              <small>{recipe.category || 'Miscellaneous'}</small>
            </button>
          ))}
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
  return (
    <Panel
      title="Budgets & spending"
      subtitle={monthLabel(finance.month)}
      icon="wallet"
      aside={finance.budgetRemainingCents === null ? undefined : `${cents(finance.budgetRemainingCents)} left`}
    >
      <div className="kiosk-finance">
        <div className="kiosk-finance__totals">
          <div><span>Paid this month</span><strong>{cents(finance.confirmedThisMonthCents)}</strong></div>
          <div><span>Due this month</span><strong>{cents(finance.dueThisMonthCents)}</strong></div>
          <div><span>Remaining budget</span><strong>{cents(finance.budgetRemainingCents)}</strong></div>
        </div>
        {finance.dueThisMonthCents > 0 ? (
          <div className="kiosk-budget-overview">
            <div className="kiosk-progress kiosk-progress--lg">
              <span style={{ width: `${Math.min(100, Math.round((finance.confirmedThisMonthCents / finance.dueThisMonthCents) * 100))}%` }} />
            </div>
            <small>
              {Math.min(100, Math.round((finance.confirmedThisMonthCents / finance.dueThisMonthCents) * 100))}% of this month&apos;s bills paid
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
        <div className="kiosk-ambient__now">
          <WeatherIcon
            condition={weather?.condition ?? 'clear'}
            phase={phase}
            size={96}
            title={weather ? WEATHER_LABELS[weather.condition] : 'Weather'}
          />
          <div>
            <strong className="kiosk-ambient__temp">
              {weather?.temperature == null ? '—' : round(weather.temperature)}
              <small>{unit}</small>
            </strong>
            <span>{weather ? WEATHER_LABELS[weather.condition] : 'Weather unavailable'}</span>
            {weather?.stale && weather.available ? <em>Last updated {weather.updatedAt ? timeLabel(weather.updatedAt, timezone) : 'earlier'}</em> : null}
            {weather?.fallback && weather.available ? <em>Backup provider</em> : null}
            {!weather?.available ? <em>No current conditions</em> : null}
          </div>
        </div>
        {weather?.forecast.length ? (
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
          {weather?.precipitation != null ? <span>{weather.precipitation} mm</span> : null}
          {weather ? <span>
            <a href={weather.attributionUrl} target="_blank" rel="noreferrer" tabIndex={-1} data-focus-skip>{weather.providerLabel}</a>
            {' · '}
            <a href={weather.attributionLicenseUrl} target="_blank" rel="noreferrer" tabIndex={-1} data-focus-skip>{weather.attributionLicense}</a>
          </span> : <span>Weather unavailable</span>}
        </div>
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
  const member = personal.rewardsEnabled ? personal.member : null;
  const canAct = Boolean(context.interactive && context.meId != null);
  const choreLimit = compact ? 4 : 9;
  const eventLimit = compact ? 3 : 6;
  return (
    <Panel
      title="My day"
      subtitle={`${done} of ${myChores.length} chores done`}
      icon="user"
      aside={canAct ? 'OK ticks chores' : member ? `${member.available} pts` : undefined}
      className="kiosk-panel--my-day"
    >
      <div className="kiosk-mydays">
        <section className="kiosk-mydays__column">
          <h3>My chores</h3>
          {myChores.length === 0 ? (
            <Empty icon="check" title="Nothing today" detail="No chores are assigned to you today." />
          ) : (
            <div className="kiosk-list">
              {myChores.slice(0, choreLimit).map((chore) => {
                const doneChore = chore.status === 'done' || chore.status === 'awaiting_approval';
                const label = canAct && chore.status !== 'skipped'
                  ? doneChore ? 'Reopen' : 'Complete'
                  : null;
                const busy = context.actionBusy === `chore:${chore.id}`;
                const content = (
                  <>
                    <span className={`kiosk-list__dot ${doneChore ? 'kiosk-list__dot--done' : ''}`}>
                      {doneChore ? <Icon name="check" size={11} /> : null}
                    </span>
                    <span className="kiosk-list__name">{chore.choreTitle}</span>
                    <small>
                      {busy ? 'Saving…' : (
                        <>
                          {chore.occurrenceKey.slice(0, 10) < personal.today ? 'Overdue · ' : ''}
                          {CHORE_LABELS[chore.status] ?? chore.status}
                          {chore.points ? ` · ${chore.points} ${chore.points === 1 ? 'pt' : 'pts'}` : ''}
                        </>
                      )}
                    </small>
                    {label ? <span className="kiosk-chore__action">{label}</span> : null}
                  </>
                );
                return label ? (
                  <button
                    type="button"
                    key={chore.id}
                    className={`kiosk-list__row kiosk-list__row--action ${doneChore ? 'kiosk-list__row--done' : ''}`}
                    onClick={() => context.onChoreAction?.(chore)}
                    disabled={busy}
                    aria-label={`${label} ${chore.choreTitle ?? 'chore'}`}
                    data-focusable
                    data-focus-default
                    data-focus-key={`chore-${chore.id}`}
                  >
                    {content}
                  </button>
                ) : (
                  <div className={`kiosk-list__row ${doneChore ? 'kiosk-list__row--done' : ''}`} key={chore.id}>
                    {content}
                  </div>
                );
              })}
              {myChores.length > choreLimit ? (
                <p className="kiosk-mydays__more">and {myChores.length - choreLimit} more</p>
              ) : null}
            </div>
          )}
        </section>

        {member ? (
          <section className="kiosk-mydays__column">
            <h3>My points</h3>
            <div className="kiosk-points">
              <div><span>Available</span><strong>{member.available} pts</strong></div>
              <div><span>Earned</span><strong>{member.earned} pts</strong></div>
            </div>
            {member.goal ? (
              <>
                <div className="kiosk-goal">
                  <span><Icon name="trophy" size={13} /> {member.goal.title}</span>
                  <strong>{member.available} / {member.goal.cost}</strong>
                </div>
                <div className="kiosk-progress">
                  <span
                    style={{
                      width: `${Math.min(100, Math.round((member.available / member.goal.cost) * 100))}%`,
                    }}
                  />
                </div>
              </>
            ) : (
              <p className="kiosk-mydays__more">Choose a reward goal from your phone.</p>
            )}
          </section>
        ) : null}

        <section className="kiosk-mydays__column">
          <h3>My dates</h3>
          {personal.events.length === 0 ? (
            <Empty icon="calendar" title="Nothing coming up" detail="No events are assigned to you." />
          ) : (
            <div className="kiosk-list">
              {personal.events.slice(0, eventLimit).map((event) => (
                <div className="kiosk-list__row" key={event.occurrenceId}>
                  <span className="kiosk-list__dot" />
                  <span className="kiosk-list__name">{event.title}</span>
                  <small>
                    {relativeDay(event.occurrenceDate, personal.today)}
                    {event.allDay
                      ? ' · All day'
                      : ` · ${timeLabel(event.startsAt, context.timezone, context.settings?.use24Hour)}`}
                  </small>
                </div>
              ))}
            </div>
          )}
        </section>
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
export function pageIsEmpty(page: KioskPage, data: KioskDisplayData | null, personal?: TvPersonalData | null): boolean {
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
      case 'calendar':
        return data.month.events.length === 0;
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
