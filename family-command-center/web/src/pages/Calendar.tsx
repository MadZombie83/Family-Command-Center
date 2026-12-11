import { useMemo, useState } from 'react';
import type {
  CalendarConnection,
  EventOccurrence,
  ImportedOccurrence,
  Profile,
  RecurrenceRule,
} from '../../../shared/types.js';
import { useApp, useResource } from '../lib/store.js';
import { AvatarStack, EmptyState, Panel, Page } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import { EventModal } from '../components/forms.js';
import { addDays, dateLabel, monthLabel, monthStart, relativeDay, timeLabel, todayIn, weekdayShort } from '../lib/format.js';

type View = 'month' | 'week' | 'day' | 'agenda';

interface EventsResponse {
  from: string;
  to: string;
  timezone: string;
  occurrences: EventOccurrence[];
  categories: { id: string; label: string; color: string }[];
  imported: ImportedOccurrence[];
  feeds: { id: string; name: string; color: string }[];
  connections?: CalendarConnection[];
}

/** One row in any calendar view: a household event or an imported one. */
interface CalendarItem {
  key: string;
  title: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  occurrenceDate: string;
  color: string;
  /** Category name, kept for the chips and the row details. */
  categoryLabel?: string;
  location: string | null;
  /** Subscribed calendars are read-only: no edit affordance, no click target. */
  source: string | null;
  recurring: boolean;
  event?: EventOccurrence;
  connectionId?: string;
  externalId?: string;
  writable?: boolean;
}

