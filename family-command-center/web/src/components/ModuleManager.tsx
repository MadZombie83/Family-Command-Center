import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import {
  activeDependents,
  defaultModuleState,
  defaultModuleVisibility,
  disableWithDependents,
  enableWithDependencies,
  isModuleId,
  moduleDefinition,
  moveModule,
  normalizeModuleState,
  normalizeModuleVisibility,
  setModuleHidden,
  type ModuleDefinition,
  type ModuleId,
  type ModuleState,
  type ModuleVisibility,
} from '../../../shared/modules.js';
import { Icon } from './Icon.js';
import { Modal } from './ui.js';

type SectionId = 'active' | 'inactive';
type TileScope = 'household' | `profile:${string}` | `display:${string}`;

export interface ModuleProfileOption {
  id: string;
  name: string;
}

export interface ModuleDisplayOption {
  id: string;
  name: string;
}

export interface ModuleManagerProps {
  /** Saved household module state. */
  modules?: ModuleState | null;
  /** Saved separate profile/display visibility. */
  visibility?: ModuleVisibility | null;
  profiles?: ModuleProfileOption[];
  displays?: ModuleDisplayOption[];
  onSave?: (next: { modules: ModuleState; visibility: ModuleVisibility }) => Promise<void> | void;
  onNotify?: (message: string, tone: 'success' | 'error' | 'info') => void;
  variant?: 'settings' | 'setup';
  /** Setup variant: the module state currently chosen in the wizard. */
  value?: ModuleState | null;
  onChange?: (modules: ModuleState) => void;
}

interface Snapshot {
  modules: ModuleState;
  visibility: ModuleVisibility;
}

interface PendingDisable {
  id: ModuleId;
  dependents: ModuleDefinition[];
  index: number;
}

const ANIMATION_KEY = 'fcc.modules.animate';

