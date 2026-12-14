import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  KioskLayoutId,
  KioskModuleId,
  KioskPage,
  KioskPageAccess,
  KioskPresetId,
  KioskStudio,
} from '../../../shared/kiosk-studio.js';
import {
  KIOSK_DWELL_OPTIONS,
  KIOSK_LAYOUTS,
  KIOSK_MODULES,
  KIOSK_PRESETS,
  formatDuration,
  kioskStudioSchema,
  layoutSlots,
  moduleFits,
  modulesForSlot,
  newProfilePageSet,
  nominalRotationSeconds,
  presetPage,
  suggestedProfilePages,
  uniquePageId,
} from '../../../shared/kiosk-studio.js';
import {
  KIOSK_PREVIEW_TARGETS,
  addDisplayProfile,
  cloneStudio,
  discardStudioDraft,
  managerDisplayId,
  managerSelection,
  previewFrame,
  previewScale as previewScaleFor,
  previewTarget as kioskPreviewTarget,
  previewUrl,
  type EditableProfile,
} from '../../../shared/kiosk-studio-editor.js';
import { Icon } from './Icon.js';
import { Toggle } from './ui.js';
import { ApiError } from '../lib/api.js';

const SLOT_LABELS: Record<string, string[]> = {
  full: ['Full screen'],
  'two-columns': ['Left', 'Right'],
  'four-panels': ['Top left', 'Top right', 'Bottom left', 'Bottom right'],
  'main-sidebar': ['Main', 'Sidebar top', 'Sidebar bottom'],
  'main-bottom': ['Main', 'Bottom left', 'Bottom right'],
  'six-panels': ['Top left', 'Top middle', 'Top right', 'Bottom left', 'Bottom middle', 'Bottom right'],
};

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const ACCESS_OPTIONS: { id: KioskPageAccess; label: string }[] = [
  { id: 'any', label: 'Any signed-in profile' },
  { id: 'manage_household', label: 'Household managers' },
  { id: 'view_finances', label: 'Profiles that can view finances' },
  { id: 'manage_rewards', label: 'Profiles that manage rewards' },
  { id: 'view_recipes', label: 'Profiles that can view recipes' },
];

const NEW_PAGE_PRESETS: { id: KioskPresetId; label: string }[] = [
  { id: 'custom', label: 'Custom page' },
  ...KIOSK_PRESETS.map((preset) => ({ id: preset.id as KioskPresetId, label: preset.name })),
];

function describeModules(page: KioskPage): string {
  const names = page.modules
    .filter((id): id is KioskModuleId => Boolean(id))
    .map((id) => KIOSK_MODULES.find((module) => module.id === id)?.label ?? id);
  return names.length ? names.join(' · ') : 'No modules chosen';
}

function roleOf(profiles: { id: string; role: string }[] | undefined, id: string | null): string | undefined {
  return id ? profiles?.find((entry) => entry.id === id)?.role : undefined;
}

/** A profile target always needs a page set to edit, even before its first save. */
function ensureProfileSet(
  studio: KioskStudio,
  profileId: string | null,
  profiles: { id: string; role: string }[] | undefined,
): KioskStudio {
  if (!profileId) return studio;
  if (studio.profiles.some((entry) => entry.profileId === profileId)) return studio;
  return { ...studio, profiles: [...studio.profiles, newProfilePageSet(studio, profileId, roleOf(profiles, profileId))] };
}

