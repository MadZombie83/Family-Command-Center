import { useEffect, useMemo, useState } from 'react';
import type { InviteView, RsvpStatus } from '../../../shared/types.js';
import { api, ApiError } from '../lib/api.js';
import { Icon } from '../components/Icon.js';

const ANSWERS: { key: Exclude<RsvpStatus, 'pending'>; label: string; icon: 'check' | 'clock' | 'x' }[] = [
  { key: 'accepted', label: 'Going', icon: 'check' },
  { key: 'tentative', label: 'Maybe', icon: 'clock' },
  { key: 'declined', label: "Can't make it", icon: 'x' },
];

const ANSWER_LABELS: Record<RsvpStatus, string> = {
  accepted: 'Going',
  tentative: 'Maybe',
  declined: "Can't make it",
  pending: 'No answer yet',
};

/**
 * What someone outside the household sees behind a guest link.
 *
 * It renders without a session — that is the point — so it fetches its own data
 * and never touches the app shell, the household store or any other screen.
 */
export function InvitePage({ token }: { token: string }) {
  const [view, setView] = useState<InviteView | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<{ message: string; expired: boolean } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<RsvpStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .get<InviteView>(`/api/invite/${encodeURIComponent(token)}`)
      .then((data) => {
        if (cancelled) return;
        setView(data);
        setNote(data.invite.note ?? '');
        setFailure(null);
      })
      .catch((err) => {
        if (cancelled) return;
        const apiError = err as ApiError;
        setFailure({
          message: apiError.message,
          expired: apiError.status === 410 || apiError.status === 404,
        });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  const respond = async (rsvp: Exclude<RsvpStatus, 'pending'>) => {
    setBusy(rsvp);
    try {
      const updated = await api.post<InviteView>(`/api/invite/${encodeURIComponent(token)}/rsvp`, {
        rsvp,
        note: note.trim() || undefined,
      });
      setView(updated);
      setNote(updated.invite.note ?? '');
      setActionError(null);
    } catch (err) {
      setActionError((err as ApiError).message);
    } finally {
      setBusy(null);
    }
  };

  const when = useMemo(() => {
    if (!view) return { day: '', time: '' };
    const zone = view.timezone;
    const day = new Intl.DateTimeFormat(undefined, {
      timeZone: zone,
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(view.event.startsAt));
    if (view.event.allDay) return { day, time: 'All day' };
    const time = new Intl.DateTimeFormat(undefined, {
      timeZone: zone,
      hour: 'numeric',
      minute: '2-digit',
    });
    return { day, time: `${time.format(new Date(view.event.startsAt))} – ${time.format(new Date(view.event.endsAt))}` };
  }, [view]);

  if (loading) {
    return (
      <div className="auth-screen">
        <div className="auth-card auth-card--narrow">
          <div className="muted">Opening the invitation…</div>
          <div className="progress" style={{ width: 180, marginTop: 12 }}>
            <div className="progress__fill" style={{ width: '60%' }} />
          </div>
        </div>
      </div>
    );
  }

  if (failure || !view) {
    return (
      <div className="auth-screen">
        <div className="auth-card auth-card--narrow">
          <div className="auth-brand">
            <span className="brand__mark">
              <Icon name={failure?.expired ? 'clock' : 'alert'} size={24} />
            </span>
            <div>
              <div className="auth-brand__title">
                {failure?.expired ? 'This invitation has ended' : 'Invitation not found'}
              </div>
              <div className="auth-brand__sub">{failure?.message ?? 'Ask your host for a new link.'}</div>
            </div>
          </div>
          <p className="auth-hint">
            Guest links are single invitations to one event. They stop working when they expire or the host removes them.
          </p>
        </div>
      </div>
    );
  }

  const answered = view.invite.rsvp !== 'pending';
  const expires = new Date(view.expiresAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });

  return (
    <div className="auth-screen">
      <div className="auth-card invite-card">
        <div className="auth-brand">
          <span className="brand__mark">
            <Icon name="calendar" size={24} />
          </span>
          <div>
            <div className="auth-brand__title">{view.household.name}</div>
            <div className="auth-brand__sub">
              {view.invite.guestName ? `${view.invite.guestName}, you are invited` : 'You are invited'}
            </div>
          </div>
          <div className="spacer" />
          <span className="pill pill--info">
            <Icon name="shield" size={12} /> Guest link
          </span>
        </div>

        <div className="invite-event">
          <div className="invite-event__title">{view.event.title}</div>
          <div className="invite-event__when">
            <Icon name="clock" size={14} /> {when.day} · {when.time}
          </div>
          {view.event.location ? (
            <div className="invite-event__meta">
              <Icon name="mapPin" size={14} /> {view.event.location}
            </div>
          ) : null}
          {view.event.description ? <div className="invite-event__notes">{view.event.description}</div> : null}
          {view.event.recurring ? (
            <div className="invite-event__meta">
              <Icon name="repeat" size={13} /> Part of a repeating event
            </div>
          ) : null}
          <div className="invite-event__host">Hosted by {view.event.hostName}</div>
        </div>

        {answered ? (
          <div className="invite-answer">
            <Icon name="check" size={16} />
            <span>
              You answered <strong>{ANSWER_LABELS[view.invite.rsvp]}</strong>. You can change it until {expires}.
            </span>
          </div>
        ) : null}

        <div className="invite-actions">
          {ANSWERS.map((answer) => (
            <button
              key={answer.key}
              className={`btn ${answer.key === 'accepted' ? 'btn--primary' : ''} ${
                view.invite.rsvp === answer.key ? 'btn--active' : ''
              }`}
              onClick={() => void respond(answer.key)}
              disabled={busy !== null}
              data-focusable
            >
              <Icon name={answer.icon} size={15} /> {busy === answer.key ? 'Saving…' : answer.label}
            </button>
          ))}
        </div>

        <label className="invite-note">
          <span>A note for the host (optional)</span>
          <textarea
            className="textarea"
            value={note}
            maxLength={300}
            placeholder="Running ten minutes late — save us a seat."
            onChange={(event) => setNote(event.target.value)}
          />
        </label>

        {actionError ? <div className="banner banner--danger">{actionError}</div> : null}

        <p className="auth-hint invite-foot">
          This link shows one event only. It expires on {expires}. The household cannot see anything else about you.
        </p>
      </div>
    </div>
  );
}