function readAnimationPreference(): boolean {
  try {
    const stored = localStorage.getItem(ANIMATION_KEY);
    if (stored !== null) return stored === '1';
  } catch {
    /* localStorage can be blocked in private mode */
  }
  return !(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

function sameState(a: Snapshot, b: Snapshot): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

function ModuleGlyph({ module }: { module: ModuleDefinition }) {
  if (module.logo) {
    return <img className="module-tile__logo" src={module.logo} alt="" draggable={false} />;
  }
  return <Icon name={module.icon} size={30} strokeWidth={1.55} />;
}

/**
 * The tile-based Module organizer. It is shared by Settings and the first-run
 * setup wizard so both places use the same registry, dependency warnings,
 * drag-and-drop rules, move controls and responsive tile grid.
 */
export function ModuleManager({
  modules,
  visibility,
  profiles = [],
  displays = [],
  onSave,
  onNotify,
  variant = 'settings',
  value,
  onChange,
}: ModuleManagerProps) {
  const setup = variant === 'setup';
  const initialModules = useMemo(
    () => normalizeModuleState(setup ? value : modules),
    // Only the initial mount should seed the draft.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const initialVisibility = useMemo(
    () => (setup ? defaultModuleVisibility() : normalizeModuleVisibility(visibility)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [draftModules, setDraftModules] = useState<ModuleState>(initialModules);
  const [draftVisibility, setDraftVisibility] = useState<ModuleVisibility>(initialVisibility);
  const [savedModules, setSavedModules] = useState<ModuleState>(initialModules);
  const [savedVisibility, setSavedVisibility] = useState<ModuleVisibility>(initialVisibility);
  const [dirty, setDirty] = useState(false);
  const [past, setPast] = useState<Snapshot[]>([]);
  const [saving, setSaving] = useState(false);
  const [target, setTarget] = useState<TileScope>('household');
  const [pendingDisable, setPendingDisable] = useState<PendingDisable | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [animate, setAnimate] = useState(readAnimationPreference);
  const [dragged, setDragged] = useState<{ id: ModuleId; section: SectionId } | null>(null);
  const [dragOver, setDragOver] = useState<{ section: SectionId; id?: ModuleId } | null>(null);

  const lastSavedPropSig = useRef(
    JSON.stringify({
      modules: initialModules,
      visibility: initialVisibility,
    }),
  );
  const lastSetupPropSig = useRef(JSON.stringify(initialModules));
  const lastEmitted = useRef('');
  const tileRefs = useRef(new Map<ModuleId, HTMLElement>());
  const previousRects = useRef(new Map<ModuleId, DOMRect>());

  // Settings: adopt a new saved snapshot when another screen saves, unless the
  // person is in the middle of an edit. Setup: adopt a parent snapshot when
  // the wizard restores a previous answer through Cancel/Back.
  const settingsPropSig = setup
    ? null
    : JSON.stringify({
        modules: normalizeModuleState(modules),
        visibility: normalizeModuleVisibility(visibility),
      });
  const setupPropSig = setup ? JSON.stringify(normalizeModuleState(value)) : null;
  const propSig = setup ? setupPropSig : settingsPropSig;

  useEffect(() => {
    if (setup) {
      if (!setupPropSig || setupPropSig === lastEmitted.current) {
        if (setupPropSig) lastSetupPropSig.current = setupPropSig;
        return;
      }
      if (setupPropSig === lastSetupPropSig.current) return;
      lastSetupPropSig.current = setupPropSig;
      setDraftModules(normalizeModuleState(value));
      setPast([]);
      setAnnouncement('');
      return;
    }
    if (!settingsPropSig || settingsPropSig === lastSavedPropSig.current) return;
    lastSavedPropSig.current = settingsPropSig;
    const nextModules = normalizeModuleState(modules);
    const nextVisibility = normalizeModuleVisibility(visibility);
    setSavedModules(nextModules);
    setSavedVisibility(nextVisibility);
    if (!dirty) {
      setDraftModules(nextModules);
      setDraftVisibility(nextVisibility);
      setPast([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [propSig, dirty, setup]);

  const currentSnapshot = useMemo<Snapshot>(
    () => ({ modules: draftModules, visibility: draftVisibility }),
    [draftModules, draftVisibility],
  );
  const savedSnapshot = useMemo<Snapshot>(
    () => ({ modules: savedModules, visibility: savedVisibility }),
    [savedModules, savedVisibility],
  );

  const updateDirty = (snapshot: Snapshot) => {
    if (setup) return false;
    return !sameState(snapshot, savedSnapshot);
  };

  const applyChange = (nextModules: ModuleState, nextVisibility: ModuleVisibility, message: string) => {
    if (saving) return;
    setPast((stack) => [...stack.slice(-49), currentSnapshot]);
    setDraftModules(nextModules);
    setDraftVisibility(nextVisibility);
    if (setup) {
      lastEmitted.current = JSON.stringify(nextModules);
      // The wizard's own Back button cancels an edit; this keeps its value in step.
      setAnnouncement(message);
      onChange?.(nextModules);
    } else {
      setDirty(updateDirty({ modules: nextModules, visibility: nextVisibility }));
      setAnnouncement(message);
    }
  };

  const undo = () => {
    if (!past.length || saving) return;
    const previous = past[past.length - 1];
    setPast((stack) => stack.slice(0, -1));
    setDraftModules(previous.modules);
    setDraftVisibility(previous.visibility);
    if (setup) {
      lastEmitted.current = JSON.stringify(previous.modules);
      onChange?.(previous.modules);
    } else {
      setDirty(!sameState(previous, savedSnapshot));
    }
    setAnnouncement('Last module change undone.');
  };

  const cancel = () => {
    if (setup || saving) return;
    setDraftModules(savedModules);
    setDraftVisibility(savedVisibility);
    setPast([]);
    setDirty(false);
    setPendingDisable(null);
    setDragOver(null);
    setDragged(null);
    setAnnouncement('Changes cancelled.');
  };

  const restoreDefaults = () => {
    if (saving) return;
    // Restore Defaults is scoped to the view being edited: the household view
    // restores module activation and order, while a profile or display view
    // restores only that target's visibility.
    if (!setup && target !== 'household') {
      const profileTarget = target.startsWith('profile:');
      const targetId = target.slice(profileTarget ? 'profile:'.length : 'display:'.length);
      const name = profileTarget
        ? profiles.find((profile) => profile.id === targetId)?.name ?? 'this profile'
        : displays.find((display) => display.id === targetId)?.name ?? 'this display';
      const nextVisibility: ModuleVisibility = {
        version: 1,
        profiles: { ...draftVisibility.profiles },
        displays: { ...draftVisibility.displays },
      };
      if (profileTarget) delete nextVisibility.profiles[targetId];
      else delete nextVisibility.displays[targetId];
      applyChange(
        draftModules,
        normalizeModuleVisibility(nextVisibility),
        `Default visibility restored for ${name}.`,
      );
      return;
    }
    applyChange(defaultModuleState(), draftVisibility, 'Default modules restored. Save to keep them.');
  };

  const save = async () => {
    if (setup || !onSave || saving) return;
    setSaving(true);
    const next = { modules: normalizeModuleState(draftModules), visibility: normalizeModuleVisibility(draftVisibility) };
    try {
      await onSave(next);
      setSavedModules(next.modules);
      setSavedVisibility(next.visibility);
      setDraftModules(next.modules);
      setDraftVisibility(next.visibility);
      setDirty(false);
      setPast([]);
      setAnnouncement('Modules saved.');
      onNotify?.('Modules saved', 'success');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Modules could not be saved';
      setAnnouncement(message);
      onNotify?.(message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const finishDisable = (id: ModuleId, index: number) => {
    const result = disableWithDependents(draftModules, id, index);
    const related = result.disabled.slice(1).map((module) => module.name);
    const message = related.length
      ? `${moduleDefinition(id).name} and ${related.join(', ')} moved to Inactive modules.`
      : `${moduleDefinition(id).name} moved to Inactive modules. Its data and settings are safe.`;
    applyChange(result.state, draftVisibility, message);
  };

  const requestDisable = (id: ModuleId, index: number) => {
    const dependents = activeDependents(draftModules, id);
    if (dependents.length) {
      setPendingDisable({ id, dependents, index });
      return;
    }
    finishDisable(id, index);
  };

  const enableTile = (id: ModuleId, index: number) => {
    const result = enableWithDependencies(draftModules, id, index);
    const extras = result.enabled.filter((module) => module.id !== id).map((module) => module.name);
    const message = extras.length
      ? `${moduleDefinition(id).name} enabled. ${extras.join(', ')} also enabled because it is needed.`
      : `${moduleDefinition(id).name} moved to Active modules.`;
    applyChange(result.state, draftVisibility, message);
  };

  const toggleTile = (id: ModuleId, section: SectionId) => {
    if (section === 'active') requestDisable(id, draftModules.inactive.length);
    else enableTile(id, draftModules.active.length);
  };

  const moveWithin = (id: ModuleId, section: SectionId, direction: -1 | 1) => {
    const list = section === 'active' ? draftModules.active : draftModules.inactive;
    const from = list.indexOf(id);
    const targetIndex = from + direction;
    if (from < 0 || targetIndex < 0 || targetIndex >= list.length) return;
    const next = moveModule(draftModules, id, section, targetIndex);
    applyChange(
      next,
      draftVisibility,
      `${moduleDefinition(id).name} moved to position ${targetIndex + 1} in ${section === 'active' ? 'Active' : 'Inactive'} modules.`,
    );
  };

  const droppedId = (event: DragEvent): ModuleId | null => {
    const candidate = dragged?.id ?? event.dataTransfer?.getData?.('text/plain') ?? '';
    return isModuleId(candidate) ? candidate : null;
  };

  const handleDrop = (id: ModuleId, toSection: SectionId, index: number) => {
    const fromActive = draftModules.active.includes(id);
    setDragged(null);
    setDragOver(null);
    if (!fromActive && toSection === 'active') {
      enableTile(id, index);
      return;
    }
    if (fromActive && toSection === 'inactive') {
      requestDisable(id, index);
      return;
    }
    const next = moveModule(draftModules, id, toSection, index);
    if (sameState({ modules: next, visibility: draftVisibility }, currentSnapshot)) return;
    applyChange(
      next,
      draftVisibility,
      `${moduleDefinition(id).name} moved to position ${index + 1} in ${toSection === 'active' ? 'Active' : 'Inactive'} modules.`,
    );
  };

  const handleDragStart = (event: DragEvent, id: ModuleId, section: SectionId) => {
    setDragged({ id, section });
    setDragOver(null);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      try {
        event.dataTransfer.setData('text/plain', id);
      } catch {
        /* some touch browsers do not expose a dataTransfer store */
      }
    }
  };

  const markDragOver = (section: SectionId, id?: ModuleId) => {
    setDragOver((current) => (current?.section === section && current?.id === id ? current : { section, id }));
  };

  const sectionDrop = (event: DragEvent, section: SectionId) => {
    event.preventDefault();
    event.stopPropagation();
    const id = droppedId(event);
    if (!id) {
      setDragged(null);
      setDragOver(null);
      return;
    }
    const list = section === 'active' ? draftModules.active : draftModules.inactive;
    handleDrop(id, section, list.length);
  };

  const toggleAnimation = (enabled: boolean) => {
    setAnimate(enabled);
    try {
      localStorage.setItem(ANIMATION_KEY, enabled ? '1' : '0');
    } catch {
      /* preference simply does not persist */
    }
  };

  const profileTargetId = target.startsWith('profile:') ? target.slice('profile:'.length) : null;
  const displayTargetId = target.startsWith('display:') ? target.slice('display:'.length) : null;
  const visibilityScope = profileTargetId ? 'profiles' : displayTargetId ? 'displays' : null;
  const visibilityTargetId = profileTargetId ?? displayTargetId ?? '';
  const targetName = profileTargetId
    ? profiles.find((profile) => profile.id === profileTargetId)?.name ?? 'this profile'
    : displayTargetId
      ? displays.find((display) => display.id === displayTargetId)?.name ?? 'this display'
      : 'the household';
  const hiddenForTarget = new Set<ModuleId>(
    visibilityScope ? draftVisibility[visibilityScope][visibilityTargetId] ?? [] : [],
  );

  const toggleVisibility = (id: ModuleId) => {
    if (!visibilityScope) return;
    const willHide = !hiddenForTarget.has(id);
    const nextVisibility = setModuleHidden(draftVisibility, visibilityScope, visibilityTargetId, id, willHide);
    applyChange(
      draftModules,
      nextVisibility,
      willHide
        ? `${moduleDefinition(id).name} hidden for ${targetName}.`
        : `${moduleDefinition(id).name} visible for ${targetName} again.`,
    );
  };

  // Smooth, optional reorder animation. The browser animates each tile from
  // its old box to its new box; reduced-motion users and the off switch skip it.
  const motionKey = `${target}|${draftModules.active.join(',')}|${draftModules.inactive.join(',')}|${JSON.stringify(draftVisibility)}`;
  useLayoutEffect(() => {
    const nextRects = new Map<ModuleId, DOMRect>();
    for (const [id, element] of tileRefs.current) {
      if (element?.isConnected) nextRects.set(id, element.getBoundingClientRect());
    }
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (animate && !reduce && previousRects.current.size) {
      for (const [id, rect] of nextRects) {
        const previous = previousRects.current.get(id);
        if (!previous) continue;
        const dx = previous.left - rect.left;
        const dy = previous.top - rect.top;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
        const element = tileRefs.current.get(id);
        if (element && typeof element.animate === 'function') {
          element.animate(
            [{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'translate(0, 0)' }],
            { duration: 240, easing: 'cubic-bezier(0.22, 0.85, 0.24, 1)' },
          );
        }
      }
    }
    previousRects.current = nextRects;
  }, [motionKey, animate, target]);

  const renderTile = (module: ModuleDefinition, section: SectionId, index: number) => {
    const list = section === 'active' ? draftModules.active : draftModules.inactive;
    const isDragging = dragged?.id === module.id;
    const isDropTarget = dragOver?.section === section && dragOver?.id === module.id;
    const toggleLabel = section === 'active' ? `Disable ${module.name}` : `Enable ${module.name}`;
    return (
      <li
        key={module.id}
        ref={(element) => {
          if (element) tileRefs.current.set(module.id, element);
          else tileRefs.current.delete(module.id);
        }}
        className={`module-tile module-tile--${section}${isDragging ? ' is-dragging' : ''}${isDropTarget ? ' is-drop-target' : ''}${animate ? ' module-tile--animated' : ''}`}
        draggable
        tabIndex={0}
        data-focusable
        data-module-id={module.id}
        aria-label={`${module.name}, ${section === 'active' ? 'active' : 'inactive'}, position ${index + 1} of ${list.length}. ${module.description}. Press Enter to ${section === 'active' ? 'disable' : 'enable'}.`}
        onDragStart={(event) => handleDragStart(event, module.id, section)}
        onDragEnd={() => {
          setDragged(null);
          setDragOver(null);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.stopPropagation();
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
          markDragOver(section, module.id);
        }}
        onDragLeave={(event) => {
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          if (dragOver?.section === section && dragOver?.id === module.id) markDragOver(section);
        }}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          const id = droppedId(event);
          if (id) handleDrop(id, section, index);
          else {
            setDragged(null);
            setDragOver(null);
          }
        }}
        onKeyDown={(event: KeyboardEvent<HTMLLIElement>) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            toggleTile(module.id, section);
          }
        }}
      >
        <span className="module-tile__grip" aria-hidden="true">⠿</span>
        <div className="module-tile__body">
          <span className="module-tile__icon" aria-hidden="true">
            <ModuleGlyph module={module} />
          </span>
          <span className="module-tile__name">{module.name}</span>
        </div>
        <div className="module-tile__controls">
          <button
            type="button"
            className="module-tile__btn"
            onClick={(event) => {
              event.stopPropagation();
              moveWithin(module.id, section, -1);
            }}
            disabled={index === 0}
            aria-label={`Move ${module.name} up`}
            title="Move up"
            data-focusable
          >
            <Icon name="chevronUp" size={14} />
          </button>
          <button
            type="button"
            className="module-tile__btn"
            onClick={(event) => {
              event.stopPropagation();
              moveWithin(module.id, section, 1);
            }}
            disabled={index === list.length - 1}
            aria-label={`Move ${module.name} down`}
            title="Move down"
            data-focusable
          >
            <Icon name="chevronDown" size={14} />
          </button>
          <button
            type="button"
            className="module-tile__btn module-tile__btn--toggle module-tile__toggle"
            onClick={(event) => {
              event.stopPropagation();
              toggleTile(module.id, section);
            }}
            aria-label={toggleLabel}
            title={section === 'active' ? 'Move to Inactive modules' : 'Move to Active modules'}
            data-focusable
          >
            <Icon name={section === 'active' ? 'minus' : 'plus'} size={13} />
            <span>{section === 'active' ? 'Deactivate' : 'Activate'}</span>
          </button>
        </div>
      </li>
    );
  };

  const renderVisibilityTile = (module: ModuleDefinition, visible: boolean) => (
    <li key={module.id}>
      <button
        type="button"
        className={`module-tile module-tile--tilebutton ${visible ? 'module-tile--active' : 'module-tile--inactive'}${animate ? ' module-tile--animated' : ''}`}
        aria-pressed={visible}
        aria-label={`${visible ? 'Hide' : 'Show'} ${module.name} ${visible ? 'from' : 'for'} ${targetName}`}
        onClick={() => toggleVisibility(module.id)}
        data-focusable
      >
        <span className="module-tile__body">
          <span className="module-tile__icon" aria-hidden="true">
            <ModuleGlyph module={module} />
          </span>
          <span className="module-tile__name">{module.name}</span>
        </span>
        <span className="module-tile__state">
          <Icon name={visible ? 'check' : 'x'} size={12} /> {visible ? 'Visible' : 'Hidden'}
        </span>
      </button>
    </li>
  );

  const activeDefs = draftModules.active.map(moduleDefinition);
  const visibleDefs = activeDefs.filter((module) => !hiddenForTarget.has(module.id));
  const hiddenDefs = activeDefs.filter((module) => hiddenForTarget.has(module.id));

  return (
    <div className={`module-manager module-manager--${variant}${animate ? ' module-manager--animate' : ''}`}>
      {!setup ? (
        <div className="module-manager__heading">
          <div>
            <h3 className="module-manager__title">Your Family Command Center</h3>
            <p className="module-manager__subtitle">Make FCC your own.</p>
          </div>
          <div className="module-manager__heading-side">
            <label className="module-manager__anim">
              <input
                type="checkbox"
                checked={animate}
                onChange={(event) => toggleAnimation(event.target.checked)}
                data-focusable
              />
              <span>Animate moves</span>
            </label>
            <span className="module-manager__mark" aria-hidden="true">
              <Icon name="dashboard" size={22} />
            </span>
          </div>
        </div>
      ) : null}

      {!setup && (profiles.length > 0 || displays.length > 0) ? (
        <div className="module-manager__scope">
          <label className="field">
            <span className="field__label">Editing</span>
            <select
              className="select"
              value={target}
              onChange={(event) => {
                setTarget(event.target.value as TileScope);
                setPendingDisable(null);
                setDragOver(null);
                setDragged(null);
              }}
              aria-label="Module editing scope"
              data-focusable
            >
              <option value="household">Household modules — activation and order</option>
              {profiles.map((profile) => (
                <option key={profile.id} value={`profile:${profile.id}`}>
                  Profile · {profile.name} — visibility
                </option>
              ))}
              {displays.map((display) => (
                <option key={display.id} value={`display:${display.id}`}>
                  Display · {display.name} — visibility
                </option>
              ))}
            </select>
          </label>
          <p className="module-manager__scope-note">
            Household activation decides what FCC offers. Profile and display visibility only hide an active module for
            that person or screen; data, permissions and household order stay unchanged.
          </p>
        </div>
      ) : null}

      {setup ? (
        <div className="module-manager__setup-tools">
          <p className="module-manager__help">
            Drag tiles, or use the arrow and +/− buttons. Tab to a tile and press Enter to move it between sections.
          </p>
          <div className="module-manager__setup-actions">
            <button type="button" className="btn btn--sm" onClick={undo} disabled={!past.length} data-focusable>
              <Icon name="repeat" size={13} /> Undo
            </button>
            <button type="button" className="btn btn--sm btn--ghost" onClick={restoreDefaults} disabled={saving} data-focusable>
              <Icon name="refresh" size={13} /> Restore Defaults
            </button>
            <label className="module-manager__anim">
              <input
                type="checkbox"
                checked={animate}
                onChange={(event) => toggleAnimation(event.target.checked)}
                data-focusable
              />
              <span>Animate moves</span>
            </label>
          </div>
        </div>
      ) : null}

      {setup || target === 'household' ? (
        <>
          {!setup ? (
            <p className="module-manager__help">
              Drag a tile up to activate it or down to deactivate it. Use Activate or Deactivate, the arrow buttons for
              order, or Tab and Enter. Changes stay in this draft until you press Save; Undo changes the draft. Turning a
              module off never deletes its data or removes it from other scopes.
            </p>
          ) : null}
          {pendingDisable ? (
            <div className="module-manager__dependent-note" role="status">
              <Icon name="alert" size={15} />
              <span>Waiting for your choice about {moduleDefinition(pendingDisable.id).name} and its related modules.</span>
            </div>
          ) : null}

          <section
            className={`module-section${dragOver?.section === 'active' && !dragOver.id ? ' is-drop-target' : ''}`}
            aria-labelledby="active-modules-heading"
            onDragOver={(event) => {
              event.preventDefault();
              if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
              markDragOver('active');
            }}
            onDrop={(event) => sectionDrop(event, 'active')}
            onDragLeave={(event) => {
              if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
              if (dragOver?.section === 'active' && !dragOver.id) setDragOver(null);
            }}
          >
            <div className="module-section__head">
              <h4 id="active-modules-heading">Active modules</h4>
              <span>Active · {draftModules.active.length}</span>
              <span>{draftModules.active.length} enabled</span>
            </div>
            <ul className="module-grid" role="list" aria-label="Active modules">
              {draftModules.active.map((id, index) => renderTile(moduleDefinition(id), 'active', index))}
            </ul>
            {draftModules.active.length === 0 ? (
              <p className="module-empty">No active modules yet. Drop a tile here or press + on an inactive tile.</p>
            ) : null}
          </section>

          <div className="module-divider" role="separator">
            <span aria-hidden="true">⇅</span> Move tiles between sections
          </div>

          <section
            className={`module-section${dragOver?.section === 'inactive' && !dragOver.id ? ' is-drop-target' : ''}`}
            aria-labelledby="inactive-modules-heading"
            onDragOver={(event) => {
              event.preventDefault();
              if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
              markDragOver('inactive');
            }}
            onDrop={(event) => sectionDrop(event, 'inactive')}
          >
            <div className="module-section__head">
              <h4 id="inactive-modules-heading">Inactive modules</h4>
              <span>Inactive · {draftModules.inactive.length}</span>
              <span>{draftModules.inactive.length} available</span>
            </div>
            <ul className="module-grid" role="list" aria-label="Inactive modules">
              {draftModules.inactive.map((id, index) => renderTile(moduleDefinition(id), 'inactive', index))}
            </ul>
            {draftModules.inactive.length === 0 ? (
              <p className="module-empty">Every module is active. Drag a tile here to turn one off without deleting its data.</p>
            ) : null}
          </section>
        </>
      ) : (
        <div className="module-visibility">
          <p className="module-manager__help">
            Showing {targetName}. Household activation and order are unchanged here. Tap a tile to hide or show that
            module for this {profileTargetId ? 'profile' : 'display'}. Only household-active modules can be shown.
          </p>
          <section className="module-section" aria-labelledby="visible-modules-heading">
            <div className="module-section__head">
              <h4 id="visible-modules-heading">Visible for {targetName}</h4>
              <span>{plural(visibleDefs.length, 'module')}</span>
            </div>
            <ul className="module-grid" role="list" aria-label={`Visible for ${targetName}`}>
              {visibleDefs.map((module) => renderVisibilityTile(module, true))}
            </ul>
            {visibleDefs.length === 0 ? (
              <p className="module-empty">No household-active modules are visible for {targetName}.</p>
            ) : null}
          </section>
          <div className="module-divider" role="separator">
            <span aria-hidden="true">⇅</span> Tap a tile to change visibility
          </div>
          <section className="module-section" aria-labelledby="hidden-modules-heading">
            <div className="module-section__head">
              <h4 id="hidden-modules-heading">Hidden from {targetName}</h4>
              <span>{plural(hiddenDefs.length, 'module')} hidden</span>
            </div>
            <ul className="module-grid" role="list" aria-label={`Hidden from ${targetName}`}>
              {hiddenDefs.map((module) => renderVisibilityTile(module, false))}
            </ul>
            {hiddenDefs.length === 0 ? (
              <p className="module-empty">No active modules are hidden from {targetName}.</p>
            ) : null}
          </section>
        </div>
      )}

      {setup ? (
        <p className="module-manager__setup-note">Your module choices apply when you create your home. You can change them later in Settings → Modules.</p>
      ) : (
        <div className="module-manager__actions">
          <button type="button" className="btn btn--sm btn--ghost" onClick={restoreDefaults} disabled={saving} data-focusable>
            <Icon name="refresh" size={14} /> Restore Defaults
          </button>
          <div className="spacer" />
          <button type="button" className="btn btn--sm" onClick={undo} disabled={!past.length || saving} data-focusable>
            <Icon name="repeat" size={14} /> Undo
          </button>
          <button type="button" className="btn btn--sm" onClick={cancel} disabled={!dirty || saving} data-focusable>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn--sm btn--primary"
            onClick={() => void save()}
            disabled={!dirty || saving}
            data-focusable
          >
            <Icon name="check" size={14} /> {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      )}

      <p className="sr-only" role="status" aria-live="polite">{announcement}</p>

      <Modal
        open={Boolean(pendingDisable)}
        onClose={() => setPendingDisable(null)}
        title="Turn off related modules?"
        icon="alert"
        footer={
          <>
            <div className="spacer" />
            <button type="button" className="btn" onClick={() => setPendingDisable(null)} data-focusable>
              Keep {pendingDisable ? moduleDefinition(pendingDisable.id).name : 'module'} on
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => {
                if (!pendingDisable) return;
                const { id, index } = pendingDisable;
                setPendingDisable(null);
                finishDisable(id, index);
              }}
              data-focusable
            >
              Turn off {pendingDisable ? moduleDefinition(pendingDisable.id).name : ''}
              {pendingDisable && pendingDisable.dependents.length
                ? ` and ${pendingDisable.dependents.map((module) => module.name).join(', ')}`
                : ''}
            </button>
          </>
        }
      >
        {pendingDisable ? (
          <div className="module-dependency-dialog">
            <p>
              <strong>
                {pendingDisable.dependents.map((module) => module.name).join(', ')}
              </strong>{' '}
              {pendingDisable.dependents.length === 1 ? 'depends' : 'depend'} on{' '}
              <strong>{moduleDefinition(pendingDisable.id).name}</strong> and will also be turned off.
            </p>
            <p className="muted">
              Their settings, permissions and data stay safe. They come back when you turn {moduleDefinition(pendingDisable.id).name}{' '}
              on again.
            </p>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
