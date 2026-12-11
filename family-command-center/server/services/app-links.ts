import { createHash } from 'node:crypto';
import { all, get, run } from '../db.js';
import { newId, newNumericCode, newToken } from '../lib/ids.js';
import { nowIso } from '../lib/time.js';
import { ApiError } from '../lib/http.js';
import { getProfileRow, permissionsFor } from './profiles.js';
import type { PermissionKey } from '../../shared/types.js';

/**
 * Pairing a phone app with the household server.
 *
 * A signed-in parent shows a QR code, which holds a one-time secret and the
 * server address. The phone redeems it once and keeps a long-lived token; only
 * a hash of that token is stored here, so a database copy is not a way in. A
 * six-digit code is kept as a fallback for a phone that cannot scan, and every
 * link is scoped to the profile that approved it and can be revoked.
 */

const hash = (value: string) => createHash('sha256').update(value).digest('hex');

export const PAIRING_TTL_MS = 10 * 60_000;
const MAX_LINKS = 20;
const REVOKED_RETENTION_MS = 30 * 86_400_000;

export type AppKind = 'reelcipe';

export interface AppLinkRow {
  id: string;
  household_id: string;
  profile_id: string;
  app: string;
  name: string;
  token_hash: string | null;
  pairing_hash: string | null;
  pairing_code: string | null;
  status: 'pending' | 'active' | 'revoked';
  created_at: string;
  expires_at: string | null;
  activated_at: string | null;
  last_sync_at: string | null;
  revoked_at: string | null;
}

export interface AppLinkIdentity {
  link: AppLinkRow;
  profileId: string;
  permissions: Record<PermissionKey, boolean>;
}

export interface PairingStart {
  id: string;
  code: string;
  token: string;
  expiresAt: string;
}

/** A parent asked for a QR code. Any older unused code from this profile stops working. */
export function startPairing(householdId: string, profileId: string, app: AppKind = 'reelcipe'): PairingStart {
  const now = new Date();
  run("DELETE FROM app_links WHERE status = 'pending' AND (expires_at IS NULL OR expires_at <= ?)", now.toISOString());
  run(
    "DELETE FROM app_links WHERE status = 'revoked' AND revoked_at IS NOT NULL AND revoked_at <= ?",
    new Date(now.getTime() - REVOKED_RETENTION_MS).toISOString(),
  );

  const active = get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM app_links WHERE household_id = ? AND status = 'active'",
    householdId,
  )?.count ?? 0;
  if (active >= MAX_LINKS) {
    throw ApiError.tooMany('Too many paired phones. Remove one before pairing another.');
  }

  run("DELETE FROM app_links WHERE household_id = ? AND profile_id = ? AND status = 'pending'", householdId, profileId);

  let code = newNumericCode(6);
  for (let attempt = 0; attempt < 8 && get('SELECT id FROM app_links WHERE pairing_code = ?', code); attempt += 1) {
    code = newNumericCode(6);
  }

  const token = newToken();
  const id = newId('lnk');
  const expiresAt = new Date(now.getTime() + PAIRING_TTL_MS).toISOString();
  run(
    `INSERT INTO app_links (id, household_id, profile_id, app, name, pairing_hash, pairing_code, status, created_at, expires_at)
     VALUES (?, ?, ?, ?, '', ?, ?, 'pending', ?, ?)`,
    id, householdId, profileId, app, hash(token), code, now.toISOString(), expiresAt,
  );
  return { id, code, token, expiresAt };
}

/**
 * The phone trades its QR secret (or the six-digit fallback) for the token it
 * will keep using. Re-sending the same token is not an error: a phone that
 * already paired just asks again, and nothing changes.
 */
