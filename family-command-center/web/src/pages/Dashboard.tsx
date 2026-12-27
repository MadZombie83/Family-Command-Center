import { WeatherBadge } from '../components/WeatherBadge.js';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ChoreAssignment, DashboardData, EventOccurrence, GroceryItem } from '../../../shared/types.js';
import { useApp, useResource } from '../lib/store.js';
import { useBranding } from '../lib/branding.js';
import { renderGreeting } from '../../../shared/branding.js';
import { useDashboardOrder } from '../lib/layoutPrefs.js';
import { Avatar, AvatarStack, ContextHelp, EmptyState, Modal, Panel, Stat } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import { EventModal, ChoreModal } from '../components/forms.js';
import { completeChore } from '../lib/actions.js';
import { cents, percent, relativeDay, timeLabel, todayIn } from '../lib/format.js';
import type { EventOccurrence as EventOcc } from '../../../shared/types.js';
import { useEventAccent } from '../lib/useThemeTokens.js';
import { isModuleAvailable, type ModuleId } from '../../../shared/modules.js';
import { viewerModuleTarget } from '../lib/modules.js';

export function DashboardPage({ tv }: { tv: boolean }) {
  const { me, profiles, permissions, settings, timezone, household, can, mutate, unlockFinances, notify, queued, bootstrap } = useApp();
  const moduleTarget = viewerModuleTarget(bootstrap);
  const moduleOn = (id: ModuleId) => isModuleAvailable(settings, id, moduleTarget);
  const showCalendar = moduleOn('calendar');
  const showChores = moduleOn('chores');
  const showGroceries = moduleOn('groceries');
  const showFinances = moduleOn('finances');
  const showWeather = moduleOn('weather');
  const { branding } = useBranding();
  const [panelOrder] = useDashboardOrder();
  const greeting = renderGreeting(branding.dashboardGreeting, {
    name: me?.displayName,
    household: household?.name,
  });
  const navigate = useNavigate();
  const { data, loading, stale, refresh } = useResource<DashboardData>('/api/dashboard', [], {
    scopes: ['dashboard'],
    pollMs: tv ? 60_000 : undefined,
  });
  const [eventOpen, setEventOpen] = useState(false);
  const [choreOpen, setChoreOpen] = useState(false);
  const [unlockOpen, setUnlockOpen] = useState(false);
  const [secret, setSecret] = useState('');
  const [unlocking, setUnlocking] = useState(false);

  const today = data?.today ?? todayIn(timezone);
  const accent = useEventAccent();
  const categoryColor = (id: string) =>
    accent(settings?.eventCategories.find((c) => c.id === id)?.color ?? '#38bdf8');
  const categoryLabel = (id: string) =>
    settings?.eventCategories.find((c) => c.id === id)?.label ?? 'Uncategorised';
  const profileById = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);
  const nextEvent: EventOccurrence | null = data?.appointments[0] ?? data?.upcoming[0] ?? null;

  const locked = data?.bills.locked ?? false;
  const canSeeBills = can('view_finances');

  const unlock = async () => {
    setUnlocking(true);
    try {
      await unlockFinances(secret);
      setSecret('');
      setUnlockOpen(false);
      notify('Finances unlocked for this session', 'success');
      await refresh();
    } catch (err) {
      notify((err as Error).message, 'error');
    } finally {
      setUnlocking(false);
    }
  };

  return (
    <div className="page">
      {stale ? (
        <div className="banner banner--warn">
          <Icon name="wifiOff" size={15} /> Showing the last saved household data{queued > 0 ? ` · ${queued} change${queued === 1 ? '' : 's'} queued` : ''}.
          <button className="btn btn--sm btn--ghost banner__action" onClick={() => void refresh()}>
            Retry
          </button>
        </div>
      ) : null}

      <div className="dashboard-greeting">
        <h1>{greeting}</h1>
        <ContextHelp topic="dashboard" label="Dashboard" className="dashboard-help" />
      </div>

      {showWeather ? <WeatherBadge /> : null}
      {showCalendar || showChores || showFinances ? (
        <div className="stat-row">
          {showCalendar ? (
            <>
              <Stat
                icon="sun"
                accent="blue"
                label="Today's schedule"
                value={
                  <>
                    {data?.appointments.length ?? 0}
                    <small>appointment{(data?.appointments.length ?? 0) === 1 ? '' : 's'}</small>
                  </>
                }
                sub={`${profiles.length} family member${profiles.length === 1 ? '' : 's'}`}
              />
              <Stat
                icon="clock"
                accent="purple"
                label="Next event"
                value={nextEvent ? (nextEvent.allDay ? 'All day' : timeLabel(nextEvent.startsAt, timezone, settings?.use24Hour)) : '—'}
                sub={nextEvent ? `${nextEvent.title}` : 'Nothing on the calendar'}
              />
            </>
          ) : null}
          {showChores ? (
            <Stat
              icon="checkSquare"
              accent="green"
              label="Chores due"
              value={`${data?.choresDueToday ?? 0}`}
              sub={`${Math.max(0, (data?.choresDueToday ?? 0) - (data?.choresDoneToday ?? 0))} left of ${data?.choresDueToday ?? 0}`}
              progress={percent(data?.choresDoneToday ?? 0, data?.choresDueToday ?? 0)}
            />
          ) : null}
          {showFinances ? (
            <Stat
              icon="wallet"
              accent="amber"
              label="Bills this month"
              value={!canSeeBills || locked ? '•••' : cents(data?.bills.monthTotalCents ?? 0)}
              sub={
                !canSeeBills
                  ? 'Parents only'
                  : locked
                    ? 'Locked on this screen'
                    : `${data?.bills.count ?? 0} upcoming · ${data?.bills.overdueCount ?? 0} overdue`
              }
            />
          ) : null}
        </div>
      ) : null}

      <div className="dashboard-grid">
        {showCalendar ? (
        <Panel
          style={{ order: panelOrder.indexOf('appointments') }}
          title="Appointments"
          subtitle={`Today · ${data?.appointments.length ?? 0} ${(data?.appointments.length ?? 0) === 1 ? 'event' : 'events'}`}
          icon="calendar"
          accent="blue"
          action={
            <button className="panel__action" onClick={() => navigate('/calendar')} data-focusable>
              Open <Icon name="chevronRight" size={13} />
            </button>
          }
        >
          {loading && !data ? <SkeletonRows /> : null}
          {data?.appointments.length === 0 ? (
            <EmptyState icon="calendar" title="No appointments today" hint="Enjoy the quiet — or add something." />
          ) : null}
          {data?.appointments.map((event) => (
            <div key={event.occurrenceId} className="row-item row-item--event">
              <span className="row-item__bar" style={{ ['--bar' as string]: categoryColor(event.category) }} />
              <span className="row-item__time">
                {event.allDay ? 'All day' : timeLabel(event.startsAt, timezone, settings?.use24Hour)}
              </span>
              <AvatarStack ids={event.participantIds} profiles={profiles} />
              <div className="row-item__main">
                <div className="row-item__title" title={event.title}>{event.title}</div>
                <div className="row-item__meta">
                  <span className="row-item__category">{categoryLabel(event.category)}</span>
                  {event.location ? (
                    <span className="row-item__where">
                      <Icon name="mapPin" size={11} /> {event.location}
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          ))}

          <div className="section-title">Upcoming appointments</div>
          {(data?.upcoming ?? []).slice(0, 4).map((event) => (
            <div key={event.occurrenceId} className="row-item row-item--event">
              <span className="row-item__bar" style={{ ['--bar' as string]: categoryColor(event.category) }} />
              <span className="row-item__time" style={{ minWidth: 52 }}>
                {relativeDay(event.occurrenceDate, today)}
              </span>
              <AvatarStack ids={event.participantIds} profiles={profiles} />
              <div className="row-item__main">
                <div className="row-item__title" title={event.title}>{event.title}</div>
                <div className="row-item__meta">
                  <span className="row-item__category">{categoryLabel(event.category)}</span>
                  <span>
                    {event.allDay ? 'All day' : timeLabel(event.startsAt, timezone, settings?.use24Hour)}
                    {event.location ? ` · ${event.location}` : ''}
                  </span>
                </div>
              </div>
            </div>
          ))}
          {data && data.upcoming.length === 0 ? <EmptyState icon="calendar" title="Nothing coming up this week" /> : null}
        </Panel>
        ) : null}

        {showChores ? (
        <Panel
          style={{ order: panelOrder.indexOf('chores') }}
          title="Chores"
          subtitle={`Assignments & status · ${data?.choresDoneToday ?? 0}/${data?.choresDueToday ?? 0} done`}
          icon="checkSquare"
          accent="green"
          action={
            <button className="panel__action" onClick={() => navigate('/chores')} data-focusable>
              Open <Icon name="chevronRight" size={13} />
            </button>
          }
          foot={
            <div className="row gap-10" style={{ fontSize: 12.5 }}>
              <Icon name="shield" size={14} />
              <span className="muted">
                {(data?.awaitingApproval ?? 0) > 0
                  ? `${data?.awaitingApproval} chore${data?.awaitingApproval === 1 ? '' : 's'} waiting for approval`
                  : 'No approvals waiting'}
              </span>
              <div className="spacer" />
              {(data?.awaitingApproval ?? 0) > 0 && can('approve_chores') ? (
                <button className="btn btn--sm btn--primary" onClick={() => navigate('/chores')} data-focusable>
                  Review
                </button>
              ) : null}
            </div>
          }
        >
          {data?.choresByProfile.map((group) => (
            <div key={group.profileId}>
              <div className="row gap-8" style={{ padding: '6px 4px 2px' }}>
                <Avatar name={group.name} avatar={group.avatar} color={group.color} size="sm" />
                <span style={{ fontSize: 12.5, fontWeight: 700 }}>{group.name}</span>
                <span className="muted" style={{ fontSize: 11.5 }}>
                  {group.done}/{group.total}
                </span>
                <div className="spacer" />
                <div className="progress" style={{ width: 64 }}>
                  <div className="progress__fill" style={{ width: `${percent(group.done, group.total)}%` }} />
                </div>
              </div>
              {group.items.map((assignment) => (
                <ChoreRow
                  key={assignment.id}
                  assignment={assignment}
                  title={assignment.choreTitle ?? 'Chore'}
                  tz={timezone}
                  onComplete={() => void completeChore(mutate, assignment.id).then(refresh)}
                />
              ))}
            </div>
          ))}
          {data && data.choresByProfile.length === 0 ? (
            <EmptyState icon="checkSquare" title="No chores due today" hint="Assign one to get started." />
          ) : null}
        </Panel>
        ) : null}

        {showGroceries ? (
        <Panel
          style={{ order: panelOrder.indexOf('groceries') }}
          title="Groceries"
          subtitle={`Shopping list · ${data?.grocery.remaining ?? 0} item${(data?.grocery.remaining ?? 0) === 1 ? '' : 's'} left`}
          icon="cart"
          accent="purple"
          action={
            <button className="panel__action" onClick={() => navigate('/groceries')} data-focusable>
              Open <Icon name="chevronRight" size={13} />
            </button>
          }
          foot={
            <div className="row gap-10" style={{ fontSize: 12.5 }}>
              <span className="muted">
                {data?.grocery.total ?? 0} items · {data?.grocery.remaining ?? 0} remaining
              </span>
              <div className="spacer" />
              <button className="btn btn--sm" onClick={() => navigate('/groceries')} data-focusable>
                <Icon name="plus" size={13} /> Add item
              </button>
            </div>
          }
        >
          {(data?.grocery.categories ?? []).map((group) => (
            <div key={group.name} className="grocery-group">
              <div className="grocery-group__head">
                <Icon name="tag" size={13} /> {group.name}
                <span className="grocery-group__count">{group.items.filter((i) => !i.done).length} left</span>
              </div>
              {group.items.map((item) => (
                <GroceryRow key={item.id} item={item} />
              ))}
            </div>
          ))}
          {data && data.grocery.items.length === 0 ? (
            <EmptyState icon="cart" title="The list is empty" hint="Add milk from any device and it shows up here." />
          ) : null}
        </Panel>
        ) : null}

        {showFinances ? (
        <Panel
          style={{ order: panelOrder.indexOf('bills') }}
          title="Upcoming Bills"
          subtitle={locked ? 'Private on this screen' : `Due soon · ${data?.bills.count ?? 0}`}
          icon="receipt"
          accent="amber"
          action={
            canSeeBills ? (
              <button className="panel__action" onClick={() => navigate('/bills')} data-focusable>
                Open <Icon name="chevronRight" size={13} />
              </button>
            ) : null
          }
          foot={
            canSeeBills && !locked ? (
              <div className="row gap-10" style={{ fontSize: 12.5 }}>
                <span className="muted">Overdue: {data?.bills.overdueCount ?? 0}</span>
                <div className="spacer" />
                <button className="btn btn--sm" onClick={() => navigate('/bills')} data-focusable>
                  View all bills
                </button>
              </div>
            ) : null
          }
        >
          {!canSeeBills ? (
            <EmptyState icon="lock" title="Financial details are private" hint="Ask a parent to sign in to see bills." />
          ) : locked ? (
            <div style={{ padding: '10px 6px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="banner">
                <Icon name="lock" size={15} />
                <span>{data?.bills.count ?? 0} bill(s) due. Amounts are hidden on the shared TV.</span>
              </div>
              <button className="btn btn--primary" onClick={() => setUnlockOpen(true)} data-focusable>
                <Icon name="unlock" size={15} /> Unlock with parent PIN
              </button>
            </div>
          ) : (
            <>
              {data?.bills.items.map((entry) => (
                <div key={`${entry.bill.id}:${entry.periodKey}`} className="bill-row">
                  <span className="bill-row__icon">
                    <Icon name="wallet" size={15} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="bill-row__name">{entry.bill.name}</div>
                    <div className="bill-row__meta">
                      {entry.overdue ? 'Overdue' : `Due ${relativeDay(entry.dueDate, today)}`}
                    </div>
                  </div>
                  <div className="spacer" />
                  <div style={{ textAlign: 'right' }}>
                    <div className="bill-row__amount">{cents(entry.bill.amountCents)}</div>
                    <div style={{ marginTop: 2 }}>
                      {entry.payment?.status === 'confirmed' ? (
                        <span className="pill pill--done">Paid</span>
                      ) : entry.overdue ? (
                        <span className="pill pill--overdue">Overdue</span>
                      ) : entry.bill.autopay ? (
                        <span className="pill pill--info">Autopay</span>
                      ) : (
                        <span className="pill pill--todo">Unpaid</span>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {data && data.bills.items.length === 0 ? <EmptyState icon="receipt" title="No bills due soon" /> : null}
            </>
          )}
        </Panel>
        ) : null}
      </div>

      {showCalendar || showChores || showGroceries ? (
        <div className="action-bar">
          {showCalendar ? (
            <button
              className="action-bar__btn action-bar__btn--blue"
              onClick={() => setEventOpen(true)}
              disabled={!can('create_events')}
              data-focusable
            >
              <Icon name="calendar" size={20} /> Add Event
            </button>
          ) : null}
          {showChores ? (
            <button
              className="action-bar__btn action-bar__btn--green"
              onClick={() => (can('assign_chores') ? setChoreOpen(true) : navigate('/chores'))}
              data-focusable
            >
              <Icon name="checkSquare" size={20} /> {can('assign_chores') ? 'Assign Chore' : 'My Chores'}
            </button>
          ) : null}
          {showGroceries ? (
            <button className="action-bar__btn action-bar__btn--purple" onClick={() => navigate('/groceries')} data-focusable>
              <Icon name="cart" size={20} /> Open Grocery List
            </button>
          ) : null}
        </div>
      ) : null}

      {showCalendar ? <EventModal open={eventOpen} onClose={() => setEventOpen(false)} onSaved={refresh} defaultDate={today} /> : null}
      {showChores ? <ChoreModal open={choreOpen} onClose={() => setChoreOpen(false)} onSaved={refresh} /> : null}

      <Modal
        open={unlockOpen}
        onClose={() => setUnlockOpen(false)}
        title="Unlock finances"
        icon="lock"
        footer={
          <>
            <div className="spacer" />
            <button className="btn btn--ghost" onClick={() => setUnlockOpen(false)}>
              Cancel
            </button>
            <button className="btn btn--primary" onClick={() => void unlock()} disabled={unlocking || !secret} data-focusable>
              {unlocking ? 'Checking…' : 'Unlock for 15 minutes'}
            </button>
          </>
        }
      >
        <p className="muted" style={{ fontSize: 13 }}>
          Amounts stay hidden on the shared TV until a parent enters their PIN. The devices signed in as parents are unaffected.
        </p>
        <label className="field">
          <span className="field__label">Parent PIN or password</span>
          <input
            className="input"
            type="password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void unlock();
            }}
            autoFocus
          />
        </label>
      </Modal>
    </div>
  );
}

function ChoreRow({
  assignment,
  title,
  tz,
  onComplete,
}: {
  assignment: ChoreAssignment;
  title: string;
  tz: string;
  onComplete: () => void;
}) {
  const { profiles, readOnly } = useApp();
  const owner = profiles.find((p) => p.id === assignment.profileId);
  const status = assignment.status;
  return (
    <div className="row-item row-item--accent">
      <button
        className={`checkbox ${status === 'done' || status === 'awaiting_approval' ? 'checkbox--checked' : ''}`}
        onClick={() => (status === 'todo' || status === 'rejected' ? onComplete() : undefined)}
        aria-label={`Complete ${title}`}
        disabled={readOnly}
        data-focusable
      >
        {status === 'done' || status === 'awaiting_approval' ? <Icon name="check" size={13} /> : null}
      </button>
      <Avatar profile={owner} size="sm" />
      <div className="row-item__main">
        <div className="row-item__title">{title}</div>
        <div className="row-item__meta">
          {owner?.displayName} · {timeLabel(assignment.dueAt, tz)}
        </div>
      </div>
      {status === 'done' ? (
        <span className="pill pill--done">Done</span>
      ) : status === 'awaiting_approval' ? (
        <span className="pill pill--approval">Waiting</span>
      ) : status === 'rejected' ? (
        <span className="pill pill--overdue">Redo</span>
      ) : status === 'in_progress' ? (
        <span className="pill pill--progress">In progress</span>
      ) : (
        <span className="pill pill--todo">To do</span>
      )}
    </div>
  );
}

function GroceryRow({ item }: { item: GroceryItem }) {
  const { mutate, readOnly } = useApp();
  return (
    <div className="grocery-item">
      <button
        className={`checkbox ${item.done ? 'checkbox--checked' : ''}`}
        aria-label={`${item.done ? 'Uncheck' : 'Check off'} ${item.name}`}
        onClick={() => void mutate('POST', `/api/groceries/items/${item.id}/toggle`, {}, { offline: true, label: item.name })}
        disabled={readOnly}
        data-focusable
      >
        {item.done ? <Icon name="check" size={13} /> : null}
      </button>
      <span className={item.done ? 'line-through' : ''}>{item.name}</span>
      <span className="grocery-item__qty">{item.quantity ?? ''}</span>
    </div>
  );
}

function SkeletonRows() {
  return (
    <div className="stack gap-8" style={{ padding: 4 }}>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="skeleton" style={{ width: `${90 - i * 8}%`, height: 22 }} />
      ))}
    </div>
  );
}
