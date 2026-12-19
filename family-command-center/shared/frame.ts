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
  /** Small grid/thumbnail copy. Falls back to the original when none exists. */
  thumbnailUrl: string;
  /** Optimised full-screen copy for the TV. Falls back to the original. */
  displayUrl: string;
  /** True when this upload matched a photo already in the album. */
  duplicate?: boolean;
}

export interface FrameStorageSettings {
  maxPhotoBytes: number;
  maxTotalBytes: number;
  usedBytes: number;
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
 * One screen's own settings. A tablet or computer keeps a key in local storage;
 * a Tizen TV derives a stable key from its hardware ID. Only a screen locked
 * into Kiosk Studio (a tablet kiosk or a TV running the TV app) counts as a TV.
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
  /** True when this screen is locked into Kiosk Studio and counted as a TV. */
  kioskLocked: boolean;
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
export const FRAME_MAX_PHOTO_BYTES_CAP = 50 * 1024 * 1024;
export const FRAME_DEFAULT_MAX_PHOTO_BYTES = FRAME_MAX_BYTES;
export const FRAME_DEFAULT_MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
export const FRAME_MAX_TOTAL_BYTES_CAP = 100 * 1024 * 1024 * 1024;
export const FRAME_PHOTO_BUNDLE_TYPE = 'application/vnd.fcc.frame-photo';
export const FRAME_PHOTO_BUNDLE_MAGIC = 'FCCPHOTO1';
export const FRAME_DEFAULT_SLIDESHOW_SECONDS = 12;
export const FRAME_MAX_PHOTOS_PER_ALBUM = 500;

export const FRAME_DEVICE_KEY = 'fcc.frame.device';
export const FRAME_DEVICE_NAME_KEY = 'fcc.frame.name';
export const FRAME_MAX_SCREEN_NAME = 40;

/** A TV that has never been renamed is still easy to tell apart in a list. */
export function frameDefaultScreenName(count: number): string {
  return `TV ${Math.max(1, count)}`;
}

export type FramePhotoVariant = 'original' | 'display' | 'thumbnail';

export function framePhotoFileUrl(
  id: string,
  uploadedAt: string,
  variant: FramePhotoVariant = 'original',
): string {
  const suffix = variant === 'original' ? '' : `&variant=${variant}`;
  return `/api/frame/photos/${encodeURIComponent(id)}/file?v=${encodeURIComponent(uploadedAt)}${suffix}`;
}

/**
 * One upload may carry the original plus browser-optimised display and
 * thumbnail copies. The small binary envelope avoids a multipart parser and
 * keeps the raw JPEG/PNG route working for older clients and tests.
 */
export interface FramePhotoBundle {
  original: Uint8Array;
  display: Uint8Array | null;
  thumbnail: Uint8Array | null;
}

export function parseFramePhotoBundle(bytes: Uint8Array): FramePhotoBundle {
  const encoder = new TextEncoder();
  const magic = encoder.encode(FRAME_PHOTO_BUNDLE_MAGIC);
  if (bytes.length < magic.length + 4) throw new Error('The photo upload is incomplete.');
  for (let index = 0; index < magic.length; index += 1) {
    if (bytes[index] !== magic[index]) throw new Error('The photo upload is not valid.');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = view.getUint32(magic.length, false);
  const headerStart = magic.length + 4;
  if (headerLength < 2 || headerLength > 4096 || headerStart + headerLength > bytes.length) {
    throw new Error('The photo upload is not valid.');
  }
  const headerText = new TextDecoder().decode(bytes.subarray(headerStart, headerStart + headerLength));
  let header: { originalLength?: unknown; displayLength?: unknown; thumbnailLength?: unknown };
  try {
    header = JSON.parse(headerText) as typeof header;
  } catch {
    throw new Error('The photo upload is not valid.');
  }
  const lengthOf = (value: unknown): number => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new Error('The photo upload is not valid.');
    }
    return value;
  };
  const originalLength = lengthOf(header.originalLength);
  const displayLength = lengthOf(header.displayLength);
  const thumbnailLength = lengthOf(header.thumbnailLength);
  if (originalLength === 0) throw new Error('The photo did not arrive. Try again.');
  let offset = headerStart + headerLength;
  if (offset + originalLength + displayLength + thumbnailLength !== bytes.length) {
    throw new Error('The photo upload is incomplete. Try again.');
  }
  const original = bytes.subarray(offset, offset + originalLength);
  offset += originalLength;
  const display = displayLength > 0 ? bytes.subarray(offset, offset + displayLength) : null;
  offset += displayLength;
  const thumbnail = thumbnailLength > 0 ? bytes.subarray(offset, offset + thumbnailLength) : null;
  return { original, display, thumbnail };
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
    kioskLocked: input.kioskLocked === true,
  };
}

/** The one album a TV may show, or null when the TV is not set to photos. */
export function frameDeviceAlbum(settings: FrameDeviceSettings | null): string | null {
  if (!settings) return null;
  return settings.albumId;
}
