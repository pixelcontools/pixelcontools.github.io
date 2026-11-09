/**
 * Bezier pen paths for the background removal tool.
 *
 * A path is a list of nodes in image coordinates. Segment i runs from node i
 * to node i+1 (and from the last node back to the first when closed). Each
 * node may carry an incoming and an outgoing handle, stored relative to the
 * node so moving a node moves its handles. A segment with neither handle is
 * a straight line.
 */

export interface Vec {
  x: number;
  y: number;
}

export interface PenNode extends Vec {
  id: string;
  /** Control point of the segment that ends at this node, relative to the node. */
  hin?: Vec;
  /** Control point of the segment that starts at this node, relative to the node. */
  hout?: Vec;
}

/** Keep the inside of the path (remove everything outside), or erase the inside. */
export type PenPathMode = 'keep' | 'erase';

export interface PenPath {
  id: string;
  nodes: PenNode[];
  closed: boolean;
  mode: PenPathMode;
}

/** Number of segments in a path. */
export function segmentCount(path: PenPath): number {
  const n = path.nodes.length;
  if (n < 2) return 0;
  return path.closed ? n : n - 1;
}

/** Index of the node a segment ends at. */
export function segmentEnd(path: PenPath, index: number): number {
  return (index + 1) % path.nodes.length;
}

/** The four cubic control points of a segment, in image coordinates. */
export function segmentPoints(path: PenPath, index: number): [Vec, Vec, Vec, Vec] {
  const a = path.nodes[index];
  const b = path.nodes[segmentEnd(path, index)];
  const c1 = a.hout ? { x: a.x + a.hout.x, y: a.y + a.hout.y } : { x: a.x, y: a.y };
  const c2 = b.hin ? { x: b.x + b.hin.x, y: b.y + b.hin.y } : { x: b.x, y: b.y };
  return [{ x: a.x, y: a.y }, c1, c2, { x: b.x, y: b.y }];
}

export function isStraight(path: PenPath, index: number): boolean {
  return !path.nodes[index].hout && !path.nodes[segmentEnd(path, index)].hin;
}

export function bezierPoint([p0, p1, p2, p3]: [Vec, Vec, Vec, Vec], t: number): Vec {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const c = 3 * u * t * t;
  const d = t * t * t;
  return { x: a * p0.x + b * p1.x + c * p2.x + d * p3.x, y: a * p0.y + b * p1.y + c * p2.y + d * p3.y };
}

/** Trace a path onto a canvas context (or Path2D), mapping each point through `map`. */
function tracePath(target: CanvasPath, path: PenPath, map: (v: Vec) => Vec = (v) => v): void {
  const nodes = path.nodes;
  if (nodes.length === 0) return;
  const start = map(nodes[0]);
  target.moveTo(start.x, start.y);
  for (let i = 0; i < segmentCount(path); i++) {
    const [, c1, c2, p3] = segmentPoints(path, i);
    const end = map(p3);
    if (isStraight(path, i)) {
      target.lineTo(end.x, end.y);
    } else {
      const m1 = map(c1);
      const m2 = map(c2);
      target.bezierCurveTo(m1.x, m1.y, m2.x, m2.y, end.x, end.y);
    }
  }
  if (path.closed) target.closePath();
}

/** SVG path data for a path, in whatever space `map` produces. */
export function pathToSvg(path: PenPath, map: (v: Vec) => Vec): string {
  const nodes = path.nodes;
  if (nodes.length === 0) return '';
  const f = (n: number) => n.toFixed(2);
  const start = map(nodes[0]);
  let d = `M${f(start.x)} ${f(start.y)}`;
  for (let i = 0; i < segmentCount(path); i++) {
    const [, c1, c2, p3] = segmentPoints(path, i);
    const end = map(p3);
    if (isStraight(path, i)) {
      d += ` L${f(end.x)} ${f(end.y)}`;
    } else {
      const m1 = map(c1);
      const m2 = map(c2);
      d += ` C${f(m1.x)} ${f(m1.y)} ${f(m2.x)} ${f(m2.y)} ${f(end.x)} ${f(end.y)}`;
    }
  }
  return path.closed ? `${d} Z` : d;
}

/**
 * Closest point of a segment to `q`, by sampling. Distances are measured
 * after mapping (pass a screen mapping to hit-test in screen pixels).
 */
export function nearestOnSegment(
  path: PenPath,
  index: number,
  q: Vec,
  map: (v: Vec) => Vec = (v) => v,
  samples = 32,
): { t: number; dist: number } {
  const pts = segmentPoints(path, index);
  let best = { t: 0, dist: Infinity };
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    const p = map(bezierPoint(pts, t));
    const dist = Math.hypot(p.x - q.x, p.y - q.y);
    if (dist < best.dist) best = { t, dist };
  }
  return best;
}

/**
 * Bend a segment so the point at parameter `t` moves by (dx, dy) while both
 * end nodes stay put, the way dragging a segment works in Inkscape and
 * Photoshop: the delta is shared between the two handles, weighted by where
 * the segment was grabbed, so the grabbed point follows the pointer exactly.
 * A straight segment first gets handles on the line at 1/3 and 2/3.
 */
