import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type {
  KioskCalendarView,
  KioskLayoutId,
  KioskModuleId,
  KioskPage,
  KioskPageAccess,
  KioskPresetId,
  KioskStudio,
} from '../../../shared/kiosk-studio.js';
import {
  HOUSEHOLD_DEFAULT_DISPLAY,
  KIOSK_DWELL_OPTIONS,
  KIOSK_LAYOUTS,
  KIOSK_MODULES,
  KIOSK_PRESETS,
  KIOSK_TEXT_PRESETS,
  KIOSK_TEXT_SCALE_MAX,
  KIOSK_TEXT_SCALE_MIN,
  KIOSK_TEXT_SCALE_OPTIONS,
  KIOSK_TEXT_SCALE_STEP,
  calendarViewForPage,
  formatDuration,
  kioskPageTextStyle,
  kioskStudioSchema,
  kioskTextScaleLabel,
  layoutSlots,
  moduleDefinition,
  moduleFits,
  modulesForSlot,
  newProfilePageSet,
  nominalRotationSeconds,
  normalizeKioskTextScale,
  pageDisplaySelection,
  presetPage,
  pruneDisplayVisibility,
  suggestedProfilePages,
  togglePageDisplayVisibility,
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
  type KioskPreviewText,
} from '../../../shared/kiosk-studio-editor.js';
import { Icon } from './Icon.js';
import { Toggle } from './ui.js';
import { ApiError } from '../lib/api.js';
import {
  isKioskModuleAvailable,
  type ModuleSettingsLike,
  type ModuleState,
  type ModuleVisibility,
} from '../../../shared/modules.js';

const SLOT_LABELS: Record<string, string[]> = {
  full: ['Full screen'],
  'two-columns': ['Left', 'Right'],
  'four-panels': ['Top left', 'Top right', 'Bottom left', 'Bottom right'],
  'main-sidebar': ['Main', 'Sidebar top', 'Sidebar bottom'],
  'main-bottom': ['Main', 'Bottom left', 'Bottom right'],
  'six-panels': ['Top left', 'Top middle', 'Top right', 'Bottom left', 'Bottom middle', 'Bottom right'],
};

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const MODULE_DRAG_TYPE = 'application/x-fcc-kiosk-module';

type ModuleDragPayload = {
  moduleId: KioskModuleId;
  pageId: string;
  slotIndex: number | null;
};

type ModuleDropTarget = { pageId: string; slotIndex: number | 'remove' };

function isModuleDragPayload(value: unknown): value is ModuleDragPayload {
  if (!value || typeof value !== 'object') return false;
  const payload = value as Partial<ModuleDragPayload>;
  return typeof payload.moduleId === 'string'
    && KIOSK_MODULES.some((module) => module.id === payload.moduleId)
    && typeof payload.pageId === 'string'
    && (payload.slotIndex === null || (typeof payload.slotIndex === 'number' && Number.isInteger(payload.slotIndex) && payload.slotIndex >= 0));
}

const ACCESS_OPTIONS: { id: KioskPageAccess; label: string }[] = [
  { id: 'any', label: 'Any signed-in profile' },
  { id: 'manage_household', label: 'Household managers' },
  { id: 'view_finances', label: 'Profiles that can view finances' },
  { id: 'manage_rewards', label: 'Profiles that manage rewards' },
  { id: 'view_recipes', label: 'Profiles that can view recipes' },
];

