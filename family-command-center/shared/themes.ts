/**
 * Colour schemes for the household.
 *
 * Every theme fills the same token set, and every component reads those tokens
 * instead of a literal colour, so a theme is a data change rather than a CSS
 * change. A custom theme uses exactly the same shape, which is what keeps the
 * editor honest: whatever the family picks runs through the same contrast checks
 * as the built-in schemes.
 */

export interface ThemeTokens {
  /** Page background, and the two surface tones above it. */
  bg: string;
  bg2: string;
  bg3: string;
  /** Card/panel surfaces. */
  panel: string;
  panel2: string;
  panel3: string;
  /** Borders. */
  line: string;
  lineSoft: string;
  /** Type. */
  text: string;
  text2: string;
  muted: string;
  muted2: string;
  /** The two brand accents and their variations. */
  accent: string;
  accentBright: string;
  accentDeep: string;
  accent2: string;
  /** Text drawn on top of the accent (buttons, badges). */
  onAccent: string;
  /** Keyboard/remote focus ring. */
  focus: string;
  /** Module colours. Chores are green, bills amber, groceries purple… */
  green: string;
  amber: string;
  purple: string;
  pink: string;
  teal: string;
  red: string;
  /** Decorative gradient behind the app when the background follows the theme. */
  bgImage: string;
  mode: 'dark' | 'light';
}

export type ThemeId = 'slate' | 'warm' | 'forest' | 'sunset' | 'midnight' | 'contrast';

export interface Theme {
  id: ThemeId;
  label: string;
  description: string;
  tokens: ThemeTokens;
  /** High-contrast panels are always solid, whatever the opacity slider says. */
  forceOpaque?: boolean;
}

const slate: ThemeTokens = {
  bg: '#202832',
  bg2: '#344A53',
  bg3: '#2A343E',
  panel: '#283440',
  panel2: '#2F3C46',
  panel3: '#242F39',
  line: '#3C4B54',
  lineSoft: '#33414A',
  text: '#DDE7E8',
  text2: '#C3D2D5',
  muted: '#9FB0B4',
  muted2: '#7F9297',
  accent: '#46ADA7',
  accentBright: '#7FCFC8',
  accentDeep: '#2F8B86',
  accent2: '#C2A06A',
  onAccent: '#0E2624',
  focus: '#8FE3DC',
  green: '#62B08A',
  amber: '#D2A45F',
  purple: '#9C86C9',
  pink: '#C97C9E',
  teal: '#5FBFC4',
  red: '#E0726A',
  bgImage:
    'radial-gradient(900px 520px at 82% -6%, rgba(70,173,167,.16), transparent 62%),' +
    'radial-gradient(760px 460px at 8% 4%, rgba(194,160,106,.10), transparent 60%),' +
    'linear-gradient(180deg,#26313B 0%,#202832 52%,#1B222B 100%)',
  mode: 'dark',
};

const warm: ThemeTokens = {
  bg: '#F5EBDC',
  bg2: '#EFE2CE',
  bg3: '#E9DAC3',
  panel: '#FBF4E8',
  panel2: '#F3E7D5',
  panel3: '#FFF9F0',
  line: '#DCCDB6',
  lineSoft: '#E7DAC6',
  text: '#55483F',
  text2: '#6E5F53',
  muted: '#74675B',
  muted2: '#70645A',
  accent: '#9BAB87',
  accentBright: '#66755A',
  accentDeep: '#6E7F5C',
  accent2: '#C97C63',
  onAccent: '#20301F',
  focus: '#A85C44',
  green: '#7F9068',
  amber: '#C08A4E',
  purple: '#A97C88',
  pink: '#C0778A',
  teal: '#6E9A8F',
  red: '#B4574C',
  bgImage:
    'radial-gradient(820px 480px at 84% -6%, rgba(155,171,135,.30), transparent 64%),' +
    'radial-gradient(700px 420px at 6% 2%, rgba(201,124,99,.14), transparent 60%),' +
    'linear-gradient(180deg,#F8F0E3 0%,#F5EBDC 55%,#EFE2CE 100%)',
  mode: 'light',
};

