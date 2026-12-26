/**
 * Draw engine: the document behind Properties → Modify → Draw.
 *
 * One project layer is opened as a small layered document. Layers hold RGBA
 * words (0xAABBGGRR, little-endian), and the flattened result is what Apply
 * writes back. Everything here is free of the DOM except render().
 *
 * Edits are tracked in 64 × 64 tiles: a tile is copied the first time an
 * action touches it, which gives live previews (revert, then draw again), undo
 * and redo, and lets only the touched tiles be recomposed and repainted.
 */
import type { DraftMode, SummaryRow } from './drawPixels';

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }
export type SelectMode = 'replace' | 'add' | 'subtract' | 'intersect';
export type ShapeKind = 'rectangle' | 'ellipse' | 'triangle' | 'diamond' | 'hexagon' | 'star';
export type TransformKind = 'flipH' | 'flipV' | 'rotateCW' | 'rotateCCW';
/** One byte per pixel, 1 = selected. Never changed in place once selected. */
export type Mask = Uint8Array;

export interface DrawLayer {
  readonly id: number;
  readonly name: string;
  readonly visible: boolean;
  readonly locked: boolean;
  readonly opacity: number; // 0–1
  readonly pixels: Uint32Array;
}

export interface PaintOptions {
  density: number; // 1–100, ordered dither
  mirrorX: boolean;
  mirrorY: boolean;
  lockAlpha: boolean; // keep every pixel's transparency as it is
}

export interface MatchOptions { tolerance: number; contiguous: boolean; allLayers: boolean }

export interface GradientOptions {
  kind: 'linear' | 'radial';
  colors: number[];
  steps: number; // 0 = smooth
  dither: boolean;
  palette: number[] | null; // only use these colors
}

export interface Clip extends Rect { words: Uint32Array }

interface LayerState { layers: readonly DrawLayer[]; active: number }
interface Entry {
  kind: string;
  bytes: number;
  pixels?: Uint32Array;
  tiles?: Map<number, Uint32Array>;
  mask?: [Mask | null, Mask | null];
  state?: [LayerState, LayerState];
}

const TILE = 64;
const HISTORY_BYTES = 192 * 1024 * 1024;
const HISTORY_STEPS = 200;
export const MAX_LAYERS = 32;

const pack = (r: number, g: number, b: number, a: number) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;

/** 8 × 8 ordered dither thresholds, 0–63. */
const BAYER = (() => {
  let m = [[0]];
  while (m.length < 8) {
    const n = m.length;
    m = Array.from({ length: n * 2 }, (_, y) => Array.from({ length: n * 2 }, (_, x) =>
      4 * m[y % n][x % n] + [[0, 2], [3, 1]][Math.floor(y / n)][Math.floor(x / n)]));
  }
  return m;
})();
const threshold = (x: number, y: number) => (BAYER[y & 7][x & 7] + 0.5) / 64;

/** Largest difference in any channel, 0–255. Clear pixels only match clear ones. */
export function colorDistance(a: number, b: number): number {
  if (a === b) return 0;
  if (!a || !b) return 256;
  return Math.max(
    Math.abs((a & 255) - (b & 255)),
    Math.abs(((a >>> 8) & 255) - ((b >>> 8) & 255)),
    Math.abs(((a >>> 16) & 255) - ((b >>> 16) & 255)),
    Math.abs((a >>> 24) - (b >>> 24)),
  );
}

function nearest(word: number, palette: number[]): number {
  const r = word & 255, g = (word >>> 8) & 255, b = (word >>> 16) & 255;
  let best = palette[0], least = Infinity;
  for (const p of palette) {
    // Weighted RGB ("redmean"): close to how different two colors look.
    const pr = p & 255, mean = (r + pr) / 2;
    const dr = r - pr, dg = g - ((p >>> 8) & 255), db = b - ((p >>> 16) & 255);
    const d = (2 + mean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - mean) / 256) * db * db;
    if (d < least) { least = d; best = p; }
  }
  return best;
}

/** Brush footprint around the pointer, Y down. */
export function brushPoints(size: number, round: boolean): Point[] {
  const n = Math.max(1, Math.round(size)), from = -Math.floor((n - 1) / 2) - (n % 2 ? 0 : 1);
  const c = from + (n - 1) / 2, limit = (n / 2 - 0.1) ** 2;
  const out: Point[] = [];
  for (let y = from; y < from + n; y++) {
    for (let x = from; x < from + n; x++) {
      if (!round || n < 3 || (x - c) ** 2 + (y - c) ** 2 <= limit) out.push({ x, y });
    }
  }
  return out;
}

function linePoints(a: Point, b: Point, visit: (x: number, y: number) => void) {
  const dx = b.x - a.x, dy = b.y - a.y, steps = Math.max(Math.abs(dx), Math.abs(dy));
  visit(a.x, a.y);
  for (let i = 1; i <= steps; i++) visit(a.x + Math.round(dx * i / steps), a.y + Math.round(dy * i / steps));
}

const CORNERS: Partial<Record<ShapeKind, [number, number][]>> = {
  triangle: [[0.5, 0], [1, 1], [0, 1]],
  diamond: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]],
  hexagon: [[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]],
  star: Array.from({ length: 10 }, (_, i): [number, number] => {
    const r = i % 2 ? 0.19 : 0.5, a = Math.PI * i / 5;
    return [0.5 + r * Math.sin(a) / 0.951, (0.5 - r * Math.cos(a)) / 0.9045];
  }),
};

