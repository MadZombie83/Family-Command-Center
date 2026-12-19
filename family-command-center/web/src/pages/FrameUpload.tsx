import { useCallback, useEffect, useRef, useState, type DragEvent as ReactDragEvent } from 'react';
import { FRAME_MAX_BYTES, type FrameGuestView } from '../../../shared/frame.js';
import { api, ApiError } from '../lib/api.js';
import { FrameUploadError, uploadFramePhoto } from '../lib/frame-upload.js';
import { Icon } from '../components/Icon.js';

/**
 * The page behind an upload invite.
 *
 * It renders without a household session and shows only what the invite allows:
 * which family it goes to, which album, and a picker. It never fetches or lists
 * a photo, the calendar or any other household data — the invite is write-only.
 */

interface Sent {
  id: number;
  name: string;
  state: 'preparing' | 'sending' | 'sent' | 'failed' | 'duplicate';
  progress: number;
  message?: string;
  file?: File;
}

interface GuestUploadResult {
  ok: boolean;
  status: 'pending' | 'approved';
  duplicate?: boolean;
}

export function FrameUploadPage({ token }: { token: string }) {
  const [view, setView] = useState<FrameGuestView | null>(null);
  const [loading, setLoading] = useState(true);
  const [ended, setEnded] = useState(false);
  const [failure, setFailure] = useState('');
  const [sent, setSent] = useState<Sent[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const nextId = useRef(1);
  const dragDepth = useRef(0);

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

  const updateSent = (id: number, patch: Partial<Sent>) => {
    setSent((current) => current.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
  };

  const runUpload = async (
    file: File,
    id: number,
    currentView: FrameGuestView,
  ): Promise<'sent' | 'duplicate' | 'failed' | 'ended'> => {
    updateSent(id, { state: 'preparing', progress: 0, message: undefined });
    try {
      const result = await uploadFramePhoto<GuestUploadResult>({
        url: `/api/frame/invite/${encodeURIComponent(token)}/photos`,
        file,
        maxBytes: currentView.maxBytes || FRAME_MAX_BYTES,
        onProgress: (progress) => updateSent(id, { state: 'sending', progress }),
      });
      if (result.duplicate) {
        updateSent(id, { state: 'duplicate', progress: 100, message: 'Already sent to this album' });
        return 'duplicate';
      }
      updateSent(id, {
        state: 'sent',
        progress: 100,
        message: result.status === 'pending' ? 'Sent for approval' : 'Sent! It will appear on the family TV',
      });
      return 'sent';
    } catch (err) {
      if (err instanceof FrameUploadError && (err.status === 404 || err.status === 410)) {
        setEnded(true);
        updateSent(id, { state: 'failed', message: 'This upload link has ended.' });
        return 'ended';
      }
      const message = err instanceof FrameUploadError
        ? err.message
        : 'Cannot reach the family server. Check the connection and try again.';
      updateSent(id, { state: 'failed', message });
      return 'failed';
    }
  };

  const upload = async (files: FileList | File[] | null) => {
    if (!view) return;
    const list = Array.from(files ?? []).filter((file): file is File => Boolean(file));
    if (!list.length) return;
    setBusy(true);
    const entries: Sent[] = list.map((file) => ({
      id: nextId.current++,
      name: file.name,
      state: 'preparing',
      progress: 0,
      file,
    }));
    setSent((current) => [...current, ...entries]);
    let linkEnded = false;
    for (const [index, entry] of entries.entries()) {
      const result = await runUpload(entry.file!, entry.id, view);
      if (result === 'ended') {
        linkEnded = true;
        for (const rest of entries.slice(index + 1)) {
          updateSent(rest.id, { state: 'failed', message: 'This upload link has ended.' });
        }
        break;
      }
    }
    setBusy(false);
    if (picker.current) picker.current.value = '';
    if (camera.current) camera.current.value = '';
    if (!linkEnded) void load();
  };

  const retry = async (entry: Sent) => {
    if (!entry.file || !view || busy) return;
    setBusy(true);
    const result = await runUpload(entry.file, entry.id, view);
    setBusy(false);
    if (result === 'sent' || result === 'duplicate') void load();
  };

  const isFileDrag = (event: ReactDragEvent<HTMLDivElement>) =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files');

  const onDragEnter = (event: ReactDragEvent<HTMLDivElement>) => {
    if (ended || !view || !isFileDrag(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragOver(true);
  };

  const onDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (ended || !view || !isFileDrag(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  };

  const onDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    if (ended || !view || !isFileDrag(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragOver(false);
  };

  const onDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    if (ended || !view || !isFileDrag(event)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragOver(false);
    void upload(event.dataTransfer?.files ?? null);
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
      <div
        className={`auth-card invite-card frame-upload-card${dragOver ? ' frame-upload-card--drop' : ''}`}
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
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
          On a computer you can also drop photos here.
        </p>

        {view.requireApproval ? (
          <div className="banner" role="status">
            <Icon name="clock" size={15} />
            <span>The family checks each photo before it appears on their TV.</span>
          </div>
        ) : null}

        {dragOver ? (
          <div className="frame-dropzone frame-dropzone--guest" role="status">
            <Icon name="upload" size={18} />
            <span>Drop photos to send them to <strong>{view.albumName}</strong></span>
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
            {sent.map((entry) => (
              <li key={entry.id} className={`frame-sent__row frame-sent__row--${entry.state}`}>
                <Icon name={entry.state === 'sent' || entry.state === 'duplicate' ? 'check' : entry.state === 'failed' ? 'alert' : 'upload'} size={14} />
                <span className="ellipsis">{entry.name}</span>
                {entry.state === 'sending' ? (
                  <span className="frame-upload__bar" aria-hidden="true">
                    <span style={{ width: `${entry.progress}%` }} />
                  </span>
                ) : null}
                <small>
                  {entry.state === 'preparing'
                    ? 'Preparing…'
                    : entry.state === 'sending'
                      ? `Sending ${entry.progress}%`
                      : entry.message}
                </small>
                {entry.state === 'failed' && entry.file ? (
                  <button
                    type="button"
                    className="btn btn--sm"
                    disabled={busy}
                    onClick={() => void retry(entry)}
                    aria-label={`Retry ${entry.name}`}
                    data-focusable
                  >
                    Retry
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : null}

        <p className="auth-hint invite-foot">
          Photos are checked and their location data is removed before they are stored. This link adds photos to one
          album only; it cannot show you the album or anything else in the household.
          {view.uploads ? ` You have sent ${view.uploads} photo${view.uploads === 1 ? '' : 's'} with this link.` : ''}
        </p>
      </div>
    </div>
  );
}
