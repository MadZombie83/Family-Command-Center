import { useEffect, useMemo, useState } from 'react';
import type { TripPackingItem, TripTask } from '../../../shared/types.js';
import { useApp, useResource } from '../lib/store.js';
import { Avatar, EmptyState, Field, Modal, Page, Panel, Stat, Tabs, TripArt } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import { addDays, cents, dateLabel, relativeDay, todayIn } from '../lib/format.js';

interface TripSummary {
  trip: {
    id: string;
    title: string;
    destination: string;
    startDate: string;
    endDate: string;
    notes: string | null;
    budgetCents: number;
    participantIds: string[];
    status: string;
  };
  days: number;
  packed: number;
  total: number;
  percent: number;
  reservations: { total: number; confirmed: number };
  plannedCents: number;
}

interface TripDetail {
  trip: TripSummary['trip'];
  itinerary: {
    id: string;
    date: string;
    time: string | null;
    title: string;
    notes: string | null;
    isReservation: boolean;
    confirmation: string | null;
    costCents: number;
    budgetCategory: string;
  }[];
  packing: TripPackingItem[];
  tasks: TripTask[];
  meals: { id: string; date: string; mealType: string; title: string; assignedTo: string | null }[];
  budget: { plannedCents: number; limitCents: number; lines: { category: string; amountCents: number }[] };
  packingStats: {
    total: number;
    packed: number;
    needToBuy: number;
    percent: number;
    byCategory: { category: string; total: number; packed: number }[];
    byPerson: { profileId: string; total: number; packed: number }[];
  };
  reservations: { total: number; confirmed: number };
  days: number;
}