/** Even-odd fill at pixel centers plus the edges, in a w × h box. */
function polygonMask(points: Point[], w: number, h: number): Mask {
  const out = new Uint8Array(w * h);
  const plot = (x: number, y: number) => { if (x >= 0 && x < w && y >= 0 && y < h) out[y * w + x] = 1; };
  for (let y = 0; y < h; y++) {
    const hits: number[] = [];
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      if ((a.y <= y) !== (b.y <= y)) hits.push(a.x + (y - a.y) * (b.x - a.x) / (b.y - a.y));
    }
    hits.sort((p, q) => p - q);
    for (let i = 0; i + 1 < hits.length; i += 2) {
      for (let x = Math.max(0, Math.ceil(hits[i])); x <= Math.min(w - 1, hits[i + 1]); x++) out[y * w + x] = 1;
    }
  }
  points.forEach((p, i) => linePoints(p, points[(i + 1) % points.length], plot));
  return out;
}

/** A filled shape that touches all four sides of its w × h box. */
export function shapeMask(kind: ShapeKind, w: number, h: number): Mask {
  if (kind === 'rectangle') return new Uint8Array(w * h).fill(1);
  const corners = CORNERS[kind];
  if (corners) {
    return polygonMask(corners.map(([x, y]) => ({ x: Math.round(x * (w - 1)), y: Math.round(y * (h - 1)) })), w, h);
  }
  const out = new Uint8Array(w * h);
  const cx = (w - 1) / 2, cy = (h - 1) / 2, rx = w > 2 ? w / 2 - 0.1 : w / 2, ry = h > 2 ? h / 2 - 0.1 : h / 2;
  for (let y = 0; y < h; y++) {
    const half = Math.max(w % 2 ? 0 : 0.5, rx * Math.sqrt(Math.max(0, 1 - ((y - cy) / ry) ** 2)));
    out.fill(1, y * w + Math.ceil(cx - half), y * w + Math.floor(cx + half) + 1);
  }
  return out;
}

/**
 * SVG path around a mask, in pixel units. Null when the outline is too
 * detailed to draw smoothly; tint the selection instead.
 */
export function maskOutline(
  mask: Mask, w: number, h: number, limit = 40000, box: Rect = { x: 0, y: 0, w, h },
): string | null {
  const out: string[] = [], right = box.x + box.w, bottom = box.y + box.h;
  const at = (x: number, y: number) => (x >= 0 && x < w && y >= 0 && y < h ? mask[y * w + x] : 0);
  for (let y = box.y; y <= bottom; y++) {
    for (let x = box.x; x < right; x++) {
      if (at(x, y - 1) === at(x, y)) continue;
      const start = x;
      while (x < right && at(x, y - 1) !== at(x, y)) x++;
      out.push(`M${start} ${y}H${x}`);
    }
    if (out.length > limit) return null;
  }
  for (let x = box.x; x <= right; x++) {
    for (let y = box.y; y < bottom; y++) {
      if (at(x - 1, y) === at(x, y)) continue;
      const start = y;
      while (y < bottom && at(x - 1, y) !== at(x, y)) y++;
      out.push(`M${x} ${start}V${y}`);
    }
    if (out.length > limit) return null;
  }
  return out.join('');
}

export type DrawDoc = ReturnType<typeof createDrawDoc>;