export function CalendarPage() {
  const { timezone, settings, profiles, can, mutate, notify, readOnly } = useApp();
  const [view, setView] = useState<View>('month');
  const [anchor, setAnchor] = useState(() => todayIn(timezone));
  const [selected, setSelected] = useState(() => todayIn(timezone));
  const [profileFilter, setProfileFilter] = useState<string>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<EventOccurrence | null>(null);

  const range = useMemo(() => {
    if (view === 'month') {
      const first = monthStart(anchor);
      const gridStart = addDays(first, -new Date(`${first}T00:00:00Z`).getUTCDay());
      return { from: addDays(gridStart, -7), to: addDays(gridStart, 48) };
    }
    if (view === 'week') {
      const start = addDays(anchor, -new Date(`${anchor}T00:00:00Z`).getUTCDay());
      return { from: addDays(start, -1), to: addDays(start, 8) };
    }
    if (view === 'day') return { from: anchor, to: anchor };
    return { from: anchor, to: addDays(anchor, 29) };
  }, [view, anchor]);

  const { data, loading, refresh } = useResource<EventsResponse>(
    `/api/events?from=${range.from}&to=${range.to}&profileId=${profileFilter}`,
    [range.from, range.to, profileFilter],
    { scopes: ['calendar', 'dashboard'] },
  );

  const categories = data?.categories ?? settings?.eventCategories ?? [];
  const colorFor = (category: string) => categories.find((c) => c.id === category)?.color ?? '#38bdf8';
  const labelFor = (category: string) => categories.find((c) => c.id === category)?.label ?? category;

  const items = useMemo(() => {
    const list: CalendarItem[] = (data?.occurrences ?? []).map((event) => ({
      key: event.occurrenceId,
      title: event.title,
      startsAt: event.startsAt,
      endsAt: event.endsAt,
      allDay: event.allDay,
      occurrenceDate: event.occurrenceDate,
      color: categories.find((c) => c.id === event.category)?.color ?? '#38bdf8',
      categoryLabel: labelFor(event.category),
      location: event.location,
      source: null,
      recurring: Boolean(event.recurrence),
      event,
    }));
    for (const imported of data?.imported ?? []) {
      list.push({
        key: `ext:${imported.feedId}:${imported.uid}`,
        title: imported.title,
        startsAt: imported.startsAt,
        endsAt: imported.endsAt,
        allDay: imported.allDay,
        occurrenceDate: imported.occurrenceDate,
        color: imported.feedColor,
        location: imported.location,
        source: imported.feedName,
        recurring: false,
        connectionId: imported.feedId,
        externalId: imported.externalId,
        writable: imported.writable,
      });
    }
    list.sort((a, b) => (a.startsAt < b.startsAt ? -1 : a.startsAt > b.startsAt ? 1 : a.title < b.title ? -1 : 1));
    return list;
  }, [data, categories]);

  const byDate = useMemo(() => {
    const map = new Map<string, CalendarItem[]>();
    for (const item of items) {
      const dayItems = map.get(item.occurrenceDate) ?? [];
      dayItems.push(item);
      map.set(item.occurrenceDate, dayItems);
    }
    return map;
  }, [items]);

  const monthGrid = useMemo(() => {
    if (view !== 'month') return [];
    const first = monthStart(anchor);
    const gridStart = addDays(first, -new Date(`${first}T00:00:00Z`).getUTCDay());
    return Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));
  }, [anchor, view]);

  const weekDays = useMemo(() => {
    const start = addDays(anchor, -new Date(`${anchor}T00:00:00Z`).getUTCDay());
    return Array.from({ length: 7 }, (_, index) => addDays(start, index));
  }, [anchor]);

  const shift = (direction: number) => {
    if (view === 'month') {
      const [y, m] = anchor.split('-').map(Number);
      const next = new Date(Date.UTC(y, m - 1 + direction, 1));
      setAnchor(next.toISOString().slice(0, 10));
      setSelected(next.toISOString().slice(0, 10));
    } else if (view === 'week') {
      const next = addDays(anchor, direction * 7);
      setAnchor(next);
      setSelected(next);
    } else if (view === 'day') {
      const next = addDays(anchor, direction);
      setAnchor(next);
      setSelected(next);
    } else {
      setAnchor(addDays(anchor, direction * 30));
    }
  };

  const heading =
    view === 'month'
      ? monthLabel(anchor)
      : view === 'week'
        ? `Week of ${dateLabel(weekDays[0], 'UTC', { month: 'short', day: 'numeric' })}`
        : view === 'day'
          ? dateLabel(anchor, 'UTC', { weekday: 'long', month: 'long', day: 'numeric' })
          : `Next 30 days from ${dateLabel(anchor, 'UTC')}`;

  const openNew = (date?: string) => {
    if (readOnly) {
      notify('TV mode is view-only. Add events from a phone or computer.', 'info');
      return;
    }
    setEditing(null);
    if (date) {
      setSelected(date);
      setAnchor(date);
    }
    setModalOpen(true);
  };

  const openEdit = (occurrence: EventOccurrence) => {
    if (readOnly) {
      notify('TV mode is view-only. Edit events from a phone or computer.', 'info');
      return;
    }
    setEditing(occurrence);
    setModalOpen(true);
  };

  const deleteExternal = async (item: CalendarItem) => {
    if (!item.connectionId || !item.externalId) return;
    if (!window.confirm(`Delete "${item.title}" from ${item.source}?`)) return;
    try {
      await mutate(
        'DELETE',
        `/api/calendar/connections/${item.connectionId}/events/${encodeURIComponent(item.externalId)}`,
      );
      notify('External event deleted', 'success');
      await refresh();
    } catch (err) {
      notify((err as Error).message || 'That external event could not be deleted', 'error');
    }
  };

  const dayItems = byDate.get(selected) ?? [];
  const laterItems = items.filter((item) => item.occurrenceDate > selected);
  const syncedOutsideRange =
    data && data.imported.length === 0
      ? (data.connections ?? []).filter((connection) => connection.eventCount > 0)
      : [];
  const syncedOutsideRangeCount = syncedOutsideRange.reduce((total, connection) => total + connection.eventCount, 0);
  const syncedOutsideRangeLabel =
    syncedOutsideRange.length === 1
      ? `${syncedOutsideRange[0].name} has`
      : `${syncedOutsideRange.map((connection) => connection.name).join(', ')} have`;

  return (
    <div className="page">
      <Page
        title="Calendar"
        subtitle="Shared household schedule across every screen"
        icon="calendar"
        help="calendar"
        actions={
          <div className="cal-toolbar">
            <div className="chip-row">
              <button
                className={`chip ${profileFilter === 'all' ? 'chip--active' : ''}`}
                onClick={() => setProfileFilter('all')}
                data-focusable
              >
                <Icon name="check" size={13} /> All
              </button>
              {profiles.map((profile) => (
                <button
                  key={profile.id}
                  className={`chip ${profileFilter === profile.id ? 'chip--active' : ''}`}
                  onClick={() => setProfileFilter(profile.id)}
                  data-focusable
                >
                  <span>{profile.avatar}</span> {profile.displayName}
                </button>
              ))}
            </div>
          </div>
        }
      />

      <div className="calendar-layout">
        <Panel
          title={heading}
          subtitle={`${view === 'month' ? 'Month' : view === 'week' ? 'Week' : view === 'day' ? 'Day' : 'Agenda'} view${
            loading ? ' · updating…' : ''
          }`}
          icon="calendar"
          accent="blue"
          flush
          action={
            <div className="row gap-6">
              <button className="btn btn--icon btn--sm" onClick={() => shift(-1)} aria-label="Previous" data-focusable>
                <Icon name="chevronLeft" size={15} />
              </button>
              <button
                className="btn btn--sm"
                onClick={() => {
                  const today = todayIn(timezone);
                  setAnchor(today);
                  setSelected(today);
                }}
                data-focusable
              >
                Today
              </button>
              <button className="btn btn--icon btn--sm" onClick={() => shift(1)} aria-label="Next" data-focusable>
                <Icon name="chevronRight" size={15} />
              </button>
            </div>
          }
          foot={
            <>
              <div className="tabs" style={{ marginBottom: 8 }}>
                {(['month', 'week', 'day', 'agenda'] as View[]).map((option) => (
                  <button
                    key={option}
                    className={`tab ${view === option ? 'tab--active' : ''}`}
                    onClick={() => setView(option)}
                    data-focusable
                  >
                    {option[0].toUpperCase() + option.slice(1)}
                  </button>
                ))}
              </div>
              <div className="cal-legend">
                {categories.map((category) => (
                  <span key={category.id} className="cal-legend__item" style={{ color: category.color }}>
                    <span className="cal-legend__dot" /> {category.label}
                  </span>
                ))}
                {(data?.feeds ?? []).map((feed) => (
                  <span key={feed.id} className="cal-legend__item" style={{ color: feed.color }}>
                    <span className="cal-legend__dot cal-legend__dot--hollow" /> {feed.name}
                  </span>
                ))}
              </div>
            </>
          }
        >
          {syncedOutsideRange.length ? (
            <div className="banner" style={{ margin: '12px 12px 0' }}>
              <Icon name="alert" size={15} />
              <span>
                {syncedOutsideRangeLabel} {syncedOutsideRangeCount} synced event
                {syncedOutsideRangeCount === 1 ? '' : 's'}, but none fall between {range.from} and {range.to}. Use the
                month arrows to find them, or open <a href="/settings">Settings → Connections</a> to sync the calendar
                or choose Add all.
              </span>
            </div>
          ) : null}
          {view === 'month' ? (
            <div className="cal-grid">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day) => (
                <div key={day} className="cal-weekday">
                  {day}
                </div>
              ))}
              {monthGrid.map((date) => {
                const dateItems = byDate.get(date) ?? [];
                const outside = date.slice(0, 7) !== anchor.slice(0, 7);
                return (
                  <button
                    key={date}
                    className={`cal-cell ${outside ? 'cal-cell--outside' : ''} ${
                      date === todayIn(timezone) ? 'cal-cell--today' : ''
                    } ${date === selected ? 'cal-cell--selected' : ''}`}
                    onClick={() => setSelected(date)}
                    onDoubleClick={() => (readOnly ? undefined : openNew(date))}
                    data-focusable
                  >
                    <span className="cal-cell__num">{Number(date.slice(8, 10))}</span>
                    {dateItems.slice(0, 3).map((item) => (
                      <span
                        key={item.key}
                        className={`cal-event ${item.source ? 'cal-event--external' : ''}`}
                        style={{ ['--dot' as string]: item.color }}
                        title={`${item.title}${item.categoryLabel ? ` · ${item.categoryLabel}` : ''}${item.source ? ` · from ${item.source}` : item.recurring ? ' (repeats)' : ''}`}
                      >
                        {item.title}
                      </span>
                    ))}
                    {dateItems.length > 3 ? (
                      <span className="cal-event" style={{ borderLeftColor: 'transparent', color: 'var(--muted)' }}>
                        +{dateItems.length - 3} more
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ) : null}

          {view === 'week' ? (
            <div className="week-grid">
              {weekDays.map((date) => (
                <div key={date} className={`week-col ${date === todayIn(timezone) ? 'week-col--today' : ''}`}>
                  <div className="week-col__head">
                    {weekdayShort(date)} {Number(date.slice(8, 10))}
                  </div>
                  {(byDate.get(date) ?? []).map((item) =>
                    item.event ? (
                      <button
                        key={item.key}
                        className="week-event"
                        style={{ ['--dot' as string]: item.color }}
                        onClick={() => openEdit(item.event!)}
                        data-focusable
                      >
                        <div style={{ fontWeight: 700 }}>
                          {item.allDay ? 'All day' : timeLabel(item.startsAt, timezone, settings?.use24Hour)}
                        </div>
                        <div>{item.title}</div>
                      </button>
                    ) : (
                      <div
                        key={item.key}
                        className="week-event week-event--external"
                        style={{ ['--dot' as string]: item.color }}
                        title={`${item.title} · from ${item.source}`}
                      >
                        <div style={{ fontWeight: 700 }}>
                          {item.allDay ? 'All day' : timeLabel(item.startsAt, timezone, settings?.use24Hour)}
                        </div>
                        <div>{item.title}</div>
                      </div>
                    ),
                  )}
                  {(byDate.get(date) ?? []).length === 0 ? (
                    <div style={{ fontSize: 11, color: 'var(--muted-2)', textAlign: 'center', paddingTop: 8 }}>—</div>
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}

          {view === 'day' ? (
            <div style={{ padding: 12 }}>
              {dayItems.length === 0 ? (
                <EmptyState icon="calendar" title="Nothing scheduled" hint="Add an event for this day." />
              ) : (
                dayItems.map((item) => (
                  <CalendarRow
                    key={item.key}
                    item={item}
                    timezone={timezone}
                    use24Hour={settings?.use24Hour}
                    profiles={profiles}
                    onOpen={readOnly ? undefined : openEdit}
                    onDeleteExternal={can('edit_other_events') ? deleteExternal : undefined}
                  />
                ))
              )}
            </div>
          ) : null}

          {view === 'agenda' ? (
            <div style={{ padding: '4px 12px 12px' }}>
              {Array.from({ length: 30 }, (_, index) => addDays(anchor, index))
                .filter((date) => (byDate.get(date) ?? []).length > 0)
                .map((date) => (
                  <div key={date} className="agenda-day">
                    <div className="agenda-day__head">
                      {relativeDay(date, todayIn(timezone))} ·{' '}
                      {dateLabel(date, 'UTC', { weekday: 'short', month: 'short', day: 'numeric' })}
                    </div>
                    {(byDate.get(date) ?? []).map((item) => (
                      <CalendarRow
                        key={item.key}
                        item={item}
                        timezone={timezone}
                        use24Hour={settings?.use24Hour}
                        profiles={profiles}
                        onOpen={readOnly ? undefined : openEdit}
                        onDeleteExternal={can('edit_other_events') ? deleteExternal : undefined}
                        compact
                      />
                    ))}
                  </div>
                ))}
              {items.length === 0 ? <EmptyState icon="calendar" title="Nothing in the next 30 days" /> : null}
            </div>
          ) : null}
        </Panel>

        <div className="stack gap-12">
          <Panel
            title={dateLabel(selected, 'UTC', { weekday: 'long', month: 'short', day: 'numeric' })}
            subtitle={`${dayItems.length} event${dayItems.length === 1 ? '' : 's'}`}
            icon="clock"
            accent="purple"
            scroll
            action={
              can('create_events') ? (
                <button className="panel__action" onClick={() => openNew(selected)} data-focusable>
                  <Icon name="plus" size={13} /> Add
                </button>
              ) : null
            }
          >
            {dayItems.length === 0 ? <EmptyState icon="sun" title="A free day" hint="No appointments scheduled." /> : null}
            {dayItems.map((item) => (
              <CalendarRow
                key={item.key}
                item={item}
                timezone={timezone}
                use24Hour={settings?.use24Hour}
                profiles={profiles}
                onOpen={readOnly ? undefined : openEdit}
                onDeleteExternal={can('edit_other_events') ? deleteExternal : undefined}
                detailed
              />
            ))}
          </Panel>

          <Panel title="Coming up" subtitle="Next 3 important events" icon="calendar" accent="blue" scroll>
            {laterItems.slice(0, 5).map((item) =>
              item.event ? (
                <button
                  key={item.key}
                  className="row-item row-item--selectable"
                  onClick={() => openEdit(item.event!)}
                  data-focusable
                >
                  <span className="cal-cell__num" style={{ background: 'rgba(var(--accent-rgb), 0.22)', width: 40 }}>
                    {weekdayShort(item.occurrenceDate)}
                    <small style={{ fontSize: 9 }}>{Number(item.occurrenceDate.slice(8, 10))}</small>
                  </span>
                  <div className="row-item__main">
                    <div className="row-item__title">{item.title}</div>
                    <div className="row-item__meta">
                      {item.allDay ? 'All day' : timeLabel(item.startsAt, timezone, settings?.use24Hour)}
                      {item.location ? ` · ${item.location}` : ''}
                    </div>
                  </div>
                  <AvatarStack ids={item.event.participantIds.slice(0, 2)} profiles={profiles} />
                </button>
              ) : (
                <div key={item.key} className="row-item row-item--external">
                  <span className="cal-cell__num" style={{ background: 'rgba(var(--accent-rgb), 0.22)', width: 40 }}>
                    {weekdayShort(item.occurrenceDate)}
                    <small style={{ fontSize: 9 }}>{Number(item.occurrenceDate.slice(8, 10))}</small>
                  </span>
                  <div className="row-item__main">
                    <div className="row-item__title">{item.title}</div>
                    <div className="row-item__meta">
                      {item.allDay ? 'All day' : timeLabel(item.startsAt, timezone, settings?.use24Hour)} · {item.source}
                    </div>
                  </div>
                </div>
              ),
            )}
            {laterItems.length === 0 ? <EmptyState icon="calendar" title="Nothing further ahead" /> : null}
          </Panel>
        </div>
      </div>

      <div className="action-bar">
              <button
                className="action-bar__btn action-bar__btn--blue"
                onClick={() => openNew(selected)}
                disabled={!can('create_events') || readOnly}
                data-focusable
              >
          <Icon name="calendar" size={20} /> Add Event
        </button>
        <button className="action-bar__btn action-bar__btn--green" onClick={() => setView(view === 'month' ? 'week' : 'month')} data-focusable>
          <Icon name="list" size={20} /> Switch to {view === 'month' ? 'Week' : 'Month'} View
        </button>
        <button
          className="action-bar__btn action-bar__btn--purple"
          onClick={() => {
            setView('agenda');
            setAnchor(todayIn(timezone));
          }}
          data-focusable
        >
          <Icon name="list" size={20} /> Open Family Agenda
        </button>
      </div>

      <EventModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onSaved={() => void refresh()}
        defaultDate={selected}
        event={editing}
      />
    </div>
  );
}

function CalendarRow({
  item,
  timezone,
  use24Hour,
  profiles,
  onOpen,
  onDeleteExternal,
  compact = false,
  detailed = false,
}: {
  item: CalendarItem;
  timezone: string;
  use24Hour?: boolean;
  profiles: Profile[];
  onOpen?: (event: EventOccurrence) => void;
  onDeleteExternal?: (item: CalendarItem) => void;
  compact?: boolean;
  detailed?: boolean;
}) {
  const main = (
    <>
      <span className="row-item__bar" style={{ ['--bar' as string]: item.color }} />
      <span className="row-item__time">
        {item.allDay ? 'All day' : timeLabel(item.startsAt, timezone, use24Hour)}
      </span>
      <div className="row-item__main">
        <div className="row-item__title">{item.title}</div>
        <div className="row-item__meta">
          {item.source
            ? `From ${item.source}`
            : [item.categoryLabel, item.location].filter(Boolean).join(' · ')}
          {!item.source && detailed && item.recurring ? <span> · Repeats</span> : null}
        </div>
        {detailed && !compact ? (
          <div className="row-item__meta">
            {item.source ? (
              <span className="pill pill--muted" style={{ borderColor: item.color, color: item.color }}>
                Read-only
              </span>
            ) : null}
            {item.event && !item.source ? (
              <span className="pill pill--muted" style={{ borderColor: item.color, color: item.color }}>
                {item.categoryLabel ?? item.event.category}
              </span>
            ) : null}
            {item.event?.recurrence ? <RecurrenceBadge rule={item.event.recurrence} /> : null}
          </div>
        ) : null}
      </div>
      {item.source ? null : item.event ? <AvatarStack ids={item.event.participantIds} profiles={profiles} /> : null}
    </>
  );

  if (!item.event || !onOpen) {
    return (
      <div className={item.event ? 'row-item' : 'row-item row-item--external'}>
        {main}
        {item.writable && onDeleteExternal ? (
          <button
            className="btn btn--sm btn--ghost"
            onClick={() => onDeleteExternal(item)}
            title={`Delete from ${item.source}`}
            aria-label={`Delete ${item.title} from ${item.source}`}
            data-focusable
          >
            <Icon name="trash" size={14} />
          </button>
        ) : null}
      </div>
    );
  }
  return (
    <button className="row-item row-item--selectable" onClick={() => onOpen(item.event!)} data-focusable>
      {main}
    </button>
  );
}

function RecurrenceBadge({ rule }: { rule: RecurrenceRule }) {
  const detail =
    rule.freq === 'WEEKLY'
      ? 'Weekly'
      : rule.freq === 'DAILY'
        ? 'Daily'
        : rule.freq === 'MONTHLY'
          ? 'Monthly'
          : 'Yearly';
  return (
    <span className="pill pill--muted">
      <Icon name="repeat" size={11} /> {detail}
    </span>
  );
}
