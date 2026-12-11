import { useEffect, useRef, useState } from 'react';
import type { TvViewer } from '../../../shared/tv-profiles.js';
import { Avatar, BrandMark, Modal } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import { api } from '../lib/api.js';
import { clearCaches } from '../lib/offline.js';
import { hasNativeTvConnectionSettings, openNativeTvConnectionSettings, isTvModeLocked, requestExitTvApp } from '../lib/tv-mode.js';
import { useApp, useResource } from '../lib/store.js';
import { useBranding } from '../lib/branding.js';
import '../styles/tv-profiles.css';

export function TvProfilePicker({ onSelected, onCancel }: { onSelected: () => void; onCancel?: () => void }) {
  const { household, refresh } = useApp();
  const { branding } = useBranding();
  const [ready,setReady]=useState(false);
  const [lockAttempt,setLockAttempt]=useState(0);
  const [preferred,setPreferred]=useState<string|null>(null);
  const locking=useRef<Promise<{previousId:string|null}>|null>(null);
  useEffect(()=>{let current=true;locking.current??=api.post('/api/tv/lock',{});void locking.current.then(async result=>{if(!current)return;await refresh();if(current){setPreferred(result.previousId);setReady(true);}}).catch(failure=>{if(current)setMessage(failure.message);});return()=>{current=false;};},[lockAttempt]);
  const { data, error, refresh: reload } = useResource<{ profiles: TvViewer[]; householdApprover:string; selectedId: string | null }>(ready?'/api/tv/profiles':null);
  const [target, setTarget] = useState<TvViewer | 'household' | null>(null);
  const [secret, setSecret] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [showKeyboard, setShowKeyboard] = useState(false);
  // The remote's number keys type straight into the PIN. No text field is
  // focused, so the TV never opens its on-screen keyboard and nobody reading
  // the screen sees which digits were pressed.
  useEffect(() => {
    setShowKeyboard(false);
  }, [target]);
  // This is the television's entry screen, so the first control a remote meets
  // must be a profile — not the Exit button in the footer, which is all that is
  // focusable until the profile fetch finishes. Move focus onto the chosen tile
  // when it arrives, unless a dialog is open or the remote is already in the
  // grid.
  useEffect(() => {
    if (!data || target) return;
    if (document.querySelector('.modal-backdrop')) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && active.closest('.tv-viewers__grid')) return;
    const tile = document.querySelector<HTMLElement>(`[data-focus-key="viewer-${preferred ?? data.selectedId ?? ''}"]`)
      ?? document.querySelector<HTMLElement>('.tv-viewers__grid [data-focusable]');
    tile?.focus();
  }, [data, preferred, target]);
  useEffect(() => {
    if (target === null) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const digit = /^[0-9]$/.test(event.key)
        ? event.key
        : event.keyCode >= 48 && event.keyCode <= 57
          ? String(event.keyCode - 48)
          : event.keyCode >= 96 && event.keyCode <= 105
            ? String(event.keyCode - 96)
            : '';
      if (digit) {
        event.preventDefault();
        setSecret((old) => (old + digit).slice(0, 200));
        return;
      }
      if (event.key === 'Backspace') {
        event.preventDefault();
        setSecret((old) => old.slice(0, -1));
        return;
      }
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        setTarget(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [target, busy]);
  async function choose(profile: TvViewer | 'household', credential = '') {
    if (busy) return;
    if ((profile === 'household' || profile.needsSecret) && !credential) { setTarget(profile); setSecret(''); setMessage(''); return; }
    setBusy(true); setMessage('');
    try {
      await api.post('/api/tv/profile', { profileId: profile === 'household' ? null : profile.id, ...(credential ? { secret: credential } : {}) });
      clearCaches(); await refresh(); onSelected();
    } catch (failure) { setMessage((failure as Error).message); }
    finally { setBusy(false); }
  }
  return <main className="tv-viewers" data-tv-screen="profiles">
    <header className="tv-viewers__header"><BrandMark branding={branding} size={56} /><div><p>{household?.name}</p><h1>Who’s here?</h1></div></header>
    <p className="tv-viewers__intro">Choose your profile for your chores, rewards and what’s coming up.</p>
    <div className="tv-viewers__grid" role="group" aria-label="TV profiles">
      {data?.profiles.map((profile) => <button key={profile.id} className="tv-viewer" disabled={busy} onClick={() => void choose(profile)}
        data-focusable data-focus-key={`viewer-${profile.id}`} data-focus-default={profile.id === (preferred??data.selectedId) || undefined}>
        <Avatar name={profile.displayName} avatar={profile.avatar} color={profile.color} size="xl" />
        <strong>{profile.displayName}</strong><span>{profile.needsSecret ? 'Adult · PIN or password' : 'My day'}</span>
      </button>)}
      <button className="tv-viewer tv-viewer--household" onClick={() => void choose('household')} disabled={busy || !data} data-focusable data-focus-key="viewer-household">
        <Icon name="home" size={68} /><strong>Family display</strong><span>Adult sign-in</span>
      </button>
    </div>
    {error ? <div role="alert"><p>{error.message}</p><button className="btn" onClick={() => void reload()} data-focusable>Try again</button></div> : null}
    {message && !target ? <div role="alert"><p className="auth-error">{message}</p>{!ready?<button className="btn" data-focusable onClick={()=>{locking.current=null;setMessage('');setLockAttempt(value=>value+1);}}>Try again</button>:null}</div> : null}
    {!ready ? <p role="status">Preparing TV profiles…</p> : busy ? <p role="status">Opening your profile…</p> : null}
    <footer className="tv-viewers__footer"><span>Arrow keys move · OK selects</span>{onCancel ? <button className="btn" onClick={onCancel} data-focusable>Return to display</button> : null}
      {hasNativeTvConnectionSettings() ? <button className="btn" onClick={openNativeTvConnectionSettings} data-focusable>Connection settings</button> : null}
      {isTvModeLocked() ? <button className="btn" onClick={requestExitTvApp} data-focusable aria-label="Exit and close the TV app"><Icon name="logout" size={20} /> Exit app</button> : null}
    </footer>
    <Modal open={target !== null} title={target === 'household' ? `Family display · ${data?.householdApprover??'Approving parent'}` : `Sign in · ${target?.displayName ?? ''}`} onClose={() => { if (!busy) setTarget(null); }}>
      <form className="stack gap-12" onSubmit={(event) => { event.preventDefault(); if (target) void choose(target, secret); }}>
        <p className="field__label" style={{ margin: 0 }}>PIN or password</p>
        <div className="tv-viewer-pin__display" role="status" aria-live="polite" aria-label={secret ? `${secret.length} characters entered` : 'No PIN entered yet'}>
          {secret
            ? Array.from({ length: secret.length }, (_, index) => <span key={index} className="tv-viewer-pin__dot" aria-hidden="true" />)
            : <span className="tv-viewer-pin__empty">Enter your PIN with the remote’s number keys, or use the keypad below.</span>}
        </div>
        {showKeyboard ? <label className="field"><span className="field__label">Type your PIN or password</span><input className="input" type="password" autoComplete="off" maxLength={200} autoFocus value={secret} onChange={(event) => setSecret(event.target.value)} /></label> : null}
        <div className="tv-viewer-pin" role="group" aria-label="PIN keypad">
          {['1','2','3','4','5','6','7','8','9','Clear','0','⌫'].map((digit) => <button key={digit} className="btn" type="button" data-focusable disabled={busy}
            aria-label={digit === '⌫' ? 'Delete last digit' : digit} onClick={() => setSecret((old) => digit === 'Clear' ? '' : digit === '⌫' ? old.slice(0,-1) : (old + digit).slice(0,200))}>{digit}</button>)}
        </div>
        <button className="btn" type="button" data-focusable onClick={() => setShowKeyboard((value) => !value)}>{showKeyboard ? 'Hide the on-screen keyboard' : 'Use the TV keyboard for a password'}</button>
        {message ? <p className="auth-error" role="alert">{message}</p> : null}
        <button className="btn btn--primary" disabled={busy || !secret} type="submit" data-focusable>Continue</button>
      </form>
    </Modal>
  </main>;
}

