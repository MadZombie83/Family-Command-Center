/**
 * Family Frame: household albums, guest uploads and the TV slideshow.
 *
 * The shapes here are shared by the server and the browser so the TV, the
 * settings panel and the guest upload page cannot drift apart.
 */

export type FramePhotoStatus = 'pending' | 'approved';

export interface FrameAlbum {
  id: string;
  name: string;
  /** A guest photo waits for the household before the TV can show it. */
  approvalRequired: boolean;
  photoCount: number;
  pendingCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface FramePhoto {
  id: string;
  albumId: string;
  status: FramePhotoStatus;
  /** Set for a photo an invited relative uploaded; null for the household. */
  guestName: string | null;
  uploadedAt: string;
  bytes: number;
  width: number;
  height: number;
  /** Cache-busted URL; the file never changes after upload. */
  fileUrl: string;
}

export interface FrameInvite {
  id: string;
  albumId: string;
  token: string;
  label: string;
  createdAt: string;
  revokedAt: string | null;
  uploads: number;
  /** Full page address when the server knows its public HTTPS origin. */
  url?: string;
}

/** How people use one screen. A display is passive; the other two accept input. */
export type TvInteractionMode = 'display' | 'remote' | 'touch';

/** How the PIN screen accepts digits on one television. */
export type TvPinInputMode = 'physical' | 'keypad' | 'hybrid';

export const TV_INTERACTION_MODES: TvInteractionMode[] = ['display', 'remote', 'touch'];
export const TV_PIN_INPUT_MODES: TvPinInputMode[] = ['physical', 'keypad', 'hybrid'];

export function normalizeTvInteractionMode(value: unknown): TvInteractionMode {
  return value === 'remote' || value === 'touch' ? value : 'display';
}

export function normalizeTvPinInputMode(value: unknown): TvPinInputMode {
  return value === 'physical' || value === 'keypad' ? value : 'hybrid';
}

/**
 * One television's own settings. A TV keeps a random key in local storage, so
 * two TVs in one house can start on different screens.
 */
export interface FrameDeviceSettings {
  key: string;
  /** What the household calls this screen, for example "Living room TV". */
  name: string;
  albumId: string | null;
  /** Open the photos by itself when the TV app starts. Off by default. */
  startOnPhotos: boolean;
  /** Minutes without input before the photos take over. 0 keeps them off. */
  idleMinutes: number;
  slideshowSeconds: number;
  /** A display only shows; a remote or touch screen accepts household actions. */
  interactionMode: TvInteractionMode;
  /** Physical number keys, the on-screen keypad, or both. */
  pinInput: TvPinInputMode;
  /** Last time the TV asked for its photos; null until the TV opens FCC. */
  lastSeenAt: string | null;
}

/** One row of the screen list a phone shows when choosing which TV starts in photos. */
export interface FrameScreen extends FrameDeviceSettings {
  albumName: string | null;
}

export interface FrameSlide {
  id: string;
  fileUrl: string;
  uploadedAt: string;
  guestName: string | null;
}

export interface FrameSlideshow {
  album: { id: string; name: string; updatedAt: string } | null;
  photos: FrameSlide[];
  /** Bumped on every upload, approval or removal so the TV can tell. */
  rev: number;
}

/** What an invited relative sees. Never the album, never a photo list. */
export interface FrameGuestView {
  householdName: string;
  albumName: string;
  requireApproval: boolean;
  /** How many photos this invite has already sent. */
  uploads: number;
  maxBytes: number;
}

export const FRAME_MAX_BYTES = 12 * 1024 * 1024;
export const FRAME_DEFAULT_SLIDESHOW_SECONDS = 12;
export const FRAME_MAX_PHOTOS_PER_ALBUM = 500;

export const FRAME_DEVICE_KEY = 'fcc.frame.device';
export const FRAME_DEVICE_NAME_KEY = 'fcc.frame.name';
export const FRAME_MAX_SCREEN_NAME = 40;

/** A TV that has never been renamed is still easy to tell apart in a list. */
export function frameDefaultScreenName(count: number): string {
  return `TV ${Math.max(1, count)}`;
}

export function framePhotoFileUrl(id: string, uploadedAt: string): string {
  return `/api/frame/photos/${encodeURIComponent(id)}/file?v=${encodeURIComponent(uploadedAt)}`;
}

/** Clamp what a client sends so a bad request cannot blank a TV. */
export function normalizeFrameDeviceSettings(
  input: Partial<FrameDeviceSettings> & { key: string },
): FrameDeviceSettings {
  const idle = Number(input.idleMinutes);
  const seconds = Number(input.slideshowSeconds);
  return {
    key: input.key,
    name: typeof input.name === 'string' ? input.name.trim().slice(0, FRAME_MAX_SCREEN_NAME) : '',
    lastSeenAt: typeof input.lastSeenAt === 'string' && input.lastSeenAt ? input.lastSeenAt : null,
    albumId: typeof input.albumId === 'string' && input.albumId ? input.albumId : null,
    startOnPhotos: input.startOnPhotos === true,
    // 0 means off. Anything else is a real wait between 1 minute and 4 hours.
    idleMinutes: Number.isFinite(idle) && idle > 0 ? Math.min(240, Math.max(1, Math.round(idle))) : 0,
    slideshowSeconds: Number.isFinite(seconds) && seconds > 0
      ? Math.min(120, Math.max(5, Math.round(seconds)))
      : FRAME_DEFAULT_SLIDESHOW_SECONDS,
    interactionMode: normalizeTvInteractionMode(input.interactionMode),
    pinInput: normalizeTvPinInputMode(input.pinInput),
  };
}

/** The one album a TV may show, or null when the TV is not set to photos. */
export function frameDeviceAlbum(settings: FrameDeviceSettings | null): string | null {
  if (!settings) return null;
  return settings.albumId;
}
