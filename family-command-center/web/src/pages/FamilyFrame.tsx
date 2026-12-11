import { useCallback, useEffect, useRef, useState } from 'react';
import type { FrameSlide, FrameSlideshow } from '../../../shared/frame.js';
import { FRAME_DEFAULT_SLIDESHOW_SECONDS } from '../../../shared/frame.js';
import { useResource } from '../lib/store.js';
import { setFrameOverlayOpen } from '../lib/frame-overlay.js';
import { Icon } from '../components/Icon.js';

const BACK_KEYS = new Set(['Escape', 'GoBack', 'Backspace', 'BrowserBack']);
// Tizen reports Back as keyCode 10009 even when key names are unusual.
const BACK_CODES = new Set([10009, 8, 461]);

function slideshowPath(deviceKey: string, albumId?: string | null): string {
  const query = new URLSearchParams({ key: deviceKey });
  if (albumId) query.set('album', albumId);
  return `/api/frame/slideshow?${query.toString()}`;
}

/**
 * The Family Frame slideshow.
 *
 * One photo fills the screen and the next one is fetched ahead of time, so a
 * slow server never shows a gap. A failed refresh keeps the pictures that are
 * already on the screen; a successful refresh replaces the list, which is how a
 * removed photo stops showing as soon as the TV is back in touch.
 */
export function FamilyFrameView({
  deviceKey,
  albumId,
  onExit,
  slideshowSeconds = FRAME_DEFAULT_SLIDESHOW_SECONDS,
  anyKeyExits = false,
}: {
  deviceKey: string;
  albumId?: string | null;
  onExit: () => void;
  slideshowSeconds?: number;
  /** Idle mode: any remote button returns to the kiosk, not just Back. */
  anyKeyExits?: boolean;
}) {
  const path = slideshowPath(deviceKey, albumId);
  const { data } = useResource<FrameSlideshow>(path, [path], {
    scopes: ['frame'],
    pollMs: 15_000,
  });
  const photos: FrameSlide[] = data?.photos ?? [];
  const album = data?.album ?? null;
  const [photoId, setPhotoId] = useState<string | null>(null);

  // Follow the first photo when the list arrives or changes.
  useEffect(() => {
    if (!photos.length) {
      setPhotoId(null);
      return;
    }
    setPhotoId((current) => (current && photos.some((photo) => photo.id === current) ? current : photos[0]!.id));
  }, [photos]);

  const index = Math.max(0, photos.findIndex((photo) => photo.id === photoId));
  const current = photos[index] ?? null;

  const go = useCallback(
    (step: number) => {
      if (photos.length < 2) return;
      const next = (index + step + photos.length) % photos.length;
      setPhotoId(photos[next]!.id);
    },
    [index, photos],
  );

  // Show the next photo before it is needed.
  useEffect(() => {
    const next = photos[(index + 1) % Math.max(1, photos.length)];
    if (!next) return;
    const image = new Image();
    image.src = next.fileUrl;
  }, [index, photos]);

  useEffect(() => {
    if (photos.length < 2) return;
    const timer = window.setInterval(() => go(1), Math.max(5, slideshowSeconds) * 1000);
    return () => window.clearInterval(timer);
  }, [go, photos.length, slideshowSeconds]);

  // Remote control: Back leaves the slideshow, left/right and the channel keys
  // change the photo. The handler runs in the capture phase so the TV shell
  // does not treat Back as "leave the kiosk".
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const back = BACK_KEYS.has(event.key) || BACK_CODES.has(event.keyCode);
      if (back || anyKeyExits) {
        event.preventDefault();
        event.stopPropagation();
        onExit();
        return;
      }
      if (event.key === 'ArrowLeft' || event.key === 'PageUp' || event.keyCode === 427) {
        event.preventDefault();
        event.stopPropagation();
        go(-1);
        return;
      }
      if (
        event.key === 'ArrowRight' ||
        event.key === 'PageDown' ||
        event.key === ' ' ||
        event.key === 'Enter' ||
        event.keyCode === 428
      ) {
        event.preventDefault();
        event.stopPropagation();
        go(1);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [anyKeyExits, go, onExit]);

  // The TV shell turns its Back button into this event; keep it from closing
  // the kiosk underneath the photos.
  useEffect(() => {
    // The TV shell checks this flag before its own Back handling.
    setFrameOverlayOpen(true);
    const onShellBack = (event: Event) => {
      event.stopImmediatePropagation();
      onExit();
    };
    window.addEventListener('fcc:tv-back', onShellBack, true);
    return () => {
      setFrameOverlayOpen(false);
      window.removeEventListener('fcc:tv-back', onShellBack, true);
    };
  }, [onExit]);

  const empty = !album
    ? { icon: 'image' as const, title: 'No album for this TV yet', hint: 'A household manager can choose one in Settings → Family Frame.' }
    : { icon: 'camera' as const, title: 'No photos yet', hint: 'Photos the family adds appear here on their own.' };

  return (
    <div
      className="frame-view"
      role="dialog"
      aria-label="Family photos"
      aria-live="polite"
      tabIndex={0}
      data-focusable
      onPointerDown={() => {
        if (anyKeyExits) onExit();
      }}
      autoFocus
    >
      <div className="frame-stage">
        {current ? (
          <img
            key={current.id}
            className="frame-photo"
            src={current.fileUrl}
            alt=""
            draggable={false}
          />
        ) : (
          <div className="frame-empty">
            <Icon name={empty.icon} size={64} />
            <strong>{empty.title}</strong>
            <span>{empty.hint}</span>
          </div>
        )}
      </div>

      <footer className="frame-bar">
        <div className="frame-caption">
          <strong>{album?.name ?? 'Family photos'}</strong>
          {current?.guestName ? <span>Sent by {current.guestName}</span> : null}
        </div>
        {photos.length > 1 ? (
          <div className="frame-dots" aria-hidden="true">
            {photos.map((photo) => (
              <span key={photo.id} className={photo.id === current?.id ? 'is-active' : ''} />
            ))}
          </div>
        ) : null}
        <div className="frame-position">
          {current ? `${index + 1} / ${photos.length}` : 'Press Back to return'}
        </div>
      </footer>
    </div>
  );
}
