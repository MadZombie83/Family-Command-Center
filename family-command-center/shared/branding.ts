/**
 * White-label identity for one installation.
 *
 * Branding is deliberately separate from household records and from permissions:
 * it describes the product the family sees, not the people using it or what they
 * are allowed to do. The same shape is used by the server (storage, validation,
 * export) and the browser (preview, uploads, rendering), so there is one
 * definition of a valid brand rather than two drifting copies.
 */

export type BrandFont = 'system' | 'inter' | 'serif' | 'hyperlegible';

export interface Branding {
  /** The product name: the header, login card, tab title and PWA all use it. */
  appName: string;
  /** Short line under the name on the welcome screen. */
  tagline: string;
  /** Longer welcome sentence, shown above the profile picker. */
  welcomeMessage: string;
  /** Dashboard greeting. `{name}` and `{household}` are replaced per visitor. */
  dashboardGreeting: string;
  /** Square mark for the header, login and notifications. Data URL or null. */
  logo: string | null;
  /** Launcher/home icon. Data URL or null; the built-in icon is the fallback. */
  icon: string | null;
  /** Welcome backdrop. Data URL or null. */
  splash: string | null;
  font: BrandFont;
  /** Show "Family Command Center" as the product credit. Off for resale. */
  showAttribution: boolean;
}

export const DEFAULT_BRANDING: Branding = {
  appName: 'Family Command Center',
  tagline: 'Organize Home. Together.',
  welcomeMessage: 'One family. One organized household. Every screen.',
  dashboardGreeting: 'Welcome home, {name}',
  logo: null,
  icon: null,
  splash: null,
  font: 'inter',
  showAttribution: true,
};

export const PRODUCT_NAME = 'Family Command Center';

/** Limits that both the browser and the server enforce. */
export const BRANDING_LIMITS = {
  appName: 40,
  tagline: 100,
  welcomeMessage: 260,
  dashboardGreeting: 90,
  /** Decoded bytes, not base64 length. */
  logoBytes: 400_000,
  iconBytes: 300_000,
  splashBytes: 1_400_000,
} as const;

export interface FontOption {
  id: BrandFont;
  label: string;
  description: string;
  stack: string;
  /** Bundled font family, when the choice is not the system stack. */
  family?: string;
}

export const FONT_OPTIONS: FontOption[] = [
  {
    id: 'system',
    label: 'System UI',
    description: 'The device’s own interface font. Nothing to download, fastest on a TV.',
    stack: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif",
  },
  {
    id: 'inter',
    label: 'Inter',
    description: 'Neutral, even letters — the default look of the app. SIL Open Font License.',
    stack: "'Inter Variable', 'Inter', system-ui, -apple-system, 'Segoe UI', Roboto, Arial, sans-serif",
    family: 'Inter Variable',
  },
  {
    id: 'serif',
    label: 'Source Serif',
    description: 'Warmer, book-like headings. SIL Open Font License.',
    stack: "'Source Serif 4 Variable', 'Source Serif 4', Georgia, 'Times New Roman', serif",
    family: 'Source Serif 4 Variable',
  },
  {
    id: 'hyperlegible',
    label: 'Atkinson Hyperlegible',
    description: 'Letterforms designed for low vision. SIL Open Font License.',
    stack: "'Atkinson Hyperlegible Next Variable', 'Atkinson Hyperlegible Next', 'Atkinson Hyperlegible', system-ui, sans-serif",
    family: 'Atkinson Hyperlegible Next Variable',
  },
];

export function fontOption(font: BrandFont): FontOption {
  return FONT_OPTIONS.find((option) => option.id === font) ?? FONT_OPTIONS[0]!;
}

/** True for the raster formats we accept. SVG is excluded on purpose. */
export function isImageDataUrl(value: string): boolean {
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/.test(value);
}

export function imageBytes(value: string): number {
  const comma = value.indexOf(',');
  if (comma < 0) return 0;
  return Math.floor((value.length - comma - 1) * 0.75);
}

/**
 * Checks the file signature as well as the MIME label, so a renamed HTML file
 * cannot be stored as a "logo" and served back into a page.
 */
export function imageSignature(value: string): 'png' | 'jpeg' | 'webp' | null {
  const comma = value.indexOf(',');
  if (comma < 0) return null;
  let head = '';
  try {
    head = atob(value.slice(comma + 1, comma + 33));
  } catch {
    return null;
  }
  const bytes = Array.from(head, (character) => character.charCodeAt(0));
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'webp';
  return null;
}

/** Fills `{name}` / `{household}` and tidies empty punctuation. */
export function renderGreeting(template: string, values: { name?: string; household?: string }): string {
  const text = template
    .replace(/\{name\}/gi, values.name ?? '')
    .replace(/\{household\}/gi, values.household ?? '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.!?])/g, '$1')
    .trim();
  return text.replace(/,\s*$/, '') || DEFAULT_BRANDING.dashboardGreeting.replace(', {name}', '');
}

/** Normalises partial or older stored branding without trusting its shape. */
export function normalizeBranding(value: unknown): Branding {
  const raw = (value ?? {}) as Partial<Branding>;
  const text = (input: unknown, fallback: string, max: number) =>
    typeof input === 'string' ? input.trim().slice(0, max) : fallback;
  const font: BrandFont = FONT_OPTIONS.some((option) => option.id === raw.font) ? (raw.font as BrandFont) : 'system';
  const image = (input: unknown): string | null => (typeof input === 'string' && isImageDataUrl(input) ? input : null);
  return {
    appName: text(raw.appName, DEFAULT_BRANDING.appName, BRANDING_LIMITS.appName) || DEFAULT_BRANDING.appName,
    tagline: text(raw.tagline, DEFAULT_BRANDING.tagline, BRANDING_LIMITS.tagline),
    welcomeMessage: text(raw.welcomeMessage, DEFAULT_BRANDING.welcomeMessage, BRANDING_LIMITS.welcomeMessage),
    dashboardGreeting: text(raw.dashboardGreeting, DEFAULT_BRANDING.dashboardGreeting, BRANDING_LIMITS.dashboardGreeting),
    logo: image(raw.logo),
    icon: image(raw.icon),
    splash: image(raw.splash),
    font,
    showAttribution: raw.showAttribution !== false,
  };
}
