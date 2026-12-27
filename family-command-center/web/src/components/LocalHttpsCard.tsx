import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api.js';
import { Field, Panel, Toggle } from './ui.js';
import { Icon } from './Icon.js';
import { InvitationQr } from './InvitationQr.js';

export interface LocalHttpsView {
  configured: boolean;
  enabled: boolean;
  running: boolean;
  url: string | null;
  domain: string | null;
  port: number;
  certFile: string | null;
  keyFile: string | null;
  certificateExpiresAt: string | null;
  reason: string | null;
}

export interface LocalHttpsCardProps {
  localHttps: LocalHttpsView | null;
  environmentOverrides: string[];
  busy: string | null;
  setBusy: (value: string | null) => void;
  refresh: () => Promise<unknown>;
  notify: (message: string, kind?: 'info' | 'error' | 'success') => void;
  /** Server setup writes and certificate reload are allowed at localhost only. */
  localSetup?: boolean;
  /** Starting and restarting need the desktop server manager. */
  managerReady?: boolean;
}

function daysUntil(iso: string): { date: Date; days: number; expired: boolean } | null {
  const date = new Date(iso);
  const time = date.getTime();
  if (Number.isNaN(time)) return null;
  const remaining = time - Date.now();
  return { date, days: Math.ceil(remaining / 86_400_000), expired: remaining <= 0 };
}

