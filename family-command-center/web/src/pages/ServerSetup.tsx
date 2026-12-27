import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HouseholdAccess } from '../components/HouseholdAccess.js';
import { ConnectionPanel } from '../components/ConnectionPanel.js';
import { LocalHttpsCard, type LocalHttpsView } from '../components/LocalHttpsCard.js';
import { Icon } from '../components/Icon.js';
import { Field, Page, Panel, Stat, Toggle } from '../components/ui.js';
import { api, ApiError } from '../lib/api.js';
import { useApp, useResource } from '../lib/store.js';

interface InstallationView {
  configFile: string;
  dataDir: string;
  port: number;
  lanAccess: boolean;
  hostPinned: boolean;
  publicUrl: string;
  https: {
    enabled: boolean;
    sharedDomain: string | null;
    domain: string | null;
    email: string | null;
    httpsPort: number;
    httpPort: number;
    lanUrl: string | null;
    localUrl: string;
    caddyAvailable: boolean;
    caddyPath: string | null;
    caddySource: 'configured' | 'bundled' | 'system' | null;
    caddyVersion: string | null;
    caddyCandidates: { path: string; source: 'configured' | 'bundled' | 'system'; version: string }[];
  };
  localHttps: LocalHttpsView;
  google: { clientId: string | null; hasSecret: boolean };
  microsoft: { clientId: string | null; hasSecret: boolean; tenant: string };
  environmentOverrides: string[];
}

interface SupervisorStatus {
  available: boolean;
  state?: string;
  pid?: number | null;
  port?: number;
  url?: string;
  startedAt?: string | null;
  lastError?: string | null;
  health?: boolean;
  version?: string | null;
  controlPort?: number;
  adopted?: boolean;
}

interface InstallationResponse {
  installation: InstallationView;
  supervisor: SupervisorStatus;
}

interface StorageGrowth {
  supported: boolean;
  reason?: string;
  device: string;
  totalBytes: number;
  freeBytes: number;
  growableBytes: number;
  local: boolean;
}

