import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '../lib/api.js';
import { timeAgo } from '../lib/format.js';
import { InvitationQr } from './InvitationQr.js';
import { Panel } from './ui.js';
import '../styles/connections.css';

/**
 * Settings → Devices → Dishweaver (formerly Reelcipe).
 *
 * A parent shows a QR once; the phone scans it and from then on sends its saved
 * recipes to this household on its own. The secret lives in the QR and is
 * stored only as a hash, so this screen never shows a password and can revoke a
 * phone at any time.
 */

interface AppLink {
  id: string;
  name: string;
  profileId: string;
  profileName: string;
  avatar: string;
  createdAt: string;
  lastSyncAt: string | null;
  recipes: number;
}

interface LinksResponse { links: AppLink[]; pendingPairings: number }

interface Pairing {
  id: string;
  code: string;
  payload: string;
  url: string;
  expiresAt: string;
}

export function ReelcipeSyncPanel() {
  const [data, setData] = useState<LinksResponse | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [now, setNow] = useState(Date.now());
  // The phones that were already paired when this QR appeared: a new one means success.
  const knownLinks = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    try {
      setData(await api.get<LinksResponse>('/api/app-links'));
      setError('');
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Paired phones could not be read.');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // Only while a QR is on screen: a phone finishing the pairing should appear here.
  useEffect(() => {
    if (!pairing) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    const poll = window.setInterval(() => {
      void load().then(() => setPairing((current) => current));
    }, 5000);
    return () => { window.clearInterval(tick); window.clearInterval(poll); };
  }, [pairing, load]);

  useEffect(() => {
    if (!pairing || !data) return;
    const connected = data.links.some((link) => !knownLinks.current.has(link.id));
    if (!connected) return;
    knownLinks.current = new Set(data.links.map((link) => link.id));
    setPairing(null);
    setStatus('Dishweaver is connected. New and edited recipes will arrive here automatically.');
  }, [data, pairing]);

  const expiresIn = useMemo(() => {
    if (!pairing) return '';
    const seconds = Math.max(0, Math.round((Date.parse(pairing.expiresAt) - now) / 1000));
    if (seconds === 0) return 'That QR code has expired. Show a new one.';
    const minutes = Math.floor(seconds / 60);
    return `Valid for ${minutes}:${String(seconds % 60).padStart(2, '0')} more.`;
  }, [pairing, now]);

  async function startPairing() {
    setBusy(true); setError(''); setStatus('');
    try {
      knownLinks.current = new Set((data?.links ?? []).map((link) => link.id));
      setPairing(await api.post<Pairing>('/api/app-links/reelcipe/pair'));
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'A pairing code could not be created.');
    } finally { setBusy(false); }
  }

  async function revoke(link: AppLink) {
    setBusy(true); setError(''); setStatus('');
    try {
      await api.del(`/api/app-links/${encodeURIComponent(link.id)}`);
      setStatus(`${link.name} can no longer send recipes here.`);
      await load();
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'That phone could not be removed.');
    } finally { setBusy(false); }
  }

  return <Panel title="Dishweaver cookbook sync" subtitle="Recipes and the meal plan, shared with your phone" icon="download" accent="teal"
    action={<button className="btn btn--sm" disabled={busy} onClick={() => void load()}>Refresh</button>}>
    <div className="settings-form">
      <p className="field__hint">
        Pair once: show a QR code here, scan it in Dishweaver’s (formerly Reelcipe) Family Command Center screen, and its saved recipes
        will sync from then on. Dishweaver edits arrive as updates instead of duplicates, and a recipe you delete on
        the phone is kept here while a planned meal still uses it.
      </p>

      {!pairing ? <button className="btn" disabled={busy} onClick={() => void startPairing()}>
        {busy ? 'Preparing…' : data?.links.length ? 'Pair another phone' : 'Show pairing QR'}
      </button> : <div className="connection-share">
        <InvitationQr
          value={pairing.payload}
          label="Dishweaver pairing QR code"
          hint="In Dishweaver open Family Command Center and choose Scan pairing code, then point the camera here. This code is single use and short-lived."
        />
        <div className="stack gap-12">
          <p role="status"><strong>Or type this code in Dishweaver: {pairing.code}</strong></p>
          <p className="field__hint">Server address: {pairing.url}</p>
          <p className="field__hint" role="status">{expiresIn}</p>
          <p className="field__hint" role="status">Waiting for Dishweaver to finish pairing…</p>
          <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => setPairing(null)}>Cancel</button>
          </div>
        </div>
      </div>}

      {error ? <p role="alert">{error}</p> : null}
      {status ? <p role="status">{status}</p> : null}

      <div className="section-title">Paired phones</div>
      {!data ? <p role="status">Reading paired phones…</p>
        : data.links.length === 0 ? <p>No phone is paired yet. Dishweaver keeps working on its own until you pair it.</p>
          : <ul className="app-link-list">
            {data.links.map((link) => <li key={link.id} className="app-link">
              <div>
                <strong>{link.avatar} {link.name}</strong>
                <p className="field__hint">
                  Sends as {link.profileName} · {link.recipes} linked recipe{link.recipes === 1 ? '' : 's'} ·{' '}
                  {link.lastSyncAt ? `last sync ${timeAgo(link.lastSyncAt)}` : 'not synced yet'}
                </p>
              </div>
              <button className="btn btn--sm" disabled={busy} onClick={() => void revoke(link)}>Remove</button>
            </li>)}
          </ul>}
      <p className="field__hint">
        A removed phone keeps its own recipes; nothing is deleted from either side. Pair it again to resume.
      </p>
    </div>
  </Panel>;
}
