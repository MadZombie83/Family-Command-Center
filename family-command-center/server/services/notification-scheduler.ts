import { get } from '../db.js';
import { listProfiles } from './profiles.js';
import { generateNotifications } from './notifications.js';
import { alertsNeedRefresh, refreshAlerts } from './alerts.js';

/**
 * Run reminder generation and official-alert polling without a browser open.
 * A closed phone only receives a push after the server has created the
 * notification, so this tick is what makes closed-app delivery possible for
 * chores, bills, events, trips, messages and severe weather alerts.
 */
export function runNotificationTick(options: { now?: number } = {}): void {
  const household = get<{ id: string; timezone: string }>('SELECT id, timezone FROM household LIMIT 1');
  if (!household) return;
  try {
    generateNotifications(household.timezone, household.id, listProfiles());
  } catch {
    /* one failed generation must not stop alert polling */
  }
  if (alertsNeedRefresh(household.id, options.now ?? Date.now())) {
    void refreshAlerts(household.id, options.now === undefined ? {} : { now: options.now });
  }
}

export function startNotificationScheduler(log: {
  info: (obj: unknown, msg?: string) => void;
  warn: (obj: unknown, msg?: string) => void;
}): () => void {
  const tick = () => {
    try {
      runNotificationTick();
    } catch (err) {
      log.warn({ err }, 'notification scheduler failed');
    }
  };
  tick();
  const timer = setInterval(tick, 60_000);
  timer.unref?.();
  return () => clearInterval(timer);
}
