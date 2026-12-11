import { useCallback, useEffect, useRef, useState } from 'react';
import { FRAME_MAX_BYTES, type FrameGuestView } from '../../../shared/frame.js';
import { api, ApiError } from '../lib/api.js';
import { Icon } from '../components/Icon.js';

/**
 * The page behind an upload invite.
 *
 * It renders without a household session and shows only what the invite allows:
 * which family it goes to, which album, and a picker. It never fetches or lists
 * a photo, the calendar or any other household data — the invite is write-only.
 */

interface Sent {
  name: string;
  state: 'sending' | 'sent' | 'failed';
  message?: string;
}

export function FrameUploadPage({ token }: { token: string }) {
  const [view, setView] = useState<FrameGuestView | null>(null);
  const [loading, setLoading] = useState(true);
  const [ended, setEnded] = useState(false);
  const [failure, setFailure] = useState('');
  const [sent, setSent] = useState<Sent[]>([]);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const result = await api.get<FrameGuestView>(`/api/frame/invite/${encodeURIComponent(token)}`);
      setView(result);
      setEnded(false);
      setFailure('');
    } catch (err) {
      const apiError = err as ApiError;
      if (apiError.status === 404 || apiError.status === 410) setEnded(true);
      else setFailure(apiError.message || 'This link could not be opened.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const upload = async (files: FileList | null) => {
    if (!files?.length || !view) return;
    setBusy(true);
    const list = [...files];
    setSent((current) => [...current, ...list.map((file) => ({ name: file.name, state: 'sending' as const }))]);
    for (const [offset, file] of list.entries()) {
      const index = sent.length + offset;
      const fail = (message: string) => {
        setSent((current) => current.map((entry, i) => (i === index ? { ...entry, state: 'failed', message } : entry)));
      };
      if (file.size > Math.min(FRAME_MAX_BYTES, view.maxBytes || FRAME_MAX_BYTES)) {
        fail('That photo is too large.');
        continue;
      }
      if (file.type && file.type !== 'image/jpeg' && file.type !== 'image/png') {
        fail('Please use a JPEG or PNG photo.');
        continue;
      }
      try {
        const response = await fetch(`/api/frame/invite/${encodeURIComponent(token)}/photos`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': file.type || 'image/jpeg', 'X-Frame-Filename': file.name },
          body: file,
        });
        if (response.status === 404 || response.status === 410) {
          setEnded(true);
          fail('This upload link has ended.');
          break;
        }
        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as { message?: string } | null;
          fail(payload?.message ?? 'The photo could not be sent.');
          continue;
        }
        const result = (await response.json()) as { status: 'pending' | 'approved' };
        setSent((current) =>
          current.map((entry, i) =>
            i === index
              ? {
                  ...entry,
                  state: 'sent',
                  message: result.status === 'pending' ? 'Sent for approval' : 'Sent! It will appear on the family TV',
                }
              : entry,
          ),
        );
      } catch {
        fail('Cannot reach the family server. Check the connection and try again.');
      }
    }
    setBusy(false);
    if (picker.current) picker.current.value = '';
    if (camera.current) camera.current.value = '';
    void load();
  };

  if (loading) {
    return (
      <div className="auth-screen">
        <div className="auth-card auth-card--narrow">
          <div className="muted">Opening the photo link…</div>
          <div className="progress" style={{ width: 180, marginTop: 12 }}>
            <div className="progress__fill" style={{ width: '60%' }} />
          </div>
        </div>
      </div>
    );
  }

  if (ended || !view) {
    return (
      <div className="auth-screen">
        <div className="auth-card auth-card--narrow">
          <div className="auth-brand">
            <span className="brand__mark"><Icon name={ended ? 'clock' : 'alert'} size={24} /></span>
            <div>
              <div className="auth-brand__title">{ended ? 'This upload link has ended' : 'Link not found'}</div>
              <div className="auth-brand__sub">
                {ended
                  ? 'The family stopped this link. Ask them for a new one if you have photos to share.'
                  : failure || 'Check the address, or ask the family for a new link.'}
              </div>
            </div>
          </div>
          <p className="auth-hint">
            An upload link only adds photos. It never shows the family album, calendar or any other household page.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-screen">
      <div className="auth-card invite-card frame-upload-card">
        <div className="auth-brand">
          <span className="brand__mark"><Icon name="image" size={24} /></span>
          <div>
            <div className="auth-brand__title">{view.householdName}</div>
            <div className="auth-brand__sub">Add photos to “{view.albumName}”</div>
          </div>
          <div className="spacer" />
          <span className="pill pill--info"><Icon name="upload" size={12} /> Upload only</span>
        </div>

        <p className="frame-upload-lead">
          Pick a photo and it goes straight to the family. You do not need an account, and you can send more than one.
        </p>

        {view.requireApproval ? (
          <div className="banner" role="status">
            <Icon name="clock" size={15} />
            <span>The family checks each photo before it appears on their TV.</span>
          </div>
        ) : null}

        <div className="frame-upload-actions">
          <button className="btn btn--primary btn--block" disabled={busy} onClick={() => camera.current?.click()} data-focusable>
            <Icon name="camera" size={17} /> Take a photo
          </button>
          <button className="btn btn--block" disabled={busy} onClick={() => picker.current?.click()} data-focusable>
            <Icon name="image" size={17} /> Choose from my phone
          </button>
          <input
            ref={camera}
            type="file"
            accept="image/jpeg,image/png"
            capture="environment"
            hidden
            onChange={(event) => void upload(event.target.files)}
          />
          <input
            ref={picker}
            type="file"
            accept="image/jpeg,image/png"
            multiple
            hidden
            onChange={(event) => void upload(event.target.files)}
          />
        </div>

        {sent.length ? (
          <ul className="frame-sent" aria-live="polite">
            {sent.map((entry, index) => (
              <li key={`${entry.name}-${index}`} className={`frame-sent__row frame-sent__row--${entry.state}`}>
                <Icon name={entry.state === 'sent' ? 'check' : entry.state === 'failed' ? 'alert' : 'upload'} size={14} />
                <span className="ellipsis">{entry.name}</span>
                <small>{entry.state === 'sending' ? 'Sending…' : entry.message}</small>
              </li>
            ))}
          </ul>
        ) : null}

        <p className="auth-hint invite-foot">
          Photos are checked and their location data is removed before they are stored. This link adds photos to one
          album only; it cannot show you the album or anything else in the household.
          {view.uploads ? ` You have sent ${view.uploads + sent.filter((entry) => entry.state === 'sent').length} photo${view.uploads === 1 ? '' : 's'} with this link.` : ''}
        </p>
      </div>
    </div>
  );
}
