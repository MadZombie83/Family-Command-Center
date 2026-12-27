import { MAX_BACKGROUND_DATA_URL } from '../../../shared/display.js';
import { BUILTIN_SCENE_PACK } from '../../../shared/scene-packs.js';
/**
 * Device appearance, with a server-managed household look for TVs and kiosks.
 *
 * Performance note (Samsung Tizen): blur is baked into a downscaled bitmap once
 * with canvas, then used as a plain background image. There is no CSS filter and
 * no backdrop-filter on the background layer, so the TV composites one static
 * image and nothing else.
 */
import {
  CUSTOM_THEME_ID,
  DEFAULT_DARK_THEME,
  DEFAULT_LIGHT_THEME,
  THEMES,
  blockingContrastIssues,
  contrastIssues,
  themeById,
  tokensToCss,
  type ThemeId,
  type ThemeTokens,
} from './themes.js';

export { CUSTOM_THEME_ID, THEMES, type ThemeId, type ThemeTokens };

export type PresetId = 'clear' | 'balanced' | 'contrast' | 'custom';
export type BackgroundKind = 'theme' | 'builtin' | 'gradient' | 'solid' | 'image' | 'weather';
export type TintMode = 'dark' | 'light';
export type ImageFit = 'cover' | 'contain' | 'stretch';
export const IMAGE_POSITIONS = ['center', 'top', 'bottom', 'left', 'right', 'top left', 'top right', 'bottom left', 'bottom right'] as const;
export type ImagePosition = typeof IMAGE_POSITIONS[number];
export type ThemeChoice = ThemeId | 'custom';

export interface Background {
  fit?: ImageFit;
  position?: ImagePosition;
  kind: BackgroundKind;
  /** builtin/gradient id, a hex colour, a data URL for photos, or 'theme'. */
  value: string;
}

export interface ThemeSettings {
  /** A built-in scheme, or the family's own colours. */
  id: ThemeChoice;
  /** Follow the device's light/dark preference, using one scheme for each. */
  auto: boolean;
  darkId: ThemeId;
  lightId: ThemeId;
  /** Used when id is 'custom'. */
  custom: ThemeTokens;
}

export interface Appearance {
  theme: ThemeSettings;
  background: Background;
  /** Readability layer opacity, 0–100. */
  tint: number;
  tintMode: TintMode;
  /** Baked blur strength, 0–20 (see bakeBlur). */
  blur: number;
  /** Opacity of panels and cards, 50–100. */
  panelOpacity: number;
  preset: PresetId;
}

export interface BackgroundOption {
  id: string;
  label: string;
  css: string;
}

/** The app's own looks. Midnight is the design as approved. */
export const BUILTIN_BACKGROUNDS: BackgroundOption[] = [
  {
    id: 'midnight',
    label: 'Midnight',
    css:
      'radial-gradient(1200px 600px at 78% -8%, rgba(59,130,246,.18), transparent 62%),' +
      'radial-gradient(900px 500px at 12% 8%, rgba(124,58,237,.14), transparent 60%),' +
      'linear-gradient(180deg,#071127 0%,#050b18 55%,#040913 100%)',
  },
  {
    id: 'aurora',
    label: 'Aurora',
    css:
      'radial-gradient(900px 620px at 82% 4%, rgba(34,211,238,.22), transparent 66%),' +
      'radial-gradient(760px 520px at 16% 2%, rgba(52,211,153,.18), transparent 62%),' +
      'linear-gradient(180deg,#051a24 0%,#05121f 58%,#040b14 100%)',
  },
  {
    id: 'harbor',
    label: 'Harbor',
    css:
      'radial-gradient(1000px 640px at 74% 0%, rgba(56,189,248,.16), transparent 64%),' +
      'linear-gradient(180deg,#08182e 0%,#071327 52%,#040a16 100%)',
  },
  {
    id: 'dusk',
    label: 'Dusk',
    css:
      'radial-gradient(880px 560px at 84% 2%, rgba(244,114,182,.16), transparent 64%),' +
      'radial-gradient(720px 480px at 12% 6%, rgba(129,140,248,.16), transparent 60%),' +
      'linear-gradient(180deg,#150d24 0%,#0d0b1c 55%,#06060f 100%)',
  },
  {
    id: 'slate',
    label: 'Slate',
    css: 'linear-gradient(180deg,#111827 0%,#0b1220 55%,#070b14 100%)',
  },
  {
    id: 'cream',
    label: 'Cream',
    css:
      'radial-gradient(900px 520px at 84% -6%, rgba(155,171,135,.28), transparent 64%),' +
      'linear-gradient(180deg,#FBF5E9 0%,#F5EBDC 60%,#EADFCB 100%)',
  },
];

