import { ScenePackManager } from './ScenePackManager.js';
import { followsHouseholdAppearance } from '../../../shared/display.js';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/store.js';
import { Icon } from './Icon.js';
import { Toggle } from './ui.js';
import {
  BLUR_MAX,
  BUILTIN_BACKGROUNDS,
  CUSTOM_THEME_ID,
  DEFAULT_APPEARANCE,
  GRADIENT_BACKGROUNDS,
  IMAGE_POSITIONS,
  PANEL_MIN_OPACITY,
  PRESETS,
  SOLID_BACKGROUNDS,
  THEMES,
  appearanceWarnings,
  applyAppearance,
  clearBlurCache,
  deviceLabel,
  isDefaultAppearance,
  loadAppearance,
  optimizeImage,
  resolveBackgroundImage,
  resolveThemeId,
  saveAppearance,
  themeBlockers,
  themeWarnings,
  writeBlurCache,
  type Appearance,
  type BackgroundKind,
  type ImageFit,
  type ImagePosition,
  type PresetId,
  type ThemeId,
  type ThemeSettings,
  type ThemeTokens,
} from '../lib/appearance.js';
import { bestTextOn, isHexColor } from '../lib/themes.js';

type PresetButton = Exclude<PresetId, 'custom'>;

const PRESET_LABELS: { id: PresetButton; label: string }[] = [
  { id: 'clear', label: 'Clear' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'contrast', label: 'Stronger' },
];

/** Swatches offered for every custom colour, so the TV remote can pick too. */
const SWATCHES = [
  '#202832',
  '#344A53',
  '#162D27',
  '#33243E',
  '#050b18',
  '#F5EBDC',
  '#EFE2CE',
  '#FFFFFF',
  '#46ADA7',
  '#9BAB87',
  '#C9AD72',
  '#D88870',
  '#C97C63',
  '#6F487B',
  '#3b82f6',
  '#8b5cf6',
  '#ef4444',
  '#F0A48C',
  '#DDE7E8',
  '#55483F',
  '#000000',
  '#FFD400',
];

interface TokenField {
  key: keyof ThemeTokens;
  label: string;
  hint: string;
}

const TOKEN_FIELDS: TokenField[] = [
  { key: 'accent', label: 'Primary accent', hint: 'Buttons, active tabs, the calendar' },
  { key: 'accent2', label: 'Secondary accent', hint: 'Highlights and the second brand colour' },
  { key: 'bg', label: 'Background', hint: 'The page behind everything' },
  { key: 'panel', label: 'Cards and panels', hint: 'The surface lists and forms sit on' },
  { key: 'text', label: 'Text', hint: 'Must stay readable on the background' },
  { key: 'line', label: 'Borders', hint: 'Panel edges, dividers, inputs' },
  { key: 'focus', label: 'Focus highlight', hint: 'The ring around the selected control' },
];

/**
 * Settings → Branding & Appearance. Every control previews immediately. Apply
 * publishes the household look for TVs and kiosks, or for every device when
 * all-device sharing is on (or saves locally when sharing is off); Cancel
 * returns to this screen's saved look.
 */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((value, index) => sameValue(value, b[index]));
  }
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const leftKeys = Object.keys(left).filter((key) => left[key] !== undefined);
  const rightKeys = Object.keys(right).filter((key) => right[key] !== undefined);
  return leftKeys.length === rightKeys.length && leftKeys.every((key) => key in right && sameValue(left[key], right[key]));
}

/** Compares looks by value: a server round-trip may reorder object keys. */
function sameAppearance(a: Appearance, b: Appearance): boolean {
  return sameValue(a, b);
}

