import type {
  DayPhase,
  WeatherCondition,
  WeatherEmergency,
  WeatherIntensity,
} from '../../../shared/display-visuals.js';

/**
 * The one rule for what the ambient sky should draw.
 *
 * The dashboard's full-viewport layer and the Kiosk Studio weather panel use
 * this together so a household cannot get rain in one place and a still photo
 * in the other:
 *
 * - A stopping condition (sleeping display, hidden tab, reduced motion, low
 *   power, the app's own pause) clears the sky.
 * - A device-local preview is explicit and wins over the household switch.
 * - An official hazard is the sky even when live weather animation is off: it
 *   is an alert scene, not routine weather, and the banner carries its text.
 * - With the weather-animation switch off, the photograph stays still.
 * - With no live reading and no hazard, nothing is invented.
 */
export interface AmbientReading {
  condition: WeatherCondition;
  phase: DayPhase;
  windSpeed?: number | null;
}

/**
 * The subset of `WeatherState` this rule produces. It is declared here rather
 * than imported from the canvas module so the policy stays testable in Node
 * and does not drag browser-only code into the server typecheck.
 */
export interface AmbientWeatherState {
  condition?: WeatherCondition;
  phase?: DayPhase;
  intensity: WeatherIntensity;
  windSpeed: number | null;
  emergency?: WeatherEmergency | null;
}

export interface AmbientWeatherOptions {
  intensity: WeatherIntensity;
  /** The household's "Animate the current weather" switch. */
  effects: boolean;
  hazard?: WeatherEmergency | null;
  preview?: AmbientWeatherState | null;
  paused?: boolean;
}

export function ambientWeatherState(
  reading: AmbientReading | null,
  options: AmbientWeatherOptions,
): AmbientWeatherState | null {
  if (options.paused) return null;
  if (options.preview) return options.preview;
  if (options.hazard) {
    return {
      // With a reading, its real condition keeps falling over the hazard
      // plate. Without one, condition and phase stay absent so no routine sun,
      // cloud or precipitation is invented under the alert.
      condition: reading?.condition,
      phase: reading?.phase,
      intensity: options.intensity,
      windSpeed: reading?.windSpeed ?? null,
      emergency: options.hazard,
    };
  }
  if (!options.effects || !reading) return null;
  return {
    condition: reading.condition,
    phase: reading.phase,
    intensity: options.intensity,
    windSpeed: reading.windSpeed ?? null,
  };
}