/** `edits` starts with an empty "Edits" layer on top, so the original stays as it was. */
export function createDrawDoc(source: Uint8ClampedArray, width: number, height: number, edits = false) {
  const size = width * height;
  const base = new Uint32Array(new Uint8ClampedArray(source).buffer);
  // Every fully transparent pixel is the same "empty" value.
  for (let i = 0; i < size; i++) if (!(base[i] >>> 24)) base[i] = 0;
  const original = base.slice();
  const flat = base.slice(); // all visible layers combined
  const rgba = new Uint8ClampedArray(flat.buffer);
  const tilesX = Math.ceil(width / TILE), tilesY = Math.ceil(height / TILE);

  let nextId = 2;
  let layers: readonly DrawLayer[] = [{ id: 1, name: 'Original', visible: true, locked: false, opacity: 1, pixels: base }];
  let active = 1;
  if (edits) {
    active = nextId++;
    layers = [...layers, { id: active, name: 'Edits', visible: true, locked: false, opacity: 1, pixels: new Uint32Array(size) }];
  }
  let mask: Mask | null = null;
  let bounds: Rect | null | undefined; // undefined = not measured yet
  let paintWords: readonly number[] = []; // colors in the paint mask
  let paintMask: Uint32Array | null = null; // which of them each paintable pixel had
  const options: PaintOptions = { density: 100, mirrorX: false, mirrorY: false, lockAlpha: false };

  const counts = new Map<number, number>();
  for (const word of flat) if (word) counts.set(word, (counts.get(word) || 0) + 1);
  let changed = 0, revision = 0;

  // ── Tiles ─────────────────────────────────────────────────────────────
  const stale = new Set<number>(); // need recomposing
  const unseen = new Set<number>(); // need repainting on screen
  let tiles = new Map<number, Uint32Array>(); // this action's untouched copies
  let target: Uint32Array = base; // the pixels this action edits

  function tileBox(key: number) {
    const x = (key % tilesX) * TILE, y = Math.floor(key / tilesX) * TILE;
    return { x, y, w: Math.min(TILE, width - x), h: Math.min(TILE, height - y) };
  }
  function copyTile(pixels: Uint32Array, key: number) {
    const { x, y, w, h } = tileBox(key), out = new Uint32Array(w * h);
    for (let r = 0; r < h; r++) out.set(pixels.subarray((y + r) * width + x, (y + r) * width + x + w), r * w);
    return out;
  }
  function putTile(pixels: Uint32Array, key: number, data: Uint32Array) {
    const { x, y, w, h } = tileBox(key);
    for (let r = 0; r < h; r++) pixels.set(data.subarray(r * w, (r + 1) * w), (y + r) * width + x);
    stale.add(key);
  }
  const staleAll = () => { for (let k = 0; k < tilesX * tilesY; k++) stale.add(k); };

  /** Write one pixel of the active layer, ignoring the selection. */
  function set(x: number, y: number, word: number) {
    const i = y * width + x;
    if (target[i] === word) return;
    const key = ((y / TILE) | 0) * tilesX + ((x / TILE) | 0);
    if (!tiles.has(key)) tiles.set(key, copyTile(target, key));
    target[i] = word;
    stale.add(key);
  }
  /** Does another visible layer have something here? */
  const elsewhere = (i: number) => layers.some(l => l.id !== active && l.visible && l.opacity > 0 && l.pixels[i]);
  /** Write one pixel, respecting the canvas edge, selection, paint mask and alpha lock. */
  function put(x: number, y: number, word: number) {
    if (x < 0 || x >= width || y < 0 || y >= height) return;
    const i = y * width + x;
    if (mask && !mask[i]) return;
    if (paintMask && !paintMask[i]) return;
    // Judged by the visible picture, so it also works on an empty layer above it.
    if (options.lockAlpha && !(word ? target[i] || flat[i] : elsewhere(i))) return;
    if (options.lockAlpha && word) {
      const own = target[i];
      if (own) word = ((word & 0xffffff) | (own & 0xff000000)) >>> 0;
      else if (flat[i] >>> 24 !== 255) return; // painting above a soft pixel would make it more solid
    }
    set(x, y, word);
  }

  // ── Flattening ────────────────────────────────────────────────────────
  function blend(stack: DrawLayer[], i: number): number {
    let r = 0, g = 0, b = 0, a = 0, only = 0, used = 0;
    for (const layer of stack) { // top first
      const word = layer.pixels[i];
      if (!word) continue;
      const alpha = (word >>> 24) * layer.opacity;
      if (!used && alpha === 255) return word;
      if (!alpha) continue;
      only = !used && layer.opacity === 1 ? word : 0;
      used++;
      const share = alpha * (1 - a / 255);
      r += (word & 255) * share; g += ((word >>> 8) & 255) * share; b += ((word >>> 16) & 255) * share;
      a += share;
      if (a > 254.99) break;
    }
    if (only) return only; // a single layer keeps its exact bytes
    const alpha = Math.round(a);
    return alpha ? pack(Math.round(r / a), Math.round(g / a), Math.round(b / a), alpha) : 0;
  }
  function flush() {
    if (!stale.size) return;
    const stack = layers.filter(l => l.visible && l.opacity > 0).reverse();
    for (const key of stale) {
      const { x, y, w, h } = tileBox(key);
      for (let row = y; row < y + h; row++) {
        for (let i = row * width + x, end = i + w; i < end; i++) {
          const old = flat[i], word = blend(stack, i);
          if (old === word) continue;
          if (old) {
            const n = counts.get(old)! - 1;
            if (n) counts.set(old, n); else counts.delete(old);
          }
          if (word) counts.set(word, (counts.get(word) || 0) + 1);
          changed += Number(original[i] === old) - Number(original[i] === word);
          flat[i] = word;
        }
      }
      unseen.add(key);
    }
    stale.clear();
  }

  // ── History ───────────────────────────────────────────────────────────
  const undo: Entry[] = [], redo: Entry[] = [];
  let bytes = 0;
  let maskBefore: Mask | null | undefined, stateBefore: LayerState | undefined;

  function setMask(next: Mask | null) {
    if (maskBefore === undefined) maskBefore = mask;
    mask = next && next.includes(1) ? next : null;
    bounds = undefined;
  }
  /** `redraw` is false when the picture stays the same, such as for a new name. */
  function setLayers(next: readonly DrawLayer[], nextActive = active, redraw = true) {
    stateBefore ??= { layers, active };
    layers = next;
    active = nextActive;
    if (redraw) staleAll();
  }
  function restore(state: LayerState) {
    layers = state.layers;
    active = state.active;
    staleAll();
  }

  /** Throw away everything since the last finish(). */
  function revert() {
    for (const [key, data] of tiles) putTile(target, key, data);
    tiles.clear();
    if (maskBefore !== undefined) { mask = maskBefore; bounds = undefined; }
    if (stateBefore) restore(stateBefore);
    maskBefore = undefined;
    stateBefore = undefined;
  }

  /** Record the current action as one undo step. Same `merge` keys combine. */
  function finish(kind = 'edit', merge = false) {
    const entry: Entry = { kind, bytes: 0 };
    if (tiles.size) {
      entry.pixels = target;
      entry.tiles = tiles;
      entry.bytes += tiles.size * TILE * TILE * 4;
    }
    if (maskBefore !== undefined && maskBefore !== mask) {
      entry.mask = [maskBefore, mask];
      entry.bytes += size;
    }
    if (stateBefore) {
      const known = new Set(stateBefore.layers.map(l => l.pixels));
      entry.state = [stateBefore, { layers, active }];
      entry.bytes += layers.filter(l => !known.has(l.pixels)).length * size * 4;
    }
    tiles = new Map();
    maskBefore = undefined;
    stateBefore = undefined;
    if (!entry.tiles && !entry.mask && !entry.state) return false;
    revision++;
    for (const gone of redo.splice(0)) bytes -= gone.bytes;
    const last = undo[undo.length - 1];
    if (merge && last?.kind === kind && last.state && entry.state && !last.tiles && !entry.tiles) {
      last.state[1] = entry.state[1];
      return true;
    }
    undo.push(entry);
    bytes += entry.bytes;
    while (undo.length > 1 && (bytes > HISTORY_BYTES || undo.length > HISTORY_STEPS)) bytes -= undo.shift()!.bytes;
    return true;
  }

  function travel(back: boolean) {
    const entry = (back ? undo : redo).pop();
    if (!entry) return;
    revision++;
    if (entry.tiles) {
      for (const [key, data] of entry.tiles) {
        entry.tiles.set(key, copyTile(entry.pixels!, key));
        putTile(entry.pixels!, key, data);
      }
    }
    if (entry.mask) { mask = entry.mask[back ? 0 : 1]; bounds = undefined; }
    if (entry.state) restore(entry.state[back ? 0 : 1]);
    (back ? redo : undo).push(entry);
  }

  // ── Selection ─────────────────────────────────────────────────────────
  const current = () => layers.find(l => l.id === active)!;

  function measure(test: (i: number) => unknown): Rect | null {
    let x0 = width, x1 = -1, y0 = height, y1 = -1;
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i++) {
        if (!test(i)) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }
  function selectionBounds(): Rect | null {
    if (bounds === undefined) { const m = mask; bounds = m ? measure(i => m[i]) : null; }
    return bounds;
  }
  function select(next: Mask | null, mode: SelectMode = 'replace', commit = true) {
    if (next && mode !== 'replace') {
      const old = mask, out = new Uint8Array(size);
      for (let i = 0; i < size; i++) {
        const had = old ? old[i] : 0;
        out[i] = mode === 'add' ? had | next[i] : mode === 'subtract' ? (old ? had : 1) & (next[i] ^ 1) : had & next[i];
      }
      next = out;
    }
    setMask(next);
    if (commit) finish('select');
  }
  /** Place a small mask on the canvas. */
  function placeMask(shape: Mask, box: Rect): Mask {
    const out = new Uint8Array(size);
    for (let y = Math.max(0, box.y); y < Math.min(height, box.y + box.h); y++) {
      for (let x = Math.max(0, box.x); x < Math.min(width, box.x + box.w); x++) {
        out[y * width + x] = shape[(y - box.y) * box.w + x - box.x];
      }
    }
    return out;
  }
  function boxOf(a: Point, b: Point): Rect {
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 };
  }
  /**
   * Select a drawn area. `painted` leaves out pixels that are empty on the
   * active layer. Returns why nothing was there to select, or ''.
   */
  function selectArea(area: Mask, mode: SelectMode, painted: boolean): string {
    const pixels = current().pixels, hit = painted ? area.map((v, i) => (v && pixels[i] ? 1 : 0)) : area;
    if (hit.includes(1)) { select(hit, mode); return ''; }
    if (mode === 'replace' || mode === 'intersect') select(null);
    return nothing('select', area);
  }
  function selectShape(kind: 'rectangle' | 'ellipse', a: Point, b: Point, mode: SelectMode, painted = false) {
    const box = boxOf(a, b);
    return selectArea(placeMask(shapeMask(kind, box.w, box.h), box), mode, painted);
  }
  function selectLasso(points: Point[], mode: SelectMode, painted = false) {
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const lo = xs.reduce((a, b) => Math.min(a, b)), top = ys.reduce((a, b) => Math.min(a, b));
    const box = { x: lo, y: top, w: xs.reduce((a, b) => Math.max(a, b)) - lo + 1, h: ys.reduce((a, b) => Math.max(a, b)) - top + 1 };
    return selectArea(placeMask(polygonMask(points.map(p => ({ x: p.x - lo, y: p.y - top })), box.w, box.h), box), mode, painted);
  }
  /** Pixels like the one at (x, y): touching it, or anywhere. */
  function matchMask(x: number, y: number, { tolerance, contiguous, allLayers }: MatchOptions): Mask {
    flush();
    const pixels = allLayers ? flat : current().pixels;
    const from = pixels[y * width + x], out = new Uint8Array(size);
    const like = (word: number) => word === from || colorDistance(word, from) <= tolerance;
    if (!contiguous) {
      for (let i = 0; i < size; i++) if (like(pixels[i])) out[i] = 1;
      return out;
    }
    // Walk horizontal spans, queuing just one seed per adjacent run.
    const stack = [y * width + x];
    while (stack.length) {
      const seed = stack.pop()!;
      if (out[seed]) continue;
      const row = Math.floor(seed / width) * width;
      let i = seed;
      while (i > row && !out[i - 1] && like(pixels[i - 1])) i--;
      let above = false, below = false;
      for (; i < row + width && !out[i] && like(pixels[i]); i++) {
        out[i] = 1;
        const up = i >= width && !out[i - width] && like(pixels[i - width]);
        const down = i < size - width && !out[i + width] && like(pixels[i + width]);
        if (up && !above) stack.push(i - width);
        if (down && !below) stack.push(i + width);
        above = up;
        below = down;
      }
    }
    return out;
  }
  function selectColor(word: number, tolerance: number, mode: SelectMode, allLayers: boolean) {
    flush();
    const pixels = allLayers ? flat : current().pixels, out = new Uint8Array(size);
    for (let i = 0; i < size; i++) if (pixels[i] && colorDistance(pixels[i], word) <= tolerance) out[i] = 1;
    select(out, mode);
  }
  function invertSelection() {
    const old = mask;
    if (!old) return;
    select(old.map(v => v ^ 1));
  }
  /** Grow (n > 0) or shrink (n < 0) by whole pixels. */
  function growSelection(n: number) {
    if (!mask) return;
    const grow = n > 0 ? 1 : 0;
    let now = mask;
    for (let step = 0; step < Math.abs(n); step++) {
      const next = now.slice();
      for (let y = 0, i = 0; y < height; y++) {
        for (let x = 0; x < width; x++, i++) {
          if (now[i] === grow) continue;
          if ((x && now[i - 1] === grow) || (x < width - 1 && now[i + 1] === grow) ||
              (y && now[i - width] === grow) || (y < height - 1 && now[i + width] === grow)) next[i] = grow;
        }
      }
      now = next;
    }
    select(now);
  }

  // ── Paint mask ────────────────────────────────────────────────────────
  /**
   * Limit painting to the pixels showing one of these colors right now. They
   * stay paintable after they change, until their color leaves the mask.
   */
  function setPaintMask(words: readonly number[]) {
    flush();
    const want = new Set(words), fresh = new Set(words.filter(w => !paintWords.includes(w)));
    const next = new Uint32Array(size), found = new Set<number>();
    let last = 0;
    for (let i = 0; i < size; i++) {
      const word = flat[i], had = paintMask ? paintMask[i] : 0;
      const keep = word && fresh.has(word) ? word : had && want.has(had) ? had : 0;
      if (!keep) continue;
      next[i] = keep;
      if (keep !== last) found.add(last = keep);
    }
    paintWords = Array.from(want).filter(w => found.has(w));
    paintMask = paintWords.length ? next : null;
  }
  /** What keeps tools from painting this pixel, or ''. */
  function blockedBy(x: number, y: number): string {
    const i = y * width + x;
    return mask && !mask[i] ? 'selection' : paintMask && !paintMask[i] ? 'paint mask' : '';
  }
  /** Says the active layer has no pixels here (or selected), and which layer does. */
  function nothing(verb: string, at: Point | Mask | null = mask): string {
    const has = (l: DrawLayer) => (!at ? l.pixels.some(Boolean) : 'x' in at ? l.pixels[at.y * width + at.x] : at.some((v, i) => v && l.pixels[i]));
    const other = layers.slice().reverse().find(l => l.id !== active && l.visible && has(l));
    return `Nothing to ${verb} on "${current().name}".` + (other ? ` Try the "${other.name}" layer.` : '');
  }

  // ── Painting ──────────────────────────────────────────────────────────
  /** Start an action on the active layer. Returns why it can't, or ''. */
  function begin(): string {
    const layer = current();
    if (layer.locked) return `"${layer.name}" is locked.`;
    if (!layer.visible) return `"${layer.name}" is hidden.`;
    flush();
    target = layer.pixels;
    trail = [];
    visits.clear();
    return '';
  }
  function mirrored(x: number, y: number, visit: (x: number, y: number) => void) {
    visit(x, y);
    if (options.mirrorX) visit(width - 1 - x, y);
    if (options.mirrorY) visit(x, height - 1 - y);
    if (options.mirrorX && options.mirrorY) visit(width - 1 - x, height - 1 - y);
  }
  function dab(x: number, y: number, word: number) {
    if (options.density < 100 && threshold(x & 7, y & 7) * 100 > options.density) return;
    mirrored(x, y, (mx, my) => put(mx, my, word));
  }
  function stamp(x: number, y: number, brush: Point[], word: number) {
    for (const p of brush) dab(x + p.x, y + p.y, word);
  }
  let trail: Point[] = [];
  const visits = new Map<number, number>();
  /** Freehand segment. `perfect` drops the corner pixel of every L-shaped step. */
  function stroke(from: Point, to: Point, brush: Point[], word: number, perfect = false) {
    if (!perfect || brush.length !== 1) return linePoints(from, to, (x, y) => stamp(x, y, brush, word));
    linePoints(from, to, (x, y) => {
      const last = trail[trail.length - 1];
      if (last && last.x === x && last.y === y) return;
      trail.push({ x, y });
      visits.set(y * width + x, (visits.get(y * width + x) || 0) + 1);
      stamp(x, y, brush, word);
      const [a, b] = trail.slice(-3);
      if (trail.length < 3 || Math.abs(x - a.x) !== 1 || Math.abs(y - a.y) !== 1) return;
      trail.splice(-2, 1);
      const px = b.x + brush[0].x, py = b.y + brush[0].y, key = b.y * width + b.x, left = visits.get(key)! - 1;
      visits.set(key, left);
      if (left) return;
      mirrored(px, py, (mx, my) => {
        if (mx < 0 || mx >= width || my < 0 || my >= height) return;
        const tile = ((my / TILE) | 0) * tilesX + ((mx / TILE) | 0), saved = tiles.get(tile);
        if (!saved) return;
        const box = tileBox(tile);
        set(mx, my, saved[(my - box.y) * box.w + mx - box.x]);
      });
    });
  }
  function shape(kind: ShapeKind, a: Point, b: Point, brush: Point[], outline: number | null, fill: number | null) {
    const { x, y, w, h } = boxOf(a, b), area = shapeMask(kind, w, h);
    if (fill !== null) for (let i = 0; i < area.length; i++) if (area[i]) dab(x + i % w, y + Math.floor(i / w), fill);
    if (outline === null) return;
    for (let r = 0, i = 0; r < h; r++) {
      for (let c = 0; c < w; c++, i++) {
        if (area[i] && (!c || !r || c === w - 1 || r === h - 1 || !area[i - 1] || !area[i + 1] || !area[i - w] || !area[i + w])) {
          stamp(x + c, y + r, brush, outline);
        }
      }
    }
  }
  function fillMask(area: Mask | null, word: number) {
    const box = area ? null : selectionBounds() ?? { x: 0, y: 0, w: width, h: height };
    if (box) {
      for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) dabPlain(x, y, word);
    } else for (let i = 0; i < size; i++) if (area![i]) dabPlain(i % width, Math.floor(i / width), word);
  }
  function dabPlain(x: number, y: number, word: number) {
    if (options.density >= 100 || threshold(x, y) * 100 <= options.density) put(x, y, word);
  }
  function gradient(a: Point, b: Point, { kind, colors, steps, dither, palette }: GradientOptions) {
    const count = steps > 1 ? steps : 256;
    let ramp = Array.from({ length: count }, (_, i) => {
      const at = i / (count - 1) * (colors.length - 1), k = Math.min(colors.length - 2, Math.floor(at)), t = at - k;
      const p = colors[k], q = colors[k + 1], mix = (s: number) => Math.round(((p >>> s) & 255) * (1 - t) + ((q >>> s) & 255) * t);
      const word = pack(mix(0), mix(8), mix(16), mix(24));
      return palette?.length ? nearest(word, palette) : word;
    });
    // Snapping can repeat a color; even bands dither better without the repeats.
    if (dither) ramp = ramp.filter((word, i) => word !== ramp[i - 1]);
    const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy || 1, last = ramp.length - 1;
    const box = selectionBounds() ?? { x: 0, y: 0, w: width, h: height };
    for (let y = box.y; y < box.y + box.h; y++) {
      for (let x = box.x; x < box.x + box.w; x++) {
        const t = kind === 'radial'
          ? Math.sqrt(((x - a.x) ** 2 + (y - a.y) ** 2) / length)
          : ((x - a.x) * dx + (y - a.y) * dy) / length;
        const at = Math.max(0, Math.min(1, t)) * (dither ? last : last + 1);
        const k = dither ? Math.floor(at) + Number(at % 1 > threshold(x, y)) : Math.floor(at);
        dabPlain(x, y, ramp[Math.min(last, k)]);
      }
    }
  }
  /** Recolor these colors wherever this layer has them or shows them through. */
  function replaceColors(from: readonly number[], to: number) {
    const want = new Set(from), above = layers.slice(indexOf(active) + 1).filter(l => l.visible && l.opacity > 0);
    for (let i = 0; i < size; i++) {
      if (want.has(target[i]) || (want.has(flat[i]) && !above.some(l => l.pixels[i]))) put(i % width, Math.floor(i / width), to);
    }
  }
  /** Draw around everything on the layer, or in the picture if the layer is empty. */
  function outline(word: number, corners: boolean) {
    const solid = (target.some(Boolean) ? target : flat).slice();
    const at = (x: number, y: number) => x >= 0 && x < width && y >= 0 && y < height && solid[y * width + x] !== 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (at(x, y)) continue;
        if (at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1) ||
            (corners && (at(x - 1, y - 1) || at(x + 1, y - 1) || at(x - 1, y + 1) || at(x + 1, y + 1)))) put(x, y, word);
      }
    }
  }

  // ── Moving, turning and copying ───────────────────────────────────────
  interface Float extends Clip { inside: Mask | null }
  function lift(pixels: Uint32Array): Float | null {
    const m = mask, box = m ? selectionBounds() : measure(i => pixels[i]);
    if (!box) return null;
    const words = new Uint32Array(box.w * box.h), inside = m ? new Uint8Array(words.length) : null;
    for (let y = 0; y < box.h; y++) {
      for (let x = 0; x < box.w; x++) {
        const i = (box.y + y) * width + box.x + x, k = y * box.w + x;
        if (m && !m[i]) continue;
        words[k] = pixels[i];
        if (inside) inside[k] = 1;
      }
    }
    return { ...box, words, inside };
  }
  /** Take a float off the layer, then lay `next` down in its place. Returns how many pixels fell outside. */
  function relocate(from: Float, next: Float): number {
    let lost = 0;
    for (let k = 0; k < from.words.length; k++) if (from.words[k]) set(from.x + k % from.w, from.y + Math.floor(k / from.w), 0);
    for (let k = 0; k < next.words.length; k++) {
      const x = next.x + k % next.w, y = next.y + Math.floor(k / next.w);
      if (!next.words[k]) continue;
      if (x >= 0 && x < width && y >= 0 && y < height) set(x, y, next.words[k]);
      else lost++;
    }
    if (next.inside) setMask(placeMask(next.inside, next));
    return lost;
  }
  /** Tells the user about pixels that fell outside the image, or ''. */
  const cutOff = (lost: number, back: string) => (!lost ? ''
    : `${lost.toLocaleString()} ${lost === 1 ? 'pixel' : 'pixels'} did not fit and ${lost === 1 ? 'was' : 'were'} cut off. ${back}`);
  let moving: { from: Float; dx: number; dy: number } | null = null;
  let moved: { from: Float; dx: number; dy: number; revision: number; layer: number } | null = null;
  function beginMove(): string {
    // Moving again picks the same pixels back up, so nothing they covered is lost.
    if (moved && moved.revision === revision && moved.layer === active) {
      const why = begin();
      if (why) return why;
      travel(true);
      bytes -= redo.pop()!.bytes;
      moving = { from: moved.from, dx: moved.dx, dy: moved.dy };
      moveBy(0, 0);
      return '';
    }
    const why = begin();
    if (why) return why;
    const from = lift(target);
    if (!from?.words.some(Boolean)) return nothing('move');
    moving = { from, dx: 0, dy: 0 };
    return '';
  }
  function moveBy(dx: number, dy: number) {
    if (!moving) return;
    revert();
    const { from } = moving;
    relocate(from, { ...from, x: from.x + moving.dx + dx, y: from.y + moving.dy + dy });
  }
  function endMove(dx: number, dy: number) {
    if (!moving) return;
    const done = moving;
    if (!dx && !dy && !done.dx && !done.dy) { revert(); moving = null; return; }
    moveBy(dx, dy);
    moving = null;
    if (finish('move')) moved = { from: done.from, dx: done.dx + dx, dy: done.dy + dy, revision, layer: active };
  }
  /** Returns why it can't, how much was cut off, or ''. */
  function transform(kind: TransformKind): string {
    const why = begin();
    if (why) return why;
    const from = lift(target);
    if (!from?.words.some(Boolean)) return nothing('turn');
    const { w, h } = from, turn = kind === 'rotateCW' || kind === 'rotateCCW';
    const nw = turn ? h : w, nh = turn ? w : h;
    const words = new Uint32Array(w * h), inside = from.inside && new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const [nx, ny] = kind === 'flipH' ? [w - 1 - x, y] : kind === 'flipV' ? [x, h - 1 - y]
          : kind === 'rotateCW' ? [h - 1 - y, x] : [y, w - 1 - x];
        words[ny * nw + nx] = from.words[y * w + x];
        if (inside) inside[ny * nw + nx] = from.inside![y * w + x];
      }
    }
    const lost = relocate(from, { words, inside, w: nw, h: nh, x: from.x + Math.trunc((w - nw) / 2), y: from.y + Math.trunc((h - nh) / 2) });
    finish('transform');
    return cutOff(lost, 'Undo brings them back.');
  }
  function copy(allLayers = false): Clip | null {
    flush();
    const from = lift(allLayers ? flat : current().pixels);
    return from && from.words.some(Boolean) ? { x: from.x, y: from.y, w: from.w, h: from.h, words: from.words } : null;
  }

  // ── Layers ────────────────────────────────────────────────────────────
  const indexOf = (id: number) => layers.findIndex(l => l.id === id);
  function insert(layer: DrawLayer, at: number) {
    setLayers([...layers.slice(0, at), layer, ...layers.slice(at)], layer.id);
  }
  /** Returns why it can't, how much was cut off, or ''. */
  function addLayer(clip?: Clip, name?: string): string {
    if (layers.length >= MAX_LAYERS) return `Up to ${MAX_LAYERS} layers.`;
    const pixels = new Uint32Array(size), id = nextId++;
    let lost = 0;
    if (clip) {
      // Keep the copied position when it fits, otherwise center it.
      const fits = clip.x >= 0 && clip.y >= 0 && clip.x + clip.w <= width && clip.y + clip.h <= height;
      const ox = fits ? clip.x : Math.trunc((width - clip.w) / 2), oy = fits ? clip.y : Math.trunc((height - clip.h) / 2);
      for (let k = 0; k < clip.words.length; k++) {
        const x = ox + k % clip.w, y = oy + Math.floor(k / clip.w);
        if (x >= 0 && x < width && y >= 0 && y < height) pixels[y * width + x] = clip.words[k];
        else if (clip.words[k]) lost++;
      }
      setMask(null);
    }
    insert({ id, name: name ?? `Layer ${id}`, visible: true, locked: false, opacity: 1, pixels }, indexOf(active) + 1);
    finish('layer');
    return cutOff(lost, 'Undo removes the new layer.');
  }
  /** Copy every visible pixel of these colors to a new layer on top. */
  function layerFromColors(words: readonly number[], name: string): string {
    if (layers.length >= MAX_LAYERS) return `Up to ${MAX_LAYERS} layers.`;
    flush();
    const want = new Set(words), pixels = new Uint32Array(size);
    for (let i = 0; i < size; i++) if (want.has(flat[i]) && (!mask || mask[i])) pixels[i] = flat[i];
    if (!pixels.some(Boolean)) return mask ? 'None of those pixels are selected.' : 'No pixels have that color.';
    insert({ id: nextId++, name, visible: true, locked: false, opacity: 1, pixels }, layers.length);
    finish('layer');
    return '';
  }
  function duplicateLayer(): string {
    if (layers.length >= MAX_LAYERS) return `Up to ${MAX_LAYERS} layers.`;
    const from = current();
    insert({ ...from, id: nextId++, name: from.name + ' copy', locked: false, pixels: from.pixels.slice() }, indexOf(active) + 1);
    finish('layer');
    return '';
  }
  function removeLayer() {
    if (layers.length < 2) return;
    const at = indexOf(active), rest = layers.filter(l => l.id !== active);
    setLayers(rest, rest[Math.max(0, at - 1)].id);
    finish('layer');
  }
  /** Returns why it can't merge, or ''. */
  function mergeDown(): string {
    const at = indexOf(active);
    if (at < 1) return '';
    const top = layers[at], under = layers[at - 1];
    if (under.locked) return `"${under.name}" is locked.`;
    if (!under.visible) return `"${under.name}" is hidden. Show it before merging.`;
    const pixels = under.pixels.slice();
    if (top.visible) {
      const stack = [top, under];
      for (let i = 0; i < size; i++) if (top.pixels[i]) pixels[i] = blend(stack, i);
    }
    setLayers(layers.flatMap((l, i) => (i === at ? [] : i === at - 1
      ? [{ ...under, pixels, opacity: top.visible ? 1 : under.opacity }] : [l])), under.id);
    if (top.visible && under.opacity < 1) {
      for (let i = 0; i < size; i++) if (!top.pixels[i] && pixels[i]) pixels[i] = blend([under], i);
    }
    finish('layer');
    return '';
  }
  function moveLayer(id: number, to: number) {
    const from = indexOf(id), next = layers.slice();
    if (from < 0 || to < 0 || to >= layers.length || from === to) return;
    next.splice(to, 0, ...next.splice(from, 1));
    setLayers(next);
    finish('layer');
  }
  function setLayer(id: number, props: Partial<Pick<DrawLayer, 'name' | 'visible' | 'locked' | 'opacity'>>) {
    setLayers(layers.map(l => (l.id === id ? { ...l, ...props } : l)), active, 'visible' in props || 'opacity' in props);
    finish('props:' + id + Object.keys(props).join(), 'opacity' in props);
  }

  // ── On screen ─────────────────────────────────────────────────────────
  let image: ImageData | null = null, alternate: ImageData | null = null, display: Uint32Array | null = null;
  const GREEN = pack(0, 255, 0, 255), RED = pack(255, 0, 0, 255), WHITE = pack(255, 255, 255, 255);
  function render(ctx: CanvasRenderingContext2D, mode: DraftMode, reset = false) {
    flush();
    if (reset) for (let k = 0; k < tilesX * tilesY; k++) unseen.add(k);
    if (!unseen.size) return;
    image ??= new ImageData(rgba, width, height);
    if (mode !== 'composite' && !alternate) {
      alternate = new ImageData(width, height);
      display = new Uint32Array(alternate.data.buffer);
    }
    const all = unseen.size > tilesX * tilesY / 2, shown = mode === 'composite' ? image : alternate!;
    for (const key of unseen) {
      const { x, y, w, h } = tileBox(key);
      if (mode !== 'composite') {
        for (let row = y; row < y + h; row++) {
          for (let i = row * width + x, end = i + w; i < end; i++) {
            const same = original[i] === flat[i];
            display![i] = mode === 'mask' ? (same ? WHITE : flat[i] ? GREEN : RED)
              : mode === 'original' ? original[i] : same ? 0 : flat[i];
          }
        }
      }
      if (!all) ctx.putImageData(shown, 0, 0, x, y, w, h);
    }
    if (all) ctx.putImageData(shown, 0, 0);
    unseen.clear();
  }
  function highlight(output: Uint32Array, word: number, mode: DraftMode) {
    flush();
    const from = mode === 'original' ? original : flat;
    const cyan = pack(0, 255, 255, 160), dim = pack(0, 0, 0, 120);
    for (let i = 0; i < size; i++) {
      const shown = mode === 'edits' && original[i] === flat[i] ? 0 : from[i];
      output[i] = !shown ? 0 : shown === word ? cyan : dim;
    }
  }

  // ── Totals ────────────────────────────────────────────────────────────
  // Count both directions. Swapping two colors can leave both totals unchanged.
  function summary(): SummaryRow[] {
    flush();
    const rows = new Map<number, SummaryRow>();
    const row = (word: number) => {
      let entry = rows.get(word);
      if (!entry) rows.set(word, entry = { word, added: 0, removed: 0, after: counts.get(word) || 0 });
      return entry;
    };
    for (let i = 0; i < size; i++) {
      if (original[i] === flat[i]) continue;
      if (original[i]) row(original[i]).removed++;
      if (flat[i]) row(flat[i]).added++;
    }
    return Array.from(rows.values());
  }
  let edited: Map<number, number> | null = null, editedAt = -1;
  function editCounts() {
    if (edited && editedAt === revision) return edited;
    flush();
    edited = new Map();
    editedAt = revision;
    if (changed) for (let i = 0; i < size; i++) if (flat[i] && original[i] !== flat[i]) edited.set(flat[i], (edited.get(flat[i]) || 0) + 1);
    return edited;
  }

  return {
    width, height, options,
    get rgba() { flush(); return rgba; },
    get counts() { flush(); return counts; },
    get changed() { flush(); return changed; },
    get dirty() { flush(); return changed !== 0; },
    get revision() { return revision; },
    get canUndo() { return undo.length > 0; },
    get canRedo() { return redo.length > 0; },
    get layers() { return layers; },
    get active() { return active; },
    get mask() { return mask; },
    get paintWords() { return paintWords; },
    set active(id: number) { if (indexOf(id) >= 0) active = id; },
    wordAt(x: number, y: number, allLayers = true) { flush(); return (allLayers ? flat : current().pixels)[y * width + x]; },
    composite() { flush(); return new ImageData(rgba, width, height); },
    begin, stroke, stamp, shape, fillMask, gradient, replaceColors, outline, revert, finish, travel,
    line(a: Point, b: Point, brush: Point[], word: number) { linePoints(a, b, (x, y) => stamp(x, y, brush, word)); },
    select, selectShape, selectLasso, selectColor, matchMask, invertSelection, growSelection, selectionBounds,
    setPaintMask, blockedBy, nothing,
    beginMove, moveBy, endMove, transform, copy,
    addLayer, layerFromColors, duplicateLayer, removeLayer, mergeDown, moveLayer, setLayer,
    render, highlight, summary, editCounts,
  };
}
