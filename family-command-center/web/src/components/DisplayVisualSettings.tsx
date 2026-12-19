import { useEffect,useState } from 'react';
import {getAppliedAppearance,type Appearance} from '../lib/appearance.js';
import {BUILTIN_SCENE_PACK,sceneFamily,type ScenePack} from '../../../shared/scene-packs.js';
import { DEFAULT_EFFECTS,DEFAULT_WEATHER,EFFECTS,EFFECT_LABELS,WEATHER_CONDITIONS,WEATHER_INTENSITIES,WEATHER_INTENSITY_LABELS,WEATHER_LABELS,WEATHER_PROVIDER_IDS,WEATHER_PROVIDER_LABELS,weatherImage,type WeatherCondition,type DayPhase,type EffectSettings,type WeatherSettings,type WeatherIntensity } from '../../../shared/display-visuals.js';
import { WeatherIcon } from './WeatherIcon.js';
import { WeatherAnimationPreview } from './WeatherAnimationPreview.js';
import type { WeatherEmergency, WeatherState } from '../lib/weather-scene.js';
import { useApp,useResource } from '../lib/store.js';
import { Field } from './ui.js';
import { api } from '../lib/api.js';
type LocationResult={id:number;label:string;latitude:number;longitude:number};
export function DisplayVisualSettings(){
  const {settings,can,mutate,notify}=useApp();
  const [weather,setWeather]=useState<WeatherSettings>(()=>({...DEFAULT_WEATHER,...(settings?.weather??{})}));
  const [effects,setEffects]=useState<EffectSettings>(()=>({...DEFAULT_EFFECTS,...(settings?.displayEffects??{})}));
  const [condition,setCondition]=useState<WeatherCondition>('clear');
  const [phase,setPhase]=useState<DayPhase>('day');
  const [emergency,setEmergency]=useState<WeatherEmergency|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [query,setQuery]=useState(''),[searching,setSearching]=useState(false),[searchError,setSearchError]=useState('');
  const [results,setResults]=useState<LocationResult[]>([]),[searched,setSearched]=useState(false),[location,setLocation]=useState('');
  const allowed=can('manage_household');
  const [look,setLook]=useState<Appearance|null>(()=>getAppliedAppearance());
  useEffect(()=>{const handler=(event:Event)=>setLook((event as CustomEvent<Appearance>).detail);window.addEventListener('fcc:appearance',handler);return()=>window.removeEventListener('fcc:appearance',handler);},[]);
  const library=useResource<{packs:ScenePack[]}>('/api/scene-packs',[],{scopes:['settings']});
  const selected=library.data?.packs.find(p=>p.id===(look?.background.kind==='weather'?look.background.value:BUILTIN_SCENE_PACK));
  let family=sceneFamily(condition);
  if(selected?.weatherBackgroundMode==='cloudy-under-animation'&&(selected.builtin||weather.effects)&&['rain','snow'].includes(family))family='cloudy';
  const previewPhoto=selected?.scenes.find(s=>s.condition===family&&s.phase===phase)?.url??weatherImage(condition,phase);
  async function search(){
    if(searching||!allowed)return;
    setSearching(true);setSearchError('');setResults([]);setSearched(false);
    try{const response=await api.get<{results:LocationResult[]}>('/api/weather/locations?q='+encodeURIComponent(query.trim()));setResults(response.results);setSearched(true);}
    catch(failure){setSearchError((failure as Error).message);}finally{setSearching(false);}
  }
  function previewWeather(value:WeatherCondition, scene:WeatherEmergency|null=null){
    const sky:WeatherState={condition:value,phase,intensity:weather.weatherIntensity,windSpeed:null,emergency:scene};
    // The inline canvas and the dashboard overlay both follow this choice; the
    // preview is device-local and never touches the saved weather settings.
    setCondition(value);setEmergency(scene);
    window.dispatchEvent(new CustomEvent<WeatherState>('fcc:weather-preview',{detail:sky}));
  }
  async function save(kind:'weather'|'effects'){
    setBusy(true);setError('');try{await mutate('PATCH','/api/settings',{settings:kind==='weather'?{weather}:{displayEffects:effects}});notify(kind==='weather'?'Weather settings saved':'Display effects saved','success');}catch(failure){setError((failure as Error).message);}finally{setBusy(false);}
  }
  return <div className="display-visual-settings stack gap-16">
    <h3>Weather & countryside scenes</h3>
    <p className="muted">Weather is optional. Automatic uses the US National Weather Service in the US and MET Norway elsewhere, including as a US backup. The provider receives your configured coordinates and request options, your server’s IP address, and an application identifier and contact. Sunrise and sunset are calculated on your server. FCC groups forecast conditions into its own weather symbols and rounds displayed values. The landscape images stay local.</p>
    <label><input type="checkbox" checked={weather.enabled} disabled={!allowed||busy} onChange={e=>setWeather({...weather,enabled:e.target.checked})}/> Enable weather updates</label>
    <Field label="Weather provider" hint="Automatic is free and needs no account. Open-Meteo is optional and needs a commercial key on the server.">
      <select className="select" value={weather.provider} disabled={!allowed||busy} onChange={e=>setWeather({...weather,provider:e.target.value as WeatherSettings['provider']})}>
        {WEATHER_PROVIDER_IDS.map(provider=><option key={provider} value={provider}>{WEATHER_PROVIDER_LABELS[provider]}</option>)}
      </select>
    </Field>
    <p className="muted">The server shares cached weather with all your screens. US locations try NWS first and MET Norway as a backup. Other locations use MET Norway.</p>
    <Field label="City or ZIP/postal code"><input className="input" value={query} maxLength={120} placeholder="City, state/country or ZIP code" disabled={!allowed||busy||searching} onChange={e=>{setQuery(e.target.value);setResults([]);setSearched(false);setSearchError('');}} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();if(query.trim().length>=2)void search();}}}/></Field>
    <button className="btn" type="button" disabled={!allowed||busy||searching||query.trim().length<2} onClick={()=>void search()}>{searching?'Searching…':'Search location'}</button>
    <p className="muted">A nearby city is enough for weather. Search needs a location service configured by your server operator; it sends the text you submit to that service. You can also enter coordinates under Advanced without searching. A street address is not needed. Location data: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a> (ODbL).</p>
    {searchError?<p role="alert" className="auth-error">{searchError}</p>:null}
    {searched&&!results.length?<p role="status">No matching places. Try a nearby city and state or country.</p>:null}
    <div className="stack gap-8">{results.map(place=><button className="btn" type="button" key={place.id} disabled={!allowed||busy||searching} onClick={()=>{setWeather({...weather,latitude:place.latitude,longitude:place.longitude});setLocation(place.label);setResults([]);setSearched(false);}}>{place.label}</button>)}</div>
    {location?<p role="status">Selected: {location}. Save weather settings to apply.</p>:weather.latitude!==null&&weather.longitude!==null?<p className="muted">A weather location is configured. Search to replace it, or review its coordinates under Advanced.</p>:null}
    <details><summary>Advanced: latitude and longitude</summary>
    <div className="form-grid">
      <Field label="Latitude"><input className="input" type="number" step="any" min="-90" max="90" value={weather.latitude??''} disabled={!allowed||busy} onChange={e=>setWeather({...weather,latitude:e.target.value===''?null:Number(e.target.value)})}/></Field>
      <Field label="Longitude"><input className="input" type="number" step="any" min="-180" max="180" value={weather.longitude??''} disabled={!allowed||busy} onChange={e=>setWeather({...weather,longitude:e.target.value===''?null:Number(e.target.value)})}/></Field>
    </div>
    </details>
    <Field label="Temperature units"><select className="select" value={weather.units} disabled={!allowed||busy} onChange={e=>setWeather({...weather,units:e.target.value as WeatherSettings['units']})}><option value="fahrenheit">Fahrenheit</option><option value="celsius">Celsius</option></select></Field>
    <label><input type="checkbox" checked={weather.effects} disabled={!allowed||busy} onChange={e=>setWeather({...weather,effects:e.target.checked})}/> Animate the current weather on the dashboard</label>
    <Field label="Weather animation intensity"><select className="select" value={weather.weatherIntensity} disabled={!allowed||busy||!weather.effects} onChange={e=>setWeather({...weather,weatherIntensity:e.target.value as WeatherIntensity})}>{WEATHER_INTENSITIES.map(level=><option key={level} value={level}>{WEATHER_INTENSITY_LABELS[level]}</option>)}</select></Field>
    <p className="muted">Rain falls when it is raining, snow drifts when it is snowing, thunderstorm clouds flash during a thunderstorm and fog banks roll through when it is misty. The sky is built from the supplied art pack's cartoon pieces — flat clouds, sun, storm, fog and wind — with the falling rain, snow or hail drawn from the pack's own pieces beneath the seasonal scenes. Subtle suits a low-power TV; reduced motion and low-power display mode always stop it.</p>
    <p className="muted">Select a landscape pack in Appearance to use its scene photos. Existing photos and colors stay selected until you choose it. A failed refresh keeps the last available condition and marks it “last update”; after 24 hours without a successful refresh the badge uses a clear-weather fallback.</p>
    <button className="btn" disabled={!allowed||busy} onClick={()=>void save('weather')}>Save weather settings</button>
    <details><summary>Preview selected pack & weather animation</summary><div className="form-grid">
      <Field label="Preview condition"><select className="select" value={condition} onChange={e=>setCondition(e.target.value as WeatherCondition)}>{WEATHER_CONDITIONS.map(v=><option key={v} value={v}>{WEATHER_LABELS[v]}</option>)}</select></Field>
      <Field label="Preview time"><select className="select" value={phase} onChange={e=>setPhase(e.target.value as DayPhase)}>{['dawn','day','dusk','night'].map(v=><option key={v}>{v}</option>)}</select></Field>
    </div><div className="row gap-12" style={{alignItems:'center'}}><WeatherIcon condition={condition} phase={phase} size={44} title={WEATHER_LABELS[condition]} /><span>{emergency?`${emergency[0]?.toUpperCase()}${emergency.slice(1)} scene`:WEATHER_LABELS[condition]}</span></div>
    <WeatherAnimationPreview state={{condition,phase,intensity:weather.weatherIntensity,windSpeed:null,emergency}} photo={previewPhoto} label={`${emergency?`${emergency[0]?.toUpperCase()}${emergency.slice(1)}`:WEATHER_LABELS[condition]} · ${phase} · live animation`} />
    <p className="muted">The box above animates the weather over the selected landscape frame, using the same scene the dashboard draws, so rain, fog, snow, lightning and the severe scenes can be judged before saving. The original countryside pack faces south, with dawn on the left and dusk on the right; uploaded packs follow their own scene photos. Previewing does not replace your saved background, and it animates even when “Animate the current weather on the dashboard” is switched off.</p>
    <div className="row gap-8" style={{flexWrap:'wrap'}}>
      {(['clear','fog','rain','thunder','snow','sleet'] as WeatherCondition[]).map(value=><button key={value} className="btn btn--sm" type="button" disabled={!allowed} onClick={()=>previewWeather(value)}><WeatherIcon condition={value} phase={phase} size={18} /> Preview {WEATHER_LABELS[value]}</button>)}
    </div>
    <p className="muted">Built-in severe-weather overlays remain independent of the landscape pack. The live dashboard draws the matching scene while the National Weather Service has a Severe or Extreme tornado, flood or wildfire warning for a watched place, and pauses seasonal scenes until it ends. Watches, advisories, Red Flag warnings and other warnings keep the ordinary sky; the banner and Alerts page always carry the official text. The buttons below are manual previews.</p>
    <div className="row gap-8" style={{flexWrap:'wrap'}}>
      {([['flood','Flood'],['tornado','Tornado'],['wildfire','Wildfire']] as [WeatherEmergency,string][]).map(([value,label])=><button key={value} className="btn btn--sm" type="button" disabled={!allowed} onClick={()=>previewWeather('thunder',value)}>Preview {label} scene</button>)}
    </div></details>
    <h3>Optional seasonal & celebration effects</h3>
    <p className="muted">Each effect is the supplied art pack's own animated loop, shown full screen. Every showing wanders on its own random path, so no two passes look alike; reduced motion always disables them, and effects never receive touch or remote focus.</p>
    <label><input type="checkbox" checked={effects.enabled} disabled={!allowed||busy} onChange={e=>setEffects({...effects,enabled:e.target.checked})}/> Enable decorative effects</label>
    <label><input type="checkbox" checked={effects.seasonal} disabled={!allowed||busy} onChange={e=>setEffects({...effects,seasonal:e.target.checked})}/> Schedule autumn leaves, Halloween, Thanksgiving, Christmas and Valentine’s Day</label>
    <label><input type="checkbox" checked={effects.celebrations} disabled={!allowed||busy} onChange={e=>setEffects({...effects,celebrations:e.target.checked})}/> Celebrate birthdays and anniversaries from the calendar</label>
    <label><input type="checkbox" checked={effects.disableLowPower} disabled={!allowed||busy} onChange={e=>setEffects({...effects,disableLowPower:e.target.checked})}/> Pause on low battery or data-saving mode</label>
    <label><input type="checkbox" checked={effects.lowPower} disabled={!allowed||busy} onChange={e=>setEffects({...effects,lowPower:e.target.checked})}/> Low-power display mode (pause all decorations)</label>
    <div className="effect-toggles">{EFFECTS.map(effect=><label key={effect}><input type="checkbox" checked={effects.effects.includes(effect)} disabled={!allowed||busy} onChange={e=>setEffects({...effects,effects:e.target.checked?[...effects.effects,effect]:effects.effects.filter(v=>v!==effect)})}/>{EFFECT_LABELS[effect]}</label>)}</div>
    <div className="form-grid">
      <Field label="Effect frequency (seconds)"><input className="input" type="number" min="5" max="120" value={effects.frequencySeconds} disabled={!allowed||busy} onChange={e=>setEffects({...effects,frequencySeconds:Number(e.target.value)})}/></Field>
      <Field label="Effect duration (seconds)"><input className="input" type="number" min="5" max="40" value={effects.durationSeconds} disabled={!allowed||busy} onChange={e=>setEffects({...effects,durationSeconds:Number(e.target.value)})}/></Field>
      <Field label="Effect speed"><input className="input" type="number" min="0.5" max="2" step="0.25" value={effects.speed} disabled={!allowed||busy} onChange={e=>setEffects({...effects,speed:Number(e.target.value)})}/></Field>
      <Field label="Effect size (pixels)"><input className="input" type="number" min="24" max="160" value={effects.size} disabled={!allowed||busy} onChange={e=>setEffects({...effects,size:Number(e.target.value)})}/></Field>
      <Field label="Effect opacity (percent)"><input className="input" type="number" min="10" max="100" step="5" value={Math.round((effects.opacity??1)*100)} disabled={!allowed||busy} onChange={e=>setEffects({...effects,opacity:Math.min(100,Math.max(10,Number(e.target.value)))/100})}/></Field>
      <Field label="Custom season start"><input className="input" type="date" value={effects.customStart??''} disabled={!allowed||busy} onChange={e=>setEffects({...effects,customStart:e.target.value||null})}/></Field>
      <Field label="Custom season end"><input className="input" type="date" value={effects.customEnd??''} disabled={!allowed||busy} onChange={e=>setEffects({...effects,customEnd:e.target.value||null})}/></Field>
    </div>
    <p className="muted">Opacity fades every scene, so a leaf or snowflake never hides the words behind it; 100% is the artwork at full strength. Previews use the same opacity. The custom range plays your enabled effects. Clear both dates to use only seasonal/calendar schedules. Previews run on this device without changing household settings.</p>
    <p className="muted">Every scene can be previewed here, whatever the date or holiday schedule. Each preview plays for six seconds on this device only. Scheduled showings wait for a minute with no tap, key press, scroll or wheel input, so decoration does not start while someone is using the screen.</p>
    <div className="row gap-8" style={{flexWrap:'wrap'}}>{EFFECTS.map(effect=><button key={effect} className="btn btn--sm" type="button" onClick={()=>window.dispatchEvent(new CustomEvent('fcc:effects-preview',{detail:effect}))}>Preview {EFFECT_LABELS[effect]}</button>)}</div>
    <button className="btn btn--primary" disabled={!allowed||busy} onClick={()=>void save('effects')}>Save decorative effects</button>
    {error?<p role="alert" className="auth-error">{error}</p>:null}
  </div>;
}
