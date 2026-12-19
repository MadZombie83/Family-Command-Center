import {
  FRAME_PHOTO_BUNDLE_MAGIC,
  FRAME_PHOTO_BUNDLE_TYPE,
} from '../../../shared/frame.js';

/**
 * Client-side Family Frame photo preparation and upload.
 *
 * The original file is kept for the album, while the browser draws an
 * optimised display copy and a small grid thumbnail. Metadata (including GPS)
 * is removed on the server from every stored copy. The native picker supplies
 * a File or Blob through the normal file input; this module never asks for a
 * filesystem path or a cloud-provider token.
 */

export class FrameUploadError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 0, code = 'upload_failed') {
    super(message);
    this.name = 'FrameUploadError';
    this.status = status;
    this.code = code;
  }
}

export interface PreparedFramePhoto {
  original: Blob;
  display: Blob;
  thumbnail: Blob;
}

export function formatFrameBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} bytes`;
}

/** Validate type and size before any canvas or network work. */
export function validatePhotoFile(
  file: Pick<File, 'name' | 'size' | 'type'>,
  maxBytes: number,
): string | null {
  if (file.size > maxBytes) {
    return `Too large. The limit is ${formatFrameBytes(maxBytes)}.`;
  }
  const type = (file.type || '').toLowerCase();
  if (type && type !== 'image/jpeg' && type !== 'image/jpg' && type !== 'image/png') {
    return 'Use a JPEG or PNG photo.';
  }
  if (!file.size) return 'That photo file is empty. Choose another photo.';
  return null;
}

function loadPhotoImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof Image === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
      reject(new FrameUploadError('This browser cannot open photos. Try a newer browser.'));
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    const fail = () => {
      URL.revokeObjectURL(url);
      reject(new FrameUploadError(
        'That photo could not be opened. If it is stored in the cloud, download it to this device or choose another photo.',
      ));
    };
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = fail;
    image.src = url;
  });
}

async function renderJpegCopy(
  image: HTMLImageElement,
  maxEdge: number,
  quality: number,
): Promise<Blob> {
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!sourceWidth || !sourceHeight) {
    throw new FrameUploadError('That photo has no readable image size. Choose another photo.');
  }
  const ratio = Math.min(1, maxEdge / Math.max(sourceWidth, sourceHeight));
  const width = Math.max(1, Math.round(sourceWidth * ratio));
  const height = Math.max(1, Math.round(sourceHeight * ratio));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext && canvas.getContext('2d');
  if (!context) {
    throw new FrameUploadError('This browser cannot prepare the photo. Try another browser.');
  }
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  context.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in context) context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob(resolve, 'image/jpeg', quality);
    } catch {
      resolve(null);
    }
  });
  if (!blob) {
    throw new FrameUploadError('That photo could not be prepared. Try another photo.');
  }
  return blob;
}

/** Draw the optimised full-screen copy and thumbnail before upload. */
export async function prepareFramePhoto(file: File): Promise<PreparedFramePhoto> {
  const image = await loadPhotoImage(file);
  const [display, thumbnail] = await Promise.all([
    renderJpegCopy(image, 2560, 0.86),
    renderJpegCopy(image, 360, 0.76),
  ]);
  return { original: file, display, thumbnail };
}

/** Build the single-request bundle: magic, JSON lengths, original, display, thumbnail. */
export function createFramePhotoBundle(prepared: PreparedFramePhoto): Blob {
  const encoder = new TextEncoder();
  const header = encoder.encode(JSON.stringify({
    originalLength: prepared.original.size,
    displayLength: prepared.display.size,
    thumbnailLength: prepared.thumbnail.size,
  }));
  const magic = encoder.encode(FRAME_PHOTO_BUNDLE_MAGIC);
  const prefix = new Uint8Array(magic.length + 4 + header.length);
  prefix.set(magic, 0);
  new DataView(prefix.buffer).setUint32(magic.length, header.length, false);
  prefix.set(header, magic.length + 4);
  return new Blob([prefix, prepared.original, prepared.display, prepared.thumbnail], {
    type: FRAME_PHOTO_BUNDLE_TYPE,
  });
}

export interface UploadFramePhotoOptions {
  url: string;
  file: File;
  maxBytes: number;
  onProgress?: (percent: number) => void;
}

/**
 * Validate, prepare and upload one photo. Progress covers the whole network
 * body. The caller keeps the File so a failed or interrupted upload can retry.
 */
export async function uploadFramePhoto<T extends { duplicate?: boolean }>(
  options: UploadFramePhotoOptions,
): Promise<T> {
  const { url, file, maxBytes, onProgress } = options;
  const problem = validatePhotoFile(file, maxBytes);
  if (problem) throw new FrameUploadError(problem, 400, 'invalid_photo');

  const prepared = await prepareFramePhoto(file);
  const bundle = createFramePhotoBundle(prepared);

  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.withCredentials = true;
    xhr.timeout = 120_000;
    xhr.setRequestHeader('Content-Type', FRAME_PHOTO_BUNDLE_TYPE);
    xhr.setRequestHeader('X-Frame-Filename', encodeURIComponent(file.name).slice(0, 240));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
      }
    };
    xhr.onload = () => {
      let payload: unknown = null;
      try {
        payload = xhr.responseText ? JSON.parse(xhr.responseText) : null;
      } catch {
        payload = null;
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve((payload ?? {}) as T);
        return;
      }
      const failure = payload as { error?: unknown; message?: unknown } | null;
      const message = typeof failure?.message === 'string'
        ? failure.message
        : 'The photo could not be sent. Try again.';
      reject(new FrameUploadError(message, xhr.status, String(failure?.error ?? 'upload_failed')));
    };
    xhr.onerror = () => {
      reject(new FrameUploadError('Upload interrupted. Check the connection and try again.', 0, 'network'));
    };
    xhr.onabort = () => {
      reject(new FrameUploadError('Upload stopped. Try again.', 0, 'aborted'));
    };
    xhr.ontimeout = () => {
      reject(new FrameUploadError('The upload took too long. Check the connection and try again.', 0, 'timeout'));
    };
    onProgress?.(0);
    xhr.send(bundle);
  });
}
