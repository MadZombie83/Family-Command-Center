import { useCallback, useEffect, useId, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react';
import {
  FRAME_DEFAULT_SLIDESHOW_SECONDS,
  FRAME_DEVICE_KEY,
  FRAME_DEVICE_NAME_KEY,
  FRAME_MAX_BYTES,
  FRAME_MAX_SCREEN_NAME,
  type FrameAlbum,
  type FrameDeviceSettings,
  type FrameInvite,
  type FramePhoto,
  type FrameScreen,
  type FrameStorageSettings,
} from '../../../shared/frame.js';
import { api, ApiError } from '../lib/api.js';
import { FrameUploadError, formatFrameBytes, uploadFramePhoto } from '../lib/frame-upload.js';
import { frameDeviceKey } from '../lib/frame-device.js';
import { timeAgo } from '../lib/format.js';
import { confirmTvDelete, tvScreenDeletePath } from '../lib/tv-delete.js';
import { useApp } from '../lib/store.js';
import { Icon } from './Icon.js';
import { Toggle } from './ui.js';

/**
 * Family Frame settings.
 *
 * The split is deliberate:
 *
 *   Everyone (general user): choose the album for this screen, add photos from
 *   this phone, remove a photo, create or revoke an upload link for a relative.
 *   These are the day-to-day actions and they need no explanation.
 *
 *   Advanced (power user): require approval before a photo appears, start this
 *   TV in photos, take over after an idle period, set seconds per photo, see who
 *   uploaded what, and delete a whole album. These change how the household
 *   works rather than what is in the album, so they sit behind one switch.
 */

const ADVANCED_KEY = 'fcc.frame.advanced';

function megabytes(bytes: number): string {
  return formatFrameBytes(bytes);
}

function megabytesInput(bytes: number): string {
  return String(Math.round((bytes / (1024 * 1024)) * 10) / 10);
}

interface UploadState {
  id: number;
  name: string;
  state: 'preparing' | 'uploading' | 'done' | 'duplicate' | 'failed';
  progress: number;
  error?: string;
  file?: File;
}

export function FamilyFrameSettings() {
  const { notify } = useApp();
  const titleId = useId();
  const [key] = useState(frameDeviceKey);
  const [albums, setAlbums] = useState<FrameAlbum[]>([]);
  const [albumId, setAlbumId] = useState('');
  const [photos, setPhotos] = useState<FramePhoto[]>([]);
  const [invites, setInvites] = useState<FrameInvite[]>([]);
  const [device, setDevice] = useState<FrameDeviceSettings | null>(null);
  const [screens, setScreens] = useState<FrameScreen[]>([]);
  const [advanced, setAdvanced] = useState(() => {
    try {
      return window.localStorage.getItem(ADVANCED_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [newAlbum, setNewAlbum] = useState('');
  const [showNewAlbum, setShowNewAlbum] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [unlockingKey, setUnlockingKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [uploads, setUploads] = useState<UploadState[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [storage, setStorage] = useState<FrameStorageSettings | null>(null);
  const [maxPhotoMb, setMaxPhotoMb] = useState('12');
  const [maxTotalMb, setMaxTotalMb] = useState('2048');
  const [copied, setCopied] = useState<string>('');
  const uploadSeq = useRef(1);
  const dragDepth = useRef(0);

  const album = useMemo(() => albums.find((entry) => entry.id === albumId) ?? null, [albums, albumId]);
  const pending = photos.filter((photo) => photo.status === 'pending');
  const approved = photos.filter((photo) => photo.status === 'approved');
  const activeInvites = invites.filter((invite) => !invite.revokedAt);

  const loadAlbum = useCallback(async (id: string) => {
    if (!id) {
      setPhotos([]);
      return;
    }
    try {
      const result = await api.get<{ album: FrameAlbum; photos: FramePhoto[] }>(`/api/frame/albums/${encodeURIComponent(id)}`);
      setPhotos(result.photos);
      setAlbums((current) => current.map((entry) => (entry.id === result.album.id ? result.album : entry)));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That album could not be opened.');
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const [albumList, inviteList, settings, screenList, storageView] = await Promise.all([
        api.get<{ albums: FrameAlbum[] }>('/api/frame/albums'),
        api.get<{ invites: FrameInvite[] }>('/api/frame/invites'),
        api.get<FrameDeviceSettings>(`/api/frame/device?key=${encodeURIComponent(key)}`),
        api.get<{ screens: FrameScreen[] }>('/api/frame/devices'),
        api.get<FrameStorageSettings>('/api/frame/storage').catch(() => null),
      ]);
      setAlbums(albumList.albums);
      setInvites(inviteList.invites);
      setDevice(settings);
      setScreens(screenList.screens);
      if (storageView) setStorage(storageView);
      const chosen = albumList.albums.some((entry) => entry.id === settings.albumId)
        ? (settings.albumId as string)
        : (albumList.albums[0]?.id ?? '');
      setAlbumId(chosen);
      await loadAlbum(chosen);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Family Frame could not be loaded.');
    }
  }, [key, loadAlbum]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!storage) return;
    setMaxPhotoMb(megabytesInput(storage.maxPhotoBytes));
    setMaxTotalMb(megabytesInput(storage.maxTotalBytes));
  }, [storage]);

  const toggleAdvanced = () => {
    const next = !advanced;
    setAdvanced(next);
    try {
      window.localStorage.setItem(ADVANCED_KEY, next ? '1' : '0');
    } catch {
      /* the switch still works for this visit */
    }
  };

  const selectAlbum = async (id: string) => {
    setAlbumId(id);
    setError('');
    if (device) await saveDevice({ ...device, albumId: id || null });
    await loadAlbum(id);
  };

  const saveDevice = async (next: FrameDeviceSettings) => {
    try {
      const saved = await api.put<FrameDeviceSettings>('/api/frame/device', next);
      setDevice(saved);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That screen setting could not be saved.', 'error');
    }
  };

  /** Change another TV's album or startup setting from this phone. */
  const saveScreen = async (screen: FrameScreen, patch: Partial<FrameScreen>) => {
    const next = { ...screen, ...patch };
    setScreens((current) => current.map((entry) => (entry.key === screen.key ? next : entry)));
    try {
      const saved = await api.put<FrameDeviceSettings>('/api/frame/device', {
        key: next.key,
        name: next.name,
        albumId: next.albumId,
        startOnPhotos: next.startOnPhotos,
        idleMinutes: next.idleMinutes,
        slideshowSeconds: next.slideshowSeconds,
        interactionMode: next.interactionMode,
        pinInput: next.pinInput,
      });
      setScreens((current) =>
        current.map((entry) =>
          entry.key === saved.key
            ? { ...entry, ...saved, albumName: albums.find((albumEntry) => albumEntry.id === saved.albumId)?.name ?? null }
            : entry,
        ),
      );
      if (saved.key === key) setDevice(saved);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That screen setting could not be saved.', 'error');
      await load();
    }
  };

  const removeDeletedScreen = (screenKey: string) => {
    setScreens((current) => current.filter((entry) => entry.key !== screenKey));
    if (screenKey !== key) return;
    // This browser was that screen. Forget its identity so an album change
    // cannot quietly put the deleted screen back with the old key.
    setDevice(null);
    try {
      window.localStorage.removeItem(FRAME_DEVICE_KEY);
      window.localStorage.removeItem(FRAME_DEVICE_NAME_KEY);
    } catch {
      /* the screen is still deleted on the server */
    }
  };

  /** Return a tablet kiosk to the normal dashboard and Settings. */
  const unlockScreen = async (screen: FrameScreen) => {
    if (!window.confirm(`Unlock ${screen.name || 'this screen'} from Kiosk Studio? It will show the normal dashboard and Settings instead of the kiosk.`)) return;
    setUnlockingKey(screen.key);
    try {
      const saved = await api.put<FrameDeviceSettings>('/api/frame/device', { key: screen.key, kioskLocked: false });
      setScreens((current) => current.filter((entry) => entry.key !== screen.key));
      if (screen.key === key) setDevice(saved);
      notify('Kiosk screen unlocked', 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That kiosk screen could not be unlocked.', 'error');
    } finally {
      setUnlockingKey(null);
    }
  };

  const deleteScreen = async (screen: FrameScreen) => {
    if (!confirmTvDelete(screen.name || 'this TV')) return;
    setDeletingKey(screen.key);
    try {
      await api.del(tvScreenDeletePath(screen.key));
      removeDeletedScreen(screen.key);
      notify('TV deleted', 'success');
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        removeDeletedScreen(screen.key);
        notify('TV deleted', 'success');
        return;
      }
      notify(err instanceof ApiError ? err.message : 'That TV could not be deleted.', 'error');
    } finally {
      setDeletingKey(null);
    }
  };

  const createAlbum = async () => {
    setBusy(true);
    setError('');
    try {
      const created = await api.post<FrameAlbum>('/api/frame/albums', { name: newAlbum.trim() || 'Family photos' });
      setAlbums((current) => [...current, created]);
      setNewAlbum('');
      setShowNewAlbum(false);
      await selectAlbum(created.id);
      notify('Album created', 'success');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That album could not be created.');
    } finally {
      setBusy(false);
    }
  };

  const updateUpload = (id: number, patch: Partial<UploadState>) => {
    setUploads((current) => current.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
  };

  const runUpload = async (file: File, id: number): Promise<'done' | 'duplicate' | 'failed'> => {
    if (!album) return 'failed';
    updateUpload(id, { state: 'preparing', progress: 0, error: undefined });
    try {
      const photo = await uploadFramePhoto<FramePhoto>({
        url: `/api/frame/albums/${encodeURIComponent(album.id)}/photos`,
        file,
        maxBytes: storage?.maxPhotoBytes ?? FRAME_MAX_BYTES,
        onProgress: (progress) => updateUpload(id, { state: 'uploading', progress }),
      });
      if (photo.duplicate) {
        updateUpload(id, { state: 'duplicate', progress: 100, error: 'Already in this album' });
        return 'duplicate';
      }
      updateUpload(id, { state: 'done', progress: 100, error: undefined });
      return 'done';
    } catch (err) {
      const message = err instanceof FrameUploadError ? err.message : 'The photo could not be added.';
      updateUpload(id, { state: 'failed', error: message });
      return 'failed';
    }
  };

  const uploadFiles = async (files: FileList | File[] | null) => {
    if (!album) return;
    const list = Array.from(files ?? []).filter((file): file is File => Boolean(file));
    if (!list.length) return;
    setError('');
    const entries: UploadState[] = list.map((file) => ({
      id: uploadSeq.current++,
      name: file.name,
      state: 'preparing',
      progress: 0,
      file,
    }));
    setUploads(entries);
    let added = 0;
    let duplicates = 0;
    let failed = 0;
    for (const entry of entries) {
      const result = await runUpload(entry.file!, entry.id);
      if (result === 'done') added += 1;
      else if (result === 'duplicate') duplicates += 1;
      else failed += 1;
    }
    await loadAlbum(album.id);
    if (added > 0) notify(`${added} photo${added === 1 ? '' : 's'} added`, 'success');
    if (duplicates > 0) notify(`${duplicates} photo${duplicates === 1 ? ' is' : 's are'} already in this album`, 'success');
    if (failed > 0) notify(`${failed} photo${failed === 1 ? '' : 's'} could not be added`, 'error');
  };

  const retryUpload = async (entry: UploadState) => {
    if (!entry.file || !album) return;
    const result = await runUpload(entry.file, entry.id);
    if (result === 'done' || result === 'duplicate') await loadAlbum(album.id);
    if (result === 'done') notify('Photo added', 'success');
    if (result === 'duplicate') notify('Already in this album', 'success');
  };

  const isFileDrag = (event: ReactDragEvent<HTMLDivElement>) =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files');

  const onDragEnter = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!album || !isFileDrag(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragOver(true);
  };

  const onDragOver = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!album || !isFileDrag(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  };

  const onDragLeave = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!album || !isFileDrag(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragOver(false);
  };

  const onDrop = (event: ReactDragEvent<HTMLDivElement>) => {
    if (!album || !isFileDrag(event)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragOver(false);
    void uploadFiles(event.dataTransfer?.files ?? null);
  };

  const saveStorageLimits = async () => {
    const photoMb = Number(maxPhotoMb);
    const totalMb = Number(maxTotalMb);
    if (!Number.isFinite(photoMb) || photoMb <= 0 || !Number.isFinite(totalMb) || totalMb <= 0) {
      notify('Enter storage limits greater than zero megabytes.', 'error');
      return;
    }
    try {
      const saved = await api.put<FrameStorageSettings>('/api/frame/storage', {
        maxPhotoBytes: Math.max(1, Math.round(photoMb * 1024 * 1024)),
        maxTotalBytes: Math.max(1, Math.round(totalMb * 1024 * 1024)),
      });
      setStorage(saved);
      notify('Photo storage limits saved', 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That storage limit could not be saved.', 'error');
    }
  };

  const removePhoto = async (photo: FramePhoto) => {
    setBusy(true);
    try {
      await api.del(`/api/frame/photos/${encodeURIComponent(photo.id)}`);
      setPhotos((current) => current.filter((entry) => entry.id !== photo.id));
      notify('Photo removed from the frame', 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That photo could not be removed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const approvePhoto = async (photo: FramePhoto) => {
    setBusy(true);
    try {
      const saved = await api.post<FramePhoto>(`/api/frame/photos/${encodeURIComponent(photo.id)}/approve`);
      setPhotos((current) => current.map((entry) => (entry.id === saved.id ? saved : entry)));
      notify('Photo approved for the TV', 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That photo could not be approved.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const setApproval = async (next: boolean) => {
    if (!album) return;
    try {
      const saved = await api.patch<FrameAlbum>(`/api/frame/albums/${encodeURIComponent(album.id)}`, { approvalRequired: next });
      setAlbums((current) => current.map((entry) => (entry.id === saved.id ? saved : entry)));
      notify(next ? 'New guest photos will wait for approval' : 'New guest photos appear right away', 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That setting could not be saved.', 'error');
    }
  };

  const createInvite = async () => {
    if (!album) return;
    setBusy(true);
    try {
      const invite = await api.post<FrameInvite>(`/api/frame/albums/${encodeURIComponent(album.id)}/invites`, {});
      setInvites((current) => [invite, ...current]);
      // Prefer the server's public HTTPS address; fall back to this origin.
      const url = invite.url ?? `${window.location.origin}/frame-upload/${invite.token}`;
      void navigator.clipboard?.writeText(url).then(() => setCopied(invite.id), () => undefined);
      notify('Upload link created', 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That upload link could not be created.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const revokeInvite = async (invite: FrameInvite) => {
    if (!window.confirm('Stop this link? The person it was sent to can no longer add photos.')) return;
    setBusy(true);
    try {
      await api.del(`/api/frame/invites/${encodeURIComponent(invite.id)}`);
      setInvites((current) => current.map((entry) => (entry.id === invite.id ? { ...entry, revokedAt: new Date().toISOString() } : entry)));
      notify('Upload link revoked', 'success');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That link could not be revoked.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const deleteAlbum = async () => {
    if (!album) return;
    if (!window.confirm(`Delete “${album.name}” and every photo in it? This cannot be undone.`)) return;
    setBusy(true);
    try {
      await api.del(`/api/frame/albums/${encodeURIComponent(album.id)}`);
      notify('Album deleted', 'success');
      setPhotos([]);
      setAlbumId('');
      await load();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'That album could not be deleted.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={`feed-block frame-settings${dragOver ? ' frame-settings--drop' : ''}`}
      role="group"
      aria-labelledby={titleId}
      aria-busy={busy}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div className="feed-block__head">
        <span className="connector__icon"><Icon name="image" size={15} /></span>
        <div style={{ minWidth: 0 }}>
          <h3 id={titleId} className="setting-row__title">Family Frame</h3>
          <div className="setting-row__desc">
            Photos live on this server and play on a television that runs FCC. Add photos here or send a relative an
            upload link; their phone does not need to be on your Wi-Fi. Location data is removed before any photo is stored.
          </div>
        </div>
        <div className="spacer" />
        {album ? <span className="pill pill--info">{approved.length} on the TV</span> : null}
      </div>

      {error ? <div className="banner banner--danger" role="alert" style={{ marginTop: 8 }}>{error}</div> : null}

      {albums.length === 0 && !showNewAlbum ? (
        <div className="frame-settings-empty" style={{ marginTop: 10 }}>
          <Icon name="image" size={26} />
          <div>
            <strong>No album yet</strong>
            <p className="help">One album is enough for most families. You can add more later.</p>
          </div>
          <button className="btn btn--sm btn--primary" onClick={() => setShowNewAlbum(true)} data-focusable>
            <Icon name="plus" size={14} /> Create an album
          </button>
        </div>
      ) : null}

      {(showNewAlbum || newAlbum) && (
        <div className="row gap-8" style={{ marginTop: 10, flexWrap: 'wrap' }}>
          <input
            className="input"
            placeholder="Album name, for example Family photos"
            value={newAlbum}
            maxLength={60}
            onChange={(event) => setNewAlbum(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') void createAlbum(); }}
            aria-label="New album name"
          />
          <button className="btn btn--sm btn--primary" disabled={busy} onClick={() => void createAlbum()} data-focusable>
            <Icon name="check" size={14} /> Create
          </button>
          <button className="btn btn--sm" disabled={busy} onClick={() => { setShowNewAlbum(false); setNewAlbum(''); }} data-focusable>
            Cancel
          </button>
        </div>
      )}

      {albums.length > 0 ? (
        <div className="frame-album-row" style={{ marginTop: 10 }}>
          <label className="frame-album-pick">
            <span className="setting-row__title">Album on this screen</span>
            <select
              className="input"
              value={albumId}
              onChange={(event) => void selectAlbum(event.target.value)}
              aria-label="Album shown on this screen"
              data-focusable
            >
              {albums.map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.name}</option>
              ))}
            </select>
          </label>
          <button className="btn btn--sm btn--ghost" onClick={() => setShowNewAlbum(true)} data-focusable>
            <Icon name="plus" size={14} /> New album
          </button>
        </div>
      ) : null}

      <section className="frame-screens" aria-labelledby={`${titleId}-screens`}>
        <div className="setting-row__title" id={`${titleId}-screens`}>TV screens</div>
        <div className="setting-row__desc">
          Only screens locked into Kiosk Studio are listed as TVs. A tablet using the dashboard and Settings stays off
          this list. Choose which screens open Family Frame when FCC starts; each screen keeps its own album. Unlock
          returns a tablet to the normal dashboard. Delete signs a TV out and removes its settings.
        </div>
        {screens.length === 0 ? (
          <p className="help" style={{ marginTop: 6 }}>
            No screens yet. Lock a tablet into Kiosk Studio in Settings → Kiosk Studio, or open Kiosk Studio on a TV.
          </p>
        ) : (
          <ul className="frame-screen-list">
            {screens.map((screen) => (
              <li key={screen.key} className="frame-screen">
                <div className="frame-screen__head">
                  <input
                    className="input"
                    value={screen.name}
                    maxLength={FRAME_MAX_SCREEN_NAME}
                    aria-label={`Name of ${screen.name || 'this screen'}`}
                    onChange={(event) =>
                      setScreens((current) =>
                        current.map((entry) => (entry.key === screen.key ? { ...entry, name: event.target.value } : entry)),
                      )
                    }
                    onBlur={() => {
                      // The server keeps the old name when this is empty.
                      void saveScreen(screen, { name: screen.name.trim().slice(0, FRAME_MAX_SCREEN_NAME) });
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void saveScreen(screen, { name: screen.name.trim().slice(0, FRAME_MAX_SCREEN_NAME) });
                    }}
                    data-focusable
                  />
                  {screen.key === key ? <span className="pill pill--info">This screen</span> : null}
                  <span className="frame-screen__meta">
                    {screen.lastSeenAt ? `Seen ${timeAgo(screen.lastSeenAt)}` : 'Not opened yet'}
                  </span>
                  <button
                    className="btn btn--sm frame-screen__unlock"
                    disabled={unlockingKey === screen.key}
                    onClick={() => void unlockScreen(screen)}
                    aria-label={`Unlock ${screen.name || 'this screen'}`}
                    data-focusable
                  >
                    <Icon name="unlock" size={13} /> {unlockingKey === screen.key ? 'Unlocking…' : 'Unlock'}
                  </button>
                  <button
                    className="btn btn--sm btn--danger frame-screen__delete"
                    disabled={deletingKey === screen.key}
                    onClick={() => void deleteScreen(screen)}
                    aria-label={`Delete ${screen.name || 'this TV'}`}
                    data-focusable
                  >
                    <Icon name="trash" size={13} /> {deletingKey === screen.key ? 'Deleting…' : 'Delete TV'}
                  </button>
                </div>
                <div className="frame-tv-options">
                  <label className="frame-album-pick">
                    <span>Album</span>
                    <select
                      className="input"
                      value={screen.albumId ?? ''}
                      onChange={(event) => void saveScreen(screen, { albumId: event.target.value || null })}
                      aria-label={`Album on ${screen.name || 'this screen'}`}
                      data-focusable
                    >
                      <option value="">No album</option>
                      {albums.map((entry) => (
                        <option key={entry.id} value={entry.id}>{entry.name}</option>
                      ))}
                    </select>
                  </label>
                  <label className="frame-album-pick">
                    <span>Remote interaction</span>
                    <select
                      className="input"
                      value={screen.interactionMode}
                      onChange={(event) => void saveScreen(screen, { interactionMode: event.target.value as FrameScreen['interactionMode'] })}
                      aria-label={`How people use ${screen.name || 'this screen'}`}
                      data-focusable
                    >
                      <option value="display">Display only</option>
                      <option value="remote">Interactive remote</option>
                      <option value="touch">Interactive touch</option>
                    </select>
                  </label>
                  <label className="frame-album-pick">
                    <span>PIN entry</span>
                    <select
                      className="input"
                      value={screen.pinInput}
                      onChange={(event) => void saveScreen(screen, { pinInput: event.target.value as FrameScreen['pinInput'] })}
                      aria-label={`How the PIN is entered on ${screen.name || 'this screen'}`}
                      data-focusable
                    >
                      <option value="physical">Physical number keys (hide keypad)</option>
                      <option value="keypad">On-screen keypad</option>
                      <option value="hybrid">Both</option>
                    </select>
                  </label>
                  <div className="frame-check">
                    <Toggle
                      checked={screen.startOnPhotos}
                      onChange={(nextValue) => {
                        if (nextValue && !screen.albumId) {
                          notify('Choose an album for that screen first.', 'error');
                          return;
                        }
                        void saveScreen(screen, { startOnPhotos: nextValue });
                      }}
                      label={`Open Family Frame when ${screen.name || 'this screen'} starts`}
                    />
                    <span>
                      <strong>Starts in photos</strong>
                      <small>Off by default. This screen opens Family Frame by itself.</small>
                    </span>
                  </div>
                  {advanced ? (
                    <div className="frame-tv-options">
                      <label className="frame-number">
                        <span>Show after idle</span>
                        <input
                          className="input"
                          type="number"
                          min={0}
                          max={240}
                          step={1}
                          value={screen.idleMinutes}
                          onChange={(event) => void saveScreen(screen, { idleMinutes: Number(event.target.value) || 0 })}
                          aria-label={`Minutes without input before ${screen.name || 'this screen'} opens Family Frame`}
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
                          value={screen.slideshowSeconds ?? FRAME_DEFAULT_SLIDESHOW_SECONDS}
                          onChange={(event) =>
                            void saveScreen(screen, {
                              slideshowSeconds: Number(event.target.value) || FRAME_DEFAULT_SLIDESHOW_SECONDS,
                            })
                          }
                          aria-label={`Seconds per photo on ${screen.name || 'this screen'}`}
                        />
                      </label>
                    </div>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {album ? (
        <>
          {pending.length ? (
            <section className="frame-pending" aria-label="Photos waiting for approval">
              <div className="setting-row__title">
                <Icon name="clock" size={14} /> Waiting for approval ({pending.length})
              </div>
              <div className="frame-grid">
                {pending.map((photo) => (
                  <figure className="frame-tile frame-tile--pending" key={photo.id}>
                    <img src={photo.thumbnailUrl ?? photo.fileUrl} alt={photo.guestName ? `Photo from ${photo.guestName}` : 'Photo waiting for approval'} loading="lazy" />
                    <figcaption>
                      <span className="pill pill--approval">Waiting</span>
                      <div className="frame-tile__actions">
                        <button className="btn btn--sm btn--primary" disabled={busy} onClick={() => void approvePhoto(photo)} data-focusable>
                          <Icon name="check" size={13} /> Approve
                        </button>
                        <button className="btn btn--sm btn--danger" disabled={busy} onClick={() => void removePhoto(photo)} data-focusable>
                          <Icon name="trash" size={13} />
                        </button>
                      </div>
                    </figcaption>
                  </figure>
                ))}
              </div>
            </section>
          ) : null}

          <div className="frame-section-head" style={{ marginTop: 12 }}>
            <div>
              <div className="setting-row__title">Photos in {album.name}</div>
              <div className="help frame-upload-hint">
                Add photos to <strong>{album.name}</strong> from this device, or drop photos here on a computer.
              </div>
            </div>
            <div className="row gap-8">
              <label className="btn btn--sm btn--primary frame-file">
                <Icon name="upload" size={14} /> Add photos
              <input
                type="file"
                accept="image/jpeg,image/png"
                multiple
                disabled={busy}
                onChange={(event) => {
                  void uploadFiles(event.target.files);
                  event.currentTarget.value = '';
                }}
              />
              </label>
            </div>
          </div>

          {dragOver ? (
            <div className="frame-dropzone" role="status">
              <Icon name="upload" size={18} />
              <span>Drop photos to add them to <strong>{album.name}</strong></span>
            </div>
          ) : null}

          {uploads.length ? (
            <ul className="frame-uploads" aria-live="polite">
              {uploads.map((entry) => (
                <li key={entry.id} className={`frame-upload frame-upload--${entry.state}`}>
                  <Icon name={entry.state === 'done' || entry.state === 'duplicate' ? 'check' : entry.state === 'failed' ? 'alert' : 'upload'} size={13} />
                  <span className="ellipsis">{entry.name}</span>
                  {entry.state === 'uploading' ? (
                    <span className="frame-upload__bar" aria-hidden="true">
                      <span style={{ width: `${entry.progress}%` }} />
                    </span>
                  ) : null}
                  <small>
                    {entry.state === 'preparing'
                      ? 'Preparing…'
                      : entry.state === 'uploading'
                        ? `Sending ${entry.progress}%`
                        : entry.state === 'done'
                          ? 'Added'
                          : entry.state === 'duplicate'
                            ? 'Already in this album'
                            : entry.error}
                  </small>
                  {entry.state === 'failed' && entry.file ? (
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => void retryUpload(entry)}
                      aria-label={`Retry ${entry.name}`}
                      data-focusable
                    >
                      Retry
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}

          {photos.length === 0 ? (
            <p className="help" style={{ marginTop: 8 }}>
              No photos yet. Add some from this phone, or send a relative an upload link below.
            </p>
          ) : (
            <div className="frame-grid" style={{ marginTop: 8 }}>
              {approved.map((photo) => (
                <figure className="frame-tile" key={photo.id}>
                  <img src={photo.thumbnailUrl ?? photo.fileUrl} alt={photo.guestName ? `Photo from ${photo.guestName}` : 'Family photo'} loading="lazy" />
                  <figcaption>
                    <span className="frame-tile__meta">
                      {photo.guestName ? `From ${photo.guestName}` : 'From this household'}
                    </span>
                    <button className="btn btn--sm btn--ghost" disabled={busy} onClick={() => void removePhoto(photo)} data-focusable aria-label="Remove photo">
                      <Icon name="trash" size={13} />
                    </button>
                  </figcaption>
                </figure>
              ))}
            </div>
          )}

          <section className="frame-invites" aria-labelledby={`${titleId}-invites`}>
            <div className="frame-section-head">
              <div>
                <div className="setting-row__title" id={`${titleId}-invites`}>Let a relative add photos</div>
                <div className="setting-row__desc">
                  The link works from their own phone, on any network, and adds photos to this album only. It cannot
                  show the album, the calendar or anything else in your household.
                </div>
              </div>
              <button className="btn btn--sm btn--primary" disabled={busy} onClick={() => void createInvite()} data-focusable>
                <Icon name="plus" size={14} /> Create link
              </button>
            </div>
            {activeInvites.length ? (
              <ul className="frame-invite-list">
                {activeInvites.map((invite) => {
                  const url = invite.url ?? `${window.location.origin}/frame-upload/${invite.token}`;
                  const otherAlbum = albums.find((entry) => entry.id === invite.albumId)?.name;
                  return (
                    <li key={invite.id} className="frame-invite">
                      <div style={{ minWidth: 0 }}>
                        <div className="setting-row__title">
                          {advanced && invite.label ? invite.label : 'Upload link'}
                          {otherAlbum && otherAlbum !== album.name ? <span className="pill pill--muted" style={{ marginLeft: 6 }}>{otherAlbum}</span> : null}
                        </div>
                        <div className="setting-row__desc ellipsis">{url}</div>
                        {advanced ? <div className="help">{invite.uploads} photo{invite.uploads === 1 ? '' : 's'} sent</div> : null}
                      </div>
                      <div className="row gap-8">
                        <button
                          className="btn btn--sm"
                          onClick={() => {
                            void navigator.clipboard?.writeText(url);
                            setCopied(invite.id);
                          }}
                          data-focusable
                        >
                          <Icon name={copied === invite.id ? 'check' : 'upload'} size={13} /> {copied === invite.id ? 'Copied' : 'Copy'}
                        </button>
                        <button className="btn btn--sm btn--danger" disabled={busy} onClick={() => void revokeInvite(invite)} data-focusable>
                          Revoke
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="help" style={{ marginTop: 6 }}>No upload links yet.</p>
            )}
          </section>

          <div className="frame-advanced">
            <div className="setting-row">
              <div className="setting-row__text">
                <div className="setting-row__title">Advanced settings</div>
                <div className="setting-row__desc">
                  Approval, this screen’s startup and idle behaviour, timing, and album removal.
                </div>
              </div>
              <div className="setting-row__control">
                <Toggle checked={advanced} onChange={toggleAdvanced} label="Advanced settings" />
              </div>
            </div>

            {advanced ? (
              <div className="frame-advanced__body">
                <div className="setting-row">
                  <div className="setting-row__text">
                    <div className="setting-row__title">Require my approval</div>
                    <div className="setting-row__desc">
                      Photos from an upload link wait here before they appear on the TV. Photos added in this panel appear at once.
                    </div>
                  </div>
                  <div className="setting-row__control">
                    <Toggle checked={album.approvalRequired} onChange={(next) => void setApproval(next)} label="Require approval for guest photos" />
                  </div>
                </div>

                <div className="setting-row frame-storage">
                  <div className="setting-row__text">
                    <div className="setting-row__title">Photo storage limits</div>
                    <div className="setting-row__desc">
                      The largest single photo and total space for all household photos. In use: {formatFrameBytes(storage?.usedBytes ?? 0)}
                      {storage ? ` of ${formatFrameBytes(storage.maxTotalBytes)}` : ''}. New uploads stop when the total is full.
                    </div>
                    <div className="row gap-8 frame-storage__controls">
                      <label className="frame-number">
                        <span>Largest photo</span>
                        <input
                          className="input"
                          type="number"
                          min={1}
                          max={50}
                          step={1}
                          value={maxPhotoMb}
                          onChange={(event) => setMaxPhotoMb(event.target.value)}
                          aria-label="Largest photo limit in MB"
                        />
                        <small>MB</small>
                      </label>
                      <label className="frame-number">
                        <span>Total storage</span>
                        <input
                          className="input"
                          type="number"
                          min={1}
                          max={102400}
                          step={1}
                          value={maxTotalMb}
                          onChange={(event) => setMaxTotalMb(event.target.value)}
                          aria-label="Total photo storage limit in MB"
                        />
                        <small>MB</small>
                      </label>
                      <button type="button" className="btn btn--sm" onClick={() => void saveStorageLimits()} data-focusable>
                        Save limits
                      </button>
                    </div>
                  </div>
                </div>

                <div className="setting-row frame-danger">
                  <div className="setting-row__text">
                    <div className="setting-row__title">Delete this album</div>
                    <div className="setting-row__desc">Removes every photo and stops its upload links.</div>
                  </div>
                  <div className="setting-row__control">
                    <button className="btn btn--sm btn--danger" disabled={busy} onClick={() => void deleteAlbum()} data-focusable>
                      <Icon name="trash" size={13} /> Delete album
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