/** Two-stop gradients, for a bit of colour without a photo. */
export const GRADIENT_BACKGROUNDS: BackgroundOption[] = [
  { id: 'deep-sea', label: 'Deep sea', css: 'linear-gradient(160deg,#0b2545 0%,#06121f 60%,#040a12 100%)' },
  { id: 'forest', label: 'Forest', css: 'linear-gradient(160deg,#0c2b21 0%,#071a16 60%,#040d0b 100%)' },
  { id: 'plum', label: 'Plum', css: 'linear-gradient(160deg,#2a1038 0%,#170b22 62%,#08040e 100%)' },
  { id: 'ember', label: 'Ember', css: 'linear-gradient(160deg,#341508 0%,#1d0d07 62%,#0b0503 100%)' },
  { id: 'steel', label: 'Steel blue', css: 'linear-gradient(160deg,#1b3a5c 0%,#0d1e33 60%,#060d18 100%)' },
  { id: 'moss', label: 'Moss', css: 'linear-gradient(160deg,#22331a 0%,#131d10 62%,#070b06 100%)' },
  { id: 'linen', label: 'Linen', css: 'linear-gradient(160deg,#fbf5e9 0%,#f5ebdc 55%,#e7d9c4 100%)' },
  { id: 'clay', label: 'Clay', css: 'linear-gradient(160deg,#f3dfd4 0%,#e8cbbd 55%,#dcc0b0 100%)' },
];

/** Solid colours, quietly desaturated so the interface stays readable on them. */
export const SOLID_BACKGROUNDS: string[] = [
  '#202832',
  '#344A53',
  '#0b1224',
  '#101d33',
  '#0e2a2a',
  '#25122e',
  '#2b1a10',
  '#162d27',
  '#f5ebdc',
  '#e7ecf5',
];

export const PANEL_MIN_OPACITY = 50;
export const BLUR_MAX = 20;

type PresetValues = Pick<Appearance, 'tint' | 'tintMode' | 'blur' | 'panelOpacity'>;

export const PRESETS: Record<Exclude<PresetId, 'custom'>, PresetValues> = {
  clear: { tint: 0, tintMode: 'dark', blur: 0, panelOpacity: 100 },
  balanced: { tint: 45, tintMode: 'dark', blur: 10, panelOpacity: 88 },
  contrast: { tint: 72, tintMode: 'dark', blur: 16, panelOpacity: 100 },
};

function defaultThemeSettings(): ThemeSettings {
  return {
    id: DEFAULT_DARK_THEME,
    auto: false,
    darkId: DEFAULT_DARK_THEME,
    lightId: DEFAULT_LIGHT_THEME,
    custom: { ...themeById(DEFAULT_DARK_THEME).tokens },
  };
}

export const DEFAULT_APPEARANCE: Appearance = {
  theme: defaultThemeSettings(),
  background: { kind: 'theme', value: 'theme' },
  ...PRESETS.clear,
  preset: 'clear',
};

let resolvedWeatherImage = '/weather/countryside-v1/images/clear/day.webp';
let appliedAppearance: Appearance | null = null;
export function getAppliedAppearance() { return appliedAppearance; }
export function setWeatherBackground(source: string) {
  resolvedWeatherImage = source;
  if (appliedAppearance?.background.kind === 'weather') document.documentElement.style.setProperty('--app-bg-image', `url("${source}")`);
}

