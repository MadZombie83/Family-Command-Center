import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../lib/api.js';
import { timeAgo } from '../lib/format.js';
import { useApp, useResource } from '../lib/store.js';
import { Icon } from './Icon.js';
import { Field } from './ui.js';

export interface ReadingStatus {
  linked: boolean;
  status: 'unlinked' | 'active' | 'authorization_lost' | 'disconnected';
  serverUrl?: string | null;
  libraryName?: string | null;
  reader?: { id: string; name: string };
  profile?: { id: string; name: string };
  lastSyncAt?: string | null;
  lastVerifiedAt?: string | null;
  cachePolicyMinutes?: number;
  stale?: boolean;
  cacheExpired?: boolean;
  message?: string;
  grants?: { progress: boolean; ratings: boolean; goal: boolean; loans: boolean; holds: boolean };
  year?: number | null;
  annualGoal?: number;
  completedThisYear?: number;
  entries?: {
    entryId: string; copyId: string; title: string; author: string; coverUrl: string; status: string;
    currentPage: number; totalPages: number; revision: number; dueDate: string | null; updatedAt: string;
    finishedAt: string; rating: number; startedDate: string;
    sessions: { id: string; startedDate: string; finishedDate: string; currentPage: number; totalPages: number; rating: number }[];
  }[];
  loans?: {
    loanId: string; copyId: string; title: string; author: string; coverUrl: string;
    checkoutDate: string; dueDate: string | null; returnedDate: string | null;
    overdue: boolean; renewalCount: number;
  }[];
  holds?: {
    holdId: string; requestId: string; copyId: string; title: string; author: string;
    stage: string; status: string; createdAt: string;
  }[];
  pending?: {
    entryId: string; currentPage: number; totalPages: number; state: 'pending' | 'failed';
    error: string | null; updatedAt: string;
  }[];
}

interface Preview {
  previewId: string;
  expiresAt: string;
  serverUrl: string;
  libraryName: string;
  reader: { id: string; name: string };
  profile: { id: string; name: string };
  grants: { progress: boolean; ratings: boolean; goal: boolean; loans: boolean; holds: boolean };
  progressConsent: boolean;
  openInCarribrary: string;
}

