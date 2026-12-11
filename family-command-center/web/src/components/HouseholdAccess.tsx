import { useEffect, useState } from 'react';
import { InvitationQr } from './InvitationQr.js';
import { Field, Panel } from './ui.js';
import { api } from '../lib/api.js';
import { copyText, shareLink } from '../lib/share.js';

interface Invitation {
  id: string;
  label: string;
  expiresAt: string;
  redeemedAt: string | null;
  browserExpiresAt: string | null;
  revokedAt: string | null;
}

interface AccessSettings {
  origin: string | null;
  transition: boolean;
  linkMinutes: number;
  browserDays: number;
  invitations: Invitation[];
}

interface CreatedLink {
  id: string;
  url: string;
  expiresAt: string;
}

const settingsPath = '/api/household-access';
const invitationsPath = `${settingsPath}/invitations`;
const displayTime = (time: string) => new Date(time).toLocaleString();

function invitationStatus(invitation: Invitation): string {
  if (invitation.revokedAt) return `Revoked ${displayTime(invitation.revokedAt)}`;
  if (invitation.browserExpiresAt) {
    return Date.parse(invitation.browserExpiresAt) > Date.now()
      ? `Browser approved until ${displayTime(invitation.browserExpiresAt)}`
      : 'Browser approval expired';
  }
  return Date.parse(invitation.expiresAt) > Date.now()
    ? `Unused link expires ${displayTime(invitation.expiresAt)}`
    : 'Unused link expired';
}

export function HouseholdAccess() {
  const [settings, setSettings] = useState<AccessSettings | null>(null);
  const [label, setLabel] = useState('');
  const [created, setCreated] = useState<CreatedLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  async function refresh() {
    setSettings(await api.get<AccessSettings>(settingsPath));
  }

  useEffect(() => {
    void refresh().catch((error: Error) => setStatus(error.message));
  }, []);

  useEffect(() => {
    if (!created) return;
    let cancelled = false;
    const expiry = window.setTimeout(() => {
      setCreated(null);
      setStatus('This invitation expired. Create a new private link and QR code.');
    }, Math.max(0, Date.parse(created.expiresAt) - Date.now()));
    const poll = window.setInterval(() => {
      if (document.hidden) return;
      void api.get<AccessSettings>(settingsPath).then((next) => {
        if (cancelled) return;
        setSettings(next);
        const invitation = next.invitations.find((item) => item.id === created.id);
        if (invitation?.redeemedAt || invitation?.revokedAt) {
          setCreated(null);
          setStatus(invitation.revokedAt ? 'Invitation revoked.' : 'Invitation accepted. Create a new link for another browser.');
        }
      }).catch(() => undefined);
    }, 5000);
    return () => { cancelled = true; window.clearTimeout(expiry); window.clearInterval(poll); };
  }, [created]);

  async function change(action: () => Promise<void>, message: string) {
    setBusy(true);
    setStatus('');
    try {
      await action();
      await refresh();
      setStatus(message);
    } catch (error) {
      setStatus((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel title="Household invitations" icon="shield" accent="blue">
      <div className="settings-form">
        {settings?.origin ? <>
          <p>
            Create a private link and QR to approve one app or browser for household sign-in. The invitation expires after {settings.linkMinutes} minutes.
            Browser approval lasts {settings.browserDays} days. Each person signs in with their own profile name and household password.
          </p>
          <div className="setting-row">
            <div>
              <strong>{settings.transition ? 'Sign-in from the internet is on' : 'Invitation-only sign-in'}</strong>
              {settings.transition
                ? <p>Members can sign in at <a href={`${settings.origin}/sign-in`}>{settings.origin}/sign-in</a>, and the
                  welcome page offers it. Everyone still needs their own profile and household password; a PIN stays local.</p>
                : <p>New browsers must open an invitation link first, so the public page shows no sign-in form. Send a new link
                  when approval expires, the browser changes, or its cookies are cleared.</p>}
            </div>
            <button className="btn" type="button" disabled={busy} onClick={() => {
              const transition = !settings.transition;
              if (transition && !window.confirm('Allow members to sign in at /sign-in from the internet, without an invitation?')) return;
              void change(async () => { await api.patch(settingsPath, { transition }); },
                transition ? 'Sign-in from the internet is on.' : 'Invitations are now required for new browsers.');
            }}>{settings.transition ? 'Require invitations' : 'Allow sign-in from the internet'}</button>
          </div>
          <form onSubmit={(event) => {
            event.preventDefault();
            void change(async () => {
              setCreated(await api.post<CreatedLink>(invitationsPath, { label }));
              setLabel('');
            }, 'Private link created.');
          }}>
            <Field label="Invitation label" hint="Use a label you’ll recognize, such as Alex’s phone.">
              <input className="input" value={label} required maxLength={80} onChange={(event) => setLabel(event.target.value)} />
            </Field>
            <button className="btn btn--primary" disabled={busy || !label.trim()} type="submit">Create private link</button>
          </form>
          {created ? <div className="stack gap-8">
            <Field label="Private link" hint={`Copy it now and send it privately. It expires ${displayTime(created.expiresAt)}.`}>
              <input className="input" value={created.url} readOnly onFocus={(event) => event.target.select()} />
            </Field>
            <button className="btn" type="button" onClick={() => {
              void copyText(created.url)
                .then(() => setStatus('Private link copied.'))
                .catch(() => setStatus('Select and copy the private link above.'));
            }}>Copy link</button>
            <button className="btn" type="button" onClick={() => {
              void shareLink('Private FCC invitation', created.url).then((result) => {
                if (result !== 'cancelled') setStatus(result === 'shared' ? 'Private invitation shared.' : 'Private invitation link copied.');
              }).catch((error: Error) => setStatus(error.message));
            }}>Share invitation</button>
            <InvitationQr value={created.url} />
          </div> : null}
        </> : settings ? <p>Set up a public HTTPS address to create a household invitation.</p> : null}
        {settings?.invitations.map((invitation) => (
          <div className="setting-row" key={invitation.id}>
            <div>
              <div className="setting-row__title">{invitation.label}</div>
              <div className="muted">{invitationStatus(invitation)}</div>
            </div>
            {!invitation.revokedAt ? <button className="btn btn--sm" type="button" disabled={busy} onClick={() => {
              if (!window.confirm('Revoke this link and sign out sessions started with it?')) return;
              void change(async () => {
                await api.del(`${invitationsPath}/${invitation.id}`);
                if (created?.id === invitation.id) setCreated(null);
              }, 'Invitation revoked.');
            }}>Revoke</button> : null}
          </div>
        ))}
        {status ? <p role="status">{status}</p> : null}
      </div>
    </Panel>
  );
}
