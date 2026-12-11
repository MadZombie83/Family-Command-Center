import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { assertSameOrigin, requireAuth, requirePermission } from '../auth/guards.js';
import { commit } from '../http/helpers.js';
import {
  BRANDING_LIMITS,
  FONT_OPTIONS,
  imageBytes,
  imageSignature,
  isImageDataUrl,
  normalizeBranding,
} from '../../shared/branding.js';
import {
  exportBranding,
  getBrandingRecord,
  resetBranding,
  saveBranding,
} from '../services/branding.js';
import { ApiError } from '../lib/http.js';

/**
 * An image is accepted only if it is a real raster image of an allowed type and
 * under the size budget for its slot. SVG is intentionally excluded: it can
 * carry script, and these bytes are rendered back into the app.
 */
function imageField(maxBytes: number) {
  return z
    .string()
    .max(Math.ceil(maxBytes * 1.4) + 256, 'That image is too large')
    .refine((value) => isImageDataUrl(value), 'Use a PNG, JPEG or WebP image')
    .refine((value) => imageBytes(value) <= maxBytes, `Keep this image under ${Math.round(maxBytes / 1024)} KB`)
    .refine((value) => imageSignature(value) !== null, 'That file is not a readable image')
    .nullable();
}

const brandingSchema = z.object({
  appName: z.string().trim().min(1, 'Give the app a name').max(BRANDING_LIMITS.appName),
  tagline: z.string().trim().max(BRANDING_LIMITS.tagline).default(''),
  welcomeMessage: z.string().trim().max(BRANDING_LIMITS.welcomeMessage).default(''),
  dashboardGreeting: z.string().trim().max(BRANDING_LIMITS.dashboardGreeting).default(''),
  logo: imageField(BRANDING_LIMITS.logoBytes),
  icon: imageField(BRANDING_LIMITS.iconBytes),
  splash: imageField(BRANDING_LIMITS.splashBytes),
  font: z.enum(FONT_OPTIONS.map((option) => option.id) as [string, ...string[]]).default('system'),
  showAttribution: z.boolean().default(true),
});

const importSchema = z.object({
  kind: z.literal('family-command-center-branding'),
  version: z.literal(1),
  branding: brandingSchema,
});

function slug(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'household'
  );
}

export default async function brandingRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  /* ------------------------------- public read ------------------------------ */

  // The login screen, the TV shell and the PWA manifest all need this before a
  // session exists. It contains no household data or secrets.
  app.get('/api/branding', async () => getBrandingRecord());

  /* ---------------------------- installable app ---------------------------- */

  // Served from the server rather than a static file so an installed web app
  // picks up the household's name and icon on its next visit. An already
  // installed PWA keeps its old launcher name until it is reinstalled; the
  // browser only re-reads this manifest when the app is opened or reinstalled.
  app.get('/manifest.webmanifest', async (_request, reply) => {
    const { branding } = getBrandingRecord();
    const custom = branding.icon ?? branding.logo;
    const type = custom?.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/png';
    const icons = custom
      ? [
          { src: custom, sizes: '512x512', type, purpose: 'any' },
          { src: custom, sizes: '512x512', type, purpose: 'maskable' },
        ]
      : [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ];
    reply.type('application/manifest+json').header('Cache-Control', 'no-cache');
    return {
      name: branding.appName,
      short_name: branding.appName.slice(0, 24),
      description: branding.welcomeMessage || branding.tagline,
      start_url: './?source=pwa',
      scope: './',
      display: 'standalone',
      orientation: 'any',
      background_color: '#202832',
      theme_color: '#202832',
      categories: ['productivity', 'lifestyle'],
      icons,
      shortcuts: [
        { name: 'Dashboard', url: './?view=dashboard' },
        { name: 'Calendar', url: './calendar?view=calendar' },
        { name: 'Chores', url: './chores?view=chores' },
        { name: 'Groceries', url: './groceries?view=groceries' },
      ],
    };
  });

  /* ----------------------------- administration ----------------------------- */

  app.put('/api/admin/branding', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_household');
    const parsed = brandingSchema.safeParse(request.body);
    if (!parsed.success) {
      throw ApiError.badRequest(parsed.error.issues[0]?.message ?? 'Check the branding fields');
    }
    const record = saveBranding(normalizeBranding(parsed.data), ctx.profile.id);
    commit(['settings', 'dashboard', 'profiles']);
    return record;
  });

  app.delete('/api/admin/branding', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_household');
    const record = resetBranding();
    commit(['settings', 'dashboard', 'profiles']);
    return record;
  });

  app.get('/api/admin/branding/export', async (request, reply) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_household');
    const payload = exportBranding();
    reply
      .header('Content-Type', 'application/json; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="${slug(payload.branding.appName)}-branding.json"`);
    return payload;
  });

  app.post('/api/admin/branding/import', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_household');
    const parsed = importSchema.safeParse(request.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw ApiError.badRequest(
        issue ? `${issue.path.join('.') || 'branding'}: ${issue.message}` : 'That is not a branding file',
      );
    }
    const record = saveBranding(normalizeBranding(parsed.data.branding), ctx.profile.id);
    commit(['settings', 'dashboard', 'profiles']);
    return record;
  });
}