const STORAGE_KEY = 'fcc.appearance.v2';
const LEGACY_KEY = 'fcc.appearance.v1';
const BLUR_CACHE_KEY = 'fcc.appearance.blur.v2';

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));

export function isThemeId(value: unknown): value is ThemeId {
  return THEMES.some((theme) => theme.id === value);
}

function isTokens(value: unknown): value is ThemeTokens {
  if (!value || typeof value !== 'object') return false;
  const tokens = value as Partial<ThemeTokens>;
  const required: (keyof ThemeTokens)[] = [
    'bg',
    'bg2',
    'bg3',
    'panel',
    'panel2',
    'panel3',
    'line',
    'lineSoft',
    'text',
    'text2',
    'muted',
    'muted2',
    'accent',
    'accentBright',
    'accentDeep',
    'accent2',
    'onAccent',
    'focus',
    'green',
    'amber',
    'purple',
    'pink',
    'teal',
    'red',
    'bgImage',
  ];
  return required.every((key) => typeof tokens[key] === 'string') && (tokens.mode === 'light' || tokens.mode === 'dark');
}

function normalizeTheme(value: unknown): ThemeSettings {
  const fallback = defaultThemeSettings();
  if (!value || typeof value !== 'object') return fallback;
  const item = value as Partial<ThemeSettings>;
  const themeId = item.id === CUSTOM_THEME_ID ? CUSTOM_THEME_ID : isThemeId(item.id) ? item.id : fallback.id;
  return {
    id: themeId,
    auto: item.auto === true,
    darkId: isThemeId(item.darkId) ? item.darkId : fallback.darkId,
    lightId: isThemeId(item.lightId) ? item.lightId : fallback.lightId,
    custom: isTokens(item.custom) ? { ...item.custom } : fallback.custom,
  };
}

function isAppearance(value: unknown): value is Partial<Appearance> {
  return !!value && typeof value === 'object';
}

/** Reads this device's saved look, falling back to the approved default. */
export function loadAppearance(): Appearance {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Appearance>;
      if (isAppearance(parsed) && parsed.background) {
        return {
          theme: normalizeTheme(parsed.theme),
          background: {
            kind: ['theme', 'builtin', 'gradient', 'solid', 'image', 'weather'].includes(parsed.background.kind)
              ? parsed.background.kind
              : 'theme',
            value: parsed.background.value,
            fit: ['cover', 'contain', 'stretch'].includes(parsed.background.fit ?? '') ? parsed.background.fit : 'cover',
            position: IMAGE_POSITIONS.includes(parsed.background.position as ImagePosition) ? parsed.background.position : 'center',
          },
          tint: clamp(Number(parsed.tint) || 0, 0, 100),
          tintMode: parsed.tintMode === 'light' ? 'light' : 'dark',
          blur: clamp(Number(parsed.blur) || 0, 0, BLUR_MAX),
          panelOpacity: clamp(Number(parsed.panelOpacity) || 100, PANEL_MIN_OPACITY, 100),
          preset: (['clear', 'balanced', 'contrast', 'custom'] as PresetId[]).includes(parsed.preset as PresetId)
            ? (parsed.preset as PresetId)
            : 'custom',
        };
      }
    }

    // Devices that saved a look before themes existed keep their background and
    // readability settings, and start on the scheme they were actually using.
    const legacyRaw = localStorage.getItem(LEGACY_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Partial<Appearance>;
      const theme = normalizeTheme({ ...defaultThemeSettings(), id: 'midnight' });
      return {
        theme,
        background: {
          kind: ['builtin', 'gradient', 'solid', 'image'].includes(legacy.background?.kind ?? '')
            ? (legacy.background!.kind as BackgroundKind)
            : 'theme',
          value: legacy.background?.value ?? 'theme',
        },
        tint: clamp(Number(legacy.tint) || 0, 0, 100),
        tintMode: legacy.tintMode === 'light' ? 'light' : 'dark',
        blur: clamp(Number(legacy.blur) || 0, 0, BLUR_MAX),
        panelOpacity: clamp(Number(legacy.panelOpacity) || 100, PANEL_MIN_OPACITY, 100),
        preset: 'custom',
      };
    }
  } catch {
    return DEFAULT_APPEARANCE;
  }
  return DEFAULT_APPEARANCE;
}

