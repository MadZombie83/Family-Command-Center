#!/usr/bin/env node
/**
 * Regenerate the PWA sizes from the checked-in official 512px artwork.
 *
 * The official app mark is raster artwork, not a shape we should redraw in
 * code. `web/public/icons/icon-512.png` is the canonical icon; this script
 * keeps the smaller Apple, Android and maskable variants in step with it.
 *
 *   node scripts/make-icons.mjs
 */
import { deflateSync, inflateSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const outDir = path.resolve('web/public/icons');
const sourcePath = path.join(outDir, 'icon-512.png');

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function png(width, height, pixels) {
  const raw = Buffer.alloc(height * (width * 4 + 1));
  let offset = 0;
  for (let y = 0; y < height; y++) {
    raw[offset++] = 0;
    pixels.copy(raw, offset, y * width * 4, (y + 1) * width * 4);
    offset += width * 4;
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePng(buf) {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (!signature.every((value, index) => buf[index] === value)) throw new Error('Not a PNG file');
  let offset = 8;
  let width;
  let height;
  const idat = [];
  while (offset < buf.length) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + length);
    offset += length + 12;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const bitDepth = data[8];
      const colorType = data[9];
      const interlace = data[12];
      if (bitDepth !== 8 || colorType !== 6 || interlace !== 0) {
        throw new Error('Expected an 8-bit RGBA, non-interlaced PNG');
      }
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  if (!width || !height || idat.length === 0) throw new Error('PNG is missing its pixels');

  const compressed = Buffer.concat(idat);
  const raw = inflateSync(compressed);
  const bpp = 4;
  const stride = width * bpp;
  const pixels = Buffer.alloc(stride * height);
  let source = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[source++];
    const row = y * stride;
    const prev = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[source++];
      const left = x >= bpp ? pixels[row + x - bpp] : 0;
      const up = y > 0 ? pixels[prev + x] : 0;
      const upperLeft = y > 0 && x >= bpp ? pixels[prev + x - bpp] : 0;
      let reconstructed;
      switch (filter) {
        case 0:
          reconstructed = value;
          break;
        case 1:
          reconstructed = value + left;
          break;
        case 2:
          reconstructed = value + up;
          break;
        case 3:
          reconstructed = value + Math.floor((left + up) / 2);
          break;
        case 4:
          reconstructed = value + paeth(left, up, upperLeft);
          break;
        default:
          throw new Error(`Unsupported PNG filter ${filter}`);
      }
      pixels[row + x] = reconstructed & 0xff;
    }
  }
  return { width, height, pixels };
}

/** Area-average downscale, premultiplying alpha so transparent edges stay clean. */
function resize(source, width, height) {
  const out = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = (y * source.height) / height;
    const y1 = ((y + 1) * source.height) / height;
    const sy0 = Math.floor(y0);
    const sy1 = Math.ceil(y1);
    for (let x = 0; x < width; x++) {
      const x0 = (x * source.width) / width;
      const x1 = ((x + 1) * source.width) / width;
      const sx0 = Math.floor(x0);
      const sx1 = Math.ceil(x1);
      let count = 0;
      let alphaSum = 0;
      let redSum = 0;
      let greenSum = 0;
      let blueSum = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        for (let sx = sx0; sx < sx1; sx++) {
          const index = (sy * source.width + sx) * 4;
          const alpha = source.pixels[index + 3];
          alphaSum += alpha;
          redSum += source.pixels[index] * alpha;
          greenSum += source.pixels[index + 1] * alpha;
          blueSum += source.pixels[index + 2] * alpha;
          count++;
        }
      }
      const target = (y * width + x) * 4;
      out[target + 3] = Math.round(alphaSum / count);
      if (alphaSum > 0) {
        out[target] = Math.round(redSum / alphaSum);
        out[target + 1] = Math.round(greenSum / alphaSum);
        out[target + 2] = Math.round(blueSum / alphaSum);
      }
    }
  }
  return out;
}

const source = decodePng(readFileSync(sourcePath));
const writeSize = (size, name) => {
  writeFileSync(path.join(outDir, name), png(size, size, resize(source, size, size)));
  console.log(`${name}  ${size}x${size}`);
};

writeSize(192, 'icon-192.png');
writeSize(180, 'apple-touch-icon.png');

// Maskable icons are cropped to a shape, so keep the artwork inside the safe
// zone and give it an opaque navy field instead of transparent corners.
const maskSize = 410;
const mask = resize(source, maskSize, maskSize);
const canvas = Buffer.alloc(512 * 512 * 4);
for (let i = 0; i < canvas.length; i += 4) {
  canvas[i] = 10;
  canvas[i + 1] = 20;
  canvas[i + 2] = 53;
  canvas[i + 3] = 255;
}
const inset = (512 - maskSize) / 2;
for (let y = 0; y < maskSize; y++) {
  for (let x = 0; x < maskSize; x++) {
    const from = (y * maskSize + x) * 4;
    const to = ((y + inset) * 512 + x + inset) * 4;
    const alpha = mask[from + 3] / 255;
    canvas[to] = Math.round(mask[from] * alpha + canvas[to] * (1 - alpha));
    canvas[to + 1] = Math.round(mask[from + 1] * alpha + canvas[to + 1] * (1 - alpha));
    canvas[to + 2] = Math.round(mask[from + 2] * alpha + canvas[to + 2] * (1 - alpha));
  }
}
writeFileSync(path.join(outDir, 'maskable-512.png'), png(512, 512, canvas));
console.log('maskable-512.png  512x512');
console.log(`canonical icon: ${sourcePath}`);
