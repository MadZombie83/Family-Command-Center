import { useCallback, useEffect, useState } from 'react';
import type { ServerConnections } from '../../../shared/connections.js';
import { api } from '../lib/api.js';
import { copyText, shareLink } from '../lib/share.js';
import { InvitationQr } from './InvitationQr.js';
import { Panel } from './ui.js';
import { ScanQrButton } from './ScanQrButton.js';
import '../styles/connections.css';

export function ConnectionPanel() {
  const [data, setData] = useState<ServerConnections | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const load = useCallback(async () => {
    try { setData(await api.get<ServerConnections>('/api/connections')); setError(''); }
    catch (failure) { setError((failure as Error).message); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const choices = [
    ...(data?.publicUrl ? [{ url: data.publicUrl, title: 'Anywhere', hint: 'Home or away. Uses your public HTTPS address.', available: true }] : []),
    ...(data?.lanUrls ?? []).map((url) => ({ url, title: 'Home Wi-Fi', hint: 'On the same home network as this server.', available: !!data?.lanAvailable && !!data?.lanEnabled })),
  ];
  const current = choices.find((choice) => choice.url === selected && choice.available)
    ?? choices.find((choice) => choice.url === data?.currentOrigin && choice.available)
    ?? choices.find((choice) => choice.available);
  const connectUrl = current ? `${current.url}/connect` : null;
  async function action(run: () => Promise<string>) {
    try { setStatus(await run()); } catch (failure) { setStatus((failure as Error).message); }
  }
  return <Panel title="Connect another device" subtitle="Choose an address, then scan or share" icon="wifi" accent="blue"
    action={<button className="btn btn--sm" onClick={() => void load()}>Refresh addresses</button>}>
    <div className="connection-panel">
      <ScanQrButton label="Scan server, invitation or TV QR" />
      {error ? <p role="alert">{error}</p> : !data ? <p role="status">Finding server addresses…</p> : null}
      {data?.restartRequired ? <p className="banner">Restart FCC to apply the home-network access change.</p> : null}
      {data?.lanPinnedByEnv && !data.lanAvailable && choices.length ? <p className="banner">FCC_HOST keeps this server on this computer. Change or remove it to use home Wi-Fi.</p> : null}
      <div className="connection-choices" role="group" aria-label="Server connection address">
        {choices.map((choice) => <button key={choice.url} className={`connection-choice ${current?.url === choice.url ? 'connection-choice--selected' : ''}`}
          aria-pressed={current?.url === choice.url} disabled={!choice.available} onClick={() => { setSelected(choice.url); setStatus(''); }}>
          <strong>{choice.title}</strong><span>{choice.url}</span><small>{choice.available ? choice.hint : data?.lanPinnedByEnv ? 'FCC_HOST keeps this server on this computer.' : data?.lanEnabled ? 'Restart the server to enable this address.' : 'Home-network access is turned off.'}</small>
        </button>)}
      </div>
      {!choices.length && data ? <p>{data.lanPinnedByEnv ? 'FCC_HOST keeps this server on this computer, so there is no home-network address. Change or remove it to use home Wi-Fi.' : 'No connection address is available yet. Enable home-network access or configure public HTTPS in Server setup.'}</p> : null}
      {connectUrl && current ? <div className="connection-share">
        <InvitationQr value={connectUrl} label="Server connection QR code" hint="Scan with a phone’s camera. Choose Open in FCC app or Continue in browser. This QR chooses the server; sign-in is separate." />
        <div className="stack gap-12">
          <label className="field"><span className="field__label">Server address</span><input className="input" readOnly value={current.url} onFocus={(event) => event.target.select()} /></label>
          <div className="row gap-8" style={{ flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => void action(async () => { await copyText(current.url); return 'Server address copied.'; })}>Copy address</button>
            <button className="btn" onClick={() => void action(async () => { const result = await shareLink('Connect to FCC', connectUrl); return result === 'copied' ? 'Connection link copied.' : result === 'shared' ? 'Connection link shared.' : ''; })}>Share connection</button>
          </div>
          <p className="field__hint">TV: enter this address once, then scan the TV’s QR with a signed-in parent’s phone and tap Approve TV. Apps remember the address you choose.</p>
          {current.title === 'Home Wi-Fi' ? <p className="field__hint">If another device cannot reach this address, check that it uses the same home network and Windows Firewall allows FCC on private networks.</p> : null}
        </div>
      </div> : null}
      {status ? <p role="status">{status}</p> : null}
    </div>
  </Panel>;
}
