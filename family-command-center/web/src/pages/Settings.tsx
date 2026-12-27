import { DisplayVisualSettings } from '../components/DisplayVisualSettings.js';
import { KioskStudioManager } from '../components/KioskStudioManager.js';
import { ModuleManager } from '../components/ModuleManager.js';
import { isModuleActive, type ModuleState, type ModuleVisibility } from '../../../shared/modules.js';
import { normalizeKioskStudio, profileCanEditOwn, profilePageSet } from '../../../shared/kiosk-studio.js';
import { EmojiAvatarPicker } from '../components/EmojiAvatarPicker.js';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ConnectionPanel } from '../components/ConnectionPanel.js';
import { ReelcipeSyncPanel } from '../components/ReelcipeSyncPanel.js';
import { ReaderLinkSettings } from '../components/ReaderLinkSettings.js';
import { FamilyFrameSettings } from '../components/FamilyFrameSettings.js';
import { FrameScreenSetup } from '../components/FrameScreenSetup.js';
import { KioskDeviceLock } from '../components/KioskDeviceLock.js';
import type { CalendarConnection, CalendarFeed, PermissionKey, Profile, Role } from '../../../shared/types.js';
import { PERMISSIONS, ROLE_LABELS } from '../../../shared/permissions.js';
import { useApp, useResource } from '../lib/store.js';
import { timeAgo, timeLabel } from '../lib/format.js';
import { WEATHER_PROVIDER_LABELS, type WeatherProviderSetting } from '../../../shared/display-visuals.js';
import { Avatar, EmptyState, Field, Modal, Page, Panel, Stat, Toggle } from '../components/ui.js';
import { AppearanceEditor } from '../components/AppearanceEditor.js';
import { BrandingPanel } from '../components/BrandingPanel.js';
import { Icon } from '../components/Icon.js';
import { api, ApiError } from '../lib/api.js';
import { confirmTvDelete, tvDeletePlan } from '../lib/tv-delete.js';
import { androidBridge } from '../lib/native.js';
import { DeviceNotifications } from '../components/DeviceNotifications.js';
import { normalizeBackupSchedule, type BackupSchedule } from '../../../shared/backup.js';

interface SettingsResponse {
  household: { id: string; name: string; timezone: string };
  settings: {
    reminderLeadMinutes: number[];
    quietHours: { start: string; end: string; enabled: boolean };
    backupSchedule: BackupSchedule;
    tvFinancePrivacy: boolean;
    tvReadOnly: boolean;
    kioskStudio?: import('../../../shared/kiosk-studio.js').KioskStudio;
    kioskStudioRev?: number;
    displayAppearanceShared?: boolean;
    displayAppearanceSharedAll?: boolean;
    kioskDisplayProtection: boolean;
    kioskRotationMinutes: 2 | 5 | 10;
    kioskTransition: 'slide' | 'fade' | 'none';
    kioskPixelShift: boolean;
    kioskDimEnabled: boolean;
    kioskDimStart: string;
    kioskDimEnd: string;
    kioskScreenOffEnabled: boolean;
    kioskScreenOffStart: string;
    kioskScreenOffEnd: string;
    rewardsEnabled: boolean;
    modules?: ModuleState;
    moduleVisibility?: ModuleVisibility;
    requireChoreApproval: boolean;
    weekStartsOn: 0 | 1;
    use24Hour: boolean;
    eventCategories: { id: string; label: string; color: string }[];
    billCategories: string[];
    theme: string;
    serverName: string;
  };
  server: {
    version: string;
    node: string;
    platform: string;
    uptimeSeconds: number;
    databaseFile: string;
    databaseBytes: number;
    connections: number;
    sessionDays: number;
  };
  profiles: Profile[];
  feed: { token: string | null; path: string | null };
  integrations: { id: string; name: string; description: string; status: string; detail: string }[];
}

interface ConnectionsResponse {
  connections: CalendarConnection[];
  oauth: { google: boolean; microsoft: boolean };
  callbackBase: string;
}

interface DiagnosticsResponse {
  counts?: { assignments?: number; bills?: number; trips?: number };
  backup?: {
    schedule: BackupSchedule;
    lastAttemptAt: string | null;
    lastSuccessAt: string | null;
    lastScheduledAt: string | null;
    lastSource: 'manual' | 'scheduled' | null;
    lastError: string | null;
    fileCount: number;
  };
  weather?: {
    enabled: boolean;
    configuredProvider: WeatherProviderSetting;
    activeProvider: 'nws' | 'metno' | 'open-meteo' | null;
    activeProviderLabel: string | null;
    lastProvider: 'nws' | 'metno' | 'open-meteo' | null;
    lastProviderLabel: string | null;
    fallback: boolean;
    lastFallback: boolean;
    available: boolean;
    stale: boolean;
    lastSuccessfulUpdate: string | null;
    nextRefreshAt: string | null;
  };
}

const DEFAULT_PROFILE_FORM = {
  displayName: '', role: 'child' as Role, avatar: '👧', color: '#22c55e',
  tvCalendarSources:[] as string[],
  email: '', sortOrder: 0, pin: '', password: '', currentSecret: '',
};
const COLORS = ['#3b82f6', '#ec4899', '#22c55e', '#8b5cf6', '#f5a524', '#22d3ee', '#ef4444', '#a3e635'];

type Section = 'profiles' | 'modules' | 'household' | 'notifications' | 'connections' | 'data' | 'display' | 'devices' | 'studio' | 'frame';

interface DeviceSession {
  id: string;
  profileId: string;
  profileName: string;
  avatar: string;
  device: string;
  deviceKey: string | null;
  kind: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
  current: boolean;
}

const DEVICE_LABELS: Record<string, string> = {
  tv: 'Television',
  web: 'Browser',
  mobile: 'Phone',
  tablet: 'Tablet',
};

/** Hide the private calendar token while keeping the URL shape readable. */
function maskFeedAddress(url: string): string {
  return url.replace(/(\/api\/feed\/)[^/]+(\/calendar\.ics)/, '$1••••••••$2');
}

