import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FrameDeviceSettings } from '../../../shared/frame.js';
import { api } from '../lib/api.js';
import { useApp } from '../lib/store.js';
import { ACTIVITY_EVENTS } from '../lib/idle.js';
import { frameDeviceKey, frameScreenQuery } from '../lib/frame-device.js';
import { FamilyFrameView } from './FamilyFrame.js';
import { StudioKioskPage } from './KioskStudio.js';

/**
 * The kiosk.
 *
 * Kiosk Studio is the only kiosk setup: it owns the pages, the layouts and what
 * each screen opens to. The kiosk itself only shows the result. Family Frame
 * can be one of the Studio pages and also has its own tile, so one press shows
 * the family photos.
 *
 * This television's saved settings can open the photos at startup or after a
 * quiet spell. Both are off until someone turns them on for this screen.
 */
export function KioskPage({ onExit, onExitTv, locked = false }: { onExit: () => void; onExitTv: () => void; locked?: boolean }) {
  const deviceKey = useMemo(() => frameDeviceKey(), []);
  // A person signed in on the TV keeps the Kiosk Studio pages: the photo
  // startup and idle takeover belong to the family display, which has nobody
  // signed in. The Photos shortcut still works for them.
  const { bootstrap } = useApp();
  const signedIn = Boolean(bootstrap?.tvViewerMode);
  const [device, setDevice] = useState<FrameDeviceSettings | null>(null);
  // On a TV the paired session decides whether this screen is interactive.
  // A web kiosk keeps the setting saved for its screen key.
  const interactionMode = bootstrap?.device === 'tv'
    ? bootstrap.tvInteractionMode
    : device?.interactionMode;
  const [frame, setFrame] = useState<'manual' | 'idle' | null>(null);
  const started = useRef(false);
  const lastInput = useRef(Date.now());

  useEffect(() => {
    let alive = true;
    api
      .get<FrameDeviceSettings>(`/api/frame/device?${frameScreenQuery(deviceKey)}`)
      .then((value) => {
        if (alive) setDevice(value);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [deviceKey]);

  // Startup: only this TV's own setting opens the photos. Off by default.
  useEffect(() => {
    if (!device || started.current || signedIn) return;
    started.current = true;
    if (device.startOnPhotos && device.albumId) setFrame('manual');
  }, [device, signedIn]);

  // Idle: after the chosen quiet spell, the photos take over. Off by default.
  useEffect(() => {
    const minutes = device?.idleMinutes ?? 0;
    if (signedIn || !device?.albumId || minutes <= 0) return;
    lastInput.current = Date.now();
    const active = () => {
      lastInput.current = Date.now();
    };
    for (const event of ACTIVITY_EVENTS) window.addEventListener(event, active, true);
    const timer = window.setInterval(() => {
      if (frame) return;
      if (Date.now() - lastInput.current >= minutes * 60_000) setFrame('idle');
    }, 5_000);
    return () => {
      for (const event of ACTIVITY_EVENTS) window.removeEventListener(event, active, true);
      window.clearInterval(timer);
    };
  }, [device, frame, signedIn]);

  const closeFrame = useCallback(() => {
    lastInput.current = Date.now();
    setFrame(null);
  }, []);

  // Back closes the photos and stays in the kiosk underneath.
  useEffect(() => {
    if (!frame) return;
    const back = (event: Event) => {
      event.stopImmediatePropagation();
      closeFrame();
    };
    window.addEventListener('fcc:tv-back', back, true);
    return () => window.removeEventListener('fcc:tv-back', back, true);
  }, [closeFrame, frame]);

  return (
    <>
      <StudioKioskPage
        onExit={onExit}
        onExitTv={onExitTv}
        locked={locked}
        onOpenFrame={() => setFrame('manual')}
        frameOpen={frame !== null}
        deviceInteractionMode={interactionMode}
      />
      {frame ? (
        <FamilyFrameView
          deviceKey={deviceKey}
          albumId={device?.albumId ?? null}
          slideshowSeconds={device?.slideshowSeconds}
          anyKeyExits={frame === 'idle'}
          onExit={closeFrame}
        />
      ) : null}
    </>
  );
}