const forest: ThemeTokens = {
  bg: '#162D27',
  bg2: '#365A47',
  bg3: '#1E3A31',
  panel: '#1D3A31',
  panel2: '#24463A',
  panel3: '#19332B',
  line: '#35594A',
  lineSoft: '#2B4A3E',
  text: '#E8E5D8',
  text2: '#CFD2C2',
  muted: '#A9B7A9',
  muted2: '#8A9C8B',
  accent: '#C9AD72',
  accentBright: '#E2CB96',
  accentDeep: '#A88C52',
  accent2: '#7FA98C',
  onAccent: '#1B2A21',
  focus: '#E6D3A3',
  green: '#8FBF94',
  amber: '#C9AD72',
  purple: '#A98FB5',
  pink: '#C88F94',
  teal: '#77B5A4',
  red: '#D98074',
  bgImage:
    'radial-gradient(900px 520px at 80% -8%, rgba(201,173,114,.16), transparent 62%),' +
    'radial-gradient(720px 460px at 10% 6%, rgba(127,169,140,.16), transparent 60%),' +
    'linear-gradient(180deg,#1B352D 0%,#162D27 55%,#112420 100%)',
  mode: 'dark',
};

const sunset: ThemeTokens = {
  bg: '#33243E',
  bg2: '#6F487B',
  bg3: '#3D2C4A',
  panel: '#3D2C4A',
  panel2: '#4A3558',
  panel3: '#372641',
  line: '#5D4269',
  lineSoft: '#4C3657',
  text: '#F3EAF0',
  text2: '#DCCFDF',
  muted: '#C0AEC4',
  muted2: '#A491A9',
  accent: '#D88870',
  accentBright: '#F0A48C',
  accentDeep: '#B26752',
  accent2: '#EFC68A',
  onAccent: '#2E1F26',
  focus: '#F5C09E',
  green: '#9CC08F',
  amber: '#EFC68A',
  purple: '#C79BD8',
  pink: '#E39AB4',
  teal: '#9BC7C9',
  red: '#EE8F7C',
  bgImage:
    'radial-gradient(900px 540px at 84% -4%, rgba(216,136,112,.22), transparent 62%),' +
    'radial-gradient(780px 480px at 10% 0%, rgba(111,72,123,.55), transparent 66%),' +
    'linear-gradient(180deg,#3B2946 0%,#33243E 55%,#2A1D33 100%)',
  mode: 'dark',
};

/** The design as originally approved: deep navy and electric blue. */
const midnight: ThemeTokens = {
  bg: '#050b18',
  bg2: '#071127',
  bg3: '#0a1730',
  panel: '#0d1f40',
  panel2: '#081427',
  panel3: '#0a1932',
  line: '#16305c',
  lineSoft: '#122644',
  text: '#eef4ff',
  text2: '#b3c4e0',
  muted: '#8496b8',
  muted2: '#6b7d9f',
  accent: '#3b82f6',
  accentBright: '#60a5fa',
  accentDeep: '#1d4ed8',
  accent2: '#8b5cf6',
  onAccent: '#ffffff',
  focus: '#93c5fd',
  green: '#22c55e',
  amber: '#f5a524',
  purple: '#8b5cf6',
  pink: '#ec4899',
  teal: '#22d3ee',
  red: '#ef4444',
  bgImage:
    'radial-gradient(1200px 600px at 78% -8%, rgba(59,130,246,.18), transparent 62%),' +
    'radial-gradient(900px 500px at 12% 8%, rgba(124,58,237,.14), transparent 60%),' +
    'linear-gradient(180deg,#071127 0%,#050b18 55%,#040913 100%)',
  mode: 'dark',
};

const contrast: ThemeTokens = {
  bg: '#000000',
  bg2: '#0A0A0A',
  bg3: '#111111',
  panel: '#000000',
  panel2: '#0D0D0D',
  panel3: '#000000',
  line: '#8A8A8A',
  lineSoft: '#5E5E5E',
  text: '#FFFFFF',
  text2: '#F2F2F2',
  muted: '#D6D6D6',
  muted2: '#BFBFBF',
  accent: '#FFD400',
  accentBright: '#FFE45C',
  accentDeep: '#D4AE00',
  accent2: '#00E5FF',
  onAccent: '#000000',
  focus: '#FFFFFF',
  green: '#66FF9C',
  amber: '#FFD400',
  purple: '#C9A6FF',
  pink: '#FF9FCB',
  teal: '#66F0FF',
  red: '#FF7B6B',
  bgImage: 'linear-gradient(180deg,#000000 0%,#000000 100%)',
  mode: 'dark',
};