export function redeemPairing(input: { token?: string; code?: string; name?: string }): {
  token: string; link: AppLinkRow; already: boolean;
} {
  let row: AppLinkRow | undefined;
  if (input.token) {
    row = get<AppLinkRow>('SELECT * FROM app_links WHERE pairing_hash = ?', hash(input.token));
    if (!row) {
      // A phone that kept its token and lost its local state just asks again.
      const active = get<AppLinkRow>("SELECT * FROM app_links WHERE token_hash = ? AND status = 'active'", hash(input.token));
      if (active) return { token: input.token, link: active, already: true };
    }
  }
  if (!row && input.code) {
    row = get<AppLinkRow>(
      "SELECT * FROM app_links WHERE pairing_code = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
      input.code,
    );
  }
  if (!row) {
    throw new ApiError(404, 'pairing_not_found', 'That pairing code is not valid. Show a new QR code in Family Command Center.');
  }
  if (row.status !== 'pending') throw new ApiError(409, 'pairing_used', 'That pairing code has already been used.');
  if (!row.expires_at || row.expires_at <= nowIso()) {
    throw new ApiError(410, 'pairing_expired', 'That QR code expired. Show a new one in Family Command Center.');
  }

  const profile = getProfileRow(row.profile_id);
  if (!profile || profile.active !== 1) {
    throw new ApiError(403, 'link_forbidden', 'That profile is no longer active in Family Command Center.');
  }

  const token = input.token ?? newToken();
  const name = (input.name ?? '').trim().slice(0, 60) || 'Dishweaver phone';
  run(
    `UPDATE app_links SET status = 'active', token_hash = ?, pairing_hash = NULL, pairing_code = NULL,
       expires_at = NULL, activated_at = ?, name = ? WHERE id = ?`,
    hash(token), nowIso(), name, row.id,
  );
  return { token, link: { ...row, status: 'active', name, token_hash: hash(token) }, already: false };
}

/** Resolves a sync token to the profile it acts as, refusing revoked or blocked links. */
export function authenticateLink(token: string, app: AppKind = 'reelcipe'): AppLinkIdentity {
  const link = get<AppLinkRow>(
    "SELECT * FROM app_links WHERE token_hash = ? AND status = 'active' AND app = ?",
    hash(token), app,
  );
  if (!link) {
    throw new ApiError(401, 'link_invalid', 'Family Command Center no longer recognizes this phone. Pair it again from Settings → Devices.');
  }
  const profile = getProfileRow(link.profile_id);
  if (!profile || profile.active !== 1 || profile.household_id !== link.household_id) {
    throw new ApiError(403, 'link_forbidden', 'That profile is no longer active in Family Command Center.');
  }
  const permissions = permissionsFor(profile);
  if (!permissions.view_recipes) {
    throw new ApiError(403, 'link_forbidden', 'That profile cannot see the Cookbook. Ask a parent to allow it, or pair with another profile.');
  }
  if (!permissions.edit_recipes) {
    throw new ApiError(403, 'link_forbidden', 'That profile cannot edit recipes. Ask a parent to allow it, or pair with another profile.');
  }
  return { link, profileId: link.profile_id, permissions };
}

export function touchLink(id: string): void {
  run("UPDATE app_links SET last_sync_at = ? WHERE id = ? AND status = 'active'", nowIso(), id);
}

export interface AppLinkSummary {
  id: string;
  app: string;
  name: string;
  profileId: string;
  profileName: string;
  avatar: string;
  createdAt: string;
  lastSyncAt: string | null;
  recipes: number;
}

export function listLinks(householdId: string): AppLinkSummary[] {
  return all<{
    id: string; app: string; name: string; profile_id: string; display_name: string; avatar: string;
    created_at: string; last_sync_at: string | null; recipes: number;
  }>(
    `SELECT l.id, l.app, l.name, l.profile_id, p.display_name, p.avatar, l.created_at, l.last_sync_at,
            (SELECT COUNT(*) FROM recipe_links r
              WHERE r.link_id = l.id AND r.recipe_id IS NOT NULL AND r.deleted_at IS NULL) AS recipes
       FROM app_links l JOIN profiles p ON p.id = l.profile_id
      WHERE l.household_id = ? AND l.status = 'active'
      ORDER BY l.created_at DESC`,
    householdId,
  ).map((row) => ({
    id: row.id,
    app: row.app,
    name: row.name,
    profileId: row.profile_id,
    profileName: row.display_name,
    avatar: row.avatar,
    createdAt: row.created_at,
    lastSyncAt: row.last_sync_at,
    recipes: row.recipes,
  }));
}

export function pendingPairings(householdId: string): number {
  return get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM app_links WHERE household_id = ? AND status = 'pending' AND expires_at > ?",
    householdId, nowIso(),
  )?.count ?? 0;
}

/** Revoking keeps the row so the household can see what was paired, but the token stops working at once. */
export function revokeLink(householdId: string, id: string): void {
  const row = get<{ id: string; status: string }>(
    'SELECT id, status FROM app_links WHERE id = ? AND household_id = ?', id, householdId,
  );
  if (!row) throw ApiError.notFound('That paired phone is not connected to this household.');
  run(
    "UPDATE app_links SET status = 'revoked', token_hash = NULL, pairing_hash = NULL, pairing_code = NULL, revoked_at = ? WHERE id = ?",
    nowIso(), id,
  );
}