export function SettingsPage() {
  const { me, profiles, can, mutate, notify, refresh, logout, timezone, household, readOnly, brandingName, settings: householdSettings } = useApp();
  const isAdmin = can('manage_household');
  const isParent = me?.role === 'parent';
  // Kiosk Studio is one section: a household manager changes the household pages
  // and the display protection, a parent can lock this device into Kiosk Studio,
  // and a profile a manager allowed to look after its own pages changes those here.
  const ownStudio = normalizeKioskStudio(householdSettings?.kioskStudio);
  const canEditOwnPages = Boolean(me && profileCanEditOwn(ownStudio, me.id));
  const canOpenStudio = isAdmin || isParent || canEditOwnPages;
  const canConnectCalendars = can('connect_calendars');
  const canManageProfiles = can('manage_profiles');
  const { data, refresh: refreshSettings } = useResource<SettingsResponse>(isAdmin ? '/api/settings' : null, [], {
    scopes: ['settings', 'profiles'],
  });
  const { data: profileData, refresh: refreshProfiles } = useResource<{ profiles: (Profile & { effectivePermissions?: Record<PermissionKey, boolean> })[] }>(
    '/api/profiles',
    [],
    { scopes: ['profiles', 'settings'] },
  );

  const [section, setSection] = useState<Section>(() => {
    const requested = new URLSearchParams(window.location.search).get('section');
    const sections: Section[] = ['profiles', 'modules', 'household', 'notifications', 'connections', 'data', 'display', 'devices', 'studio', 'frame'];
    if (requested && sections.includes(requested as Section)) {
      if (requested === 'modules' && !can('manage_household')) return 'profiles';
      return requested as Section;
    }
    return 'profiles';
  });
  const [diagnostics, setDiagnostics] = useState<DiagnosticsResponse | null>(null);
  const [pairCode, setPairCode] = useState('');
  const [pairBusy, setPairBusy] = useState(false);
  const [pairResult, setPairResult] = useState<{ ok: boolean; message: string } | null>(null);
  const { data: deviceData, refresh: refreshDevices } = useResource<{ current: string; devices: DeviceSession[] }>(
    '/api/devices',
    [],
    // Poll occasionally: a TV can pair from a phone while this panel is open.
    { scopes: [], pollMs: 15_000 },
  );
  const [feedDraft, setFeedDraft] = useState({ name: '', url: '' });
  const [feedBusy, setFeedBusy] = useState<string | null>(null);
  const [showFeedUrl, setShowFeedUrl] = useState(false);
  const calendarActive = isModuleActive(householdSettings, 'calendar');
  const { data: feedData, refresh: refreshFeeds } = useResource<{ feeds: CalendarFeed[] }>(
    calendarActive ? '/api/calendar/feeds' : null,
    [],
    { scopes: ['calendar'] },
  );
  const { data: connectionData, refresh: refreshConnections } = useResource<ConnectionsResponse>(
    calendarActive ? '/api/calendar/connections' : null,
    [],
    { scopes: ['calendar'] },
  );
  const [connectionBusy, setConnectionBusy] = useState<string | null>(null);
  const googleOAuthReady = Boolean(connectionData?.oauth.google);
  const microsoftOAuthReady = Boolean(connectionData?.oauth.microsoft);
  const oauthCallbackBase = connectionData?.callbackBase ?? '';
  const googleRedirectUri = oauthCallbackBase
    ? `${oauthCallbackBase}/api/calendar/connections/oauth/google/callback`
    : '';
  const microsoftRedirectUri = oauthCallbackBase
    ? `${oauthCallbackBase}/api/calendar/connections/oauth/microsoft/callback`
    : '';
  const oauthBaseIsLoopback = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(oauthCallbackBase);
  const oauthBaseMismatch =
    oauthBaseIsLoopback && !/^(localhost|127\.0\.0\.1)$/.test(window.location.hostname);
  const oauthBaseNeedsHttps =
    Boolean(oauthCallbackBase) &&
    !oauthCallbackBase.startsWith('https://') &&
    !oauthBaseIsLoopback;
  const [oauthDraft, setOauthDraft] = useState({ calendarId: '', name: '', allCalendars: true });
  const [caldavDraft, setCaldavDraft] = useState({ url: '', username: '', password: '', name: '' });
  const [profileModal, setProfileModal] = useState(false);
  const [editingProfile, setEditingProfile] = useState<Profile | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [permissionFor, setPermissionFor] = useState<Profile | null>(null);
  const [permissionDraft, setPermissionDraft] = useState<Record<string, boolean>>({});
  const [pinModal, setPinModal] = useState(false);
  const [pinForm, setPinForm] = useState({ current: '', next: '' });
  const [newProfile, setNewProfile] = useState({ ...DEFAULT_PROFILE_FORM });

  const refreshDiagnostics = async () => {
    try {
      setDiagnostics(await api.get<DiagnosticsResponse>('/api/admin/diagnostics'));
    } catch {
      /* diagnostics stay as they were until the next successful request */
    }
  };

  useEffect(() => {
    if (section !== 'data' || !isAdmin) return;
    let current = true;
    void api.get<DiagnosticsResponse>('/api/admin/diagnostics')
      .then((result) => { if (current) setDiagnostics(result); })
      .catch(() => undefined);
    return () => { current = false; };
  }, [section, isAdmin]);

  useEffect(() => {
    if (section !== 'connections') setShowFeedUrl(false);
  }, [section]);

  const runDiagnostics = async () => {
    try {
      const result = await api.get<DiagnosticsResponse>('/api/admin/diagnostics');
      setDiagnostics(result);
      const weather = result.weather;
      const lastUpdate = weather?.lastSuccessfulUpdate ? timeLabel(weather.lastSuccessfulUpdate, timezone) : 'none';
      const state = !weather ? 'unavailable' : !weather.enabled ? 'off'
        : weather.activeProviderLabel ?? `unavailable${weather.lastProviderLabel ? ` (last provider: ${weather.lastProviderLabel})` : ''}`;
      const weatherText = `Weather: ${state}${weather?.enabled ? ` · Last update: ${lastUpdate}` : ''}`;
      notify(`${weatherText} · Chores: ${result.counts?.assignments ?? 0} · Bills: ${result.counts?.bills ?? 0} · Trips: ${result.counts?.trips ?? 0}`, 'info');
    } catch (failure) {
      notify((failure as Error).message, 'error');
    }
  };

  const list = (profileData?.profiles ?? profiles).filter((profile) => profile.active);
  const settings = data?.settings;
  const formatSyncedDate = (value: string) =>
    new Date(value).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: timezone,
    });
  const kioskProtection = settings?.kioskDisplayProtection ?? true;
  const kioskDim = settings?.kioskDimEnabled ?? false;
  const kioskScreenOff = settings?.kioskScreenOffEnabled ?? false;

  const saveSetting = async (patch: Record<string, unknown>) => {
    await mutate('PATCH', '/api/settings', { settings: patch });
    await refreshSettings();
    await refresh();
  };

  const feedUrl = useMemo(() => {
    if (!data?.feed.path) return null;
    return `${window.location.origin}${data.feed.path}`;
  }, [data]);
  const backupSchedule = normalizeBackupSchedule(settings?.backupSchedule);
  const backupInfo = diagnostics?.backup;

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get('calendar');
    if (status === 'connected') notify('Calendar connected', 'success');
    if (status === 'error') notify(params.get('message') || 'That calendar could not be connected', 'error');
    if (status) {
      params.delete('calendar');
      params.delete('provider');
      params.delete('message');
      const query = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
      void refreshConnections();
    }
    // Only run for the redirect result, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tvSources=useResource<{sources:{id:string;name:string;kind:string;enabled:boolean}[]}>(profileModal&&canManageProfiles?'/api/tv/calendar-sources':null);

  useEffect(() => {
    const base = brandingName || 'Family Command Center';
    document.title = `Settings · ${base}`;
    return () => { document.title = base; };
  }, [brandingName]);

  if (readOnly) {
    return (
      <div className="page">
        <Page
          title="Settings"
          subtitle={`${household?.name ?? 'Household'} · managed from a phone or computer`}
          icon="settings"
          help="tv"
          helpLabel="TV mode and remote"
        />
        <Panel title="View-only on this TV" subtitle="Household administration is intentionally disabled here" icon="lock" accent="amber">
          <p className="muted" style={{ fontSize: 13, lineHeight: 1.65 }}>
            This television can show the household, but it cannot change it. Add or edit profiles, permissions, calendar
            connections, appearance or backups from a signed-in phone or computer.
          </p>
          <p className="muted" style={{ fontSize: 13, lineHeight: 1.65 }}>
            An administrator can turn off the TV editing lock under Settings → Profiles → Family management &amp; safety on
            another device.
          </p>
          <div className="row gap-8">
            <a className="btn btn--sm" href="/help#tv" data-focusable>
              <Icon name="help" size={14} /> Open TV help
            </a>
            <button className="btn btn--sm btn--danger" onClick={() => void logout()} data-focusable>
              <Icon name="logout" size={14} /> Sign out
            </button>
          </div>
        </Panel>
        {/* Photos only change what this screen shows, so a parent can set them
            up here without turning the household editing lock off. */}
        {(me?.role === 'admin' || me?.role === 'parent') && isModuleActive(householdSettings, 'frame') ? (
          <Panel
            title="Photos on this TV"
            subtitle="Family Frame is allowed while the editing lock is on"
            icon="image"
            accent="blue"
          >
            <p className="muted" style={{ fontSize: 13, lineHeight: 1.65 }}>
              Choose the album this television shows, and whether it opens in photos when FCC starts. Albums, photo
              uploads and upload links are still managed from a phone or computer.
            </p>
            <FrameScreenSetup />
          </Panel>
        ) : null}
      </div>
    );
  }

  const addFeed = async () => {
    if (!feedDraft.url.trim()) return;
    setFeedBusy('new');
    try {
      const result = await mutate<{ sync: { ok: boolean; message: string } }>('POST', '/api/calendar/feeds', {
        name: feedDraft.name.trim(),
        url: feedDraft.url.trim(),
      });
      notify(result.sync.message, result.sync.ok ? 'success' : 'error');
      setFeedDraft({ name: '', url: '' });
      await refreshFeeds();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That calendar could not be added', 'error');
    } finally {
      setFeedBusy(null);
    }
  };

  const syncFeed = async (feed: CalendarFeed) => {
    setFeedBusy(feed.id);
    try {
      const result = await mutate<{ sync: { ok: boolean; message: string } }>(
        'POST',
        `/api/calendar/feeds/${feed.id}/sync`,
      );
      notify(result.sync.message, result.sync.ok ? 'success' : 'error');
      await refreshFeeds();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That calendar could not be refreshed', 'error');
    } finally {
      setFeedBusy(null);
    }
  };

  const removeFeed = async (feed: CalendarFeed) => {
    setFeedBusy(feed.id);
    try {
      await mutate('DELETE', `/api/calendar/feeds/${feed.id}`);
      notify(`${feed.name} removed`, 'success');
      await refreshFeeds();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That calendar could not be removed', 'error');
    } finally {
      setFeedBusy(null);
    }
  };

  const startOAuth = (provider: 'google' | 'microsoft') => {
    if (!oauthDraft.allCalendars && !oauthDraft.calendarId.trim()) {
      notify('Enter a calendar ID, or choose “Add every calendar”', 'error');
      return;
    }
    const params = new URLSearchParams({
      calendarId: oauthDraft.calendarId.trim() || 'primary',
      allCalendars: oauthDraft.allCalendars ? '1' : '0',
    });
    if (oauthDraft.name.trim()) params.set('name', oauthDraft.name.trim());
    window.location.href = `/api/calendar/connections/oauth/${provider}/start?${params.toString()}`;
  };

  const reconnectConnection = (connection: CalendarConnection) => {
    if (connection.provider === 'caldav') return;
    // A fresh consent replaces the refresh token for every calendar in this
    // account, which is what repairs an expired authorization.
    const params = new URLSearchParams({ calendarId: 'primary', allCalendars: '1' });
    window.location.href = `/api/calendar/connections/oauth/${connection.provider}/start?${params.toString()}`;
  };

  const copyAddress = (value: string, message: string) => {
    if (!navigator.clipboard) {
      notify('Copy is not available in this browser', 'error');
      return;
    }
    void navigator.clipboard
      .writeText(value)
      .then(() => notify(message, 'success'))
      .catch(() => notify('Copy failed — select the address and copy it manually', 'error'));
  };

  const addCaldav = async () => {
    if (!caldavDraft.url.trim() || !caldavDraft.username.trim() || !caldavDraft.password) return;
    setConnectionBusy('caldav');
    try {
      const result = await mutate<{ sync: { ok: boolean; message: string } }>('POST', '/api/calendar/connections/caldav', {
        name: caldavDraft.name.trim() || undefined,
        url: caldavDraft.url.trim(),
        username: caldavDraft.username.trim(),
        password: caldavDraft.password,
      });
      notify(result.sync.message, result.sync.ok ? 'success' : 'error');
      setCaldavDraft({ url: '', username: '', password: '', name: '' });
      await refreshConnections();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That CalDAV calendar could not be connected', 'error');
    } finally {
      setConnectionBusy(null);
    }
  };

  const syncConnection = async (connection: CalendarConnection) => {
    setConnectionBusy(connection.id);
    try {
      const result = await mutate<{ sync: { ok: boolean; message: string } }>(
        'POST',
        `/api/calendar/connections/${connection.id}/sync`,
      );
      notify(result.sync.message, result.sync.ok ? 'success' : 'error');
      await refreshConnections();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That calendar could not be refreshed', 'error');
    } finally {
      setConnectionBusy(null);
    }
  };

  const addAllCalendars = async (connection: CalendarConnection) => {
    setConnectionBusy(connection.id);
    try {
      const result = await mutate<{ connections: CalendarConnection[] }>(
        'POST',
        `/api/calendar/connections/${connection.id}/all-calendars`,
      );
      notify(
        result.connections.length === 1
          ? '1 calendar is now connected'
          : `${result.connections.length} calendars are now connected`,
        'success',
      );
      await refreshConnections();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'The account calendars could not be added', 'error');
    } finally {
      setConnectionBusy(null);
    }
  };

  const removeConnection = async (connection: CalendarConnection) => {
    if (!window.confirm(`Disconnect ${connection.name}? Events already on the external calendar will stay there.`)) return;
    setConnectionBusy(connection.id);
    try {
      await mutate('DELETE', `/api/calendar/connections/${connection.id}`);
      notify(`${connection.name} disconnected`, 'success');
      await refreshConnections();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That calendar could not be disconnected', 'error');
    } finally {
      setConnectionBusy(null);
    }
  };

  const openPermissions = (profile: Profile) => {
    setPermissionFor(profile);
    const source = (profile as Profile & { effectivePermissions?: Record<PermissionKey, boolean> }).effectivePermissions;
    const draft: Record<string, boolean> = {};
    for (const permission of PERMISSIONS) {
      draft[permission.key] = source?.[permission.key] ?? false;
    }
    setPermissionDraft(draft);
  };

  const savePermissions = async () => {
    if (!permissionFor) return;
    await mutate('PUT', `/api/profiles/${permissionFor.id}/permissions`, { permissions: permissionDraft });
    notify('Permissions updated', 'success');
    setPermissionFor(null);
    await refreshProfiles();
    await refresh();
  };

  const openNewProfile = () => {
    setEditingProfile(null);
    setNewProfile({ ...DEFAULT_PROFILE_FORM });
    setProfileError('');
    setProfileModal(true);
  };

  const editProfile = (profile: Profile) => {
    setEditingProfile(profile);
    setNewProfile({ ...DEFAULT_PROFILE_FORM, displayName: profile.displayName, role: profile.role,
      avatar: profile.avatar, color: profile.color, email: profile.email ?? '', sortOrder: profile.sortOrder,tvCalendarSources:profile.tvCalendarSources??[] });
    setProfileError('');
    setProfileModal(true);
  };

  const saveProfile = async () => {
    setProfileBusy(true);
    setProfileError('');
    try {
      const identity = { displayName: newProfile.displayName, avatar: newProfile.avatar,
        color: newProfile.color, email: newProfile.email.trim() || null };
      const administrative = canManageProfiles ? { role: newProfile.role, sortOrder: newProfile.sortOrder,tvCalendarSources:newProfile.tvCalendarSources } : {};
      if (editingProfile) {
        await mutate('PATCH', `/api/profiles/${editingProfile.id}`, { ...identity, ...administrative,
          version: editingProfile.version,
          ...(newProfile.pin ? { pin: newProfile.pin } : {}),
          ...(newProfile.password ? { password: newProfile.password } : {}),
          ...(newProfile.currentSecret ? { currentSecret: newProfile.currentSecret } : {}),
        });
      } else {
        await mutate('POST', '/api/profiles', { ...identity, ...administrative,
          pin: newProfile.pin || null, password: newProfile.password || null });
      }
      notify(editingProfile ? 'Profile updated' : 'Profile added', 'success');
      setProfileModal(false);
      setEditingProfile(null);
      setNewProfile({ ...DEFAULT_PROFILE_FORM });
      await refreshProfiles();
      await refresh();
    } catch (error) {
      setProfileError((error as Error).message);
    } finally {
      setProfileBusy(false);
    }
  };

  const removeProfile = async (profile: Profile) => {
    if (
      !window.confirm(
        `Delete ${profile.displayName} from this household?\n\nThey will no longer be able to sign in. Their past chores, events and other history will stay on the household record.`,
      )
    ) {
      return;
    }
    try {
      await mutate('DELETE', `/api/profiles/${profile.id}`);
      notify(`${profile.displayName} deleted from the household`, 'success');
      await refreshProfiles();
      await refresh();
    } catch {
      // mutate already shows the server's error message.
    }
  };

  const changePin = async () => {
    await mutate('POST', '/api/auth/credentials', {
      currentSecret: pinForm.current,
      pin: pinForm.next || null,
    });
    notify('PIN updated — sign in again', 'success');
    setPinModal(false);
    setPinForm({ current: '', next: '' });
    await logout();
  };

  const approvePairing = async () => {
    setPairBusy(true);
    try {
      const result = await api.post<{ profileName: string }>('/api/pair/approve', { code: pairCode });
      setPairResult({ ok: true, message: `Approved for ${result.profileName}. The television will open in a moment.` });
      setPairCode('');
      await refreshDevices();
    } catch (err) {
      setPairResult({ ok: false, message: err instanceof ApiError ? err.message : 'That code could not be approved.' });
    } finally {
      setPairBusy(false);
    }
  };

  const revokeDevice = async (device: DeviceSession) => {
    const plan = tvDeletePlan(me?.role, device);
    if (plan.deleteTv && !confirmTvDelete('this TV', Boolean(plan.screenKey))) return;
    try {
      await mutate('DELETE', plan.path);
      notify(plan.deleteTv ? 'TV deleted' : `${DEVICE_LABELS[device.device] ?? 'Device'} signed out`, 'success');
    } catch {
      notify(plan.deleteTv ? 'Could not delete that TV' : 'Could not sign that device out', 'error');
    }
    await refreshDevices();
  };

  const downloadBackup = async () => {
    try {
      const response = await fetch('/api/admin/backup', { method: 'POST', credentials: 'same-origin' });
      if (!response.ok) {
        notify('Backup failed', 'error');
        await refreshDiagnostics();
        return;
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `family-command-center-${new Date().toISOString().slice(0, 10)}.db`;
      link.click();
      URL.revokeObjectURL(url);
      notify('Backup downloaded — keep a copy off this computer', 'success');
      await refreshDiagnostics();
    } catch {
      notify('Backup failed', 'error');
      await refreshDiagnostics();
    }
  };

  return (
    <div className="page">
      <Page
        title="Settings"
        subtitle={`${household?.name ?? 'Household'} · ${timezone}`}
        icon="settings"
        help="settings"
        actions={
          <div className="chip-row">
            <button className="btn btn--sm" onClick={() => setPinModal(true)} data-focusable>
              <Icon name="lock" size={14} /> Change my PIN
            </button>
            <button className="btn btn--sm btn--danger" onClick={() => void logout()} data-focusable>
              <Icon name="logout" size={14} /> Sign out
            </button>
          </div>
        }
      />

      <div className="stat-row">
        <Stat
          icon="server"
          accent="green"
          label="Server"
          value={data?.server ? 'Online' : 'Local'}
          sub={data?.server ? `v${data.server.version} · Node ${data.server.node}` : 'Self-hosted'}
        />
        <Stat icon="users" accent="blue" label="Profiles" value={list.length} sub={`${list.filter((p) => p.role !== 'child').length} adults`} />
        <Stat
          icon="bell"
          accent="purple"
          label="Notifications"
          value="On"
          sub="In-app reminders are always local"
        />
        <Stat
          icon="shield"
          accent="amber"
          label="Privacy"
          value={settings?.tvFinancePrivacy ? 'TV locked' : 'TV open'}
          sub="Financial details on shared screens"
        />
      </div>

      <div className="settings-layout">
        <Panel title="Settings" subtitle="Customize your home" icon="settings" accent="blue">
          <div className="settings-nav">
            {[
              { id: 'profiles' as Section, label: 'Profiles', desc: 'Members, roles and permissions', icon: 'users' as const },
              ...(isAdmin
                ? [{ id: 'modules' as Section, label: 'Modules', desc: 'Tiles, navigation order and visibility', icon: 'dashboard' as const }]
                : []),
              { id: 'household' as Section, label: 'Family rules', desc: 'Approvals, visibility, invites', icon: 'shield' as const },
              { id: 'notifications' as Section, label: 'Notifications', desc: 'Alerts and reminders', icon: 'bell' as const },
              ...(canOpenStudio
                ? [{
                    id: 'studio' as Section,
                    label: 'Kiosk Studio',
                    desc: isAdmin
                      ? 'Pages, protection and what each screen opens to'
                      : canEditOwnPages
                        ? 'Your own pages on the household TV'
                        : 'Lock this device into Kiosk Studio',
                    icon: 'dashboard' as const,
                  }]
                : []),
              { id: 'display' as Section, label: 'Branding & Appearance', desc: 'Name, logo, colour scheme', icon: 'sun' as const },
              ...(me?.role === 'admin' || me?.role === 'parent'
                ? [{ id: 'frame' as Section, label: 'Family Frame', desc: 'TV photo albums and family uploads', icon: 'image' as const }]
                : []),
              { id: 'devices' as Section, label: 'Devices', desc: 'Signed-in screens and TV pairing', icon: 'server' as const },
              { id: 'connections' as Section, label: 'Connections', desc: 'Calendar feed and integrations', icon: 'wifi' as const },
              { id: 'data' as Section, label: 'Data & backups', desc: 'Backup, export, diagnostics', icon: 'server' as const },
            ].map((item) => (
              <button
                key={item.id}
                className={`settings-nav__item ${section === item.id ? 'settings-nav__item--active' : ''}`}
                onClick={() => setSection(item.id)}
                data-focusable
              >
                <Icon name={item.icon} size={17} />
                <span>
                  {item.label}
                  <small>{item.desc}</small>
                </span>
              </button>
            ))}
            {isAdmin ? (
              <Link className="settings-nav__item" to="/settings/network" data-focusable>
                <Icon name="server" size={17} />
                <span>
                  Server setup
                  <small>Server controls, public HTTPS, Caddy and provider credentials</small>
                </span>
              </Link>
            ) : null}
          </div>
        </Panel>

        <div className="stack gap-12">
          {section === 'modules' && isAdmin ? (
            <Panel
              title="Modules"
              subtitle="Choose what FCC offers, its navigation order and what each profile or display sees"
              icon="dashboard"
              accent="teal"
            >
              {settings ? (
                <ModuleManager
                  modules={settings.modules}
                  visibility={settings.moduleVisibility}
                  profiles={list.map((profile) => ({
                    id: profile.id,
                    name: profile.displayName,
                  }))}
                  displays={normalizeKioskStudio(settings.kioskStudio).displays.map((display) => ({
                    id: display.id,
                    name: display.name,
                  }))}
                  onSave={async ({ modules, visibility }) => {
                    await saveSetting({ modules, moduleVisibility: visibility });
                  }}
                  onNotify={(message, tone) => notify(message, tone)}
                />
              ) : (
                <p className="muted">Loading modules…</p>
              )}
            </Panel>
          ) : null}

          {section === 'profiles' ? (
            <>
              <Panel
                title="Family Profiles"
                subtitle={`${list.filter((p) => p.active).length} active`}
                icon="users"
                accent="blue"
                action={
                  canManageProfiles ? (
                    <button className="panel__action" onClick={openNewProfile} data-focusable>
                      <Icon name="plus" size={13} /> Add profile
                    </button>
                  ) : null
                }
              >
                {list.map((profile) => (
                  <div key={profile.id} className="profile-tile">
                    {(canManageProfiles || profile.id === me?.id) && !readOnly ? <button type="button" title="Edit profile and avatar"
                      aria-label={`Change avatar for ${profile.displayName}`} onClick={() => editProfile(profile)} data-focusable>
                      <Avatar profile={profile} size="lg" />
                    </button> : <Avatar profile={profile} size="lg" />}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                        {profile.displayName}
                        {profile.id === me?.id ? ' (you)' : ''}
                      </div>
                      <div className="muted" style={{ fontSize: 11.5 }}>
                        {ROLE_LABELS[profile.role]} · {profile.hasPin ? 'PIN' : 'No PIN'}
                        {profile.hasPassword ? ' · password' : ''}
                      </div>
                    </div>
                    <div className="spacer" />
                    {profile.role === 'admin' ? <span className="pill pill--approval">Admin</span> : null}
                    {(canManageProfiles || profile.id === me?.id) ? <button className="btn btn--sm" disabled={readOnly}
                      aria-label={`Edit ${profile.displayName}`} onClick={() => editProfile(profile)} data-focusable>
                      <Icon name="edit" size={13} /> Edit
                    </button> : null}
                    {canManageProfiles ? (
                      <>
                        <button className="btn btn--sm" onClick={() => openPermissions(profile)} data-focusable>
                          Permissions
                        </button>
                        {profile.id === me?.id ? null : (
                          <button
                            className="btn btn--sm btn--danger"
                            onClick={() => void removeProfile(profile)}
                            aria-label={`Delete ${profile.displayName}`}
                            title={`Delete ${profile.displayName}`}
                            data-focusable
                          >
                            <Icon name="trash" size={14} /> Delete
                          </button>
                        )}
                      </>
                    ) : null}
                  </div>
                ))}
                {list.length === 0 ? <EmptyState icon="users" title="No profiles" /> : null}
              </Panel>

              <Panel title="Family management & safety" subtitle="What each role can see and do" icon="shield" accent="amber">
                <div className="setting-row">
                  <div className="setting-row__text">
                    <div className="setting-row__title">Chore approval</div>
                    <div className="setting-row__desc">New chores need a parent's check before they count as done</div>
                  </div>
                  <div className="setting-row__control">
                    <Toggle
                      checked={settings?.requireChoreApproval ?? true}
                      onChange={(next) => void saveSetting({ requireChoreApproval: next })}
                      label="Require chore approval"
                    />
                  </div>
                </div>
                <div className="setting-row">
                  <div className="setting-row__text">
                    <div className="setting-row__title">Hide finances from kids</div>
                    <div className="setting-row__desc">Bills, budgets and amounts stay private to parents</div>
                  </div>
                  <div className="setting-row__control">
                    <Toggle
                      checked={!list.some((p) => p.role === 'child' && p.permissions.view_finances)}
                      onChange={(next) => {
                        void (async () => {
                          for (const child of list.filter((p) => p.role === 'child')) {
                            await mutate('PUT', `/api/profiles/${child.id}/permissions`, {
                              permissions: { ...child.permissions, view_finances: !next },
                            });
                          }
                          await refreshProfiles();
                          notify(next ? 'Finances hidden from children' : 'Children may view finances', 'success');
                        })();
                      }}
                      label="Hide finances from children"
                    />
                  </div>
                </div>
                <div className="setting-row">
                  <div className="setting-row__text">
                    <div className="setting-row__title">TV finance privacy</div>
                    <div className="setting-row__desc">Amounts on the shared TV stay hidden until a parent enters a PIN</div>
                  </div>
                  <div className="setting-row__control">
                    <Toggle
                      checked={settings?.tvFinancePrivacy ?? true}
                      onChange={(next) => void saveSetting({ tvFinancePrivacy: next })}
                      label="TV finance privacy"
                    />
                  </div>
                </div>
                <div className="setting-row">
                  <div className="setting-row__text">
                    <div className="setting-row__title">TV editing lock</div>
                    <div className="setting-row__desc">
                      TVs are view-only. Adds, edits and check-offs must happen on a phone or computer.
                    </div>
                  </div>
                  <div className="setting-row__control">
                    <Toggle
                      checked={settings?.tvReadOnly ?? true}
                      onChange={(next) => void saveSetting({ tvReadOnly: next })}
                      label="TV editing lock"
                    />
                  </div>
                </div>
                <div className="setting-row">
                  <div className="setting-row__text">
                    <div className="setting-row__title">Rewards & points</div>
                    <div className="setting-row__desc">Chore point goals, reward requests and streaks</div>
                  </div>
                  <div className="setting-row__control">
                    <Toggle
                      checked={settings?.rewardsEnabled ?? true}
                      onChange={(next) => void saveSetting({ rewardsEnabled: next })}
                      label="Rewards"
                    />
                  </div>
                </div>
                <div className="setting-row">
                  <div className="setting-row__text">
                    <div className="setting-row__title">Kids can edit chores & groceries</div>
                    <div className="setting-row__desc">Lets children add items and tick off their own chores</div>
                  </div>
                  <div className="setting-row__control">
                    <Toggle
                      checked={list.filter((p) => p.role === 'child').every((p) => p.permissions.assign_chores !== true)}
                      onChange={() => undefined}
                      label="Kids edit"
                    />
                  </div>
                </div>
              </Panel>
            </>
          ) : null}

          {section === 'household' ? (
            <Panel title="Household" subtitle="Name, timezone and shared rules" icon="home" accent="blue">
              <div className="form-grid">
                <Field label="Household name">
                  <input
                    className="input"
                    defaultValue={household?.name ?? ''}
                    onBlur={(event) => {
                      if (event.target.value && event.target.value !== household?.name) {
                        void mutate('PATCH', '/api/settings', { householdName: event.target.value }).then(async () => {
                          await refreshSettings();
                          await refresh();
                          notify('Household renamed', 'success');
                        });
                      }
                    }}
                    disabled={!isAdmin}
                  />
                </Field>
                <Field label="Timezone">
                  <input
                    className="input"
                    defaultValue={timezone}
                    onBlur={(event) => {
                      if (event.target.value && event.target.value !== timezone) {
                        void mutate('PATCH', '/api/settings', { timezone: event.target.value }).then(() => refreshSettings());
                      }
                    }}
                    disabled={!isAdmin}
                  />
                </Field>
              </div>
              <div className="banner" style={{ marginTop: 10 }}>
                <Icon name="shield" size={15} />
                <span>
                  Role defaults apply automatically; per-profile overrides are set under Profiles → Permissions. Every rule is
                  enforced by the server, not just hidden in the interface.
                </span>
              </div>
              <div className="section-title">Role defaults</div>
              {(['admin', 'parent', 'child', 'guest'] as Role[]).map((role) => (
                <div key={role} className="setting-row">
                  <div className="setting-row__text">
                    <div className="setting-row__title">{ROLE_LABELS[role]}</div>
                    <div className="setting-row__desc">
                      {PERMISSIONS.filter((p) => (p.defaultRoles ?? p.roles).includes(role))
                        .map((p) => p.label)
                        .slice(0, 5)
                        .join(' · ')}
                    </div>
                  </div>
                </div>
              ))}
            </Panel>
          ) : null}

          {section === 'studio' && isAdmin && settings ? (
            <Panel
              title="Kiosk Studio"
              subtitle="Pages, protection and what each screen opens to"
              icon="dashboard"
              accent="blue"
            >
              <KioskDeviceLock />
              <div className="section-title">Pages and screens</div>
              <KioskStudioManager
                studio={normalizeKioskStudio(settings.kioskStudio)}
                profiles={list.map((profile) => ({ id: profile.id, name: profile.displayName, role: profile.role }))}
                currentProfileId={me?.id}
                moduleSettings={settings}
                moduleVisibility={settings.moduleVisibility}
                onSave={async (next) => {
                  // Send the revision these pages started from. The server refuses
                  // the save if another screen saved first, so neither change is lost.
                  await saveSetting({ kioskStudio: next, kioskStudioRev: settings.kioskStudioRev ?? 0 });
                }}
                onNotify={(message, tone) => notify(message, tone)}
              />

              <div className="section-title" style={{ marginTop: 26 }}>Display protection</div>
              <p className="muted">
                Screen care for the wall display. These settings are shared by every kiosk in the household.
              </p>
              <div className="banner">
                <Icon name="shield" size={15} />
                <span>
                  Display protection is optional and independent of the selected theme. It reduces prolonged static-image
                  exposure, but panel movement, pixel shifting and scheduled dimming are not a guarantee against burn-in.
                  Use the television&apos;s own screen-care and brightness settings as well.
                </span>
              </div>

              <div className="setting-row">
                <div className="setting-row__text">
                  <div className="setting-row__title">Display protection</div>
                  <div className="setting-row__desc">
                    Move the kiosk panels, shift the whole display and allow scheduled dimming. Turning this off leaves the
                    kiosk layout fixed.
                  </div>
                </div>
                <div className="setting-row__control">
                  <Toggle
                    checked={kioskProtection}
                    onChange={(next) => void saveSetting({ kioskDisplayProtection: next })}
                    label="Kiosk display protection"
                  />
                </div>
              </div>

              <div className={`kiosk-settings ${kioskProtection ? '' : 'kiosk-settings--disabled'}`}>
                <div className="form-grid">
                  <Field label="Rearrange panels" hint="Panels are paused while someone is using the kiosk">
                    <select
                      className="select"
                      value={settings?.kioskRotationMinutes ?? 5}
                      onChange={(event) =>
                        void saveSetting({ kioskRotationMinutes: Number(event.target.value) as 2 | 5 | 10 })
                      }
                      disabled={!kioskProtection}
                    >
                      <option value={2}>Every 2 minutes</option>
                      <option value={5}>Every 5 minutes (default)</option>
                      <option value={10}>Every 10 minutes</option>
                    </select>
                  </Field>
                  <Field label="Panel transition" hint="Reduced-motion devices skip animated movement">
                    <select
                      className="select"
                      value={settings?.kioskTransition ?? 'slide'}
                      onChange={(event) =>
                        void saveSetting({ kioskTransition: event.target.value as 'slide' | 'fade' | 'none' })
                      }
                      disabled={!kioskProtection}
                    >
                      <option value="slide">Slide</option>
                      <option value="fade">Crossfade</option>
                      <option value="none">None (instant swap)</option>
                    </select>
                  </Field>
                </div>

                <div className="setting-row">
                  <div className="setting-row__text">
                    <div className="setting-row__title">Pixel shifting</div>
                    <div className="setting-row__desc">
                      Nudge the whole interface, including the clock and header, by a pixel or two on a slow cycle.
                    </div>
                  </div>
                  <div className="setting-row__control">
                    <Toggle
                      checked={settings?.kioskPixelShift ?? true}
                      onChange={(next) => void saveSetting({ kioskPixelShift: next })}
                      label="Kiosk pixel shifting"
                    />
                  </div>
                </div>

                <div className="section-title">Scheduled dimming</div>
                <div className="setting-row">
                  <div className="setting-row__text">
                    <div className="setting-row__title">Dim overnight</div>
                    <div className="setting-row__desc">Lower the kiosk brightness during a chosen period</div>
                  </div>
                  <div className="setting-row__control">
                    <Toggle
                      checked={kioskDim}
                      onChange={(next) => void saveSetting({ kioskDimEnabled: next })}
                      label="Scheduled kiosk dimming"
                    />
                  </div>
                </div>
                <div className="form-grid">
                  <Field label="Dim from">
                    <input
                      className="input"
                      type="time"
                      value={settings?.kioskDimStart ?? '21:00'}
                      onChange={(event) => void saveSetting({ kioskDimStart: event.target.value })}
                      disabled={!kioskProtection || !kioskDim}
                    />
                  </Field>
                  <Field label="Until">
                    <input
                      className="input"
                      type="time"
                      value={settings?.kioskDimEnd ?? '07:00'}
                      onChange={(event) => void saveSetting({ kioskDimEnd: event.target.value })}
                      disabled={!kioskProtection || !kioskDim}
                    />
                  </Field>
                </div>

                <div className="section-title">Scheduled screen off</div>
                <div className="setting-row">
                  <div className="setting-row__text">
                    <div className="setting-row__title">Blank the kiosk overnight</div>
                    <div className="setting-row__desc">
                      Shows a black overlay during the chosen period. The television stays powered on, but data and layout
                      changes continue safely behind it; a remote key or touch wakes the kiosk for two minutes.
                    </div>
                  </div>
                  <div className="setting-row__control">
                    <Toggle
                      checked={kioskScreenOff}
                      onChange={(next) => void saveSetting({ kioskScreenOffEnabled: next })}
                      label="Scheduled kiosk screen off"
                    />
                  </div>
                </div>
                <div className="form-grid">
                  <Field label="Screen off from">
                    <input
                      className="input"
                      type="time"
                      value={settings?.kioskScreenOffStart ?? '23:00'}
                      onChange={(event) => void saveSetting({ kioskScreenOffStart: event.target.value })}
                      disabled={!kioskProtection || !kioskScreenOff}
                    />
                  </Field>
                  <Field label="Until">
                    <input
                      className="input"
                      type="time"
                      value={settings?.kioskScreenOffEnd ?? '06:00'}
                      onChange={(event) => void saveSetting({ kioskScreenOffEnd: event.target.value })}
                      disabled={!kioskProtection || !kioskScreenOff}
                    />
                  </Field>
                </div>
              </div>

              <div className="banner" style={{ marginTop: 8 }}>
                <Icon name="help" size={15} />
                <span>
                  Times use the household timezone. A period can cross midnight; for example, 23:00 to 06:00. These settings
                  never change the selected theme.
                </span>
              </div>
            </Panel>
          ) : null}

          {section === 'studio' && !isAdmin && me && (isParent || canEditOwnPages) ? (
            <Panel
              title="Kiosk Studio"
              subtitle={canEditOwnPages ? 'Your own pages and this device' : 'Lock this device into Kiosk Studio'}
              icon="dashboard"
              accent="teal"
            >
              <KioskDeviceLock />
              {canEditOwnPages ? (
                <>
                  <div className="section-title">Your own pages</div>
                  <p className="muted">
                    A parent or administrator allowed you to look after these pages. They show on every screen you sign in to.
                  </p>
                  <KioskStudioManager
                    studio={ownStudio}
                    scope="profile"
                    currentProfileId={me.id}
                    moduleSettings={householdSettings}
                    moduleVisibility={householdSettings?.moduleVisibility}
                    profiles={list.map((profile) => ({ id: profile.id, name: profile.displayName, role: profile.role }))}
                    onSave={async (next) => {
                      const entry = profilePageSet(next, me.id);
                      if (!entry) return;
                      await api.patch('/api/kiosk/pages', {
                        navigation: entry.navigation,
                        idlePauseSeconds: entry.idlePauseSeconds,
                        homePageId: entry.homePageId,
                        pages: entry.pages,
                      });
                      await refresh();
                      notify('Your kiosk pages are saved', 'success');
                    }}
                    onNotify={(message, tone) => notify(message, tone)}
                  />
                </>
              ) : (
                <p className="muted">
                  Only an administrator can edit household pages, display protection and named displays. You can lock this tablet into Kiosk Studio with the switch above. Unlock it from another device in Settings → Family Frame → TV screens.
                </p>
              )}
            </Panel>
          ) : null}

          {section === 'notifications' ? (
            <Panel title="Notifications" subtitle="Local reminders, no cloud required" icon="bell" accent="purple">
              <DeviceNotifications />
              <div className="section-title">Quiet hours and tests</div>
              <div className="setting-row">
                <div className="setting-row__text">
                  <div className="setting-row__title">Quiet hours</div>
                  <div className="setting-row__desc">Hold non-urgent reminders overnight</div>
                </div>
                <div className="setting-row__control">
                  <Toggle
                    checked={settings?.quietHours.enabled ?? false}
                    onChange={(next) =>
                      void saveSetting({
                        quietHours: {
                          ...(settings?.quietHours ?? { start: '21:30', end: '07:00', enabled: false }),
                          enabled: next,
                        },
                      })
                    }
                    label="Quiet hours"
                  />
                </div>
              </div>
              <div className="form-grid" style={{ marginTop: 8 }}>
                <Field label="Quiet from">
                  <input
                    className="input"
                    type="time"
                    value={settings?.quietHours.start ?? '21:30'}
                    onChange={(event) =>
                      void saveSetting({
                        quietHours: {
                          ...(settings?.quietHours ?? { start: '21:30', end: '07:00', enabled: false }),
                          start: event.target.value,
                        },
                      })
                    }
                  />
                </Field>
                <Field label="Until">
                  <input
                    className="input"
                    type="time"
                    value={settings?.quietHours.end ?? '07:00'}
                    onChange={(event) =>
                      void saveSetting({
                        quietHours: {
                          ...(settings?.quietHours ?? { start: '21:30', end: '07:00', enabled: false }),
                          end: event.target.value,
                        },
                      })
                    }
                  />
                </Field>
              </div>
              <div className="setting-row" style={{ marginTop: 6 }}>
                <div className="setting-row__text">
                  <div className="setting-row__title">Test notifications</div>
                  <div className="setting-row__desc">Sends a notification to this device</div>
                </div>
                <button
                  className="btn btn--sm"
                  onClick={() => void mutate('POST', '/api/admin/test-notification').then(() => notify('Test notification sent', 'success'))}
                  data-focusable
                >
                  Send test
                </button>
              </div>
              <div className="banner" style={{ marginTop: 8 }}>
                <Icon name="bell" size={15} />
                <span>
                  Reminders appear in the notification tray on every signed-in device and follow the household timezone. Email and
                  push services are optional and never required.
                </span>
              </div>
            </Panel>
          ) : null}

          {section === 'display' ? (
            <Panel title="Branding & Appearance" subtitle="Identity and appearance for every screen" icon="sun" accent="teal">
              <div className="setting-row">
                <div className="setting-row__text">
                  <div className="setting-row__title">24-hour clock</div>
                  <div className="setting-row__desc">Show 18:30 instead of 6:30 PM</div>
                </div>
                <div className="setting-row__control">
                  <Toggle
                    checked={settings?.use24Hour ?? false}
                    onChange={(next) => void saveSetting({ use24Hour: next })}
                    label="24-hour clock"
                  />
                </div>
              </div>
              <div className="setting-row">
                <div className="setting-row__text">
                  <div className="setting-row__title">Week starts on Monday</div>
                  <div className="setting-row__desc">Applies to calendar and meal plans</div>
                </div>
                <div className="setting-row__control">
                  <Toggle
                    checked={(settings?.weekStartsOn ?? 0) === 1}
                    onChange={(next) => void saveSetting({ weekStartsOn: next ? 1 : 0 })}
                    label="Week starts Monday"
                  />
                </div>
              </div>
              <div className="setting-row">
                <div className="setting-row__text">
                  <div className="setting-row__title">Television mode</div>
                  <div className="setting-row__desc">Add ?tv=1 to the address for large text and remote navigation</div>
                </div>
                <div className="setting-row__control">
                  <a className="btn btn--sm" href="?tv=1" target="_blank" rel="noreferrer">
                    <Icon name="server" size={14} /> Open TV layout
                  </a>
                </div>
              </div>
              <div className="section-title">Branding</div>
              <BrandingPanel />

              <div className="section-title">Colour scheme and household display appearance</div>
              <AppearanceEditor />
              <DisplayVisualSettings />

              <div className="section-title">Event categories</div>
              <div className="chip-row">
                {(settings?.eventCategories ?? []).map((category) => (
                  <span key={category.id} className="chip" style={{ borderColor: category.color, color: category.color }}>
                    <span className="chip__dot" /> {category.label}
                  </span>
                ))}
              </div>
            </Panel>
          ) : null}

          {section === 'devices' && !readOnly && (me?.role === 'admin' || me?.role === 'parent') ? <ConnectionPanel /> : null}
          {section === 'devices' && !readOnly && can('edit_recipes') && isModuleActive(settings, 'dishweaver') ? <ReelcipeSyncPanel /> : null}
          {section === 'devices' ? (
            <Panel title="Devices & pairing" subtitle="Every screen signed in to this household" icon="server" accent="blue">
              <div className="section-title">Pair a television</div>
              <p className="setting-row__desc" style={{ marginBottom: 8 }}>
                Open FCC on the TV, scan its QR with a signed-in parent’s phone, and tap Approve TV.
                The television connects automatically. No pairing code or invitation link needs to be typed on the TV.
              </p>
              <p className="setting-row__desc">The code field below is for older TV apps using home-network pairing.</p>
              <details><summary>Older LAN apps: enter a pairing code</summary>
              {me?.role === 'admin' || me?.role === 'parent' ? (
                <div className="pair-approve">
                  <input
                    className="input pair-approve__input"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={pairCode}
                    placeholder="000000"
                    aria-label="Six-digit pairing code from the television"
                    onChange={(event) => {
                      setPairCode(event.target.value.replace(/\D/g, '').slice(0, 6));
                      setPairResult(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && pairCode.length === 6 && !pairBusy) void approvePairing();
                    }}
                    data-focusable
                  />
                  <button
                    className="btn btn--primary btn--sm"
                    disabled={pairCode.length !== 6 || pairBusy}
                    onClick={() => void approvePairing()}
                    data-focusable
                  >
                    <Icon name="check" size={14} /> {pairBusy ? 'Approving…' : 'Approve'}
                  </button>
                </div>
              ) : (
                <div className="banner">
                  <Icon name="lock" size={15} />
                  <span>Only a parent or administrator can approve a television.</span>
                </div>
              )}
              {pairResult ? (
                <div
                  className={`banner ${pairResult.ok ? '' : 'banner--warn'}`}
                  style={{ marginTop: 8, borderColor: pairResult.ok ? 'var(--green)' : undefined }}
                >
                  <Icon name={pairResult.ok ? 'check' : 'alert'} size={15} />
                  <span>{pairResult.message}</span>
                </div>
              ) : null}

              </details>

              <div className="section-title">Signed-in screens</div>
              {(deviceData?.devices ?? []).length === 0 ? (
                <EmptyState icon="server" title="No devices yet" hint="Sign in on a phone, tablet or TV." />
              ) : null}
              {(deviceData?.devices ?? []).map((device) => {
                const plan = tvDeletePlan(me?.role, device);
                return (
                  <div key={device.id} className="device-row">
                    <Avatar name={device.profileName} avatar={device.avatar} size="sm" />
                    <div className="device-row__main">
                      <div className="device-row__title">
                        {device.profileName}
                        <span className="pill pill--muted" style={{ marginLeft: 8 }}>
                          {DEVICE_LABELS[device.device] ?? device.device}
                        </span>
                        {device.device === 'tv' ? (
                          <span className="pill pill--muted" style={{ marginLeft: 6 }}>
                            {device.kind === 'tv-unlocked' ? 'finances unlocked' : 'finances hidden'}
                          </span>
                        ) : null}
                        {device.current ? (
                          <span className="pill pill--done" style={{ marginLeft: 6 }}>
                            this screen
                          </span>
                        ) : null}
                      </div>
                      <div className="device-row__meta">Last active {timeAgo(device.lastSeenAt)} · signed in {timeAgo(device.createdAt)}</div>
                    </div>
                    {device.current ? null : (
                      <button
                        className={`btn btn--sm ${plan.deleteTv ? 'btn--danger' : 'btn--ghost'}`}
                        onClick={() => void revokeDevice(device)}
                        aria-label={plan.deleteTv
                          ? `Delete TV signed in as ${device.profileName}`
                          : device.device === 'tv' ? `Sign out TV signed in as ${device.profileName}` : undefined}
                        data-focusable
                      >
                        <Icon name={plan.deleteTv ? 'trash' : 'logout'} size={14} />
                        {plan.label}
                      </button>
                    )}
                  </div>
                );
              })}
              <div className="banner" style={{ marginTop: 10 }}>
                <Icon name="shield" size={15} />
                <span>
                  A television session starts with household finances hidden; a parent unlocks them on the TV when needed. Deleting
                  a TV removes its screen settings and ends its session immediately. Signing a device out ends its session immediately.
                </span>
              </div>
            </Panel>
          ) : null}

          {section === 'frame' ? (
            <Panel title="Family Frame" subtitle="Photos on your TV, and uploads from the family" icon="image" accent="blue">
              <FamilyFrameSettings />
            </Panel>
          ) : null}

          {section === 'connections' ? (
            <Panel title="Connections & integrations" subtitle="Optional — the household works without any of them" icon="wifi" accent="amber">
              <div className="banner" role="note" style={{ marginBottom: 10 }}>
                <Icon name="lock" size={15} />
                <span>
                  <strong>Treat this screen as sensitive.</strong> It shows private calendar addresses, account details and connection fields. Use it where others cannot see the screen, and do not share screenshots.
                </span>
              </div>
              <ReaderLinkSettings />
              {feedUrl ? (
                <div className="connector">
                  <span className="connector__icon">
                    <Icon name="calendar" size={15} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="setting-row__title">Calendar feed (ICS)</div>
                    <div
                      className="setting-row__desc ellipsis"
                      style={{ maxWidth: 420 }}
                      aria-label={showFeedUrl ? 'Private calendar feed address' : 'Hidden private calendar feed address'}
                    >
                      {showFeedUrl ? feedUrl : maskFeedAddress(feedUrl)}
                    </div>
                  </div>
                  <div className="spacer" />
                  <button
                    className="btn btn--sm"
                    type="button"
                    aria-pressed={showFeedUrl}
                    onClick={() => setShowFeedUrl((shown) => !shown)}
                    data-focusable
                  >
                    <Icon name="lock" size={14} /> {showFeedUrl ? 'Hide address' : 'Show address'}
                  </button>
                  <button
                    className="btn btn--sm"
                    type="button"
                    title="Copy the private feed address"
                    onClick={() => {
                      void navigator.clipboard?.writeText(feedUrl);
                      notify('Feed address copied', 'success');
                    }}
                    data-focusable
                  >
                    Copy
                  </button>
                </div>
              ) : null}
              <div className="feed-block">
                <div className="feed-block__head">
                  <span className="connector__icon">
                    <Icon name="calendar" size={15} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="setting-row__title">Subscribed calendars (read-only)</div>
                    <div className="setting-row__desc">
                      Paste a calendar link from Google, Apple, Outlook, a school or a club. Its events appear on the household
                      calendar and are refreshed automatically; each one is kept on this server, so it stays visible while the
                      source is unreachable.
                    </div>
                  </div>
                </div>

                {(feedData?.feeds ?? []).map((feed) => (
                  <div key={feed.id} className="feed-row">
                    <span className="feed-row__dot" style={{ background: feed.color }} />
                    <div className="feed-row__main">
                      <div className="feed-row__title">{feed.name}</div>
                      <div className="feed-row__meta ellipsis">
                        {feed.lastStatus === 'error'
                          ? feed.lastError
                          : `${feed.eventCount} event${feed.eventCount === 1 ? '' : 's'}${
                              feed.lastSyncAt ? ` · checked ${timeAgo(feed.lastSyncAt)}` : ''
                            }`}
                      </div>
                    </div>
                    <span
                      className={`pill ${
                        feed.lastStatus === 'error' ? 'pill--overdue' : feed.lastStatus === 'ok' ? 'pill--done' : 'pill--muted'
                      }`}
                    >
                      {feed.lastStatus === 'error' ? 'Problem' : feed.lastStatus === 'ok' ? 'Synced' : 'Waiting'}
                    </span>
                    {canConnectCalendars ? (
                      <>
                        <button
                          className="btn btn--sm btn--ghost"
                          onClick={() => void syncFeed(feed)}
                          disabled={feedBusy === feed.id}
                          data-focusable
                        >
                          <Icon name="refresh" size={14} /> Refresh
                        </button>
                        <button
                          className="btn btn--sm btn--ghost"
                          onClick={() => void removeFeed(feed)}
                          disabled={feedBusy === feed.id}
                          aria-label={`Remove ${feed.name}`}
                          data-focusable
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </>
                    ) : null}
                  </div>
                ))}

                {canConnectCalendars ? (
                  <div className="feed-add">
                    <input
                      className="input"
                      placeholder="Calendar name (optional)"
                      value={feedDraft.name}
                      onChange={(event) => setFeedDraft((draft) => ({ ...draft, name: event.target.value }))}
                      aria-label="Calendar name"
                    />
                    <input
                      className="input"
                      placeholder="https://example.com/calendar.ics"
                      value={feedDraft.url}
                      onChange={(event) => setFeedDraft((draft) => ({ ...draft, url: event.target.value }))}
                      aria-label="Calendar address"
                    />
                    <button
                      className="btn btn--sm btn--primary"
                      onClick={() => void addFeed()}
                      disabled={feedBusy === 'new' || !feedDraft.url.trim()}
                      data-focusable
                    >
                      <Icon name="plus" size={14} /> Add calendar
                    </button>
                  </div>
                ) : null}

                <details className="feed-help">
                  <summary>Where do I find the link?</summary>
                  <div className="feed-help__body">
                    <div>
                      <strong>Google Calendar</strong> — open it on a computer (the phone app hides this), gear icon →
                      Settings → pick the calendar → <em>Integrate calendar</em> → copy{' '}
                      <em>Secret address in iCal format</em>. That link is a password: anyone who has it can read the calendar.
                    </div>
                    <div>
                      <strong>Apple / iCloud</strong> — on icloud.com → Calendar, share icon next to the calendar →{' '}
                      <em>Public Calendar</em> → copy the <code>webcal://</code> link. Private iCloud calendars need an Apple
                      ID sign-in, which a link cannot do; export an <code>.ics</code> instead if the calendar must stay private.
                    </div>
                    <div>
                      <strong>Outlook / Microsoft 365</strong> — Outlook on the web → Settings → Calendar →{' '}
                      <em>Shared calendars</em> → <em>Publish a calendar</em> → “Can view all details” → copy the ICS link.
                    </div>
                    <div>
                      <strong>Samsung Calendar</strong> — it has no published link or public API of its own. Add the Google or
                      Outlook account to Samsung Calendar, then paste that calendar's link here and both stay in step.
                    </div>
                    <div>
                      <strong>Schools, clubs and portals</strong> — look for “Subscribe”, “iCal” or “Add to calendar” and paste
                      that address as-is. One link per calendar.
                    </div>
                  </div>
                </details>
              </div>
              <div className="feed-block" style={{ marginTop: 12 }}>
                <div className="feed-block__head">
                  <span className="connector__icon">
                    <Icon name="calendar" size={15} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="setting-row__title">Calendar connections</div>
                    <div className="setting-row__desc">
                      Connect a Google or Microsoft account to import all of its calendars, including read-only ones such as
                      Birthdays and Holidays. Calendars you can edit are also event destinations; read-only calendars never
                      offer edit or delete actions. Parents can add events; children can add but cannot edit or delete them.
                    </div>
                  </div>
                </div>
                <div className="oauth-note">
                  <strong>More than one family member can connect a calendar.</strong> Every parent and administrator can
                  add their own Google, Microsoft 365 or CalDAV account. All connected calendars appear together on the
                  shared household calendar, and each account can be disconnected independently. Give another family profile — including a child — the
                  <em> Connect calendars</em> permission under Profiles → Permissions if they should manage connections too.
                </div>

                {(connectionData?.connections ?? []).map((connection) => (
                  <div key={connection.id} className="feed-row">
                    <span className="feed-row__dot" style={{ background: connection.color }} />
                    <div className="feed-row__main">
                      <div className="feed-row__title">
                        {connection.name}{' '}
                        <span className="pill pill--muted">
                          {connection.provider === 'google'
                            ? 'Google'
                            : connection.provider === 'microsoft'
                              ? 'Microsoft 365'
                              : 'CalDAV'}
                        </span>{' '}
                        {!connection.writable ? <span className="pill pill--muted">Read-only</span> : null}
                      </div>
                      <div
                        className="feed-row__meta ellipsis"
                        title={connection.calendarName ?? connection.calendarId}
                      >
                        {connection.name === (connection.calendarName ?? connection.calendarId)
                          ? connection.calendarId
                          : (connection.calendarName ?? connection.calendarId)}
                        {connection.accountLabel &&
                        connection.accountLabel !== connection.name &&
                        connection.accountLabel !== (connection.calendarName ?? connection.calendarId)
                          ? ` · ${connection.accountLabel}`
                          : ''}
                      </div>
                      <div className="feed-row__meta ellipsis">
                        {connection.lastStatus === 'error'
                          ? connection.lastError
                          : `${connection.eventCount} event${connection.eventCount === 1 ? '' : 's'}${
                              connection.firstEventAt
                                ? ` · ${formatSyncedDate(connection.firstEventAt)}${
                                    connection.lastEventAt && connection.lastEventAt !== connection.firstEventAt
                                      ? `–${formatSyncedDate(connection.lastEventAt)}`
                                      : ''
                                  }`
                                : ''
                            }${connection.lastSyncAt ? ` · synced ${timeAgo(connection.lastSyncAt)}` : ''}`}
                      </div>
                    </div>
                    <span
                      className={`pill ${
                        connection.lastStatus === 'error'
                          ? 'pill--overdue'
                          : connection.lastStatus === 'ok'
                            ? 'pill--done'
                            : 'pill--muted'
                      }`}
                    >
                      {connection.lastStatus === 'error'
                        ? 'Problem'
                        : connection.lastStatus === 'ok'
                          ? 'Connected'
                          : 'Waiting'}
                    </span>
                    {canConnectCalendars ? (
                      <>
                        {connection.provider !== 'caldav' ? (
                          <button
                            className="btn btn--sm btn--ghost"
                            onClick={() => void addAllCalendars(connection)}
                            disabled={connectionBusy === connection.id}
                            title="Import every calendar in this account, including read-only calendars"
                            aria-label={`Add all calendars for ${connection.name}`}
                            data-focusable
                          >
                            <Icon name="calendar" size={14} /> Add all
                          </button>
                        ) : null}
                        <button
                          className="btn btn--sm btn--ghost"
                          onClick={() => void syncConnection(connection)}
                          disabled={connectionBusy === connection.id}
                          data-focusable
                        >
                          <Icon name="refresh" size={14} /> Sync
                        </button>
                        {connection.provider !== 'caldav' ? (
                          <button
                            className="btn btn--sm btn--ghost"
                            onClick={() => reconnectConnection(connection)}
                            disabled={
                              connectionBusy === connection.id ||
                              (connection.provider === 'google' ? !googleOAuthReady : !microsoftOAuthReady)
                            }
                            title="Sign in again to renew this provider authorization"
                            data-focusable
                          >
                            <Icon name="refresh" size={14} /> Reconnect
                          </button>
                        ) : null}
                        <button
                          className="btn btn--sm btn--ghost"
                          onClick={() => void removeConnection(connection)}
                          disabled={connectionBusy === connection.id}
                          aria-label={`Disconnect ${connection.name}`}
                          data-focusable
                        >
                          <Icon name="trash" size={14} />
                        </button>
                      </>
                    ) : null}
                  </div>
                ))}

                {canConnectCalendars ? (
                  <>
                    <div className="section-title">Google Calendar or Microsoft 365</div>
                    <div className="oauth-note">
                      <strong>No config file or terminal needed.</strong>{' '}
                      {isAdmin ? (
                        <>
                          Open <Link to="/settings/network">Server setup</Link>, paste the Google or Microsoft client
                          values, and save.
                        </>
                      ) : (
                        <>Ask a household administrator to finish Server setup with the provider client values.</>
                      )}{' '}
                      The app stores them in the protected data folder and enables the Connect buttons below. The redirect
                      URLs are shown here and can be copied into the provider console.
                    </div>
                    {oauthBaseMismatch ? (
                      <div className="banner">
                        <Icon name="alert" size={15} />
                        <span>
                          The OAuth callback is set to <code>{oauthCallbackBase}</code>, but this page is open from{' '}
                          <code>{window.location.origin}</code>. A phone or another computer cannot complete sign-in
                          with a localhost callback. Set <code>publicUrl</code> (or <code>FCC_PUBLIC_URL</code>) to the
                          address those devices use, then restart.
                        </span>
                      </div>
                    ) : null}
                    {oauthBaseNeedsHttps ? (
                      <div className="banner">
                        <Icon name="alert" size={15} />
                        <span>
                          OAuth callbacks must use HTTPS outside localhost. Set <code>publicUrl</code> (or{' '}
                          <code>FCC_PUBLIC_URL</code>) to the public HTTPS address, restart the server, and register that
                          exact callback URL.
                        </span>
                      </div>
                    ) : null}

                    <div className="oauth-setup">
                      <div className="oauth-setup__head">
                        <div>
                          <div className="setting-row__title">Google Calendar</div>
                          <div className="setting-row__desc">
                            A published Google Cloud OAuth web client is required for lasting access.
                          </div>
                        </div>
                        <span className={`pill ${googleOAuthReady ? 'pill--done' : 'pill--muted'}`}>
                          {googleOAuthReady ? 'Server ready' : 'Server setup needed'}
                        </span>
                      </div>
                      <details className="feed-help">
                        <summary>{googleOAuthReady ? 'Google setup and redirect URI' : 'Show Google setup steps'}</summary>
                        <div className="feed-help__body">
                          <div>
                            <strong>1.</strong> In{' '}
                            <a href="https://console.cloud.google.com/" target="_blank" rel="noreferrer">
                              Google Cloud Console
                            </a>
                            , create or select a project and enable <strong>Google Calendar API</strong> under{' '}
                            <em>APIs &amp; Services → Library</em>.
                          </div>
                          <div>
                            <strong>2.</strong> Finish <strong>Google Auth platform → Branding</strong>. Choose{' '}
                            <em>External</em> for a personal Gmail account, or <em>Internal</em> for Google Workspace.
                          </div>
                          <div>
                            <strong>3.</strong> For an External app, open{' '}
                            <a href="https://console.cloud.google.com/auth/audience" target="_blank" rel="noreferrer">
                              Audience
                            </a>{' '}
                            and choose <strong>Publish app</strong>. Do not connect while the app says <em>Testing</em>:
                            Google expires Testing-mode authorizations after 7 days, which causes the weekly reconnect.
                            Publishing is free; a household will normally see Google's unverified-app warning. If Google
                            asks for a homepage, privacy policy and authorized domain, use this server's <code>/about</code>{' '}
                            and <code>/privacy</code> pages. An <em>Internal</em> Workspace app can skip this step.
                          </div>
                          <div>
                            <strong>4.</strong> Under <em>Data Access</em>, add both scopes:{' '}
                            <code>https://www.googleapis.com/auth/calendar.events</code> and{' '}
                            <code>https://www.googleapis.com/auth/calendar.calendarlist.readonly</code>.
                          </div>
                          <div>
                            <strong>5.</strong> Create <em>Credentials → OAuth client ID → Web application</em>, then add this exact{' '}
                            <em>Authorized redirect URI</em>:
                          </div>
                          <div className="oauth-redirect">
                            <code>{googleRedirectUri || 'Loading the public server address…'}</code>
                            {googleRedirectUri ? (
                              <button
                                className="btn btn--sm btn--ghost"
                                onClick={() => copyAddress(googleRedirectUri, 'Google redirect URI copied')}
                                data-focusable
                              >
                                Copy
                              </button>
                            ) : null}
                          </div>
                          <div>
                            <strong>6.</strong> In <Link to="/settings/network">Server setup</Link>, paste the Google client ID
                            and client secret and save. The public address is managed there too; no config file or restart is
                            needed. No Authorized JavaScript origin is needed for this server-side flow.
                          </div>
                          <div>
                            <strong>7.</strong> Leave the calendar ID blank and keep <strong>Add every calendar</strong> on, then choose{' '}
                            <strong>Connect Google</strong>. This imports the main calendar plus Family, Birthdays, Tasks and
                            Holidays; editable calendars remain write destinations and read-only calendars are imported.
                          </div>
                          <div className="oauth-note">
                            <strong>Lasting access:</strong> publish the Google app before connecting, or every Google
                            account will need to reconnect after 7 days. Reconnecting buys another week but does not
                            remove the timer. Once the app is in production, refresh tokens are not on that weekly timer.
                            If a connection has already expired, use its <strong>Reconnect</strong> button after publishing.
                          </div>
                        </div>
                      </details>
                    </div>

                    <div className="oauth-setup">
                      <div className="oauth-setup__head">
                        <div>
                          <div className="setting-row__title">Microsoft 365 / Outlook</div>
                          <div className="setting-row__desc">A Microsoft Entra app registration is required.</div>
                        </div>
                        <span className={`pill ${microsoftOAuthReady ? 'pill--done' : 'pill--muted'}`}>
                          {microsoftOAuthReady ? 'Server ready' : 'Server setup needed'}
                        </span>
                      </div>
                      <details className="feed-help">
                        <summary>{microsoftOAuthReady ? 'Microsoft setup and redirect URI' : 'Show Microsoft setup steps'}</summary>
                        <div className="feed-help__body">
                          <div>
                            <strong>1.</strong> In the{' '}
                            <a href="https://entra.microsoft.com/" target="_blank" rel="noreferrer">
                              Microsoft Entra admin center
                            </a>
                            , open <em>App registrations → New registration</em>.
                          </div>
                          <div>
                            <strong>2.</strong> Choose the <em>Supported account types</em> option that matches{' '}
                            <code>microsoftTenant</code>: <code>common</code> needs “Accounts in any organizational directory
                            and personal Microsoft accounts”; a single-tenant app needs “Accounts in this organizational
                            directory only” and that tenant ID.
                          </div>
                          <div>
                            <strong>3.</strong> Under <em>Authentication → Add a platform → Web</em>, add this exact redirect URI.
                            Do not choose <em>Single-page application</em>; the server exchanges the code.
                          </div>
                          <div className="oauth-redirect">
                            <code>{microsoftRedirectUri || 'Loading the public server address…'}</code>
                            {microsoftRedirectUri ? (
                              <button
                                className="btn btn--sm btn--ghost"
                                onClick={() => copyAddress(microsoftRedirectUri, 'Microsoft redirect URI copied')}
                                data-focusable
                              >
                                Copy
                              </button>
                            ) : null}
                          </div>
                          <div>
                            <strong>4.</strong> Under <em>Certificates &amp; secrets</em>, create a client secret and copy the
                            secret <strong>Value</strong> immediately — not the Secret ID. Note its expiry date.
                          </div>
                          <div>
                            <strong>5.</strong> Under <em>API permissions</em>, add <em>Microsoft Graph → Delegated permissions →{' '}
                            <code>Calendars.ReadWrite</code></em>. If users cannot consent, choose <em>Grant admin consent</em>.
                          </div>
                          <div>
                            <strong>6.</strong> In <Link to="/settings/network">Server setup</Link>, paste the Microsoft client
                            ID, client secret and tenant and save. No config file or restart is needed.
                          </div>
                          <div>
                            <strong>7.</strong> Leave the calendar ID blank and keep <strong>Add every calendar</strong> on, then choose{' '}
                            <strong>Connect Microsoft 365</strong>. Every calendar visible to the account is imported.
                          </div>
                          <div className="oauth-note">
                            <strong>Tenant mismatch?</strong> <code>common</code> only works when the app registration accepts
                            work and personal accounts. For a single-tenant app, set <code>microsoftTenant</code> to the
                            Directory (tenant) ID. <code>offline_access</code> is requested automatically.
                          </div>
                        </div>
                      </details>
                    </div>

                    <div className="feed-add" style={{ marginTop: 8 }}>
                      <input
                        className="input"
                        placeholder={oauthDraft.allCalendars ? 'Calendar ID (optional — primary is used)' : 'Calendar ID — required'}
                        value={oauthDraft.calendarId}
                        onChange={(event) => setOauthDraft((draft) => ({ ...draft, calendarId: event.target.value }))}
                        aria-label="Calendar ID"
                      />
                      <input
                        className="input"
                        placeholder="Display name (optional)"
                        value={oauthDraft.name}
                        onChange={(event) => setOauthDraft((draft) => ({ ...draft, name: event.target.value }))}
                        aria-label="Calendar display name"
                      />
                    </div>
                    <label
                      className="row"
                      style={{ marginTop: 8, alignItems: 'flex-start', gap: 8, fontSize: 12.5, color: 'var(--muted)' }}
                      data-focusable
                    >
                      <input
                        type="checkbox"
                        checked={oauthDraft.allCalendars}
                        onChange={(event) => setOauthDraft((draft) => ({ ...draft, allCalendars: event.target.checked }))}
                        style={{ marginTop: 2 }}
                      />
                      <span>
                        <strong style={{ color: 'var(--text)' }}>Add every calendar in this account.</strong> This imports
                        the main calendar plus shared calendars, Birthdays, Tasks and Holidays. Calendars you cannot edit
                        are imported read-only; editable calendars remain available as event destinations.
                      </span>
                    </label>
                    <div className="feed-help">
                      <div className="feed-help__body">
                        <div>
                          Leave the calendar ID blank to use the main calendar as the starting point. Turn off “Add every
                          calendar” and paste a specific calendar ID to add only that calendar. Read-only calendars do not
                          need a separate ICS subscription when this option is on.
                        </div>
                      </div>
                    </div>
                    <div className="chip-row" style={{ marginTop: 8 }}>
                      <button
                        className="btn btn--sm btn--primary"
                        onClick={() => startOAuth('google')}
                        disabled={!googleOAuthReady || (!oauthDraft.allCalendars && !oauthDraft.calendarId.trim())}
                        title={
                          !googleOAuthReady
                            ? 'Add the Google client ID and secret in Settings → Server setup first'
                            : !oauthDraft.allCalendars && !oauthDraft.calendarId.trim()
                              ? 'Enter a calendar ID or choose “Add every calendar”'
                              : 'Connect Google Calendar'
                        }
                        data-focusable
                      >
                        <Icon name="calendar" size={14} /> Connect Google
                      </button>
                      <button
                        className="btn btn--sm btn--primary"
                        onClick={() => startOAuth('microsoft')}
                        disabled={!microsoftOAuthReady || (!oauthDraft.allCalendars && !oauthDraft.calendarId.trim())}
                        title={
                          !microsoftOAuthReady
                            ? 'Add the Microsoft client ID and secret in Settings → Server setup first'
                            : !oauthDraft.allCalendars && !oauthDraft.calendarId.trim()
                              ? 'Enter a calendar ID or choose “Add every calendar”'
                              : 'Connect Microsoft 365 Calendar'
                        }
                        data-focusable
                      >
                        <Icon name="calendar" size={14} /> Connect Microsoft 365
                      </button>
                    </div>
                    {!googleOAuthReady || !microsoftOAuthReady ? (
                      <div className="banner" style={{ marginTop: 8 }}>
                        <Icon name="alert" size={15} />
                        <span>
                          Add the missing server credentials, restart the server, then reload this page. The Connect buttons
                          stay disabled until the provider is configured.{' '}
                          <a href="/help#connections">Open calendar connection help</a>.
                        </span>
                      </div>
                    ) : null}

                    <div className="section-title">CalDAV (Apple, Fastmail, Nextcloud)</div>
                    <div className="feed-add">
                      <input
                        className="input"
                        placeholder="https://server.example.com/calendars/you/family/"
                        value={caldavDraft.url}
                        onChange={(event) => setCaldavDraft((draft) => ({ ...draft, url: event.target.value }))}
                        aria-label="CalDAV calendar URL"
                      />
                      <input
                        className="input"
                        placeholder="Username"
                        value={caldavDraft.username}
                        onChange={(event) => setCaldavDraft((draft) => ({ ...draft, username: event.target.value }))}
                        aria-label="CalDAV username"
                      />
                      <input
                        className="input"
                        type="password"
                        placeholder="App password"
                        value={caldavDraft.password}
                        onChange={(event) => setCaldavDraft((draft) => ({ ...draft, password: event.target.value }))}
                        aria-label="CalDAV app password"
                      />
                      <input
                        className="input"
                        placeholder="Display name (optional)"
                        value={caldavDraft.name}
                        onChange={(event) => setCaldavDraft((draft) => ({ ...draft, name: event.target.value }))}
                        aria-label="CalDAV display name"
                      />
                      <button
                        className="btn btn--sm btn--primary"
                        onClick={() => void addCaldav()}
                        disabled={
                          connectionBusy === 'caldav' ||
                          !caldavDraft.url.trim() ||
                          !caldavDraft.username.trim() ||
                          !caldavDraft.password
                        }
                        data-focusable
                      >
                        <Icon name="plus" size={14} /> Connect CalDAV
                      </button>
                    </div>
                    <div className="feed-help">
                      <div className="feed-help__body">
                        Use an <strong>app-specific password</strong>, never your main account password. The calendar URL must point
                        at the calendar collection itself, not the CalDAV server root. Credentials are encrypted on this server.
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="banner">
                    <Icon name="lock" size={15} />
                    <span>Only an administrator can connect or disconnect a write-capable calendar.</span>
                  </div>
                )}
              </div>
              {(data?.integrations ?? []).map((integration) => (
                <div key={integration.id} className="connector">
                  <span className="connector__icon">
                    <Icon name="wifi" size={15} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div className="setting-row__title">{integration.name}</div>
                    <div className="setting-row__desc">{integration.detail}</div>
                  </div>
                  <div className="spacer" />
                  <span className={`pill ${integration.status === 'available' ? 'pill--done' : 'pill--muted'}`}>
                    {integration.status === 'available' ? 'Available' : 'Planned'}
                  </span>
                </div>
              ))}
              <div className="banner" style={{ marginTop: 8 }}>
                <Icon name="shield" size={15} />
                <span>
                  External calendar access uses this own-network feed. Nothing is uploaded until you add the address to a calendar app.
                </span>
              </div>
            </Panel>
          ) : null}

          {section === 'data' ? (
            <Panel title="Data, backups & diagnostics" subtitle="Your household data belongs to you" icon="server" accent="green">
              <div className="setting-row">
                <div className="setting-row__text">
                  <div className="setting-row__title">Download a backup</div>
                  <div className="setting-row__desc">
                    Consistent SQLite snapshot {data?.server ? `(${Math.round(data.server.databaseBytes / 1024)} KB)` : ''} — new snapshots exclude the Web Push private key.
                  </div>
                </div>
                <button className="btn btn--sm btn--primary" onClick={() => void downloadBackup()} disabled={!isAdmin} data-focusable>
                  <Icon name="download" size={14} /> Backup now
                </button>
              </div>
              <div className="setting-row">
                <div className="setting-row__text">
                  <div className="setting-row__title">Automatic backups</div>
                  <div className="setting-row__desc">
                    Save a snapshot on this server on a schedule. Restore stays a command-line step.
                  </div>
                </div>
                <div className="setting-row__control">
                  <Toggle
                    checked={backupSchedule.enabled}
                    onChange={(next) => void saveSetting({ backupSchedule: { ...backupSchedule, enabled: next } }).then(() => refreshDiagnostics())}
                    label="Automatic backups"
                  />
                </div>
              </div>
              <div className="form-grid" style={{ marginTop: 8 }}>
                <Field label="Backup frequency">
                  <select
                    className="select"
                    value={backupSchedule.intervalDays}
                    disabled={!backupSchedule.enabled}
                    onChange={(event) => void saveSetting({ backupSchedule: { ...backupSchedule, intervalDays: Number(event.target.value) } }).then(() => refreshDiagnostics())}
                  >
                    <option value={1}>Every day</option>
                    <option value={3}>Every 3 days</option>
                    <option value={7}>Every week</option>
                  </select>
                </Field>
                <Field label="Backups to keep" hint="Older snapshots in the backup folder are removed beyond this count.">
                  <select
                    className="select"
                    value={backupSchedule.keep}
                    disabled={!backupSchedule.enabled}
                    onChange={(event) => void saveSetting({ backupSchedule: { ...backupSchedule, keep: Number(event.target.value) } }).then(() => refreshDiagnostics())}
                  >
                    {[7, 14, 30, 60].includes(backupSchedule.keep) ? null : <option value={backupSchedule.keep}>{backupSchedule.keep}</option>}
                    {[7, 14, 30, 60].map((count) => <option key={count} value={count}>{count}</option>)}
                  </select>
                </Field>
              </div>
              <div className="setting-row" data-backup-status>
                <div className="setting-row__text">
                  <div className="setting-row__title">Backup status</div>
                  <div className="setting-row__desc">
                    {backupInfo?.lastSuccessAt
                      ? `Last backup: ${timeLabel(backupInfo.lastSuccessAt, timezone)} (${timeAgo(backupInfo.lastSuccessAt)})${backupInfo.lastSource ? ` · ${backupInfo.lastSource}` : ''}.`
                      : 'No backup has run yet.'}
                    {' '}
                    {backupSchedule.enabled
                      ? `Automatic backups: on (every ${backupSchedule.intervalDays === 1 ? 'day' : `${backupSchedule.intervalDays} days`}).`
                      : 'Automatic backups: off.'}
                    {backupInfo ? ` ${backupInfo.fileCount} snapshot${backupInfo.fileCount === 1 ? '' : 's'} in the backup folder.` : ''}
                  </div>
                  {backupInfo?.lastError ? (
                    <div className="banner banner--warn" role="alert" style={{ marginTop: 8 }}>
                      <Icon name="alert" size={15} />
                      <span><strong>Last backup failed:</strong> {backupInfo.lastError}</span>
                    </div>
                  ) : null}
                </div>
              </div>
              <div className="setting-row">
                <div className="setting-row__text">
                  <div className="setting-row__title">Export everything (JSON)</div>
                  <div className="setting-row__desc">Human-readable export without password hashes</div>
                </div>
                <a className="btn btn--sm" href="/api/admin/export" data-focusable>
                  <Icon name="download" size={14} /> Export
                </a>
              </div>
              <div className="setting-row">
                <div className="setting-row__text">
                  <div className="setting-row__title">Server</div>
                  <div className="setting-row__desc">
                    {data?.server
                      ? `Node ${data.server.node} · ${data.server.platform} · up ${Math.round(data.server.uptimeSeconds / 60)} min · ${data.server.connections} live connection(s)`
                      : 'Diagnostics require an administrator'}
                  </div>
                </div>
                {isAdmin ? (
                  <button className="btn btn--sm" onClick={() => void runDiagnostics()} data-focusable>
                    <Icon name="server" size={14} /> Run diagnostics
                  </button>
                ) : null}
              </div>
              {diagnostics?.weather ? (
                <div className="setting-row" data-diagnostics="weather">
                  <div className="setting-row__text">
                    <div className="setting-row__title">Active weather provider</div>
                    <div className="setting-row__desc">
                      {diagnostics.weather.enabled
                        ? diagnostics.weather.activeProviderLabel
                          ? `${diagnostics.weather.activeProviderLabel}${diagnostics.weather.fallback ? ' (backup provider)' : ''}`
                          : `Weather unavailable${diagnostics.weather.lastProviderLabel ? ` · Last provider: ${diagnostics.weather.lastProviderLabel}${diagnostics.weather.lastFallback ? ' (backup provider)' : ''}` : ''} · Using clear-sky fallback`
                        : 'Weather updates are off'}
                      {' · '}
                      Setting: {WEATHER_PROVIDER_LABELS[diagnostics.weather.configuredProvider] ?? diagnostics.weather.configuredProvider}
                    </div>
                    <div className="setting-row__title" style={{ marginTop: 10 }}>Last successful update</div>
                    <div className="setting-row__desc">
                      {diagnostics.weather.lastSuccessfulUpdate
                        ? `${timeLabel(diagnostics.weather.lastSuccessfulUpdate, timezone)} (${timeAgo(diagnostics.weather.lastSuccessfulUpdate)})`
                        : 'No successful update yet'}
                      {diagnostics.weather.stale && diagnostics.weather.available ? ' · Stale; keeping the last reading' : ''}
                      {!diagnostics.weather.available && diagnostics.weather.lastSuccessfulUpdate ? ' · Too old to use; discarded' : ''}
                    </div>
                  </div>
                </div>
              ) : null}
              <div className="banner">
                <Icon name="shield" size={15} />
                <span>
                  Restore instructions live in <code>docs/BACKUP.md</code>. Stop the service, replace the database file, start it
                  again.
                </span>
              </div>
            </Panel>
          ) : null}
        </div>

        <div className="stack gap-12 settings-side">
          <Panel title="Server" subtitle="Self-hosted" icon="server" accent="green">
            <div className="connector">
              <span className="status-dot" />
              <div>
                <div className="setting-row__title">Household server</div>
                <div className="setting-row__desc">
                  {window.location.host} · v{data?.server.version ?? __FCC_VERSION__}
                </div>
              </div>
              <div className="spacer" />
              <span className="pill pill--done">Online</span>
            </div>
            <div className="connector">
              <span className={`status-dot ${me?.hasPin ? '' : 'status-dot--warn'}`} />
              <div>
                <div className="setting-row__title">Your profile</div>
                <div className="setting-row__desc">
                  {me?.displayName} · {me ? ROLE_LABELS[me.role] : ''}
                </div>
              </div>
            </div>
            <div className="connector">
              <span className="status-dot" />
              <div>
                <div className="setting-row__title">Live updates</div>
                <div className="setting-row__desc">Every device refreshes as changes happen</div>
              </div>
            </div>
          </Panel>

          <Panel title="This device" subtitle="Local preferences" icon="sun" accent="blue">
            {section !== 'notifications' ? <DeviceNotifications /> : null}
            {androidBridge() ? (
              <div className="setting-row">
                <div className="setting-row__text">
                  <div className="setting-row__title">Android app</div>
                  <div className="setting-row__desc">Point the installed app at a different household server</div>
                </div>
                <div className="setting-row__control">
                  <button className="btn btn--sm" onClick={() => androidBridge()?.changeServer()} data-focusable>
                    Change server address
                  </button>
                </div>
              </div>
            ) : null}
            <div className="banner">
              <Icon name="wifi" size={15} />
              <span>Offline mode keeps a copy of the last screen and queues safe changes.</span>
            </div>
          </Panel>
        </div>
      </div>

      <Modal
        open={profileModal}
        onClose={() => { if (!profileBusy) setProfileModal(false); }}
        title={editingProfile ? `Edit profile · ${editingProfile.displayName}` : "Add a family profile"}
        icon="users"
        footer={
          <>
            {profileError ? <span className="auth-error" role="alert">{profileError}</span> : null}
            <div className="spacer" />
            <button className="btn btn--ghost" disabled={profileBusy} onClick={() => setProfileModal(false)}>
              Cancel
            </button>
            <button className="btn btn--primary" onClick={() => void saveProfile()} disabled={profileBusy || !newProfile.displayName.trim() || !newProfile.avatar.trim()} data-focusable>
              {profileBusy ? 'Saving…' : editingProfile ? 'Save changes' : 'Add profile'}
            </button>
          </>
        }
      >
        <div className="form-grid">
          <Field label="Name">
            <input
              className="input"
              maxLength={40}
              value={newProfile.displayName}
              onChange={(e) => setNewProfile({ ...newProfile, displayName: e.target.value })}
              placeholder="Emma"
              autoFocus
            />
          </Field>
          <Field label="Role">
            <select className="select" disabled={!canManageProfiles} value={newProfile.role} onChange={(e) => setNewProfile({ ...newProfile, role: e.target.value as Role })}>
              {(['admin', 'parent', 'child', 'guest'] as Role[]).map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABELS[role]}
                </option>
              ))}
            </select>
          </Field>
          <div className="field form-grid--full">
            <span className="field__label">Avatar</span>
            <EmojiAvatarPicker value={newProfile.avatar} onChange={(avatar) => setNewProfile({ ...newProfile, avatar })} />
          </div>
          {canManageProfiles ? <div className="field form-grid--full"><span className="field__label">Imported calendars in this profile’s TV view</span>
            <p className="muted">Their assigned and shared FCC events always appear. Choose any imported calendars they should also see.</p>
            {tvSources.data?.sources.map(source=><label key={source.id} className="row gap-8"><input type="checkbox" checked={newProfile.tvCalendarSources.includes(source.id)} onChange={e=>setNewProfile({...newProfile,tvCalendarSources:e.target.checked?[...newProfile.tvCalendarSources,source.id]:newProfile.tvCalendarSources.filter(id=>id!==source.id)})}/>{source.name} · {source.kind}{source.enabled?'':' (disabled)'}</label>)}
            {!tvSources.data?.sources.length?<p className="muted">No imported calendar sources yet.</p>:null}
          </div>:null}
          <Field label="Color">
            <div className="color-picker">
              {COLORS.map((color) => (
                <button
                  key={color}
                  className={`color-swatch ${newProfile.color === color ? 'color-swatch--active' : ''}`}
                  style={{ background: color }}
                  onClick={() => setNewProfile({ ...newProfile, color })}
                  aria-label={color}
                  data-focusable
                />
              ))}
            </div>
          </Field>
          <Field label="Email (optional)">
            <input className="input" type="email" value={newProfile.email} maxLength={254}
              onChange={(event) => setNewProfile({ ...newProfile, email: event.target.value })} />
          </Field>
          {canManageProfiles ? <Field label="Display order" hint="Lower numbers appear first.">
            <input className="input" type="number" min={0} max={999} value={newProfile.sortOrder}
              onChange={(event) => setNewProfile({ ...newProfile, sortOrder: Number(event.target.value) })} />
          </Field> : null}
          <Field label={editingProfile ? 'New PIN (optional)' : newProfile.role === 'child' ? 'PIN (optional for children)' : 'PIN'} hint={editingProfile ? 'Leave blank to keep the current PIN.' : 'Required for parents. A child can skip it for one-tap profile selection on a paired TV.'}>
            <input
              className="input"
              type="password"
              value={newProfile.pin}
              onChange={(e) => setNewProfile({ ...newProfile, pin: e.target.value.replace(/\D/g, '').slice(0, 8) })}
              inputMode="numeric"
              autoComplete="new-password"
              placeholder="••••"
            />
          </Field>
          <Field label={editingProfile ? 'New password (optional)' : 'Password (optional)'} hint={editingProfile ? 'Leave blank to keep the current password.' : 'A full password is required for remote sign-in.'}>
            <input
              className="input"
              type="password"
              value={newProfile.password}
              onChange={(e) => setNewProfile({ ...newProfile, password: e.target.value })}
              placeholder="••••••••"
            />
          </Field>
          {editingProfile?.id === me?.id && (newProfile.pin || newProfile.password) ? <Field label="Current PIN or password" full>
            <input className="input" type="password" value={newProfile.currentSecret} maxLength={200} autoComplete="current-password"
              onChange={(event) => setNewProfile({ ...newProfile, currentSecret: event.target.value })} />
          </Field> : null}
        </div>
      </Modal>

      <Modal
        open={Boolean(permissionFor)}
        onClose={() => setPermissionFor(null)}
        title={`Permissions · ${permissionFor?.displayName ?? ''}`}
        icon="shield"
        footer={
          <>
            <div className="spacer" />
            <button className="btn btn--ghost" onClick={() => setPermissionFor(null)}>
              Cancel
            </button>
            <button className="btn btn--primary" onClick={() => void savePermissions()} data-focusable>
              Save permissions
            </button>
          </>
        }
      >
        <p className="muted" style={{ fontSize: 12.5 }}>
          Overrides apply on top of the {permissionFor ? ROLE_LABELS[permissionFor.role] : ''} defaults and are enforced on the server.
        </p>
        {PERMISSIONS.map((permission) => (
          <div key={permission.key} className="setting-row">
            <div className="setting-row__text">
              <div className="setting-row__title">{permission.label}</div>
              <div className="setting-row__desc">{permission.description}</div>
            </div>
            <div className="setting-row__control">
              <Toggle
                checked={permissionDraft[permission.key] ?? false}
                onChange={(next) => setPermissionDraft({ ...permissionDraft, [permission.key]: next })}
                label={permission.label}
              />
            </div>
          </div>
        ))}
      </Modal>

      <Modal
        open={pinModal}
        onClose={() => setPinModal(false)}
        title="Change my sign-in PIN"
        icon="lock"
        footer={
          <>
            <div className="spacer" />
            <button className="btn btn--ghost" onClick={() => setPinModal(false)}>
              Cancel
            </button>
            <button className="btn btn--primary" onClick={() => void changePin()} data-focusable>
              Update PIN
            </button>
          </>
        }
      >
        <p className="muted" style={{ fontSize: 12.5 }}>
          For safety you will be signed out of this device and asked to sign in again with the new PIN.
        </p>
        <Field label="Current PIN or password">
          <input className="input" type="password" value={pinForm.current} onChange={(e) => setPinForm({ ...pinForm, current: e.target.value })} autoFocus />
        </Field>
        <Field label="New PIN" hint="4–8 digits">
          <input
            className="input"
            type="password"
            value={pinForm.next}
            onChange={(e) => setPinForm({ ...pinForm, next: e.target.value.replace(/\D/g, '').slice(0, 8) })}
            inputMode="numeric"
            autoComplete="new-password"
            placeholder="••••"
          />
        </Field>
      </Modal>

    </div>
  );
}
