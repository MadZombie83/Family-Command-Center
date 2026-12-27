import { DEFAULT_WEATHER, DEFAULT_EFFECTS } from '../../shared/display-visuals.js';
import { defaultKioskStudio } from '../../shared/kiosk-studio.js';
import { defaultModuleState, defaultModuleVisibility, normalizeModuleState, normalizeModuleVisibility } from '../../shared/modules.js';
import { get, run, parseJson, tx } from '../db.js';
import type { HouseholdSettings } from '../../shared/types.js';
import { DEFAULT_BACKUP_SCHEDULE } from '../../shared/backup.js';
import { ApiError } from '../lib/http.js';

export interface HouseholdRow {
  id: string;
  name: string;
  timezone: string;
  settings: string;
  created_at: string;
  rev: number;
}

export function defaultSettings(): HouseholdSettings {
  return {
    weather:{...DEFAULT_WEATHER},
    displayEffects:{...DEFAULT_EFFECTS},
    reminderLeadMinutes: [60, 10],
    quietHours: { start: '21:30', end: '07:00', enabled: false },
    backupSchedule: { ...DEFAULT_BACKUP_SCHEDULE },
    tvFinancePrivacy: true,
    tvReadOnly: true,
    // Kiosk Studio is the kiosk, so every household starts with its pages.
    kioskStudio: defaultKioskStudio(),
    kioskStudioRev: 0,
    modules: defaultModuleState(),
    moduleVisibility: defaultModuleVisibility(),
    displayAppearanceShared: true,
    displayAppearanceSharedAll: false,
    kioskDisplayProtection: true,
    kioskRotationMinutes: 5,
    kioskTransition: 'slide',
    kioskPixelShift: true,
    kioskDimEnabled: false,
    kioskDimStart: '21:00',
    kioskDimEnd: '07:00',
    kioskScreenOffEnabled: false,
    kioskScreenOffStart: '23:00',
    kioskScreenOffEnd: '06:00',
    rewardsEnabled: true,
    requireChoreApproval: true,
    weekStartsOn: 0,
    use24Hour: false,
    eventCategories: [
      { id: 'family', label: 'Family', color: '#38bdf8' },
      { id: 'sports', label: 'Sports', color: '#22c55e' },
      { id: 'school', label: 'School', color: '#f5a524' },
      { id: 'activities', label: 'Activities', color: '#a855f7' },
      { id: 'health', label: 'Health', color: '#ec4899' },
      { id: 'work', label: 'Work', color: '#2b7fe0' },
      { id: 'holiday', label: 'Holiday', color: '#8b5cf6' },
      { id: 'birthday', label: 'Birthday', color: '#f472b6' },
    ],
    billCategories: ['Housing', 'Utilities', 'Insurance', 'Subscriptions', 'Transport', 'Household', 'Other'],
    theme: 'midnight',
    serverName: 'Family Command Center',
  };
}

export function getHouseholdRow(): HouseholdRow | undefined {
  return get<HouseholdRow>('SELECT * FROM household LIMIT 1');
}

export function requireHouseholdRow(): HouseholdRow {
  const row = getHouseholdRow();
  if (!row) throw new ApiError(409, 'setup_required', 'The household has not been set up yet');
  return row;
}

export function getSettings(): HouseholdSettings {
  const row = requireHouseholdRow();
  const parsed = parseJson<Partial<HouseholdSettings>>(row.settings, {});
  // Older households stored only the rewards toggle. Fold it into the module
  // state once, then keep the legacy flag equal to the Rewards tile so both
  // controls and every existing feature guard agree.
  const modules = normalizeModuleState(parsed.modules, { legacyRewardsEnabled: parsed.rewardsEnabled });
  return {
    ...defaultSettings(),
    ...parsed,
    modules,
    moduleVisibility: normalizeModuleVisibility(parsed.moduleVisibility),
    rewardsEnabled: modules.active.includes('rewards'),
    // Households saved before provider selection existed keep automatic
    // selection instead of receiving an undefined provider in the UI.
    weather: { ...DEFAULT_WEATHER, ...(parsed.weather ?? {}) },
  };
}

export function getTimezone(): string {
  return requireHouseholdRow().timezone;
}

export function currentRev(): number {
  const row = get<{ rev: number }>('SELECT rev FROM household LIMIT 1');
  return row?.rev ?? 0;
}

/** Bump the household revision. Every mutation calls this so clients know to refresh. */
export function bumpRev(): number {
  return tx(() => {
    run('UPDATE household SET rev = rev + 1');
    const row = get<{ rev: number }>('SELECT rev FROM household LIMIT 1');
    return row?.rev ?? 0;
  });
}

export function updateSettings(patch: Partial<HouseholdSettings>): HouseholdSettings {
  const row = requireHouseholdRow();
  const merged = { ...getSettings(), ...patch };
  run('UPDATE household SET settings = ? WHERE id = ?', JSON.stringify(merged), row.id);
  return merged;
}

export function householdExists(): boolean {
  const row = get<{ count: number }>('SELECT COUNT(*) AS count FROM household');
  return (row?.count ?? 0) > 0;
}

export function profileCount(): number {
  const row = get<{ count: number }>('SELECT COUNT(*) AS count FROM profiles');
  return row?.count ?? 0;
}