const CALENDAR_VIEW_OPTIONS: { id: KioskCalendarView; label: string }[] = [
  { id: 'month', label: 'Month — grid and coming up' },
  { id: 'week', label: 'Week — seven-day planner' },
  { id: 'day', label: 'Day — today only' },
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
  moduleSettings,
  moduleVisibility,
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
  /** Saved household modules, so turned-off modules are not offered in slots. */
  moduleSettings?: { modules?: ModuleState | null; moduleVisibility?: ModuleVisibility | null; rewardsEnabled?: boolean } | null;
  moduleVisibility?: ModuleVisibility | null;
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
  const [drag, setDrag] = useState<ModuleDragPayload | null>(null);
  const [dropTarget, setDropTarget] = useState<ModuleDropTarget | null>(null);
  const dragRef = useRef<ModuleDragPayload | null>(null);
  const pointerDragRef = useRef<{ pointerId: number; startX: number; startY: number; active: boolean } | null>(null);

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
  const moduleSource: ModuleSettingsLike = {
    modules: moduleSettings?.modules ?? undefined,
    moduleVisibility: moduleVisibility ?? moduleSettings?.moduleVisibility ?? undefined,
    rewardsEnabled: moduleSettings?.rewardsEnabled ?? true,
  };
  const moduleTarget = { profileId: profileTargetId, displayId: profileTargetId ? null : selection.displayId };
  const pages = editable.pages;
  const displayScale = normalizeKioskTextScale(editable.textScale ?? draft.textScale, 100);
  const displayStrong = editable.strongText ?? draft.strongText ?? false;
  let unavailableSlotCount = 0;
  for (const page of pages) {
    for (const id of page.modules) {
      if (id && !isKioskModuleAvailable(id, moduleSource, moduleTarget)) unavailableSlotCount += 1;
    }
  }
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

  const setModuleDrag = (payload: ModuleDragPayload | null) => {
    dragRef.current = payload;
    setDrag(payload);
    if (!payload) setDropTarget(null);
  };

  const payloadFromDragEvent = (event: ReactDragEvent): ModuleDragPayload | null => {
    try {
      const raw = event.dataTransfer?.getData(MODULE_DRAG_TYPE);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (isModuleDragPayload(parsed)) return parsed;
      }
      const plain = event.dataTransfer?.getData('text/plain');
      if (plain && dragRef.current?.moduleId === plain) return dragRef.current;
    } catch {
      /* synthetic events may not carry a DataTransfer */
    }
    return dragRef.current;
  };

  const startModuleDrag = (event: ReactDragEvent, payload: ModuleDragPayload) => {
    setModuleDrag(payload);
    if (event.dataTransfer) {
      try {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData(MODULE_DRAG_TYPE, JSON.stringify(payload));
        event.dataTransfer.setData('text/plain', payload.moduleId);
      } catch {
        /* ignore a read-only synthetic DataTransfer */
      }
    }
  };

  const endModuleDrag = () => {
    setModuleDrag(null);
  };

  const moduleAvailable = (moduleId: KioskModuleId) =>
    isKioskModuleAvailable(moduleId, moduleSource, moduleTarget);

  const canDropModule = (payload: ModuleDragPayload, page: KioskPage, target: number | 'remove'): boolean => {
    if (payload.pageId !== page.id) return false;
    const slots = layoutSlots(page.layout);
    if (!slots.length) return false;
    if (target === 'remove') return payload.slotIndex !== null;
    if (target < 0 || target >= slots.length) return false;
    if (payload.slotIndex === target) return false;
    if (!moduleFits(payload.moduleId, slots[target]!)) return false;
    if (payload.slotIndex !== null) {
      if (payload.slotIndex < 0 || payload.slotIndex >= slots.length) return false;
      const targetModule = page.modules[target] ?? null;
      return !targetModule || moduleFits(targetModule, slots[payload.slotIndex]!);
    }
    return moduleAvailable(payload.moduleId);
  };

  const applyModuleDrop = (payload: ModuleDragPayload, page: KioskPage, target: number | 'remove'): boolean => {
    if (!canDropModule(payload, page, target)) return false;
    const slots = layoutSlots(page.layout);
    const modules: (KioskModuleId | null)[] = Array.from(
      { length: slots.length },
      (_, index) => page.modules[index] ?? null,
    );
    const moduleTextScales = slots.map((_, index) => page.moduleTextScales?.[index] ?? null);
    if (target === 'remove') {
      if (payload.slotIndex === null) return false;
      modules[payload.slotIndex] = null;
      moduleTextScales[payload.slotIndex] = null;
    } else if (payload.slotIndex === null) {
      modules[target] = payload.moduleId;
    } else {
      const targetModule = modules[target] ?? null;
      modules[target] = payload.moduleId;
      modules[payload.slotIndex] = targetModule;
      const targetScale = moduleTextScales[target] ?? null;
      moduleTextScales[target] = moduleTextScales[payload.slotIndex] ?? null;
      moduleTextScales[payload.slotIndex] = targetScale;
    }
    updatePage(page.id, { modules, moduleTextScales });
    return true;
  };

  const dropModule = (event: ReactDragEvent, page: KioskPage, target: number | 'remove') => {
    event.preventDefault();
    event.stopPropagation();
    const payload = payloadFromDragEvent(event);
    if (payload) applyModuleDrop(payload, page, target);
    setModuleDrag(null);
  };

  const dragOverModule = (event: ReactDragEvent, page: KioskPage, target: number | 'remove') => {
    const payload = payloadFromDragEvent(event) ?? drag;
    if (!payload || !canDropModule(payload, page, target)) return;
    event.preventDefault();
    if (event.dataTransfer) {
      try {
        event.dataTransfer.dropEffect = 'move';
      } catch {
        /* ignore */
      }
    }
    setDropTarget((current) =>
      current?.pageId === page.id && current.slotIndex === target
        ? current
        : { pageId: page.id, slotIndex: target },
    );
  };

  const removeModuleFromSlot = (page: KioskPage, slotIndex: number) => {
    const slots = layoutSlots(page.layout);
    const modules: (KioskModuleId | null)[] = Array.from(
      { length: slots.length },
      (_, index) => page.modules[index] ?? null,
    );
    const moduleTextScales = slots.map((_, index) => page.moduleTextScales?.[index] ?? null);
    modules[slotIndex] = null;
    moduleTextScales[slotIndex] = null;
    updatePage(page.id, { modules, moduleTextScales });
  };

  const setModuleTextScale = (page: KioskPage, slotIndex: number, value: number | null) => {
    const slots = layoutSlots(page.layout);
    const moduleTextScales = slots.map((_, index) => page.moduleTextScales?.[index] ?? null);
    moduleTextScales[slotIndex] = value;
    updatePage(page.id, { moduleTextScales });
  };

  const addModuleToFirstEmptySlot = (page: KioskPage, moduleId: KioskModuleId) => {
    const slots = layoutSlots(page.layout);
    const slotIndex = slots.findIndex((slot, index) => !(page.modules[index] ?? null) && moduleFits(moduleId, slot));
    if (!moduleAvailable(moduleId) || slotIndex < 0) {
      onNotify('No empty panel fits that module. Drag the tile onto a panel to replace one.', 'error');
      return;
    }
    const modules: (KioskModuleId | null)[] = Array.from(
      { length: slots.length },
      (_, index) => page.modules[index] ?? null,
    );
    modules[slotIndex] = moduleId;
    updatePage(page.id, { modules });
  };

  const pointerDropTarget = (x: number, y: number, pageId: string): number | 'remove' | null => {
    const element = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null;
    const drop = element ? (element.closest('[data-studio-drop]') as HTMLElement | null) : null;
    if (!drop || (drop.dataset.pageId && drop.dataset.pageId !== pageId)) return null;
    if (drop.dataset.studioDrop === 'remove') return 'remove';
    const slotIndex = Number(drop.dataset.studioSlot);
    return Number.isInteger(slotIndex) ? slotIndex : null;
  };

  // Touch screens do not fire HTML5 drag events. A short press-and-move on the
  // grip handle starts the same drop logic for touch and pen pointers.
  const startTouchPointerDrag = (
    event: ReactPointerEvent,
    payload: ModuleDragPayload,
    page: KioskPage,
  ) => {
    if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
    event.preventDefault();
    pointerDragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
    };
    const onMove = (moveEvent: PointerEvent) => {
      const state = pointerDragRef.current;
      if (!state || moveEvent.pointerId !== state.pointerId) return;
      if (!state.active) {
        if (Math.hypot(moveEvent.clientX - state.startX, moveEvent.clientY - state.startY) < 8) return;
        state.active = true;
        setModuleDrag(payload);
      }
      moveEvent.preventDefault();
      const target = pointerDropTarget(moveEvent.clientX, moveEvent.clientY, payload.pageId);
      setDropTarget(target !== null && canDropModule(payload, page, target)
        ? { pageId: page.id, slotIndex: target }
        : null);
    };
    const finish = (upEvent: PointerEvent) => {
      const state = pointerDragRef.current;
      if (!state || upEvent.pointerId !== state.pointerId) return;
      pointerDragRef.current = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      if (state.active) {
        const target = pointerDropTarget(upEvent.clientX, upEvent.clientY, payload.pageId);
        if (target !== null) applyModuleDrop(payload, page, target);
        setModuleDrag(null);
      }
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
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
    const moduleTextScales = slots.map((_, index) =>
      modules[index] ? page.moduleTextScales?.[index] ?? null : null);
    updatePage(page.id, { layout, modules, moduleTextScales });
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
          options: {},
          visibleOnDisplays: [],
          dwellSeconds: 30,
          transition: null,
          requiresUnlock: false,
          manualOnly: false,
          requiredAccess: 'any',
          skipWhenEmpty: false,
          schedule: null,
          textScale: null,
          strongText: null,
          moduleTextScales: [],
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
      pruneDisplayVisibility(next);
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
      if (!profileTargetId) {
        next.textScale = 100;
        next.strongText = false;
      }
    });
    setEditing(null);
  };

  const resetDisplayTextDefaults = () => {
    updateProfile((next) => {
      next.textScale = 100;
      next.strongText = false;
      for (const page of next.pages) {
        page.textScale = null;
        page.strongText = null;
        page.moduleTextScales = layoutSlots(page.layout).map(() => null);
      }
    });
  };

  const resetPageTextDefaults = (page: KioskPage) => {
    updatePage(page.id, {
      textScale: null,
      strongText: null,
      moduleTextScales: layoutSlots(page.layout).map(() => null),
    });
  };

  // Preview applies draft text settings live, without waiting for Save.
  const previewPage = preview ? pages.find((page) => page.id === preview.pageId) ?? null : null;
  const previewText: KioskPreviewText | null = preview && previewPage
    ? kioskPageTextStyle({ textScale: displayScale, strongText: displayStrong }, previewPage)
    : null;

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

  // "Launch kiosk" shows the saved result on this screen without turning an
  // ordinary browser into a TV display (no ?tv=1 and no saved TV mode).
  const launch = () => {
    const url = new URL('/', window.location.origin);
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

      {profileTargetId ? (
        <p className="muted studio-manager__intro">
          Text scaling follows the display this profile signs in to. Edit a display or the family overview to change its
          default text scale.
        </p>
      ) : (
        <section className="studio-text-scale" aria-label="Display text scaling">
          <div className="section-title">Text scaling</div>
          <p className="muted studio-manager__intro">
            Default text size for {activeDisplay ? activeDisplay.name : 'the family overview'}. Choose 75–200% in 5% steps,
            or pick a preset. Slides and panels can inherit this or set their own scale. This display keeps its own setting.
          </p>
          <div className="studio-text-scale__presets" role="group" aria-label="Text scale presets">
            {KIOSK_TEXT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`btn btn--sm${displayScale === preset.scale ? ' btn--primary' : ''}`}
                aria-pressed={displayScale === preset.scale}
                onClick={() => updateProfile((current) => { current.textScale = preset.scale; })}
                data-focusable
              >
                {preset.name} · {preset.scale}%
              </button>
            ))}
          </div>
          <div className="studio-text-scale__controls">
            <label className="field studio-text-scale__slider">
              <span className="field__label">Display text scale</span>
              <div className="studio-text-scale__range">
                <input
                  type="range"
                  min={KIOSK_TEXT_SCALE_MIN}
                  max={KIOSK_TEXT_SCALE_MAX}
                  step={KIOSK_TEXT_SCALE_STEP}
                  value={displayScale}
                  onInput={(event) => {
                    const value = normalizeKioskTextScale(Number(event.currentTarget.value));
                    updateProfile((current) => {
                      current.textScale = value;
                    });
                  }}
                  aria-label="Display text scale"
                />
                <span className="studio-text-scale__value">{kioskTextScaleLabel(displayScale)}</span>
              </div>
            </label>
            <div className="studio-text-scale__weight">
              <Toggle
                checked={displayStrong}
                onChange={(next) => updateProfile((current) => { current.strongText = next; })}
                label="Increase font weight for this display"
              />
              <span>
                <strong>Heavier text</strong>
                <small>Optional weight boost for this display.</small>
              </span>
            </div>
            <button type="button" className="btn btn--sm" onClick={resetDisplayTextDefaults} data-focusable>
              Restore defaults
            </button>
          </div>
        </section>
      )}

      <div className="section-title">Pages</div>
      <p className="muted studio-manager__intro">
        Enabled pages rotate in this order. A manual-only page stays reachable from the pager but is skipped by automatic
        rotation. Use the arrows to reorder; Home is the fallback when nothing else is eligible and its own schedule allows.
      </p>
      {unavailableSlotCount > 0 ? (
        <div className="banner banner--warn" role="status">
          <Icon name="alert" size={15} />
          <span>
            Some slots use modules that are turned off or hidden for this target. They stay saved in the page and work
            again when the module is available.
          </span>
        </div>
      ) : null}

      <div className="studio-pages">
        {pages.map((page, index) => {
          const expanded = editing === page.id;
          const isHome = page.id === editable.homePageId;
          const selectedModules = page.modules
            .filter((id): id is KioskModuleId => Boolean(id))
            .map((id) => moduleDefinition(id));
          const displayIds = draft.displays.map((display) => display.id);
          const visible = page.visibleOnDisplays ?? [];
          const selectedDisplays = pageDisplaySelection(visible, displayIds);
          const shownOn = (id: string) => selectedDisplays.includes(id);
          const toggleDisplay = (id: string, checked: boolean) => updatePage(page.id, {
            visibleOnDisplays: togglePageDisplayVisibility(visible, displayIds, id, checked),
          });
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
                    <label className="field">
                      <span className="field__label">Slide text scale</span>
                      <select
                        className="select"
                        value={page.textScale ?? ''}
                        onChange={(event) => updatePage(page.id, {
                          textScale: event.target.value === '' ? null : normalizeKioskTextScale(Number(event.target.value)),
                        })}
                        aria-label={`Text scale for ${page.name}`}
                      >
                        <option value="">Inherit display ({kioskTextScaleLabel(displayScale)})</option>
                        {KIOSK_TEXT_SCALE_OPTIONS.map((scale) => (
                          <option key={scale} value={scale}>{kioskTextScaleLabel(scale)}</option>
                        ))}
                      </select>
                      <small className="field__hint">Inherit the display default or override only this slide.</small>
                    </label>
                    <label className="field">
                      <span className="field__label">Slide font weight</span>
                      <select
                        className="select"
                        value={page.strongText === null || page.strongText === undefined ? '' : page.strongText ? 'strong' : 'normal'}
                        onChange={(event) => updatePage(page.id, {
                          strongText: event.target.value === '' ? null : event.target.value === 'strong',
                        })}
                        aria-label={`Font weight for ${page.name}`}
                      >
                        <option value="">Inherit display ({displayStrong ? 'heavier' : 'normal'})</option>
                        <option value="normal">Normal</option>
                        <option value="strong">Heavier</option>
                      </select>
                    </label>
                  </div>
                  <div className="studio-page__footer">
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => resetPageTextDefaults(page)}
                      data-focusable
                    >
                      Use display defaults
                    </button>
                    <span className="muted studio-manager__hint">Clears this slide’s scale, weight and panel overrides.</span>
                  </div>

                  <div className="studio-dnd">
                    <div className="studio-dnd__head">
                      <div>
                        <div className="studio-dnd__title">Arrange panels and columns</div>
                        <div className="muted studio-manager__hint">
                          Drag a module tile from one panel or column to another to rearrange them. Drag a tile from the
                          list below onto a panel to add it, or drop a placed tile on Remove to take it off the page. The
                          menus remain for keyboard and touch.
                        </div>
                      </div>
                    </div>
                    <div
                      className={`studio-slots studio-board studio-board--${page.layout}`}
                      role="group"
                      aria-label={`${page.name} panels and columns`}
                    >
                      {layoutSlots(page.layout).map((slot, slotIndex) => {
                        const slotLabel = SLOT_LABELS[page.layout]?.[slotIndex] ?? `Slot ${slotIndex + 1}`;
                        const moduleId = page.modules[slotIndex] ?? null;
                        const module = moduleId ? moduleDefinition(moduleId) : null;
                        const available = !module || isKioskModuleAvailable(module.id, moduleSource, moduleTarget);
                        const isDragging = drag?.pageId === page.id && drag.slotIndex === slotIndex;
                        const isOver = dropTarget?.pageId === page.id && dropTarget.slotIndex === slotIndex;
                        return (
                          <div
                            key={`${page.id}-${slotIndex}`}
                            role="group"
                            aria-label={`${slotLabel} panel${module ? `: ${module.label}` : ': empty'}`}
                            className={`studio-slot-tile studio-slot-tile--${slot}${module ? ' has-module' : ''}${module && !available ? ' is-unavailable' : ''}${isDragging ? ' is-dragging' : ''}${isOver ? ' is-over' : ''}`}
                            data-studio-drop="slot"
                            data-studio-slot={slotIndex}
                            data-page-id={page.id}
                            onDragOver={(event) => dragOverModule(event, page, slotIndex)}
                            onDrop={(event) => dropModule(event, page, slotIndex)}
                          >
                            <div className="studio-slot-tile__head">
                              <span className="studio-slot-tile__label">{slotLabel}</span>
                              {module ? (
                                <button
                                  type="button"
                                  className="studio-icon-btn studio-slot-tile__remove"
                                  onClick={() => removeModuleFromSlot(page, slotIndex)}
                                  aria-label={`Remove ${module.label} from ${slotLabel}`}
                                  title="Remove from page"
                                  data-focusable
                                >
                                  <Icon name="x" size={13} />
                                </button>
                              ) : null}
                            </div>
                            {module ? (
                              <div
                                className="studio-slot-tile__module"
                                draggable
                                data-module-id={module.id}
                                data-studio-drag="slot"
                                onDragStart={(event) => {
                                  event.stopPropagation();
                                  startModuleDrag(event, { moduleId: module.id, pageId: page.id, slotIndex });
                                }}
                                onDragEnd={endModuleDrag}
                              >
                                <span
                                  className="studio-drag-handle"
                                  aria-hidden="true"
                                  title="Drag to move"
                                  onPointerDown={(event) =>
                                    startTouchPointerDrag(event, { moduleId: module.id, pageId: page.id, slotIndex }, page)
                                  }
                                >⋮⋮</span>
                                <Icon name={module.icon as ComponentProps<typeof Icon>['name']} size={18} />
                                <div className="studio-slot-tile__text">
                                  <strong>{module.label}</strong>
                                  <small>{module.description}</small>
                                </div>
                              </div>
                            ) : (
                              <div className="studio-slot-tile__empty">Drop a module here</div>
                            )}
                            <label className="studio-slot-tile__pick">
                              <span className="visually-hidden">{`Module in ${slotLabel}`}</span>
                              <select
                                className="select studio-slot-tile__select"
                                aria-label={`Module in ${slotLabel}`}
                                value={moduleId ?? ''}
                                onChange={(event) => {
                                  const modules: (KioskModuleId | null)[] = Array.from(
                                    { length: layoutSlots(page.layout).length },
                                    (_, index) => page.modules[index] ?? null,
                                  );
                                  const moduleTextScales = layoutSlots(page.layout).map((_, index) =>
                                    page.moduleTextScales?.[index] ?? null);
                                  modules[slotIndex] = event.target.value ? event.target.value as KioskModuleId : null;
                                  if (!modules[slotIndex]) moduleTextScales[slotIndex] = null;
                                  updatePage(page.id, { modules, moduleTextScales });
                                }}
                              >
                                <option value="">Empty</option>
                                {modulesForSlot(slot).map((candidate) => {
                                  const candidateAvailable = isKioskModuleAvailable(candidate.id, moduleSource, moduleTarget);
                                  const selected = page.modules[slotIndex] === candidate.id;
                                  if (!candidateAvailable && !selected) return null;
                                  return (
                                    <option key={candidate.id} value={candidate.id} disabled={!candidateAvailable}>
                                      {candidate.label}{candidateAvailable ? '' : ' — turned off or hidden'}
                                    </option>
                                  );
                                })}
                              </select>
                            </label>
                            {module ? (
                              <label className="studio-slot-tile__pick">
                                <span className="visually-hidden">{`Text scale for ${module.label} in ${slotLabel}`}</span>
                                <select
                                  className="select studio-slot-tile__select studio-slot-tile__scale"
                                  aria-label={`Text scale for ${module.label} in ${slotLabel}`}
                                  value={page.moduleTextScales?.[slotIndex] ?? ''}
                                  onChange={(event) => setModuleTextScale(
                                    page,
                                    slotIndex,
                                    event.target.value === '' ? null : normalizeKioskTextScale(Number(event.target.value)),
                                  )}
                                >
                                  <option value="">{`Inherit slide (${normalizeKioskTextScale(page.textScale ?? displayScale)}%)`}</option>
                                  {KIOSK_TEXT_SCALE_OPTIONS.map((scale) => (
                                    <option key={scale} value={scale}>{kioskTextScaleLabel(scale)}</option>
                                  ))}
                                </select>
                              </label>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                    <div
                      className={`studio-remove-zone${drag && drag.slotIndex !== null ? ' is-active' : ''}${dropTarget?.pageId === page.id && dropTarget.slotIndex === 'remove' ? ' is-over' : ''}`}
                      data-studio-drop="remove"
                      data-page-id={page.id}
                      onDragOver={(event) => dragOverModule(event, page, 'remove')}
                      onDrop={(event) => dropModule(event, page, 'remove')}
                    >
                      <Icon name="trash" size={14} />
                      <span>
                        {drag && drag.slotIndex !== null
                          ? 'Drop here to remove the module from this page'
                          : 'Drag a placed module tile here to remove it from this page'}
                      </span>
                    </div>
                    <div className="studio-palette" role="group" aria-label="Module tiles">
                      {KIOSK_MODULES.filter((module) =>
                        layoutSlots(page.layout).some((slot) => moduleFits(module.id, slot)),
                      ).map((module) => {
                        const available = isKioskModuleAvailable(module.id, moduleSource, moduleTarget);
                        const canAdd = available && layoutSlots(page.layout).some(
                          (slot, slotIndex) => !(page.modules[slotIndex] ?? null) && moduleFits(module.id, slot),
                        );
                        return (
                          <div
                            key={module.id}
                            className={`studio-palette-tile${available ? '' : ' is-disabled'}`}
                            draggable={available}
                            data-module-id={module.id}
                            data-studio-palette="module"
                            onDragStart={(event) => {
                              if (!available) {
                                event.preventDefault();
                                return;
                              }
                              startModuleDrag(event, { moduleId: module.id, pageId: page.id, slotIndex: null });
                            }}
                            onDragEnd={endModuleDrag}
                          >
                            <span
                              className="studio-drag-handle"
                              aria-hidden="true"
                              title={available ? 'Drag onto a panel to add' : 'Turned off or hidden'}
                              onPointerDown={(event) => {
                                if (!available) return;
                                startTouchPointerDrag(event, { moduleId: module.id, pageId: page.id, slotIndex: null }, page);
                              }}
                            >⋮⋮</span>
                            <Icon name={module.icon as ComponentProps<typeof Icon>['name']} size={16} />
                            <div className="studio-palette-tile__text">
                              <strong>{module.label}</strong>
                              <small>{available ? module.description : 'Turned off or hidden for this target'}</small>
                            </div>
                            <button
                              type="button"
                              className="btn btn--sm studio-palette-tile__add"
                              disabled={!canAdd}
                              onClick={() => addModuleToFirstEmptySlot(page, module.id)}
                              aria-label={`Add ${module.label} to ${page.name}`}
                              title={canAdd ? `Add ${module.label} to the first empty panel` : 'No empty panel fits this module. Drag the tile onto a panel to replace one.'}
                              data-focusable
                            >
                              <Icon name="plus" size={13} /> Add
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  <p className="muted studio-manager__hint">
                    Only modules that fit this layout are offered. Changing layout keeps compatible modules and
                    clears the rest. Drag a tile onto a panel to replace its module, or drop it on Remove to take it off
                    the page.
                  </p>
                  {selectedModules.length ? (
                    <div className="studio-module-policy" aria-label="Module access and actions">
                      {selectedModules.map((module) => (
                        <span key={module.id} className="studio-module-policy__item">
                          <strong>{module.label}</strong>
                          {' · '}{ACCESS_OPTIONS.find((option) => option.id === module.access)?.label ?? module.access}
                          {' · '}{module.interaction === 'actions' ? 'Remote/touch actions' : 'Read-only'}
                        </span>
                      ))}
                    </div>
                  ) : null}
                  {selectedModules.some((module) => module.access !== 'any' && page.requiredAccess !== module.access) ? (
                    <p className="muted studio-manager__hint">
                      Some modules need a permission. Recipe details or other restricted content stay hidden from profiles
                      without it, even when the page requires only any signed-in profile.
                    </p>
                  ) : null}
                  {page.modules.includes('calendar') ? (
                    <label className="field">
                      <span className="field__label">Calendar view</span>
                      <select
                        className="select"
                        value={calendarViewForPage(page)}
                        onChange={(event) => updatePage(page.id, {
                          options: { ...(page.options ?? {}), calendar: { view: event.target.value as KioskCalendarView } },
                        })}
                      >
                        {CALENDAR_VIEW_OPTIONS.map((option) => (
                          <option key={option.id} value={option.id}>{option.label}</option>
                        ))}
                      </select>
                      <small className="field__hint">Applies to the Full calendar module on this page.</small>
                    </label>
                  ) : null}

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

                  <div className="studio-display-visibility">
                    <span className="field__label">Visible on displays</span>
                    {isHome ? (
                      <small className="field__hint">Home is always shown on every display.</small>
                    ) : displayIds.length ? (
                      <div className="studio-toggles">
                        <label className="chip">
                          <input
                            type="checkbox"
                            checked={shownOn(HOUSEHOLD_DEFAULT_DISPLAY)}
                            disabled={shownOn(HOUSEHOLD_DEFAULT_DISPLAY) && selectedDisplays.length <= 1}
                            onChange={(event) => toggleDisplay(HOUSEHOLD_DEFAULT_DISPLAY, event.target.checked)}
                          />
                          Household default
                        </label>
                        {draft.displays.map((display) => (
                          <label className="chip" key={display.id}>
                            <input
                              type="checkbox"
                              checked={shownOn(display.id)}
                              disabled={shownOn(display.id) && selectedDisplays.length <= 1}
                              onChange={(event) => toggleDisplay(display.id, event.target.checked)}
                            />
                            {display.name}
                          </label>
                        ))}
                      </div>
                    ) : (
                      <small className="field__hint">
                        Add a named display above to limit this page to chosen screens. No limit means every display shows it.
                      </small>
                    )}
                    {!isHome && displayIds.length ? (
                      <small className="field__hint">
                        All checked means every screen, including the household default. Uncheck a screen to hide this page
                        there; at least one screen must stay checked (use Enabled to hide it everywhere).
                      </small>
                    ) : null}
                  </div>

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

      {preview ? createPortal(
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
                src={previewUrl(preview.pageId, selection.displayId, profileTargetId, previewText)}
                style={previewFrame(previewTarget, previewScale)}
              />
            </div>
            <p className="muted studio-preview__note">
              Text scale and font weight update this preview live. Save pages to keep the draft and show other edits.
            </p>
          </div>
        </div>,
        document.body,
      ) : null}
    </div>
  );
}
