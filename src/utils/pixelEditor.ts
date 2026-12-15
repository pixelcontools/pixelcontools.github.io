/**
 * Pixel editor core for "Edit pixels" (Properties → Modify).
 *
 * Ported from the GeoPixelcons Ghost++ template editor (geopixelcons-library
 * PR #111, gpp-template-editor.js @ a8d81de). Differences for PixelconTools:
 * - Colors are full RGBA words, so semi-transparent pixels keep their alpha.
 *   Painted colors are opaque unless picked from a semi-transparent pixel.
 * - The result is encoded straight from the RGBA buffer (see encodePngExact),
 *   never through a canvas, so untouched pixels stay byte-identical.
 */

export type EditorTool = 'pencil' | 'eraser' | 'fill' | 'picker' | 'line' | 'rectangle' | 'pan';
export type DraftMode = 'composite' | 'original' | 'edits' | 'mask';
export interface BrushPoint { x: number; y: number }
export interface Brush { size: number; points: BrushPoint[] }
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

export interface PixelDraft {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
  readonly counts: Map<number, number>;
  readonly dirty: boolean;
  readonly changed: number;
  readonly revision: number;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  wordAt(x: number, y: number): number;
  draw(tool: EditorTool, from: BrushPoint, to: BrushPoint, brush: BrushPoint[], color: number, filled: boolean): void;
  fill(x: number, y: number, color: number): void;
  revert(): void;
  finish(): void;
  travel(back: boolean): void;
  render(ctx: CanvasRenderingContext2D, mode: DraftMode, reset?: boolean): void;
  highlight(output: Uint32Array, word: number, mode: DraftMode): void;
  summary(): SummaryRow[];
  editCounts(): Map<number, number>;
  composite(): ImageData;
}

/**
 * The draft owns its pixels. A stroke snapshots only the 256-pixel blocks it
 * touches, and swapping those blocks back gives both undo and redo.
 */