/** Saves this device's look. Throws a readable message when storage is full. */
export function saveAppearance(appearance: Appearance): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance));
  } catch {
    throw new Error('This device has no room to save that appearance. Try a smaller background photo.');
  }
}

/**
 * After an uploaded scene pack is removed, this device's saved look returns to
 * the original pack if it still names the removed one. Other appearance
 * adjustments stay the same. Returns the updated saved look, or null when the
 * saved look did not use that pack. The caller updates the live preview.
 */
export function resetDeviceLookForRemovedPack(packId: string): Appearance | null {
  if (!packId || packId === BUILTIN_SCENE_PACK) return null;
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!raw) return null;
  const saved = loadAppearance();
  if (saved.background.kind !== 'weather' || saved.background.value !== packId) return null;
  const next: Appearance = { ...saved, background: { ...saved.background, value: BUILTIN_SCENE_PACK } };
  try {
    saveAppearance(next);
  } catch {
    return null;
  }
  return next;
}

export function isDefaultAppearance(appearance: Appearance): boolean {
  return (
    appearance.theme.id === DEFAULT_DARK_THEME &&
    !appearance.theme.auto &&
    appearance.background.kind === 'theme' &&
    appearance.tint === 0 &&
    appearance.blur === 0 &&
    appearance.panelOpacity === 100
  );
}

/** Which scheme is showing right now: a built-in, the family's own, or 'custom'. */
export function resolveThemeId(settings: ThemeSettings, prefersDark?: boolean): ThemeChoice {
  if (settings.id === CUSTOM_THEME_ID) return CUSTOM_THEME_ID;
  if (!settings.auto) return settings.id;
  const dark =
    prefersDark ?? (typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)').matches : true);
  return dark ? settings.darkId : settings.lightId;
}

export function resolveThemeTokens(settings: ThemeSettings, prefersDark?: boolean): ThemeTokens {
  const id = resolveThemeId(settings, prefersDark);
  return id === CUSTOM_THEME_ID ? settings.custom : themeById(id).tokens;
}

function backgroundCss(background: Background): { image: string; color: string } {
  if (background.kind === 'weather') return { image: `url("${resolvedWeatherImage}")`, color: 'var(--bg-0)' };
  if (background.kind === 'theme') return { image: 'var(--theme-bg-image)', color: 'var(--bg-0)' };
  if (background.kind === 'solid') return { image: 'none', color: background.value };
  if (background.kind === 'gradient') {
    const option = GRADIENT_BACKGROUNDS.find((item) => item.id === background.value);
    return { image: option?.css ?? GRADIENT_BACKGROUNDS[0]!.css, color: 'transparent' };
  }
  if (background.kind === 'builtin') {
    const option = BUILTIN_BACKGROUNDS.find((item) => item.id === background.value);
    return { image: option?.css ?? BUILTIN_BACKGROUNDS[0]!.css, color: 'transparent' };
  }
  return { image: 'none', color: 'var(--bg-0)' };
}

/** Writes one token set onto <html>, so every component follows in one paint. */
export function applyTheme(settings: ThemeSettings, resolved = resolveThemeId(settings)): void {
  const root = document.documentElement;
  const tokens = resolved === CUSTOM_THEME_ID ? settings.custom : themeById(resolved).tokens;
  const css = tokensToCss(tokens);
  for (const [property, value] of Object.entries(css)) {
    root.style.setProperty(property, value);
  }
  root.dataset.theme = resolved;
  root.dataset.themeMode = tokens.mode;
  const themeColor = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (themeColor) themeColor.content = tokens.bg;
}