export function AppearanceEditor() {
  const { notify, settings, can, mutate, refresh } = useApp();
  const shareDisplay = can('manage_household');
  // The household may share its look with TVs and kiosks, with every device, or
  // let each screen keep its own look. With all-device sharing off, phones and
  // computers keep a private look in this browser.
  const sharedLook = settings?.displayAppearanceShared !== false;
  const allDevicesFollow = settings?.displayAppearanceSharedAll === true;
  const isTv = document.documentElement.dataset.mode === 'tv';
  const publishes = shareDisplay && (sharedLook || allDevicesFollow);
  const householdSaved = settings?.displayAppearance;
  const managedScreen = followsHouseholdAppearance(settings, isTv);
  const [localSaved, setLocalSaved] = useState<Appearance>(() => loadAppearance());
  // A phone or computer normally edits its own saved look. A screen that follows
  // the household look starts from that look, because its private look is unused.
  const deviceSaved = managedScreen
    ? householdSaved ?? (allDevicesFollow ? DEFAULT_APPEARANCE : loadAppearance())
    : localSaved;
  const [draft, setDraft] = useState<Appearance>(deviceSaved);
  const [message, setMessage] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  // Live preview. Blur changes are debounced because they re-bake the bitmap.
  useEffect(() => {
    let active = true;
    const needsBake = draft.background.kind === 'image' && draft.blur > 0;
    const timer = window.setTimeout(
      () => {
        void (async () => {
          try {
            const image = await resolveBackgroundImage(draft);
            if (active) applyAppearance(draft, image);
          } catch {
            if (active) applyAppearance(draft, draft.background.value);
          }
        })();
      },
      needsBake ? 160 : 0,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [draft]);

  // Leaving the section without applying puts the saved look back. A managed
  // screen returns to the household look; other screens return to the look saved
  // in this browser.
  const latestManagedLook = useRef({ managed: managedScreen, allDevices: allDevicesFollow, household: householdSaved });
  useEffect(() => {
    latestManagedLook.current = { managed: managedScreen, allDevices: allDevicesFollow, household: householdSaved };
  }, [managedScreen, allDevicesFollow, householdSaved]);
  useEffect(() => {
    return () => {
      const latest = latestManagedLook.current;
      if (latest.managed) applyAppearance(latest.household ?? (latest.allDevices ? DEFAULT_APPEARANCE : loadAppearance()));
      else applyAppearance(loadAppearance());
    };
  }, []);

  // If another screen changes the household look or the sharing scope while this
  // editor is open, show the latest look instead of keeping a stale draft that
  // could overwrite the newer setting.
  const previousScopeLook = useRef({ managed: managedScreen, allDevices: allDevicesFollow, household: householdSaved });
  useEffect(() => {
    const previous = previousScopeLook.current;
    const scopeChanged = previous.managed !== managedScreen || previous.allDevices !== allDevicesFollow;
    const householdChanged = previous.household !== householdSaved
      && !(previous.household && householdSaved && sameAppearance(previous.household, householdSaved));
    if (scopeChanged || ((managedScreen || previous.managed) && householdChanged)) {
      const next = managedScreen
        ? householdSaved ?? (allDevicesFollow ? DEFAULT_APPEARANCE : loadAppearance())
        : localSaved;
      setDraft(next);
      applyAppearance(next);
      if (next.background.kind === 'image' && next.blur > 0) {
        void resolveBackgroundImage(next).then((image) => { if (image) applyAppearance(next, image); });
      }
    }
    previousScopeLook.current = { managed: managedScreen, allDevices: allDevicesFollow, household: householdSaved };
  }, [managedScreen, allDevicesFollow, householdSaved, localSaved]);

  if (allDevicesFollow && !shareDisplay) {
    return (
      <div className="appearance">
        <div className="appearance__device">
          <Icon name="server" size={14} />
          An administrator manages one look for every device. This screen follows it.
        </div>
        <div className="appearance__caption">
          Ask a household manager to change the shared appearance in Settings → Branding & Appearance.
        </div>
      </div>
    );
  }

  const dirtyDevice = !sameAppearance(draft, deviceSaved);
  const dirtyHousehold = publishes && (!householdSaved || !sameAppearance(draft, householdSaved));
  const dirty = publishes ? dirtyHousehold : dirtyDevice;
  const warnings = [...themeWarnings(draft.theme), ...appearanceWarnings(draft)];
  const blockers = themeBlockers(draft.theme);
  const resolved = resolveThemeId(draft.theme);

  const change = (patch: Partial<Appearance>) =>
    setDraft((previous) => ({ ...previous, ...patch, preset: patch.preset ?? 'custom' }));

  const changeTheme = (patch: Partial<ThemeSettings>) =>
    setDraft((previous) => ({
      ...previous,
      theme: { ...previous.theme, ...patch },
      preset: 'custom',
    }));

  const changeToken = (key: keyof ThemeTokens, value: string) =>
    setDraft((previous) => {
      const custom: ThemeTokens = { ...previous.theme.custom, [key]: value };
      // Button text is derived, never guessed: the accent always carries
      // whichever of black/white reads better on it.
      if (key === 'accent') custom.onAccent = bestTextOn(value);
      return { ...previous, theme: { ...previous.theme, id: CUSTOM_THEME_ID, custom }, preset: 'custom' };
    });

  const startCustom = () => {
    const current = resolveThemeId(draft.theme);
    const tokens = current === CUSTOM_THEME_ID ? draft.theme.custom : THEMES.find((t) => t.id === current)?.tokens;
    if (!tokens) return;
    setDraft((previous) => ({
      ...previous,
      theme: { ...previous.theme, id: CUSTOM_THEME_ID, custom: { ...tokens } },
      preset: 'custom',
    }));
  };

  const usePreset = (id: PresetButton) =>
    setDraft((previous) => ({ ...previous, ...PRESETS[id], preset: id }));

  const chooseBackground = (kind: BackgroundKind, value: string) =>
    setDraft((previous) => ({
      ...previous,
      background: { ...previous.background, kind, value },

    }));

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    setWorking(true);
    setMessage(null);
    try {
      const { dataUrl } = await optimizeImage(file);
      chooseBackground('image', dataUrl);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'That photo could not be used.');
    } finally {
      setWorking(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  const saveDeviceLook = (next: Appearance) => {
    saveAppearance(next);
    setLocalSaved(next);
    applyAppearance(next);
    if (next.background.kind === 'image' && next.blur > 0) {
      const image = next.background.value;
      const strength = next.blur;
      void resolveBackgroundImage(next).then((dataUrl) => {
        if (dataUrl) writeBlurCache({ source: image, strength, dataUrl });
      }).catch(() => undefined);
    }
  };

  const apply = async () => {
    if (blockers.length > 0) {
      setMessage(`Those colours are not readable yet. ${blockers[0]}`);
      return;
    }
    setWorking(true);
    try {
      if (publishes) {
        // Publishing changes the household look only. A manager's own phone or
        // computer keeps its private look unless all devices share it.
        await mutate('PATCH', '/api/settings', { settings: { displayAppearance: draft } });
        await refresh();
        setMessage(null);
        notify(
          allDevicesFollow
            ? 'Published to all devices. Every screen now follows this look.'
            : 'Published to TVs and kiosks. This device keeps its own look.',
          'success',
        );
      } else {
        saveDeviceLook(draft);
        setMessage(null);
        notify('Appearance saved on this device', 'success');
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the appearance.');
    } finally { setWorking(false); }
  };

  // Publish the current preview and make every phone, computer, TV and kiosk
  // follow it. Turn the all-device switch off to use private browser looks again.
  const applyToAllDevices = async () => {
    if (blockers.length > 0) {
      setMessage(`Those colours are not readable yet. ${blockers[0]}`);
      return;
    }
    setWorking(true);
    try {
      await mutate('PATCH', '/api/settings', {
        settings: { displayAppearance: draft, displayAppearanceShared: true, displayAppearanceSharedAll: true },
      });
      await refresh();
      setMessage(null);
      notify('Published to all devices. Every screen now follows this look.', 'success');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the appearance on all devices.');
    } finally { setWorking(false); }
  };

  // A manager can keep a private look on this phone or computer. This writes
  // only to this browser while all-device sharing is off.
  const saveOnDevice = () => {
    if (blockers.length > 0) {
      setMessage(`Those colours are not readable yet. ${blockers[0]}`);
      return;
    }
    try {
      saveDeviceLook(draft);
      setMessage(null);
      notify('Saved on this device only. TVs and kiosks still follow the household look.', 'success');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save the appearance on this device.');
    }
  };

  // The household switch saves at once: it decides what other screens show, and
  // it never changes this device's own look.
  const setSharedLook = async (next: boolean) => {
    if (working || allDevicesFollow) return;
    setWorking(true);
    try {
      await mutate('PATCH', '/api/settings', { settings: { displayAppearanceShared: next } });
      await refresh();
      setMessage(null);
      notify(next ? 'TVs and kiosks now follow this look' : 'Each TV and kiosk keeps its own look', 'success');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save that setting.');
    } finally { setWorking(false); }
  };

  // Turning all-device sharing on publishes the current preview so the switch
  // and the button do the same thing. Turning it off restores this browser's
  // private look while TVs and kiosks keep following the household look.
  const setAllDevicesLook = async (next: boolean) => {
    if (working) return;
    if (next) {
      await applyToAllDevices();
      return;
    }
    setWorking(true);
    try {
      await mutate('PATCH', '/api/settings', { settings: { displayAppearanceSharedAll: false } });
      await refresh();
      const saved = loadAppearance();
      setLocalSaved(saved);
      setDraft(saved);
      applyAppearance(saved);
      if (saved.background.kind === 'image' && saved.blur > 0) {
        void resolveBackgroundImage(saved).then((image) => {
          if (image) applyAppearance(saved, image);
        });
      }
      setMessage(null);
      notify('Phones and computers now keep their own looks', 'success');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save that setting.');
    } finally { setWorking(false); }
  };

  const cancel = () => {
    setDraft(deviceSaved);
    applyAppearance(deviceSaved);
    if (deviceSaved.background.kind === 'image' && deviceSaved.blur > 0) {
      void resolveBackgroundImage(deviceSaved).then((image) => applyAppearance(deviceSaved, image));
    }
    setMessage(null);
  };

  const restoreDefaults = () => {
    setDraft(loadDefaults());
    setMessage(null);
  };

  return (
    <div className="appearance">
      {shareDisplay ? (
        <>
          <div className="setting-row">
            <div className="setting-row__text">
              <div className="setting-row__title">Use this device&apos;s themes and colors on connected devices</div>
              <div className="setting-row__desc">
                On, every TV and kiosk follows the household look published here. Off, each TV and kiosk keeps the look saved on that screen.
                Phones and computers keep their own looks unless all devices are included below.
              </div>
            </div>
            <div className="setting-row__control">
              <Toggle
                checked={sharedLook || allDevicesFollow}
                disabled={allDevicesFollow}
                onChange={(next) => void setSharedLook(next)}
                label="Use this device's themes and colors on connected devices"
              />
            </div>
          </div>
          <div className="setting-row">
            <div className="setting-row__text">
              <div className="setting-row__title">Use the household look on all devices</div>
              <div className="setting-row__desc">
                On, phones, computers, TVs and kiosks all follow the look published here. Turn it off to let phones and computers keep their own saved looks.
              </div>
            </div>
            <div className="setting-row__control">
              <Toggle
                checked={allDevicesFollow}
                onChange={(next) => void setAllDevicesLook(next)}
                label="Use the household look on all devices"
              />
            </div>
          </div>
        </>
      ) : null}
      <div className="appearance__device">
        <Icon name="server" size={14} />
        {allDevicesFollow
          ? shareDisplay
            ? 'Apply publishes this look to every phone, computer, TV and kiosk. This screen follows it too.'
            : 'An administrator manages one look for every device. This screen follows it.'
          : publishes
            ? 'Apply publishes this look to every TV and kiosk. This screen keeps its own look; save here to change it.'
            : shareDisplay
              ? 'Apply saves this look on this device only. TVs and kiosks keep their own.'
              : `Saved on ${deviceLabel()} only.`}
      </div>

      <section className="appearance__section">
        <div className="appearance__section-head">
          <h3>Colour scheme</h3>
          <span className="muted">Pick a card to preview it here.</span>
        </div>
        <div className="theme-grid" role="radiogroup" aria-label="Colour scheme">
          {THEMES.map((theme) => (
            <ThemeCard
              key={theme.id}
              id={theme.id}
              label={theme.label}
              description={theme.description}
              tokens={theme.tokens}
              selected={!draft.theme.auto && draft.theme.id === theme.id}
              onSelect={() => changeTheme({ id: theme.id, auto: false })}
            />
          ))}
          <ThemeCard
            id={CUSTOM_THEME_ID}
            label="Custom"
            description="Your own colours, checked for readability."
            tokens={draft.theme.custom}
            selected={!draft.theme.auto && draft.theme.id === CUSTOM_THEME_ID}
            onSelect={startCustom}
          />
        </div>

        <div className="setting-row appearance__auto">
          <div className="setting-row__text">
            <div className="setting-row__title">Follow this device's light and dark setting</div>
            <div className="setting-row__desc">
              The family laptop can switch on its own at sunset; a chosen scheme is used for each.
            </div>
          </div>
          <div className="setting-row__control">
            <Toggle
              checked={draft.theme.auto}
              onChange={(next) => changeTheme({ auto: next })}
              label="Follow this device's light and dark setting"
            />
          </div>
        </div>

        {draft.theme.auto ? (
          <div className="appearance__auto-pair">
            <label className="field">
              <span className="field__label">When the device is dark</span>
              <select
                className="input"
                value={draft.theme.darkId}
                onChange={(event) => changeTheme({ darkId: event.target.value as ThemeId })}
                data-focusable
              >
                {THEMES.map((theme) => (
                  <option key={theme.id} value={theme.id}>
                    {theme.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="field__label">When the device is light</span>
              <select
                className="input"
                value={draft.theme.lightId}
                onChange={(event) => changeTheme({ lightId: event.target.value as ThemeId })}
                data-focusable
              >
                {THEMES.filter((theme) => theme.tokens.mode === 'light' || theme.id === 'slate').map((theme) => (
                  <option key={theme.id} value={theme.id}>
                    {theme.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : null}
      </section>

      {draft.theme.id === CUSTOM_THEME_ID && !draft.theme.auto ? (
        <section className="appearance__section">
          <div className="appearance__section-head">
            <h3>Custom theme</h3>
            <span className="muted">Text darker than the background, and a focus ring that stands out.</span>
          </div>

          <div className="appearance__base">
            <div className="appearance__group-label">Base</div>
            <div className="tabs">
              {(['dark', 'light'] as const).map((mode) => (
                <button
                  key={mode}
                  className={`tab ${draft.theme.custom.mode === mode ? 'tab--active' : ''}`}
                  onClick={() =>
                    changeTheme({ custom: { ...draft.theme.custom, mode, bgImage: draft.theme.custom.mode === mode ? draft.theme.custom.bgImage : mode === 'light' ? 'none' : draft.theme.custom.bgImage } })
                  }
                  data-focusable
                >
                  {mode === 'dark' ? 'Dark' : 'Light'}
                </button>
              ))}
            </div>
            <span className="muted">Sets how shadows, borders and glass surfaces are drawn.</span>
          </div>

          <div className="color-fields">
            {TOKEN_FIELDS.map((field) => (
              <ColorField
                key={field.key}
                label={field.label}
                hint={field.hint}
                value={String(draft.theme.custom[field.key])}
                onChange={(value) => changeToken(field.key, value)}
              />
            ))}
          </div>

          <div className="appearance__custom-foot">
            <span className="muted">
              Button text is chosen automatically from the accent so it always stays legible.
            </span>
          </div>
        </section>
      ) : null}

      <section className="appearance__section">
        <div className="appearance__section-head">
          <h3>Background</h3>
          <span className="muted">Changing the background never changes the colour scheme.</span>
        </div>

        <div className="appearance__presets">
          {PRESET_LABELS.map((preset) => (
            <button
              key={preset.id}
              className={`chip ${draft.preset === preset.id ? 'chip--active' : ''}`}
              onClick={() => usePreset(preset.id)}
              data-focusable
            >
              {preset.label}
            </button>
          ))}
          <span className={`chip ${draft.preset === 'custom' ? 'chip--active' : ''}`}>Custom</span>
        </div>

        <ScenePackManager selectedId={draft.background.kind==='weather'?draft.background.value:'countryside-v1'}
          onSelect={id=>chooseBackground('weather',id)}
          onRemoved={saved=>{if(saved)setLocalSaved(saved);}}
          canManage={shareDisplay&&!isTv}/>
        <p className="muted">Enable weather below for live conditions; otherwise the selected pack follows local daylight with a clear-weather fallback.</p>
        <div className="appearance__layout">
          <div className="stack gap-12 appearance__controls">
            <div>
              <div className="appearance__group-label">Theme background</div>
              <div className="swatches">
                <button
                  className={`swatch swatch--wide ${draft.background.kind === 'theme' ? 'swatch--active' : ''}`}
                  style={{ background: 'var(--theme-bg-image)' }}
                  onClick={() => chooseBackground('theme', 'theme')}
                  title="Follow the colour scheme"
                  aria-label="Background: follow the colour scheme"
                  data-focusable
                />
              </div>
            </div>

            <div>
              <div className="appearance__group-label">Built-in backgrounds</div>
              <div className="swatches">
                {BUILTIN_BACKGROUNDS.map((option) => (
                  <button
                    key={option.id}
                    className={`swatch swatch--wide ${
                      draft.background.kind === 'builtin' && draft.background.value === option.id ? 'swatch--active' : ''
                    }`}
                    style={{ backgroundImage: option.css }}
                    onClick={() => chooseBackground('builtin', option.id)}
                    title={option.label}
                    aria-label={`Background: ${option.label}`}
                    data-focusable
                  />
                ))}
              </div>
            </div>

            <div>
              <div className="appearance__group-label">Gradients</div>
              <div className="swatches">
                {GRADIENT_BACKGROUNDS.map((option) => (
                  <button
                    key={option.id}
                    className={`swatch ${
                      draft.background.kind === 'gradient' && draft.background.value === option.id ? 'swatch--active' : ''
                    }`}
                    style={{ backgroundImage: option.css }}
                    onClick={() => chooseBackground('gradient', option.id)}
                    title={option.label}
                    aria-label={`Gradient: ${option.label}`}
                    data-focusable
                  />
                ))}
              </div>
            </div>

            <div>
              <div className="appearance__group-label">Solid colours</div>
              <div className="swatches">
                {SOLID_BACKGROUNDS.map((color) => (
                  <button
                    key={color}
                    className={`swatch ${
                      draft.background.kind === 'solid' && draft.background.value === color ? 'swatch--active' : ''
                    }`}
                    style={{ backgroundColor: color }}
                    onClick={() => chooseBackground('solid', color)}
                    title={color}
                    aria-label={`Background colour ${color}`}
                    data-focusable
                  />
                ))}
              </div>
            </div>

            {!isTv ? (
              <div>
                <div className="appearance__group-label">Your own photo</div>
                <div className="appearance__photo-row">
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/*"
                    className="visually-hidden"
                    onChange={(event) => void onFile(event.target.files?.[0])}
                    aria-label="Upload a background photo"
                  />
                  <button className="btn btn--sm" onClick={() => fileInput.current?.click()} disabled={working} data-focusable>
                    <Icon name="camera" size={14} /> {working ? 'Preparing…' : 'Upload photo'}
                  </button>
                  {draft.background.kind === 'image' ? (
                    <button className="btn btn--sm btn--ghost" onClick={() => chooseBackground('theme', 'theme')} data-focusable>
                      Remove photo
                    </button>
                  ) : null}
                  <span className="muted" style={{ fontSize: 11.5 }}>
                    {publishes
                      ? allDevicesFollow
                        ? 'Photos are resized on this device, then shared with every device when you Apply.'
                        : 'Photos are resized on this device, then shared with household TVs when you Apply.'
                      : 'Photos stay on this device.'}
                  </span>
                </div>
              </div>
            ) : (
              <div className="banner">
                <Icon name="camera" size={15} />
                <span>Photos and their fit are chosen on a phone or computer and shared with the TV.</span>
              </div>
            )}

            {['image','weather'].includes(draft.background.kind) ? <div className="stack gap-12">
              <label className="field"><span className="field__label">Image fit</span>
                <select className="select" value={draft.background.fit ?? 'cover'} onChange={(event) => setDraft((previous) => ({ ...previous, background: { ...previous.background, fit: event.target.value as ImageFit } }))}>
                  <option value="cover">Cover — fill the screen, crop edges</option>
                  <option value="contain">Contain — show the whole image</option>
                  <option value="stretch">Stretch — fill without cropping</option>
                </select>
              </label>
              <p className="muted">Contain keeps the image proportions and fills unused space with the theme background. Stretch changes the image proportions.</p>
              <label className="field"><span className="field__label">Image position</span>
                <select className="select" value={draft.background.position ?? 'center'} onChange={(event) => setDraft((previous) => ({ ...previous, background: { ...previous.background, position: event.target.value as ImagePosition } }))}>
                  {IMAGE_POSITIONS.map((position) => <option key={position} value={position}>{position}</option>)}
                </select>
              </label>
            </div> : null}

            <div>
              <div className="appearance__group-label">Readability</div>
              <Slider
                label="Readability layer"
                desc="Darkens the background so text stays comfortable"
                value={draft.tint}
                min={0}
                max={100}
                step={5}
                unit="%"
                onChange={(tint) => change({ tint })}
              />
              <div className="setting-row">
                <div className="setting-row__text">
                  <div className="setting-row__title">Tint colour</div>
                  <div className="setting-row__desc">Dark suits almost every photo; light is for already-dark art</div>
                </div>
                <div className="setting-row__control">
                  <div className="tabs">
                    {(['dark', 'light'] as const).map((mode) => (
                      <button
                        key={mode}
                        className={`tab ${draft.tintMode === mode ? 'tab--active' : ''}`}
                        onClick={() => change({ tintMode: mode })}
                        data-focusable
                      >
                        {mode === 'dark' ? 'Dark' : 'Light'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <Slider
                label="Background blur"
                desc="Softens busy photos. Prepared once, so the TV stays smooth"
                value={draft.blur}
                min={0}
                max={BLUR_MAX}
                step={1}
                unit="px"
                onChange={(blur) => change({ blur })}
              />
              <Slider
                label="Panel opacity"
                desc="How solid the dashboard cards and panels look"
                value={draft.panelOpacity}
                min={PANEL_MIN_OPACITY}
                max={100}
                step={2}
                unit="%"
                onChange={(panelOpacity) => change({ panelOpacity })}
              />
            </div>
          </div>

          <div className="stack gap-8 appearance__side">
            <AppearancePreview theme={draft.theme} panelOpacity={draft.panelOpacity} tint={draft.tint} />
            <div className="appearance__caption">
              Live preview — the whole app updates as you change these.{' '}
              {resolved === CUSTOM_THEME_ID ? 'Custom theme' : THEMES.find((t) => t.id === resolved)?.label}
            </div>

            {warnings.length > 0 || blockers.length > 0 ? (
              <div className="appearance__warnings">
                {[...blockers, ...warnings].map((warning) => (
                  <div key={warning} className="banner banner--warn" style={{ alignItems: 'flex-start' }}>
                    <Icon name="alert" size={15} />
                    <span>{warning}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="appearance__caption">
                <Icon name="check" size={12} /> Text and focus rings stay readable.
              </div>
            )}
          </div>
        </div>
      </section>

      {message ? (
        <div className="banner banner--danger">
          <Icon name="alert" size={15} />
          <span>{message}</span>
        </div>
      ) : null}

      <div className="appearance__actions">
        <button
          className="btn btn--primary btn--sm"
          onClick={() => void apply()}
          disabled={working || !dirty || blockers.length > 0}
          data-focusable
        >
          <Icon name={allDevicesFollow ? 'server' : 'check'} size={14} />{' '}
          {allDevicesFollow
            ? 'Apply to all devices'
            : publishes
              ? 'Apply to TVs and kiosks'
              : 'Apply'}
        </button>
        {shareDisplay && !isTv && !allDevicesFollow ? (
          <button
            className="btn btn--sm"
            onClick={() => void applyToAllDevices()}
            disabled={working || blockers.length > 0}
            data-focusable
          >
            <Icon name="server" size={14} /> Apply to all devices
          </button>
        ) : null}
        {publishes && !allDevicesFollow && !isTv ? (
          <button
            className="btn btn--sm"
            onClick={saveOnDevice}
            disabled={working || !dirtyDevice || blockers.length > 0}
            data-focusable
          >
            <Icon name="user" size={14} /> Save on this device only
          </button>
        ) : null}
        <button className="btn btn--sm" onClick={cancel} disabled={!dirty} data-focusable>
          Cancel
        </button>
        <button
          className="btn btn--sm btn--ghost"
          onClick={restoreDefaults}
          disabled={isDefaultAppearance(draft)}
          data-focusable
        >
          <Icon name="refresh" size={14} /> Restore defaults
        </button>
        {dirty ? (
          <span className="appearance__dirty">
            {publishes
              ? allDevicesFollow
                ? 'Previewing changes — apply them to every device.'
                : dirtyDevice
                  ? 'Previewing changes — publish on TVs and kiosks, or save on this device.'
                  : 'This device\u2019s look. Publish it on TVs and kiosks when you are ready.'
              : 'Previewing changes — Apply to save.'}
          </span>
        ) : null}
      </div>
    </div>
  );
}

function loadDefaults(): Appearance {
  // A fresh copy every time: the defaults hold a nested custom token set.
  return {
    ...DEFAULT_APPEARANCE,
    theme: { ...DEFAULT_APPEARANCE.theme, custom: { ...DEFAULT_APPEARANCE.theme.custom } },
    background: { ...DEFAULT_APPEARANCE.background },
  };
}

function ThemeCard({
  id,
  label,
  description,
  tokens,
  selected,
  onSelect,
}: {
  id: string;
  label: string;
  description: string;
  tokens: ThemeTokens;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      className={`theme-card ${selected ? 'theme-card--active' : ''}`}
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      data-focusable
    >
      <span
        className="theme-card__art"
        style={{
          backgroundImage: tokens.bgImage,
          backgroundColor: tokens.bg,
          borderColor: tokens.line,
        }}
        aria-hidden="true"
      >
        <span className="theme-card__panel" style={{ background: tokens.panel, borderColor: tokens.line }}>
          <span className="theme-card__line" style={{ background: tokens.text, opacity: 0.85 }} />
          <span className="theme-card__line theme-card__line--short" style={{ background: tokens.text2, opacity: 0.6 }} />
          <span className="theme-card__accent" style={{ background: tokens.accent }} />
          <span className="theme-card__chip" style={{ background: tokens.accent2 }} />
        </span>
      </span>
      <span className="theme-card__text">
        <span className="theme-card__label">
          {label}
          {selected ? <Icon name="check" size={13} /> : null}
        </span>
        <span className="theme-card__desc">{description}</span>
      </span>
    </button>
  );
}

function AppearancePreview({
  theme,
  tint,
  panelOpacity,
}: {
  theme: ThemeSettings;
  tint: number;
  panelOpacity: number;
}) {
  const tokens = resolveThemeId(theme) === CUSTOM_THEME_ID ? theme.custom : THEMES.find((t) => t.id === resolveThemeId(theme))!.tokens;
  const alpha = Math.min(1, Math.max(0.5, panelOpacity / 100));
  const veil = tint / 100;
  return (
    <div
      className="appearance__preview"
      style={{
        backgroundImage: `linear-gradient(${tokens.mode === 'light' ? 'rgba(60,50,42' : 'rgba(3,7,18'},${veil}),${tokens.mode === 'light' ? 'rgba(60,50,42' : 'rgba(3,7,18'},${veil})), ${tokens.bgImage}`,
        backgroundColor: tokens.bg,
        borderColor: tokens.line,
      }}
    >
      <div
        className="appearance__preview-panel"
        style={{
          background: `linear-gradient(168deg, ${tokens.panel}, ${tokens.panel2})`,
          borderColor: tokens.line,
          opacity: 0.55 + alpha * 0.45,
        }}
      >
        <span className="appearance__preview-swatch" style={{ background: tokens.accent, borderColor: tokens.focus }} />
        <div>
          <div className="appearance__preview-title" style={{ color: tokens.text }}>
            Family Dinner
          </div>
          <div className="appearance__preview-sub" style={{ color: tokens.muted }}>
            Saturday · 7:00 PM
          </div>
        </div>
      </div>
      <div className="appearance__preview-bar">
        <span style={{ background: tokens.accent }} />
        <span style={{ background: tokens.accent2 }} />
        <span style={{ background: tokens.focus }} />
      </div>
    </div>
  );
}

function ColorField({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  value: string;
  onChange: (value: string) => void;
}) {
  const [text, setText] = useState(value);
  // A native colour picker needs a mouse, so the television offers the swatch
  // grid and the hex field instead — both reachable with the remote.
  const isTv = document.documentElement.dataset.mode === 'tv';
  useEffect(() => setText(value), [value]);

  const commit = (next: string) => {
    setText(next);
    if (isHexColor(next)) onChange(next);
  };

  return (
    <div className="color-field">
      <div className="color-field__head">
        <span className="color-field__label">{label}</span>
        <span className="color-field__value">{value.toUpperCase()}</span>
      </div>
      <div className="color-field__row">
        {!isTv ? (
          <input
            type="color"
            className="color-field__picker"
            value={value}
            aria-label={`${label} colour picker`}
            onChange={(event) => onChange(event.target.value)}
            data-focusable
          />
        ) : null}
        <input
          className="input color-field__hex"
          value={text}
          aria-label={`${label} hex value`}
          onChange={(event) => commit(event.target.value)}
          spellCheck={false}
          data-focusable
        />
      </div>
      <div className="color-field__swatches">
        {SWATCHES.map((swatch) => (
          <button
            key={swatch}
            className={`color-dot ${swatch.toLowerCase() === value.toLowerCase() ? 'color-dot--active' : ''}`}
            style={{ background: swatch }}
            onClick={() => onChange(swatch)}
            title={swatch}
            aria-label={`${label}: ${swatch}`}
            data-focusable
          />
        ))}
      </div>
      <div className="color-field__hint">{hint}</div>
    </div>
  );
}

function Slider({
  label,
  desc,
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  label: string;
  desc: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  onChange: (value: number) => void;
}) {
  const clamp = (next: number) => Math.min(max, Math.max(min, next));
  return (
    <div className="setting-row">
      <div className="setting-row__text">
        <div className="setting-row__title">{label}</div>
        <div className="setting-row__desc">{desc}</div>
      </div>
      <div className="setting-row__control slider-control">
        <button
          className="btn btn--icon btn--sm"
          onClick={() => onChange(clamp(value - step))}
          aria-label={`Decrease ${label}`}
          disabled={value <= min}
          data-focusable
        >
          −
        </button>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-label={label}
          onChange={(event) => onChange(clamp(Number(event.target.value)))}
          data-focusable
        />
        <button
          className="btn btn--icon btn--sm"
          onClick={() => onChange(clamp(value + step))}
          aria-label={`Increase ${label}`}
          disabled={value >= max}
          data-focusable
        >
          +
        </button>
        <span className="slider-control__value">
          {value}
          {unit}
        </span>
      </div>
    </div>
  );
}
