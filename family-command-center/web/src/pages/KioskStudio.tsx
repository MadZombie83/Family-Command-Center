import { isFrameOverlayOpen } from '../lib/frame-overlay.js';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import type { KioskDisplayData, KioskPage, KioskStudio } from '../../../shared/kiosk-studio.js';
import {
  eligiblePages,
  formatDuration,
  kioskStudioForDisplay,
  kioskStudioForProfile,
  kioskStudioForSignedInProfile,
  layoutSlots,
  nextPageId,
  nominalRotationSeconds,
  normalizeKioskStudio,
  kioskPageTextStyle,
  pageAccessAllowed,
  pageTransition,
  previewAccessAllowed,
  previewPageFor,
  rotationPages,
  zonedMinuteOfDay,
} from '../../../shared/kiosk-studio.js';
import { useApp, useResource } from '../lib/store.js';
import type { TvPersonalData } from '../../../shared/tv-profiles.js';
import type { ChoreAssignment, GroceryItem } from '../../../shared/types.js';
import type { TvInteractionMode } from '../../../shared/frame.js';
import { dropCachedResource } from '../lib/offline.js';
import { useAlertsFeed } from '../lib/alerts-feed.js';
import { displayedAlertHazard } from '../lib/alert-scene.js';
import { severityLabel, worstAlert } from '../../../shared/alerts.js';
import { useBranding } from '../lib/branding.js';
import { isTvModeLocked, requestExitTvApp } from '../lib/tv-mode.js';
import { ACTIVITY_EVENTS, IDLE_WINDOW_MS } from '../lib/idle.js';
import { BrandMark } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import { WeatherIcon } from '../components/WeatherIcon.js';
import { WEATHER_LABELS } from '../../../shared/display-visuals.js';
import { layoutClass, pageIsEmpty, renderKioskModule } from '../components/kiosk/KioskPanels.js';
import { KioskViewport } from '../components/kiosk/KioskViewport.js';
import { parsePreviewText } from '../../../shared/kiosk-studio-editor.js';
import { longDate } from '../lib/format.js';
import '../styles/kiosk.css';
import '../styles/kiosk-studio.css';
import {
  filterKioskPagesByModules,
  isModuleAvailable,
  kioskPageHasAvailableModule,
} from '../../../shared/modules.js';

const WAKE_MS = 2 * 60_000;
const LARGE_TEXT_MIN_SCALE = 115;
const SWIPE_THRESHOLD = 70;
const DISPLAY_KEY = 'fcc.kiosk.display';

function timeToMinutes(value: string): number {
  const [hours, minutes] = value.split(':').map(Number);
  return (hours || 0) * 60 + (minutes || 0);
}

function withinWindow(now: number, start: string, end: string): boolean {
  const from = timeToMinutes(start);
  const to = timeToMinutes(end);
  if (from === to) return false;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  return target instanceof Element
    && Boolean(target.closest('input, textarea, select, button, a, [contenteditable="true"]'));
}

function requestedPageFromUrl(): string | null {
  return new URLSearchParams(window.location.search).get('page');
}

/** A display identity is the ?display= key, remembered on this screen. */
function requestedDisplay(): string | null {
  const query = new URLSearchParams(window.location.search).get('display');
  try {
    if (query) localStorage.setItem(DISPLAY_KEY, query);
    return query ?? localStorage.getItem(DISPLAY_KEY);
  } catch {
    return query;
  }
}