function gigabytes(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function StoragePanel() {
  const { notify } = useApp();
  const [storage, setStorage] = useState<StorageGrowth | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => {
    setError(null);
    void api.get<StorageGrowth>('/api/installation/storage')
      .then(setStorage)
      .catch((err: Error) => { setStorage(null); setError(err.message || 'Household storage could not be read.'); });
  };
  useEffect(load, []);
  const growable = Boolean(storage?.supported && (storage.growableBytes ?? 0) >= 16 * 1024 * 1024);
  return (
    <Panel title="Household storage" subtitle="Space on the computer's disk for photos, backups and every household record" icon="server" accent="blue">
      {error ? (
        <>
          <p className="field__hint">{error}</p>
          <button className="btn btn--sm" style={{ marginTop: 8 }} onClick={load} data-focusable>Check again</button>
        </>
      ) : !storage ? <p className="field__hint">Checking household storage…</p> : !storage.supported ? (
        <p className="field__hint">{storage.reason ?? 'Storage growth is not available.'}</p>
      ) : (
        <>
          <div className="setting-row__desc">
            Free: <strong>{gigabytes(storage.freeBytes)}</strong> of <strong>{gigabytes(storage.totalBytes)}</strong>.{' '}
            {growable
              ? `There is ${gigabytes(storage.growableBytes)} of unused disk space after household storage.`
              : 'There is no unused disk space after household storage.'}
          </div>
          {storage.local ? (
            <div className="row gap-8" style={{ marginTop: 10 }}>
              <button
                className="btn btn--primary"
                disabled={Boolean(busy) || !growable}
                onClick={() => {
                  if (!window.confirm('Grow household storage to use the unused disk space?')) return;
                  setBusy(true);
                  void api.post<{ message?: string }>('/api/installation/storage/grow')
                    .then((result) => { notify(result.message ?? 'Household storage grew.', 'success'); load(); })
                    .catch((error: Error) => notify(error.message, 'error'))
                    .finally(() => setBusy(false));
                }}
                data-focusable
              >
                <Icon name="server" size={15} /> {busy ? 'Growing…' : 'Grow storage'}
              </button>
            </div>
          ) : (
            <p className="field__hint" style={{ marginTop: 10 }}>
              Open FCC at localhost on the computer running the server to grow household storage.
            </p>
          )}
        </>
      )}
    </Panel>
  );
}

interface FormState {
  httpsEnabled: boolean;
  domain: string;
  email: string;
  httpsPort: string;
  httpPort: string;
  publicUrl: string;
  caddyMode: 'bundled' | 'existing';
  caddyPath: string;
  googleClientId: string;
  googleClientSecret: string;
  microsoftClientId: string;
  microsoftClientSecret: string;
  microsoftTenant: string;
}

function isLocalPlaceholder(value: string): boolean {
  return !value || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(value);
}

function formFrom(data: InstallationView | null): FormState {
  return {
    httpsEnabled: Boolean(data?.https.enabled),
    domain: data?.https.domain ?? '',
    email: data?.https.email ?? '',
    httpsPort: String(data?.https.httpsPort ?? 8443),
    httpPort: String(data?.https.httpPort ?? 8080),
    publicUrl: data?.publicUrl ?? '',
    caddyMode:
      data?.https.caddySource === 'configured' || data?.https.caddySource === 'system'
        ? 'existing'
        : data?.https.caddyCandidates.some((candidate) => candidate.source === 'bundled')
          ? 'bundled'
          : 'existing',
    caddyPath: data?.https.caddyPath ?? '',
    googleClientId: data?.google.clientId ?? '',
    googleClientSecret: '',
    microsoftClientId: data?.microsoft.clientId ?? '',
    microsoftClientSecret: '',
    microsoftTenant: data?.microsoft.tenant ?? 'common',
  };
}

type SharedSite = { name: string; hostname: string; port: number; kind: 'other' | 'carribrary' };
const emptySite: SharedSite = { name: '', hostname: '', port: 0, kind: 'other' };

function HostSharedHttps({ carribrarySetup, restart, managerReady }: { carribrarySetup: string; restart: () => Promise<void>; managerReady: boolean }) {
  const { data, refresh } = useResource<{ sites: SharedSite[]; httpPort: number; httpsPort: number; restartRequired: boolean }>('/api/installation/shared-sites', []);
  const [draft, setDraft] = useState<SharedSite>(emptySite);
  const [confirmed, setConfirmed] = useState(false);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingRestart, setPendingRestart] = useState(false);
  const change = async (body: object) => {
    setBusy(true);
    try {
      await api.post('/api/installation/shared-sites', body);
      setPendingRestart(true);
      setStatus('Saved. Restart FCC to apply the routes, then test the public address from cellular data.');
      await refresh();
    } catch (error) {
      setStatus(error instanceof ApiError ? error.message : 'Could not save the connection.');
    } finally { setBusy(false); }
  };
  const detect = async () => {
    setBusy(true);
    try {
      const result = await api.get<{ hostname: string }>('/api/installation/shared-sites/detect');
      if (result.hostname) setDraft({ name: 'Carribrary', hostname: result.hostname, port: 4174, kind: 'carribrary' });
      setStatus(result.hostname ? 'Carribrary found. Review the address and add the app.' : 'Save the public address in Carribrary, restart Carribrary, then try Find Carribrary again.');
    } catch (error) {
      setStatus(error instanceof ApiError ? error.message : 'Could not find Carribrary.');
    } finally { setBusy(false); }
  };
  return <div className="settings-form">
    <h3>Host another app</h3>
    <p>FCC already handles public HTTPS. Add another app on this PC with its own hostname. Use your existing router rules{data ? ` (80 → ${data.httpPort}, 443 → ${data.httpsPort})` : ''}.</p>
    {!managerReady ? <div className="banner" role="status" style={{ marginTop: 10 }}><Icon name="lock" size={16} /><span>The server manager is not connected. You can save routes below, but start Family Command Center from its tray icon to restart it.</span></div> : null}
    {data?.sites.length ? <ul>{data.sites.map(site => <li key={site.hostname}>
      <a href={`https://${site.hostname}`} target="_blank" rel="noopener noreferrer">{site.name}</a> · {site.hostname}
      {' '}<button className="btn btn--sm" disabled={busy} onClick={() => {
        if (window.confirm(`Disconnect ${site.hostname}?`)) void change({ remove: site.hostname });
      }}>Disconnect</button>
    </li>)}</ul> : <p>No other apps connected.</p>}
    <Field label="App type">
      <select className="input" value={draft.kind} onChange={event => {
        const type = event.target.value;
        setDraft(type === 'carribrary' ? { name: 'Carribrary', hostname: '', port: 4174, kind: 'carribrary' } : emptySite);
        setConfirmed(false);
      }}>
        <option value="other">Another web app</option>
        <option value="carribrary">Carribrary</option>
      </select>
    </Field>
    {draft.kind === 'carribrary' && <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
      <a className="btn" href={carribrarySetup} target="_blank" rel="noopener noreferrer">Open Carribrary setup</a>
      <button className="btn" disabled={busy} onClick={() => void detect()}>Find Carribrary</button>
    </div>}
    <div className="form-grid">
      <Field label="App name"><input className="input" maxLength={80} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></Field>
      <Field label="Public hostname"><input className="input" maxLength={253} value={draft.hostname} onChange={e => setDraft({ ...draft, hostname: e.target.value })} placeholder="another-app.duckdns.org" /></Field>
      <Field label="Local web port"><input className="input" type="number" min={1024} max={65535} value={draft.port || ''} onChange={e => setDraft({ ...draft, port: Number(e.target.value) })} /></Field>
    </div>
    <label className="row"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> I want this app’s web interface available over the internet.</label>
    <p className="field__hint">Choose the app’s intended public web port and set up its sign-in before connecting. Point its hostname to the same public IP.</p>
    <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
      <button className="btn btn--primary" disabled={busy || !confirmed || !draft.name || !draft.hostname || !draft.port}
        onClick={() => void change({ site: draft, confirmPublic: confirmed })}>Add app</button>
      {(pendingRestart || data?.restartRequired) && <button className="btn" disabled={busy || !managerReady} title={!managerReady ? 'Start the connected server manager first' : undefined} onClick={() => void restart()}>Restart FCC to apply</button>}
    </div>
    <p role="status">{status}</p>
  </div>;
}

