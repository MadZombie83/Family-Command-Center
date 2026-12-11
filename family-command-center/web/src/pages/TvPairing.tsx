import { Icon } from '../components/Icon.js';

/**
 * The TV's own sign-in screen. A parent approves the television from a phone,
 * which the server-owned `/tv-connect` page walks through. The same screen also
 * offers the PIN keypad, so a person can sign in with the remote's number keys
 * when no phone is at hand. The server still decides what that session may do.
 */
export function TvPairingPage({ onPin }: { onPin: () => void }) {
  return (
    <div className="auth-screen">
      <div className="auth-card auth-card--narrow">
        <h1>Connect your TV</h1>
        <p>
          Approve this television from a parent&apos;s phone, or enter your PIN with the remote&apos;s number keys.
        </p>
        <div className="row gap-10" style={{ flexWrap: 'wrap' }}>
          <a className="btn btn--primary" href="/tv-connect" data-focusable>
            Show the QR code
          </a>
          <button type="button" className="btn" onClick={onPin} data-focusable>
            <Icon name="lock" size={16} /> Enter a PIN
          </button>
        </div>
      </div>
    </div>
  );
}
