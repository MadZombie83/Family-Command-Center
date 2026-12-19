import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../lib/store.js';
import { useBranding } from '../lib/branding.js';
import { PRODUCT_NAME } from '../../../shared/branding.js';
import { Icon } from '../components/Icon.js';
import { Avatar, BrandMark } from '../components/ui.js';
import { ThemeSplash } from '../components/BrandArtwork.js';
import { ApiError } from '../lib/api.js';
import { useTvPinInput } from '../lib/tv-pin.js';
import { ScanQrButton } from '../components/ScanQrButton.js';

type LoginMethod = 'pin' | 'password';

export function LoginPage({ tv }: { tv: boolean }) {
  const { bootstrap, login, notify } = useApp();
  const { branding } = useBranding();
  const [profileName, setProfileName] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  const [method, setMethod] = useState<LoginMethod>('pin');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const profiles = useMemo(() => bootstrap?.loginProfiles ?? [], [bootstrap]);
  const active = profiles.find((p) => p.id === selected);
  const householdName = bootstrap?.household?.name ?? branding.appName;
  const pinMode = bootstrap?.tvPinInput ?? 'hybrid';
  const showKeypad = pinMode !== 'physical';

  const submit = async (value: string, profile = selected) => {
    if (!profile) return;
    setBusy(true);
    setError(null);
    try {
      await login(profile, value);
    } catch (err) {
      const apiError = err as ApiError;
      setError(apiError.message);
      setSecret('');
      if (apiError.status === 429) notify('Too many attempts. Wait a few minutes.', 'error');
    } finally {
      setBusy(false);
    }
  };

  // Physical number keys append to the secret without touching focus. In
  // 'keypad' mode the hook is not attached, so those keys do nothing at all.
  useTvPinInput({
    enabled: tv && method === 'pin' && Boolean(selected) && !busy,
    mode: pinMode,
    onDigit: (digit) => press(digit),
    onBackspace: () => setSecret((current) => current.slice(0, -1)),
  });

  const press = (digit: string) => {
    // PINs can be 4–8 digits. Never submit at four digits: that would reject a
    // six-digit PIN before its owner can finish typing it.
    setSecret((current) => (current + digit).slice(0, 8));
  };

  if (bootstrap?.remoteSignIn) {
    return (
      <div className="auth-screen auth-screen--themed">
        <ThemeSplash />
        <div className="auth-card auth-card--narrow">
          <h1 className="auth-brand__title">Sign in to your household</h1>
          <ScanQrButton label="Scan invitation QR" />
          <form className="auth-form" onSubmit={(event) => {
            event.preventDefault();
            void submit(secret, profileName.trim());
          }}>
            <label className="field">
              <span className="field__label">Profile name or ID</span>
              <input className="input" value={profileName} maxLength={80} autoComplete="username" required
                onChange={(event) => setProfileName(event.target.value)} />
            </label>
            <label className="field">
              <span className="field__label">Household password</span>
              <input className="input" type="password" value={secret} maxLength={200} autoComplete="current-password" required
                onChange={(event) => setSecret(event.target.value)} />
            </label>
            <div className="auth-error" role="alert">{error}</div>
            <button className="btn btn--primary" type="submit" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className={`auth-screen ${branding.splash ? 'auth-screen--branded' : 'auth-screen--themed'}`}>
      {branding.splash ? (
        <div
          className="auth-screen__backdrop"
          style={{ backgroundImage: `url("${branding.splash}")` }}
          aria-hidden="true"
        />
      ) : (
        <ThemeSplash />
      )}
      <div className="auth-card">
        <div className="auth-brand">
          <BrandMark branding={branding} size={52} />
          <div>
            <h1 className="auth-brand__title">{branding.appName}</h1>
            <div className="auth-brand__sub">{branding.tagline || householdName}</div>
          </div>
          <div className="spacer" />
          <span className="pill pill--info">
            <Icon name="shield" size={12} /> Self-hosted
          </span>
        </div>

        {bootstrap?.kioskLocked ? (
          <div className="banner" role="status">
            <Icon name="lock" size={15} />
            <span>
              This tablet is locked into Kiosk Studio. Sign in to open it. A parent unlocks it
              from another device under Settings → Family Frame → TV screens.
            </span>
          </div>
        ) : null}

        {branding.welcomeMessage && !selected ? (
          <p className="auth-welcome">{branding.welcomeMessage}</p>
        ) : null}

        <div className="auth-prompt">
          {selected
            ? 'Sign in to your profile'
            : `Who is using ${householdName === branding.appName ? 'the household' : householdName}?`}
        </div>
        <ScanQrButton label="Scan invitation QR" />

        {!selected ? (
          <div className="auth-profiles">
            {profiles.map((profile) => (
              <button
                key={profile.id}
                className="auth-profile"
                onClick={() => {
                  setSelected(profile.id);
                  setSecret('');
                  setError(null);
                  setMethod(profile.hasPin ? 'pin' : 'password');
                }}
                data-focusable
              >
                <Avatar name={profile.displayName} avatar={profile.avatar} color={profile.color} size="xl" />
                <span className="auth-profile__name">{profile.displayName}</span>
                <span className="auth-profile__role">
                  {profile.role === 'admin' ? 'Administrator' : profile.role === 'parent' ? 'Parent' : profile.role === 'child' ? 'Child' : 'Guest'}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <form
            className="auth-form"
            onSubmit={(event) => {
              event.preventDefault();
              void submit(secret);
            }}
          >
            <div className="row gap-10">
              <Avatar name={active?.displayName ?? ''} avatar={active?.avatar} color={active?.color} size="lg" />
              <div>
                <div style={{ fontWeight: 700 }}>{active?.displayName}</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {active?.hasPin && active?.hasPassword
                    ? 'Use your PIN or password'
                    : active?.hasPin
                      ? 'Use your PIN'
                      : 'Use your password'}
                </div>
              </div>
              <div className="spacer" />
              <button
                type="button"
                className="btn btn--sm btn--ghost"
                onClick={() => {
                  setSelected(null);
                  setSecret('');
                  setError(null);
                  setMethod('pin');
                }}
              >
                <Icon name="arrowLeft" size={14} /> Change
              </button>
            </div>

            {active?.hasPin && active?.hasPassword ? (
              <div className="row gap-10" role="group" aria-label="Sign-in method">
                <button
                  type="button"
                  className={`chip ${method === 'pin' ? 'chip--active' : ''}`}
                  onClick={() => {
                    setMethod('pin');
                    setSecret('');
                    setError(null);
                  }}
                  aria-pressed={method === 'pin'}
                  data-focusable
                >
                  PIN
                </button>
                <button
                  type="button"
                  className={`chip ${method === 'password' ? 'chip--active' : ''}`}
                  onClick={() => {
                    setMethod('password');
                    setSecret('');
                    setError(null);
                  }}
                  aria-pressed={method === 'password'}
                  data-focusable
                >
                  Password
                </button>
              </div>
            ) : null}

            {tv && method === 'pin' ? (
              <>
                <div className="muted" style={{ fontSize: 12, textAlign: 'center' }}>
                  4–8 digit PIN · {pinMode === 'physical'
                    ? 'use the remote’s number keys'
                    : pinMode === 'keypad'
                      ? 'choose a number, then press OK'
                      : 'number keys or keypad'}
                </div>
                <div className="pin-dots" aria-hidden="true">
                  {Array.from({ length: Math.max(4, secret.length) }).map((_, index) => (
                    <span key={index} className={`pin-dot ${index < secret.length ? 'pin-dot--filled' : ''}`} />
                  ))}
                </div>
                <span className="visually-hidden" role="status" aria-live="polite">
                  {secret.length ? `${secret.length} characters entered` : 'No PIN entered yet'}
                </span>
                {showKeypad ? (
                  <div className="keypad">
                    {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
                      <button
                        type="button"
                        key={digit}
                        className="keypad__key"
                        onClick={() => press(digit)}
                        data-focusable
                        data-focus-default={digit === '1' ? true : undefined}
                      >
                        {digit}
                      </button>
                    ))}
                    <button type="button" className="keypad__key" onClick={() => setSecret('')} data-focusable>
                      <Icon name="x" size={18} />
                    </button>
                    <button type="button" className="keypad__key" onClick={() => press('0')} data-focusable>
                      0
                    </button>
                    <button
                      type="button"
                      className="keypad__key"
                      onClick={() => void submit(secret)}
                      disabled={secret.length < 4}
                      data-focusable
                    >
                      <Icon name="check" size={20} />
                    </button>
                  </div>
                ) : (
                  <p className="auth-hint" style={{ margin: 0 }}>
                    The keypad is hidden on this TV. The Sign in button appears below when your PIN is long enough.
                  </p>
                )}
              </>
            ) : (
              <label className="field">
                <span className="field__label">{method === 'pin' ? 'PIN' : 'Password'}</span>
                <input
                  className="input"
                  type="password"
                  autoFocus
                  value={secret}
                  inputMode={method === 'pin' ? 'numeric' : 'text'}
                  autoComplete={method === 'pin' ? 'off' : 'current-password'}
                  maxLength={method === 'pin' ? 8 : 200}
                  onChange={(event) =>
                    setSecret(method === 'pin' ? event.target.value.replace(/\D/g, '').slice(0, 8) : event.target.value)
                  }
                  placeholder={method === 'pin' ? '4–8 digits' : 'Your password'}
                />
              </label>
            )}

            <div className="auth-error" role="alert">
              {error}
            </div>

            <button
              className="btn btn--primary"
              type="submit"
              disabled={busy || secret.length === 0 || (method === 'pin' && secret.length < 4)}
              data-focusable
            >
              {busy ? 'Signing in…' : 'Sign in'}
              <Icon name="arrowRight" size={16} />
            </button>

            <p className="auth-hint">
              Forgot your PIN or password? Any household administrator can reset it from Settings → Profiles on another
              device. <Link to="/help">Open Help</Link> for sign-in and setup guidance.
            </p>
          </form>
        )}

        {!selected && profiles.length === 0 ? (
          <div className="banner banner--warn">
            <Icon name="alert" size={16} /> No profiles yet. Reload, or ask an administrator to add your profile.
          </div>
        ) : null}

        {branding.showAttribution && branding.appName !== PRODUCT_NAME ? (
          <div className="auth-attribution">Built on {PRODUCT_NAME}</div>
        ) : null}
      </div>
    </div>
  );
}