export function LocalHttpsCard({
  localHttps,
  environmentOverrides,
  busy,
  setBusy,
  refresh,
  notify,
  localSetup = true,
  managerReady = true,
}: LocalHttpsCardProps) {
  const canEdit = localSetup && managerReady;
  const serverConfigured = Boolean(localHttps?.configured);
  const serverDomain = localHttps?.domain ?? '';
  const serverPort = String(localHttps?.port ?? 9443);
  const serverCertFile = localHttps?.certFile ?? '';
  const serverKeyFile = localHttps?.keyFile ?? '';
  const [enabled, setEnabled] = useState(serverConfigured);
  const [domain, setDomain] = useState(serverDomain);
  const [port, setPort] = useState(serverPort);
  const [certFile, setCertFile] = useState(serverCertFile);
  const [keyFile, setKeyFile] = useState(serverKeyFile);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // A background refresh returns a new status object with the same fields.
  // Reset the form only when the server values themselves change, so typing is
  // not erased by a household change elsewhere in the app.
  useEffect(() => {
    setEnabled(serverConfigured);
    setDomain(serverDomain);
    setPort(serverPort);
    setCertFile(serverCertFile);
    setKeyFile(serverKeyFile);
  }, [serverConfigured, serverDomain, serverPort, serverCertFile, serverKeyFile]);

  const configured = serverConfigured;
  const canReload = configured && localHttps?.reason !== 'The LAN HTTPS listener has not started.';
  const expiry = localHttps?.certificateExpiresAt ? daysUntil(localHttps.certificateExpiresAt) : null;
  const expiringSoon = Boolean(expiry && !expiry.expired && expiry.days <= 14);
  const localEnv = environmentOverrides.filter((key) => key.startsWith('FCC_LOCAL_HTTPS_'));
  const statusLabel = localHttps?.enabled ? 'On' : configured && localHttps?.reason ? 'Needs attention' : 'Off';
  const statusClass = localHttps?.enabled ? 'pill--done' : configured && localHttps?.reason ? 'pill--overdue' : 'pill--muted';
  const showReason = Boolean(localHttps?.reason && (configured || localHttps.reason !== 'LAN HTTPS is not configured.'));

  const save = async () => {
    setError(null);
    setMessage(null);
    const cleanDomain = domain.trim();
    const cleanPort = Number(port);
    const cleanCertFile = certFile.trim();
    const cleanKeyFile = keyFile.trim();
    if (enabled && !cleanDomain) {
      const text = 'Enter the LAN HTTPS host name, for example fcc-lan.example.com.';
      setError(text);
      notify(text, 'error');
      return;
    }
    if (!Number.isInteger(cleanPort) || cleanPort < 1 || cleanPort > 65535) {
      const text = 'Enter a LAN HTTPS port from 1 to 65535.';
      setError(text);
      notify(text, 'error');
      return;
    }
    if (enabled && (!cleanCertFile || !cleanKeyFile)) {
      const text = 'Enter the full-chain certificate file path and the private key file path.';
      setError(text);
      notify(text, 'error');
      return;
    }
    setBusy('local-https');
    try {
      const result = await api.patch<{ restartScheduled: boolean; restartRequired: boolean }>('/api/installation', {
        localHttpsDomain: enabled ? cleanDomain : null,
        localHttpsPort: cleanPort,
        localHttpsCertFile: cleanCertFile || null,
        localHttpsKeyFile: cleanKeyFile || null,
        restart: true,
      });
      await refresh();
      if (result.restartScheduled) {
        setMessage('Saved. The server is restarting to apply the LAN HTTPS settings.');
        notify('Saved. Restarting the server…', 'success');
        window.setTimeout(() => window.location.reload(), 4500);
      } else if (result.restartRequired) {
        setMessage('Saved. Close and reopen Family Command Center to apply the LAN HTTPS settings.');
        notify('Saved. Restart FCC to apply the LAN HTTPS settings.', 'info');
      } else {
        setMessage('LAN HTTPS settings saved.');
        notify('LAN HTTPS settings saved.', 'success');
      }
    } catch (err) {
      const text = err instanceof ApiError ? err.message : 'The LAN HTTPS settings could not be saved.';
      setError(text);
      notify(text, 'error');
    } finally {
      setBusy(null);
    }
  };

  const reloadCertificate = async () => {
    setError(null);
    setMessage(null);
    setBusy('local-https-reload');
    try {
      const result = await api.post<{ ok: boolean; localHttps: LocalHttpsView }>('/api/installation/local-https/reload');
      await refresh();
      if (result.localHttps.enabled && !result.localHttps.reason) {
        setMessage('Certificate checked. LAN HTTPS is running.');
        notify('LAN HTTPS certificate reloaded.', 'success');
      } else if (result.localHttps.enabled) {
        const text = result.localHttps.reason ?? 'The previous certificate is still in use.';
        setMessage(text);
        notify(text, 'info');
      } else {
        const text = result.localHttps.reason ?? 'LAN HTTPS could not be reloaded.';
        setError(text);
        notify(text, 'error');
      }
    } catch (err) {
      const text = err instanceof ApiError ? err.message : 'LAN HTTPS could not be reloaded.';
      setError(text);
      notify(text, 'error');
    } finally {
      setBusy(null);
    }
  };

  if (!localHttps) {
    return (
      <Panel title="LAN HTTPS" subtitle="A trusted home-network address for phones" icon="shield" accent="blue">
        <p className="field__hint">Checking LAN HTTPS status…</p>
      </Panel>
    );
  }

  return (
    <Panel title="LAN HTTPS" subtitle="A trusted home-network address for phones" icon="shield" accent="blue">
      <div className="settings-form">
        <div className="row gap-8" style={{ alignItems: 'center', flexWrap: 'wrap' }}>
          <span className={`pill ${statusClass}`}>LAN HTTPS {statusLabel}</span>
          {localHttps.url ? (
            <span>
              Current address:{' '}
              <a href={localHttps.url} target="_blank" rel="noopener noreferrer">{localHttps.url}</a>
            </span>
          ) : null}
        </div>

        {configured && localHttps.url ? (
          <div className="row gap-12" style={{ alignItems: 'flex-start', flexWrap: 'wrap', marginTop: 12 }}>
            <div style={{ flex: '1 1 300px' }}>
              <p className="field__hint" style={{ marginTop: 0 }}>
                Open this address on a phone on the home network and sign in there. It is separate from public HTTPS and
                stays on the home network.
              </p>
              {expiry ? (
                <p className="field__hint">
                  <strong>Certificate expires:</strong>{' '}
                  <time dateTime={localHttps.certificateExpiresAt ?? undefined}>{expiry.date.toLocaleString()}</time>
                  {' '}({expiry.expired ? 'expired' : expiry.days <= 0 ? 'today' : `${expiry.days} ${expiry.days === 1 ? 'day' : 'days'} left`})
                </p>
              ) : localHttps.enabled ? (
                <p className="field__hint">Certificate expiry is not available.</p>
              ) : null}
              {expiry?.expired ? (
                <div className="banner banner--danger" role="alert" style={{ marginTop: 10 }}>
                  <Icon name="alert" size={16} />
                  <span>The LAN HTTPS certificate has expired. Replace the certificate files, then select Reload certificate.</span>
                </div>
              ) : expiringSoon && expiry ? (
                <div className="banner banner--warn" role="status" style={{ marginTop: 10 }}>
                  <Icon name="alert" size={16} />
                  <span>
                    The LAN HTTPS certificate expires in {Math.max(0, expiry.days)} {expiry.days === 1 ? 'day' : 'days'}.
                    Replace the certificate files, then select Reload certificate.
                  </span>
                </div>
              ) : null}
            </div>
            <InvitationQr
              value={localHttps.url}
              label="LAN HTTPS address QR code"
              hint="Scan with a phone on the home network. Sign in on the LAN HTTPS address after it opens."
            />
          </div>
        ) : (
          <p className="field__hint" style={{ marginTop: 10 }}>
            Turn on LAN HTTPS to give phones a trusted home-network address. This does not change public HTTPS or
            your router.
          </p>
        )}

        {showReason ? (
          <div className={`banner ${localHttps.enabled ? 'banner--warn' : 'banner--danger'}`} role={localHttps.enabled ? 'status' : 'alert'} style={{ marginTop: 10 }}>
            <Icon name="alert" size={16} />
            <span>{localHttps.reason}</span>
          </div>
        ) : null}
        {!localSetup ? (
          <div className="banner" role="status" style={{ marginTop: 10 }}>
            <Icon name="lock" size={16} />
            <span>Open Server setup at localhost on the computer running the server to change or reload LAN HTTPS.</span>
          </div>
        ) : null}
        {localSetup && !managerReady ? (
          <div className="banner" role="status" style={{ marginTop: 10 }}>
            <Icon name="lock" size={16} />
            <span>The server manager is not connected. Start Family Command Center from its tray icon to save LAN HTTPS changes that restart the server.</span>
          </div>
        ) : null}
        {error ? <div className="banner banner--danger" role="alert" style={{ marginTop: 10 }}>{error}</div> : null}
        {message ? <div className="banner banner--ok" role="status" style={{ marginTop: 10 }}>{message}</div> : null}

        <label className="row" style={{ alignItems: 'flex-start', gap: 10, marginTop: 14 }}>
          <Toggle
            checked={enabled}
            onChange={setEnabled}
            label="Use LAN HTTPS"
            disabled={Boolean(busy) || !canEdit}
          />
          <span className="field__hint" style={{ maxWidth: 620 }}>
            Keep this off unless phones need a trusted home-network address. LAN HTTPS needs a host name, a full-chain
            certificate and a matching private key, plus LAN access on.
          </span>
        </label>

        <div className="form-grid" style={{ marginTop: 12 }}>
          <Field label="LAN HTTPS host name" hint="Bare DNS name such as fcc-lan.example.com — no https://, IP or .local">
            <input
              className="input"
              value={domain}
              onChange={(event) => setDomain(event.target.value)}
              disabled={!enabled || !canEdit}
              placeholder="fcc-lan.example.com"
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
          <Field label="LAN HTTPS port" hint="Local TCP port only. Keep it different from the Node and Caddy ports.">
            <input
              className="input"
              inputMode="numeric"
              value={port}
              onChange={(event) => setPort(event.target.value)}
              disabled={!enabled || !canEdit}
            />
          </Field>
          <Field label="Full-chain certificate file" hint="PEM full chain. Relative paths resolve from the data folder.">
            <input
              className="input"
              value={certFile}
              onChange={(event) => setCertFile(event.target.value)}
              disabled={!enabled || !canEdit}
              placeholder="/path/to/fullchain.pem"
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
          <Field label="Private key file path" hint="Path only. The private key contents stay on the server and are never shown.">
            <input
              className="input"
              value={keyFile}
              onChange={(event) => setKeyFile(event.target.value)}
              disabled={!enabled || !canEdit}
              placeholder="/path/to/privkey.pem"
              autoComplete="off"
              spellCheck={false}
            />
          </Field>
        </div>

        {localEnv.length ? (
          <div className="banner banner--warn" style={{ marginTop: 10 }}>
            <Icon name="alert" size={16} />
            <span>
              These LAN HTTPS settings are also supplied by environment variables: {localEnv.join(', ')}. The environment
              takes precedence until those overrides are removed.
            </span>
          </div>
        ) : null}

        <div className="row gap-8" style={{ marginTop: 14, flexWrap: 'wrap' }}>
          <button className="btn btn--primary" onClick={() => void save()} disabled={Boolean(busy) || !canEdit} data-focusable>
            <Icon name="check" size={15} /> {busy === 'local-https' ? 'Saving…' : 'Save and restart'}
          </button>
          <button
            className="btn"
            onClick={() => void reloadCertificate()}
            disabled={Boolean(busy) || !canReload || !localSetup}
            data-focusable
          >
            <Icon name="refresh" size={15} /> {busy === 'local-https-reload' ? 'Reloading…' : 'Reload certificate'}
          </button>
        </div>
        <p className="field__hint" style={{ marginTop: 10 }}>
          Saving settings restarts FCC to apply them. After replacing the certificate files at the same paths, select
          Reload certificate to load the new certificate without restarting FCC or public HTTPS.
        </p>
      </div>
    </Panel>
  );
}
