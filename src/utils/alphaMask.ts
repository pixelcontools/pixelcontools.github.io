/**
 * Alpha-mask pixel math for the background removal tool.
 *
 * The modal decodes the layer once into RGBA pixels and then edits only a
 * one-byte-per-pixel alpha mask. Colors never pass through a lossy round trip
 * while the modal is open; a PNG is encoded once, on Apply.
 */

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Checkerboard tile size, in image pixels, drawn behind transparent pixels. */
export const CHECKER_TILE = 8;
export const CHECKER_LIGHT = 0x3a;
export const CHECKER_DARK = 0x2a;

/** Copy the alpha channel of an RGBA buffer into a new mask. */
export function alphaOf(rgba: Uint8ClampedArray, pixelCount: number): Uint8Array {
  const mask = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) mask[i] = rgba[i * 4 + 3];
  return mask;
}

export function fullRect(w: number, h: number): Rect {
  return { x: 0, y: 0, w, h };
}

/** Clamp a rectangle to the image; returns null when nothing is left. */
export function clampRect(r: Rect, w: number, h: number): Rect | null {
  const x0 = Math.max(0, Math.floor(r.x));
  const y0 = Math.max(0, Math.floor(r.y));
  const x1 = Math.min(w, Math.ceil(r.x + r.w));
  const y1 = Math.min(h, Math.ceil(r.y + r.h));
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function unionRect(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b;
  if (!b) return a;
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const y1 = Math.max(a.y + a.h, b.y + b.h);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** Copy one rectangle of a mask into a new, tightly packed array. */
export function readRegion(mask: Uint8Array, maskW: number, r: Rect): Uint8Array {
  const out = new Uint8Array(r.w * r.h);
  for (let row = 0; row < r.h; row++) {
    const src = (r.y + row) * maskW + r.x;
    out.set(mask.subarray(src, src + r.w), row * r.w);
  }
  return out;
}

/** Write a tightly packed region (from readRegion) back into a mask. */
export function writeRegion(mask: Uint8Array, maskW: number, r: Rect, data: Uint8Array): void {
  for (let row = 0; row < r.h; row++) {
    mask.set(data.subarray(row * r.w, (row + 1) * r.w), (r.y + row) * maskW + r.x);
  }
}

/** True when the region of `mask` equals the packed `data`. */
export function regionEquals(mask: Uint8Array, maskW: number, r: Rect, data: Uint8Array): boolean {
  for (let row = 0; row < r.h; row++) {
    const src = (r.y + row) * maskW + r.x;
    const dst = row * r.w;
    for (let col = 0; col < r.w; col++) {
      if (mask[src + col] !== data[dst + col]) return false;
    }
  }
  return true;
}

/** Bounding box of the pixels where two same-size masks differ, or null when they're equal. */
export function diffBounds(a: Uint8Array, b: Uint8Array, w: number, h: number): Rect | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (a[row + x] !== b[row + x]) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

export function masksEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Flood fill from one or more seed pixels. Returns a 0/1 map of filled pixels
 * plus their bounding box (null when no seed was inside the image).
 *
 * A pixel joins when its distance to its seed over R, G, B and alpha is within
 * `tolerance`. Comparing alpha keeps a fill that starts on transparent pixels
 * from spreading into opaque pixels that happen to hide the same color.
 * Each seed keeps its own reference color, like the old corner fill.
 */
export function floodFill(
  rgba: Uint8ClampedArray,
  alpha: Uint8Array,
  w: number,
  h: number,
  seeds: ReadonlyArray<{ x: number; y: number }>,
  tolerance: number,
): { filled: Uint8Array; bounds: Rect | null } {
  const filled = new Uint8Array(w * h);
  const tolSq = tolerance * tolerance;
  let minX = w, minY = h, maxX = -1, maxY = -1;
  const stack: number[] = [];

  for (const seed of seeds) {
    const sx = Math.floor(seed.x);
    const sy = Math.floor(seed.y);
    if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
    const si = sy * w + sx;
    if (filled[si]) continue;
    const r0 = rgba[si * 4];
    const g0 = rgba[si * 4 + 1];
    const b0 = rgba[si * 4 + 2];
    const a0 = alpha[si];
    const matches = (i: number) => {
      if (filled[i]) return false;
      const p = i * 4;
      const dr = rgba[p] - r0;
      const dg = rgba[p + 1] - g0;
      const db = rgba[p + 2] - b0;
      const da = alpha[i] - a0;
      return dr * dr + dg * dg + db * db + da * da <= tolSq;
    };

    // Scanline fill: fill a whole horizontal run, then queue the runs above and below.
    stack.push(sx, sy);
    while (stack.length > 0) {
      const y = stack.pop()!;
      const x = stack.pop()!;
      let i = y * w + x;
      if (!matches(i)) continue;
      let lx = x;
      while (lx > 0 && matches(i - 1)) {
        lx--;
        i--;
      }
      let upOpen = false;
      let downOpen = false;
      let cx = lx;
      for (; cx < w && matches(i); cx++, i++) {
        filled[i] = 1;
        if (y > 0) {
          if (matches(i - w)) {
            if (!upOpen) {
              stack.push(cx, y - 1);
              upOpen = true;
            }
          } else {
            upOpen = false;
          }
        }
        if (y < h - 1) {
          if (matches(i + w)) {
            if (!downOpen) {
              stack.push(cx, y + 1);
              downOpen = true;
            }
          } else {
            downOpen = false;
          }
        }
      }
      if (lx < minX) minX = lx;
      if (cx - 1 > maxX) maxX = cx - 1;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  const bounds = maxX < 0 ? null : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
  return { filled, bounds };
}

/**
 * Combine an AI alpha matte with the alpha the image already had.
 *
 * Crisp: keep a pixel's existing alpha where the AI alpha is at or above
 * `threshold`, otherwise make it transparent. Colors are untouched, so pixel
 * art keeps its exact palette with no half-transparent fringe.
 * Soft: the lower of the two alphas.
 */
export function combineAiAlpha(
  base: Uint8Array,
  ai: Uint8Array,
  out: Uint8Array,
  crisp: boolean,
  threshold: number,
): void {
  const n = base.length;
  if (crisp) {
    for (let i = 0; i < n; i++) out[i] = ai[i] >= threshold ? base[i] : 0;
  } else {
    for (let i = 0; i < n; i++) out[i] = ai[i] < base[i] ? ai[i] : base[i];
  }
}

/**
 * Composite RGB + mask over the preview checkerboard into `out` (an RGBA
 * buffer the size of the image) for one region. The result is fully opaque.
 */
export function compositePreview(
  rgba: Uint8ClampedArray,
  alpha: Uint8Array,
  out: Uint8ClampedArray,
  w: number,
  r: Rect,
): void {
  const yEnd = r.y + r.h;
  const xEnd = r.x + r.w;
  for (let y = r.y; y < yEnd; y++) {
    const tileRow = Math.floor(y / CHECKER_TILE);
    for (let x = r.x; x < xEnd; x++) {
      const i = y * w + x;
      const p = i * 4;
      const a = alpha[i];
      if (a === 255) {
        out[p] = rgba[p];
        out[p + 1] = rgba[p + 1];
        out[p + 2] = rgba[p + 2];
      } else {
        const cb = (Math.floor(x / CHECKER_TILE) + tileRow) % 2 === 0 ? CHECKER_LIGHT : CHECKER_DARK;
        if (a === 0) {
          out[p] = cb;
          out[p + 1] = cb;
          out[p + 2] = cb;
        } else {
          // Uint8ClampedArray rounds to the nearest integer on assignment.
          const ia = 255 - a;
          out[p] = (rgba[p] * a + cb * ia) / 255;
          out[p + 1] = (rgba[p + 1] * a + cb * ia) / 255;
          out[p + 2] = (rgba[p + 2] * a + cb * ia) / 255;
        }
      }
      out[p + 3] = 255;
    }
  }
}

/**
 * Rasterize a filled polygon (image coordinates) and return its coverage
 * inside its clamped bounding box. Coverage is the canvas's anti-aliased
 * alpha, 0-255.
 */
export function polygonCoverage(
  points: ReadonlyArray<{ x: number; y: number }>,
  w: number,
  h: number,
): { rect: Rect; coverage: Uint8Array } | null {
  if (points.length < 3) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const rect = clampRect({ x: minX - 1, y: minY - 1, w: maxX - minX + 2, h: maxY - minY + 2 }, w, h);
  if (!rect) return null;
  const cvs = document.createElement('canvas');
  cvs.width = rect.w;
  cvs.height = rect.h;
  const ctx = cvs.getContext('2d');
  if (!ctx) return null;
  ctx.translate(-rect.x, -rect.y);
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
  ctx.fillStyle = '#fff';
  ctx.fill();
  const data = ctx.getImageData(0, 0, rect.w, rect.h).data;
  const coverage = new Uint8Array(rect.w * rect.h);
  for (let i = 0; i < coverage.length; i++) coverage[i] = data[i * 4 + 3];
  return { rect, coverage };
}

/** Wait for the browser to paint, so a busy overlay shows before heavy sync work. */
export function nextPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
}
