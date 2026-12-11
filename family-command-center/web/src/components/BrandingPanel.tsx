import { useEffect, useRef, useState } from 'react';
import {
  BRANDING_LIMITS,
  FONT_OPTIONS,
  PRODUCT_NAME,
  type Branding,
  type BrandFont,
} from '../../../shared/branding.js';
import { useApp } from '../lib/store.js';
import {
  applyBranding,
  brandFileSlug,
  prepareBrandAsset,
  useBranding,
  type BrandAssetSlot,
  type BrandingRecord,
} from '../lib/branding.js';
import { BrandMark } from './ui.js';
import { Icon } from './Icon.js';
import { DASHBOARD_PANELS, movePanel, useDashboardOrder } from '../lib/layoutPrefs.js';

/**
 * Settings → Branding & Appearance → identity.
 *
 * Editing is a draft: the tab title, font and favicon update as you type, and the
 * card beside the form previews the header and welcome screen, but nothing is
 * stored until Save. That keeps a half-typed name from reaching the family's
 * other screens.
 */
export function BrandingPanel() {
  const { can, notify, refresh } = useApp();
  const { branding: saved, adopt } = useBranding();
  const [draft, setDraft] = useState<Branding>(saved);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const fileInputs = useRef<Record<BrandAssetSlot, HTMLInputElement | null>>({ logo: null, icon: null, splash: null });
  const importInput = useRef<HTMLInputElement>(null);
  const canEdit = can('manage_household');

  const [panelOrder, setPanelOrder] = useDashboardOrder();

  // Keep the draft in step if an administrator saves on another device.
  useEffect(() => setDraft(saved), [saved]);

  // Live preview of the parts that live outside React: tab title, font, icons.
  useEffect(() => {
    applyBranding(draft);
  }, [draft]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const change = (patch: Partial<Branding>) => setDraft((current) => ({ ...current, ...patch }));

  const onFile = async (slot: BrandAssetSlot, file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setMessage(null);
    try {
      const dataUrl = await prepareBrandAsset(file, slot);
      change(slot === 'splash' ? { splash: dataUrl } : slot === 'icon' ? { icon: dataUrl } : { logo: dataUrl });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'That image could not be used.');
    } finally {
      setBusy(false);
      const input = fileInputs.current[slot];
      if (input) input.value = '';
    }
  };

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const record = await window.fetch('/api/admin/branding', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const payload = (await record.json()) as (Partial<BrandingRecord> & { message?: string });
      if (!record.ok || !payload.branding) {
        setMessage(payload.message ?? 'The branding could not be saved.');
        return;
      }
      adopt(payload as BrandingRecord);
      notify('Branding saved for every screen', 'success');
      await refresh();
    } catch {
      setMessage('Cannot reach the household server. Nothing was saved.');
    } finally {
      setSaving(false);
    }
  };

  const cancel = () => {
    setDraft(saved);
    setMessage(null);
  };

  const restore = async () => {
    if (!window.confirm('Restore the Family Command Center name, icon and defaults? Your colour scheme stays as it is.')) return;
    setSaving(true);
    try {
      const record = await fetch('/api/admin/branding', { method: 'DELETE', credentials: 'same-origin' });
      if (!record.ok) {
        setMessage('The default branding could not be restored.');
        return;
      }
      const payload = (await record.json()) as BrandingRecord;
      adopt(payload);
      setDraft(payload.branding);
      setMessage(null);
      notify('Default branding restored', 'info');
      await refresh();
    } catch {
      setMessage('Cannot reach the household server.');
    } finally {
      setSaving(false);
    }
  };

  const exportBranding = async () => {
    try {
      const response = await fetch('/api/admin/branding/export', { credentials: 'same-origin' });
      if (!response.ok) {
        setMessage('The branding file could not be prepared.');
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${brandFileSlug(draft.appName)}-branding.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch {
      setMessage('Cannot reach the household server.');
    }
  };

  const importBranding = async (file: File | undefined) => {
    if (!file) return;
    setSaving(true);
    setMessage(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { kind?: string; version?: number };
      if (parsed.kind !== 'family-command-center-branding' || parsed.version !== 1) {
        setMessage('That is not a Family Command Center branding file.');
        return;
      }
      const response = await fetch('/api/admin/branding/import', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: text,
      });
      const payload = (await response.json()) as (Partial<BrandingRecord> & { message?: string });
      if (!response.ok || !payload.branding) {
        setMessage(payload.message ?? 'That branding file could not be imported.');
        return;
      }
      adopt(payload as BrandingRecord);
      notify('Branding imported', 'success');
      await refresh();
    } catch {
      setMessage('That file is not valid JSON, or the server could not be reached.');
    } finally {
      setSaving(false);
      if (importInput.current) importInput.current.value = '';
    }
  };

  const assetRow = (slot: BrandAssetSlot, label: string, hint: string, value: string | null, wide = false) => (
    <div className={`brand-asset ${wide ? 'brand-asset--wide' : ''}`}>
      <div
        className="brand-asset__preview"
        style={value ? { backgroundImage: `url("${value}")` } : undefined}
        aria-hidden="true"
      >
        {!value ? <Icon name={slot === 'splash' ? 'image' : 'home'} size={18} /> : null}
      </div>
      <div className="brand-asset__text">
        <div className="brand-asset__label">{label}</div>
        <div className="brand-asset__hint">{hint}</div>
      </div>
      <input
        ref={(element) => {
          fileInputs.current[slot] = element;
        }}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="visually-hidden"
        aria-label={`Upload ${label}`}
        onChange={(event) => void onFile(slot, event.target.files?.[0])}
      />
      <div className="brand-asset__actions">
        <button className="btn btn--sm" disabled={!canEdit || busy} onClick={() => fileInputs.current[slot]?.click()} data-focusable>
          <Icon name="camera" size={13} /> {value ? 'Replace' : 'Upload'}
        </button>
        {value ? (
          <button
            className="btn btn--sm btn--ghost"
            disabled={!canEdit}
            onClick={() => change(slot === 'splash' ? { splash: null } : slot === 'icon' ? { icon: null } : { logo: null })}
            data-focusable
          >
            Remove
          </button>
        ) : null}
      </div>
    </div>
  );

  return (
    <div className="branding">
      {!canEdit ? (
        <div className="banner">
          <Icon name="lock" size={15} />
          <span>Only an administrator can change the app’s name, logo or welcome screen. Everything below applies to every device.</span>
        </div>
      ) : null}

      <div className="branding__grid">
        <div className="stack gap-14">
          <section className="branding__section">
            <div className="appearance__section-head">
              <h3>Identity</h3>
              <span className="muted">Shown in the header, on the welcome screen and in the browser tab.</span>
            </div>
            <label className="field">
              <span className="field__label">Application name</span>
              <input
                className="input"
                value={draft.appName}
                maxLength={BRANDING_LIMITS.appName}
                disabled={!canEdit}
                onChange={(event) => change({ appName: event.target.value })}
                data-focusable
              />
              <span className="field__hint">Up to {BRANDING_LIMITS.appName} characters. Used for the tab title and installed app name.</span>
            </label>
            <label className="field">
              <span className="field__label">Tagline</span>
              <input
                className="input"
                value={draft.tagline}
                maxLength={BRANDING_LIMITS.tagline}
                disabled={!canEdit}
                onChange={(event) => change({ tagline: event.target.value })}
                data-focusable
              />
            </label>
            <label className="field">
              <span className="field__label">Welcome message</span>
              <textarea
                className="input textarea"
                rows={2}
                value={draft.welcomeMessage}
                maxLength={BRANDING_LIMITS.welcomeMessage}
                disabled={!canEdit}
                onChange={(event) => change({ welcomeMessage: event.target.value })}
                data-focusable
              />
            </label>
            <label className="field">
              <span className="field__label">Dashboard greeting</span>
              <input
                className="input"
                value={draft.dashboardGreeting}
                maxLength={BRANDING_LIMITS.dashboardGreeting}
                disabled={!canEdit}
                onChange={(event) => change({ dashboardGreeting: event.target.value })}
                data-focusable
              />
              <span className="field__hint">
                Use <code>{'{name}'}</code> for the person signed in and <code>{'{household}'}</code> for the household name.
              </span>
            </label>
            <div className="setting-row">
              <div className="setting-row__text">
                <div className="setting-row__title">Show the Family Command Center credit</div>
                <div className="setting-row__desc">
                  A small “Built on {PRODUCT_NAME}” line on the welcome screen. Turn it off for a completely independent brand.
                </div>
              </div>
              <div className="setting-row__control">
                <button
                  type="button"
                  role="switch"
                  aria-checked={draft.showAttribution}
                  aria-label="Show the Family Command Center credit"
                  className={`switch ${draft.showAttribution ? 'switch--on' : ''}`}
                  disabled={!canEdit}
                  onClick={() => change({ showAttribution: !draft.showAttribution })}
                  data-focusable
                />
              </div>
            </div>
          </section>

          <section className="branding__section">
            <div className="appearance__section-head">
              <h3>Logo, icon and welcome image</h3>
              <span className="muted">Stored on this server, resized here before upload. No account or hosting service involved.</span>
            </div>
            {assetRow('logo', 'Logo', 'Square mark in the header and on the welcome card. PNG with transparency works best.', draft.logo)}
            {assetRow('icon', 'Home / launcher icon', 'Used for the browser tab and, after reinstalling, the installed app icon.', draft.icon)}
            {assetRow(
              'splash',
              'Welcome image',
              'Backdrop for the welcome and loading screens. 16:9 works best; it is dimmed for readability.',
              draft.splash,
              true,
            )}
          </section>

          <section className="branding__section">
            <div className="appearance__section-head">
              <h3>Typeface</h3>
              <span className="muted">Bundled with the app, so every screen keeps working without internet.</span>
            </div>
            <div className="brand-fonts">
              {FONT_OPTIONS.map((font) => (
                <button
                  key={font.id}
                  className={`brand-font ${draft.font === font.id ? 'brand-font--active' : ''}`}
                  disabled={!canEdit}
                  onClick={() => change({ font: font.id as BrandFont })}
                  data-focusable
                >
                  <span className="brand-font__sample" style={{ fontFamily: font.stack }}>
                    Aa
                  </span>
                  <span className="brand-font__text">
                    <span className="brand-font__label">{font.label}</span>
                    <span className="brand-font__desc">{font.description}</span>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className="branding__section">
            <div className="appearance__section-head">
              <h3>This device’s dashboard</h3>
              <span className="muted">Panel order is saved on this device only, like the colour scheme.</span>
            </div>
            <div className="brand-order">
              {panelOrder.map((panel, index) => (
                <div key={panel} className="brand-order__row">
                  <span className="brand-order__name">{DASHBOARD_PANELS.find((item) => item.id === panel)?.label}</span>
                  <div className="spacer" />
                  <button
                    className="btn btn--icon btn--sm"
                    aria-label={`Move ${panel} up`}
                    disabled={index === 0}
                    onClick={() => setPanelOrder(movePanel(panelOrder, panel, -1))}
                    data-focusable
                  >
                    <Icon name="chevronUp" size={14} />
                  </button>
                  <button
                    className="btn btn--icon btn--sm"
                    aria-label={`Move ${panel} down`}
                    disabled={index === panelOrder.length - 1}
                    onClick={() => setPanelOrder(movePanel(panelOrder, panel, 1))}
                    data-focusable
                  >
                    <Icon name="chevronDown" size={14} />
                  </button>
                </div>
              ))}
              <button
                className="btn btn--sm btn--ghost"
                onClick={() => setPanelOrder(['appointments', 'chores', 'groceries', 'bills'])}
                data-focusable
              >
                <Icon name="refresh" size={13} /> Reset panel order
              </button>
            </div>
          </section>
        </div>

        <aside className="branding__preview-column">
          <div className="brand-preview">
            <div className="brand-preview__header">
              <BrandMark branding={draft} size={30} />
              <div className="brand-preview__titles">
                <div className="brand-preview__name">{draft.appName || 'App name'}</div>
                <div className="brand-preview__tagline">{draft.tagline || 'Tagline'}</div>
              </div>
              <div className="spacer" />
              <span className="brand-preview__pill">Self-hosted</span>
            </div>

            <div
              className="brand-preview__welcome"
              style={draft.splash ? { backgroundImage: `url("${draft.splash}")` } : undefined}
            >
              <div className="brand-preview__welcome-inner">
                <BrandMark branding={draft} size={40} />
                <div className="brand-preview__name">{draft.appName || 'App name'}</div>
                <div className="brand-preview__tagline">{draft.tagline}</div>
                <div className="brand-preview__welcome-text">{draft.welcomeMessage}</div>
                <div className="brand-preview__profiles">
                  <span />
                  <span />
                  <span />
                </div>
              </div>
            </div>

            <div className="brand-preview__greeting">
              {draft.dashboardGreeting.replace(/\{name\}/gi, 'Derrick').replace(/\{household\}/gi, 'The Miller family') ||
                'Dashboard greeting'}
            </div>
          </div>
          <div className="appearance__caption">
            Live preview — the browser tab, font and icon follow these fields. Save to apply them everywhere.
          </div>

          <div className="branding__io">
            <button className="btn btn--sm" onClick={exportBranding} disabled={!canEdit} data-focusable>
              <Icon name="download" size={14} /> Export branding
            </button>
            <input
              ref={importInput}
              type="file"
              accept="application/json,.json"
              className="visually-hidden"
              aria-label="Import branding file"
              onChange={(event) => void importBranding(event.target.files?.[0])}
            />
            <button
              className="btn btn--sm"
              onClick={() => importInput.current?.click()}
              disabled={!canEdit || saving}
              data-focusable
            >
              <Icon name="upload" size={14} /> Import
            </button>
            <button className="btn btn--sm btn--ghost" onClick={restore} disabled={!canEdit || saving} data-focusable>
              <Icon name="refresh" size={14} /> Restore default branding
            </button>
          </div>
          <div className="appearance__caption">
            Branding files contain only identity: name, text, images and font. Profiles, schedules and permissions are never
            included.
          </div>
        </aside>
      </div>

      {message ? (
        <div className="banner banner--danger">
          <Icon name="alert" size={15} />
          <span>{message}</span>
        </div>
      ) : null}

      <div className="appearance__actions">
        <button className="btn btn--primary btn--sm" onClick={() => void save()} disabled={!canEdit || !dirty || saving} data-focusable>
          <Icon name="check" size={14} /> {saving ? 'Saving…' : 'Save branding'}
        </button>
        <button className="btn btn--sm" onClick={cancel} disabled={!dirty} data-focusable>
          Cancel
        </button>
        {dirty ? <span className="appearance__dirty">Previewing changes — Save to apply them for everyone.</span> : null}
      </div>
    </div>
  );
}
