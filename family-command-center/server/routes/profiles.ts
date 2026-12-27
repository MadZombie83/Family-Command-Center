import { tvCalendarSources } from '../services/tv-calendars.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { all, get, run, tx } from '../db.js';
import { ApiError } from '../lib/http.js';
import { newId } from '../lib/ids.js';
import { nowIso } from '../lib/time.js';
import { assertSameOrigin, requireAuth, requirePermission } from '../auth/guards.js';
import { commit } from '../http/helpers.js';
import { PERMISSIONS } from '../../shared/permissions.js';
import { ROLES } from '../../shared/types.js';
import { hashSecret, verifySecret } from '../auth/session.js';
import { getProfile, getProfileRow, listProfiles, permissionsFor, toProfile } from '../services/profiles.js';
import type { PermissionKey } from '../../shared/types.js';

const ROLE_RANK: Record<string, number> = { guest: 0, child: 1, parent: 2, admin: 3 };
const ADMIN_ONLY_PERMISSIONS = new Set(
  PERMISSIONS.filter((permission) => permission.roles.length === 1 && permission.roles[0] === 'admin')
    .map((permission) => permission.key),
);

const profileSchema = z.object({
  tvCalendarSources:z.array(z.string().min(1).max(120)).max(100).optional(),
  displayName: z.string().trim().min(1).max(40),
  role: z.enum(ROLES as [string, ...string[]]).default('child'),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#3b82f6'),
  avatar: z.string().trim().min(1).max(32).default('🙂'),
  email: z.string().email().nullable().optional(),
  pin: z.string().regex(/^\d{4,8}$/).nullable().optional(),
  password: z.string().min(8).max(200).nullable().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});

