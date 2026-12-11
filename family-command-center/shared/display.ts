import { z } from 'zod';

/** Same data-URL budget for the photo editor and shared TV appearance. */
export const MAX_BACKGROUND_DATA_URL = 1_800_000;

const themeId = z.enum(['slate', 'warm', 'forest', 'sunset', 'midnight', 'contrast']);
const color = z.string().regex(/^#[\da-f]{6}$/i);
const tokenKeys = ['bg', 'bg2', 'bg3', 'panel', 'panel2', 'panel3', 'line', 'lineSoft', 'text', 'text2', 'muted', 'muted2', 'accent', 'accentBright', 'accentDeep', 'accent2', 'onAccent', 'focus', 'green', 'amber', 'purple', 'pink', 'teal', 'red'] as const;
const colors = Object.fromEntries(tokenKeys.map((key) => [key, color])) as Record<typeof tokenKeys[number], typeof color>;
export const displayAppearanceSchema = z.object({
  theme: z.object({
    id: z.union([themeId, z.literal('custom')]), auto: z.boolean(), darkId: themeId, lightId: themeId,
    custom: z.object({ ...colors, mode: z.enum(['dark', 'light']),
      bgImage: z.string().max(2000).refine((s) => s === 'none' || /gradient\(/.test(s) && !/url\s*\(|[;{}<>]/i.test(s)),
    }),
  }),
  background: z.object({ fit: z.enum(['cover', 'contain', 'stretch']).optional(), position: z.enum(['center', 'top', 'bottom', 'left', 'right', 'top left', 'top right', 'bottom left', 'bottom right']).optional(), kind: z.enum(['theme', 'builtin', 'gradient', 'solid', 'image', 'weather']), value: z.string().max(MAX_BACKGROUND_DATA_URL) })
    .refine(({ kind, value }) => kind === 'weather' ? value === 'countryside-v1' : kind === 'image' ? /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value)
      : kind === 'solid' ? /^#[\da-f]{6}$/i.test(value) : /^[a-z-]{1,40}$/.test(value), 'Choose a packaged weather scene, built-in background or local photo.'),
  tint: z.number().int().min(0).max(100), tintMode: z.enum(['dark', 'light']),
  blur: z.number().int().min(0).max(20), panelOpacity: z.number().int().min(50).max(100),
  preset: z.enum(['clear', 'balanced', 'contrast', 'custom']),
});
export type DisplayAppearance = z.infer<typeof displayAppearanceSchema>;
