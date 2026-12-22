/**
 * Pixel helpers for Draw (Properties → Modify): RGBA words, hex, and exact PNGs.
 *
 * Colors are full RGBA words, so semi-transparent pixels keep their alpha. The
 * result is encoded straight from the RGBA buffer (see encodePngExact), never
 * through a canvas, so untouched pixels stay byte-identical.
 */

export type DraftMode = 'composite' | 'original' | 'edits' | 'mask';
export interface SummaryRow { word: number; added: number; removed: number; after: number }

// A word is the pixel's 4 bytes read as a little-endian Uint32: 0xAABBGGRR.
const LITTLE = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

export function rgbaToWord(r: number, g: number, b: number, a = 255): number {
  return LITTLE
    ? ((a << 24) | (b << 16) | (g << 8) | r) >>> 0
    : ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
}

export function wordToRgba(word: number): [number, number, number, number] {
  const bytes = new Uint8Array(new Uint32Array([word]).buffer);
  return [bytes[0], bytes[1], bytes[2], bytes[3]];
}

const hex2 = (n: number) => n.toString(16).padStart(2, '0').toUpperCase();

/** "#RRGGBB" for opaque colors, "#RRGGBBAA" when the color is translucent. */
export function wordToHex(word: number): string {
  const [r, g, b, a] = wordToRgba(word);
  return '#' + hex2(r) + hex2(g) + hex2(b) + (a === 255 ? '' : hex2(a));
}

/** Opaque CSS color for swatches, ignoring alpha. */
export function wordToCss(word: number): string {
  const [r, g, b, a] = wordToRgba(word);
  return a === 255 ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${(a / 255).toFixed(3)})`;
}

/** Accepts RRGGBB or RRGGBBAA with an optional leading #. */
export function hexToWord(value: string): number | null {
  const match = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(String(value || '').trim());
  if (!match) return null;
  const n = parseInt(match[1], 16);
  const a = match[2] ? parseInt(match[2], 16) : 255;
  if (a === 0) return null;
  return rgbaToWord((n >> 16) & 255, (n >> 8) & 255, n & 255, a);
}

export const alphaOf = (word: number) => wordToRgba(word)[3];

/** Decode a layer's data URI to RGBA at its native size. */
export async function loadLayerPixels(dataUrl: string, width: number, height: number): Promise<Uint8ClampedArray> {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = dataUrl;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, width, height).data;
}

// ── Exact PNG encoder ───────────────────────────────────────────────────
// Writes 8-bit RGBA with no filtering and zlib deflate from the browser's
// CompressionStream, so stored pixels are exactly the draft's bytes.
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, crc = 0xffffffff): number {
  for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return crc;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, (crc32(out.subarray(4, 8 + data.length)) ^ 0xffffffff) >>> 0);
  return out;
}

async function deflate(raw: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([raw.buffer as ArrayBuffer]).stream().pipeThrough(new CompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + 0x8000)));
  }
  return btoa(binary);
}

export async function encodePngExact(rgba: Uint8ClampedArray, width: number, height: number): Promise<string> {
  if (typeof CompressionStream === 'undefined') {
    // Older browsers: same canvas pipeline as the rest of the app.
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
    return canvas.toDataURL('image/png');
  }
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', await deflate(raw)),
    chunk('IEND', new Uint8Array(0)),
  ];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const png = new Uint8Array(total);
  let at = 0;
  for (const part of parts) { png.set(part, at); at += part.length; }
  return 'data:image/png;base64,' + bytesToBase64(png);
}
