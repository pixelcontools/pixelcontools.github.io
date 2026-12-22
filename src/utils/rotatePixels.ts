/**
 * Rotate / flip raw RGBA pixels. No DOM access, so it runs in rotate.worker.ts.
 */

/**
 * - `nearest`  — no interpolation: only colors from the source, no soft edges.
 * - `bilinear` — 2×2 linear (triangle kernel); light smoothing.
 * - `bicubic`  — 4×4 Catmull-Rom cubic; smoother, some edge sharpening.
 * - `lanczos`  — 6×6 Lanczos-3 (windowed sinc); sharpest of the smooth filters.
 */
export type ResampleMethod = 'nearest' | 'bilinear' | 'bicubic' | 'lanczos';

export interface RotateFlipOptions {
  /** Clockwise. */
  degrees: number;
  flipH: boolean;
  flipV: boolean;
  resample: ResampleMethod;
}

export interface RotatedPixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

// --- Separable 1-D resampling kernels --------------------------------------
// Each takes the signed distance from a source sample to the target position.

/** Triangle (linear) kernel — support radius 1 → bilinear. */
const triangleKernel = (t: number): number => {
  const a = Math.abs(t);
  return a < 1 ? 1 - a : 0;
};

/** Catmull-Rom cubic kernel (a = -0.5) — support radius 2 → bicubic. */
const cubicKernel = (t: number): number => {
  const a = -0.5;
  const x = Math.abs(t);
  if (x < 1) return (a + 2) * x * x * x - (a + 3) * x * x + 1;
  if (x < 2) return a * x * x * x - 5 * a * x * x + 8 * a * x - 4 * a;
  return 0;
};

/** Lanczos-3 kernel (windowed sinc) — support radius 3. */
const lanczosKernel = (t: number): number => {
  const a = 3;
  if (t === 0) return 1;
  if (t <= -a || t >= a) return 0;
  const px = Math.PI * t;
  return (a * Math.sin(px) * Math.sin(px / a)) / (px * px);
};

/**
 * Resample a rotated/flipped image with a separable kernel, working in
 * premultiplied-alpha space so transparent edges anti-alias cleanly (no dark
 * or coloured halos). Out-of-bounds taps are treated as fully transparent, so
 * the sprite's silhouette gets a soft alpha edge.
 */
