import { useEffect,useRef,useState } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_EFFECTS,DEFAULT_WEATHER,WEATHER_MODIFICATION_NOTICE,type Effect,type WeatherData } from '../../../shared/display-visuals.js';
import { displayedAlertHazard } from '../lib/alert-scene.js';
import { useAlertsFeed } from '../lib/alerts-feed.js';
import { useIdle } from '../lib/idle.js';
import { useApp,useResource } from '../lib/store.js';
import { bakeBlur,getAppliedAppearance,setWeatherBackground,type Appearance } from '../lib/appearance.js';
import { createRenderer,type Renderer } from '../lib/display-effects-canvas.js';
import { prefetchCartoon } from '../lib/cartoon-art.js';
import { prefetchParticles } from '../lib/particles.js';
import { prefetchWeatherArt } from '../lib/weather-art.js';
import { useLowPower } from '../lib/low-power.js';
import { onAmbientSceneYield } from '../lib/ambient-scene.js';
import { ambientWeatherState } from '../lib/ambient-weather.js';
import type { WeatherState } from '../lib/weather-scene.js';
import { useViewportHost } from './ViewportBackground.js';
import { isModuleAvailable } from '../../../shared/modules.js';
import { viewerModuleTarget } from '../lib/modules.js';
import '../styles/display-visuals.css';