export const THEMES: Theme[] = [
  {
    id: 'slate',
    label: 'Modern Slate',
    description: 'Charcoal and slate with a quiet teal accent. The default dark look.',
    tokens: slate,
  },
  {
    id: 'warm',
    label: 'Warm Home',
    description: 'Cream and warm neutrals with sage and terracotta. The default light look.',
    tokens: warm,
  },
  {
    id: 'forest',
    label: 'Forest',
    description: 'Deep greens, earth tones and soft gold.',
    tokens: forest,
  },
  {
    id: 'sunset',
    label: 'Sunset',
    description: 'Plum and coral with a warm gold highlight.',
    tokens: sunset,
  },
  {
    id: 'midnight',
    label: 'Midnight Blue',
    description: 'The original design: deep navy with electric blue.',
    tokens: midnight,
  },
  {
    id: 'contrast',
    label: 'High Contrast',
    description: 'Black, white and yellow for the strongest possible legibility.',
    tokens: contrast,
    forceOpaque: true,
  },
];

export const CUSTOM_THEME_ID = 'custom';

export function themeById(id: ThemeId): Theme {
  return THEMES.find((theme) => theme.id === id) ?? THEMES[0]!;
}

/* ------------------------------- colour maths ------------------------------ */

function parseHex(hex: string): { r: number; g: number; b: number } {
  const value = hex.trim().replace('#', '');
  const full =
    value.length === 3
      ? value
          .split('')
          .map((char) => char + char)
          .join('')
      : value.padEnd(6, '0').slice(0, 6);
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16),
  };
}

export function isHexColor(value: string): boolean {
  return /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(value.trim());
}

function toHex(value: number): string {
  return Math.max(0, Math.min(255, Math.round(value))).toString(16).padStart(2, '0');
}

/** Mixes a colour toward black (amount 0–1), for pressed/hover tones. */
export function shade(hex: string, amount: number): string {
  const { r, g, b } = parseHex(hex);
  return `#${toHex(r * (1 - amount))}${toHex(g * (1 - amount))}${toHex(b * (1 - amount))}`;
}

/** Mixes a colour toward white (amount 0–1), for text on dark tinted surfaces. */
export function tint(hex: string, amount: number): string {
  const { r, g, b } = parseHex(hex);
  return `#${toHex(r + (255 - r) * amount)}${toHex(g + (255 - g) * amount)}${toHex(b + (255 - b) * amount)}`;
}

/** Mixes a transparent colour over an opaque one, for tinted status surfaces. */
function blend(foreground: string, background: string, alpha: number): string {
  const fg = parseHex(foreground);
  const bg = parseHex(background);
  return `#${toHex(fg.r * alpha + bg.r * (1 - alpha))}${toHex(fg.g * alpha + bg.g * (1 - alpha))}${toHex(fg.b * alpha + bg.b * (1 - alpha))}`;
}

/** The text colour used on a tinted status chip for a module colour. */
export function statusTextColor(hex: string, mode: 'dark' | 'light'): string {
  return mode === 'light' ? shade(hex, 0.34) : tint(hex, 0.45);
}

/**
 * The neutral event row surface blended over a panel, matching the CSS
 * `--event-surface` overlay. Used to test marker contrast on the colour the
 * marker is actually drawn against.
 */
export function eventSurfaceHex(tokens: ThemeTokens, base: 'panel' | 'panel2' = 'panel2'): string {
  return tokens.mode === 'light'
    ? blend('#55483f', tokens[base], 0.055)
    : blend('#ffffff', tokens[base], 0.06);
}

/**
 * A display-safe marker colour for a user-defined category or feed.
 *
 * The stored colour is never rewritten. Dark themes lighten a marker toward
 * white and light themes darken it toward black until the marker clears 3:1
 * against every supplied backdrop (or, by default, the active mode's default
 * theme panels and blended event surface), so event bars stay distinguishable
 * in every supported theme. Neutral text carries the title, so the marker is
 * never the only cue.
 */