export function dragSegment(path: PenPath, index: number, t: number, dx: number, dy: number): PenPath {
  const ia = index;
  const ib = segmentEnd(path, index);
  const a = path.nodes[ia];
  const b = path.nodes[ib];
  const aOut = a.hout ?? { x: (b.x - a.x) / 3, y: (b.y - a.y) / 3 };
  const bIn = b.hin ?? { x: (a.x - b.x) / 3, y: (a.y - b.y) / 3 };

  // Stay away from the ends, where the weights blow up
  const tt = Math.min(0.9, Math.max(0.1, t));
  let weight: number;
  if (tt <= 1 / 6) weight = 0;
  else if (tt <= 0.5) weight = Math.pow((6 * tt - 1) / 2, 3) / 2;
  else if (tt <= 5 / 6) weight = (1 - Math.pow((6 * (1 - tt) - 1) / 2, 3)) / 2 + 0.5;
  else weight = 1;
  const k0 = (1 - weight) / (3 * tt * (1 - tt) * (1 - tt));
  const k1 = weight / (3 * tt * tt * (1 - tt));

  const nodes = path.nodes.slice();
  nodes[ia] = { ...nodes[ia], hout: { x: aOut.x + k0 * dx, y: aOut.y + k0 * dy } };
  nodes[ib] = { ...nodes[ib], hin: { x: bIn.x + k1 * dx, y: bIn.y + k1 * dy } };
  return { ...path, nodes };
}

/** Turn a segment back into a straight line. */
export function resetSegment(path: PenPath, index: number): PenPath {
  const ia = index;
  const ib = segmentEnd(path, index);
  const nodes = path.nodes.slice();
  nodes[ia] = { ...nodes[ia], hout: undefined };
  nodes[ib] = { ...nodes[ib], hin: undefined };
  return { ...path, nodes };
}

/** Move the given nodes (with their handles) by (dx, dy). */
export function moveNodes(paths: PenPath[], ids: ReadonlySet<string>, dx: number, dy: number): PenPath[] {
  return paths.map((path) =>
    path.nodes.some((n) => ids.has(n.id))
      ? { ...path, nodes: path.nodes.map((n) => (ids.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n)) }
      : path,
  );
}

/** Remove the given nodes. Closed paths left with fewer than 3 nodes, and empty paths, are removed. */
export function deleteNodes(paths: PenPath[], ids: ReadonlySet<string>): PenPath[] {
  const out: PenPath[] = [];
  for (const path of paths) {
    const nodes = path.nodes.filter((n) => !ids.has(n.id));
    if (nodes.length === path.nodes.length) {
      out.push(path);
    } else if (nodes.length > 0 && (!path.closed || nodes.length >= 3)) {
      out.push({ ...path, nodes });
    }
  }
  return out;
}

/** Bounding box of a path including its handles (curves never leave it). */
function pathBounds(path: PenPath): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const n of path.nodes) {
    for (const p of [n, n.hin && { x: n.x + n.hin.x, y: n.y + n.hin.y }, n.hout && { x: n.x + n.hout.x, y: n.y + n.hout.y }]) {
      if (!p) continue;
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
  }
  return { x0, y0, x1, y1 };
}

/**
 * Union coverage (0-255 per pixel, image size) of closed paths. Without
 * anti-aliasing a pixel is in or out at 50% coverage, which keeps pixel-art
 * edges hard. Returns null when there is nothing to cover.
 */
export function rasterizePaths(paths: PenPath[], w: number, h: number, antiAlias: boolean): Uint8Array | null {
  const closed = paths.filter((p) => p.closed && p.nodes.length >= 3);
  if (closed.length === 0) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of closed) {
    const b = pathBounds(p);
    x0 = Math.min(x0, b.x0);
    y0 = Math.min(y0, b.y0);
    x1 = Math.max(x1, b.x1);
    y1 = Math.max(y1, b.y1);
  }
  const coverage = new Uint8Array(w * h);
  const bx = Math.max(0, Math.floor(x0) - 1);
  const by = Math.max(0, Math.floor(y0) - 1);
  const bw = Math.min(w, Math.ceil(x1) + 1) - bx;
  const bh = Math.min(h, Math.ceil(y1) + 1) - by;
  if (bw <= 0 || bh <= 0) return coverage;

  const cvs = document.createElement('canvas');
  cvs.width = bw;
  cvs.height = bh;
  const ctx = cvs.getContext('2d', { willReadFrequently: true });
  if (!ctx) return coverage;
  ctx.fillStyle = '#fff';
  for (const p of closed) {
    ctx.beginPath();
    tracePath(ctx, p, (v) => ({ x: v.x - bx, y: v.y - by }));
    ctx.fill();
  }
  const data = ctx.getImageData(0, 0, bw, bh).data;
  for (let y = 0; y < bh; y++) {
    const row = (by + y) * w + bx;
    for (let x = 0; x < bw; x++) {
      const a = data[(y * bw + x) * 4 + 3];
      coverage[row + x] = antiAlias ? a : a >= 128 ? 255 : 0;
    }
  }
  return coverage;
}

/**
 * Apply path coverage to a base alpha mask: keep paths cut away everything
 * outside them, erase paths cut away everything inside them.
 */
export function applyPathCoverage(
  base: Uint8Array,
  keep: Uint8Array | null,
  erase: Uint8Array | null,
  out: Uint8Array,
): void {
  for (let i = 0; i < base.length; i++) {
    let a = base[i];
    if (keep) a = Math.round((a * keep[i]) / 255);
    if (erase) a = Math.round((a * (255 - erase[i])) / 255);
    out[i] = a;
  }
}