export function ReaderLinkSettings() {
  const { me, profiles, notify } = useApp();
  const { data, refresh, loading } = useResource<ReadingStatus>('/api/reading', [me?.id], {
    cache: false,
    scopes: [],
  });
  const [serverUrl, setServerUrl] = useState('');
  const [code, setCode] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [targetId, setTargetId] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [formErrorField, setFormErrorField] = useState<'server' | 'code' | 'form' | ''>('');
  const [previewError, setPreviewError] = useState('');
  const [linkSaved, setLinkSaved] = useState(false);
  const serverRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const checkButtonRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const syncRef = useRef<HTMLButtonElement>(null);
  const formErrorId = useId();
  const previewErrorId = useId();
  const titleId = useId();
  const serverLabelId = useId();
  const serverHintId = useId();
  const codeLabelId = useId();
  const codeHintId = useId();
  const targetLabelId = useId();
  const targetHintId = useId();
  useEffect(() => {
    if (preview) previewRef.current?.focus();
  }, [preview]);
  const children = profiles.filter((profile) => profile.role === 'child' && profile.active);
  const canLinkChild = me?.role === 'admin' || me?.role === 'parent';
  const targetProfileId = targetId || me?.id || '';

  const linked = data?.linked === true && data.status === 'active';
  const lost = data?.status === 'authorization_lost';
  const pending = data?.pending?.length ?? 0;

  const checkCode = async () => {
    const normalized = code.replace(/[^A-Za-z0-9]/g, '');
    setFormError('');
    setFormErrorField('');
    setPreviewError('');
    setLinkSaved(false);
    if (!serverUrl.trim()) {
      setFormError('Enter the Carribrary server address.');
      setFormErrorField('server');
      serverRef.current?.focus();
      return;
    }
    if (normalized.length !== 8) {
      setFormError('Enter the 8-character one-time code from Carribrary.');
      setFormErrorField('code');
      codeRef.current?.focus();
      return;
    }
    setBusy(true);
    let failed = false;
    try {
      const result = await api.post<Preview>('/api/reading/link/preview', {
        serverUrl,
        code,
        profileId: targetProfileId,
      });
      setPreview(result);
      setCode('');
      notify('Code checked. Confirm the server and profile below.', 'success');
    } catch (error) {
      const message = error instanceof ApiError ? error.message : 'Carribrary could not check that code.';
      failed = true;
      setFormError(message);
      setFormErrorField('form');
    } finally {
      setBusy(false);
      if (failed) window.setTimeout(() => checkButtonRef.current?.focus(), 0);
    }
  };

  const confirm = async () => {
    if (!preview) return;
    setBusy(true);
    setPreviewError('');
    let saved = linkSaved;
    let completed = false;
    try {
      if (!saved) {
        await api.post('/api/reading/link', { previewId: preview.previewId, profileId: preview.profile.id });
        saved = true;
        setLinkSaved(true);
      }
      const refreshError = await refresh();
      if (refreshError) {
        setPreviewError(
          saved
            ? `The link was saved, but the reading list did not refresh. ${refreshError.message}`
            : refreshError.message,
        );
        return;
      }
      setPreview(null);
      setLinkSaved(false);
      setServerUrl('');
      setTargetId('');
      completed = true;
      notify('Carribrary reading linked to this profile', 'success');
    } catch (error) {
      setPreviewError(error instanceof ApiError ? error.message : 'That link could not be saved.');
    } finally {
      setBusy(false);
      window.setTimeout(() => {
        if (completed) titleRef.current?.focus();
        else confirmRef.current?.focus();
      }, 0);
    }
  };

  const sync = async () => {
    setBusy(true);
    try {
      const next = await api.post<ReadingStatus>('/api/reading/sync');
      await refresh();
      notify(
        next.pending?.length
          ? 'Carribrary is reachable. Some edits still need attention.'
          : 'Reading refreshed from Carribrary',
        next.pending?.length ? 'info' : 'success',
      );
    } catch (error) {
      notify(error instanceof ApiError ? error.message : 'Reading could not be refreshed.', 'error');
    } finally {
      setBusy(false);
      window.setTimeout(() => syncRef.current?.focus(), 0);
    }
  };

  const disconnect = async () => {
    if (!window.confirm('Disconnect Carribrary from this FCC profile? Carribrary keeps its own reading records.')) return;
    setBusy(true);
    let disconnected = false;
    try {
      await api.del('/api/reading/link');
      await refresh();
      disconnected = true;
      notify('Carribrary disconnected. Its records were not changed.', 'success');
    } catch (error) {
      notify(error instanceof ApiError ? error.message : 'That link could not be disconnected.', 'error');
    } finally {
      setBusy(false);
      if (disconnected) window.setTimeout(() => titleRef.current?.focus(), 0);
    }
  };

  return (
    <div className="feed-block" role="group" aria-labelledby={titleId} aria-busy={busy}>
      <div className="feed-block__head">
        <span className="connector__icon"><Icon name="book" size={15} /></span>
        <div style={{ minWidth: 0 }}>
          <h3 ref={titleRef} id={titleId} className="setting-row__title" tabIndex={-1}>Carribrary reading</h3>
          <div className="setting-row__desc">
            Link one Carribrary reader to this FCC profile only. The reader can be an approved borrower account or a
            librarian-managed household reader. The link shares reading progress: the book, current page and finished
            state, both ways. Carribrary 2.0.66 grants progress only, so ratings, the yearly goal, loans and holds are
            not included. Notes and the encrypted My Reading list always stay in Carribrary, and FCC never asks for its
            passphrase or recovery code.
          </div>
        </div>
        <div className="spacer" />
        {linked ? <span className="pill pill--done">Linked</span> : lost ? <span className="pill pill--overdue">Reconnect</span> : null}
      </div>

      {loading && !data ? <p className="help" role="status">Checking this profile’s link…</p> : null}

      {linked ? (
        <>
          <div className="connector" style={{ flexWrap: 'wrap' }}>
            <span className="status-dot" aria-hidden="true" />
            <div style={{ minWidth: 0, flex: '1 1 180px' }}>
              <div className="setting-row__title">{data.libraryName || 'Carribrary'} · {data.reader?.name}</div>
              <div className="setting-row__desc">
                {data.serverUrl} → FCC profile {data.profile?.name ?? me?.displayName}
                {data.lastSyncAt ? ` · synced ${timeAgo(data.lastSyncAt)}` : ' · not synced yet'}
                {pending ? ` · ${pending} edit${pending === 1 ? '' : 's'} waiting` : ''}
                {data.grants
                  ? ` · ${[
                      'progress',
                      data.grants.ratings ? 'ratings' : '',
                      data.grants.goal ? 'goal' : '',
                      data.grants.loans ? 'loans' : '',
                      data.grants.holds ? 'holds' : '',
                    ].filter(Boolean).join(', ')} shared`
                  : ''}
              </div>
            </div>
            <div className="row gap-8" style={{ flexWrap: 'wrap', marginLeft: 'auto', minWidth: 0 }}>
              <Link className="btn btn--sm" to="/reading" data-focusable>
                <Icon name="book" size={14} /> My Reading
              </Link>
              <button ref={syncRef} className="btn btn--sm" disabled={busy} onClick={() => void sync()} data-focusable>
                <Icon name="refresh" size={14} /> Sync now
              </button>
              <button className="btn btn--sm btn--danger" disabled={busy} onClick={() => void disconnect()} data-focusable>
                Disconnect
              </button>
            </div>
          </div>
          {data.stale ? (
            <div className="banner" style={{ marginTop: 8 }} role="status">
              <Icon name="wifiOff" size={15} />
              <span>{data.message ?? 'Carribrary is unreachable. Some reading may be out of date.'}</span>
            </div>
          ) : null}
        </>
      ) : (
        <>
          {lost || data?.status === 'disconnected' ? (
            <div className="banner" style={{ marginTop: 8 }} role="status">
              <Icon name="lock" size={15} />
              <span>
                {data?.message ?? 'Connect this profile again with a new one-time code from Carribrary.'}
                {data?.lastSyncAt ? ` Last synced ${timeAgo(data.lastSyncAt)}.` : ''}
              </span>
            </div>
          ) : null}
          {me?.role === 'child' ? (
            <div className="banner" style={{ marginTop: 10 }}>
              <Icon name="lock" size={15} />
              <span>A parent or administrator must connect Carribrary for a child profile from their own sign-in.</span>
            </div>
          ) : (
          <>
          {canLinkChild && children.length ? (
            <Field label="Link to profile" hint="A parent or administrator can authorize a child's Carribrary connection." labelId={targetLabelId} hintId={targetHintId}>
              <select className="input" aria-labelledby={targetLabelId} aria-describedby={targetHintId} value={targetProfileId} disabled={busy} onChange={(event) => { setTargetId(event.target.value); setPreview(null); setPreviewError(''); setLinkSaved(false); }} data-focusable>
                <option value={me?.id}>Myself ({me?.displayName})</option>
                {children.map((child) => (
                  <option key={child.id} value={child.id}>{child.displayName}</option>
                ))}
              </select>
            </Field>
          ) : null}
          <div className="form-grid" style={{ marginTop: 10 }}>
            <Field label="Carribrary server" hint="Use the full HTTPS address. Home-network HTTP is accepted only on the LAN." labelId={serverLabelId} hintId={serverHintId}>
              <input
                ref={serverRef}
                className="input"
                type="url"
                inputMode="url"
                placeholder="https://books.example.org"
                value={serverUrl}
                onChange={(event) => { setServerUrl(event.target.value); if (formError) setFormError(''); if (formErrorField) setFormErrorField(''); }}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                required
                aria-required="true"
                aria-labelledby={serverLabelId}
                aria-invalid={formErrorField === 'server' ? true : undefined}
                aria-describedby={[serverHintId, formErrorField === 'server' ? formErrorId : ''].filter(Boolean).join(' ') || undefined}
              />
            </Field>
            <Field label="One-time code" hint="Make the code in Carribrary under Account → Connected reading. It expires after 10 minutes." labelId={codeLabelId} hintId={codeHintId}>
              <input
                ref={codeRef}
                className="input"
                inputMode="text"
                placeholder="ABCD-EFGH"
                value={code}
                onChange={(event) => { setCode(event.target.value.toUpperCase()); if (formError) setFormError(''); if (formErrorField) setFormErrorField(''); }}
                maxLength={20}
                autoComplete="one-time-code"
                autoCapitalize="characters"
                spellCheck={false}
                required
                aria-required="true"
                aria-labelledby={codeLabelId}
                aria-invalid={formErrorField === 'code' ? true : undefined}
                aria-describedby={[codeHintId, formErrorField === 'code' ? formErrorId : ''].filter(Boolean).join(' ') || undefined}
              />
            </Field>
          </div>
          {formError ? <p id={formErrorId} className="auth-error" role="alert" style={{ marginTop: 8 }}>{formError}</p> : null}
          <div className="row gap-8" style={{ flexWrap: 'wrap', marginTop: 8 }}>
            <button
              ref={checkButtonRef}
              className="btn btn--sm btn--primary"
              disabled={busy}
              onClick={() => void checkCode()}
              data-focusable
            >
              <Icon name="wifi" size={14} /> Check code
            </button>
            <span className="help">
              Only this FCC profile ({me?.displayName}) can read the linked reading. Administrators have no access to it.
            </span>
          </div>
          {preview ? (
            <div
              ref={previewRef}
              className="banner"
              style={{ marginTop: 10, alignItems: 'flex-start' }}
              role="region"
              aria-label="Confirm Carribrary connection"
              tabIndex={-1}
            >
              <Icon name="shield" size={15} />
              <div style={{ minWidth: 0 }}>
                <div><strong>{preview.libraryName}</strong> at {preview.serverUrl}</div>
                <div>
                  Carribrary reader <strong>{preview.reader.name}</strong> → FCC profile{' '}
                  <strong>{preview.profile.name}</strong>
                </div>
                <p className="help" style={{ marginTop: 6 }}>
                  {preview.progressConsent
                    ? 'Carribrary reports that this reader allowed progress sharing. FCC requests only the book title, current page and finished state, and sends page updates back. It does not request notes, ratings, goals, loans, holds or other borrowers.'
                    : 'Carribrary has not allowed progress sharing for this reader, so nothing was linked and no book, page or loan was copied. Open Carribrary, allow progress under Account → Connected reading, then make a new code.'}
                </p>
                {preview.progressConsent ? null : (
                  <a className="btn btn--sm" href={preview.openInCarribrary} target="_blank" rel="noreferrer" data-focusable>
                    <Icon name="arrowRight" size={14} /> Open in Carribrary
                  </a>
                )}
                {previewError ? <p id={previewErrorId} className="auth-error" role="alert" style={{ marginTop: 6 }}>{previewError}</p> : null}
                <div className="row gap-8" style={{ marginTop: 8 }}>
                  <button ref={confirmRef} className="btn btn--sm btn--primary" disabled={busy || !preview.progressConsent} aria-describedby={previewError ? previewErrorId : undefined} onClick={() => void confirm()} data-focusable>
                    <Icon name={linkSaved ? 'refresh' : 'check'} size={14} /> {linkSaved ? 'Retry refresh' : 'Link this reader'}
                  </button>
                  <button className="btn btn--sm" disabled={busy} onClick={() => { setPreview(null); setPreviewError(''); setLinkSaved(false); checkButtonRef.current?.focus(); }} data-focusable>
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          </>
          )}
        </>
      )}
    </div>
  );
}
