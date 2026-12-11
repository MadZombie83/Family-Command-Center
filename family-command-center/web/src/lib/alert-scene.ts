import { severityRank, worstAlert, type HouseholdAlert } from '../../../shared/alerts.js';
import type { WeatherEmergency } from '../../../shared/display-visuals.js';

/**
 * Which hazard scene an official alert earns, if any.
 *
 * A full-screen scene is a stronger claim than a line of text, so the rule is
 * deliberately narrow:
 *  - only an Extreme or Severe alert, as the National Weather Service rated it;
 *  - only the three hazards the weather pack paints;
 *  - only when the NWS **event name** is that hazard's warning or emergency.
 *
 * Familiar words are not enough. A Severe Thunderstorm Warning is not a
 * tornado, a Red Flag Warning is fire weather rather than a fire, and a watch
 * says a hazard is possible rather than happening — none of those earns a
 * scene. The banner and the Alerts page remain the authoritative, worded
 * source; this only chooses which decorative backdrop accompanies them.
 *
 * A stale snapshot keeps its scene, the same way the banner keeps its alert:
 * an alert that has not expired is still the last official copy, and an outage
 * is never an all-clear.
 */
const HAZARDS: readonly (readonly [WeatherEmergency, RegExp])[] = [
  ['tornado', /\btornado (?:warning|emergency)\b/i],
  ['flood', /\bflood (?:warning|emergency)\b/i],
  ['wildfire', /\b(?:wildfire|fire) (?:warning|emergency)\b/i],
];

/** The most serious matching hazard among the household's active alerts. */
/**
 * The hazard scene for the alert the interface actually shows.
 *
 * The kiosk strip and the dashboard banner show the household's single worst
 * alert. If that alert is a heat warning and a less severe tornado warning is
 * also active, a tornado sky over a heat strip would contradict the words on
 * screen. So the scene is only chosen when the displayed alert itself is one
 * of the painted hazards; other active hazards keep their text in the Alerts
 * page but do not replace the sky.
 */
export function displayedAlertHazard(
  alerts: readonly HouseholdAlert[],
  now = Date.now(),
): WeatherEmergency | null {
  const worst = worstAlert([...alerts]);
  return worst ? alertHazard([worst], now) : null;
}

export function alertHazard(alerts: readonly HouseholdAlert[], now = Date.now()): WeatherEmergency | null {
  let best: { severity: number; effective: string; hazard: WeatherEmergency } | null = null;
  for (const alert of alerts) {
    const severity = severityRank(alert.severity);
    // 0 is Extreme, 1 is Severe. Moderate, Minor and unrated alerts stay text.
    if (severity > 1) continue;
    // The snapshot already drops expired alerts; this also covers a display
    // left open past an alert's own stated expiry.
    if (alert.expires && Date.parse(alert.expires) <= now) continue;
    const hazard = HAZARDS.find(([, event]) => event.test(alert.event))?.[0];
    if (!hazard) continue;
    const effective = alert.effective ?? '';
    if (!best || severity < best.severity || (severity === best.severity && effective > best.effective)) {
      best = { severity, effective, hazard };
    }
  }
  return best?.hazard ?? null;
}
