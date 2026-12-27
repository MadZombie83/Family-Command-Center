/**
 * Official weather alerts (US National Weather Service).
 *
 * Two rules drive this file:
 *  - an alert is only ever what the NWS published, quoted with its issuer and
 *    times; household messages are never presented as official warnings;
 *  - cached data is labelled. When the source cannot be reached the last
 *    snapshot stays visible and `stale` is true — an outage never becomes a
 *    new warning, and never silently becomes "all clear" either.
 */

export type AlertSeverity = 'Extreme' | 'Severe' | 'Moderate' | 'Minor' | 'Unknown';

export interface AlertLocation {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
  state: string | null;
  zone: string | null;
  timezone: string | null;
  createdAt: string;
}

export interface HouseholdAlert {
  id: string;
  event: string;
  headline: string;
  description: string;
  instruction: string;
  severity: AlertSeverity;
  certainty: string;
  urgency: string;
  category: string;
  /** First NWS zone plus "+N more" when the alert covers several zones. */
  area: string;
  /** Full NWS area description for the alert details page. */
  areaFull?: string;
  senderName: string;
  effective: string | null;
  expires: string | null;
  ends: string | null;
  locations: string[];
  firstSeen: string;
  lastSeen: string;
}

export interface AlertsSnapshot {
  configured: boolean;
  locations: AlertLocation[];
  alerts: HouseholdAlert[];
  /** When the household server last completed a successful fetch. */
  updatedAt: string | null;
  stale: boolean;
  error: string | null;
  source: 'NWS';
}

export const ALERT_SOURCE = 'National Weather Service';
export const ALERT_ATTRIBUTION = 'Official alerts from the National Weather Service (weather.gov)';

const RANK: Record<AlertSeverity, number> = {
  Extreme: 0,
  Severe: 1,
  Moderate: 2,
  Minor: 3,
  Unknown: 4,
};

export function severityRank(severity: string): number {
  return RANK[(severity as AlertSeverity) ?? 'Unknown'] ?? 4;
}

export function normalizeSeverity(value: string | null | undefined): AlertSeverity {
  const text = (value ?? '').trim().toLowerCase();
  if (text === 'extreme') return 'Extreme';
  if (text === 'severe') return 'Severe';
  if (text === 'moderate') return 'Moderate';
  if (text === 'minor') return 'Minor';
  return 'Unknown';
}

/** The most serious alert in a list, or null when there is none. */
export function worstAlert(alerts: HouseholdAlert[]): HouseholdAlert | null {
  return alerts.reduce<HouseholdAlert | null>((worst, alert) =>
    !worst || severityRank(alert.severity) < severityRank(worst.severity) ? alert : worst, null);
}

export function severityLabel(severity: AlertSeverity): string {
  return severity === 'Unknown' ? 'Unrated' : severity;
}

/**
 * Keep the one-line alert banner short: the first NWS zone plus a count of the
 * other zones. The details page uses the full area description.
 */
export function summarizeAlertArea(area: string | null | undefined): string {
  const zones = (area ?? '').split(';').map((part) => part.trim()).filter(Boolean);
  if (!zones.length) return '';
  return zones.length === 1 ? zones[0] : `${zones[0]} +${zones.length - 1} more`;
}
