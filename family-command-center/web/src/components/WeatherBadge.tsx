import type { WeatherData } from '../../../shared/display-visuals.js';
import { WEATHER_LABELS, WEATHER_MODIFICATION_NOTICE, conditionFor } from '../../../shared/display-visuals.js';
import { useApp, useResource } from '../lib/store.js';
import { WeatherIcon } from './WeatherIcon.js';
import '../styles/weather.css';

/**
 * The household's weather at a glance: one glyph for the condition, the
 * reading, and a short forecast. It is deliberately part of the page rather
 * than a sidebar widget so a glance at the top of the dashboard is enough.
 */
export function WeatherBadge() {
  const { settings } = useApp();
  const { data } = useResource<WeatherData>(settings?.weather?.enabled ? '/api/weather' : null, [], {
    scopes: ['settings'],
    pollMs: 60_000,
  });
  if (!settings?.weather?.enabled) return null;
  const phase = data?.isDay ? 'day' : 'night';
  const unit = data?.units === 'celsius' ? 'C' : 'F';
  const round = (value: number) => `${Math.round(value)}°`;
  const wind = data?.windSpeed === null || data?.windSpeed === undefined
    ? null
    : data.units === 'celsius'
      ? `${Math.round(data.windSpeed)} km/h`
      : `${Math.round(data.windSpeed * 0.621371)} mph`;
  const condition = data?.available ? data.condition : 'cloudy';
  const label = data?.available ? WEATHER_LABELS[data.condition] : 'Weather unavailable';
  return (
    <section className="weather-badge" data-condition={condition} aria-label="Household weather">
      <WeatherIcon
        condition={condition}
        phase={phase}
        size={46}
        className="weather-badge__glyph"
        title={label}
      />
      <div className="weather-badge__now">
        <div className="weather-badge__reading">
          {data?.temperature !== null && data?.temperature !== undefined ? (
            <span className="weather-badge__temp">
              {round(data.temperature)}
              <span className="weather-badge__unit">{unit}</span>
            </span>
          ) : (
            <span className="weather-badge__temp weather-badge__temp--none">—</span>
          )}
          <span className="weather-badge__label">{label}</span>
        </div>
        <div className="weather-badge__meta">
          {data?.forecast[0] ? (
            <span className="weather-badge__range">
              H {round(data.forecast[0].high)} · L {round(data.forecast[0].low)}
            </span>
          ) : null}
          {wind ? <span className="weather-badge__wind">{wind}</span> : null}
          {data?.stale && data.available ? <span className="weather-badge__stale">last update</span> : null}
          {data?.fallback && data.available ? <span className="weather-badge__stale">backup provider</span> : null}
        </div>
      </div>
      {data?.available && data.forecast.length ? (
        <ul className="weather-badge__forecast" aria-label="Three-day forecast">
          {data.forecast.map((day) => {
            const condition = conditionFor(day.code);
            const weekday = new Date(`${day.date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'short' });
            return (
              <li key={day.date} className="weather-chip">
                <span className="weather-chip__day">{weekday}</span>
                <WeatherIcon condition={condition} phase="day" size={20} title={WEATHER_LABELS[condition]} />
                <span className="weather-chip__temp">
                  {round(day.high)}
                  <span className="weather-chip__low"> / {round(day.low)}</span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {data?.available ? <small className="weather-badge__credit">
        <a href={data.attributionUrl} target="_blank" rel="noreferrer" tabIndex={-1} data-focus-skip>{data.providerLabel}</a>
        {' · '}
        <a href={data.attributionLicenseUrl} target="_blank" rel="noreferrer" tabIndex={-1} data-focus-skip>{data.attributionLicense}</a>
        {' · '}{WEATHER_MODIFICATION_NOTICE}
      </small> : null}
    </section>
  );
}
