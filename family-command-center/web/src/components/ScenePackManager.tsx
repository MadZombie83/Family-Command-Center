import { useCallback, useEffect, useRef, useState } from 'react';
import {
  BUILTIN_SCENE_PACK,
  SCENE_CONDITIONS,
  SCENE_PHASES,
  SCENE_IMAGE_MAX,
  SCENE_ZIP_MAX,
  SCENE_REQUIREMENTS,
  type ScenePack,
  type SceneCondition,
  type ScenePhase,
} from '../../../shared/scene-packs.js';
import { resetDeviceLookForRemovedPack, type Appearance } from '../lib/appearance.js';
import { useApp, useResource } from '../lib/store.js';
import { Field } from './ui.js';
import '../styles/scene-packs.css';

async function fileData(file: File, limit: number) {
  if (file.size > limit) throw new Error(`File is too large. Maximum ${limit === SCENE_IMAGE_MAX ? '2' : '34'} MiB.`);
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new Error('Could not read this file.'));
    reader.readAsDataURL(file);
  });
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function ScenePackManager({
  selectedId,
  onSelect,
  canManage,
  onRemoved,
}: {
  selectedId: string;
  onSelect: (id: string) => void;
  canManage: boolean;
  /** Runs after a removed or missing pack sends this editor back to the original pack. */
  onRemoved?: (savedLook: Appearance | null) => void;
}) {
  const { mutate, notify } = useApp();
  const library = useResource<{ packs: ScenePack[] }>('/api/scene-packs', [], { scopes: ['settings'] });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copyName, setCopyName] = useState('My landscape pack');
  const [edited, setEdited] = useState<ScenePack | null>(null);
  const packs = library.data?.packs ?? [];
  const selected = packs.find((p) => p.id === selectedId) ?? packs[0];
  const handlers = useRef({ onSelect, onRemoved });
  handlers.current = { onSelect, onRemoved };
  useEffect(() => {
    setEdited(selected ?? null);
  }, [selected?.id, selected?.revision]);
  // Send the editor and this device's saved look back to the original pack.
  // Returns true when the device look changed so the notice can say so.
  const returnToOriginalPack = useCallback((packId: string) => {
    const savedLook = resetDeviceLookForRemovedPack(packId);
    handlers.current.onSelect(BUILTIN_SCENE_PACK);
    handlers.current.onRemoved?.(savedLook);
    return savedLook !== null;
  }, []);
  // A device can keep a private look after a manager removes its pack on
  // another screen. Return that stale selection to the original pack only
  // after a live, successful library list confirms the pack is gone.
  useEffect(() => {
    if (!library.data || library.loading || library.stale || library.error || !selectedId || selectedId === BUILTIN_SCENE_PACK) return;
    if (library.data.packs.some((p) => p.id === selectedId)) return;
    returnToOriginalPack(selectedId);
  }, [library.data, library.loading, library.stale, library.error, selectedId, returnToOriginalPack]);

  async function act(work: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function importFile(file: File) {
    await act(async () => {
      const pack = await mutate<ScenePack>('POST', '/api/scene-packs/import', { data: await fileData(file, SCENE_ZIP_MAX) });
      await library.refresh();
      onSelect(pack.id);
      notify('Pack uploaded. Preview it, then apply your appearance to publish it.', 'success');
    });
  }

  async function replace(file: File, condition: SceneCondition, phase: ScenePhase) {
    if (!selected) return;
    await act(async () => {
      await mutate('PUT', `/api/scene-packs/${selected.id}/images/${condition}/${phase}`, { data: await fileData(file, SCENE_IMAGE_MAX) });
      await library.refresh();
      notify('Scene photo replaced. Review attribution and permission notes before sharing.', 'success');
    });
  }

  async function download() {
    if (!selected) return;
    await act(async () => {
      const response = await fetch(`/api/scene-packs/${selected.id}/download`, { credentials: 'same-origin' });
      if (!response.ok) {
        const body = await response.json();
        throw new Error(body.message ?? 'Could not download this pack.');
      }
      downloadBlob(await response.blob(), `fcc-scene-pack-${selected.id}.zip`);
    });
  }

  async function removePack(target: ScenePack | undefined) {
    if (!target || target.builtin || !canManage) return;
    if (!window.confirm(`Remove “${target.name}”? Its scene photos are deleted from this household. If it is in use, the household background returns to Countryside — Weather & Time. Download a copy first if you want a backup.`)) return;
    await act(async () => {
      const result = await mutate<{ ok: boolean; backgroundReset?: boolean }>('DELETE', `/api/scene-packs/${target.id}`);
      await library.refresh();
      // Only the pack shown as the draft background needs a selection change.
      // Removing any other pack from the list leaves the draft background alone.
      const previewed = selectedId === target.id;
      const savedLook = resetDeviceLookForRemovedPack(target.id);
      if (previewed) handlers.current.onSelect(BUILTIN_SCENE_PACK);
      if (savedLook) handlers.current.onRemoved?.(savedLook);
      notify(
        result?.backgroundReset || savedLook
          ? 'Pack removed. Backgrounds that used it now show the original Countryside pack.'
          : 'Pack removed',
        'success',
      );
    });
  }

  return (
    <section className="scene-packs stack gap-12" aria-label="Scene packs">
      <h4>Weather & time scene packs</h4>
      <p className="muted">Choose the landscape set behind your interface. Selection previews on this screen; use the Appearance apply button to save or share it. Your fit, position, tint, blur and panel transparency stay as they are.</p>
      <Field label="Landscape pack">
        <select className="select" value={selectedId} disabled={busy || library.loading} onChange={(e) => onSelect(e.target.value)}>
          {!packs.length ? <option value={BUILTIN_SCENE_PACK}>Countryside — Weather & Time</option> : null}
          {packs.map((p) => <option key={p.id} value={p.id}>{p.name}{p.builtin ? ' (original)' : ''}</option>)}
        </select>
      </Field>
      <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
        <button className="btn btn--primary" type="button" disabled={busy || !selected} onClick={() => selected && onSelect(selected.id)}>Use selected pack</button>
        <button className="btn" type="button" disabled={busy || !selected || !canManage} onClick={() => void download()}>Download selected pack</button>
        <label className={`btn scene-packs__file ${busy || !canManage ? 'is-disabled' : ''}`}>
          Upload pack ZIP
          <input className="visually-hidden" type="file" accept=".zip,application/zip" aria-label="Upload scene pack ZIP" disabled={busy || !canManage} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void importFile(file); }} />
        </label>
        <button
          className="btn scene-packs__remove"
          type="button"
          disabled={busy || !selected || !canManage || selected.builtin}
          title={
            selected?.builtin
              ? 'The original pack is kept as the fallback and cannot be removed.'
              : !canManage
                ? 'Only a household manager can remove scene packs.'
                : 'Remove this pack'
          }
          onClick={() => void removePack(selected)}
        >
          Remove pack
        </button>
      </div>
      {canManage ? (
        <div className="scene-packs__installed">
          <h5>Installed packs</h5>
          <p className="muted">Remove an uploaded pack here without selecting it as your background preview.</p>
          <ul className="scene-packs__list">
            {packs.map((p) => (
              <li key={p.id}>
                <span className="scene-packs__name">{p.name}</span>
                {p.builtin ? (
                  <span className="muted">Original, protected</span>
                ) : (
                  <button
                    className="btn btn--sm scene-packs__remove-row"
                    type="button"
                    disabled={busy}
                    aria-label={`Remove ${p.name}`}
                    onClick={() => void removePack(p)}
                  >
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <details>
        <summary>Image, scene and ZIP requirements</summary>
        <p>Use 16 coordinated landscape photos: clear, cloudy, rain and snow, each at dawn, day, dusk and night. JPEG, PNG or still WebP; 16:9; 640×360 through 3840×2160; up to 2 MiB each. All photos in one pack must have the same dimensions. 1920×1080 is recommended.</p>
        <p>Export images upright. Keep the same viewpoint and horizon. Avoid embedded text and festive effects; weather and seasonal animation remain separate. Only use images you have permission to use. Uploads have embedded metadata removed.</p>
        <p>Download the original or any installed pack as a ready-to-edit ZIP template. Keep manifest.json and its 16 mapped image paths. Ordinary ZIP, up to 34 MiB, with no passwords, scripts, external URLs or ZIP64. Up to 10 uploaded packs and 128 MiB total image storage. Remove an uploaded pack at any time; if it is in use, the background returns to the original pack. Invalid imports leave installed packs unchanged.</p>
        <button className="btn btn--sm" type="button" onClick={() => downloadBlob(new Blob([SCENE_REQUIREMENTS], { type: 'text/plain' }), 'FCC-scene-pack-requirements.txt')}>Download requirements</button>
        <p>These packs contain still landscape photos. Character animations, weather effects and holiday scheduling keep their existing controls.</p>
      </details>
      {canManage ? (
        <div className="scene-packs__copy row gap-8">
          <Field label="New pack name"><input className="input" value={copyName} maxLength={80} disabled={busy} onChange={(e) => setCopyName(e.target.value)} /></Field>
          <button className="btn" type="button" disabled={busy || !selected || !copyName.trim()} onClick={() => void act(async () => { const pack = await mutate<ScenePack>('POST', `/api/scene-packs/${selected!.id}/copy`, { name: copyName.trim() }); await library.refresh(); onSelect(pack.id); notify('Copy created. Replace individual scene photos below.', 'success'); })}>Create editable copy</button>
        </div>
      ) : null}
      {selected ? (
        <>
          <p className="muted">
            {selected.builtin
              ? 'The original pack is protected and cannot be removed. Create an editable copy to add your own scene photos.'
              : 'Replacing photos or saving pack details updates this pack on every screen already using it. Remove it any time; if it is in use, the household background returns to the original pack. Download a copy first if you want to keep the previous version.'}
          </p>
          {selected.edited ? <p className="muted">This pack includes household replacement photos. Review its attribution and permission notes before sharing.</p> : null}
          {!selected.builtin && canManage && edited ? (
            <details>
              <summary>Edit pack details</summary>
              <div className="stack gap-12">
                <Field label="Pack name"><input className="input" value={edited.name} maxLength={80} disabled={busy} onChange={(e) => setEdited({ ...edited, name: e.target.value })} /></Field>
                <Field label="Attribution"><textarea className="input" value={edited.attribution} maxLength={2000} disabled={busy} onChange={(e) => setEdited({ ...edited, attribution: e.target.value })} /></Field>
                <Field label="License / permission notes"><textarea className="input" value={edited.license} maxLength={16000} disabled={busy} onChange={(e) => setEdited({ ...edited, license: e.target.value })} /></Field>
                <Field label="Rain and snow background behavior">
                  <select className="select" value={edited.weatherBackgroundMode} disabled={busy} onChange={(e) => setEdited({ ...edited, weatherBackgroundMode: e.target.value as ScenePack['weatherBackgroundMode'] })}>
                    <option value="condition">Use each condition’s photo (all 16 scenes)</option>
                    <option value="cloudy-under-animation">Use cloudy photos under animated rain/snow</option>
                  </select>
                </Field>
                <p className="muted">Use cloudy photos under animation if rain or snow is already painted into your scene photos and you want to avoid double precipitation.</p>
                <div className="row gap-8">
                  <button className="btn" type="button" disabled={busy || !edited.name.trim()} onClick={() => void act(async () => { await mutate('PATCH', `/api/scene-packs/${selected.id}`, { name: edited.name, attribution: edited.attribution, license: edited.license, weatherBackgroundMode: edited.weatherBackgroundMode }); await library.refresh(); notify('Pack details saved', 'success'); })}>Save pack details</button>
                </div>
              </div>
            </details>
          ) : null}
          <div className="scene-pack-grid">
            {SCENE_CONDITIONS.flatMap((condition) => SCENE_PHASES.map((phase) => {
              const scene = selected.scenes.find((s) => s.condition === condition && s.phase === phase);
              return (
                <div className="scene-pack-tile" key={condition + '/' + phase}>
                  {scene ? <img src={scene.url} alt={`${selected.name}: ${condition}, ${phase}`} loading="lazy" /> : null}
                  <strong>{condition} · {phase}</strong><small>{scene?.width}×{scene?.height}</small>
                  {!selected.builtin && canManage ? (
                    <label className={`btn btn--sm ${busy ? 'is-disabled' : ''}`}>
                      Replace photo
                      <input className="visually-hidden" type="file" accept="image/jpeg,image/png,image/webp" aria-label={`Replace ${condition} ${phase} scene photo`} disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void replace(file, condition, phase); }} />
                    </label>
                  ) : null}
                </div>
              );
            }))}
          </div>
          {selected.attribution ? <p className="muted">Attribution: {selected.attribution}</p> : null}
        </>
      ) : null}
      {busy ? <p role="status">Working with scene pack…</p> : null}
      {error || library.error ? <p role="alert" className="auth-error">{error || library.error?.message}</p> : null}
    </section>
  );
}
