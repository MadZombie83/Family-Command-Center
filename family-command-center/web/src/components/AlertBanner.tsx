import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from './Icon.js';
import { useAlertsFeed } from '../lib/alerts-feed.js';
import { severityLabel, worstAlert } from '../../../shared/alerts.js';
import { isModuleAvailable } from '../../../shared/modules.js';
import { useApp } from '../lib/store.js';
import { viewerModuleTarget } from '../lib/modules.js';

const DISMISS_KEY = 'fcc.alerts.dismissed';

/**
 * The household's one-line view of official weather alerts. It shows exactly
 * what the weather service published (never a household message), stays out of
 * the way when nothing is active, and can be dismissed for the current set of
 * alerts — a new warning comes back.
 */
export function AlertBanner() {
  const { settings, bootstrap } = useApp();
  const enabled = isModuleAvailable(settings, 'alerts', viewerModuleTarget(bootstrap));
  const { data } = useAlertsFeed(enabled);
  const [dismissed, setDismissed] = useState<string>(() => {
    try { return sessionStorage.getItem(DISMISS_KEY) ?? ''; } catch { return ''; }
  });

  if (!enabled) return null;
  const alerts = data?.alerts ?? [];
  const worst = worstAlert(alerts);
  if (!worst) return null;
  const key = alerts.map((alert) => alert.id).sort().join(',');
  if (dismissed && dismissed === key) return null;

  const extra = alerts.length - 1;
  return (
    <div
      className={`alert-banner alert-banner--${worst.severity.toLowerCase()}`}
      role="status"
      aria-live="polite"
      data-focusable
    >
      <Icon name="alert" size={20} />
      <strong>{worst.event}</strong>
      <span className="alert-banner__meta">
        {severityLabel(worst.severity)} · {worst.area || worst.headline}
        {extra > 0 ? ` · +${extra} more` : ''}
      </span>
      <span className="alert-banner__actions">
        <Link className="btn btn--sm" to="/alerts" data-focusable>Alert details</Link>
        <button
          className="btn btn--sm btn--ghost"
          type="button"
          aria-label="Hide this alert banner"
          data-focusable
          onClick={() => {
            setDismissed(key);
            try { sessionStorage.setItem(DISMISS_KEY, key); } catch { /* private mode */ }
          }}
        >
          <Icon name="x" size={15} />
        </button>
      </span>
    </div>
  );
}

/** A quiet check mark used when there is nothing active. */
export function AlertBannerIcon() {
  return <Icon name="check" size={15} />;
}
