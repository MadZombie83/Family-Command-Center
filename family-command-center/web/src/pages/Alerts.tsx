import { useState } from 'react';
import { AlertBannerIcon } from '../components/AlertBanner.js';
import { EmptyState, Field, Page } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import { useApp } from '../lib/store.js';
import { useAlertsFeed } from '../lib/alerts-feed.js';
import { timeLabel } from '../lib/format.js';
import {
  ALERT_ATTRIBUTION,
  severityLabel,
  severityRank,
  type AlertsSnapshot,
  type HouseholdAlert,
} from '../../../shared/alerts.js';
import '../styles/community.css';

export function AlertsPage() {
  const { can, readOnly, mutate, timezone, settings } = useApp();
  const { data, error, refresh, replace } = useAlertsFeed();
  const [place, setPlace] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const canManage = can('manage_alert_locations') && !readOnly;

  const alerts = [...(data?.alerts ?? [])].sort((a, b) => severityRank(a.severity) - severityRank(b.severity));

  async function addPlace(): Promise<void> {
    const query = place.trim();
    if (!query || busy) return;
    setBusy(true);
    setMessage('');
    try {
      await mutate('POST', '/api/alerts/locations', { label: query, query });
      setPlace('');
      await refresh();
    } catch (failure) {
      setMessage((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function removePlace(id: string): Promise<void> {
    setBusy(true);
    try {
      await mutate('DELETE', `/api/alerts/locations/${encodeURIComponent(id)}`);
      await refresh();
    } catch (failure) {
      setMessage((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function refreshNow(): Promise<void> {
    setBusy(true);
    setMessage('');
    try {
      // The POST returns the snapshot it just fetched. Apply that directly so a
      // GET already in flight from a broadcast cannot answer with older data.
      replace(await mutate<AlertsSnapshot>('POST', '/api/alerts/refresh'));
    } catch (failure) {
      setMessage((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page
      title="Emergency alerts"
      subtitle="Official weather warnings for the places your household watches"
      icon="alert"
      help="alerts"
      actions={
        <button className="btn btn--sm" onClick={() => void refreshNow()} disabled={busy || readOnly} data-focusable>
          <Icon name="refresh" size={14} /> Check now
        </button>
      }
    >
      {error ? <div className="banner banner--warn" role="alert">{error.message}</div> : null}
      {message ? <div className="banner banner--warn" role="alert">{message}</div> : null}
      {data && !data.configured ? (
        <EmptyState
          icon="alert"
          title="No places watched yet"
          hint={canManage
            ? 'Add a city or ZIP below and the household server will watch the official National Weather Service feed for it.'
            : 'Ask a parent or administrator to add the places your household watches.'}
        />
      ) : null}
      {data?.stale && data.configured ? (
        <p className="alerts__stale">
          <strong>{alerts.length > 0 ? 'Showing the last saved alerts.' : 'The official alert feed could not be checked.'}</strong>{' '}
          {data.error
            ? `The National Weather Service could not be reached (${data.error}). This is an outage, not an all-clear.`
            : 'The feed has not been checked recently.'}
          {data.updatedAt ? ` Last checked ${timeLabel(data.updatedAt, timezone, settings?.use24Hour)}.` : ''}
        </p>
      ) : null}

      <div className="alerts">
        <div className="alerts__grid">
          {alerts.map((alert) => (
            <AlertCard key={alert.id} alert={alert} timezone={timezone} use24Hour={settings?.use24Hour ?? false} />
          ))}
        </div>
        {data?.configured && !data.stale && !error && alerts.length === 0 ? (
          <p className="alerts__notice">
            <AlertBannerIcon /> No active official alerts for your saved places right now.
            {data.updatedAt ? ` Last checked ${timeLabel(data.updatedAt, timezone, settings?.use24Hour)}.` : ''}
          </p>
        ) : null}

        {canManage ? (
          <section className="panel" aria-labelledby="watched-places">
            <header className="panel__head">
              <span className="panel__icon"><Icon name="mapPin" size={17} /></span>
              <div className="panel__titles">
                <h2 className="panel__title" id="watched-places">Watched places</h2>
                <div className="panel__sub">The server asks the National Weather Service for these places only.</div>
              </div>
            </header>
            <div className="panel__body stack gap-12">
              <form className="alerts__add" onSubmit={(event) => { event.preventDefault(); void addPlace(); }}>
                <Field label="City or ZIP code">
                  <input className="input" value={place} maxLength={120} placeholder="Louisville, CO or 80027"
                    onChange={(event) => setPlace(event.target.value)} />
                </Field>
                <button className="btn btn--primary" type="submit" disabled={busy || !place.trim()} data-focusable>
                  <Icon name="plus" size={15} /> Add place
                </button>
              </form>
              <div className="alerts__locations">
                {(data?.locations ?? []).map((location) => (
                  <div className="alerts__location" key={location.id}>
                    <Icon name="mapPin" size={16} />
                    <strong>{location.label}</strong>
                    <span className="muted">
                      {location.state ? `${location.state} · ` : ''}
                      {location.zone ? `zone ${location.zone}` : 'zone still being confirmed'}
                    </span>
                    <button className="btn btn--sm btn--ghost" type="button" disabled={busy}
                      onClick={() => void removePlace(location.id)} data-focusable>
                      <Icon name="trash" size={14} /> Remove
                    </button>
                  </div>
                ))}
                {(data?.locations.length ?? 0) === 0 ? <p className="muted">No places yet.</p> : null}
              </div>
            </div>
          </section>
        ) : null}

        <p className="alerts__source">
          {ALERT_ATTRIBUTION}. Alerts are relayed as published; always follow instructions from local officials.
          Household messages are never shown here — only the weather service can put an alert on this page.
        </p>
      </div>
    </Page>
  );
}

function AlertCard({ alert, timezone, use24Hour }: { alert: HouseholdAlert; timezone: string; use24Hour: boolean }) {
  const severityClass = alert.severity.toLowerCase();
  return (
    <article className={`alert-card alert-card--${severityClass}`}>
      <div className="alert-card__head">
        <span className={`severity-chip severity-chip--${severityClass}`}>{severityLabel(alert.severity)}</span>
        <h2>{alert.event}</h2>
      </div>
      <p>{alert.headline}</p>
      <div className="alert-card__meta">
        {alert.areaFull || alert.area ? <span>{alert.areaFull || alert.area}</span> : null}
        {alert.expires ? <span>Until {timeLabel(alert.expires, timezone, use24Hour)}</span> : null}
        {alert.urgency ? <span>{alert.urgency}</span> : null}
      </div>
      {alert.description ? (
        <details>
          <summary data-focusable>Full alert text</summary>
          <p className="alert-card__body">{alert.description}</p>
        </details>
      ) : null}
      {alert.instruction ? <p className="alert-card__instruction"><strong>What to do:</strong> {alert.instruction}</p> : null}
      <p className="alerts__source">Issued by {alert.senderName || 'the National Weather Service'}.</p>
    </article>
  );
}
