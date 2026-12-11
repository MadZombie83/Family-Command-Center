import { useEffect, useRef } from 'react';
import { createWeatherScene, type WeatherScene, type WeatherState } from '../lib/weather-scene.js';
import { prefetchWeatherArt } from '../lib/weather-art.js';

/**
 * A small live weather canvas for the settings page.
 *
 * It runs the same scene the dashboard draws, over the same countryside frame,
 * so a household can judge the animation before saving anything. It is
 * decorative and explicitly opt-in: the canvas is `aria-hidden`, the
 * surroundings are read from the saved settings, and nothing here changes what
 * is stored.
 */
export function WeatherAnimationPreview({ state, photo, label }: { state: WeatherState; photo: string; label: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sceneRef = useRef<WeatherScene | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    prefetchWeatherArt();
    const scene = createWeatherScene();
    sceneRef.current = scene;
    scene.set(stateRef.current);
    let width = 0, height = 0, frame = 0, last = performance.now(), clock = 0;
    const fit = () => {
      const dpr = Math.min(1.5, window.devicePixelRatio || 1);
      const nextWidth = canvas.clientWidth || 640;
      const nextHeight = canvas.clientHeight || 360;
      if (nextWidth === width && nextHeight === height) return;
      width = nextWidth;
      height = nextHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    fit();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      clock += dt * 1000;
      fit();
      ctx.clearRect(0, 0, width, height);
      scene.frame(ctx, width, height, dt, clock);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      sceneRef.current = null;
    };
  }, []);

  // Switching condition replaces the particles' state, so rain is never counted
  // on top of the previous condition's leftover drops.
  useEffect(() => {
    sceneRef.current?.set(state);
  }, [state.condition, state.phase, state.intensity, state.emergency, state.windSpeed]);

  return <div className="weather-preview">
    <img src={photo} alt="" aria-hidden="true" />
    <canvas ref={canvasRef} aria-hidden="true" />
    <span className="weather-preview__label">{label}</span>
  </div>;
}