export default async function profileRoutes(app: FastifyInstance, config: AppConfig): Promise<void> {
  app.get('/api/profiles', async (request) => {
    const ctx = requireAuth(request);
    const profiles = listProfiles(true).map((profile) => ({
      ...profile,
      effectivePermissions: ctx.permissions.manage_profiles
        ? permissionsFor(getProfileRow(profile.id)!)
        : undefined,
    }));
    return { profiles, permissionCatalog: PERMISSIONS };
  });

  app.post('/api/profiles', async (request, reply) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_profiles');
    const body = profileSchema.parse(request.body);
    if (ctx.profile.role !== 'admin' && ROLE_RANK[body.role] >= ROLE_RANK[ctx.profile.role]) {
      throw ApiError.forbidden('Only an administrator can add an administrator or parent profile.');
    }
    if (!body.pin && !body.password && (body.role === 'admin' || body.role === 'parent')) {
      throw ApiError.badRequest('Give this parent profile a PIN or password so it can sign in');
    }
    if(body.tvCalendarSources?.some(id=>!tvCalendarSources().some(source=>source.id===id))) throw ApiError.badRequest('Choose an existing calendar source.');
    const id = newId('prf');
    const now = nowIso();
    run(
      `INSERT INTO profiles (id, household_id, display_name, role, color, avatar, email, pin_hash, password_hash,
         permissions, notification_prefs, active, sort_order, created_at, updated_at, version)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', '{}', 1, ?, ?, ?, 1)`,
      id,
      ctx.household.id,
      body.displayName,
      body.role,
      body.color,
      body.avatar,
      body.email ?? null,
      body.pin ? hashSecret(body.pin) : null,
      body.password ? hashSecret(body.password) : null,
      body.sortOrder ?? 0,
      now,
      now,
    );
    if(body.tvCalendarSources) run('UPDATE profiles SET tv_calendar_sources=? WHERE id=?',JSON.stringify([...new Set(body.tvCalendarSources)]),id);
    commit(['profiles', 'dashboard', 'settings'], ctx.profile.id);
    reply.code(201);
    return { profile: getProfile(id) };
  });

  app.patch('/api/profiles/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    return tx(() => {
      const { id } = z.object({ id: z.string() }).parse(request.params);
      const isSelf = id === ctx.profile.id;
      if (!isSelf) requirePermission(ctx, 'manage_profiles');
      const body = profileSchema
        .partial()
        .extend({
          role: profileSchema.shape.role.removeDefault().optional(),
          avatar: profileSchema.shape.avatar.removeDefault().optional(),
          color: profileSchema.shape.color.removeDefault().optional(),
          active: z.boolean().optional(), version: z.number().int().optional(), currentSecret: z.string().optional() })
        .parse(request.body);
      const row = getProfileRow(id);
      if (!row) throw ApiError.notFound('That profile no longer exists');
      if (body.version != null && body.version !== row.version) {
        throw ApiError.conflict('This profile changed on another device', toProfile(row));
      }
      if (ctx.profile.role !== 'admin') {
        if (!isSelf && ROLE_RANK[row.role] >= ROLE_RANK[ctx.profile.role]) {
          throw ApiError.forbidden('You can only change a profile with a lower role.');
        }
        if (body.role !== undefined && body.role !== row.role && ROLE_RANK[body.role] >= ROLE_RANK[ctx.profile.role]) {
          throw ApiError.forbidden('Only an administrator can give a profile this role.');
        }
      }
      if (body.role !== undefined || body.active !== undefined || body.sortOrder !== undefined) {
        requirePermission(ctx, 'manage_profiles');
      }
      if(body.tvCalendarSources!==undefined){requirePermission(ctx,'manage_profiles');if(body.tvCalendarSources.some(id=>!tvCalendarSources().some(source=>source.id===id))) throw ApiError.badRequest('Choose an existing calendar source.');}
      const removingAdmin = row.role === 'admin' && row.active === 1 &&
        ((body.role !== undefined && body.role !== 'admin') || body.active === false);
      if (removingAdmin) {
        const adminCount = get<{ c: number }>("SELECT COUNT(*) AS c FROM profiles WHERE role = 'admin' AND active = 1");
        if ((adminCount?.c ?? 0) <= 1) throw ApiError.badRequest('The household needs at least one administrator');
      }
      // Changing your own PIN or password requires the current one.
      if (isSelf && (body.pin !== undefined || body.password !== undefined)) {
        if (!body.currentSecret) {
          throw new ApiError(400, 'current_secret_required', 'Enter your current PIN or password to change it');
        }
        const valid =
          verifySecret(body.currentSecret, row.password_hash) || verifySecret(body.currentSecret, row.pin_hash);
        if (!valid) throw new ApiError(401, 'invalid_credentials', 'Your current PIN or password did not match');
      } else if (!isSelf && !ctx.permissions.manage_profiles) {
        throw ApiError.forbidden();
      }
      run(
        `UPDATE profiles SET display_name = ?, role = ?, color = ?, avatar = ?, email = ?, pin_hash = ?, password_hash = ?,
           active = ?, sort_order = ?, updated_at = ?, version = version + 1 WHERE id = ?`,
        body.displayName ?? row.display_name,
        body.role ?? row.role,
        body.color ?? row.color,
        body.avatar ?? row.avatar,
        body.email === undefined ? row.email : body.email,
        body.pin === undefined ? row.pin_hash : body.pin ? hashSecret(body.pin) : null,
        body.password === undefined ? row.password_hash : body.password ? hashSecret(body.password) : null,
        body.active === undefined ? row.active : body.active ? 1 : 0,
        body.sortOrder ?? row.sort_order,
        nowIso(),
        id,
      );
      if(body.tvCalendarSources) run('UPDATE profiles SET tv_calendar_sources=? WHERE id=?',JSON.stringify([...new Set(body.tvCalendarSources)]),id);
      if (body.pin !== undefined || body.password !== undefined) {
        // A reset credential must end the old sessions that used it. Keep the
        // current session when a person changes their own credential here.
        if (isSelf) run('DELETE FROM sessions WHERE profile_id = ? AND id <> ?', id, ctx.sessionId);
        else run('DELETE FROM sessions WHERE profile_id = ?', id);
      }
      if (body.active === false) run('DELETE FROM sessions WHERE profile_id = ?', id);
      commit(['profiles', 'dashboard', 'settings'], ctx.profile.id);
      return { profile: getProfile(id) };
    });
  });

  app.delete('/api/profiles/:id', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_profiles');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    if (id === ctx.profile.id) throw ApiError.badRequest('You cannot remove your own profile');
    const row = getProfileRow(id);
    if (!row) throw ApiError.notFound('That profile no longer exists');
    if (ctx.profile.role !== 'admin' && ROLE_RANK[row.role] >= ROLE_RANK[ctx.profile.role]) {
      throw ApiError.forbidden('You can only remove a profile with a lower role.');
    }
    if (row.role === 'admin') {
      const adminCount = get<{ c: number }>("SELECT COUNT(*) AS c FROM profiles WHERE role = 'admin' AND active = 1");
      if ((adminCount?.c ?? 0) <= 1) throw ApiError.badRequest('The household needs at least one administrator');
    }
    // Deactivate rather than delete so chore and event history stays intact.
    run('UPDATE profiles SET active = 0, updated_at = ?, version = version + 1 WHERE id = ?', nowIso(), id);
    run('DELETE FROM sessions WHERE profile_id = ?', id);
    commit(['profiles', 'dashboard', 'settings', 'chores'], ctx.profile.id);
    return { ok: true, deactivated: true };
  });

  app.put('/api/profiles/:id/permissions', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_profiles');
    const { id } = z.object({ id: z.string() }).parse(request.params);
    const row = getProfileRow(id);
    if (!row) throw ApiError.notFound('That profile no longer exists');
    const actorAdmin = ctx.profile.role === 'admin';
    if (!actorAdmin && id !== ctx.profile.id && ROLE_RANK[row.role] >= ROLE_RANK[ctx.profile.role]) {
      throw ApiError.forbidden('You can only change permissions for a profile with a lower role.');
    }
    const body = z.object({ permissions: z.record(z.string(), z.boolean()) }).parse(request.body);
    const valid = new Set(PERMISSIONS.map((p) => p.key));
    const current = permissionsFor(row);
    const clean: Partial<Record<PermissionKey, boolean>> = {};
    for (const [key, value] of Object.entries(body.permissions)) {
      if (!valid.has(key as PermissionKey)) continue;
      const permission = key as PermissionKey;
      if (!actorAdmin && value !== current[permission]) {
        if (ADMIN_ONLY_PERMISSIONS.has(permission)) {
          throw ApiError.forbidden('Only an administrator can change that permission.');
        }
        if (!ctx.permissions[permission]) {
          throw ApiError.forbidden('You cannot grant or remove a permission you do not have.');
        }
      }
      clean[permission] = value;
    }
    run(
      'UPDATE profiles SET permissions = ?, updated_at = ?, version = version + 1 WHERE id = ?',
      JSON.stringify(clean),
      nowIso(),
      id,
    );
    commit(['profiles', 'settings'], ctx.profile.id);
    return { profile: getProfile(id) };
  });

  app.patch('/api/profiles/me/preferences', async (request) => {
    assertSameOrigin(request, config.allowedOrigins);
    const ctx = requireAuth(request);
    const body = z
      .object({
        notificationPrefs: z.record(z.string(), z.boolean()).optional(),
        displayName: z.string().trim().min(1).max(40).optional(),
        avatar: z.string().trim().min(1).max(32).optional(),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      })
      .parse(request.body);
    if (body.notificationPrefs) {
      run(
        'UPDATE profiles SET notification_prefs = ?, updated_at = ?, version = version + 1 WHERE id = ?',
        JSON.stringify(body.notificationPrefs),
        nowIso(),
        ctx.profile.id,
      );
    }
    if (body.displayName || body.avatar || body.color) {
      run(
        'UPDATE profiles SET display_name = ?, avatar = ?, color = ?, updated_at = ?, version = version + 1 WHERE id = ?',
        body.displayName ?? ctx.profile.displayName,
        body.avatar ?? ctx.profile.avatar,
        body.color ?? ctx.profile.color,
        nowIso(),
        ctx.profile.id,
      );
    }
    commit(['profiles', 'dashboard'], ctx.profile.id);
    return { profile: getProfile(ctx.profile.id) };
  });

  app.get('/api/profiles/sessions', async (request) => {
    const ctx = requireAuth(request);
    requirePermission(ctx, 'manage_household');
    return {
      sessions: all<{ id: string; device: string; kind: string; last_seen_at: string; profile_id: string }>(
        'SELECT id, device, kind, last_seen_at, profile_id FROM sessions ORDER BY last_seen_at DESC',
      ),
    };
  });
}