export function KioskStudioManager({
  studio,
  onSave,
  onNotify,
  profiles,
  currentProfileId,
  scope = 'household',
}: {
  studio: KioskStudio;
  onSave: (studio: KioskStudio) => Promise<void>;
  onNotify: (message: string, tone: 'success' | 'error') => void;
  /** Household profiles that may get their own pages. */
  profiles?: { id: string; name: string; role: string }[];
  /** The signed-in profile when this is the profile's own editor. */
  currentProfileId?: string;
  /** 'profile' edits only the signed-in profile's pages. */
  scope?: 'household' | 'profile';
}) {
  const ownProfileId = scope === 'profile' ? currentProfileId ?? null : null;
  const [draft, setDraft] = useState<KioskStudio>(() => ensureProfileSet(cloneStudio(studio), ownProfileId, profiles));
  const [dirty, setDirty] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editingDisplay, setEditingDisplay] = useState<string | null>(null);
  const [editingProfile, setEditingProfile] = useState<string | null>(null);
  const [adding, setAdding] = useState<KioskPresetId>('custom');
  const [preview, setPreview] = useState<{ pageId: string; size: number } | null>(null);
  const [saving, setSaving] = useState(false);

  // Settings rebuilds the studio and the profile list on every render, so their
  // identity changes for reasons that have nothing to do with the pages. Reset
  // the draft only when the saved content really changed; otherwise a re-render
  // could replace the draft in the middle of an edit or a tap.
  const studioSignature = useMemo(() => JSON.stringify(studio), [studio]);
  const syncedSignature = useRef(studioSignature);

  useEffect(() => {
    if (syncedSignature.current === studioSignature) return;
    syncedSignature.current = studioSignature;
    if (dirty) return;
    setDraft(ensureProfileSet(cloneStudio(studio), ownProfileId, profiles));
  }, [studioSignature, dirty, ownProfileId, profiles, studio]);

  const validation = useMemo(() => kioskStudioSchema.safeParse(draft), [draft]);
  const error = validation.success ? null : validation.error.issues[0]?.message ?? 'Check the page settings.';

  // A profile target outranks a display target: the person is in front of the
  // screen, so their own pages are what the editor shows.
  const profileTargetId = ownProfileId ?? editingProfile;
  const selection = managerSelection(draft, profileTargetId ? null : editingDisplay);
  const activeDisplay = selection.display;
  const activeProfileEntry = profileTargetId
    ? draft.profiles.find((entry) => entry.profileId === profileTargetId) ?? null
    : null;
  const activeProfileName = profileTargetId
    ? profiles?.find((entry) => entry.id === profileTargetId)?.name ?? 'This profile'
    : '';
  const editable: EditableProfile = profileTargetId
    ? activeProfileEntry ?? newProfilePageSet(draft, profileTargetId, roleOf(profiles, profileTargetId))
    : selection.profile;
  const pages = editable.pages;
  const enabledPages = pages.filter((page) => page.enabled);
  const rotation = nominalRotationSeconds(enabledPages.filter((page) => !page.manualOnly));
  const previewTarget = kioskPreviewTarget(preview?.size);
  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const [previewScale, setPreviewScale] = useState(0.5);

  // The iframe is laid out at the real target pixel width and then scaled, so a
  // portrait target renders its 1080 px layout instead of a cramped 360 px one.
  useEffect(() => {
    if (!preview) return;
    const stage = previewStageRef.current;
    if (!stage) return;
    const measure = () => setPreviewScale(previewScaleFor(stage.clientWidth, previewTarget.width));
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [preview, previewTarget.width]);

  // A display removed by Discard/save or by another screen must not leave the
  // editor pointing at a dead key that silently swallows page edits.
  useEffect(() => {
    const resolved = managerDisplayId(draft, editingDisplay);
    if (resolved !== editingDisplay) {
      setEditingDisplay(resolved);
      setEditing(null);
    }
  }, [draft.displays, editingDisplay]);

  // The same for a profile page set that a save or Discard removed.
  useEffect(() => {
    if (!editingProfile) return;
    if (draft.profiles.some((entry) => entry.profileId === editingProfile)) return;
    setEditingProfile(null);
    setEditing(null);
  }, [draft.profiles, editingProfile]);

  const update = (mutate: (next: KioskStudio) => void) => {
    setDraft((current) => {
      const next = cloneStudio(current);
      mutate(next);
      return next;
    });
    setDirty(true);
  };

  const updateProfile = (mutate: (next: EditableProfile) => void) => {
    update((next) => {
      if (profileTargetId) {
        let entry = next.profiles.find((item) => item.profileId === profileTargetId);
        if (!entry) {
          entry = newProfilePageSet(next, profileTargetId, roleOf(profiles, profileTargetId));
          next.profiles.push(entry);
        }
        mutate(entry);
        return;
      }
      const target = selection.displayId
        ? next.displays.find((display) => display.id === selection.displayId)
        : next;
      if (target) mutate(target);
    });
  };

  const chooseTarget = (value: string) => {
    setEditing(null);
    setPreview(null);
    if (value.startsWith('profile:')) {
      const profileId = value.slice('profile:'.length);
      setEditingProfile(profileId);
      setEditingDisplay(null);
      // Editing a profile writes its page set, so the draft holds one at once.
      if (!draft.profiles.some((entry) => entry.profileId === profileId)) {
        const role = roleOf(profiles, profileId);
        update((next) => {
          next.profiles.push(newProfilePageSet(next, profileId, role));
        });
      }
      return;
    }
    setEditingProfile(null);
    setEditingDisplay(value || null);
  };

  const setSelfEditable = (nextValue: boolean) => {
    if (!profileTargetId) return;
    // Write the tap to the profile the switch is showing. If the page set is
    // not in the draft yet (the tap can land before the selection settles),
    // create it here instead of dropping the tap.
    update((next) => {
      let entry = next.profiles.find((item) => item.profileId === profileTargetId);
      if (!entry) {
        entry = newProfilePageSet(next, profileTargetId, roleOf(profiles, profileTargetId));
        next.profiles.push(entry);
      }
      entry.selfEditable = nextValue;
    });
  };

  const updatePage = (id: string, patch: Partial<KioskPage>) => {
    updateProfile((next) => {
      const page = next.pages.find((item) => item.id === id);
      if (page) Object.assign(page, patch);
    });
  };

  const move = (id: string, direction: -1 | 1) => {
    updateProfile((next) => {
      const index = next.pages.findIndex((page) => page.id === id);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= next.pages.length) return;
      const [page] = next.pages.splice(index, 1);
      next.pages.splice(target, 0, page);
    });
  };

  const duplicate = (page: KioskPage) => {
    updateProfile((next) => {
      const copy = cloneStudio(page);
      copy.id = uniquePageId(`${page.id}-copy`, next.pages.map((item) => item.id));
      copy.name = `${page.name} copy`.slice(0, 40);
      copy.enabled = false;
      copy.manualOnly = false;
      const index = next.pages.findIndex((item) => item.id === page.id);
      next.pages.splice(index + 1, 0, copy);
    });
  };

  const remove = (page: KioskPage) => {
    if (page.id === editable.homePageId) return;
    if (!window.confirm(`Delete the page “${page.name}”? The modules on it are not deleted from FCC.`)) return;
    updateProfile((next) => {
      next.pages = next.pages.filter((item) => item.id !== page.id);
    });
    if (editing === page.id) setEditing(null);
  };

  const changeLayout = (page: KioskPage, layout: KioskLayoutId) => {
    const slots = layoutSlots(layout);
    const modules = slots.map((slot, index) => {
      const existing = page.modules[index];
      return existing && moduleFits(existing, slot) ? existing : null;
    });
    updatePage(page.id, { layout, modules });
  };

  const setHome = (page: KioskPage) => {
    updateProfile((next) => {
      next.homePageId = page.id;
      const target = next.pages.find((item) => item.id === page.id);
      if (target) {
        target.enabled = true;
        target.manualOnly = false;
      }
    });
  };

  const addPage = () => {
    const template = presetPage(adding === 'custom' ? 'overview' : adding);
    const id = uniquePageId(adding === 'custom' ? 'page' : adding, pages.map((page) => page.id));
    const page: KioskPage = adding === 'custom'
      ? {
          id,
          name: 'Custom page',
          preset: 'custom',
          enabled: true,
          layout: 'four-panels',
          modules: [null, null, null, null],
          dwellSeconds: 30,
          transition: null,
          requiresUnlock: false,
          manualOnly: false,
          requiredAccess: 'any',
          skipWhenEmpty: false,
          schedule: null,
        }
      : {
          ...template,
          id,
          name: `${template.name} ${pages.length + 1}`.slice(0, 40),
        };
    updateProfile((next) => {
      next.pages.push(page);
    });
    setEditing(page.id);
  };

  const addDisplay = () => {
    // Clone the profile currently being edited, not always the household
    // default: a kitchen copy should start with the kitchen's pages and timing.
    const { studio: next, displayId } = addDisplayProfile(draft, selection.displayId);
    setDraft(next);
    setDirty(true);
    setEditingDisplay(displayId);
    setEditing(null);
  };

  const removeDisplay = () => {
    if (!activeDisplay) return;
    if (!window.confirm(`Delete the display profile “${activeDisplay.name}”? Its pages do not affect the household default.`)) return;
    update((next) => {
      next.displays = next.displays.filter((display) => display.id !== activeDisplay.id);
    });
    setEditingDisplay(null);
    setEditing(null);
  };

  const reset = () => {
    const where = profileTargetId ? activeProfileName : 'this display';
    if (!window.confirm(`Restore the suggested pages for ${where}? Your current pages are replaced when you save.`)) return;
    updateProfile((next) => {
      // A profile always gets its own My day back: the suggested pages for a
      // person keep their chores, points and dates.
      next.pages = profileTargetId
        ? suggestedProfilePages()
        : KIOSK_PRESETS.map((preset) => presetPage(preset.id));
      next.homePageId = profileTargetId ? 'my-day' : 'overview';
      next.navigation = 'hybrid';
      next.idlePauseSeconds = 45;
    });
    setEditing(null);
  };

  const save = async () => {
    if (!validation.success) {
      onNotify(error ?? 'Check the page settings.', 'error');
      return;
    }
    setSaving(true);
    try {
      await onSave(cloneStudio(draft));
      setDirty(false);
      onNotify('Kiosk Studio saved', 'success');
    } catch (err) {
      // A stale save is refused by the server with a message that says what to
      // do. Keep the draft so nothing the person typed is lost. The household
      // editor saves through the app store, which shows the server's message
      // once; the profile editor saves directly, so it shows it here.
      if (scope !== 'household') {
        onNotify(err instanceof ApiError ? err.message : 'Kiosk Studio could not be saved', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  // "Launch kiosk" shows the saved result on this screen.
  const launch = () => {
    const url = new URL('/', window.location.origin);
    url.searchParams.set('tv', '1');
    url.searchParams.set('kiosk', '1');
    if (selection.displayId) url.searchParams.set('display', selection.displayId);
    window.location.assign(url.toString());
  };

  return (
    <div className="studio-manager">
      <div className="setting-row">
        <div className="setting-row__text">
          <div className="setting-row__title">Pages, layout and what this screen opens to</div>
          <div className="setting-row__desc">
            Kiosk Studio is the kiosk. Choose the pages, their layout and the Home page each screen opens to. Family
            Frame is one of the modules you can put on a page, and the TV also keeps its own Photos shortcut.
          </div>
        </div>
        <div className="setting-row__control">
          <button type="button" className="btn btn--sm btn--primary" onClick={launch} data-focusable>
            <Icon name="dashboard" size={14} /> Launch kiosk
          </button>
        </div>
      </div>

      <div className="studio-summary">
        <div>
          <span>Enabled pages</span>
          <strong>{enabledPages.length}</strong>
        </div>
        <div>
          <span>Nominal rotation</span>
          <strong>{formatDuration(rotation)}</strong>
        </div>
        <div>
          <span>Mode</span>
          <strong>{editable.navigation === 'manual' ? 'Manual' : editable.navigation === 'automatic' ? 'Automatic' : 'Hybrid'}</strong>
        </div>
      </div>

      <div className="studio-displays">
        {scope === 'household' ? (
          <label className="field">
            <span className="field__label">Editing</span>
            <select
              className="select"
              value={profileTargetId ? `profile:${profileTargetId}` : selection.displayId ?? ''}
              onChange={(event) => chooseTarget(event.target.value)}
            >
              <option value="">Family overview (shared pages; used by every display without its own profile)</option>
              {draft.displays.map((display) => (
                <option key={display.id} value={display.id}>{display.name}</option>
              ))}
              {(profiles ?? []).map((entry) => (
                <option key={entry.id} value={`profile:${entry.id}`}>Profile · {entry.name}</option>
              ))}
            </select>
          </label>
        ) : (
          <label className="field">
            <span className="field__label">Editing</span>
            <input className="input" readOnly value={`Profile · ${activeProfileName}`} aria-label="Editing profile" />
          </label>
        )}
        {activeDisplay ? (
          <>
            <label className="field">
              <span className="field__label">Display name</span>
              <input
                className="input"
                value={activeDisplay.name}
                maxLength={40}
                onChange={(event) => update((next) => {
                  const display = next.displays.find((item) => item.id === activeDisplay.id);
                  if (display) display.name = event.target.value;
                })}
              />
            </label>
            <label className="field">
              <span className="field__label">Open with</span>
              <input className="input" readOnly value={`?kiosk=1&display=${activeDisplay.id}`} aria-label="Display URL key" />
            </label>
          </>
        ) : null}
        {scope === 'household' ? (
          <button type="button" className="btn btn--sm" onClick={addDisplay} data-focusable>
            <Icon name="plus" size={14} /> Add display
          </button>
        ) : null}
        {activeDisplay ? (
          <button type="button" className="btn btn--sm btn--ghost" onClick={removeDisplay} data-focusable>
            <Icon name="trash" size={14} /> Delete display
          </button>
        ) : null}
      </div>
      {profileTargetId ? (
        <div className="studio-displays studio-profile">
          <p className="muted studio-manager__hint">
            {activeProfileName} sees these pages on every screen they sign in to. The household default and the other
            profiles do not change.
          </p>
          {scope === 'household' && activeProfileEntry ? (
            <div className="setting-row studio-self-edit">
              <div className="setting-row__text">
                <div className="setting-row__title">Let {activeProfileName} change their own pages</div>
                <div className="setting-row__desc">
                  On, {activeProfileName} can change their own pages in Settings → Kiosk Studio. Off, only a household
                  manager changes them.
                </div>
              </div>
              <div className="setting-row__control">
                <Toggle
                  checked={activeProfileEntry.selfEditable}
                  onChange={setSelfEditable}
                  label={`Let ${activeProfileName} change their own pages`}
                />
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="muted studio-manager__hint">
          Open a display at <code>?kiosk=1&display=&lt;key&gt;</code>; the kiosk remembers that key on this screen. A display
          keeps its own pages and timing without changing another display. Room names never grant access.
        </p>
      )}

      <div className="form-grid">
        <label className="field">
          <span className="field__label">Navigation</span>
          <select
            className="select"
            value={editable.navigation}
            onChange={(event) => updateProfile((current) => {
              current.navigation = event.target.value as KioskStudio['navigation'];
            })}
          >
            <option value="hybrid">Hybrid — rotate, and let people browse</option>
            <option value="automatic">Automatic — rotate only</option>
            <option value="manual">Manual — never switch on its own</option>
          </select>
          <small className="field__hint">Dwell timing applies to hybrid and automatic mode.</small>
        </label>
        <label className="field">
          <span className="field__label">Pause after interaction</span>
          <select
            className="select"
            value={editable.idlePauseSeconds}
            onChange={(event) => updateProfile((current) => {
              current.idlePauseSeconds = Number(event.target.value);
            })}
          >
            {[15, 30, 45, 60, 120, 300].map((seconds) => (
              <option key={seconds} value={seconds}>{formatDuration(seconds)}</option>
            ))}
          </select>
          <small className="field__hint">A touch, swipe or key press pauses automatic changes for this long.</small>
        </label>
      </div>

      <div className="section-title">Pages</div>
      <p className="muted studio-manager__intro">
        Enabled pages rotate in this order. A manual-only page stays reachable from the pager but is skipped by automatic
        rotation. Use the arrows to reorder; Home is the fallback when nothing else is eligible and its own schedule allows.
      </p>

      <div className="studio-pages">
        {pages.map((page, index) => {
          const expanded = editing === page.id;
          const isHome = page.id === editable.homePageId;
          return (
            <article className={`studio-page ${page.enabled ? '' : 'studio-page--off'}`} key={page.id}>
              <div className="studio-page__head">
                <input
                  type="checkbox"
                  checked={page.enabled}
                  disabled={isHome}
                  onChange={(event) => updatePage(page.id, { enabled: event.target.checked })}
                  aria-label={`Enable ${page.name}`}
                  title={isHome ? 'Home stays enabled' : 'Include this page in the playlist'}
                />
                <div className="studio-page__identity">
                  <input
                    className="input studio-page__name"
                    value={page.name}
                    maxLength={40}
                    onChange={(event) => updatePage(page.id, { name: event.target.value })}
                    aria-label="Page name"
                  />
                  <small>
                    {KIOSK_LAYOUTS.find((layout) => layout.id === page.layout)?.label} · {describeModules(page)}
                    {isHome ? ' · Home' : ''}
                    {page.manualOnly ? ' · Manual only' : ''}
                    {page.requiredAccess !== 'any' ? ` · ${ACCESS_OPTIONS.find((option) => option.id === page.requiredAccess)?.label}` : ''}
                  </small>
                </div>
                <label className="studio-page__dwell">
                  <span>Dwell</span>
                  <select
                    className="select"
                    value={page.dwellSeconds}
                    onChange={(event) => updatePage(page.id, { dwellSeconds: Number(event.target.value) })}
                    aria-label={`Dwell for ${page.name}`}
                  >
                    {KIOSK_DWELL_OPTIONS.map((seconds) => (
                      <option key={seconds} value={seconds}>{formatDuration(seconds)}</option>
                    ))}
                  </select>
                </label>
                <div className="studio-page__actions">
                  <button type="button" className="studio-icon-btn" onClick={() => move(page.id, -1)} disabled={index === 0} aria-label={`Move ${page.name} up`} data-focusable>
                    <Icon name="chevronUp" size={15} />
                  </button>
                  <button type="button" className="studio-icon-btn" onClick={() => move(page.id, 1)} disabled={index === pages.length - 1} aria-label={`Move ${page.name} down`} data-focusable>
                    <Icon name="chevronDown" size={15} />
                  </button>
                  <button type="button" className="studio-icon-btn" onClick={() => duplicate(page)} aria-label={`Duplicate ${page.name}`} title="Duplicate" data-focusable>
                    <Icon name="list" size={15} />
                  </button>
                  <button type="button" className="studio-icon-btn" onClick={() => remove(page)} disabled={isHome} aria-label={`Delete ${page.name}`} title={isHome ? 'Home cannot be deleted' : 'Delete'} data-focusable>
                    <Icon name="trash" size={15} />
                  </button>
                  <button type="button" className="btn btn--sm" onClick={() => setEditing(expanded ? null : page.id)} aria-expanded={expanded} data-focusable>
                    <Icon name={expanded ? 'chevronUp' : 'edit'} size={14} /> {expanded ? 'Close' : 'Edit'}
                  </button>
                </div>
              </div>

              {expanded ? (
                <div className="studio-page__body">
                  <div className="form-grid">
                    <label className="field">
                      <span className="field__label">Layout</span>
                      <select
                        className="select"
                        value={page.layout}
                        onChange={(event) => changeLayout(page, event.target.value as KioskLayoutId)}
                      >
                        {KIOSK_LAYOUTS.map((layout) => (
                          <option key={layout.id} value={layout.id}>{layout.label}</option>
                        ))}
                      </select>
                      <small className="field__hint">{KIOSK_LAYOUTS.find((layout) => layout.id === page.layout)?.description}</small>
                    </label>
                    <label className="field">
                      <span className="field__label">Transition</span>
                      <select
                        className="select"
                        value={page.transition ?? ''}
                        onChange={(event) => updatePage(page.id, {
                          transition: event.target.value === '' ? null : event.target.value as 'slide' | 'fade' | 'none',
                        })}
                      >
                        <option value="">Use the kiosk setting</option>
                        <option value="slide">Slide</option>
                        <option value="fade">Crossfade</option>
                        <option value="none">Instant</option>
                      </select>
                    </label>
                  </div>

                  <div className="studio-slots">
                    {layoutSlots(page.layout).map((slot, slotIndex) => (
                      <label className="field" key={`${page.id}-${slotIndex}`}>
                        <span className="field__label">{SLOT_LABELS[page.layout]?.[slotIndex] ?? `Slot ${slotIndex + 1}`}</span>
                        <select
                          className="select"
                          value={page.modules[slotIndex] ?? ''}
                          onChange={(event) => {
                            const modules = [...page.modules];
                            modules[slotIndex] = event.target.value ? event.target.value as KioskModuleId : null;
                            updatePage(page.id, { modules });
                          }}
                        >
                          <option value="">Empty</option>
                          {modulesForSlot(slot).map((module) => (
                            <option key={module.id} value={module.id}>{module.label}</option>
                          ))}
                        </select>
                      </label>
                    ))}
                  </div>
                  <p className="muted studio-manager__hint">
                    Only modules that fit this layout&apos;s slot are offered. Changing layout keeps compatible modules and
                    clears the rest.
                  </p>

                  <div className="studio-toggles">
                    <label className="chip">
                      <input
                        type="radio"
                        name={`studio-home-${profileTargetId ?? editingDisplay ?? 'default'}`}
                        checked={isHome}
                        onChange={() => setHome(page)}
                      />
                      Home page
                    </label>
                    <label className="chip">
                      <input
                        type="checkbox"
                        checked={page.manualOnly}
                        disabled={isHome}
                        onChange={(event) => updatePage(page.id, { manualOnly: event.target.checked })}
                      />
                      Manual only
                    </label>
                    <label className="chip">
                      <input
                        type="checkbox"
                        checked={page.requiresUnlock}
                        disabled={isHome}
                        onChange={(event) => updatePage(page.id, { requiresUnlock: event.target.checked })}
                      />
                      Financial — skip while locked
                    </label>
                    <label className="chip">
                      <input
                        type="checkbox"
                        checked={page.skipWhenEmpty}
                        onChange={(event) => updatePage(page.id, { skipWhenEmpty: event.target.checked })}
                      />
                      Skip when empty
                    </label>
                  </div>

                  <label className="field">
                    <span className="field__label">Requires access</span>
                    <select
                      className="select"
                      value={page.requiredAccess}
                      disabled={isHome}
                      onChange={(event) => updatePage(page.id, { requiredAccess: event.target.value as KioskPageAccess })}
                    >
                      {ACCESS_OPTIONS.map((option) => (
                        <option key={option.id} value={option.id}>{option.label}</option>
                      ))}
                    </select>
                    <small className="field__hint">
                      Applied to the signed-in profile before the page can rotate or open. Room names never grant access.
                    </small>
                  </label>

                  <div className="studio-schedule">
                    <div className="studio-schedule__head">
                      <strong>Schedule</strong>
                      <label className="chip">
                        <input
                          type="checkbox"
                          checked={Boolean(page.schedule)}
                          onChange={(event) => updatePage(page.id, {
                            schedule: event.target.checked ? { days: [], start: null, end: null } : null,
                          })}
                        />
                        Only show in a window
                      </label>
                    </div>
                    {page.schedule ? (
                      <>
                        <div className="chip-row">
                          {DAY_LABELS.map((day, dayIndex) => {
                            const days = page.schedule?.days ?? [];
                            const checked = days.length === 0 || days.includes(dayIndex);
                            return (
                              <label className="chip" key={day}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(event) => {
                                    const base = days.length === 0 ? [0, 1, 2, 3, 4, 5, 6] : [...days];
                                    const nextDays = event.target.checked
                                      ? [...new Set([...base, dayIndex])].sort()
                                      : base.filter((value) => value !== dayIndex);
                                    updatePage(page.id, {
                                      schedule: { days: nextDays.length === 7 ? [] : nextDays, start: page.schedule?.start ?? null, end: page.schedule?.end ?? null },
                                    });
                                  }}
                                />
                                {day}
                              </label>
                            );
                          })}
                        </div>
                        <div className="form-grid">
                          <label className="field">
                            <span className="field__label">From</span>
                            <input
                              className="input"
                              type="time"
                              value={page.schedule.start ?? ''}
                              onChange={(event) => updatePage(page.id, {
                                schedule: {
                                  days: page.schedule?.days ?? [],
                                  start: event.target.value || null,
                                  end: page.schedule?.end ?? null,
                                },
                              })}
                            />
                          </label>
                          <label className="field">
                            <span className="field__label">Until</span>
                            <input
                              className="input"
                              type="time"
                              value={page.schedule.end ?? ''}
                              onChange={(event) => updatePage(page.id, {
                                schedule: {
                                  days: page.schedule?.days ?? [],
                                  start: page.schedule?.start ?? null,
                                  end: event.target.value || null,
                                },
                              })}
                            />
                          </label>
                        </div>
                        <small className="field__hint">
                          Leave the times empty for all day. A window such as 22:00 – 06:00 crosses midnight. The household
                          timezone applies.
                        </small>
                      </>
                    ) : null}
                  </div>

                  <div className="studio-page__footer">
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => setPreview({ pageId: page.id, size: 0 })}
                      title="Preview this page"
                      data-focusable
                    >
                      <Icon name="calendar" size={14} /> Preview this page
                    </button>
                    <small className="muted">
                      Save first to preview saved settings. The preview opens the saved page at the selected target size
                      without changing the live playlist.
                    </small>
                  </div>
                </div>
              ) : null}
            </article>
          );
        })}
      </div>

      <div className="studio-add">
        <label className="field">
          <span className="field__label">Add a page</span>
          <select className="select" value={adding} onChange={(event) => setAdding(event.target.value as KioskPresetId)}>
            {NEW_PAGE_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>{preset.label}</option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn--sm" onClick={addPage} data-focusable>
          <Icon name="plus" size={14} /> Add page
        </button>
        <div className="spacer" />
        <button type="button" className="btn btn--sm" onClick={reset} data-focusable>
          <Icon name="refresh" size={14} /> Restore suggested pages
        </button>
      </div>

      {error ? (
        <div className="banner banner--error" role="alert">
          <Icon name="alert" size={15} /> <span>{error}</span>
        </div>
      ) : null}

      <div className="studio-save">
        <small className="muted">
          {profileTargetId
            ? `Changes apply to ${activeProfileName} after saving. The household pages and the other profiles are kept.`
            : 'Changes apply to every display after saving. Display protection, dimming, pixel shift and appearance are kept.'}
        </small>
        <div className="spacer" />
        <button
          type="button"
          className="btn btn--sm"
          disabled={!dirty || saving}
          onClick={() => {
            const reset = discardStudioDraft(studio, selection.displayId);
            setDraft(ensureProfileSet(reset.studio, ownProfileId, profiles));
            setDirty(false);
            setEditing(null);
            setEditingDisplay(reset.editingDisplay);
            setEditingProfile(null);
          }}
          data-focusable
        >
          Discard
        </button>
        <button
          type="button"
          className="btn btn--sm btn--primary"
          disabled={!dirty || saving || Boolean(error)}
          onClick={() => void save()}
          data-focusable
        >
          <Icon name="check" size={14} /> {saving ? 'Saving…' : 'Save pages'}
        </button>
      </div>

      {preview ? (
        <div className="modal-backdrop" role="presentation" onClick={() => setPreview(null)}>
          <div
            className="modal studio-preview"
            role="dialog"
            aria-modal="true"
            aria-labelledby="studio-preview-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="studio-preview__head">
              <div>
                <h2 id="studio-preview-title">Page preview</h2>
                <p className="muted">
                  {pages.find((page) => page.id === preview.pageId)?.name ?? 'Page'}
                  {activeDisplay
                    ? ` · ${activeDisplay.name}`
                    : profileTargetId
                      ? ` · ${activeProfileName}`
                      : ' · Household default'}
                </p>
              </div>
              <label className="field">
                <span className="field__label">Target</span>
                <select
                  className="select"
                  value={preview.size}
                  onChange={(event) => setPreview({ ...preview, size: Number(event.target.value) })}
                >
                  {KIOSK_PREVIEW_TARGETS.map((size, index) => (
                    <option key={size.label} value={index}>{size.label}</option>
                  ))}
                </select>
              </label>
              <button type="button" className="btn btn--sm" onClick={() => setPreview(null)} aria-label="Close preview" data-focusable>
                <Icon name="x" size={15} /> Close
              </button>
            </div>
            <div
              ref={previewStageRef}
              className="studio-preview__stage"
              style={{
                aspectRatio: previewTarget.ratio,
                '--preview-ratio': previewTarget.value,
              } as React.CSSProperties}
            >
              <iframe
                title="Kiosk page preview"
                src={previewUrl(preview.pageId, selection.displayId, profileTargetId)}
                style={previewFrame(previewTarget, previewScale)}
              />
            </div>
            <p className="muted studio-preview__note">
              Saved settings are shown. Draft edits need to be saved before they appear here.
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