/**
 * Pushes a configuration into CSS custom properties. `blurredImage` is the
 * pre-blurred data URL for photo backgrounds; passing the original is also fine
 * (it simply is not blurred).
 */
export function applyAppearance(appearance: Appearance, blurredImage?: string): void {
  const root = document.documentElement;
  const resolved = resolveThemeId(appearance.theme);
  applyTheme(appearance.theme, resolved);
  const tokens = resolveThemeTokens(appearance.theme);
  const forceOpaque = resolved === 'contrast';
  const panelAlpha = forceOpaque ? 1 : clamp(appearance.panelOpacity, PANEL_MIN_OPACITY, 100) / 100;
  const tintAlpha = clamp(appearance.tint, 0, 100) / 100;

  root.style.setProperty('--panel-alpha', String(panelAlpha));
  // Chrome keeps a little more body than panels so navigation stays legible.
  root.style.setProperty('--chrome-alpha', String(Math.max(0.55, panelAlpha)));

  const base = backgroundCss(appearance.background);
  if (appearance.background.kind === 'image') {
    const source = blurredImage ?? appearance.background.value;
    root.style.setProperty('--app-bg-image', `url("${source}")`);
  } else {
    root.style.setProperty('--app-bg-image', base.image);
  }
  root.style.setProperty('--app-bg-color', appearance.background.kind === 'image' ? 'var(--bg-0)' : base.color);
  root.style.setProperty('--app-bg-size', ['image','weather'].includes(appearance.background.kind) ? (appearance.background.fit === 'stretch' ? '100% 100%' : appearance.background.fit ?? 'cover') : 'cover');
  root.style.setProperty('--app-bg-position', appearance.background.position ?? 'center');
  root.style.setProperty(
    '--app-scrim',
    tintAlpha === 0
      ? 'transparent'
      : appearance.tintMode === 'light'
        ? `rgba(${tokens.mode === 'light' ? '255, 252, 246' : '232, 238, 250'}, ${tintAlpha.toFixed(2)})`
        : `rgba(${tokens.mode === 'light' ? '60, 50, 42' : '3, 7, 18'}, ${tintAlpha.toFixed(2)})`,
  );
  root.dataset.appearance = appearance.background.kind;
  appliedAppearance = appearance;
  window.dispatchEvent(new CustomEvent('fcc:appearance', { detail: appearance }));
}

/* ----------------------------- theme validation ---------------------------- */

/** Blocking problems with a custom scheme: unreadable body or button text. */
export function themeBlockers(theme: ThemeSettings): string[] {
  if (theme.id !== CUSTOM_THEME_ID) return [];
  return blockingContrastIssues(theme.custom).map(
    (issue) => `${issue.label} is ${issue.ratio}:1 — needs at least ${issue.minimum}:1.`,
  );
}

/** Softer advice: muted text, accent and focus ring contrast. */
export function themeWarnings(theme: ThemeSettings): string[] {
  if (theme.id !== CUSTOM_THEME_ID) return [];
  return contrastIssues(theme.custom)
    .filter((issue) => !issue.blocking)
    .map((issue) => `${issue.label} is ${issue.ratio}:1 — aim for at least ${issue.minimum}:1.`);
}

/** Readable client-side checks — never hide a contrast problem. */
export function appearanceWarnings(appearance: Appearance): string[] {
  const warnings: string[] = [];
  if (appearance.background.kind === 'image' && appearance.tint < 25) {
    warnings.push('A photo with little or no tint can make white text hard to read. 30% or more is comfortable.');
  }
  if (appearance.tintMode === 'light' && resolveThemeTokens(appearance.theme).mode !== 'light') {
    warnings.push('A light tint brightens the background behind dark theme text. Use a dark tint, or a light theme.');
  }
  if (appearance.panelOpacity < 70 && appearance.tint < 40) {
    warnings.push('Very transparent panels over a busy background reduce contrast. Increase the tint or the panel opacity.');
  }
  if (appearance.panelOpacity < 70 && appearance.background.kind === 'theme' && resolveThemeTokens(appearance.theme).mode === 'light') {
    warnings.push('Translucent cream panels pick up whatever is behind them. 85% or more keeps text crisp in a light theme.');
  }
  return warnings;
}

