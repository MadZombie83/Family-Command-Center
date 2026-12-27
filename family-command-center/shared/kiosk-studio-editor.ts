import type { KioskDisplay, KioskStudio } from './kiosk-studio.js';
import { KIOSK_PREVIEW_QUERY, isKioskTextScale, uniquePageId } from './kiosk-studio.js';

/**
 * Pure operations behind the Kiosk Studio Page Manager.
 *
 * The settings screen keeps a draft so a household can experiment before
 * saving. These functions own the parts that are easy to get wrong — which
 * profile the editor is pointing at, what Add display clones, what Discard
 * restores and how a preview iframe is sized — so they can be tested without
 * mounting React.
 */

/** The stored fields a display profile and the household default share. */
export type EditableProfile = Pick<
  KioskDisplay,
  'navigation' | 'idlePauseSeconds' | 'homePageId' | 'pages'
> & Partial<Pick<KioskDisplay, 'textScale' | 'strongText'>>;

export function cloneStudio<T>(value: T): T {
  return structuredClone(value);
}

/**
 * The display key the Page Manager should keep selected. A display removed by
 * Discard, by saving elsewhere, or by a hand-edited settings row leaves the
 * selector on the household default instead of a dead id.
 */
export function managerDisplayId(studio: KioskStudio, editingDisplay: string | null): string | null {
  return editingDisplay && studio.displays.some((display) => display.id === editingDisplay)
    ? editingDisplay
    : null;
}

export interface ManagerSelection {
  /** The selected saved display, or null when editing the household default. */
  display: KioskDisplay | null;
  /** The key the selector should show; null means the household default. */
  displayId: string | null;
  /** The profile being edited. */
  profile: EditableProfile;
}

/**
 * Resolve the Page Manager's selection once. The display, the selector value
 * and the editable profile cannot disagree because they come from one lookup.
 */
export function managerSelection(studio: KioskStudio, editingDisplay: string | null): ManagerSelection {
  const displayId = managerDisplayId(studio, editingDisplay);
  const display = displayId ? studio.displays.find((item) => item.id === displayId) ?? null : null;
  return { display, displayId, profile: display ?? studio };
}

/** The profile being edited: the selected display, or the household default. */
export function managerProfile(studio: KioskStudio, editingDisplay: string | null): EditableProfile {
  return managerSelection(studio, editingDisplay).profile;
}

/**
 * Add display clones the profile currently being edited, not always the
 * household default: a second kitchen screen should start with the kitchen's
 * pages, timing and Home instead of the family room's.
 */
export function addDisplayProfile(
  studio: KioskStudio,
  editingDisplay: string | null,
): { studio: KioskStudio; displayId: string } {
  const next = cloneStudio(studio);
  const source = managerProfile(next, editingDisplay);
  const displayId = uniquePageId('display', next.displays.map((display) => display.id));
  next.displays.push({
    id: displayId,
    name: `Display ${next.displays.length + 1}`.slice(0, 40),
    navigation: source.navigation,
    idlePauseSeconds: source.idlePauseSeconds,
    homePageId: source.homePageId,
    // Text scaling is part of the display identity, so a cloned screen starts
    // with the same scale and weight but can change independently.
    textScale: source.textScale ?? next.textScale,
    strongText: source.strongText ?? next.strongText,
    // Pages are copied field-for-field so the new display can change its own
    // layout, schedule and Home without touching the profile it came from.
    pages: cloneStudio(source.pages),
  });
  return { studio: next, displayId };
}

/**
 * Discard restores the last saved studio and drops a display key that is no
 * longer present, so the next page edit cannot land in a dead profile.
 */
export function discardStudioDraft(
  studio: KioskStudio,
  editingDisplay: string | null,
): { studio: KioskStudio; editingDisplay: string | null } {
  return {
    studio: cloneStudio(studio),
    editingDisplay: managerDisplayId(studio, editingDisplay),
  };
}

export interface KioskPreviewTarget {
  label: string;
  /** CSS `aspect-ratio` value. */
  ratio: string;
  /** Numeric width ÷ height, for the stage's custom property. */
  value: number;
  /** The real layout viewport the iframe is laid out at before scaling. */
  width: number;
  height: number;
}

/**
 * The targets FCC ships on: a 1080p TV, the 4:3 panels still in service and a
 * portrait wall display. The iframe is always laid out at these exact pixel
 * sizes and then scaled, so a portrait target renders its 1080 px layout
 * instead of a cramped 360 px one.
 */
export const KIOSK_PREVIEW_TARGETS: readonly KioskPreviewTarget[] = [
  { label: '16:9 · 1920 × 1080', ratio: '16 / 9', value: 16 / 9, width: 1920, height: 1080 },
  { label: '4:3 · 1280 × 960', ratio: '4 / 3', value: 4 / 3, width: 1280, height: 960 },
  { label: 'Portrait · 1080 × 1920', ratio: '9 / 16', value: 9 / 16, width: 1080, height: 1920 },
];

export function previewTarget(index: number | null | undefined): KioskPreviewTarget {
  return KIOSK_PREVIEW_TARGETS[index ?? 0] ?? KIOSK_PREVIEW_TARGETS[0];
}

/** Stage width ÷ target width. A zero measurement means "not laid out yet". */
export function previewScale(stageWidth: number, targetWidth: number): number {
  if (!(stageWidth > 0) || !(targetWidth > 0)) return 0;
  return stageWidth / targetWidth;
}

/**
 * The iframe's own style. It is laid out at the target's real pixel size and
 * then scaled; the stage clips the overflow and keeps the target aspect ratio.
 */
export function previewFrame(
  target: KioskPreviewTarget,
  scale: number,
): { width: number; height: number; transform: string } {
  return {
    width: target.width,
    height: target.height,
    transform: `scale(${scale})`,
  };
}

export interface KioskPreviewText {
  /** Effective slide scale after display inheritance. */
  pageScale: number;
  strongText: boolean;
  /** Effective scale for each panel slot, in slot order. */
  widgetScales: number[];
}

/**
 * The preview iframe opens the kiosk at that page. `preview=1` only bypasses
 * rotation and eligibility; the kiosk still requires a household manager and
 * still applies the page's access rule. Optional draft text settings make the
 * preview live before the Page Manager saves.
 */
export function previewUrl(
  pageId: string,
  displayId: string | null,
  profileId?: string | null,
  text?: KioskPreviewText | null,
): string {
  const params = new URLSearchParams({
    kiosk: KIOSK_PREVIEW_QUERY.kiosk, page: pageId, preview: KIOSK_PREVIEW_QUERY.preview,
  });
  if (displayId) params.set('display', displayId);
  if (profileId) params.set('profile', profileId);
  if (text) {
    params.set('textScale', String(text.pageScale));
    params.set('strongText', text.strongText ? '1' : '0');
    params.set('widgetScales', text.widgetScales.join('.'));
  }
  return `/?${params.toString()}`;
}

/** Parse draft text settings from a manager preview query string. */
export function parsePreviewText(params: URLSearchParams): KioskPreviewText | null {
  const rawScale = Number(params.get('textScale'));
  if (!isKioskTextScale(rawScale)) return null;
  const rawWidgets = (params.get('widgetScales') ?? '').split('.').filter((part) => part !== '').map(Number);
  const widgetScales = rawWidgets.every(isKioskTextScale) ? rawWidgets : [];
  return {
    pageScale: rawScale,
    strongText: params.get('strongText') === '1',
    widgetScales,
  };
}
