import { deflateSync } from 'node:zlib';

/** Lossless grayscale PNG for native TV image nodes; no remote QR/image service. */
export function qrPngDataUrl(qr: { getModuleCount(): number; isDark(row: number, column: number): boolean }): string {
  const count = qr.getModuleCount(), scale = 6, quiet = 24, width = count * scale + quiet * 2;
  const pixels = Buffer.alloc((width + 1) * width, 255);
  for (let y = 0; y < width; y++) {
    pixels[y * (width + 1)] = 0;
    for (let x = quiet; x < width - quiet; x++) {
      if (y >= quiet && y < width - quiet && qr.isDark(Math.floor((y - quiet) / scale), Math.floor((x - quiet) / scale))) pixels[y * (width + 1) + x + 1] = 0;
    }
  }
  const crc32 = (bytes: Buffer) => {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data]), size = Buffer.alloc(4), checksum = Buffer.alloc(4);
    size.writeUInt32BE(data.length); checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, checksum]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(width, 4); header[8] = 8;
  const image = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
  return 'data:image/png;base64,' + image.toString('base64');
}