export function StudioKioskPage({ onExit, onExitTv, onOpenFrame, deviceInteractionMode, locked = false, frameOpen = false }: { onExit: () => void; onExitTv: () => void; onOpenFrame?: () => void; deviceInteractionMode?: TvInteractionMode; locked?: boolean; frameOpen?: boolean }) {
  const { branding } = useBranding();
  const { household, timezone, settings, permissions, me, bootstrap, mutate } = useApp();
  const baseStudio: KioskStudio = useMemo(
    () => normalizeKioskStudio(settings?.kioskStudio),
    [settings?.kioskStudio],
  );
  const displayId = useMemo(requestedDisplay, []);
  // A preview opened from the Page Manager may name the profile whose saved
  // pages it shows. Only a household manager gets that bypass.
  const previewProfileId = useMemo(() => {
    const query = new URLSearchParams(window.location.search);
    return query.get('preview') === '1' && previewAccessAllowed(permissions) ? query.get('profile') : null;
  }, [permissions]);
  // A room display sets the baseline; the person signed in on this screen
  // outranks the room, so a profile with its own pages always sees them.
  // A person signed in on this television always gets Kiosk Studio pages: their
  // own saved pages, or the household pages with My day as Home. A person on a
  // phone kiosk keeps the old choice unless a manager saved pages for them.
  const kioskViewerId = previewProfileId ?? (bootstrap?.tvFamilyMode ? null : me?.id ?? null);
  const moduleTarget = useMemo(
    () => ({ profileId: kioskViewerId, displayId }),
    [kioskViewerId, displayId],
  );
  const studio: KioskStudio = useMemo(
    () => (bootstrap?.tvViewerMode ? kioskStudioForSignedInProfile : kioskStudioForProfile)(
      kioskStudioForDisplay(baseStudio, displayId),
      // The family overview is shared; it must not inherit the device owner's
      // personal pages just because that is the authenticated session owner.
      kioskViewerId,
    ),
    [baseStudio, displayId, kioskViewerId, bootstrap?.tvViewerMode],
  );
  // Turned-off and hidden modules are removed from the kiosk pages without
  // rewriting the saved pages, so turning a module back on restores them.
  const displayStudio: KioskStudio = useMemo(
    () => ({
      ...studio,
      pages: filterKioskPagesByModules(studio.pages, settings, moduleTarget),
    }),
    [studio, settings, moduleTarget],
  );
  const alertsAvailable = isModuleAvailable(settings, 'alerts', moduleTarget);
  const weatherAvailable = isModuleAvailable(settings, 'weather', moduleTarget);

  // Never write this feed to localStorage: it is personalized, can contain
  // finance amounts, and must not survive session expiry. The server also
  // sends no-store; this keeps the client from filling its offline cache.
  const { data: alertsFeed } = useAlertsFeed(alertsAvailable);
  const worstOfficialAlert = alertsAvailable ? worstAlert(alertsFeed?.alerts ?? []) : null;
  // The same official alert that writes the strip can also take over the
  // weather page's sky. The shared scene rule only accepts a Severe/Extreme
  // tornado, flood or wildfire, never a routine reading.
  const weatherHazard = alertsAvailable && weatherAvailable ? displayedAlertHazard(alertsFeed?.alerts ?? []) : null;

  const { data, loading, stale, refresh: refreshKiosk } = useResource<KioskDisplayData>('/api/kiosk/studio', [], {
    scopes: ['dashboard', 'calendar', 'chores', 'groceries', 'bills', 'trips', 'rewards', 'settings'],
    pollMs: 60_000,
    cache: false,
  });

  // The My day page reads the signed-in profile's own day. Ask for it only
  // when a page needs it, so a household display never calls it at all.
  const wantsPersonal = useMemo(
    () => displayStudio.pages.some((page) => page.modules.includes('personal')),
    [displayStudio],
  );
  // A preview of another profile's pages asks for that profile's day; the
  // server only accepts it from a household manager.
  const personalUrl = wantsPersonal
    ? previewProfileId
      ? `/api/kiosk/me?preview=1&profile=${encodeURIComponent(previewProfileId)}`
      : '/api/kiosk/me'
    : null;
  const personalDay = useResource<TvPersonalData>(personalUrl, [], {
    scopes: ['chores', 'calendar', 'settings', 'rewards'],
    pollMs: 60_000,
    cache: false,
  });

  // Clear any cache entry a previous build may have written before this feed
  // became no-store-only.
  useEffect(() => {
    dropCachedResource('/api/kiosk/studio');
  }, []);

  const familyMode = Boolean(bootstrap?.tvFamilyMode);
  const interactionMode = deviceInteractionMode ?? bootstrap?.tvInteractionMode ?? 'display';
  // A signed-in person may tick their own chores even on a passive TV. The
  // family overview is always read-only.
  const interactive = !familyMode && (Boolean(bootstrap?.tvViewerMode) || interactionMode !== 'display');
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  // Only a household manager may open the manager's preview bypass. A query
  // string alone must not let a child see a restricted page.
  const preview = new URLSearchParams(window.location.search).get('preview') === '1'
    && previewAccessAllowed(permissions);
  const previewText = useMemo(
    () => (preview ? parsePreviewText(new URLSearchParams(window.location.search)) : null),
    [preview],
  );
  const [pageId, setPageId] = useState(() => requestedPageFromUrl() ?? studio.homePageId);
  const [entering, setEntering] = useState(0);
  const [interactionTick, setInteractionTick] = useState(0);
  const [idle, setIdle] = useState(false);
  const [wakeUntil, setWakeUntil] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(
    () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  );

  // A fresh mount is not an interaction: the first page may finish its dwell
  // straight away.
  const lastInteractionRef = useRef(0);
  const swipeRef = useRef<{ x: number; y: number } | null>(null);

  const protectionEnabled = settings?.kioskDisplayProtection ?? true;
  const transitionSetting = settings?.kioskTransition ?? 'slide';
  const pixelShiftEnabled = settings?.kioskPixelShift ?? true;
  const dimEnabled = settings?.kioskDimEnabled ?? false;
  const screenOffEnabled = settings?.kioskScreenOffEnabled ?? false;
  const use24Hour = settings?.use24Hour ?? false;
  const today = useMemo(() => {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now);
  }, [now, timezone]);

  useEffect(() => {
    const clock = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(clock);
  }, []);

  useEffect(() => {
    const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!query) return;
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  const refreshAfterAction = useCallback(async () => {
    await Promise.all([refreshKiosk(), personalDay.refresh()]);
  }, [refreshKiosk, personalDay.refresh]);

  const focusAfterAction = useCallback((key: string) => {
    window.setTimeout(() => {
      document.querySelector<HTMLElement>(`[data-focus-key="${key}"]`)?.focus();
    }, 80);
  }, []);

  // An approved chore leaves the list. Keep focus nearby instead of losing it.
  const focusAfterApproval = useCallback(() => {
    window.setTimeout(() => {
      const next = document.querySelector<HTMLElement>('[data-focus-key^="approval-"]')
        ?? document.querySelector<HTMLElement>('[data-focus-key^="chore-"]')
        ?? document.querySelector<HTMLElement>('[data-focus-default]')
        // The last waiting row disappears after approval. The current page
        // button is the nearest stable control, not the header.
        ?? document.querySelector<HTMLElement>('.kiosk-pager__dot--active')
        ?? document.querySelector<HTMLElement>('.kiosk-pager [data-focusable]');
      next?.focus();
    }, 250);
  }, []);

  const onChoreAction = useCallback(async (item: ChoreAssignment) => {
    if (!me || actionBusy) return;
    const own = item.profileId === me.id;
    if (!own && !permissions.approve_chores) return;
    // A member reopens their own waiting chore; a parent approves it instead.
    const status = item.status === 'awaiting_approval'
      ? (own ? 'todo' : 'done')
      : item.status === 'done'
        ? 'todo'
        : 'awaiting_approval';
    setActionBusy(`chore:${item.id}`);
    try {
      await mutate('POST', `/api/assignments/${encodeURIComponent(item.id)}/status`, { status }, { tvInteractive: true });
      await refreshAfterAction();
      focusAfterAction(`chore-${item.id}`);
    } catch {
      /* mutate has already told the household what went wrong */
    } finally {
      setActionBusy(null);
    }
  }, [actionBusy, me, mutate, permissions.approve_chores, refreshAfterAction, focusAfterAction]);

  const onApproveChore = useCallback(async (item: ChoreAssignment) => {
    if (!me || !permissions.approve_chores || actionBusy) return;
    setActionBusy(`chore:${item.id}`);
    try {
      await mutate('POST', `/api/assignments/${encodeURIComponent(item.id)}/status`, { status: 'done' }, { tvInteractive: true });
      await refreshAfterAction();
      focusAfterApproval();
    } catch {
      /* mutate has already told the household what went wrong */
    } finally {
      setActionBusy(null);
    }
  }, [actionBusy, me, mutate, permissions.approve_chores, refreshAfterAction, focusAfterApproval]);

  const onGroceryAction = useCallback(async (item: GroceryItem) => {
    if (!me || !permissions.edit_groceries || actionBusy) return;
    setActionBusy(`grocery:${item.id}`);
    try {
      await mutate('POST', `/api/groceries/items/${encodeURIComponent(item.id)}/toggle`, { done: !item.done }, { tvInteractive: true });
      await refreshAfterAction();
      focusAfterAction(`grocery-${item.id}`);
    } catch {
      /* mutate has already told the household what went wrong */
    } finally {
      setActionBusy(null);
    }
  }, [actionBusy, me, mutate, permissions.edit_groceries, refreshAfterAction, focusAfterAction]);

  const registerInteraction = useCallback(() => {
    lastInteractionRef.current = Date.now();
    setIdle(false);
    setInteractionTick((tick) => tick + 1);
    if (dimEnabled || screenOffEnabled) setWakeUntil(Date.now() + WAKE_MS);
  }, [dimEnabled, screenOffEnabled]);

  useEffect(() => {
    const activity = () => {
      lastInteractionRef.current = Date.now();
      setIdle(false);
      setInteractionTick((tick) => tick + 1);
      if (dimEnabled || screenOffEnabled) setWakeUntil(Date.now() + WAKE_MS);
    };
    for (const event of ACTIVITY_EVENTS) window.addEventListener(event, activity, true);
    return () => {
      for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, activity, true);
    };
  }, [dimEnabled, screenOffEnabled]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setIdle(Date.now() - lastInteractionRef.current >= IDLE_WINDOW_MS);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!wakeUntil) return;
    const remaining = wakeUntil - Date.now();
    if (remaining <= 0) {
      setWakeUntil(0);
      return;
    }
    const timer = window.setTimeout(() => setWakeUntil(0), remaining);
    return () => window.clearTimeout(timer);
  }, [wakeUntil]);

  const minute = zonedMinuteOfDay(now, timezone);
  const dimWindow =
    protectionEnabled && dimEnabled && withinWindow(minute, settings?.kioskDimStart ?? '21:00', settings?.kioskDimEnd ?? '07:00');
  const screenOffWindow =
    protectionEnabled &&
    screenOffEnabled &&
    withinWindow(minute, settings?.kioskScreenOffStart ?? '23:00', settings?.kioskScreenOffEnd ?? '06:00');
  const awake = wakeUntil > now.getTime();
  const screenOff = screenOffWindow && !awake;
  const dimmed = dimWindow && !screenOff && !awake;

  const financeLocked = data?.finance?.locked ?? true;
  const eligible = useMemo(
    () =>
      eligiblePages(displayStudio, {
        date: now,
        timezone,
        financeLocked,
        rewardsEnabled: settings?.rewardsEnabled !== false,
        isEmpty: (page: KioskPage) => pageIsEmpty(page, data, personalDay.data, today, settings?.weekStartsOn ?? 0),
        allowed: (page) => {
          const original = studio.pages.find((candidate) => candidate.id === page.id) ?? page;
          return pageAccessAllowed(page, permissions)
            && kioskPageHasAvailableModule(original, settings, moduleTarget);
        },
        displayId,
      }),
    [displayStudio, studio.pages, now, timezone, financeLocked, settings, data, permissions, personalDay.data, today, moduleTarget, displayId],
  );
  const rotation = useMemo(() => rotationPages(eligible), [eligible]);
  // Preview may open a disabled or ineligible page without changing the
  // unattended playlist. Direct links otherwise only show an eligible page.
  const previewPage = previewPageFor(displayStudio, pageId, permissions, preview);
  const currentPage = previewPage
    ?? eligible.find((page) => page.id === pageId)
    ?? eligible.find((page) => page.id === studio.homePageId)
    ?? eligible[0]
    ?? null;
  const currentIndex = eligible.findIndex((page) => page.id === currentPage?.id);
  const pageCount = eligible.length;
  // A preview may show a disabled or scheduled-out page that is not in the
  // unattended list. It has a name, not a “page 0 of N” position.
  const positionLabel = currentPage
    ? currentIndex >= 0
      ? `${currentPage.name}, page ${currentIndex + 1} of ${pageCount}`
      : `${currentPage.name}, preview`
    : '';
  const canBrowse = studio.navigation !== 'automatic';
  // A severe or extreme official alert holds the rotation so the published
  // warning can be read; moderate/minor alerts still show but do not freeze it.
  const alertPause = worstOfficialAlert?.severity === 'Severe' || worstOfficialAlert?.severity === 'Extreme';
  // Rotation reads the latest list without making every 15-second clock tick
  // restart (and therefore postpone) the dwell timer.
  const eligibleRef = useRef(eligible);
  eligibleRef.current = eligible;
  const currentIdRef = useRef(currentPage?.id);
  currentIdRef.current = currentPage?.id;
  const rotationRef = useRef(rotation);
  rotationRef.current = rotation;

  const goTo = useCallback(
    (id: string) => {
      if (!id || id === currentPage?.id) return;
      setPageId(id);
      setEntering((value) => value + 1);
      registerInteraction();
      const url = new URL(window.location.href);
      url.searchParams.set('page', id);
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    },
    [currentPage?.id, registerInteraction],
  );

  const step = useCallback(
    (direction: 1 | -1) => {
      const pages = eligibleRef.current;
      if (!pages.length) return;
      goTo(nextPageId(pages, currentIdRef.current ?? pages[0].id, direction));
    },
    [goTo],
  );

  const stepRotation = useCallback(
    (direction: 1 | -1) => {
      const pages = rotationRef.current;
      if (!pages.length) return;
      goTo(nextPageId(pages, currentIdRef.current ?? pages[0].id, direction));
    },
    [goTo],
  );

  // Keep the active page valid when configuration, permissions or the clock
  // change. A page that stops being eligible never stays on screen.
  useEffect(() => {
    // Wait for the first feed before deciding a deep-linked page is ineligible:
    // finance starts locked/undefined while data loads, which must not bounce a
    // direct link to Home before the server has answered.
    if (!data || !currentPage) return;
    if (!eligible.some((page) => page.id === pageId)) {
      setPageId(currentPage.id);
    }
  }, [data, eligible, pageId, currentPage]);

  // One rotation timer for the whole display. Manual mode never schedules;
  // interaction pushes the next automatic change back by the idle pause.
  useEffect(() => {
    if (preview || alertPause || studio.navigation === 'manual' || screenOff || !currentPage) return;
    if (!rotation.length) return;
    if (document.visibilityState !== 'visible') return;
    const sinceInteraction = Date.now() - lastInteractionRef.current;
    if (sinceInteraction < studio.idlePauseSeconds * 1000) {
      const wait = studio.idlePauseSeconds * 1000 - sinceInteraction;
      const timer = window.setTimeout(() => setInteractionTick((tick) => tick + 1), wait);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => {
      // Never switch away while a dialog, an edit or a page is holding the
      // display open. Look again when it lets go, because the dwell may have
      // started before the page took over.
      if (document.querySelector('[role="dialog"], [data-kiosk-pause]')) {
        setInteractionTick((tick) => tick + 1);
        return;
      }
      stepRotation(1);
    }, currentPage.dwellSeconds * 1000);
    return () => window.clearTimeout(timer);
  }, [preview, alertPause, rotation.length, studio.navigation, studio.idlePauseSeconds, screenOff, currentPage, stepRotation, interactionTick]);

  // A hidden tab should not burn through its rotation; restart a full dwell
  // when it becomes visible again.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        // Returning to the tab is activity: re-arm the idle window so a
        // seasonal scene does not start the instant the display wakes.
        lastInteractionRef.current = Date.now();
        setIdle(false);
        setInteractionTick((tick) => tick + 1);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'GoBack' || event.keyCode === 10009) {
        // Spatial navigation on a TV already handles Back through fcc:tv-back.
        if (event.defaultPrevented) return;
        // The photos own Back while they are open; they close themselves.
        if (isFrameOverlayOpen()) return;
        // A dialog owns Back while it is open. The Modal closes itself; exiting
        // the kiosk underneath it would strand the person on the TV home page.
        if (document.querySelector('.modal-backdrop, [role="dialog"]')) return;
        event.preventDefault();
        event.stopPropagation();
        // A page may take Back for itself first: the Cookbook closes an open
        // recipe before the kiosk exits, and answers by preventing this event.
        const claimed = new CustomEvent('fcc:kiosk-back', { cancelable: true });
        window.dispatchEvent(claimed);
        if (claimed.defaultPrevented) return;
        // A paused page without a Back handler holds the kiosk open.
        if (document.querySelector('[data-kiosk-pause]')) return;
        // A locked tablet has no exit from this screen. A parent unlocks it
        // from another device in Settings → Family Frame → TV screens.
        if (locked) return;
        onExit();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      // On a TV remote, left/right must first move focus between controls. Only
      // page-turn with arrows when the background itself has focus. The keydown
      // target can be the document even when a button owns focus, so look at the
      // active control too; otherwise Right on the header changes the page.
      const spatial = document.documentElement.classList.contains('tv-mode');
      const targetControl = event.target instanceof Element
        && event.target.closest('[data-focusable], button, a');
      const activeControl = document.activeElement instanceof Element
        && document.activeElement.closest('[data-focusable], button, a');
      const onControl = Boolean(targetControl || activeControl);
      if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && onControl && spatial) return;
      if (event.key === 'Home') {
        event.preventDefault();
        goTo(studio.homePageId);
        return;
      }
      if (!canBrowse) return;
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        step(1);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        step(-1);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [canBrowse, goTo, locked, onExit, step, studio.homePageId]);

  const onPointerDown = (event: ReactPointerEvent) => {
    if (isInteractiveTarget(event.target)) {
      swipeRef.current = null;
      return;
    }
    swipeRef.current = { x: event.clientX, y: event.clientY };
  };
  const onPointerUp = (event: ReactPointerEvent) => {
    const start = swipeRef.current;
    swipeRef.current = null;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!canBrowse) return;
    if (Math.abs(dx) < SWIPE_THRESHOLD || Math.abs(dx) < Math.abs(dy) * 1.4) return;
    step(dx < 0 ? 1 : -1);
  };

  const time = new Intl.DateTimeFormat(undefined, {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: !use24Hour,
  }).format(now);
  const date = longDate(today, timezone);
  const transition = currentPage
    ? pageTransition(currentPage, transitionSetting, reducedMotion)
    : 'none';
  const frameKey = `${currentPage?.id ?? 'home'}-${entering}`;
  const weather = data?.weather ?? null;
  const textStyle = useMemo(() => {
    if (!currentPage) return null;
    const base = kioskPageTextStyle(studio, currentPage);
    if (!previewText) return base;
    return {
      pageScale: previewText.pageScale,
      strongText: previewText.strongText,
      widgetScales: currentPage.modules.map((_, index) =>
        previewText.widgetScales[index] ?? base.widgetScales[index]),
    };
  }, [studio, currentPage, previewText]);
  const pageLargeText = Boolean(textStyle && textStyle.pageScale > LARGE_TEXT_MIN_SCALE);

  return (
    <KioskViewport
      className={`kiosk-root--studio ${screenOff ? 'kiosk-root--asleep' : ''}`}
      fixedAspect={!preview}
      largeText={pageLargeText}
    >
      <div
        className={`kiosk-page kiosk-page--studio ${
          currentPage?.modules.includes('weather') ? 'kiosk-page--ambient' : ''
        } ${
          pixelShiftEnabled && protectionEnabled && !reducedMotion && !screenOff ? 'kiosk-page--pixel-shift' : ''
        } ${idle && protectionEnabled && !screenOff ? 'kiosk-page--idle' : ''} ${
          textStyle?.strongText ? 'kiosk-page--strong-text' : ''
        }`}
        style={textStyle ? ({ '--kiosk-page-text-scale': textStyle.pageScale / 100 } as CSSProperties) : undefined}
        data-kiosk-text-scale={textStyle?.pageScale}
      >
        <header className="kiosk-header">
          <div className="kiosk-brand">
            <BrandMark branding={branding} size={52} />
            <div className="kiosk-brand__text">
              <strong>{household?.name ?? branding.appName}</strong>
              <span>{currentPage?.name ?? 'Kiosk display'}</span>
            </div>
          </div>
          <div className="kiosk-clock" aria-live="polite">
            <strong>{time}</strong>
            <span>{date}</span>
          </div>
          {weatherAvailable && weather?.available && currentPage?.modules.every((moduleId) => moduleId !== 'weather') ? (
            <div className="kiosk-header__weather" aria-label={`${WEATHER_LABELS[weather.condition]}${weather.temperature === null ? '' : `, ${Math.round(weather.temperature)} degrees`}`}>
              <WeatherIcon condition={weather.condition} phase={weather.isDay ? 'day' : weather.phase} size={34} />
              <div>
                <strong>{weather.temperature === null ? '—' : `${Math.round(weather.temperature)}°`}</strong>
                <small>{WEATHER_LABELS[weather.condition]}</small>
              </div>
            </div>
          ) : null}
          {locked ? (
            <div
              className="kiosk-locked"
              role="status"
              title="Unlock this device from another screen in Settings → Family Frame → TV screens."
            >
              <Icon name="lock" size={18} /> Kiosk locked
            </div>
          ) : (
            <div className="kiosk-actions">
              {bootstrap?.device === 'tv' && (bootstrap.tvViewerMode || bootstrap.tvFamilyMode) ? (
                <button type="button" className="kiosk-exit kiosk-exit--quiet" onClick={onExit} data-focusable>
                  <Icon name="users" size={19} /> Switch profile
                </button>
              ) : null}
              <button type="button" className="kiosk-exit" onClick={onExit} data-focusable>
                <Icon name="x" size={22} /> Exit kiosk
              </button>
              {isTvModeLocked() ? (
                <button type="button" className="kiosk-exit kiosk-exit--quiet" onClick={requestExitTvApp} data-focusable aria-label="Exit and close the TV app">
                  <Icon name="logout" size={19} /> Exit app
                </button>
              ) : (
                <button type="button" className="kiosk-exit kiosk-exit--quiet" onClick={onExitTv} data-focusable>
                  <Icon name="logout" size={19} /> Exit TV
                </button>
              )}
            </div>
          )}
        </header>

        {worstOfficialAlert ? (
          <div
            className={`kiosk-official-alert kiosk-official-alert--${worstOfficialAlert.severity.toLowerCase()}`}
            role="status"
            aria-live="polite"
          >
            <Icon name="alert" size={19} />
            <strong>{worstOfficialAlert.event}</strong>
            <span>
              {severityLabel(worstOfficialAlert.severity)}
              {worstOfficialAlert.area ? ` · ${worstOfficialAlert.area}` : ''}
            </span>
          </div>
        ) : null}

        <main
          className={`kiosk-stage kiosk-stage--studio kiosk-stage--${transition} ${
            idle && protectionEnabled && !screenOff ? 'kiosk-stage--idle' : ''
          }`}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          aria-live="polite"
        >
          {loading && !data ? (
            <div className="kiosk-message kiosk-message--page">Loading the household…</div>
          ) : currentPage ? (
            <div key={frameKey} className={`kiosk-page-frame kiosk-page-frame--${transition}`}>
              <div className={layoutClass(currentPage.layout)}>
                {layoutSlots(currentPage.layout).map((slot, index) => {
                  const moduleId = currentPage.modules[index];
                  const widgetScale = textStyle?.widgetScales[index] ?? textStyle?.pageScale ?? 100;
                  return (
                    <div
                      className={`kiosk-slot kiosk-slot--${slot}${widgetScale > LARGE_TEXT_MIN_SCALE ? ' kiosk-slot--large-text' : ''}`}
                      key={`${currentPage.id}-${index}`}
                      data-kiosk-panel
                      data-kiosk-widget-text-scale={widgetScale}
                      style={{ '--kiosk-slot-text-scale': widgetScale / 100 } as CSSProperties}
                    >
                      {moduleId
                        ? renderKioskModule(moduleId, {
                            data,
                            settings,
                            timezone,
                            today,
                            page: currentPage,
                            permissions,
                            onIngredientSaved: refreshKiosk,
                            now,
                            time,
                            slot,
                            dwellSeconds: currentPage.dwellSeconds,
                            compact: slot === 'box' || slot === 'column',
                            // Night dimming is a translucent overlay, not a
                            // sleep: the ambient scene keeps drifting behind
                            // it, like the dashboard's own weather layer.
                            paused: screenOff,
                            idle,
                            hazard: weatherHazard,
                            personal: {
                              data: personalDay.data,
                              loading: personalDay.loading,
                              available: !personalDay.error,
                            },
                            interactive,
                            meId: familyMode ? null : me?.id ?? null,
                            canApproveChores: !familyMode && permissions.approve_chores,
                            canEditGroceries: permissions.edit_groceries,
                            approvals: data?.approvals ?? [],
                            onChoreAction,
                            onApproveChore,
                            onGroceryAction,
                            actionBusy,
                          })
                        : <div className="kiosk-slot__empty" aria-hidden="true" />}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="kiosk-message kiosk-message--page">
              <Icon name="calendar" size={34} />
              <strong>No pages are eligible right now</strong>
              <span>Check the page schedule, access, Home settings and active modules in Kiosk Studio.</span>
            </div>
          )}
          {stale ? <div className="kiosk-stale">Showing the last saved data while reconnecting…</div> : null}
        </main>

        <footer className="kiosk-footer kiosk-footer--studio">
          <span>
            {pageCount} page{pageCount === 1 ? '' : 's'}
            {studio.navigation === 'manual'
              ? ' · manual'
              : ` · ${formatDuration(nominalRotationSeconds(rotation))} rotation`}
            {studio.navigation === 'hybrid' ? ' · hybrid' : studio.navigation === 'automatic' ? ' · automatic' : ''}
          </span>
          <nav className="kiosk-pager" aria-label="Kiosk pages">
            <button
              type="button"
              className="kiosk-pager__step"
              onClick={() => step(-1)}
              aria-label="Previous page"
              disabled={!canBrowse}
              data-focusable
            >
              <Icon name="chevronLeft" size={18} />
            </button>
            {eligible.map((page) => (
              <button
                key={page.id}
                type="button"
                className={`kiosk-pager__dot ${page.id === currentPage?.id ? 'kiosk-pager__dot--active' : ''}`}
                onClick={() => goTo(page.id)}
                aria-label={`Show ${page.name}`}
                aria-current={page.id === currentPage?.id ? 'page' : undefined}
                title={page.name}
                disabled={!canBrowse}
                data-focusable
              >
                <span />
              </button>
            ))}
            <button
              type="button"
              className="kiosk-pager__step"
              onClick={() => step(1)}
              aria-label="Next page"
              disabled={!canBrowse}
              data-focusable
            >
              <Icon name="chevronRight" size={18} />
            </button>
            {currentPage?.id !== studio.homePageId ? (
              <button
                type="button"
                className="kiosk-pager__home"
                onClick={() => goTo(studio.homePageId)}
                aria-label="Go to the Home page"
                data-focusable
              >
                <Icon name="home" size={16} /> Home
              </button>
            ) : null}
            {/* Family Frame: one press shows the family's photos. */}
            {onOpenFrame ? (
              <button
                type="button"
                className="kiosk-pager__home kiosk-pager__frame"
                onClick={onOpenFrame}
                aria-label="Show family photos"
                data-focusable
              >
                <Icon name="image" size={16} /> Photos
              </button>
            ) : null}
          </nav>
          <span>
            {preview ? 'Preview' : protectionEnabled ? `${transition === 'none' ? 'Instant' : transition} pages` : 'Display protection is off'}
            {locked ? ' · Locked in Kiosk Studio' : ' · Press Back to leave'}
          </span>
        </footer>
        <span className="visually-hidden" aria-live="polite">
          {positionLabel}
        </span>
      </div>

      {dimmed ? <div className="kiosk-dimmer" aria-hidden="true" /> : null}
      {screenOff ? (
        <div className="kiosk-screen-off" role="status" onPointerDown={registerInteraction}>
          <span className="kiosk-screen-off__hint">Press any key to wake</span>
        </div>
      ) : null}
    </KioskViewport>
  );
}
