import { useCallback, useEffect, useState } from 'react';
import { FRAME_DEFAULT_SLIDESHOW_SECONDS, FRAME_MAX_SCREEN_NAME, type FrameAlbum, type FrameDeviceSettings } from '../../../shared/frame.js';
import { api, ApiError } from '../lib/api.js';
import { frameDeviceKey, frameScreenQuery, frameScreenName, rememberFrameScreenName } from '../lib/frame-device.js';
import { Icon } from '../components/Icon.js';
import { Toggle } from '../components/ui.js';

/**
 * Family Frame setup for the screen it is shown on.
 *
 * A television keeps its editing lock on by default, and that lock is right:
 * household administration belongs on a phone. Choosing which album this TV
 * shows, and whether it opens in photos at startup, only changes this screen,
 * so it is allowed here without turning the lock off.
 */
export function FrameScreenSetup({ screenKey = frameDeviceKey() }: { screenKey?: string }) {
  const [albums, setAlbums] = useState<FrameAlbum[]>([]);
  const [device, setDevice] = useState<FrameDeviceSettings | null>(null);
  const [nameDraft, setNameDraft] = useState(frameScreenName());
  const [albumName, setAlbumName] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  const load = useCallback(async () => {
    try {
      const [albumList, settings] = await Promise.all([
        api.get<{ albums: FrameAlbum[] }>('/api/frame/albums'),
        api.get<FrameDeviceSettings>(`/api/frame/device?${frameScreenQuery(screenKey)}`),
      ]);
      setAlbums(albumList.albums);
      setDevice(settings);
      if (settings.name) setNameDraft(settings.name);
    } catch (err) {
      setStatus(err instanceof ApiError ? err.message : 'Family Frame could not be loaded.');
    }
  }, [screenKey]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (patch: Partial<FrameDeviceSettings>) => {
    if (!device) return;
    const next = { ...device, ...patch };
    setDevice(next);
    try {
      const saved = await api.put<FrameDeviceSettings>('/api/frame/device', {
        key: device.key,
        name: next.name,
        albumId: next.albumId,
        startOnPhotos: next.startOnPhotos,
        idleMinutes: next.idleMinutes,
        slideshowSeconds: next.slideshowSeconds,
        interactionMode: next.interactionMode,
        pinInput: next.pinInput,
      });
      setDevice(saved);
      setStatus('Saved');
    } catch (err) {
      setStatus(err instanceof ApiError ? err.message : 'That setting could not be saved.');
      await load();
    }
  };

  const saveName = async () => {
    if (!device) return;
    const name = nameDraft.trim().slice(0, FRAME_MAX_SCREEN_NAME);
    rememberFrameScreenName(name);
    await save({ name });
  };

  /** The first album may be made here, on the TV, while the lock is on. */
  const createAlbum = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const created = await api.post<FrameAlbum>('/api/frame/albums', { name: albumName.trim() || 'Family photos' });
      setAlbums([created]);
      setAlbumName('');
      await save({ albumId: created.id });
    } catch (err) {
      setStatus(err instanceof ApiError ? err.message : 'That album could not be made.');
    } finally {
      setBusy(false);
    }
  };

  if (!device) {
    return (
      <p className="help" role="status">
        {status || 'Loading Family Frame…'}
      </p>
    );
  }

  if (!albums.length) {
    return (
      <div className="frame-screen-setup">
        <div className="frame-settings-empty">
          <Icon name="image" size={24} />
          <div>
            <strong>No photo album yet</strong>
            <p className="help">
              Make the album here. Then add photos from a phone or with an upload link, and this TV can open in photos
              by itself.
            </p>
          </div>
        </div>
        <label className="frame-album-pick">
          <span className="setting-row__title">Album name</span>
          <input
            className="input"
            value={albumName}
            maxLength={60}
            placeholder="Family photos"
            onChange={(event) => setAlbumName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void createAlbum();
            }}
            aria-label="New album name"
            data-focusable
          />
        </label>
        <div className="row gap-8">
          <button className="btn btn--sm btn--primary" disabled={busy} onClick={() => void createAlbum()} data-focusable>
            <Icon name="plus" size={14} /> Create album
          </button>
        </div>
        <p className="help" role="status">{status}</p>
      </div>
    );
  }

  return (
    <div className="frame-screen-setup">
      <label className="frame-album-pick">
        <span className="setting-row__title">Album on this TV</span>
        <select
          className="input"
          value={device.albumId ?? ''}
          onChange={(event) => void save({ albumId: event.target.value || null })}
          aria-label="Album shown on this TV"
          data-focusable
        >
          <option value="">No album</option>
          {albums.map((album) => (
            <option key={album.id} value={album.id}>{album.name}</option>
          ))}
        </select>
      </label>

      <div className="frame-check">
        <Toggle
          checked={device.startOnPhotos}
          onChange={(next) => {
            if (next && !device.albumId) {
              setStatus('Choose an album first.');
              return;
            }
            void save({ startOnPhotos: next });
          }}
          label="Open Family Frame when FCC starts on this TV"
        />
        <span>
          <strong>Open Family Frame when FCC starts</strong>
          <small>Off by default. This TV keeps its own setting, so another TV can still start on the calendar.</small>
        </span>
      </div>

      <div className="frame-tv-options">
        <label className="frame-number">
          <span>Show after idle</span>
          <input
            className="input"
            type="number"
            min={0}
            max={240}
            step={1}
            value={device.idleMinutes}
            onChange={(event) => void save({ idleMinutes: Number(event.target.value) || 0 })}
            aria-label="Minutes without input before Family Frame opens"
          />
          <small>minutes. 0 keeps it off.</small>
        </label>
        <label className="frame-number">
          <span>Seconds per photo</span>
          <input
            className="input"
            type="number"
            min={5}
            max={120}
            step={1}
            value={device.slideshowSeconds ?? FRAME_DEFAULT_SLIDESHOW_SECONDS}
            onChange={(event) => void save({ slideshowSeconds: Number(event.target.value) || FRAME_DEFAULT_SLIDESHOW_SECONDS })}
            aria-label="Seconds per photo"
          />
        </label>
      </div>

      <label className="frame-album-pick">
        <span className="setting-row__title">Name this TV</span>
        <input
          className="input"
          value={nameDraft}
          maxLength={FRAME_MAX_SCREEN_NAME}
          placeholder={device.name || 'Living room TV'}
          onChange={(event) => setNameDraft(event.target.value)}
          onBlur={() => void saveName()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') void saveName();
          }}
          aria-label="Name this TV"
        />
        <small className="help">The name other family members see when they choose which TV starts in photos.</small>
      </label>

      <div className="frame-tv-options">
        <label className="frame-album-pick">
          <span className="setting-row__title">Remote interaction</span>
          <select
            className="input"
            value={device.interactionMode}
            onChange={(event) => void save({ interactionMode: event.target.value as FrameDeviceSettings['interactionMode'] })}
            aria-label="How people use this TV"
            data-focusable
          >
            <option value="display">Display only</option>
            <option value="remote">Interactive remote</option>
            <option value="touch">Interactive touch</option>
          </select>
          <small className="help">Display only is a passive kiosk. Remote and touch allow chores and groceries; reload this screen after changing it.</small>
        </label>
        <label className="frame-album-pick">
          <span className="setting-row__title">PIN entry</span>
          <select
            className="input"
            value={device.pinInput}
            onChange={(event) => void save({ pinInput: event.target.value as FrameDeviceSettings['pinInput'] })}
            aria-label="How the PIN is entered on this TV"
            data-focusable
          >
            <option value="physical">Physical number keys (hide keypad)</option>
            <option value="keypad">On-screen keypad</option>
            <option value="hybrid">Both</option>
          </select>
          <small className="help">Physical keys never move or highlight the keypad.</small>
        </label>
      </div>

      <p className="help" role="status">{status}</p>
    </div>
  );
}