export function ServerSetupPage() {
  const { can, notify, me, bootstrap } = useApp();
  const isAdmin = can('manage_household');
  const { data, loading, refresh } = useResource<InstallationResponse>(isAdmin ? '/api/installation' : null, []);
  const [form, setForm] = useState<FormState>(formFrom(null));
  const [busy, setBusy] = useState<string | null>(null);
  const [caddyMessage, setCaddyMessage] = useState<string | null>(null);
  const [caddyCandidates, setCaddyCandidates] = useState<InstallationView['https']['caddyCandidates']>([]);
  const [stopped, setStopped] = useState(false);
  const [sharedDomain, setSharedDomain] = useState('');
  const [revealCredentials, setRevealCredentials] = useState(false);
  const localSetup = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  const carribrarySetup = `http://${localSetup ? window.location.hostname : 'localhost'}:4173/?shared-https=1`;
  const installation = data?.installation ?? null;
  useEffect(() => {
    if (window.location.hash === '#shared-https') document.getElementById('shared-https')?.scrollIntoView();
  }, [installation]);
  const supervisor = data?.supervisor;
  const managerReady = Boolean(supervisor?.available);

  useEffect(() => {
    if (installation) {
      setForm(formFrom(installation));
      setSharedDomain(installation.https.sharedDomain ?? '');
      setCaddyCandidates(installation.https.caddyCandidates);
    }
  }, [installation]);

  const update = (key: keyof FormState, value: string | boolean) => {
    setForm((current) => ({ ...current, [key]: value }));
  };

  const save = async (kind: 'https' | 'credentials') => {
    if (!installation) return;
    if (kind === 'https' && form.caddyMode === 'existing' && !form.caddyPath.trim()) {
      notify('Choose the Caddy program from the detected list, or keep the included Caddy.', 'error');
      return;
    }
    setBusy(kind);
    setCaddyMessage(null);
    try {
      const payload: Record<string, unknown> =
        kind === 'https'
          ? {
              httpsDomain: form.httpsEnabled ? form.domain.trim() : null,
              httpsEmail: form.httpsEnabled ? form.email.trim() : null,
              httpsPort: Number(form.httpsPort),
              httpPort: Number(form.httpPort),
              publicUrl: form.httpsEnabled ? (form.publicUrl.trim() || null) : null,
              caddyBinary: form.caddyMode === 'existing' ? form.caddyPath.trim() : null,
              restart: true,
            }
          : {
              googleClientId: form.googleClientId.trim() || null,
              microsoftClientId: form.microsoftClientId.trim() || null,
              microsoftTenant: form.microsoftTenant.trim() || 'common',
              // Empty means "keep the existing secret"; the Clear buttons below
              // send an explicit null.
              ...(form.googleClientSecret ? { googleClientSecret: form.googleClientSecret } : {}),
              ...(form.microsoftClientSecret ? { microsoftClientSecret: form.microsoftClientSecret } : {}),
            };
      const result = await api.patch<{
        installation: InstallationView;
        caddy: { ok: boolean; message: string };
        restartScheduled: boolean;
        restartRequired: boolean;
        supervisor: SupervisorStatus;
      }>('/api/installation', payload);
      setCaddyMessage(result.caddy.message);
      setForm((current) => ({ ...current, googleClientSecret: '', microsoftClientSecret: '' }));
      await refresh();
      if (result.restartScheduled) {
        notify('Saved. Restarting the server…', 'success');
        window.setTimeout(() => window.location.reload(), 4500);
      } else if (result.restartRequired) {
        notify('Saved. Close and reopen Family Command Center to apply the network change.', 'info');
      } else {
        notify(kind === 'credentials' ? 'Provider credentials saved. You can connect calendars now.' : 'Server settings saved.', 'success');
      }
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'The server settings could not be saved.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const saveShared = async (domain: string | null) => {
    setBusy('shared');
    try {
      const result = await api.patch<{ restartScheduled: boolean }>('/api/installation', {
        sharedHttpsDomain: domain,
        restart: true,
      });
      setSharedDomain(domain ?? '');
      await refresh();
      notify(result.restartScheduled
        ? 'Saved. Wait for Family Command Center to restart, then continue in the app that manages HTTPS.'
        : 'Saved. Restart Family Command Center from the Windows tray, then continue in the app that manages HTTPS.', 'success');
      if (result.restartScheduled) window.setTimeout(() => window.location.reload(), 4500);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Shared HTTPS could not be saved.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const clearSecret = async (provider: 'google' | 'microsoft') => {
    setBusy(`${provider}-clear`);
    try {
      await api.patch('/api/installation', {
        ...(provider === 'google' ? { googleClientSecret: null } : { microsoftClientSecret: null }),
      });
      await refresh();
      notify(`${provider === 'google' ? 'Google' : 'Microsoft'} secret removed.`, 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'The secret could not be removed.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const control = async (action: 'start' | 'stop' | 'restart') => {
    const labels = { start: 'starting', stop: 'stopping', restart: 'restarting' };
    if (action === 'stop' && !window.confirm('Stop the household server? Phones, tablets and the TV will lose their connection until it is started again.')) {
      return;
    }
    setBusy(action);
    try {
      await api.post(`/api/installation/${action}`);
      if (action === 'stop') {
        setStopped(true);
        notify('Server stopped. Start it again from the tray or the Family Command Center Start-menu entry.', 'info');
      } else {
        notify(`Server ${labels[action]}. This page will reconnect shortly.`, 'success');
        window.setTimeout(() => window.location.reload(), action === 'restart' ? 4500 : 2500);
      }
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'The server manager is not available.', 'error');
    } finally {
      setBusy(null);
    }
  };

  if (!isAdmin) {
    return (
      <div className="page">
        <Page title="Server setup" subtitle="Administrator access required" icon="server" />
        <div className="banner">
          <Icon name="lock" size={16} />
          <span>Only a household administrator can change server, HTTPS or provider settings.</span>
        </div>
      </div>
    );
  }

  if (stopped) {
    return (
      <div className="auth-screen">
        <div className="auth-card auth-card--narrow">
          <div className="auth-brand">
            <span className="brand__mark"><Icon name="server" size={24} /></span>
            <div>
              <div className="auth-brand__title">The household server is stopped</div>
              <div className="auth-brand__sub">Start it from the Family Command Center tray icon, or open the app from the Start menu.</div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="page">
      <Page
        title="Server setup"
        subtitle="Network, public HTTPS, provider accounts and server controls — no terminal or config file"
        icon="server"
        help="settings"
        actions={
          <Link className="btn btn--sm" to="/settings" data-focusable>
            <Icon name="chevronLeft" size={14} /> Back to Settings
          </Link>
        }
      />

      <div className="banner banner--warn" role="note" style={{ marginBottom: 14 }}>
        <Icon name="lock" size={17} />
        <span>
          <strong>Treat this screen as sensitive.</strong> It shows server paths, network addresses and credential fields. Use it on the household computer and do not share screenshots.
        </span>
      </div>

      <div className="banner" style={{ marginBottom: 14 }}>
        <Icon name="help" size={17} />
        <span>
          <strong>No terminal or config files needed.</strong> If your family only uses the home Wi-Fi, you can leave
          public HTTPS off and still use the rest of the app. For access away from home, you need a domain name and
          access to your router; this page tells you which two ports to forward. If Caddy is already installed, choose
          “Use an existing Caddy installation” below and let the app find it for you.
        </span>
      </div>

      <div className="stat-row">
        <Stat
          icon="server"
          accent={supervisor?.health ? 'green' : 'amber'}
          label="Server"
          value={supervisor?.health ? 'Running' : supervisor?.state ?? (loading ? 'Checking…' : 'Stopped')}
          sub={supervisor?.version ? `v${supervisor.version} · port ${supervisor.port ?? installation?.port}` : 'Desktop manager'}
        />
        <Stat
          icon="shield"
          accent={installation?.https.enabled ? 'green' : 'blue'}
          label="Public HTTPS"
          value={installation?.https.sharedDomain ? 'Shared HTTPS' : installation?.https.enabled ? 'On' : 'Off'}
          sub={installation?.https.sharedDomain ?? installation?.https.domain ?? 'Home network only'}
        />
        <Stat
          icon="calendar"
          accent={installation?.google.hasSecret || installation?.microsoft.hasSecret ? 'green' : 'purple'}
          label="Calendar sign-in"
          value={installation?.google.hasSecret || installation?.microsoft.hasSecret ? 'Ready' : 'Not set'}
          sub="Google / Microsoft credentials"
        />
        <Stat
          icon="wifi"
          accent="amber"
          label="Home-network access"
          value={installation?.hostPinned ? 'Pinned' : installation?.lanAccess === false ? 'Off' : 'On'}
          sub={installation?.hostPinned
            ? `Local HTTP port ${installation?.port ?? 8123} · pinned by FCC_HOST`
            : `Local HTTP port ${installation?.port ?? 8123} · works alongside HTTPS`}
        />
      </div>

      <div className="stack gap-12">
        <ConnectionPanel key={`connections-${installation?.lanAccess}`} />
        {localSetup && me?.role === 'admin' && bootstrap?.device !== 'tv' ? <Panel title="Home-network access" icon="wifi" accent="blue">
          <div className="setting-row"><div className="setting-row__text"><strong>Connect using the server’s local IP</strong>
            <p className="setting-row__desc">{installation?.environmentOverrides.includes('FCC_HOST')
              ? 'FCC_HOST is set in the server environment, so it decides the bind address. Change or remove it to use this switch.'
              : 'Use FCC on your home Wi-Fi, including when Shared HTTPS or public HTTPS is enabled. A restart applies changes.'}</p></div>
            <Toggle label="Home-network access" checked={installation?.lanAccess !== false} onChange={(lanAccess) => {
              if (busy) return;
              setBusy('lan');
              void api.patch<{ restartScheduled: boolean }>('/api/installation', { lanAccess, restart: true }).then(async (result) => {
                notify(result.restartScheduled ? 'Saved. Restarting FCC…' : 'Saved. Restart FCC to apply home-network access.', 'success');
                if (result.restartScheduled) window.setTimeout(() => window.location.reload(), 4500);
                else await refresh();
              }).catch((error: Error) => notify(error.message, 'error')).finally(() => setBusy(null));
            }} />
          </div>
        </Panel> : null}
        {localSetup && me?.role === 'admin' && bootstrap?.device !== 'tv' ? <HouseholdAccess /> : null}
        <Panel title="Server controls" subtitle="Start, stop or restart the household server" icon="server" accent="blue">
          {!supervisor?.available ? (
            <div className="banner">
              <Icon name="alert" size={16} />
              <span>
                The desktop manager is not connected. Start Family Command Center from its tray or Start-menu entry, then
                reload this page. You can still edit and save the settings below.
              </span>
            </div>
          ) : null}
          <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
            <button className="btn btn--primary" onClick={() => void control('restart')} disabled={Boolean(busy) || !supervisor?.available} data-focusable>
              <Icon name="refresh" size={15} /> {busy === 'restart' ? 'Restarting…' : 'Restart server'}
            </button>
            <button className="btn" onClick={() => void control('stop')} disabled={Boolean(busy) || !supervisor?.available} data-focusable>
              <Icon name="x" size={15} /> {busy === 'stop' ? 'Stopping…' : 'Stop server'}
            </button>
            <button
              className="btn btn--ghost"
              onClick={() => {
                void api.get<InstallationResponse>('/api/installation').then(() => refresh()).catch(() => undefined);
                void control('start');
              }}
              disabled={Boolean(busy) || !supervisor?.available || Boolean(supervisor?.health)}
              data-focusable
            >
              <Icon name="zap" size={15} /> Start server
            </button>
          </div>
          {supervisor?.lastError ? <div className="feed-row__meta" style={{ marginTop: 8 }}>{supervisor.lastError}</div> : null}
          <p className="field__hint" style={{ marginTop: 10 }}>
            The tray icon stays available when the server is stopped. Restarting applies network and HTTPS changes.
          </p>
        </Panel>

        <LocalHttpsCard
          localHttps={installation?.localHttps ?? null}
          environmentOverrides={installation?.environmentOverrides ?? []}
          busy={busy}
          setBusy={setBusy}
          refresh={refresh}
          notify={notify}
          localSetup={localSetup}
          managerReady={managerReady}
        />

        {bootstrap?.appliance ? <Panel title="Power" subtitle="Shut the computer down without its power button" icon="zap" accent="amber">
          <div className="setting-row__desc">
            Use this before you unplug or move the computer. Family Command Center stops first, so saved changes reach the
            storage stick. Wait until the screen goes dark before you switch the computer off.
          </div>
          <div className="row gap-8" style={{ marginTop: 10 }}>
            <button
              className="btn btn--primary"
              disabled={Boolean(busy)}
              onClick={() => {
                if (!window.confirm('Shut down the household computer now? Phones, tablets and the TV will lose their connection.')) return;
                setBusy('poweroff');
                void api.post('/api/installation/poweroff')
                  .then(() => notify('Shutting down. Wait for the screen to go dark, then it is safe to unplug or move the computer.', 'success'))
                  .catch((error: Error) => notify(error.message, 'error'))
                  .finally(() => setBusy(null));
              }}
              data-focusable
            >
              <Icon name="zap" size={15} /> {busy === 'poweroff' ? 'Shutting down…' : 'Shut down'}
            </button>
          </div>
        </Panel> : null}

        {bootstrap?.appliance ? <StoragePanel /> : null}

        <section id="shared-https">
          <Panel title="Shared HTTPS" subtitle="Connect apps on the same computer through one Caddy" icon="server" accent="purple">
            {localSetup ? (installation?.https.enabled
              ? <HostSharedHttps carribrarySetup={carribrarySetup} restart={() => control('restart')} managerReady={managerReady} />
              : <>
              <h3>Join an existing HTTPS host</h3>
              <p>Give Family Command Center its own hostname and save it here. In the app running Caddy, add this address and FCC’s local web port 8123.</p>
              <Field label="Family Command Center public hostname">
                <input className="input" value={sharedDomain} placeholder="family.duckdns.org"
                  onChange={event => setSharedDomain(event.target.value)} autoComplete="off" />
              </Field>
              <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
                <button className="btn btn--primary" disabled={Boolean(busy) || !managerReady || !sharedDomain.trim()}
                  title={!managerReady ? 'Start the connected server manager first' : undefined}
                  onClick={() => void saveShared(sharedDomain.trim())}>Save and restart FCC</button>
                {installation?.https.sharedDomain && !busy && <a className="btn" href={carribrarySetup} target="_blank" rel="noopener noreferrer">Continue in Carribrary</a>}
              </div>
              {installation?.https.sharedDomain && <p>Saved address: <strong>https://{installation.https.sharedDomain}</strong></p>}
              {installation?.https.sharedDomain && <button className="btn" disabled={Boolean(busy) || !managerReady} title={!managerReady ? 'Start the connected server manager first' : undefined} onClick={() => {
                if (window.confirm('Disconnect the route in the HTTPS host first. Has that been done?')) void saveShared(null);
              }}>Leave shared HTTPS</button>}
            </>) : <p>Open Server setup at localhost on the computer running Family Command Center.</p>}
          </Panel>
        </section>

        {!installation?.https.sharedDomain && <Panel title="Public HTTPS with Caddy" subtitle="A trusted address for phones, tablets and the TV" icon="shield" accent="green">
          <div className="settings-form">
            <div className="section-title">Caddy program</div>
            <p className="field__hint" style={{ marginTop: 0 }}>
              Caddy is the small program that gets the padlock. The app includes it. If Caddy is already installed on this
              computer, choose it here — there is no need to find or edit Caddy documentation.
            </p>
            <div className="stack gap-8" style={{ marginTop: 10 }}>
              <label className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
                <input
                  type="radio"
                  name="caddy-mode"
                  checked={form.caddyMode === 'bundled'}
                  onChange={() => update('caddyMode', 'bundled')}
                  disabled={!caddyCandidates.some((candidate) => candidate.source === 'bundled')}
                />
                <span>
                  <strong>Use the included Caddy (recommended)</strong>
                  <span className="field__hint" style={{ display: 'block' }}>
                    {caddyCandidates.some((candidate) => candidate.source === 'bundled')
                      ? 'The copy shipped with Family Command Center is ready.'
                      : 'The included copy was not found in this installation.'}
                  </span>
                </span>
              </label>
              <label className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
                <input
                  type="radio"
                  name="caddy-mode"
                  checked={form.caddyMode === 'existing'}
                  onChange={() => {
                    const first = caddyCandidates.find((candidate) => candidate.source !== 'bundled');
                    update('caddyMode', 'existing');
                    if (!form.caddyPath && first) update('caddyPath', first.path);
                  }}
                />
                <span>
                  <strong>Use an existing Caddy installation</strong>
                  <span className="field__hint" style={{ display: 'block' }}>
                    Already have Caddy? Pick it from the detected list. No terminal or separate Caddy setup guide needed.
                  </span>
                </span>
              </label>
            </div>

            {form.caddyMode === 'existing' ? (
              <div className="form-grid" style={{ marginTop: 10 }}>
                <Field label="Detected Caddy programs" hint="Click Find Caddy again after installing Caddy">
                  <select
                    className="input"
                    value={form.caddyPath}
                    onChange={(event) => update('caddyPath', event.target.value)}
                  >
                    <option value="">Choose a detected Caddy…</option>
                    {caddyCandidates.map((candidate) => (
                      <option key={candidate.path} value={candidate.path}>
                        {candidate.path} — {candidate.version}
                        {candidate.source === 'bundled' ? ' (included)' : ''}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Or enter the Caddy program path" hint="Use a caddy or caddy.exe program in a standard folder such as /usr/bin, /usr/local/bin or on PATH">
                  <input
                    className="input"
                    value={form.caddyPath}
                    onChange={(event) => update('caddyPath', event.target.value)}
                    placeholder="Full path to the caddy or caddy.exe program"
                    autoComplete="off"
                  />
                </Field>
              </div>
            ) : null}
            <div className="row gap-8" style={{ flexWrap: 'wrap', marginTop: 8 }}>
              <button
                className="btn btn--sm"
                onClick={() => {
                  setBusy('caddy');
                  void api
                    .get<InstallationResponse>('/api/installation')
                    .then((result) => {
                      const candidates = result.installation.https.caddyCandidates;
                      setCaddyCandidates(candidates);
                      setCaddyMessage(
                        candidates.length
                          ? `Found ${candidates.length} Caddy program${candidates.length === 1 ? '' : 's'}.`
                          : 'No Caddy program was found. Enter its full path, or keep the included copy.',
                      );
                      if (!form.caddyPath && result.installation.https.caddyPath) {
                        update('caddyPath', result.installation.https.caddyPath);
                      }
                    })
                    .catch((err) => setCaddyMessage(err instanceof ApiError ? err.message : 'Caddy could not be detected.'))
                    .finally(() => setBusy(null));
                }}
                disabled={Boolean(busy)}
                data-focusable
              >
                <Icon name="refresh" size={14} /> Find Caddy
              </button>
              <span className="field__hint" style={{ alignSelf: 'center' }}>
                {caddyMessage ??
                  (installation?.https.caddyAvailable
                    ? `Using ${installation.https.caddyVersion ?? 'Caddy'} at ${installation.https.caddyPath}`
                    : 'No working Caddy program was found automatically.')}
              </span>
            </div>

            <label className="row" style={{ alignItems: 'flex-start', gap: 10, marginTop: 14 }}>
              <Toggle
                checked={form.httpsEnabled}
                onChange={(checked) =>
                  setForm((current) => ({
                    ...current,
                    httpsEnabled: checked,
                    publicUrl:
                      checked && isLocalPlaceholder(current.publicUrl) && current.domain
                        ? `https://${current.domain}`
                        : current.publicUrl,
                  }))
                }
                label="Use public HTTPS"
              />
              <span className="field__hint" style={{ maxWidth: 620 }}>
                Caddy obtains and renews a free certificate for a domain name that points to this home. Leave this off
                for a simple home-network-only setup. Not sure about Caddy? Keep the included copy above.
              </span>
            </label>

            <div className="form-grid" style={{ marginTop: 12 }}>
              <Field label="Public domain" hint="For example family.example.com — no https://">
                <input
                  className="input"
                  value={form.domain}
                  onChange={(event) => {
                    const domain = event.target.value;
                    setForm((current) => ({
                      ...current,
                      domain,
                      publicUrl:
                        isLocalPlaceholder(current.publicUrl) || current.publicUrl === `https://${current.domain}`
                          ? (domain ? `https://${domain}` : '')
                          : current.publicUrl,
                    }));
                  }}
                  disabled={!form.httpsEnabled}
                  placeholder="family.example.com"
                  autoComplete="off"
                />
              </Field>
              <Field label="Certificate email" hint="Optional; used by Let’s Encrypt for expiry notices">
                <input
                  className="input"
                  type="email"
                  value={form.email}
                  onChange={(event) => update('email', event.target.value)}
                  disabled={!form.httpsEnabled}
                  placeholder="you@example.com"
                  autoComplete="off"
                />
              </Field>
              <Field label="Caddy HTTPS port" hint="Forward your router’s external TCP 443 to this local port">
                <input className="input" inputMode="numeric" value={form.httpsPort} onChange={(event) => update('httpsPort', event.target.value)} />
              </Field>
              <Field label="Caddy HTTP/ACME port" hint="Forward your router’s external TCP 80 to this local port">
                <input className="input" inputMode="numeric" value={form.httpPort} onChange={(event) => update('httpPort', event.target.value)} />
              </Field>
              <Field label="Public address" hint="Normally filled automatically from the domain">
                <input className="input" value={form.publicUrl} onChange={(event) => update('publicUrl', event.target.value)} placeholder={form.httpsEnabled ? 'https://family.example.com' : 'http://localhost:8123'} />
              </Field>
            </div>

            <div className="banner" style={{ marginTop: 12 }}>
              <Icon name="alert" size={16} />
              <span>
                Point the domain’s DNS A/AAAA record at this network, then forward router TCP 80 to {form.httpPort || '8080'} and TCP 443 to {form.httpsPort || '8443'}. On the home network, use the domain with :{form.httpsPort || '8443'} if it resolves to the server. No certificate installation is needed on phones or TVs.
              </span>
            </div>

            {installation?.environmentOverrides.length ? (
              <div className="banner banner--warn" style={{ marginTop: 10 }}>
                <Icon name="alert" size={16} />
                <span>
                  These settings are also supplied by environment variables: {installation.environmentOverrides.join(', ')}. The environment takes precedence until those overrides are removed.
                </span>
              </div>
            ) : null}
            {caddyMessage ? <div className="banner" style={{ marginTop: 10 }}><Icon name="check" size={16} /><span>{caddyMessage}</span></div> : null}

            <div className="row gap-8" style={{ marginTop: 14, flexWrap: 'wrap' }}>
              <button className="btn btn--primary" onClick={() => void save('https')} disabled={Boolean(busy) || !managerReady} title={!managerReady ? 'Start the connected server manager first' : undefined} data-focusable>
                <Icon name="check" size={15} /> {busy === 'https' ? 'Saving…' : 'Save and restart'}
              </button>
              <button
                className="btn"
                onClick={() => {
                  setBusy('check');
                  void api
                    .post<{ caddy: { ok: boolean; message: string } }>('/api/installation/check')
                    .then((result) => setCaddyMessage(result.caddy.message))
                    .catch((err) => setCaddyMessage(err instanceof ApiError ? err.message : 'Caddy could not be checked.'))
                    .finally(() => setBusy(null));
                }}
                disabled={Boolean(busy)}
                data-focusable
              >
                <Icon name="check" size={15} /> Check Caddy
              </button>
            </div>
          </div>
        </Panel>}

        <Panel
          title="Calendar provider credentials"
          subtitle="Paste the client values here instead of editing config.json"
          icon="calendar"
          accent="purple"
          action={<button className="panel__action" type="button" onClick={() => setRevealCredentials((shown) => !shown)} aria-pressed={revealCredentials} data-focusable><Icon name="lock" size={13} /> {revealCredentials ? 'Hide saved values' : 'Show saved values'}</button>}
        >
          <div className="setting-row__desc">
            Create an OAuth web client in Google Cloud or Microsoft Entra using the redirect URLs shown in{' '}
            <Link to="/settings">Settings → Connections</Link>. Paste the client ID and secret below. The values are
            stored in an owner-only settings file and are never sent to the browser again.
          </div>

          <div className="section-title">Google Calendar</div>
          <div className="form-grid">
            <Field label="Google client ID" hint="Ends in .apps.googleusercontent.com">
              <input className="input" type={revealCredentials ? 'text' : 'password'} value={form.googleClientId} onChange={(event) => update('googleClientId', event.target.value)} placeholder="123…apps.googleusercontent.com" autoComplete="off" />
            </Field>
            <Field label="Google client secret" hint={installation?.google.hasSecret ? 'Saved — leave blank to keep it' : 'From the OAuth client'}>
              <input className="input" type="password" value={form.googleClientSecret} onChange={(event) => update('googleClientSecret', event.target.value)} placeholder={installation?.google.hasSecret ? '•••••••• saved' : 'Paste the client secret'} autoComplete="new-password" />
            </Field>
          </div>
          <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
            <span className={`pill ${installation?.google.hasSecret ? 'pill--done' : 'pill--muted'}`}>{installation?.google.hasSecret ? 'Google ready' : 'Google not configured'}</span>
            {installation?.google.hasSecret ? <button className="btn btn--sm btn--ghost" onClick={() => void clearSecret('google')} disabled={Boolean(busy)} data-focusable>Remove secret</button> : null}
            <a className="btn btn--sm btn--ghost" href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">Open Google Cloud</a>
            <a className="btn btn--sm btn--ghost" href="https://console.cloud.google.com/auth/audience" target="_blank" rel="noreferrer">Publish Google app</a>
          </div>
          <div className="oauth-note">
            <strong>Google must be published, not left in Testing.</strong> Google expires Testing-mode connections after
            7 days. Open <em>Audience → Publish app</em> before connecting a calendar; then use Reconnect if an old
            connection has already expired.
          </div>

          <div className="section-title">Microsoft 365 / Outlook</div>
          <div className="form-grid">
            <Field label="Microsoft application (client) ID">
              <input className="input" type={revealCredentials ? 'text' : 'password'} value={form.microsoftClientId} onChange={(event) => update('microsoftClientId', event.target.value)} placeholder="00000000-0000-0000-0000-000000000000" autoComplete="off" />
            </Field>
            <Field label="Microsoft client secret" hint={installation?.microsoft.hasSecret ? 'Saved — leave blank to keep it' : 'Copy the secret Value, not the Secret ID'}>
              <input className="input" type="password" value={form.microsoftClientSecret} onChange={(event) => update('microsoftClientSecret', event.target.value)} placeholder={installation?.microsoft.hasSecret ? '•••••••• saved' : 'Paste the client secret'} autoComplete="new-password" />
            </Field>
            <Field label="Tenant" hint="common, organizations, consumers or a Directory (tenant) ID">
              <input className="input" value={form.microsoftTenant} onChange={(event) => update('microsoftTenant', event.target.value)} placeholder="common" autoComplete="off" />
            </Field>
          </div>
          <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
            <span className={`pill ${installation?.microsoft.hasSecret ? 'pill--done' : 'pill--muted'}`}>{installation?.microsoft.hasSecret ? 'Microsoft ready' : 'Microsoft not configured'}</span>
            {installation?.microsoft.hasSecret ? <button className="btn btn--sm btn--ghost" onClick={() => void clearSecret('microsoft')} disabled={Boolean(busy)} data-focusable>Remove secret</button> : null}
            <a className="btn btn--sm btn--ghost" href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" target="_blank" rel="noreferrer">Open Microsoft Entra</a>
          </div>

          <div className="row gap-8" style={{ marginTop: 14 }}>
            <button className="btn btn--primary" onClick={() => void save('credentials')} disabled={Boolean(busy)} data-focusable>
              <Icon name="check" size={15} /> {busy === 'credentials' ? 'Saving…' : 'Save provider credentials'}
            </button>
            <Link className="btn" to="/settings">Open Connections</Link>
          </div>
          <p className="field__hint" style={{ marginTop: 10 }}>
            After saving, the Connect buttons in Settings → Connections become available immediately. No restart is needed for provider credentials.
          </p>
        </Panel>

        <Panel title="Where these values are stored" subtitle="Private to this installation" icon="lock" accent="amber">
          <div className="feed-row__meta">
            <div><strong>Data folder:</strong> {installation?.dataDir ?? 'Loading…'}</div>
            <div><strong>Server settings:</strong> {installation?.configFile ?? 'Loading…'}</div>
            <div><strong>HTTPS helper:</strong> <code>https.env</code> in the data folder (domain, ports and public URL only; no secrets)</div>
            <div><strong>Security:</strong> the settings file is owner-only where the filesystem supports it. Provider secrets are never returned to the browser.</div>
          </div>
          <p className="field__hint" style={{ marginTop: 10 }}>
            Backups keep the database and these files together. See <Link to="/help#backup">Help → Backup and restore</Link>.
          </p>
        </Panel>
      </div>
    </div>
  );
}
