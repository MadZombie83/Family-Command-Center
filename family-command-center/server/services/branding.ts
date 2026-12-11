import { get, run } from '../db.js';
import {
  DEFAULT_BRANDING,
  PRODUCT_NAME,
  normalizeBranding,
  type Branding,
} from '../../shared/branding.js';
import { nowIso } from '../lib/time.js';

/**
 * Branding lives in its own single-row table rather than in household settings:
 * it is installation identity, not household data, so it can be exported,
 * imported and reset without touching members, schedules or permissions.
 */
export interface BrandingRow {
  json: string;
  rev: number;
  updated_at: string;
  updated_by: string | null;
}

function readRow(): BrandingRow | undefined {
  return get<BrandingRow>('SELECT json, rev, updated_at, updated_by FROM branding WHERE id = 1');
}

function parse(row: BrandingRow | undefined): Branding {
  if (!row) return { ...DEFAULT_BRANDING };
  try {
    return normalizeBranding(JSON.parse(row.json));
  } catch {
    return { ...DEFAULT_BRANDING };
  }
}

export interface BrandingRecord {
  branding: Branding;
  rev: number;
  updatedAt: string | null;
  customized: boolean;
}

export function getBrandingRecord(): BrandingRecord {
  const row = readRow();
  return {
    branding: parse(row),
    rev: row?.rev ?? 0,
    updatedAt: row?.updated_at ?? null,
    customized: Boolean(row) && JSON.stringify(parse(row)) !== JSON.stringify(DEFAULT_BRANDING),
  };
}

export function getBranding(): Branding {
  return getBrandingRecord().branding;
}

export function brandingRev(): number {
  return readRow()?.rev ?? 0;
}

/** Stores a full, already-validated brand. Partial edits are merged by callers. */
export function saveBranding(branding: Branding, profileId: string | null): BrandingRecord {
  const clean = normalizeBranding(branding);
  const updatedAt = nowIso();
  run(
    `INSERT INTO branding (id, json, rev, updated_at, updated_by)
     VALUES (1, ?, 1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET json = excluded.json, rev = branding.rev + 1,
       updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
    JSON.stringify(clean),
    updatedAt,
    profileId,
  );
  return getBrandingRecord();
}

/**
 * Back to the shipped identity. The row is removed rather than filled with the
 * current defaults, so an installation that resets also picks up future
 * improvements to the default name, marks and typeface.
 */
export function resetBranding(): BrandingRecord {
  run('DELETE FROM branding WHERE id = 1');
  return getBrandingRecord();
}

export interface BrandingExport {
  kind: 'family-command-center-branding';
  version: 1;
  product: string;
  exportedAt: string;
  branding: Branding;
}

export function exportBranding(): BrandingExport {
  return {
    kind: 'family-command-center-branding',
    version: 1,
    product: PRODUCT_NAME,
    exportedAt: nowIso(),
    branding: getBranding(),
  };
}
