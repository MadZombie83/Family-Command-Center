import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError, newIdempotencyKey } from '../lib/api.js';
import { timeAgo } from '../lib/format.js';
import { useApp, useResource } from '../lib/store.js';
import { Icon } from '../components/Icon.js';
import { Page, Panel } from '../components/ui.js';
import type { ReadingStatus } from '../components/ReaderLinkSettings.js';

const STATUS_LABEL: Record<string, string> = {
  reading: 'Currently reading',
  want: 'Want to read',
  finished: 'Finished',
};

function dueLabel(value: string): string {
  const date = new Date(`${value}T12:00:00`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function ratingLabel(rating: number): string {
  return '★★★★★'.slice(0, Math.max(0, Math.min(5, rating))) + '☆☆☆☆☆'.slice(0, 5 - Math.max(0, Math.min(5, rating)));
}

function loanLabel(loan: NonNullable<ReadingStatus['loans']>[number]): string {
  if (loan.returnedDate) return `Returned ${dueLabel(loan.returnedDate)}`;
  if (loan.dueDate) return loan.overdue ? `Overdue · was due ${dueLabel(loan.dueDate)}` : `Due ${dueLabel(loan.dueDate)}`;
  return 'No due date';
}

/** A visual bar with the value exposed to assistive technology. */
function ProgressTrack({
  percent,
  label,
  valueText,
}: {
  percent: number;
  label: string;
  valueText: string;
}) {
  const value = Math.min(100, Math.max(0, Math.round(percent)));
  return (
    <div
      className="progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-valuetext={valueText}
    >
      <div className="progress__fill" style={{ width: `${value}%` }} />
    </div>
  );
}

function HoldsPanel({ holds }: { holds: NonNullable<ReadingStatus['holds']> }) {
  if (!holds.length) return null;
  return (
    <Panel title="Holds and requests" subtitle="Carribrary circulation · read-only here" icon="clock" accent="amber">
      {holds.map((hold) => (
        <div className="feed-block" key={hold.holdId}>
          <div className="feed-block__head">
            <span className="connector__icon"><Icon name="book" size={16} /></span>
            <div style={{ minWidth: 0 }}>
              <h3 className="setting-row__title">{hold.title || 'Untitled book'}</h3>
              <div className="setting-row__desc">
                {hold.author ? `${hold.author} · ` : ''}
                {hold.stage === 'ready' ? 'Ready to collect' : hold.stage === 'approved' ? 'Approved request' : 'Pending request'}
                {hold.status === 'pending' ? ' · waiting for library approval' : ''}
              </div>
            </div>
          </div>
        </div>
      ))}
    </Panel>
  );
}

/** A Carribrary cover, loaded through this server and never from the browser. */
function CoverImage({
  kind,
  id,
  version,
  hasCover,
}: {
  kind: 'cover' | 'loan-cover';
  id: string;
  version: string;
  hasCover: boolean;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [kind, id, version]);
  if (!hasCover || failed) {
    return <span className="connector__icon"><Icon name="book" size={16} /></span>;
  }
  return (
    <img
      className="reading-cover"
      src={`/api/reading/${kind}/${encodeURIComponent(id)}?v=${encodeURIComponent(version)}`}
      alt=""
      loading="lazy"
      width={46}
      height={66}
      onError={() => setFailed(true)}
    />
  );
}

function LibraryMark({ size = 24 }: { size?: number }) {
  const [failed, setFailed] = useState(false);
  const radius = Math.round(size * 0.27);
  if (failed) {
    return (
      <span
        className="reading-library-mark__fallback"
        aria-hidden="true"
        style={{ width: size, height: size, borderRadius: radius }}
      >
        <Icon name="book" size={Math.max(12, size - 8)} />
      </span>
    );
  }
  return (
    <img
      className="reading-library-mark"
      src="/api/reading/library-icon?v=2"
      alt=""
      width={size}
      height={size}
      style={{ width: size, height: size, borderRadius: radius }}
      onError={() => setFailed(true)}
    />
  );
}

function ReadingRow({
  entry,
  pending,
  onChanged,
}: {
  entry: NonNullable<ReadingStatus['entries']>[number];
  pending: NonNullable<ReadingStatus['pending']>[number] | undefined;
  onChanged: () => Promise<unknown>;
}) {
  const { notify } = useApp();
  const titleId = useId();
  const errorId = useId();
  const helpId = useId();
  const saveErrorId = useId();
  const pageRef = useRef<HTMLInputElement>(null);
  const totalRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const [page, setPage] = useState(String(entry.currentPage));
  const [total, setTotal] = useState(entry.totalPages > 0 ? String(entry.totalPages) : '');
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState('');
  const current = page.trim() === '' ? Number.NaN : Number(page);
  const totalNumber = total.trim() === '' ? undefined : Number(total);
  const pageError = !Number.isInteger(current) || current < 0 || current > 100000
    ? 'Enter a whole current page from 0 to 100000.'
    : '';
  const totalError = totalNumber !== undefined && (!Number.isInteger(totalNumber) || totalNumber < 0 || totalNumber > 100000)
    ? 'Enter a whole total page count from 0 to 100000, or leave it blank.'
    : '';
  const orderError = !pageError && !totalError && totalNumber !== undefined && totalNumber > 0 && current > totalNumber
    ? 'The current page cannot be after the last page.'
    : '';
  const validation = pageError || totalError || orderError;
  const valid = !validation;
  const percent = entry.totalPages > 0 ? Math.min(100, Math.round((entry.currentPage / entry.totalPages) * 100)) : 0;
  const describedBy = `${helpId}${validation ? ` ${errorId}` : ''}${saveError ? ` ${saveErrorId}` : ''}`;

  // A newer remote revision updates the fields, but never overwrites a field
  // the reader is still typing in.
  useEffect(() => {
    const active = document.activeElement;
    if (active === pageRef.current || active === totalRef.current) return;
    setPage(String(entry.currentPage));
    setTotal(entry.totalPages > 0 ? String(entry.totalPages) : '');
  }, [entry.entryId, entry.revision, entry.currentPage, entry.totalPages]);

  const save = async () => {
    if (!valid || busy) return;
    const restoreFocus = document.activeElement === saveRef.current;
    setBusy(true);
    setSaveError('');
    try {
      const result = await api.post<{ committed?: boolean; pending?: boolean }>('/api/reading/progress', {
        entryId: entry.entryId,
        currentPage: current,
        ...(totalNumber === undefined ? {} : { totalPages: totalNumber }),
        requestId: newIdempotencyKey(),
      });
      if (result.pending) notify('Carribrary is offline. This page is waiting to send.', 'info');
      else notify('Page sent to Carribrary', 'success');
      await onChanged();
    } catch (error) {
      const message = error instanceof ApiError ? error.message : 'This page could not be saved.';
      setSaveError(message);
      notify(message, 'error');
      await onChanged();
    } finally {
      setBusy(false);
      if (restoreFocus) window.setTimeout(() => saveRef.current?.focus(), 0);
    }
  };

  return (
    <div
      className="feed-block"
      style={{ marginTop: 10 }}
      role="group"
      aria-labelledby={titleId}
      aria-busy={busy}
    >
      <div className="feed-block__head">
        <CoverImage kind="cover" id={entry.entryId} version={String(entry.revision)} hasCover={Boolean(entry.coverUrl)} />
        <div style={{ minWidth: 0 }}>
          <h3 id={titleId} className="setting-row__title">{entry.title || 'Untitled book'}</h3>
          <div className="setting-row__desc">
            {entry.author ? `${entry.author} · ` : ''}
            {STATUS_LABEL[entry.status] ?? entry.status}
            {entry.dueDate ? ` · due ${dueLabel(entry.dueDate)}` : ''}
            {entry.status === 'finished' && entry.finishedAt ? ` · finished ${dueLabel(entry.finishedAt)}` : ''}
            {entry.startedDate ? ` · started ${dueLabel(entry.startedDate)}` : ''}
            {entry.sessions.length ? ` · ${entry.sessions.length} earlier ${entry.sessions.length === 1 ? 'reading' : 'readings'}` : ''}
          </div>
        </div>
        <div className="spacer" />
        {entry.rating > 0 ? <span className="pill pill--muted" aria-label={`${entry.rating} out of 5 stars`}>{ratingLabel(entry.rating)}</span> : null}
        {entry.totalPages > 0 ? <span className="pill pill--muted">Page {entry.currentPage} of {entry.totalPages}</span> : <span className="pill pill--muted">Page {entry.currentPage}</span>}
      </div>

      {entry.totalPages > 0 ? (
        <ProgressTrack
          percent={percent}
          label={`Reading progress for ${entry.title || 'this book'}`}
          valueText={`${entry.currentPage} of ${entry.totalPages} pages, ${percent}%`}
        />
      ) : null}

      {pending ? (
        <div className="banner" style={{ marginTop: 8 }} role="status">
          <Icon name={pending.state === 'failed' ? 'alert' : 'clock'} size={15} />
          <span>
            {pending.state === 'failed'
              ? pending.error ?? 'This edit needs review. Carribrary has newer progress.'
              : 'Waiting for Carribrary. The edit is not saved there yet.'}
          </span>
        </div>
      ) : null}

      <div className="row gap-8" style={{ flexWrap: 'wrap', alignItems: 'end', marginTop: 10 }}>
        <label className="field" style={{ maxWidth: 130 }}>
          <span>Current page</span>
          <input
            ref={pageRef}
            className="input"
            type="number"
            min={0}
            max={100000}
            step={1}
            value={page}
            onChange={(event) => { setPage(event.target.value); setSaveError(''); }}
            aria-label={`Current page for ${entry.title || 'this book'}`}
            aria-invalid={pageError !== '' || orderError !== '' ? true : undefined}
            aria-describedby={describedBy}
          />
        </label>
        <label className="field" style={{ maxWidth: 130 }}>
          <span>Total pages</span>
          <input
            ref={totalRef}
            className="input"
            type="number"
            min={0}
            max={100000}
            step={1}
            value={total}
            onChange={(event) => { setTotal(event.target.value); setSaveError(''); }}
            aria-label={`Total pages for ${entry.title || 'this book'}`}
            aria-invalid={totalError !== '' ? true : undefined}
            aria-describedby={describedBy}
          />
        </label>
        <button
          ref={saveRef}
          className="btn btn--sm btn--primary"
          disabled={busy || !valid}
          onClick={() => void save()}
          data-focusable
        >
          <Icon name="check" size={14} /> Save page
        </button>
        <span className="help" id={helpId} style={{ flex: '1 1 100%', minWidth: 0, lineHeight: 1.45 }}>
          The linked reading record is checked before every save, so a newer page is never silently overwritten.
        </span>
      </div>
      {validation ? <p id={errorId} className="auth-error" role="alert" style={{ marginTop: 6 }}>{validation}</p> : null}
      {saveError ? <p id={saveErrorId} className="auth-error" role="alert" style={{ marginTop: 6 }}>{saveError}</p> : null}
    </div>
  );
}

export function ReadingPage() {
  const { me, bootstrap, notify, brandingName } = useApp();
  const withCachedData = useResource<ReadingStatus>(me ? '/api/reading' : null, [me?.id], {
    // Reading is private. Never keep a copy in this browser’s shared cache.
    cache: false,
    scopes: [],
  });
  const readOnly = bootstrap?.device === 'tv';
  const data = withCachedData.data;

  useEffect(() => {
    const base = brandingName || 'Family Command Center';
    document.title = `My Reading · ${base}`;
    return () => { document.title = base; };
  }, [brandingName]);

  if (readOnly) {
    return (
      <div className="page">
        <Page title="My Reading" subtitle="Private to each family member" icon="book" />
        <Panel title="Private on a phone or computer" icon="lock" accent="amber">
          <p className="muted">Carribrary reading is hidden on shared televisions. Open My Reading on your own phone or computer.</p>
        </Panel>
      </div>
    );
  }

  const linked = data?.linked === true && data.status === 'active';
  const entries = data?.entries ?? [];
  const pending = data?.pending ?? [];
  const loans = data?.loans ?? [];
  const holds = data?.holds ?? [];
  const annualGoal = data?.annualGoal ?? 0;
  const completedThisYear = data?.completedThisYear ?? 0;
  const goalYear = data?.year ?? new Date().getFullYear();
  const goalPercent = annualGoal > 0 ? Math.min(100, Math.round((completedThisYear / annualGoal) * 100)) : 0;
  const syncNow = async () => {
    try {
      const next = await api.post<ReadingStatus>('/api/reading/sync');
      await withCachedData.refresh();
      notify(next.pending?.length ? 'Some edits still need attention' : 'Reading refreshed from Carribrary', next.pending?.length ? 'info' : 'success');
    } catch (error) {
      notify(error instanceof ApiError ? error.message : 'Reading could not be refreshed.', 'error');
    }
  };

  return (
    <div className="page">
      <Page
        title="My Reading"
        subtitle={me ? `Private to ${me.displayName}` : 'Private reading'}
        icon="book"
        actions={
          linked ? (
            <>
              {data?.serverUrl ? (
                <a className="btn btn--sm" href={data.serverUrl} target="_blank" rel="noopener noreferrer" data-focusable>
                  <Icon name="arrowRight" size={14} /> Open Carribrary
                </a>
              ) : null}
              <button className="btn btn--sm" onClick={() => void withCachedData.refresh()} data-focusable>
                <Icon name="refresh" size={14} /> Refresh
              </button>
            </>
          ) : undefined
        }
      />

      {withCachedData.loading && !data ? <p className="muted" role="status">Loading private reading…</p> : null}
      {withCachedData.error ? (
        <Panel title="Reading is unavailable" icon="alert" accent="amber">
          <p role="alert">{withCachedData.error.message}</p>
        </Panel>
      ) : null}

      {!withCachedData.loading && data && !linked ? (
        <Panel title="Connect Carribrary" subtitle="One Carribrary reader, one FCC profile" icon="book" accent="blue">
          <p className="muted">{data.message ?? 'No Carribrary reader is linked to this profile.'}</p>
          {data.lastSyncAt ? <p className="help">Last synced {timeAgo(data.lastSyncAt)}. Cached titles and pages were removed from this device.</p> : null}
          <ol className="muted" style={{ lineHeight: 1.7, paddingLeft: 20 }}>
            <li>For a borrower account, sign in at your Carribrary address and open <strong>Account → Connected reading</strong>.</li>
            <li>
              A librarian can instead open <strong>Reading tracker</strong>, select a household reader and choose <strong>Share with FCC</strong>; no borrower account is needed.
            </li>
            <li>
              Choose <strong>Create a one-time code</strong>. The code expires after 10 minutes and works once.
              The link shares progress only; ratings, the yearly goal, loans and holds are not included.
            </li>
            <li>In FCC open <strong>Settings → Connections → Carribrary reading</strong>, enter the server address and code, then confirm the reader and this profile.</li>
          </ol>
          <Link className="btn btn--sm btn--primary" to="/settings" data-focusable>
            <Icon name="settings" size={14} /> Open Settings
          </Link>
          <p className="help" style={{ marginTop: 10 }}>
            Friends link their own Carribrary account to their own FCC. The two FCC servers never connect or share household data.
          </p>
        </Panel>
      ) : null}

      {linked ? (
        <>
          {data.stale ? (
            <div className="banner" role="status">
              <Icon name="wifiOff" size={15} />
              <span>{data.message ?? 'Carribrary is unreachable. Some reading may be out of date.'}</span>
            </div>
          ) : null}
          <Panel
            title={data.reader?.name ? `${data.reader.name}’s shelf` : 'Current reading'}
            subtitle={`${data.libraryName || 'Carribrary'} · ${data.lastSyncAt ? `synced ${timeAgo(data.lastSyncAt)}` : 'not synced yet'}${pending.length ? ` · ${pending.length} waiting` : ''}`}
            icon="book"
            mark={data.libraryName ? <LibraryMark size={22} /> : undefined}
            accent="teal"
          >
            {entries.length === 0 ? (
              <p className="muted">
                {data.cacheExpired
                  ? 'Cached reading is hidden until Carribrary confirms this link again.'
                  : 'No current reading is on this Carribrary reader’s linked shelf. Add a book or current loan in Carribrary.'}
              </p>
            ) : (
              entries.map((entry) => (
                <ReadingRow
                  key={entry.copyId || entry.entryId}
                  entry={entry}
                  pending={pending.find((item) => item.entryId === entry.entryId)}
                  onChanged={withCachedData.refresh}
                />
              ))
            )}
            <div className="banner" style={{ marginTop: 12 }}>
              <Icon name="lock" size={15} />
              <span>
                This link shares reading progress only: titles, pages and finished state. Ratings, the yearly goal,
                loans and holds appear only when the reader allows them separately in Carribrary. Only this profile
                sees them, and private notes, annotations and full history are never copied here.
              </span>
            </div>
            <div className="row gap-8" style={{ marginTop: 10 }}>
              <Link className="btn btn--sm" to="/settings" data-focusable>
                <Icon name="settings" size={14} /> Manage link
              </Link>
              <button
                className="btn btn--sm"
                onClick={() => void syncNow()}
                data-focusable
              >
                <Icon name="refresh" size={14} /> Sync now
              </button>
            </div>
          </Panel>

          {data.grants?.loans ? <Panel title="Library loans" subtitle="Carribrary circulation · read-only here" icon="download" accent="blue">
            {loans.length === 0 ? (
              <p className="muted">No current or recent loans are linked to this reader.</p>
            ) : (
              loans.map((loan) => (
                <div className="feed-block" key={loan.loanId}>
                  <div className="feed-block__head">
                    <CoverImage kind="loan-cover" id={loan.loanId} version={loan.checkoutDate} hasCover={Boolean(loan.coverUrl)} />
                    <div style={{ minWidth: 0 }}>
                      <h3 className="setting-row__title">{loan.title || 'Untitled book'}</h3>
                      <div className="setting-row__desc">
                        {loan.author ? `${loan.author} · ` : ''}
                        Borrowed {dueLabel(loan.checkoutDate)}
                        {loan.renewalCount ? ` · ${loan.renewalCount} renewed` : ''}
                      </div>
                    </div>
                    <div className="spacer" />
                    <span className={`pill ${loan.overdue ? 'pill--overdue' : loan.returnedDate ? 'pill--muted' : 'pill--done'}`}>
                      {loanLabel(loan)}
                    </span>
                  </div>
                </div>
              ))
            )}
          </Panel> : null}

          {data.grants?.holds ? <HoldsPanel holds={holds} /> : null}

          {annualGoal > 0 ? (
            <Panel title={`${goalYear} reading goal`} subtitle="Set in Carribrary" icon="check" accent="teal">
              <div className="row gap-8" style={{ alignItems: 'baseline', flexWrap: 'wrap' }}>
                <strong>{completedThisYear} of {annualGoal} books</strong>
                <span className="muted">{goalPercent}%</span>
              </div>
              <div style={{ marginTop: 8 }}>
                <ProgressTrack
                  percent={goalPercent}
                  label={`${goalYear} reading goal`}
                  valueText={`${completedThisYear} of ${annualGoal} books, ${goalPercent}%`}
                />
              </div>
            </Panel>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
