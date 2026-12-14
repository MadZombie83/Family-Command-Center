import { useMemo, useState } from 'react';
import { useApp } from '../lib/store.js';
import { Icon } from '../components/Icon.js';
import { Field, Toggle } from '../components/ui.js';
import { api } from '../lib/api.js';

const COMMON_ZONES = [
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Phoenix',
  'America/Los_Angeles',
  'America/Anchorage',
  'Pacific/Honolulu',
  'Europe/London',
  'Europe/Berlin',
  'Australia/Sydney',
  'UTC',
];

export function SetupPage() {
  const { bootstrap, refresh, notify } = useApp();
  const detected = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return 'America/Denver';
    }
  }, []);
  const [householdName, setHouseholdName] = useState('');
  const [adminName, setAdminName] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [timezone, setTimezone] = useState(detected || 'America/Denver');
  const [sample, setSample] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const zones = useMemo(() => {
    const list = new Set(COMMON_ZONES);
    list.add(detected);
    try {
      for (const zone of (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? []) {
        list.add(zone);
      }
    } catch {
      /* older browsers: curated list only */
    }
    return Array.from(list).sort();
  }, [detected]);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post('/api/setup', {
        householdName,
        timezone,
        adminName,
        password,
        pin: pin.length >= 4 ? pin : undefined,
        loadSampleData: sample,
      });
      await refresh();
      notify('Household created. Welcome home.', 'success');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-brand">
          <span className="brand__mark">
            <Icon name="home" size={26} strokeWidth={1.9} />
          </span>
          <div>
            <div className="auth-brand__title">Set up your household</div>
            <div className="auth-brand__sub">
              Your household database lives on your own server{window.location.host ? ` (${window.location.host})` : ''}.
              Optional weather and calendar connections contact their providers when you enable them.
            </div>
          </div>
        </div>

        <div className="form-grid">
          <Field label="Household name" hint="Shown on the dashboard and shared TV">
            <input
              className="input"
              value={householdName}
              onChange={(event) => setHouseholdName(event.target.value)}
              placeholder="The Miller Family"
              autoFocus
              required
            />
          </Field>
          <Field label="Your name" hint="You will be the household administrator">
            <input
              className="input"
              value={adminName}
              onChange={(event) => setAdminName(event.target.value)}
              placeholder="Derrick"
              required
            />
          </Field>
          <Field label="Password" hint="At least 8 characters. Used for full sign-in.">
            <input
              className="input"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="••••••••"
              minLength={8}
              required
            />
          </Field>
          <Field label="Quick PIN (optional)" hint="4–8 digits for fast sign-in on shared screens and the TV">
            <input
              className="input"
              type="password"
              value={pin}
              onChange={(event) => setPin(event.target.value.replace(/\D/g, '').slice(0, 8))}
              placeholder="••••"
              inputMode="numeric"
              autoComplete="new-password"
            />
          </Field>
          <Field label="Household timezone" hint="Calendar times and reminders follow this zone">
            <select className="select" value={timezone} onChange={(event) => setTimezone(event.target.value)}>
              {zones.map((zone) => (
                <option key={zone} value={zone}>
                  {zone.replace(/_/g, ' ')}
                </option>
              ))}
            </select>
          </Field>
          <div className="field">
            <span className="field__label">Sample household</span>
            <div className="row gap-10">
              <Toggle checked={sample} onChange={setSample} label="Load sample household" />
              <span className="field__hint" style={{ maxWidth: 240 }}>
                Off by default. Adds example family members, chores, bills and a camping trip so you can explore. You can remove them later.
              </span>
            </div>
          </div>
        </div>

        {error ? (
          <div className="banner banner--danger" style={{ marginTop: 12 }}>
            <Icon name="alert" size={16} /> {error}
          </div>
        ) : null}

        <div className="row gap-10" style={{ marginTop: 18 }}>
          <button className="btn btn--primary" type="submit" disabled={busy} data-focusable>
            {busy ? 'Creating…' : 'Create household'}
            <Icon name="arrowRight" size={16} />
          </button>
          <span className="auth-hint">
            Changes are stored in this household's database{bootstrap?.version ? ` · v${bootstrap.version}` : ''}.
          </span>
        </div>
      </form>
    </div>
  );
}
