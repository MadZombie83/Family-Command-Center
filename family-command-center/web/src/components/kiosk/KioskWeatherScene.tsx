import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { Effect, WeatherData, WeatherEmergency } from '../../../../shared/display-visuals.js';
import { DEFAULT_EFFECTS, DEFAULT_WEATHER } from '../../../../shared/display-visuals.js';
import type { HouseholdSettings } from '../../../../shared/types.js';
import { useResource } from '../../lib/store.js';
import { createRenderer, type Renderer } from '../../lib/display-effects-canvas.js';
import { prefetchCartoon } from '../../lib/cartoon-art.js';
import { prefetchParticles } from '../../lib/particles.js';
import { prefetchWeatherArt } from '../../lib/weather-art.js';
import { useLowPower } from '../../lib/low-power.js';
import { claimAmbientScene } from '../../lib/ambient-scene.js';
import { ambientWeatherState } from '../../lib/ambient-weather.js';

/**
 * The animated layer of the Kiosk Studio Weather page.
 *
 * The approved countryside photograph stays the backdrop. On top of it the
 * dashboard's own renderer draws the live condition — drifting sun or cloud
 * plates, falling rain, drifting snow, hail, sheet lightning and wind streaks —
 * and the household's seasonal and celebration scenes when they are switched
 * on. The shared `ambientWeatherState` rule keeps this page in step with the
 * dashboard: the weather-animation switch leaves the photograph still, an
 * official Severe/Extreme hazard plate takes over even when routine animation
 * is off, and a preview is explicit.
 *
 * The layer is decorative (`aria-hidden`, no pointer events); the condition is
 * also written in text in the page itself. Seasonal scheduling reads the same
 * `/api/display-effects` answer and the same settings the dashboard uses, so
 * the wall display cannot celebrate a different day than the rest of FCC.
 */
export function KioskWeatherScene({
  weather,
  settings,
  hazard = null,
  paused = false,
  idle = true,
}: {
  weather: WeatherData | null;
  settings: HouseholdSettings | null;
  hazard?: WeatherEmergency | null;
  paused?: boolean;
  idle?: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<Renderer | null>(null);
  const effects = { ...DEFAULT_EFFECTS, ...(settings?.displayEffects ?? {}) };
  const weatherConfig = settings?.weather ?? DEFAULT_WEATHER;
  const lowPower = useLowPower();
  const [reduced, setReduced] = useState(
    () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  );
  const [hidden, setHidden] = useState(() => document.hidden);
  const available = Boolean(weather?.available);
  const hazardActive = Boolean(hazard);
  const visible = available || hazardActive;

  // The same shared feed the dashboard reads; enabled only when the household
  // switched decorations on, so a display with them off makes no request.
  const active = useResource<{ active: Effect[] }>(
    effects.enabled ? '/api/display-effects' : null,
    [],
    { scopes: ['settings', 'calendar'], pollMs: 60_000 },
  );

  const weatherState = useMemo(
    () =>
      ambientWeatherState(
        available && weather
          ? { condition: weather.condition, phase: weather.phase, windSpeed: weather.windSpeed }
          : null,
        {
          intensity: weatherConfig.weatherIntensity,
          effects: weatherConfig.effects,
          hazard,
        },
      ),
    [
      available,
      weather?.condition,
      weather?.phase,
      weather?.windSpeed,
      weatherConfig.weatherIntensity,
      weatherConfig.effects,
      hazard,
    ],
  );
  const weatherStateRef = useRef(weatherState);
  weatherStateRef.current = weatherState;
  const hazardRef = useRef(hazardActive);
  hazardRef.current = hazardActive;

  // Seasonal showings need a canvas of their own even when routine weather is
  // switched off; a still photograph needs none at all.
  const canvasNeeded = Boolean(weatherState) || (effects.enabled && available);

  // The dashboard's full-viewport weather layer yields while this panel owns
  // the scene, so rain and seasonal showings are drawn once, inside the panel.
  const owner = useId();
  useEffect(() => (visible ? claimAmbientScene(owner) : undefined), [owner, visible]);

  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  useEffect(() => {
    const visibility = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);

  const stopped = paused
    || reduced
    || hidden
    || effects.lowPower
    || (effects.disableLowPower && lowPower);

  // One renderer and one loop while this page is on screen. Pausing stops the
  // loop instead of drawing a still frame, so a sleeping or hidden display
  // spends nothing on animation.
  useEffect(() => {
    if (stopped || !canvasNeeded) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = createRenderer(canvas);
    rendererRef.current = renderer;
    renderer.setWeather(weatherStateRef.current);
    renderer.setScenesPaused(hazardRef.current);
    prefetchCartoon();
    prefetchParticles();
    prefetchWeatherArt();
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      renderer.frame(dt, now);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      renderer.dispose();
      rendererRef.current = null;
    };
  }, [stopped, canvasNeeded]);

  // A new reading replaces the particles' state, so rain is never counted on
  // top of yesterday's leftover drops. An official hazard also stops seasonal
  // showings already on screen.
  useEffect(() => {
    rendererRef.current?.setWeather(weatherState);
  }, [weatherState]);
  useEffect(() => {
    rendererRef.current?.setScenesPaused(hazardActive);
  }, [hazardActive]);

  const activeKey = (active.data?.active ?? []).join(',');
  const chosenEffects = effects.effects.join(',');
  // Like the dashboard, a showing waits for a quiet screen. Live weather keeps
  // moving; a holiday scene never appears under someone's hand the moment they
  // browse to this page, and an official hazard keeps the sky for the alert.
  // A showing already on screen is allowed to finish.
  useEffect(() => {
    if (!visible || !canvasNeeded || stopped || hazardActive || !idle || !effects.enabled) return;
    const choices = (active.data?.active ?? []).filter((effect) => effects.effects.includes(effect));
    if (!choices.length) return;
    const show = (effect: Effect) =>
      rendererRef.current?.add(effect, effects.durationSeconds / effects.speed, {
        size: effects.size,
        density: 1,
        opacity: effects.opacity,
      });
    let index = 0;
    const tick = () => show(choices[index++ % choices.length] as Effect);
    tick();
    const timer = window.setInterval(tick, effects.frequencySeconds * 1000);
    return () => window.clearInterval(timer);
  }, [
    visible,
    canvasNeeded,
    stopped,
    hazardActive,
    idle,
    activeKey,
    effects.enabled,
    effects.frequencySeconds,
    effects.durationSeconds,
    effects.speed,
    effects.size,
    effects.opacity,
    chosenEffects,
  ]);

  if (!visible) return null;
  return (
    <>
      {available && weather ? (
        <img className="kiosk-ambient__scene" src={weather.image} alt="" aria-hidden="true" />
      ) : null}
      {canvasNeeded ? (
        <canvas
          ref={canvasRef}
          className="kiosk-ambient__animation"
          aria-hidden="true"
          data-kiosk-weather-animation={stopped ? 'paused' : 'running'}
          data-condition={weather?.condition ?? ''}
          data-phase={weather?.phase ?? ''}
          data-hazard={hazard ?? undefined}
        />
      ) : null}
    </>
  );
}