export function createPixelDraft(source: Uint8ClampedArray, width: number, height: number): PixelDraft {
  const rgba = new Uint8ClampedArray(source);
  const pixels = new Uint32Array(rgba.buffer, rgba.byteOffset, width * height);
  // Every fully transparent pixel is the same "empty" value.
  for (let i = 0; i < pixels.length; i++) if (!alphaOf(pixels[i])) pixels[i] = 0;
  const original = pixels.slice();
  const block = 256;
  const undo: Map<number, Uint32Array>[] = [], redo: Map<number, Uint32Array>[] = [];
  const counts = new Map<number, number>();
  for (const word of pixels) if (word) counts.set(word, (counts.get(word) || 0) + 1);
  let historyBytes = 0, changed = 0, revision = 0;
  let changes = new Map<number, Uint32Array>();
  let left = width, right = -1, top = height, bottom = -1;

  function replace(i: number, value: number) {
    const old = pixels[i];
    if (old === value) return;
    if (old) counts.set(old, (counts.get(old) || 0) - 1);
    if (value) counts.set(value, (counts.get(value) || 0) + 1);
    changed += Number(original[i] === old) - Number(original[i] === value);
    pixels[i] = value;
  }

  function paint(x: number, y: number, color: number) {
    const i = y * width + x;
    if (pixels[i] === color) return;
    const offset = i - (i % block);
    if (!changes.has(offset)) changes.set(offset, pixels.slice(offset, offset + block));
    replace(i, color);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }

  function dirtyAll() {
    left = top = 0;
    right = width - 1;
    bottom = height - 1;
  }

  function swap(entry: Map<number, Uint32Array>, reverse: boolean) {
    for (const [offset, before] of entry) {
      if (reverse) entry.set(offset, pixels.slice(offset, offset + block));
      for (let i = 0; i < before.length; i++) replace(offset + i, before[i]);
    }
    dirtyAll();
  }

  function finish() {
    if (!changes.size) return;
    revision++;
    redo.length = 0;
    undo.push(changes);
    historyBytes += changes.size * block * 4;
    changes = new Map();
    while (undo.length > 1 && (historyBytes > 32 * 1024 * 1024 || undo.length > 100)) {
      historyBytes -= undo.shift()!.size * block * 4;
    }
  }

  function travel(back: boolean) {
    const entry = (back ? undo : redo).pop();
    if (!entry) return;
    revision++;
    swap(entry, true);
    historyBytes += (back ? -1 : 1) * entry.size * block * 4;
    (back ? redo : undo).push(entry);
  }

  function revert() {
    if (changes.size) swap(changes, false);
    changes.clear();
  }

  // Walk horizontal spans, queuing just one seed per adjacent run.
  function fill(x: number, y: number, color: number) {
    const target = pixels[y * width + x];
    if (target === color) return;
    const stack = [y * width + x];
    while (stack.length) {
      const seed = stack.pop()!;
      if (pixels[seed] !== target) continue;
      const row = Math.floor(seed / width);
      let start = seed % width;
      while (start && pixels[row * width + start - 1] === target) start--;
      let above = false, below = false;
      for (let col = start; col < width; col++) {
        const i = row * width + col;
        if (pixels[i] !== target) break;
        paint(col, row, color);
        const up = row > 0 && pixels[i - width] === target;
        const down = row < height - 1 && pixels[i + width] === target;
        if (up && !above) stack.push(i - width);
        if (down && !below) stack.push(i + width);
        above = up;
        below = down;
      }
    }
  }

  function draw(tool: EditorTool, from: BrushPoint, to: BrushPoint, brush: BrushPoint[], color: number, filled: boolean) {
    function stamp(x: number, y: number) {
      if (tool !== 'pencil') {
        if (x >= 0 && x < width && y >= 0 && y < height) paint(x, y, color);
        return;
      }
      // Brush offsets use the site's center-relative coordinates (Y up).
      for (const offset of brush) {
        const col = x + offset.x, row = y - offset.y;
        if (col >= 0 && col < width && row >= 0 && row < height) paint(col, row, color);
      }
    }
    function line(x: number, y: number, endX: number, endY: number) {
      const dx = endX - x, dy = endY - y;
      const steps = Math.max(Math.abs(dx), Math.abs(dy));
      stamp(x, y);
      for (let i = 1; i <= steps; i++) stamp(x + Math.round(dx * i / steps), y + Math.round(dy * i / steps));
    }
    if (tool === 'rectangle' && filled) {
      for (let row = Math.min(from.y, to.y); row <= Math.max(from.y, to.y); row++) line(from.x, row, to.x, row);
    } else if (tool === 'rectangle') {
      line(from.x, from.y, to.x, from.y);
      line(from.x, to.y, to.x, to.y);
      line(from.x, from.y, from.x, to.y);
      line(to.x, from.y, to.x, to.y);
    } else {
      line(from.x, from.y, to.x, to.y);
    }
  }

  const image = new ImageData(rgba, width, height);
  const green = rgbaToWord(0, 255, 0), red = rgbaToWord(255, 0, 0), white = rgbaToWord(255, 255, 255);
  let alternate: ImageData | null = null, display: Uint32Array | null = null;
  function render(ctx: CanvasRenderingContext2D, mode: DraftMode, reset = false) {
    if (reset) dirtyAll();
    if (right < left) return;
    if (mode !== 'composite') {
      if (!alternate) {
        alternate = new ImageData(width, height);
        display = new Uint32Array(alternate.data.buffer);
      }
      for (let y = top; y <= bottom; y++) {
        for (let i = y * width + left; i <= y * width + right; i++) {
          const same = original[i] === pixels[i];
          if (mode === 'mask') display![i] = same ? white : pixels[i] ? green : red;
          else if (mode === 'original') display![i] = original[i];
          else display![i] = same ? 0 : pixels[i];
        }
      }
    }
    ctx.putImageData(mode === 'composite' ? image : alternate!, 0, 0, left, top, right - left + 1, bottom - top + 1);
    left = width; top = height; right = bottom = -1;
  }

  // Count both directions. Swapping two colors can leave both totals unchanged.
  function summary(): SummaryRow[] {
    const rows = new Map<number, SummaryRow>();
    const row = (word: number) => {
      let entry = rows.get(word);
      if (!entry) rows.set(word, entry = { word, added: 0, removed: 0, after: counts.get(word) || 0 });
      return entry;
    };
    for (let i = 0; i < pixels.length; i++) {
      if (original[i] === pixels[i]) continue;
      if (original[i]) row(original[i]).removed++;
      if (pixels[i]) row(pixels[i]).added++;
    }
    return Array.from(rows.values());
  }

  // Colors on the edit layer: every painted pixel that differs from the
  // original, whether or not the color already existed in the image.
  let editCache: Map<number, number> | null = null, editRevision = -1;
  function editCounts() {
    if (editCache && editRevision === revision) return editCache;
    const out = new Map<number, number>();
    for (let i = 0; i < pixels.length; i++) {
      const word = pixels[i];
      if (!word || original[i] === word) continue;
      out.set(word, (out.get(word) || 0) + 1);
    }
    editCache = out;
    editRevision = revision;
    return out;
  }

  return {
    width, height, rgba, counts,
    get dirty() { return changed !== 0; },
    get changed() { return changed; },
    get revision() { return revision; },
    get canUndo() { return undo.length > 0; },
    get canRedo() { return redo.length > 0; },
    wordAt: (x, y) => pixels[y * width + x],
    draw, fill, revert, finish, travel, render, summary, editCounts,
    highlight(output, word, mode) {
      // Match the palette's exact RGBA entries, including partial transparency.
      const source = mode === 'original' || mode === 'edits' ? display! : pixels;
      const cyan = rgbaToWord(0, 255, 255, 160), dim = rgbaToWord(0, 0, 0, 120);
      for (let i = 0; i < source.length; i++) {
        output[i] = !source[i] ? 0 : source[i] === word ? cyan : dim;
      }
    },
    composite: () => image,
  };
}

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
