import { useMemo, useState } from 'react';
import type { Chore, ChoreAssignment, DashboardData } from '../../../shared/types.js';
import { useApp, useResource } from '../lib/store.js';
import { Avatar, EmptyState, Page, Panel, Progress, Stat, Modal } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import { ChoreRewards } from '../components/ChoreRewards.js';
import '../styles/rewards.css';
import { ChoreModal } from '../components/forms.js';
import { approveChore, completeChore, rejectChore } from '../lib/actions.js';
import { addDays, percent, relativeDay, timeLabel, todayIn } from '../lib/format.js';
import { isModuleAvailable } from '../../../shared/modules.js';
import { viewerModuleTarget } from '../lib/modules.js';

interface ChoresResponse {
  from: string;
  to: string;
  timezone: string;
  chores: Chore[];
  assignments: ChoreAssignment[];
  awaiting: ChoreAssignment[];
  canApprove: boolean;
}

export function ChoresPage() {
  const { profiles, me, timezone, can, mutate, notify, readOnly, settings, bootstrap } = useApp();
  const today = todayIn(timezone);
  const showRewards = isModuleAvailable(settings, 'rewards', viewerModuleTarget(bootstrap));
  const [range, setRange] = useState(0);
  const from = addDays(today, -7);
  const to = addDays(today, range === 0 ? 2 : 14);
  const [memberFilter, setMemberFilter] = useState<'all' | string>('all');
  const [editing, setEditing] = useState<Chore | null>(null);
  const [choreModal, setChoreModal] = useState(false);
  const [rotationsOpen, setRotationsOpen] = useState(false);
  const [rejecting, setRejecting] = useState<ChoreAssignment | null>(null);
  const [reason, setReason] = useState('');

  const { data, loading, refresh } = useResource<ChoresResponse>(
    `/api/chores?from=${from}&to=${to}`,
    [from, to],
    { scopes: ['chores', 'dashboard'] },
  );
  const { data: dash } = useResource<DashboardData>('/api/dashboard', [], { scopes: ['dashboard'] });

  const choreById = useMemo(() => new Map((data?.chores ?? []).map((c) => [c.id, c])), [data]);
  const visibleAssignments = useMemo(() => {
    const list = (data?.assignments ?? []).filter((a) => {
      const localDate = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date(a.dueAt));
      return localDate >= today && localDate <= to;
    });
    return memberFilter === 'all' ? list : list.filter((a) => a.profileId === memberFilter);
  }, [data, memberFilter, timezone, today, to]);

  const todayList = useMemo(
    () =>
      (data?.assignments ?? [])
        .filter((a) => {
          const localDate = new Intl.DateTimeFormat('en-CA', {
            timeZone: timezone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          }).format(new Date(a.dueAt));
          return localDate === today;
        })
        .filter((a) => (memberFilter === 'all' ? true : a.profileId === memberFilter)),
    [data, memberFilter, timezone, today],
  );

  const totalDue = todayList.length;
  const completedToday = todayList.filter((a) => a.status === 'done' || a.status === 'awaiting_approval').length;
  const awaiting = data?.awaiting ?? [];
  const rotations = (data?.chores ?? []).filter((chore) => chore.rotationEnabled);

  const openNew = () => {
    if (readOnly) {
      notify('TV mode is view-only. Create chores from a phone or computer.', 'info');
      return;
    }
    setEditing(null);
    setChoreModal(true);
  };

  const openEdit = (assignment: ChoreAssignment) => {
    if (readOnly) {
      notify('TV mode is view-only. Edit chores from a phone or computer.', 'info');
      return;
    }
    const chore = choreById.get(assignment.choreId);
    if (!chore) return;
    setEditing(chore);
    setChoreModal(true);
  };

  const doReject = async () => {
    if (!rejecting) return;
    await rejectChore(mutate, rejecting.id, reason);
    notify('Sent back to be redone', 'success');
    setRejecting(null);
    setReason('');
    await refresh();
  };

  return (
    <div className="page">
      <Page
        title="Chores"
        subtitle="Who is doing what, and what still needs a check"
        icon="checkSquare"
        help="chores"
        actions={
          <div className="chip-row">
            {showRewards ? <a className="btn btn--sm" href="#rewards"><Icon name="trophy" size={14} /> Goals & rewards</a> : null}
            <button className="chip" onClick={() => setRange(range === 0 ? 1 : 0)} data-focusable>
              <Icon name="calendar" size={13} /> {range === 0 ? 'Show 2 weeks' : 'Show today'}
            </button>
            {can('assign_chores') ? (
              <button className="btn btn--sm btn--primary" onClick={openNew} data-focusable>
                <Icon name="plus" size={14} /> New chore
              </button>
            ) : null}
          </div>
        }
      />

      <div className="stat-row">
        <Stat
          icon="checkSquare"
          accent="blue"
          label="Chores due today"
          value={totalDue}
          sub={`${profiles.filter((p) => p.role !== 'guest').length} family members`}
        />
        <Stat
          icon="check"
          accent="green"
          label="Completed today"
          value={`${completedToday} / ${totalDue}`}
          sub={`${percent(completedToday, totalDue)}% of today's list`}
          progress={percent(completedToday, totalDue)}
        />
        <Stat
          icon="shield"
          accent="purple"
          label="Approvals waiting"
          value={awaiting.length}
          sub={awaiting.length ? 'Waiting for a parent' : 'Nothing to review'}
        />
        {showRewards ? (
          <Stat
            icon="trophy"
            accent="amber"
            label={dash?.streak ? `Streak` : 'Rewards'}
            value={dash?.streak ? `${dash.streak.days} day${dash.streak.days === 1 ? '' : 's'}` : '—'}
            sub={dash?.streak ? `${dash.streak.points} points earned` : 'Points are hidden'}
          />
        ) : null}
      </div>

      <div className="three-col">
        <Panel title="Chores by Person" subtitle="Today's progress" icon="users" accent="blue" scroll>
          {profiles
            .filter((p) => p.role !== 'guest')
            .map((profile) => {
              const theirs = todayList.filter((a) => a.profileId === profile.id);
              const done = theirs.filter((a) => a.status === 'done' || a.status === 'awaiting_approval').length;
              return (
                <button
                  key={profile.id}
                  className="person-card"
                  onClick={() => setMemberFilter(memberFilter === profile.id ? 'all' : profile.id)}
                  style={{
                    textAlign: 'left',
                    borderColor: memberFilter === profile.id ? profile.color : undefined,
                  }}
                  data-focusable
                >
                  <div className="person-card__head">
                    <Avatar profile={profile} size="lg" />
                    <div style={{ minWidth: 0 }}>
                      <div className="person-card__name">{profile.displayName}</div>
                      <div className="person-card__meta">
                        {done} of {theirs.length} complete
                      </div>
                    </div>
                    <div className="spacer" />
                    <Icon name="chevronRight" size={15} />
                  </div>
                  <Progress value={percent(done, theirs.length)} bar={`linear-gradient(90deg, ${profile.color}, ${profile.color}cc)`} />
                </button>
              );
            })}
          {profiles.filter((p) => p.role !== 'guest').length === 0 ? (
            <EmptyState icon="users" title="No profiles yet" hint="Add family members in Settings." />
          ) : null}
        </Panel>

        <Panel
          title="Today's Chores"
          subtitle={`${todayList.length} assigned · ${completedToday} done`}
          icon="checkSquare"
          accent="green"
          scroll
          tall
          action={
            <select
              className="select"
              style={{ height: 30, fontSize: 12, width: 150 }}
              value={memberFilter}
              onChange={(e) => setMemberFilter(e.target.value)}
              data-focusable
            >
              <option value="all">All members</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.displayName}
                </option>
              ))}
            </select>
          }
        >
          {loading && !data ? <div className="skeleton" style={{ height: 120 }} /> : null}
          {todayList.length === 0 ? (
            <EmptyState icon="checkSquare" title="Nothing due today" hint="A clean slate — assign a chore or enjoy it." />
          ) : null}
          {todayList.map((assignment) => {
            const chore = choreById.get(assignment.choreId);
            const owner = profiles.find((p) => p.id === assignment.profileId);
            const isMine = assignment.profileId === me?.id;
            const canAct = isMine || can('approve_chores');
            return (
              <div key={assignment.id} className={`row-item ${assignment.status === 'awaiting_approval' ? 'row-item--active' : 'row-item--accent'}`}>
                <button
                  className={`checkbox ${assignment.status === 'done' || assignment.status === 'awaiting_approval' ? 'checkbox--checked' : ''}`}
                  aria-label={`Complete ${chore?.title ?? 'chore'}`}
                  disabled={readOnly || !canAct || assignment.status === 'done' || assignment.status === 'awaiting_approval'}
                  onClick={() => void completeChore(mutate, assignment.id).then(refresh)}
                  data-focusable
                >
                  {assignment.status === 'done' || assignment.status === 'awaiting_approval' ? <Icon name="check" size={13} /> : null}
                </button>
                <Avatar profile={owner} size="sm" />
                <button
                  className="row-item__main"
                  style={{ textAlign: 'left', background: 'none', padding: 0 }}
                  onClick={() => openEdit(assignment)}
                  data-focusable
                >
                  <div className="row-item__title">{chore?.title ?? 'Chore'}</div>
                  <div className="row-item__meta">
                    <span>{owner?.displayName}</span>
                    <span>·</span>
                    <span>{timeLabel(assignment.dueAt, timezone, true)}</span>
                    {chore?.requireApproval ? (
                      <>
                        <span>·</span>
                        <span>Needs approval</span>
                      </>
                    ) : null}
                    {showRewards && assignment.points > 0 ? (
                      <>
                        <span>·</span>
                        <span>{assignment.points} pts</span>
                      </>
                    ) : null}
                  </div>
                </button>
                {assignment.status === 'todo' ? (
                  <span className="pill pill--todo">To do</span>
                ) : assignment.status === 'awaiting_approval' ? (
                  <span className="pill pill--approval">Waiting</span>
                ) : assignment.status === 'done' ? (
                  <span className="pill pill--done">Done</span>
                ) : assignment.status === 'rejected' ? (
                  <span className="pill pill--overdue">Redo</span>
                ) : (
                  <span className="pill pill--progress">In progress</span>
                )}
              </div>
            );
          })}
          {range === 1 ? (
            <>
              <div className="section-title">Next two weeks</div>
              {visibleAssignments
                .filter((a) => !todayList.some((t) => t.id === a.id))
                .slice(0, 20)
                .map((assignment) => {
                  const chore = choreById.get(assignment.choreId);
                  const owner = profiles.find((p) => p.id === assignment.profileId);
                  const localDate = new Intl.DateTimeFormat('en-CA', {
                    timeZone: timezone,
                    year: 'numeric',
                    month: '2-digit',
                    day: '2-digit',
                  }).format(new Date(assignment.dueAt));
                  return (
                    <div key={assignment.id} className="row-item">
                      <Avatar profile={owner} size="sm" />
                      <div className="row-item__main">
                        <div className="row-item__title">{chore?.title ?? 'Chore'}</div>
                        <div className="row-item__meta">
                          {owner?.displayName} · {relativeDay(localDate, today)}
                        </div>
                      </div>
                      <span className="pill pill--muted">{relativeDay(localDate, today)}</span>
                    </div>
                  );
                })}
            </>
          ) : null}
        </Panel>

        <div className="stack gap-12">
          <Panel title="Recurring Rotations" subtitle="Assigned automatically" icon="repeat" accent="purple" scroll>
            {rotations.length === 0 ? <EmptyState icon="repeat" title="No rotations yet" hint="Create a chore and turn on rotation." /> : null}
            {rotations.map((chore) => {
              const current = chore.rotationMemberIds[chore.rotationIndex % Math.max(1, chore.rotationMemberIds.length)];
              const owner = profiles.find((p) => p.id === current);
              return (
                <div key={chore.id} className="rotation-card">
                  <div className="row gap-8">
                    <div className="rotation-card__title">{chore.title}</div>
                    <div className="spacer" />
                    <span className="pill pill--info">
                      This: {owner?.displayName ?? '—'}
                    </span>
                  </div>
                  <div className="rotation-card__meta">
                    {chore.rotationMemberIds
                      .map((id) => profiles.find((p) => p.id === id)?.displayName ?? '?')
                      .join(' → ')}
                  </div>
                </div>
              );
            })}
            {rotations.length > 0 ? (
              <button className="btn btn--sm" style={{ marginTop: 6 }} onClick={() => setRotationsOpen(true)} data-focusable>
                <Icon name="repeat" size={14} /> View rotation order
              </button>
            ) : null}
          </Panel>

          <Panel
            title="Parent Approval Queue"
            subtitle={`${awaiting.length} chore${awaiting.length === 1 ? '' : 's'} need a check`}
            icon="shield"
            accent="amber"
            scroll
          >
            {awaiting.length === 0 ? <EmptyState icon="check" title="All caught up" /> : null}
            {awaiting.map((assignment) => {
              const chore = choreById.get(assignment.choreId);
              const owner = profiles.find((p) => p.id === assignment.profileId);
              return (
                <div key={assignment.id} className="row-item row-item--accent">
                  <Avatar profile={owner} size="sm" />
                  <div className="row-item__main">
                    <div className="row-item__title">{chore?.title ?? 'Chore'}</div>
                    <div className="row-item__meta">
                      {owner?.displayName} · {assignment.completedAt ? timeLabel(assignment.completedAt, timezone) : ''}
                    </div>
                  </div>
                  {can('approve_chores') ? (
                    <div className="row-item__end">
                      <button
                        className="btn btn--icon btn--sm"
                        style={{ borderColor: 'var(--green)', color: 'var(--green)' }}
                        aria-label="Approve"
                        onClick={() => void approveChore(mutate, assignment.id).then(refresh)}
                        data-focusable
                      >
                        <Icon name="check" size={15} />
                      </button>
                      <button
                        className="btn btn--icon btn--sm"
                        style={{ borderColor: 'var(--red)', color: 'var(--red)' }}
                        aria-label="Send back"
                        onClick={() => setRejecting(assignment)}
                        data-focusable
                      >
                        <Icon name="x" size={15} />
                      </button>
                    </div>
                  ) : (
                    <span className="pill pill--approval">Waiting</span>
                  )}
                </div>
              );
            })}
          </Panel>
        </div>
      </div>

      {showRewards ? <ChoreRewards /> : null}

      <div className="action-bar">
        <button
          className="action-bar__btn action-bar__btn--blue"
          onClick={() => (can('assign_chores') ? openNew() : undefined)}
          disabled={!can('assign_chores')}
          data-focusable
        >
          <Icon name="plus" size={20} /> Assign Chore
        </button>
        <button
          className="action-bar__btn action-bar__btn--green"
          onClick={() => {
            const mine = todayList.find((a) => a.profileId === me?.id && a.status === 'todo');
            if (mine) void completeChore(mutate, mine.id).then(refresh);
            else notify('Nothing of yours is left to complete', 'info');
          }}
          disabled={readOnly}
          data-focusable
        >
          <Icon name="check" size={20} /> Mark Complete
        </button>
        <button className="action-bar__btn action-bar__btn--purple" onClick={() => setRotationsOpen(true)} data-focusable>
          <Icon name="repeat" size={20} /> View Rotations
        </button>
      </div>

      <ChoreModal open={choreModal} onClose={() => setChoreModal(false)} onSaved={() => void refresh()} chore={editing} />

      <Modal
        open={rotationsOpen}
        onClose={() => setRotationsOpen(false)}
        title="Rotation order"
        icon="repeat"
        footer={
          <>
            <div className="spacer" />
            <button className="btn" onClick={() => setRotationsOpen(false)} data-focusable>
              Close
            </button>
          </>
        }
      >
        {rotations.length === 0 ? <EmptyState icon="repeat" title="No rotating chores" /> : null}
        {rotations.map((chore) => (
          <div key={chore.id} className="rotation-card">
            <div className="rotation-card__title">{chore.title}</div>
            <div className="rotation-card__meta">
              {chore.rotationMemberIds
                .map((id, index) => {
                  const person = profiles.find((p) => p.id === id)?.displayName ?? '?';
                  return index === chore.rotationIndex % Math.max(1, chore.rotationMemberIds.length) ? `[${person}]` : person;
                })
                .join(' → ')}
            </div>
          </div>
        ))}
      </Modal>

      <Modal
        open={Boolean(rejecting)}
        onClose={() => setRejecting(null)}
        title="Send the chore back"
        icon="alert"
        footer={
          <>
            <div className="spacer" />
            <button className="btn btn--ghost" onClick={() => setRejecting(null)}>
              Cancel
            </button>
            <button className="btn btn--primary" onClick={() => void doReject()} data-focusable>
              Send back
            </button>
          </>
        }
      >
        <p className="muted" style={{ fontSize: 13 }}>
          Add a short note so it is clear what still needs doing.
        </p>
        <label className="field">
          <span className="field__label">What needs finishing?</span>
          <input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Please wipe the mirrors too" autoFocus />
        </label>
      </Modal>
    </div>
  );
}