export function DisplayVisuals(){
  const {status,settings,bootstrap}=useApp();const host=useViewportHost();
  const moduleTarget=viewerModuleTarget(bootstrap);
  const weatherAvailable=isModuleAvailable(settings,'weather',moduleTarget);
  const alertsAvailable=isModuleAvailable(settings,'alerts',moduleTarget);
  const [appearance,setAppearance]=useState<Appearance|null>(()=>getAppliedAppearance());
  // Fill any field a household saved before it existed (opacity arrived with
  // the cut-parts scenes), so the renderer never sees an undefined value.
  const effectConfig={...DEFAULT_EFFECTS,...(settings?.displayEffects??{})};
  const weatherConfig=settings?.weather??DEFAULT_WEATHER;
  const [reduced,setReduced]=useState(()=>window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [sleeping,setSleeping]=useState(false);
  const [weatherPreview,setWeatherPreview]=useState<WeatherState|null>(null);
  const previewTimer=useRef<number|undefined>(undefined);
  const [hidden,setHidden]=useState(document.hidden);const lowPower=useLowPower();const idle=useIdle();
  // The Kiosk Studio Weather page draws its own scene inside the panel. While
  // it is mounted this fixed, full-viewport layer yields: no second rain, no
  // second Santa over the clock, and no wasted animation loop behind it.
  const [yielded,setYielded]=useState(false);
  useEffect(()=>onAmbientSceneYield(setYielded),[]);
  const canvasRef=useRef<HTMLCanvasElement|null>(null),rendererRef=useRef<Renderer|null>(null),scenesPausedRef=useRef(false);
  const weather=useResource<WeatherData>(status==='ready'&&weatherAvailable&&(appearance?.background.kind==='weather'||settings?.weather?.enabled)?'/api/weather'+(appearance?.background.kind==='weather'?'?pack='+encodeURIComponent(appearance.background.value):''):null,[],{scopes:['settings'],pollMs:60_000});
  const active=useResource<{active:Effect[]}>(status==='ready'&&effectConfig.enabled?'/api/display-effects':null,[],{scopes:['settings','calendar'],pollMs:60_000});
  // Official alerts are the only thing allowed to change the sky behind the
  // household's back. The banner, the Alerts page and this scene read one
  // shared feed — one snapshot, one in-flight request, one poll — so they
  // cannot disagree or poll separately, and it never comes from the browser's
  // offline cache: an alert must stay official.
  // A personal TV view may only read its own display, so it does not activate
  // the feed (and therefore gets no hazard sky); the family TV and kiosk do.
  const alertFeedActive=status==='ready'&&!bootstrap?.tvViewerMode&&alertsAvailable;
  const alerts=useAlertsFeed(alertFeedActive);
  useEffect(()=>{const update=(event:Event)=>setAppearance((event as CustomEvent<Appearance>).detail);window.addEventListener('fcc:appearance',update);return()=>window.removeEventListener('fcc:appearance',update);},[]);
  useEffect(()=>{
    if(appearance?.background.kind!=='weather'||!weather.data)return;
    let current=true;const image=new Image();const source=weather.data.image;
    image.onload=()=>{void(async()=>{try{const prepared=appearance.blur>0?await bakeBlur(source,appearance.blur):source;if(current)setWeatherBackground(prepared);}catch{if(current)setWeatherBackground(source);}})();};
    image.src=source;return()=>{current=false;image.onload=null;};
  },[weather.data?.image,appearance?.background.kind,appearance?.blur]);
  useEffect(()=>{const query=window.matchMedia('(prefers-reduced-motion: reduce)'),motion=()=>setReduced(query.matches),visibility=()=>setHidden(document.hidden);if(query.addEventListener)query.addEventListener('change',motion);else query.addListener(motion);document.addEventListener('visibilitychange',visibility);return()=>{if(query.removeEventListener)query.removeEventListener('change',motion);else query.removeListener(motion);document.removeEventListener('visibilitychange',visibility);};},[]);
  useEffect(()=>{const check=()=>setSleeping(!!document.querySelector('.kiosk-root--asleep'));const observer=new MutationObserver(check);observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['class']});check();return()=>observer.disconnect();},[]);
  const paused=yielded||sleeping||hidden||reduced||effectConfig.lowPower||effectConfig.disableLowPower&&lowPower||status!=='ready';
  // A Severe or Extreme tornado, flood or wildfire warning replaces the usual
  // atmosphere: the matching hazard plate becomes the sky and seasonal scenes
  // stop. Everything else the household has running carries on.
  // `useResource` keeps its last payload when the path becomes null, so the
  // scene is derived only while the feed is live: switching to a personal TV
  // view must clear the family view's hazard instead of freezing it on screen.
  const hazard=alertFeedActive?displayedAlertHazard(alerts.data?.alerts??[]):null;
  const scenesPaused=paused||Boolean(hazard);
  scenesPausedRef.current=scenesPaused;
  const sky=weatherAvailable&&weather.data&&weatherConfig.enabled?weather.data:null;
  const skyCondition=sky?.condition??null,skyPhase=sky?.phase??null,skyWind=sky?.windSpeed??null;

  // One renderer and one animation loop while the dashboard owns the ambient
  // layer. A local scene that claims ownership stops this loop entirely. Wait
  // for the app to become ready: on a fresh page load this component mounts
  // while the bootstrap is still loading and renders no canvas, so an effect
  // that only watched `yielded` would never bind the canvas that appears later.
  useEffect(()=>{
    if(status!=='ready'||yielded)return;
    const canvas=canvasRef.current;if(!canvas)return;
    const renderer=createRenderer(canvas);rendererRef.current=renderer;prefetchCartoon();prefetchParticles();prefetchWeatherArt();
    let frame=0,last=performance.now();
    const tick=(now:number)=>{
      const dt=Math.min(0.05,(now-last)/1000);last=now;
      renderer.setScenesPaused(scenesPausedRef.current);
      renderer.frame(dt,now);
      frame=requestAnimationFrame(tick);
    };
    frame=requestAnimationFrame(tick);
    return()=>{cancelAnimationFrame(frame);renderer.dispose();rendererRef.current=null;};
  },[status,yielded,host]);

  useEffect(()=>{
    const show=ambientWeatherState(
      skyCondition&&skyPhase?{condition:skyCondition,phase:skyPhase,windSpeed:skyWind}:null,
      {
        intensity:weatherConfig.weatherIntensity,
        effects:weatherConfig.effects,
        hazard,
        preview:weatherPreview,
        paused,
      },
    );
    rendererRef.current?.setWeather(show);
  },[host,paused,weatherPreview,hazard,skyCondition,skyPhase,skyWind,weatherConfig.weatherIntensity,weatherConfig.effects]);
  useEffect(()=>{
    const run=(event:Event)=>{const detail=(event as CustomEvent<WeatherState>).detail;if(!detail)return;
      // Previews run for twelve seconds on this device only; they never change
      // the household's saved weather or the seasonal schedule.
      setWeatherPreview(detail);window.clearTimeout(previewTimer.current);
      previewTimer.current=window.setTimeout(()=>setWeatherPreview(null),12_000);};
    window.addEventListener('fcc:weather-preview',run);
    return()=>{window.removeEventListener('fcc:weather-preview',run);window.clearTimeout(previewTimer.current);};
  },[]);

  const effectKey=(active.data?.active??[]).join(',');
  useEffect(()=>{
    // A showing waits for a quiet screen, and none starts while an official
    // hazard owns the sky. A showing already on screen is allowed to finish.
    if(scenesPaused||!effectConfig.enabled||!idle)return;
    const choices=(active.data?.active??[]).filter(effect=>effectConfig.effects.includes(effect));
    if(!choices.length)return;
    const show=(effect:Effect)=>rendererRef.current?.add(effect,effectConfig.durationSeconds/effectConfig.speed,{size:effectConfig.size,density:1,opacity:effectConfig.opacity});
    let index=0;const tick=()=>show(choices[index++%choices.length] as Effect);
    tick();const timer=window.setInterval(tick,effectConfig.frequencySeconds*1000);
    return()=>window.clearInterval(timer);
  },[host,scenesPaused,idle,effectConfig.enabled,effectConfig.frequencySeconds,effectConfig.durationSeconds,effectConfig.speed,effectConfig.size,effectConfig.opacity,effectConfig.effects.join(','),effectKey]);
  useEffect(()=>{const preview=(event:Event)=>{if(scenesPaused)return;
    // Previews run a short cycle so the sample reaches the screen in about a
    // second instead of waiting out the household's full display duration.
    rendererRef.current?.add((event as CustomEvent<Effect>).detail,6,{size:effectConfig.size,density:1,opacity:effectConfig.opacity});};
    window.addEventListener('fcc:effects-preview',preview);
    return()=>window.removeEventListener('fcc:effects-preview',preview);
  },[scenesPaused,effectConfig.size,effectConfig.opacity]);
  // The sign-in and setup screens have no ambient scene. A full-screen canvas
  // that clears itself every frame there is pure cost, and on the FCC OS kiosk
  // it made the page backdrop behind it flash. Do not mount it until the
  // household is running.
  if(status!=='ready')return null;
  return createPortal(<>{status==='ready'&&!yielded&&appearance?.background.kind==='weather'&&weather.data?.enabled&&weather.data?.available?<aside className="weather-credit" data-sleeping={sleeping}>
    Weather data: <a href={weather.data.attributionUrl} target="_blank" rel="noreferrer" tabIndex={-1} data-focus-skip>{weather.data.providerLabel}</a> · <a href={weather.data.attributionLicenseUrl} target="_blank" rel="noreferrer" tabIndex={-1} data-focus-skip>{weather.data.attributionLicense}</a> · {WEATHER_MODIFICATION_NOTICE}
  </aside>:null}<div className="display-effects" aria-hidden="true" data-paused={scenesPaused} data-sleeping={sleeping} data-yielded={yielded} data-idle={idle} data-emergency={hazard??undefined}>
    <canvas ref={canvasRef} className="display-effects__canvas" />
  </div></>,host);
}
