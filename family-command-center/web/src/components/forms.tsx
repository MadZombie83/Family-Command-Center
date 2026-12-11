import { useEffect, useMemo, useState } from 'react';
import type { CalendarConnection, Chore, EventInvite, EventOccurrence, FamilyEvent, RecurrenceFreq } from '../../../shared/types.js';
import { useApp } from '../lib/store.js';
import { api } from '../lib/api.js';
import { Field, Modal, Toggle } from './ui.js';
import { Icon } from './Icon.js';
import { todayIn } from '../lib/format.js';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/* -------------------------------------------------------------------------- */
/* Event dialog                                                              */
/* -------------------------------------------------------------------------- */

export function EventModal({
  open,
  onClose,
  onSaved,
  defaultDate,
  event,
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
  defaultDate?: string;
  event?: EventOccurrence | null;
}) {
  const { settings, profiles, mutate, timezone, me, notify, can } = useApp();
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(defaultDate ?? todayIn(timezone));
  const [endDate, setEndDate] = useState('');
  const [allDay, setAllDay] = useState(false);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [category, setCategory] = useState('family');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [participants, setParticipants] = useState<string[]>([]);
  const [repeat, setRepeat] = useState<'NONE' | RecurrenceFreq>('NONE');
  const [interval, setInterval] = useState(1);
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [scope, setScope] = useState<'series' | 'occurrence'>('series');
  const [destination, setDestination] = useState('family');
  const [connections, setConnections] = useState<CalendarConnection[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [invites, setInvites] = useState<EventInvite[]>([]);
  const [guestName, setGuestName] = useState('');
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);

  const categories = settings?.eventCategories ?? [{ id: 'family', label: 'Family', color: '#38bdf8' }];
  const isEditing = Boolean(event);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (event) {
      setTitle(event.title);
      setDate(event.occurrenceDate);
      setEndDate(event.occurrenceDate);
      setAllDay(event.allDay);
      const t = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', minute: '2-digit', hour12: false });
      setStartTime(t.format(new Date(event.startsAt)));
      setEndTime(t.format(new Date(event.endsAt)));
      setCategory(event.category);
      setLocation(event.location ?? '');
      setDescription(event.description ?? '');
      setParticipants(event.participantIds);
      setRepeat(event.recurrence ? event.recurrence.freq : 'NONE');
      setInterval(event.recurrence?.interval ?? 1);
      setWeekdays(event.recurrence?.byweekday ?? []);
    } else {
      setTitle('');
      setDate(defaultDate ?? todayIn(timezone));
      setEndDate(defaultDate ?? todayIn(timezone));
      setAllDay(false);
      setStartTime('09:00');
      setEndTime('10:00');
      setCategory(categories[0]?.id ?? 'family');
      setLocation('');
      setDescription('');
      setParticipants(me ? [me.id] : []);
      setRepeat('NONE');
      setInterval(1);
      setWeekdays([]);
      setScope('series');
      setDestination('family');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, event?.occurrenceId]);

  useEffect(() => {
    if (!open || !can('create_events')) return;
    let cancelled = false;
    void api
      .get<{ connections: CalendarConnection[] }>('/api/calendar/connections')
      .then((result) => {
        if (!cancelled) setConnections(result.connections.filter((connection) => connection.writable && connection.enabled));
      })
      .catch(() => {
        /* the family calendar still works if an optional connection is down */
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !event) {
      setInvites([]);
      setInviteLink(null);
      return;
    }
    let cancelled = false;
    void api
      .get<{ invites: EventInvite[] }>(`/api/events/${event.id}/invites`)
      .then((result) => {
        if (!cancelled) setInvites(result.invites);
      })
      .catch(() => {
        /* an event the guest section cannot read is not worth an error banner */
      });
    return () => {
      cancelled = true;
    };
  }, [open, event?.id]);

  const createGuestLink = async () => {
    if (!event) return;
    setInviteBusy(true);
    try {
      const created = await api.post<{ invite: EventInvite; path: string }>(`/api/events/${event.id}/invites`, {
        guestName: guestName.trim() || undefined,
        occurrenceDate: event.occurrenceDate,
      });
      const url = `${window.location.origin}${created.path}`;
      setInviteLink(url);
      setInvites((current) => [created.invite, ...current]);
      setGuestName('');
      void navigator.clipboard?.writeText(url).catch(() => undefined);
      notify('Guest link created and copied', 'success');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setInviteBusy(false);
    }
  };

  const removeInvite = async (invite: EventInvite) => {
    try {
      await api.del(`/api/invites/${invite.id}`);
      setInvites((current) => current.filter((item) => item.id !== invite.id));
      notify('Guest link removed', 'success');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const toggleWeekday = (day: number) => {
    setWeekdays((current) => (current.includes(day) ? current.filter((d) => d !== day) : [...current, day].sort()));
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const recurrence =
        repeat === 'NONE'
          ? null
          : {
              freq: repeat,
              interval: Math.max(1, interval),
              ...(repeat === 'WEEKLY' && weekdays.length ? { byweekday: weekdays } : {}),
            };
      const payload = {
        title,
        date,
        endDate: endDate || date,
        allDay,
        startTime,
        endTime,
        category,
        location: location || null,
        description: description || null,
        participantIds: participants,
        ...(repeat === 'NONE' && !event?.recurrence ? { recurrence: null } : {}),
      };
      if (isEditing && event) {
        await mutate(
          'PATCH',
          `/api/events/${event.id}?scope=${event.recurrence ? scope : 'series'}${
            scope === 'occurrence' && event.recurrence ? `&occurrenceDate=${event.occurrenceDate}` : ''
          }`,
          { ...payload, ...(recurrence ? { recurrence } : {}), version: event.version },
        );
      } else {
        await mutate('POST', '/api/events', {
          ...payload,
          recurrence,
          ...(destination !== 'family' ? { connectionId: destination } : {}),
        });
      }
      notify(isEditing ? 'Event updated' : 'Event added', 'success');
      onSaved?.();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!event) return;
    if (!window.confirm(event.recurrence ? 'Cancel this whole series?' : 'Delete this event?')) return;
    await mutate('DELETE', `/api/events/${event.id}?scope=series`);
    notify('Event removed', 'success');
    onSaved?.();
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditing ? 'Edit event' : 'Add event'}
      icon="calendar"
      footer={
        <>
          {isEditing ? (
            <button className="btn btn--danger" onClick={() => void remove()} data-focusable>
              <Icon name="trash" size={15} /> Delete
            </button>
          ) : null}
          <div className="spacer" />
          <button className="btn btn--ghost" onClick={onClose} data-focusable>
            Cancel
          </button>
          <button className="btn btn--primary" onClick={() => void save()} disabled={busy || !title.trim()} data-focusable>
            {busy ? 'Saving…' : isEditing ? 'Save changes' : 'Add event'}
          </button>
        </>
      }
    >
      {error ? <div className="banner banner--danger">{error}</div> : null}
      <div className="form-grid">
        <Field label="What is it?" full>
          <input
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Soccer practice"
            autoFocus
          />
        </Field>
        <Field label="Date">
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <Field label="Ends on (multi-day)">
          <input className="input" type="date" value={endDate || date} onChange={(e) => setEndDate(e.target.value)} />
        </Field>
        <Field label="Starts">
          <input
            className="input"
            type="time"
            value={startTime}
            disabled={allDay}
            onChange={(e) => setStartTime(e.target.value)}
          />
        </Field>
        <Field label="Ends">
          <input
            className="input"
            type="time"
            value={endTime}
            disabled={allDay}
            onChange={(e) => setEndTime(e.target.value)}
          />
        </Field>
        <div className="field form-grid--full">
          <div className="row gap-10">
            <Toggle checked={allDay} onChange={setAllDay} label="All day" />
            <span className="field__label">All day</span>
            <div className="spacer" />
            <span className="field__label">Category</span>
            <select
              className="select"
              style={{ width: 200 }}
              value={category}
              aria-label="Category"
              onChange={(e) => setCategory(e.target.value)}
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>
        </div>
        {!isEditing && connections.length > 0 ? (
          <Field label="Calendar" full>
            <select className="select" value={destination} onChange={(e) => setDestination(e.target.value)}>
              <option value="family">Family Command Center only</option>
              {connections.map((connection) => (
                <option key={connection.id} value={connection.id}>
                  {connection.name} ({connection.provider === 'google' ? 'Google' : connection.provider === 'microsoft' ? 'Microsoft 365' : 'CalDAV'})
                </option>
              ))}
            </select>
            <span className="field__hint">
              Choosing a connected calendar also writes this event to that external calendar.
            </span>
          </Field>
        ) : null}
        <Field label="Location">
          <input className="input" value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Riverside Fields" />
        </Field>
        <Field label="Who is going?">
          <div className="chip-row">
            {profiles.map((profile) => (
              <button
                key={profile.id}
                type="button"
                className={`chip ${participants.includes(profile.id) ? 'chip--active' : ''}`}
                onClick={() =>
                  setParticipants((current) =>
                    current.includes(profile.id)
                      ? current.filter((id) => id !== profile.id)
                      : [...current, profile.id],
                  )
                }
                data-focusable
              >
                <span>{profile.avatar}</span> {profile.displayName}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Repeats">
          <select
            className="select"
            value={repeat}
            onChange={(e) => setRepeat(e.target.value as 'NONE' | RecurrenceFreq)}
          >
            <option value="NONE">Does not repeat</option>
            <option value="DAILY">Daily</option>
            <option value="WEEKLY">Weekly</option>
            <option value="MONTHLY">Monthly</option>
            <option value="YEARLY">Yearly</option>
          </select>
        </Field>
        <Field label="Every">
          <input
            className="input"
            type="number"
            min={1}
            max={52}
            value={interval}
            onChange={(e) => setInterval(Number(e.target.value))}
          />
        </Field>
        {repeat === 'WEEKLY' ? (
          <div className="field form-grid--full">
            <span className="field__label">On these days</span>
            <div className="chip-row">
              {WEEKDAYS.map((label, index) => (
                <button
                  key={label}
                  type="button"
                  className={`chip ${weekdays.includes(index) ? 'chip--active' : ''}`}
                  onClick={() => toggleWeekday(index)}
                  data-focusable
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {event?.recurrence && repeat !== 'NONE' ? (
          <div className="field form-grid--full">
            <span className="field__label">Apply changes to</span>
            <div className="chip-row">
              <button
                type="button"
                className={`chip ${scope === 'occurrence' ? 'chip--active' : ''}`}
                onClick={() => setScope('occurrence')}
                data-focusable
              >
                This event only
              </button>
              <button
                type="button"
                className={`chip ${scope === 'series' ? 'chip--active' : ''}`}
                onClick={() => setScope('series')}
                data-focusable
              >
                All events in the series
              </button>
            </div>
          </div>
        ) : null}
        <Field label="Notes" full>
          <textarea
            className="textarea"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Bring water bottles and shin guards."
          />
        </Field>
      </div>

      {isEditing && event && can('invite_guests') ? (
        <div className="invite-block">
          <div className="invite-block__head">
            <Icon name="users" size={15} />
            <div>
              <div className="invite-block__title">Guests outside the household</div>
              <div className="invite-block__desc">
                A link shows this event to one person — no account, no access to anything else. It expires after 30 days and you
                can remove it at any time.
              </div>
            </div>
          </div>

          <div className="row gap-8">
            <input
              className="input"
              value={guestName}
              onChange={(e) => setGuestName(e.target.value)}
              placeholder="Who is it for? (optional)"
              aria-label="Guest name"
            />
            <button className="btn btn--sm" onClick={() => void createGuestLink()} disabled={inviteBusy} data-focusable>
              <Icon name="plus" size={14} /> {inviteBusy ? 'Creating…' : 'Create link'}
            </button>
          </div>

          {inviteLink ? (
            <div className="invite-link">
              <span className="invite-link__url ellipsis">{inviteLink}</span>
              <button
                className="btn btn--sm btn--ghost"
                onClick={() => {
                  void navigator.clipboard?.writeText(inviteLink);
                  notify('Link copied', 'success');
                }}
                data-focusable
              >
                Copy
              </button>
            </div>
          ) : null}

          {invites.length === 0 ? <div className="invite-block__desc">No guests yet.</div> : null}
          {invites.map((invite) => (
            <div key={invite.id} className="invite-row">
              <span className="invite-row__name">{invite.guestName ?? 'Guest'}</span>
              <span
                className={`pill ${
                  invite.rsvp === 'accepted'
                    ? 'pill--done'
                    : invite.rsvp === 'declined'
                      ? 'pill--overdue'
                      : invite.rsvp === 'tentative'
                        ? 'pill--info'
                        : 'pill--muted'
                }`}
              >
                {invite.rsvp === 'accepted'
                  ? 'Going'
                  : invite.rsvp === 'declined'
                    ? "Can't make it"
                    : invite.rsvp === 'tentative'
                      ? 'Maybe'
                      : 'No answer yet'}
              </span>
              {invite.note ? <span className="invite-row__note ellipsis">“{invite.note}”</span> : null}
              <div className="spacer" />
              <button className="btn btn--sm btn--ghost" onClick={() => void removeInvite(invite)} data-focusable>
                <Icon name="trash" size={13} /> Remove
              </button>
            </div>
          ))}
        </div>
      ) : null}

      {!isEditing && can('invite_guests') ? (
        <p className="auth-hint" style={{ marginTop: 10 }}>
          Save the event first, then you can create a guest link for it here.
        </p>
      ) : null}
    </Modal>
  );
}

/* -------------------------------------------------------------------------- */
/* Chore dialog                                                              */
/* -------------------------------------------------------------------------- */

export function ChoreModal({
  open,
  onClose,
  onSaved,
  chore,
}: {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
  chore?: Chore | null;
}) {
  const { profiles, mutate, notify, settings } = useApp();
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('General');
  const [points, setPoints] = useState(1);
  const [members, setMembers] = useState<string[]>([]);
  const [rotation, setRotation] = useState(false);
  const [freq, setFreq] = useState<'ONCE' | 'DAILY' | 'WEEKLY' | 'MONTHLY'>('WEEKLY');
  const [interval, setInterval] = useState(1);
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [dueTime, setDueTime] = useState('18:00');
  const [requireApproval, setRequireApproval] = useState(settings?.requireChoreApproval ?? true);
  const [description, setDescription] = useState('');
  const [subtasks, setSubtasks] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectableProfiles = useMemo(() => profiles.filter((p) => p.role !== 'guest'), [profiles]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (chore) {
      setTitle(chore.title);
      setCategory(chore.category);
      setPoints(chore.points);
      setMembers(chore.rotationMemberIds);
      setRotation(chore.rotationEnabled);
      setFreq(chore.recurrence.freq);
      setInterval(chore.recurrence.interval);
      setWeekdays(chore.recurrence.byweekday ?? []);
      setDueTime(chore.recurrence.dueTime);
      setRequireApproval(chore.requireApproval);
      setDescription(chore.description ?? '');
      setSubtasks(chore.subtasks.map((s) => s.title).join('\n'));
    } else {
      setTitle('');
      setCategory('General');
      setPoints(1);
      setMembers(selectableProfiles.filter((p) => p.role === 'child').map((p) => p.id));
      setRotation(false);
      setFreq('WEEKLY');
      setInterval(1);
      setWeekdays([new Date().getDay()]);
      setDueTime('18:00');
      setRequireApproval(settings?.requireChoreApproval ?? true);
      setDescription('');
      setSubtasks('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, chore?.id]);

  const intervalLabel = {
    DAILY: 'Repeat every (days)',
    WEEKLY: 'Repeat every (weeks)',
    MONTHLY: 'Repeat every (months)',
    ONCE: 'Repeat interval',
  }[freq];
  const intervalHint = {
    DAILY: '1 = every day; 2 = every other day.',
    WEEKLY: '1 = every week; 2 = every other week, on the selected days.',
    MONTHLY: '1 = every month; 2 = every other month.',
    ONCE: undefined,
  }[freq];

  const save = async () => {
    if (members.length === 0) {
      setError('Choose at least one person to be responsible.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = {
        title,
        category,
        points,
        requireApproval,
        description: description || null,
        memberIds: members,
        rotationEnabled: rotation,
        subtasks: subtasks
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        recurrence: {
          freq,
          interval: Math.max(1, interval),
          dueTime,
          ...(freq === 'WEEKLY' ? { byweekday: weekdays.length ? weekdays : [new Date().getDay()] } : {}),
          ...(freq === 'ONCE' ? { date: todayIn('UTC') } : {}),
        },
      };
      if (chore) {
        await mutate('PATCH', `/api/chores/${chore.id}`, { ...payload, version: chore.version });
      } else {
        await mutate('POST', '/api/chores', payload);
      }
      notify(chore ? 'Chore updated' : 'Chore assigned', 'success');
      onSaved?.();
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const retire = async () => {
    if (!chore) return;
    if (!window.confirm(`Retire “${chore.title}”? Its history is kept.`)) return;
    await mutate('DELETE', `/api/chores/${chore.id}`);
    notify('Chore retired', 'success');
    onSaved?.();
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={chore ? 'Edit chore' : 'Assign a chore'}
      icon="checkSquare"
      footer={
        <>
          {chore ? (
            <button className="btn btn--danger" onClick={() => void retire()} data-focusable>
              <Icon name="trash" size={15} /> Retire
            </button>
          ) : null}
          <div className="spacer" />
          <button className="btn btn--ghost" onClick={onClose} data-focusable>
            Cancel
          </button>
          <button className="btn btn--primary" onClick={() => void save()} disabled={busy || !title.trim()} data-focusable>
            {busy ? 'Saving…' : chore ? 'Save changes' : 'Assign chore'}
          </button>
        </>
      }
    >
      {error ? <div className="banner banner--danger">{error}</div> : null}
      <div className="form-grid">
        <Field label="Chore" full>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Clean bathrooms" autoFocus />
        </Field>
        <Field label="Responsible" full hint={rotation ? 'Rotates one person per occurrence' : 'Everyone selected sees this chore'}>
          <div className="chip-row">
            {selectableProfiles.map((profile) => (
              <button
                key={profile.id}
                type="button"
                className={`chip ${members.includes(profile.id) ? 'chip--active' : ''}`}
                onClick={() =>
                  setMembers((current) =>
                    current.includes(profile.id) ? current.filter((id) => id !== profile.id) : [...current, profile.id],
                  )
                }
                data-focusable
              >
                <span>{profile.avatar}</span> {profile.displayName}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Repeat">
          <select className="select" value={freq} onChange={(e) => setFreq(e.target.value as typeof freq)}>
            <option value="ONCE">One time</option>
            <option value="DAILY">Daily</option>
            <option value="WEEKLY">Weekly</option>
            <option value="MONTHLY">Monthly</option>
          </select>
        </Field>
        <Field label="Due by">
          <input className="input" type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
        </Field>
        {freq !== 'ONCE' ? <Field label={intervalLabel} hint={intervalHint}>
          <input className="input" type="number" min={1} max={52} value={interval} onChange={(e) => setInterval(Number(e.target.value))} />
        </Field> : null}
        <Field label="Points">
          <input className="input" type="number" min={0} max={100} value={points} onChange={(e) => setPoints(Number(e.target.value))} />
        </Field>
        {freq === 'WEEKLY' ? (
          <div className="field form-grid--full">
            <span className="field__label">Days</span>
            <div className="chip-row">
              {WEEKDAYS.map((label, index) => (
                <button
                  key={label}
                  type="button"
                  className={`chip ${weekdays.includes(index) ? 'chip--active' : ''}`}
                  onClick={() =>
                    setWeekdays((current) =>
                      current.includes(index) ? current.filter((d) => d !== index) : [...current, index].sort(),
                    )
                  }
                  data-focusable
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <div className="field">
          <div className="row gap-10">
            <Toggle checked={rotation} onChange={setRotation} label="Rotate between people" />
            <span className="field__label">Rotate to the next person each time</span>
          </div>
        </div>
        <div className="field">
          <div className="row gap-10">
            <Toggle checked={requireApproval} onChange={setRequireApproval} label="Requires approval" />
            <span className="field__label">Parent approves completion</span>
          </div>
        </div>
        <Field label="Subtasks (one per line)" full>
          <textarea className="textarea" value={subtasks} onChange={(e) => setSubtasks(e.target.value)} placeholder="Scrub sink&#10;Clean mirror" />
        </Field>
        <Field label="Notes" full>
          <textarea className="textarea" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