const resampleRotateFlip = (
  src: Uint8ClampedArray,
  sw: number,
  sh: number,
  newW: number,
  newH: number,
  rad: number,
  flipH: boolean,
  flipV: boolean,
  method: Exclude<ResampleMethod, 'nearest'>
): Uint8ClampedArray => {
  const out = new Uint8ClampedArray(newW * newH * 4);
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const fx = flipH ? -1 : 1;
  const fy = flipV ? -1 : 1;
  const scx = sw / 2;
  const scy = sh / 2;
  const ocx = newW / 2;
  const ocy = newH / 2;

  const support = method === 'bilinear' ? 1 : method === 'bicubic' ? 2 : 3;
  const kfn = method === 'bilinear' ? triangleKernel : method === 'bicubic' ? cubicKernel : lanczosKernel;
  const taps = 2 * support;

  const wx = new Float64Array(taps);
  const wy = new Float64Array(taps);

  for (let oy = 0; oy < newH; oy++) {
    for (let ox = 0; ox < newW; ox++) {
      // Inverse-map the output pixel centre back into source space.
      const rx = ox + 0.5 - ocx;
      const ry = oy + 0.5 - ocy;
      const ux = (rx * cos + ry * sin) * fx; // inverse rotate then inverse flip
      const uy = (-rx * sin + ry * cos) * fy;
      const gx = ux + scx - 0.5; // continuous source index (x)
      const gy = uy + scy - 0.5; // continuous source index (y)

      const ix = Math.floor(gx);
      const iy = Math.floor(gy);

      // Separable weights, normalised over the full window (incl. OOB taps) so
      // the kernel preserves energy and edges fade to transparent.
      let sumx = 0;
      let sumy = 0;
      for (let k = 0; k < taps; k++) {
        const wxk = kfn(gx - (ix - support + 1 + k));
        const wyk = kfn(gy - (iy - support + 1 + k));
        wx[k] = wxk;
        wy[k] = wyk;
        sumx += wxk;
        sumy += wyk;
      }
      if (sumx === 0) sumx = 1;
      if (sumy === 0) sumy = 1;

      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;
      for (let ky = 0; ky < taps; ky++) {
        const yi = iy - support + 1 + ky;
        if (yi < 0 || yi >= sh) continue;
        const wyn = wy[ky] / sumy;
        const rowOff = yi * sw;
        for (let kx = 0; kx < taps; kx++) {
          const xi = ix - support + 1 + kx;
          if (xi < 0 || xi >= sw) continue;
          const w = (wx[kx] / sumx) * wyn;
          if (w === 0) continue;
          const si = (rowOff + xi) * 4;
          const aP = (src[si + 3] / 255) * w;
          accR += src[si] * aP;
          accG += src[si + 1] * aP;
          accB += src[si + 2] * aP;
          accA += aP;
        }
      }

      const oi = (oy * newW + ox) * 4;
      if (accA <= 1e-6) {
        out[oi] = 0;
        out[oi + 1] = 0;
        out[oi + 2] = 0;
        out[oi + 3] = 0;
      } else {
        // Un-premultiply to straight alpha (clamping handled by Uint8ClampedArray).
        out[oi] = Math.round(accR / accA);
        out[oi + 1] = Math.round(accG / accA);
        out[oi + 2] = Math.round(accB / accA);
        out[oi + 3] = Math.round(accA * 255);
      }
    }
  }

  return out;
};

/**
 * Flips the image in its own space, then rotates it clockwise, matching CSS
 * `rotate(deg) scale(±1, ±1)`. The result is sized to fit the rotated image.
 * Quarter turns and flips move whole pixels, so they are lossless with every
 * filter; only other angles are resampled.
 */
export const rotateFlipPixels = (
  src: Uint8ClampedArray,
  sw: number,
  sh: number,
  { degrees, flipH, flipV, resample }: RotateFlipOptions
): RotatedPixels => {
  const angle = ((degrees % 360) + 360) % 360;
  const quarter = angle % 90 === 0;
  const rad = (angle * Math.PI) / 180;
  // Exact for quarter turns: Math.cos(π/2) isn't quite 0, which would add a row.
  const cos = quarter ? [1, 0, -1, 0][angle / 90] : Math.cos(rad);
  const sin = quarter ? [0, 1, 0, -1][angle / 90] : Math.sin(rad);
  const width = Math.max(1, Math.ceil(sw * Math.abs(cos) + sh * Math.abs(sin) - 1e-9));
  const height = Math.max(1, Math.ceil(sw * Math.abs(sin) + sh * Math.abs(cos) - 1e-9));

  if (!quarter && resample !== 'nearest') {
    return { data: resampleRotateFlip(src, sw, sh, width, height, rad, flipH, flipV, resample), width, height };
  }

  const data = new Uint8ClampedArray(width * height * 4);
  const from = new Uint32Array(src.buffer, src.byteOffset, sw * sh);
  const to = new Uint32Array(data.buffer);
  const fx = flipH ? -1 : 1;
  const fy = flipV ? -1 : 1;
  for (let oy = 0; oy < height; oy++) {
    const ry = oy + 0.5 - height / 2;
    for (let ox = 0; ox < width; ox++) {
      const rx = ox + 0.5 - width / 2;
      const x = Math.floor((rx * cos + ry * sin) * fx + sw / 2);
      const y = Math.floor((-rx * sin + ry * cos) * fy + sh / 2);
      if (x >= 0 && x < sw && y >= 0 && y < sh) to[oy * width + ox] = from[y * sw + x];
    }
  }
  return { data, width, height };
};