export function eventAccentColor(
  hex: string,
  mode: 'dark' | 'light',
  backdrops?: string | readonly string[],
): string {
  let out = isHexColor(hex) ? hex.trim() : '#38bdf8';
  const fallback = themeById(mode === 'light' ? DEFAULT_LIGHT_THEME : DEFAULT_DARK_THEME).tokens;
  const surfaces =
    backdrops === undefined
      ? [fallback.panel, fallback.panel2, eventSurfaceHex(fallback, 'panel2')]
      : (typeof backdrops === 'string' ? [backdrops] : backdrops).filter((item) => isHexColor(item));
  if (surfaces.length === 0) surfaces.push(eventSurfaceHex(fallback, 'panel2'));
  const weakest = () => Math.min(...surfaces.map((surface) => contrastRatio(out, surface)));
  for (let step = 0; step < 24 && weakest() < 3; step++) {
    out = mode === 'light' ? shade(out, 0.07) : tint(out, 0.09);
  }
  return out;
}

/** The black or white that reads best on a colour, used for button text. */
export function bestTextOn(background: string): string {
  return contrastRatio('#000000', background) >= contrastRatio('#ffffff', background) ? '#000000' : '#ffffff';
}

export function hexToRgbTriple(hex: string): string {
  const { r, g, b } = parseHex(hex);
  return `${r}, ${g}, ${b}`;
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const { r, g, b } = parseHex(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast ratio, 1–21. */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const light = Math.max(la, lb);
  const dark = Math.min(la, lb);
  return (light + 0.05) / (dark + 0.05);
}

export interface ContrastIssue {
  label: string;
  ratio: number;
  minimum: number;
  blocking: boolean;
}

/** Body text must clear 4.5:1; accents and the focus ring must clear 3:1. */
export function contrastIssues(tokens: ThemeTokens): ContrastIssue[] {
  const issues: ContrastIssue[] = [];
  const push = (label: string, ratio: number, minimum: number, blocking: boolean) => {
    if (ratio + 0.001 >= minimum) return;
    issues.push({ label, ratio: Math.round(ratio * 100) / 100, minimum, blocking });
  };
  push('Text on the background', contrastRatio(tokens.text, tokens.bg), 4.5, true);
  push('Secondary text on cards', contrastRatio(tokens.text2, tokens.panel), 4.5, true);
  push('Muted text on cards', contrastRatio(tokens.muted, tokens.panel), 3, false);
  push('Accent on the background', contrastRatio(tokens.accent, tokens.bg), 3, false);
  push('Button text on the accent', contrastRatio(tokens.onAccent, tokens.accent), 3, true);
  push('Focus ring on cards', contrastRatio(tokens.focus, tokens.panel), 3, false);
  const statusColours: [string, string, string, number][] = [
    ['Done status text', tokens.green, tokens.green, 0.18],
    ['Overdue status text', tokens.red, tokens.red, 0.18],
    ['Warning status text', tokens.amber, tokens.amber, 0.18],
    ['Approval status text', tokens.purple, tokens.purple, 0.18],
    // The info chip uses the accent tint but the teal text token.
    ['Info status text', tokens.teal, tokens.accent, 0.18],
  ];
  for (const [label, textColour, tintColour, alpha] of statusColours) {
    push(
      label,
      contrastRatio(statusTextColor(textColour, tokens.mode), blend(tintColour, tokens.panel, alpha)),
      4.5,
      true,
    );
  }
  return issues;
}

export function blockingContrastIssues(tokens: ThemeTokens): ContrastIssue[] {
  return contrastIssues(tokens).filter((issue) => issue.blocking);
}

/**
 * Maps a token set onto CSS custom properties. The rgb triples exist so panels
 * and rails can carry the per-device opacity without colour-mix support.
 */
export function tokensToCss(tokens: ThemeTokens): Record<string, string> {
  // Status text needs 4.5:1 on its tinted background. Dark themes lighten the
  // module colour toward white; light themes darken it toward black.
  const statusText = (hex: string) => statusTextColor(hex, tokens.mode);
  return {
    '--bg-0': tokens.bg,
    '--bg-1': tokens.bg2,
    '--bg-2': tokens.bg3,
    '--panel-1': tokens.panel,
    '--panel-2': tokens.panel2,
    '--panel-3': tokens.panel3,
    '--panel-rgb': hexToRgbTriple(tokens.panel),
    '--panel-2-rgb': hexToRgbTriple(tokens.panel2),
    '--rail-rgb': hexToRgbTriple(tokens.bg2),
    '--line': tokens.line,
    '--line-soft': tokens.lineSoft,
    '--text': tokens.text,
    '--text-2': tokens.text2,
    '--muted': tokens.muted,
    '--muted-2': tokens.muted2,
    '--accent': tokens.accent,
    '--accent-rgb': hexToRgbTriple(tokens.accent),
    '--accent-bright': tokens.accentBright,
    '--accent-deep': tokens.accentDeep,
    '--accent-2': tokens.accent2,
    '--accent-2-rgb': hexToRgbTriple(tokens.accent2),
    '--on-accent': tokens.onAccent,
    '--focus': tokens.focus,
    '--green': tokens.green,
    '--green-rgb': hexToRgbTriple(tokens.green),
    '--green-deep': shade(tokens.green, 0.34),
    '--amber': tokens.amber,
    '--amber-rgb': hexToRgbTriple(tokens.amber),
    '--purple': tokens.purple,
    '--purple-rgb': hexToRgbTriple(tokens.purple),
    '--pink': tokens.pink,
    '--pink-rgb': hexToRgbTriple(tokens.pink),
    '--teal': tokens.teal,
    '--teal-rgb': hexToRgbTriple(tokens.teal),
    '--red': tokens.red,
    '--red-rgb': hexToRgbTriple(tokens.red),
    '--green-bright': statusText(tokens.green),
    '--purple-bright': statusText(tokens.purple),
    '--amber-bright': statusText(tokens.amber),
    '--teal-bright': statusText(tokens.teal),
    '--red-bright': statusText(tokens.red),
    '--blue': tokens.accent,
    '--blue-bright': tokens.accentBright,
    '--blue-deep': tokens.accentDeep,
    '--purple-deep': tokens.accentDeep,
    '--amber-deep': tokens.amber,
    '--theme-bg-image': tokens.bgImage,
    '--surface-1': tokens.mode === 'light' ? 'rgba(85, 72, 63, 0.05)' : 'rgba(255, 255, 255, 0.04)',
    '--surface-2': tokens.mode === 'light' ? 'rgba(85, 72, 63, 0.08)' : 'rgba(255, 255, 255, 0.06)',
    '--surface-3': tokens.mode === 'light' ? 'rgba(85, 72, 63, 0.12)' : 'rgba(255, 255, 255, 0.09)',
    '--surface-strong': tokens.mode === 'light' ? 'rgba(85, 72, 63, 0.16)' : 'rgba(255, 255, 255, 0.14)',
    '--shadow-panel':
      tokens.mode === 'light'
        ? '0 14px 30px -22px rgba(85, 72, 63, 0.55), inset 0 1px 0 rgba(255, 255, 255, 0.8)'
        : '0 18px 40px -28px rgba(0, 0, 0, 0.9), inset 0 1px 0 rgba(255, 255, 255, 0.03)',
    '--shadow-float':
      tokens.mode === 'light'
        ? '0 26px 50px -26px rgba(85, 72, 63, 0.45)'
        : '0 30px 60px -30px rgba(0, 0, 0, 0.85)',
    '--overlay-veil': tokens.mode === 'light' ? 'rgba(255, 252, 246, 0.72)' : 'rgba(6, 10, 18, 0.72)',
    // Neutral event surfaces: the category or member colour stays on the
    // leading bar and dots, never as a full-block fill.
    '--event-surface': tokens.mode === 'light' ? 'rgba(85, 72, 63, 0.055)' : 'rgba(255, 255, 255, 0.06)',
    '--event-surface-hover': tokens.mode === 'light' ? 'rgba(85, 72, 63, 0.1)' : 'rgba(255, 255, 255, 0.1)',
  };
}

export const DEFAULT_DARK_THEME: ThemeId = 'slate';
export const DEFAULT_LIGHT_THEME: ThemeId = 'warm';

export const THEME_OPTIONS = THEMES.map((theme) => ({ id: theme.id, label: theme.label }));
