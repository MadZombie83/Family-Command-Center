import { useEffect, useState } from 'react';
import type { FrameDeviceSettings } from '../../../shared/frame.js';
import { api, ApiError } from '../lib/api.js';
import { frameDeviceKey, frameScreenName } from '../lib/frame-device.js';
import { useApp } from '../lib/store.js';
import { Icon } from './Icon.js';
import { Toggle } from './ui.js';

/**
 * This tablet or computer's kiosk lock.
 *
 * Off, the device keeps the normal dashboard and Settings. On, the server
 * remembers that it is locked into Kiosk Studio, the app forces the kiosk view,
 * hides Exit and counts the device as a TV screen. A parent unlocks it from
 * another device under Settings → Family Frame → TV screens.
 */
export function KioskDeviceLock() {
  const { bootstrap, notify, refresh } = useApp();
  const [screenKey] = useState(frameDeviceKey);
  const [device, setDevice] = useState<FrameDeviceSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const visible = bootstrap?.device !== 'tv';

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    setError('');
    void api.get<FrameDeviceSettings>(`/api/frame/device?key=${encodeURIComponent(screenKey)}`)
      .then((value) => {
        if (alive) setDevice(value);
      })
      .catch((err) => {
        if (alive) setError(err instanceof ApiError ? err.message : 'This device could not be loaded.');
      });
    return () => {
      alive = false;
    };
  }, [visible, screenKey]);

  const setLock = async (locked: boolean) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const current = device;
      const saved = await api.put<FrameDeviceSettings>('/api/frame/device', {
        key: screenKey,
        name: current?.name || frameScreenName() || undefined,
        albumId: current?.albumId ?? null,
        startOnPhotos: current?.startOnPhotos ?? false,
        idleMinutes: current?.idleMinutes ?? 0,
        slideshowSeconds: current?.slideshowSeconds ?? 12,
        interactionMode: current?.interactionMode ?? 'display',
        pinInput: current?.pinInput ?? 'hybrid',
        kioskLocked: locked,
      });
      setDevice(saved);
      if (locked) window.history.replaceState(window.history.state, '', '/');
      // Bootstrap carries kioskLocked, so the app switches to Kiosk Studio now
      // (or returns to the dashboard when another device unlocks it later).
      await refresh();
      notify(
        locked ? 'This device is locked into Kiosk Studio' : 'This device now shows the dashboard and Settings',
        'success',
      );
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'That device setting could not be saved.';
      setError(message);
      notify(message, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!visible) return null;

  return (
    <>
      {device ? (
        <div className="setting-row studio-device-lock">
          <div className="setting-row__text">
            <div className="setting-row__title">Use this device as a kiosk</div>
            <div className="setting-row__desc">
              {device.kioskLocked
                ? 'This device is locked into Kiosk Studio and counts as a TV screen.'
                : 'Off: this device shows the dashboard and Settings like a tablet or computer. On: it opens Kiosk Studio, hides the dashboard, Settings and Exit, counts as a TV screen, and stays locked until a parent unlocks it from another device in Settings → Family Frame → TV screens.'}
            </div>
          </div>
          <div className="setting-row__control">
            <Toggle
              checked={device.kioskLocked}
              onChange={(next) => void setLock(next)}
              label="Lock this device into Kiosk Studio"
            />
          </div>
        </div>
      ) : null}
      {error ? (
        <div className="banner banner--error" role="alert">
          <Icon name="alert" size={15} /> <span>{error}</span>
        </div>
      ) : null}
    </>
  );
}