/** Re-applies the look when the device switches between light and dark. */
let autoListenerAttached = false;
let sharedAppearance: Appearance | undefined;
let appearanceGeneration = 0;

function watchAutomaticTheme(): void {
  if (autoListenerAttached || typeof window === 'undefined' || !window.matchMedia) return;
  autoListenerAttached = true;
  const query = window.matchMedia('(prefers-color-scheme: dark)');
  const onChange = () => {
    const saved = sharedAppearance ?? loadAppearance();
    if (saved.theme.auto) applyAppearance(saved);
  };
  query.addEventListener('change', onChange);
}

/* ------------------------------ image pipeline ---------------------------- */

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('That file could not be read as an image.'));
    image.src = source;
  });
}

function drawScaled(image: HTMLImageElement, maxSide: number): HTMLCanvasElement {
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot process images.');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** Average brightness of a photo, 0 (black) – 1 (white). */
function averageLuminance(image: HTMLImageElement): number {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 18;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return 0.3;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  let total = 0;
  for (let index = 0; index < data.length; index += 4) {
    total += (0.2126 * data[index]! + 0.7152 * data[index + 1]! + 0.0722 * data[index + 2]!) / 255;
  }
  return total / (data.length / 4);
}

const MAX_STORED_BYTES = MAX_BACKGROUND_DATA_URL; // ≈1.35 MB once base64 is decoded

/**
 * Prefer WebP for photographs: it is materially smaller than JPEG at the same
 * visual quality and is supported by the Chromium engine in current Tizen TVs.
 * Older Safari canvas implementations return a PNG from toDataURL, so use JPEG
 * as the compatible fallback rather than silently storing a much larger PNG.
 */
function encodePhoto(canvas: HTMLCanvasElement, quality: number): string {
  const webp = canvas.toDataURL('image/webp', quality);
  return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', quality);
}

/**
 * Uploaded backgrounds are per-device. A 4K desktop/laptop can use a 4K master,
 * while a 1080p television should not pay to decode one: Samsung's UHD web app
 * surface is still 1920×1080. Keep the size decision at the device doing the
 * upload, so the image stays useful where it is shown and does not bloat the
 * household server or the TV's local storage.
 */
function backgroundTargetEdge(): number {
  if (typeof window === 'undefined') return 1920;
  const dpr = window.devicePixelRatio || 1;
  const viewport = Math.max(window.innerWidth || 0, window.screen?.width || 0);
  const physicalWidth = viewport * dpr;
  if (physicalWidth >= 3000) return 3840;
  if (physicalWidth >= 2200) return 2560;
  return 1920;
}

/**
 * Downscales an uploaded photo to a sensible background size, re-encodes it as
 * WebP (JPEG fallback) and reports how dark it is so the tint can be chosen
 * sensibly. Large displays get only the detail they can actually use.
 */
export async function optimizeImage(file: File): Promise<{ dataUrl: string; luminance: number }> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image file (JPEG, PNG or WebP).');
  if (file.size > 25 * 1024 * 1024) throw new Error('That photo is very large. Try one under 25 MB.');

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImage(objectUrl);
    const target = backgroundTargetEdge();
    const steps: readonly (readonly [number, number])[] =
      target >= 3000
        ? [[3840, 0.7], [3200, 0.68], [2560, 0.64], [1920, 0.6]]
        : target >= 2200
          ? [[2560, 0.78], [2048, 0.74], [1600, 0.68], [1280, 0.62]]
          : [[1920, 0.78], [1600, 0.72], [1280, 0.64]];

    let dataUrl = '';
    for (const [maxSide, quality] of steps) {
      dataUrl = encodePhoto(drawScaled(image, maxSide), quality);
      if (dataUrl.length <= MAX_STORED_BYTES) break;
    }
    if (!dataUrl || dataUrl.length > MAX_STORED_BYTES) {
      throw new Error('That photo does not compress well. Try a smaller or simpler image.');
    }
    return { dataUrl, luminance: averageLuminance(image) };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Cheap, TV-friendly blur: shrink the picture a lot, then scale it back up with
 * smoothing. One JPEG is produced per strength and cached, so the television
 * never runs a live blur filter while the family is using it.
 */
export async function bakeBlur(dataUrl: string, strength: number): Promise<string> {
  const safeStrength = clamp(strength, 0, BLUR_MAX);
  if (safeStrength === 0) return dataUrl;

  const image = await loadImage(dataUrl);
  const smallWidth = Math.max(24, Math.round(1500 / (safeStrength + 1)));
  const small = drawScaled(image, smallWidth);

  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = Math.max(1, Math.round((1600 * small.height) / small.width));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot process images.');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(small, 0, 0, canvas.width, canvas.height);
  // Blur is intentionally soft; 1600px is plenty even on a 4K panel and avoids
  // a second full-resolution image in local storage.
  return encodePhoto(canvas, 0.72);
}

interface BlurCache {
  source: string;
  strength: number;
  dataUrl: string;
}

export function readBlurCache(): BlurCache | null {
  try {
    const raw = localStorage.getItem(BLUR_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BlurCache;
    return typeof parsed?.dataUrl === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function writeBlurCache(cache: BlurCache): void {
  try {
    localStorage.setItem(BLUR_CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* the cache is an optimisation; losing it only costs one re-bake */
  }
}

export function clearBlurCache(): void {
  try {
    localStorage.removeItem(BLUR_CACHE_KEY);
  } catch {
    /* ignore */
  }
}

const previewCache = new Map<string, string>();

/** Resolves the image actually shown for a configuration (baked when blurred). */
export async function resolveBackgroundImage(appearance: Appearance): Promise<string | undefined> {
  if (appearance.background.kind !== 'image') return undefined;
  const source = appearance.background.value;
  if (!source) return undefined;
  if (appearance.blur === 0) return source;

  const key = `${appearance.blur}|${source.length}|${source.slice(-64)}`;
  const cached = previewCache.get(key);
  if (cached) return cached;

  const disk = readBlurCache();
  if (disk && disk.source === source && disk.strength === appearance.blur) {
    previewCache.set(key, disk.dataUrl);
    return disk.dataUrl;
  }

  const baked = await bakeBlur(source, appearance.blur);
  previewCache.set(key, baked);
  if (previewCache.size > 8) previewCache.delete(previewCache.keys().next().value as string);
  return baked;
}

/** Applies the saved look at startup, then finishes any missing blur bake. */
export async function bootstrapAppearance(managed?: Appearance): Promise<void> {
  const generation = ++appearanceGeneration;
  sharedAppearance = managed;
  const appearance = managed ?? loadAppearance();
  applyTheme(appearance.theme);
  watchAutomaticTheme();
  const cache = readBlurCache();
  const usable =
    appearance.background.kind === 'image' &&
    cache &&
    cache.strength === appearance.blur &&
    cache.source === appearance.background.value
      ? cache.dataUrl
      : undefined;

  applyAppearance(appearance, usable);
  if (appearance.background.kind === 'image' && appearance.blur > 0 && !usable) {
    try {
      const baked = await bakeBlur(appearance.background.value, appearance.blur);
      if (generation !== appearanceGeneration) return;
      applyAppearance(appearance, baked);
      writeBlurCache({ source: appearance.background.value, strength: appearance.blur, dataUrl: baked });
    } catch {
      if (generation !== appearanceGeneration) return;
      applyAppearance(appearance, appearance.background.value);
    }
  }
}

export function deviceLabel(): string {
  const mode = document.documentElement.dataset.mode;
  if (mode === 'tv') return 'this television';
  if (window.matchMedia('(max-width: 640px)').matches) return 'this phone';
  if (window.matchMedia('(max-width: 1000px)').matches) return 'this tablet';
  return 'this computer';
}