export function TripsPage() {
  const { mutate, notify, profiles, timezone, can, readOnly } = useApp();
  const today = todayIn(timezone);
  const { data: list, refresh: refreshList } = useResource<{ trips: TripSummary[]; today: string }>('/api/trips', [], {
    scopes: ['trips'],
  });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const activeId = selectedId ?? list?.trips[0]?.trip.id ?? null;
  const { data: detail, refresh } = useResource<TripDetail>(activeId ? `/api/trips/${activeId}` : null, [activeId], {
    scopes: ['trips'],
  });
  const { data: templates } = useResource<{ templates: { id: string; name: string }[] }>('/api/packing-templates', [], {
    scopes: [],
  });

  const [newOpen, setNewOpen] = useState(false);
  const [tripForm, setTripForm] = useState({
    title: '',
    destination: '',
    startDate: addDays(today, 14),
    endDate: addDays(today, 18),
    budget: '',
    templateId: '',
  });
  const [packingName, setPackingName] = useState('');
  const [packingCategory, setPackingCategory] = useState('Miscellaneous');
  const [packingTab, setPackingTab] = useState<'all' | 'person' | 'category'>('all');
  const [itineraryTab, setItineraryTab] = useState<'itinerary' | 'reservations'>('itinerary');
  const [taskModal, setTaskModal] = useState(false);
  const [taskForm, setTaskForm] = useState({ title: '', assignedTo: '' });
  const [mealForm, setMealForm] = useState({ date: '', title: '', assignedTo: '' });

  useEffect(() => {
    setSelectedId(null);
  }, [list?.trips.length]);

  const trip = detail?.trip;
  const canEditTrip = can('create_events') && !readOnly;
  const daysUntil = trip
    ? Math.round((Date.parse(`${trip.startDate}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000)
    : 0;
  const personById = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  const refreshAll = async () => {
    await refresh();
    await refreshList();
  };

  const createTrip = async () => {
    if (readOnly) {
      notify('TV mode is view-only. Plan trips from a phone or computer.', 'info');
      return;
    }
    await mutate('POST', '/api/trips', {
      title: tripForm.title,
      destination: tripForm.destination,
      startDate: tripForm.startDate,
      endDate: tripForm.endDate,
      budgetCents: Math.round(Number(tripForm.budget || 0) * 100),
      participantIds: profiles.filter((p) => p.role !== 'guest').map((p) => p.id),
      templateId: tripForm.templateId || undefined,
    });
    notify('Trip created — it is on the calendar too', 'success');
    setNewOpen(false);
    setTripForm({ title: '', destination: '', startDate: addDays(today, 14), endDate: addDays(today, 18), budget: '', templateId: '' });
    await refreshAll();
  };

  const addPacking = async () => {
    if (readOnly) {
      notify('TV mode is view-only. Edit packing lists from a phone or computer.', 'info');
      return;
    }
    if (!activeId || !packingName.trim()) return;
    await mutate('POST', `/api/trips/${activeId}/packing`, { name: packingName, category: packingCategory });
    setPackingName('');
    await refresh();
  };

  const updatePacking = async (item: TripPackingItem, patch: Partial<TripPackingItem> & { version?: number }) => {
    if (readOnly) {
      notify('TV mode is view-only. Edit packing lists from a phone or computer.', 'info');
      return;
    }
    await mutate('PATCH', `/api/trips/packing/${item.id}`, { ...patch, version: item.version });
    await refresh();
  };

  const toShopping = async (item: TripPackingItem) => {
    if (readOnly) return;
    await mutate('POST', `/api/trips/packing/${item.id}/to-shopping`);
    notify(`${item.name} added to the shopping list`, 'success');
    await refresh();
  };

  const applyTemplate = async (templateId: string) => {
    if (readOnly) return;
    if (!activeId) return;
    const result = await mutate<{ added: number }>('POST', `/api/trips/${activeId}/template`, { templateId });
    notify(`${result.added ?? 0} items added to the packing list`, 'success');
    await refresh();
  };

  const deleteTripRecord = async (path: string): Promise<boolean> => {
    try {
      await mutate('DELETE', path);
      return true;
    } catch {
      // mutate already shows the server error.
      return false;
    }
  };

  const removeTrip = async () => {
    if (!activeId || !trip || !canEditTrip) return;
    if (!window.confirm(`Delete “${trip.title}”? Its calendar event, itinerary, packing list, tasks and meals are removed too.`)) return;
    if (!(await deleteTripRecord(`/api/trips/${activeId}`))) return;
    notify('Trip deleted', 'success');
    setSelectedId(null);
    await refreshAll();
  };

  const removeItinerary = async (item: TripDetail['itinerary'][number]) => {
    if (!canEditTrip) return;
    if (!window.confirm(`Delete “${item.title}” from the itinerary?`)) return;
    if (await deleteTripRecord(`/api/trips/itinerary/${item.id}`)) await refresh();
  };

  const removePacking = async (item: TripPackingItem) => {
    if (!canEditTrip) return;
    if (!window.confirm(`Delete “${item.name}” from the packing list?`)) return;
    if (await deleteTripRecord(`/api/trips/packing/${item.id}`)) await refresh();
  };

  const removeTask = async (task: TripTask) => {
    if (!canEditTrip) return;
    if (!window.confirm(`Delete the task “${task.title}”?`)) return;
    if (await deleteTripRecord(`/api/trips/tasks/${task.id}`)) await refresh();
  };

  const removeMeal = async (meal: TripDetail['meals'][number]) => {
    if (!canEditTrip) return;
    if (!window.confirm(`Delete “${meal.title}” from the trip meals?`)) return;
    if (await deleteTripRecord(`/api/trips/meals/${meal.id}`)) await refresh();
  };

  const itineraryItems = (detail?.itinerary ?? []).filter((item) => (itineraryTab === 'reservations' ? item.isReservation : true));
  const packingGroups = useMemo(() => {
    if (!detail) return [];
    if (packingTab === 'category') {
      return detail.packingStats.byCategory.map((group) => ({
        key: group.category,
        label: group.category,
        items: detail.packing.filter((item) => item.category === group.category),
      }));
    }
    if (packingTab === 'person') {
      return [...detail.packingStats.byPerson.map((group) => ({
        key: group.profileId,
        label: personById.get(group.profileId)?.displayName ?? 'Someone',
        items: detail.packing.filter((item) => item.assignedTo === group.profileId),
      })), {
        key: 'unassigned',
        label: 'Unassigned',
        items: detail.packing.filter((item) => !item.assignedTo),
      }];
    }
    return [{ key: 'all', label: 'All items', items: detail.packing }];
  }, [detail, packingTab, personById]);

  return (
    <div className="page">
      <Page
        title="Trips & Events"
        subtitle="Plan the trip once — itinerary, packing, meals and budget stay together"
        icon="compass"
        help="trips"
        actions={
          <div className="chip-row">
            {(list?.trips ?? []).map((summary) => (
              <button
                key={summary.trip.id}
                className={`chip ${activeId === summary.trip.id ? 'chip--active' : ''}`}
                onClick={() => setSelectedId(summary.trip.id)}
                data-focusable
              >
                {summary.trip.title}
              </button>
            ))}
            <button className="btn btn--sm btn--primary" onClick={() => setNewOpen(true)} disabled={readOnly} data-focusable>
              <Icon name="plus" size={14} /> New trip
            </button>
          </div>
        }
            />

      {(list?.trips ?? []).length === 0 ? (
        <Panel title="No trips planned" subtitle="Camping, vacations, road trips and family gatherings" icon="compass" accent="teal">
          <EmptyState icon="compass" title="Plan your first trip" hint="Packing lists, itinerary, meals and a budget in one place." />
          <button className="btn btn--primary" onClick={() => setNewOpen(true)} disabled={readOnly} data-focusable>
            <Icon name="plus" size={15} /> Create a trip
          </button>
        </Panel>
      ) : null}

      {trip && detail ? (
        <>
          <div className="stat-row">
            <Stat
              icon="calendar"
              accent="blue"
              label={daysUntil >= 0 ? 'Days until trip' : 'Trip length'}
              value={daysUntil >= 0 ? daysUntil : detail.days}
              sub={`${dateLabel(trip.startDate, 'UTC', { weekday: 'short' })} – ${dateLabel(trip.endDate, 'UTC', { weekday: 'short' })}`}
            />
            <Stat
              icon="check"
              accent="green"
              label="Reservations"
              value={`${detail.reservations.confirmed} / ${detail.reservations.total}`}
              sub={detail.reservations.total === detail.reservations.confirmed ? 'All confirmed' : 'Confirm the rest'}
            />
            <Stat
              icon="package"
              accent="purple"
              label="Packed"
              value={`${detail.packingStats.percent}%`}
              sub={`${detail.packingStats.packed} of ${detail.packingStats.total} items`}
              progress={detail.packingStats.percent}
            />
            <Stat
              icon="wallet"
              accent="amber"
              label="Trip budget"
              value={cents(detail.budget.plannedCents)}
              sub={`of ${cents(detail.budget.limitCents)} planned`}
              progress={detail.budget.limitCents ? Math.round((detail.budget.plannedCents / detail.budget.limitCents) * 100) : 0}
            />
          </div>

          <div className="trip-hero">
            <div className="trip-hero__art">
              <TripArt className="" />
            </div>
            <div>
              <div className="trip-hero__title">
                <Icon name="tent" size={22} /> {trip.title}
              </div>
              <div className="trip-hero__meta">
                <span>
                  <Icon name="mapPin" size={14} /> {trip.destination}
                </span>
                <span>
                  <Icon name="calendar" size={14} /> {dateLabel(trip.startDate, 'UTC')} – {dateLabel(trip.endDate, 'UTC')} ({detail.days}{' '}
                  days)
                </span>
                <span>
                  <Icon name="users" size={14} /> {trip.participantIds.length} going
                </span>
              </div>
              {trip.notes ? (
                <p className="muted" style={{ fontSize: 12.5, marginTop: 8, maxWidth: 620 }}>
                  {trip.notes}
                </p>
              ) : null}
              {canEditTrip ? (
                <button className="btn btn--sm btn--ghost" style={{ marginTop: 10 }} onClick={() => void removeTrip()} data-focusable aria-label={`Delete trip ${trip.title}`}>
                  <Icon name="trash" size={14} /> Delete trip
                </button>
              ) : null}
            </div>
            <div className="trip-countdown">
              <div className="trip-countdown__value">{daysUntil >= 0 ? daysUntil : '•'}</div>
              <div className="trip-countdown__label">{daysUntil >= 0 ? 'Until trip' : 'Underway'}</div>
            </div>
          </div>

          <div className="three-col">
            <Panel
              title="Itinerary & Reservations"
              subtitle={`${detail.itinerary.filter((i) => i.isReservation).length} reservations`}
              icon="calendar"
              accent="blue"
              scroll
              tall
              foot={
                <button className="btn btn--sm btn--block" onClick={() => setNewOpen(false)} data-focusable>
                  <Icon name="plus" size={14} /> Add from the trip calendar
                </button>
              }
            >
              <Tabs
                value={itineraryTab}
                onChange={setItineraryTab}
                options={[
                  { value: 'itinerary', label: 'Itinerary' },
                  { value: 'reservations', label: 'Reservations' },
                ]}
              />
              <div style={{ marginTop: 8 }}>
                {itineraryItems.length === 0 ? <EmptyState icon="calendar" title="Nothing planned yet" /> : null}
                {itineraryItems.map((item) => (
                  <div key={item.id} className="itinerary-item">
                    <div className="itinerary-item__date">
                      {relativeDay(item.date, today)}
                      <div className="muted">{item.time ?? ''}</div>
                    </div>
                    <div className={`itinerary-item__dot ${item.isReservation ? 'itinerary-item__dot--active' : ''}`} />
                    <div>
                      <div className="row gap-6">
                        <span className="itinerary-item__title">{item.title}</span>
                        {item.isReservation ? <span className="pill pill--done">Reserved</span> : null}
                      </div>
                      <div className="itinerary-item__meta">{item.notes ?? (item.confirmation ? `Confirmation ${item.confirmation}` : '')}</div>
                    </div>
                    {item.costCents > 0 || canEditTrip ? (
                      <div className="row gap-6" style={{ alignItems: 'center' }}>
                        {item.costCents > 0 ? <span className="num" style={{ fontSize: 12 }}>{cents(item.costCents)}</span> : null}
                        {canEditTrip ? (
                          <button className="btn btn--icon btn--sm btn--ghost" onClick={() => void removeItinerary(item)} aria-label={`Delete itinerary item ${item.title}`} title="Delete itinerary item" data-focusable>
                            <Icon name="trash" size={13} />
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
            </Panel>

            <Panel
              title="Packing Checklist"
              subtitle={`${detail.packingStats.packed} of ${detail.packingStats.total} packed · ${detail.packingStats.needToBuy} to buy`}
              icon="package"
              accent="purple"
              scroll
              tall
              action={
                <select
                  className="select"
                  style={{ height: 30, width: 140, fontSize: 12 }}
                  value=""
                  onChange={(e) => {
                    if (e.target.value) void applyTemplate(e.target.value);
                  }}
                  disabled={readOnly}
                  data-focusable
                >
                  <option value="">Use a template…</option>
                  {(templates?.templates ?? []).map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name}
                    </option>
                  ))}
                </select>
              }
              foot={
                <div className="row gap-8">
                  <input
                    className="input"
                    style={{ height: 34 }}
                    placeholder="Add an item…"
                    value={packingName}
                    onChange={(e) => setPackingName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void addPacking();
                    }}
                    disabled={readOnly}
                    data-focusable
                  />
                  <input
                    className="input"
                    style={{ height: 34, width: 130 }}
                    value={packingCategory}
                    onChange={(e) => setPackingCategory(e.target.value)}
                    placeholder="Category"
                    disabled={readOnly}
                    data-focusable
                  />
                  <button className="btn btn--sm btn--primary" onClick={() => void addPacking()} disabled={readOnly} data-focusable>
                    <Icon name="plus" size={14} />
                  </button>
                </div>
              }
            >
              <Tabs
                value={packingTab}
                onChange={setPackingTab}
                options={[
                  { value: 'all', label: 'All items' },
                  { value: 'person', label: 'By person' },
                  { value: 'category', label: 'By category' },
                ]}
              />
              <div style={{ marginTop: 8 }}>
                {packingTab === 'person'
                  ? (detail.packingStats.byPerson ?? []).map((group) => {
                      const person = personById.get(group.profileId);
                      return (
                        <div key={group.profileId} className="row gap-8" style={{ padding: '8px 6px' }}>
                          <Avatar profile={person} size="sm" />
                          <span style={{ fontSize: 12.5, fontWeight: 650 }}>{person?.displayName}</span>
                          <span className="muted" style={{ fontSize: 11.5 }}>
                            {group.packed}/{group.total}
                          </span>
                          <div className="spacer" />
                          <div className="progress" style={{ width: 80 }}>
                            <div className="progress__fill" style={{ width: `${group.total ? (group.packed / group.total) * 100 : 0}%` }} />
                          </div>
                        </div>
                      );
                    })
                  : null}
                {packingGroups.map((group) => (
                  <div key={group.key}>
                    {packingTab !== 'all' ? (
                      <div className="section-title">
                        {group.label} · {group.items.filter((i) => i.packed).length}/{group.items.length}
                      </div>
                    ) : null}
                    {group.items.map((item) => (
                      <div key={item.id} className="row-item" style={{ padding: '5px 6px' }}>
                        <button
                          className={`checkbox ${item.packed ? 'checkbox--checked' : ''}`}
                          onClick={() => void updatePacking(item, { packed: !item.packed })}
                          aria-label={`Toggle ${item.name}`}
                          disabled={readOnly}
                          data-focusable
                        >
                          {item.packed ? <Icon name="check" size={12} /> : null}
                        </button>
                        <div className="row-item__main">
                          <div className={`row-item__title ${item.packed ? 'line-through' : ''}`} style={{ fontSize: 13 }}>
                            {item.name}
                            {item.quantity ? <span className="muted"> · {item.quantity}</span> : null}
                          </div>
                          <div className="row-item__meta">
                            {item.category}
                            {item.groceryItemId ? <span>· on shopping list</span> : null}
                          </div>
                        </div>
                        {item.needToBuy && !item.groceryItemId ? (
                          <button className="btn btn--sm" onClick={() => void toShopping(item)} title="Add to shopping list" disabled={readOnly} data-focusable>
                            <Icon name="cart" size={13} />
                          </button>
                        ) : null}
                        <select
                          className="select"
                          style={{ width: 92, height: 28, fontSize: 11, paddingRight: 22 }}
                          value={item.assignedTo ?? ''}
                          onChange={(e) => void updatePacking(item, { assignedTo: e.target.value || null })}
                          disabled={readOnly}
                          data-focusable
                        >
                          <option value="">Who?</option>
                          {profiles.map((profile) => (
                            <option key={profile.id} value={profile.id}>
                              {profile.displayName}
                            </option>
                          ))}
                        </select>
                        {canEditTrip ? (
                          <button className="btn btn--icon btn--sm btn--ghost" onClick={() => void removePacking(item)} aria-label={`Delete packing item ${item.name}`} title="Delete packing item" data-focusable>
                            <Icon name="trash" size={13} />
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </Panel>

            <div className="stack gap-12">
              <Panel title="Responsibilities" subtitle="Who is taking care of what" icon="users" accent="amber" scroll>
                {detail.tasks.length === 0 ? <EmptyState icon="list" title="Nothing assigned yet" /> : null}
                {detail.tasks.map((task) => {
                  const owner = personById.get(task.assignedTo ?? '');
                  return (
                    <div key={task.id} className="row-item" style={{ padding: '6px 8px' }}>
                      <button
                        className={`checkbox ${task.done ? 'checkbox--checked' : ''}`}
                        onClick={() => void mutate('PATCH', `/api/trips/tasks/${task.id}`, { done: !task.done }).then(refresh)}
                        aria-label={`Toggle ${task.title}`}
                        disabled={readOnly}
                        data-focusable
                      >
                        {task.done ? <Icon name="check" size={12} /> : null}
                      </button>
                      <div className="row-item__main">
                        <div className={`row-item__title ${task.done ? 'line-through' : ''}`} style={{ fontSize: 13 }}>
                          {task.title}
                        </div>
                        <div className="row-item__meta">
                          <Avatar profile={owner} size="sm" /> {owner?.displayName ?? 'Unassigned'}
                        </div>
                      </div>
                      {task.assignedTo ? <span className="pill pill--done">{task.done ? 'Done' : 'Assigned'}</span> : <span className="pill pill--todo">Open</span>}
                      {canEditTrip ? (
                        <button className="btn btn--icon btn--sm btn--ghost" onClick={() => void removeTask(task)} aria-label={`Delete trip task ${task.title}`} title="Delete trip task" data-focusable>
                          <Icon name="trash" size={13} />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
                <button className="btn btn--sm btn--block" style={{ marginTop: 6 }} onClick={() => setTaskModal(true)} disabled={readOnly} data-focusable>
                  <Icon name="plus" size={14} /> Assign a task
                </button>
              </Panel>

              <Panel title="Meals" subtitle={`${detail.meals.length} planned`} icon="utensils" accent="green" scroll>
                {detail.meals.length === 0 ? <EmptyState icon="utensils" title="No trip menu yet" /> : null}
                {detail.meals.map((meal) => (
                  <div key={meal.id} className="row-item" style={{ padding: '6px 8px' }}>
                    <span className="row-item__time" style={{ minWidth: 40, fontSize: 11 }}>
                      {relativeDay(meal.date, trip.startDate)}
                    </span>
                    <div className="row-item__main">
                      <div className="row-item__title" style={{ fontSize: 12.5 }}>
                        {meal.title}
                      </div>
                      <div className="row-item__meta">
                        {meal.mealType} · {personById.get(meal.assignedTo ?? '')?.displayName ?? 'anyone'}
                      </div>
                    </div>
                    {canEditTrip ? (
                      <button className="btn btn--icon btn--sm btn--ghost" onClick={() => void removeMeal(meal)} aria-label={`Delete trip meal ${meal.title}`} title="Delete trip meal" data-focusable>
                        <Icon name="trash" size={13} />
                      </button>
                    ) : null}
                  </div>
                ))}
                <div className="quick-add">
                  <input
                    className="input"
                    placeholder="Add a meal…"
                    value={mealForm.title}
                    onChange={(e) => setMealForm({ ...mealForm, title: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && mealForm.title.trim()) {
                        void mutate('POST', `/api/trips/${activeId}/meals`, {
                          date: trip.startDate,
                          mealType: 'dinner',
                          title: mealForm.title,
                        }).then(() => {
                          setMealForm({ ...mealForm, title: '' });
                          void refresh();
                        });
                      }
                    }}
                    disabled={readOnly}
                    data-focusable
                  />
                </div>
              </Panel>

              <Panel title="Trip Budget" subtitle={`${cents(detail.budget.plannedCents)} of ${cents(detail.budget.limitCents)}`} icon="wallet" accent="purple">
                {(detail.budget.lines ?? []).length === 0 ? (
                  <EmptyState icon="wallet" title="No costs tracked" hint="Add costs to itinerary items or expenses." />
                ) : null}
                {detail.budget.lines.map((line) => (
                  <div key={line.category} className="budget-line">
                    <div className="budget-line__head">
                      <Icon name="tag" size={13} /> {line.category}
                      <span className="budget-line__values">{cents(line.amountCents)}</span>
                    </div>
                  </div>
                ))}
                <div className="progress" style={{ marginTop: 6 }}>
                  <div
                    className="progress__fill"
                    style={{
                      width: `${detail.budget.limitCents ? Math.min(100, (detail.budget.plannedCents / detail.budget.limitCents) * 100) : 0}%`,
                    }}
                  />
                </div>
              </Panel>
            </div>
          </div>

          <div className="action-bar">
            <button
              className="action-bar__btn action-bar__btn--blue"
              onClick={() => {
                setPackingTab('all');
                document.querySelector('.three-col')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              data-focusable
            >
              <Icon name="package" size={20} /> Open Packing List
            </button>
            <button className="action-bar__btn action-bar__btn--green" onClick={() => setItineraryTab('itinerary')} data-focusable>
              <Icon name="calendar" size={20} /> View Itinerary
            </button>
            <button className="action-bar__btn action-bar__btn--purple" onClick={() => setTaskModal(true)} disabled={readOnly} data-focusable>
              <Icon name="users" size={20} /> Assign Tasks
            </button>
          </div>
        </>
      ) : null}

      <Modal
        open={newOpen}
        onClose={() => setNewOpen(false)}
        title="Plan a trip"
        icon="compass"
        footer={
          <>
            <div className="spacer" />
            <button className="btn btn--ghost" onClick={() => setNewOpen(false)}>
              Cancel
            </button>
            <button
              className="btn btn--primary"
              onClick={() => void createTrip()}
              disabled={!tripForm.title.trim() || !tripForm.destination.trim() || !can('create_events')}
              data-focusable
            >
              Create trip
            </button>
          </>
        }
      >
        <div className="form-grid">
          <Field label="Trip name" full>
            <input className="input" value={tripForm.title} onChange={(e) => setTripForm({ ...tripForm, title: e.target.value })} placeholder="Family Camping Trip" autoFocus />
          </Field>
          <Field label="Destination" full>
            <input className="input" value={tripForm.destination} onChange={(e) => setTripForm({ ...tripForm, destination: e.target.value })} placeholder="Lake Pinecrest State Park" />
          </Field>
          <Field label="Leaving">
            <input className="input" type="date" value={tripForm.startDate} onChange={(e) => setTripForm({ ...tripForm, startDate: e.target.value })} />
          </Field>
          <Field label="Returning">
            <input className="input" type="date" value={tripForm.endDate} onChange={(e) => setTripForm({ ...tripForm, endDate: e.target.value })} />
          </Field>
          <Field label="Budget">
            <input className="input" inputMode="decimal" value={tripForm.budget} onChange={(e) => setTripForm({ ...tripForm, budget: e.target.value })} placeholder="1400" />
          </Field>
          <Field label="Start from a packing template" hint="Adds a reusable checklist to the trip">
            <select className="select" value={tripForm.templateId} onChange={(e) => setTripForm({ ...tripForm, templateId: e.target.value })}>
              <option value="">No template</option>
              {(templates?.templates ?? []).map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </Modal>

      <Modal
        open={taskModal}
        onClose={() => setTaskModal(false)}
        title="Assign a trip task"
        icon="users"
        footer={
          <>
            <div className="spacer" />
            <button className="btn btn--ghost" onClick={() => setTaskModal(false)}>
              Cancel
            </button>
            <button
              className="btn btn--primary"
              disabled={!taskForm.title.trim()}
              onClick={() => {
                void mutate('POST', `/api/trips/${activeId}/tasks`, {
                  title: taskForm.title,
                  assignedTo: taskForm.assignedTo || null,
                }).then(() => {
                  setTaskForm({ title: '', assignedTo: '' });
                  setTaskModal(false);
                  void refresh();
                });
              }}
              data-focusable
            >
              Assign
            </button>
          </>
        }
      >
        <Field label="Task" full>
          <input className="input" value={taskForm.title} onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })} placeholder="Book campsite" autoFocus />
        </Field>
        <Field label="Who is responsible?" full>
          <select className="select" value={taskForm.assignedTo} onChange={(e) => setTaskForm({ ...taskForm, assignedTo: e.target.value })}>
            <option value="">Unassigned</option>
            {profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.displayName}
              </option>
            ))}
          </select>
        </Field>
      </Modal>
    </div>
  );
}
