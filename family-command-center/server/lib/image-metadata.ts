/**
 * Photos leave the phone with more than pixels: a JPEG usually carries an EXIF
 * block with the exact GPS position, the device and the time. FCC drops all of
 * it before a byte is written to disk, so a photo cannot reveal where a
 * grandchild lives — not in the album, not on the TV, not in a backup.
 *
 * No image library is needed. Both formats mark their metadata with small,
 * self-describing blocks, so the picture data is copied unchanged and only
 * those blocks are removed.
 */

export interface SanitizedImage {
  bytes: Buffer;
  contentType: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
}

const JPEG_SOI = 0xd8;
const JPEG_SOS = 0xda;

/** APP1 (Exif/XMP), APP2..APP15, APP13 (IPTC) and COM. APP0 keeps JFIF. */
function isJpegMetadata(marker: number): boolean {
  return (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
}

/** APPn and COM markers can also appear between JPEG scans. */
function hasJpegMetadataAfterScan(scan: Buffer): boolean {
  for (let offset = 0; offset + 1 < scan.length; offset += 1) {
    if (scan[offset] !== 0xff) continue;
    const marker = scan[offset + 1] ?? 0;
    if (marker === 0x00 || marker === 0xff || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) return true;
  }
  return false;
}

function jpegSize(bytes: Buffer): { width: number; height: number } {
  // Walk the frame headers for a start-of-frame segment, which carries the size.
  let offset = 2;
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) { offset += 1; continue; }
    const marker = bytes[offset + 1] ?? 0;
    if (marker === JPEG_SOS || marker === 0xd9) break;
    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2) break;
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof && offset + 9 < bytes.length) {
      return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
    }
    offset += 2 + length;
  }
  return { width: 0, height: 0 };
}

function sanitizeJpeg(bytes: Buffer): SanitizedImage {
  const parts: Buffer[] = [bytes.subarray(0, 2)];
  let offset = 2;
  let dimensions = { width: 0, height: 0 };
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) throw new Error('not a JPEG');
    const marker = bytes[offset + 1] ?? 0;
    if (marker === 0xff) { offset += 1; continue; }
    if (marker === JPEG_SOS) {
      const scan = bytes.subarray(offset);
      if (hasJpegMetadataAfterScan(scan)) throw new Error('JPEG metadata after the image scan is not supported.');
      parts.push(scan);
      offset = bytes.length;
      break;
    }
    const length = bytes.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) throw new Error('truncated JPEG');
    const segment = bytes.subarray(offset, offset + 2 + length);
    if (!isJpegMetadata(marker)) {
      parts.push(segment);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc && offset + 9 < bytes.length) {
        dimensions = { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
      }
    }
    offset += 2 + length;
  }
  if (!dimensions.width || !dimensions.height) dimensions = jpegSize(bytes);
  const output = Buffer.concat(parts);
  if (output[output.length - 2] !== 0xff || output[output.length - 1] !== 0xd9) output[output.length - 1] = 0xd9;
  return { bytes: output, contentType: 'image/jpeg', ...dimensions };
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Only chunks needed to render the image. Unknown or ancillary chunks are dropped. */
const PNG_RENDERING = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'sBIT', 'bKGD', 'pHYs']);

function sanitizePng(bytes: Buffer): SanitizedImage {
  let offset = PNG_SIGNATURE.length;
  const parts: Buffer[] = [PNG_SIGNATURE];
  let width = 0;
  let height = 0;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const end = offset + 12 + length;
    if (end > bytes.length) throw new Error('truncated PNG');
    if (type === 'IHDR') {
      width = bytes.readUInt32BE(offset + 8);
      height = bytes.readUInt32BE(offset + 12);
    }
    if (PNG_RENDERING.has(type)) parts.push(bytes.subarray(offset, end));
    else if (type[0] === type[0]?.toUpperCase()) throw new Error('Unsupported PNG chunk.');
    offset = end;
    if (type === 'IEND') break;
  }
  return { bytes: Buffer.concat(parts), contentType: 'image/png', width, height };
}

function looksLikePng(bytes: Buffer): boolean {
  return bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE);
}

function looksLikeJpeg(bytes: Buffer): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === JPEG_SOI;
}

/**
 * Accepts a JPEG or a PNG, removes its metadata, and returns the pixel data.
 * Anything else is refused: an unsupported format could keep hidden metadata.
 */
export function sanitizeImage(bytes: Buffer): SanitizedImage {
  if (looksLikeJpeg(bytes)) return sanitizeJpeg(bytes);
  if (looksLikePng(bytes)) return sanitizePng(bytes);
  throw new Error('Only JPEG and PNG photos are accepted.');
}

/** True when the bytes still hold a GPS block or the other metadata blocks. */
export function hasImageMetadata(bytes: Buffer): boolean {
  if (looksLikeJpeg(bytes)) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) return false;
      const marker = bytes[offset + 1] ?? 0;
      if (marker === 0xff) { offset += 1; continue; }
      if (marker === JPEG_SOS) return hasJpegMetadataAfterScan(bytes.subarray(offset));
      if (marker === 0xd9) return false;
      const length = bytes.readUInt16BE(offset + 2);
      if (length < 2) return false;
      if (isJpegMetadata(marker)) return true;
      offset += 2 + length;
    }
    return false;
  }
  if (looksLikePng(bytes)) {
    let offset = PNG_SIGNATURE.length;
    while (offset + 12 <= bytes.length) {
      const length = bytes.readUInt32BE(offset);
      const type = bytes.toString('ascii', offset + 4, offset + 8);
      if (!PNG_RENDERING.has(type)) return true;
      offset += 12 + length;
      if (type === 'IEND') return false;
    }
  }
  return false;
}
