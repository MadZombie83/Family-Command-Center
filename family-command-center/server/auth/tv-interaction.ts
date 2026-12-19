import type { FastifyRequest } from 'fastify';
import {
  normalizeTvInteractionMode,
  normalizeTvPinInputMode,
  type TvInteractionMode,
  type TvPinInputMode,
} from '../../shared/frame.js';
import { get } from '../db.js';

/**
 * The short list of household actions a television may take with a remote.
 *
 * Chores, grocery ticks and reviewed recipe-ingredient transfers belong to the
 * person signed in. Everything else — profiles, settings, finances, albums,
 * recipe edits — stays behind the TV editing lock. The routes still enforce
 * their own permissions, same-origin checks and validation.
 */
const INTERACTIVE_ACTIONS: { method: string; path: RegExp }[] = [
  { method: 'POST', path: /^\/api\/assignments\/[^/]+\/status$/ },
  { method: 'POST', path: /^\/api\/groceries\/items\/[^/]+\/toggle$/ },
  { method: 'POST', path: /^\/api\/meal-ingredients\/preview$/ },
  { method: 'POST', path: /^\/api\/meal-ingredients\/transfer$/ },
];

export function isTvInteractiveAction(method: string, url: string): boolean {
  const path = url.split('?')[0];
  return INTERACTIVE_ACTIONS.some((action) => action.method === method && action.path.test(path));
}

/**
 * The random key the TV browser keeps in local storage. It is not a secret.
 * The server uses it only to bind a new TV session to its screen; after that
 * the session's stored key decides the mode, not this header.
 */
export function tvDeviceKeyFromRequest(request: FastifyRequest): string | null {
  const raw = request.headers['x-fcc-tv-key'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;
  const key = value.trim().slice(0, 80);
  return key || null;
}

/**
 * The screen key any browser sends with its requests. It is not a secret; the
 * server uses it to tell a web session whether this tablet is locked into
 * Kiosk Studio and to show its own per-screen settings.
 */
export function screenKeyFromRequest(request: FastifyRequest): string | null {
  const raw = request.headers['x-fcc-screen-key'] ?? request.headers['x-fcc-tv-key'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== 'string') return null;
  const key = value.trim().slice(0, 80);
  return key || null;
}

export interface TvDevicePreferences {
  interactionMode: TvInteractionMode;
  pinInput: TvPinInputMode;
}

const DEFAULTS: TvDevicePreferences = { interactionMode: 'display', pinInput: 'hybrid' };

/**
 * Read the preferences for one television. A screen that has not registered
 * yet is passive and keeps both PIN methods.
 */
export function tvDevicePreferences(householdId: string, key: string | null): TvDevicePreferences {
  if (!householdId || !key) return DEFAULTS;
  const row = get<{ interaction_mode: string | null; pin_input: string | null }>(
    'SELECT interaction_mode, pin_input FROM frame_tv_settings WHERE household_id = ? AND device_key = ?',
    householdId,
    key,
  );
  if (!row) return DEFAULTS;
  return {
    interactionMode: normalizeTvInteractionMode(row.interaction_mode),
    pinInput: normalizeTvPinInputMode(row.pin_input),
  };
}

