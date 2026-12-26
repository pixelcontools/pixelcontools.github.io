/**
 * Draw — the editor surface.
 *
 * Grew out of the "Edit pixels" port of the GeoPixelcons Ghost++ template
 * editor (geopixelcons-library PR #111). The document, layers, selection and
 * every tool's pixels live in utils/drawDoc.ts; this file is the window around
 * it. The canvas work is imperative for speed; DrawModal hosts it in the app's
 * DraggableModal and owns the store write.
 */
import { DraftMode, alphaOf, encodePngExact, hexToWord, rgbaToWord, wordToCss, wordToHex, wordToRgba } from '../../utils/drawPixels';
import {
  Clip, DrawDoc, GradientOptions, Mask, Point, SelectMode, ShapeKind, TransformKind,
  brushPoints, createDrawDoc, maskOutline,
} from '../../utils/drawDoc';
import { Layer } from '../../types/compositor.types';
import { colorPanel } from './drawColor';

export interface CompositionInfo {
  width: number;
  height: number;
  background: string | null;
  layers: Layer[]; // visible project layers, any order
}

export interface DrawOptions {
  layer: Layer;
  pixels: Uint8ClampedArray;
  owned: () => number[];
  fetchOwned?: () => void;
  composition: () => CompositionInfo;
  apply: (rgba: Uint8ClampedArray) => Promise<void>;
  close: () => void;
}

export interface DrawHandle {
  requestClose(): void;
  /** Whether closing now would lose something. */
  hasUnsaved(): boolean;
  refreshOwned(): void;
  destroy(): void;
}

type Tool = 'pan' | 'pencil' | 'eraser' | 'fill' | 'gradient' | 'picker' | 'line' | 'shape' | 'select' | 'wand' | 'move';
/** Offsets from the pointer with Y up, as the brush grid shows them. */
interface CustomBrush { size: number; points: Point[] }

const TOOLS: [Tool, string, string][] = [
  ['pan', 'Pan', 'h'], ['pencil', 'Pencil', 'b'], ['eraser', 'Eraser', 'e'], ['fill', 'Fill', 'g'],
  ['gradient', 'Gradient', 'd'], ['picker', 'Eyedropper', 'i'], ['line', 'Line', 'l'], ['shape', 'Shape', 'u'],
  ['select', 'Select', 'm'], ['wand', 'Select by color', 'w'], ['move', 'Move', 'v'],
];
const SELECTING: readonly Tool[] = ['select', 'wand', 'move'];

const ICONS: Record<string, string> = {
  pencil: 'M4 16 16 4a2.83 2.83 0 0 1 4 4L8 20l-5 1z M14 6l4 4',
  eraser: 'M3 13 14 2l8 8-11 11H8l-5-5z M8 8l8 8 M11 21h10',
  fill: 'M3 12 13 2l8 8-10 10z M6 2l7 7 M5 12h14 M20 15q-4 6 0 6t0-6z',
  gradient: 'M3 4h18v16H3z M7 4v16 M10 4v16 M14 4v16 M7 12h-4',
  picker: 'M14 6l4-4a3 3 0 0 1 4 4l-4 4 M11 5l8 8 M13 7 4 16l-1 5 5-1 9-9',
  line: 'M4 20 20 4',
  shape: 'M3 3h11v11H3z M21 15.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0z',
  select: 'M3 7V3h4 M10 3h4 M17 3h4v4 M21 10v4 M21 17v4h-4 M14 21h-4 M7 21H3v-4 M3 14v-4',
  wand: 'M3 21 14 10 M17 3v4 M15 5h4 M20 11v3 M18.500 12.500h3 M9 3v3 M7.500 4.500h3',
  pan: 'M8 13V5.500a1.500 1.500 0 0 1 3 0V11 M11 5V3.500a1.500 1.500 0 0 1 3 0V11 M14 5.500a1.500 1.500 0 0 1 3 0V12 M17 8a1.500 1.500 0 0 1 3 0v7a7 7 0 0 1-7 7h-1a7 7 0 0 1-6-3.500L3.300 14a1.600 1.600 0 0 1 2.700-1.700L8 15',
  move: 'M12 2v20 M2 12h20 M9 5l3-3 3 3 M9 19l3 3 3-3 M5 9l-3 3 3 3 M19 9l3 3-3 3',
  undo: 'M9 4 3 10l6 6 M3 10h11a6 6 0 0 1 6 6v3',
  redo: 'M15 4l6 6-6 6 M21 10H10a6 6 0 0 0-6 6v3',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  lock: 'M5 11h14v10H5z M8 11V7a4 4 0 0 1 8 0v4',
  add: 'M12 5v14 M5 12h14',
  copy: 'M9 9h12v12H9z M5 15H3V3h12v2',
  merge: 'M12 3v12 M7 10l5 5 5-5 M4 21h16',
  up: 'M12 19V5 M6 11l6-6 6 6',
  down: 'M12 5v14 M6 13l6 6 6-6',
  trash: 'M4 7h16 M9 7V4h6v3 M6 7l1 14h10l1-14',
  flipH: 'M12 3v18 M9 7 3 17h6z M15 7l6 10h-6z',
  flipV: 'M3 12h18 M7 9 17 3v6z M7 15l10 6v-6z',
  rotateCCW: 'M4 4v6h6 M4 10a8 8 0 1 1 1 7',
  rotateCW: 'M20 4v6h-6 M20 10a8 8 0 1 0-1 7',
};
const icon = (key: string) =>
  '<svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="' + ICONS[key] + '"/></svg>';

/** Sort key that orders colors by hex. */
const hexOrder = (w: number) => ((w & 255) * 65536 + ((w >>> 8) & 255) * 256 + ((w >>> 16) & 255)) * 256 + (w >>> 24);

/** Copied pixels, kept while the app is open so they can go to another layer. */
let clipboard: Clip | null = null;
let clipboardShared = false; // the system clipboard holds the same picture
let clipboardNewest = false; // nothing can have been copied elsewhere since
window.addEventListener('blur', () => { clipboardNewest = false; });

const SORTS = [
  { value: 'default', text: 'Sort: Most used (default)' },
  { value: 'leastUsed', text: 'Sort: Least used' },
  { value: 'byColor', text: 'Sort: Color' },
  { value: 'byColorRev', text: 'Sort: Color reversed' },
];

// Six steps per doubling. Small trackpad deltas give finer control.
export const ZOOM_STEP = 1 / 6;
export function wheelStep(event: WheelEvent): number {
  const units = event.deltaMode === 1 ? 3 : event.deltaMode === 2 ? 1 : 100;
  return -Math.max(-1, Math.min(1, event.deltaY / units)) * ZOOM_STEP;
}

/**
 * Two-finger navigation. Once a second finger lands, consume all input until
 * both lift, so a gesture never leaves paint behind.
 */
export function attachGestures(
  surface: HTMLElement,
  capture: HTMLElement,
  start: (x: number, y: number) => void,
  change: (x: number, y: number, ratio: number) => void,
  ignore?: (target: Element) => boolean,
): () => void {
  const fingers = new Map<number, PointerEvent>();
  let navigating = false, distance = 1;
  function handle(e: PointerEvent) {
    if (e.pointerType !== 'touch') return;
    const id = e.pointerId;
    if (e.type === 'pointerdown') {
      if (ignore?.(e.target as Element)) return;
      try { capture.setPointerCapture(id); } catch { /* synthetic pointer */ }
      fingers.set(id, e);
      if (fingers.size === 2) navigating = true;
    } else if (!fingers.has(id)) return;
    else if (e.type === 'pointermove') fingers.set(id, e);
    else fingers.delete(id);
    if (!navigating) return;
    e.stopImmediatePropagation();
    if (e.cancelable) e.preventDefault();
    if (!fingers.size) navigating = false;
    if (fingers.size !== 2) return;
    const [a, b] = Array.from(fingers.values());
    const x = (a.clientX + b.clientX) / 2, y = (a.clientY + b.clientY) / 2;
    const span = Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
    if (e.type !== 'pointermove') {
      distance = span;
      start(x, y);
    } else change(x, y, span / distance);
  }
  const types = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'lostpointercapture'] as const;
  for (const type of types) surface.addEventListener(type, handle as EventListener, true);
  return () => { for (const type of types) surface.removeEventListener(type, handle as EventListener, true); };
}

/**
 * A scrollable, zoomable sheet. scale() keeps the content point under the
 * pointer (or the pinch anchor) fixed, which also gives two-finger pan.
 */
function zoomSurface(view: HTMLElement, sheet: HTMLElement, width: number, height: number, onZoom: (zoom: number) => void) {
  let zoom = 1;
  let fitting = true;
  const api = {
    get fitting() { return fitting; },
    get zoom() { return zoom; },
    scale(next: number, clientX?: number, clientY?: number, anchor?: { px: number; py: number }) {
      fitting = false;
      const bounds = view.getBoundingClientRect();
      const old = sheet.getBoundingClientRect();
      const x = clientX ?? bounds.left + view.clientWidth / 2;
      const y = clientY ?? bounds.top + view.clientHeight / 2;
      const px = anchor?.px ?? (x - old.left) / zoom, py = anchor?.py ?? (y - old.top) / zoom;
      zoom = Math.min(96, Math.max(Math.min(0.125, view.clientWidth / width, view.clientHeight / height), next));
      // Whole sizes: browsers round fractional ones differently for a picture and an overlay.
      sheet.style.width = Math.max(1, Math.round(width * zoom)) + 'px';
      sheet.style.height = Math.max(1, Math.round(height * zoom)) + 'px';
      onZoom(zoom);
      const rect = sheet.getBoundingClientRect();
      view.scrollLeft += rect.left + px * zoom - x;
      view.scrollTop += rect.top + py * zoom - y;
    },
    fit() {
      const ratio = Math.min((view.clientWidth - 16) / width, (view.clientHeight - 16) / height);
      api.scale(ratio);
      fitting = true;
    },
    anchorAt(x: number, y: number) {
      const rect = sheet.getBoundingClientRect();
      return { px: (x - rect.left) / zoom, py: (y - rect.top) / zoom, zoom };
    },
  };
  view.addEventListener('wheel', event => {
    event.preventDefault();
    event.stopPropagation();
    api.scale(zoom * 2 ** wheelStep(event), event.clientX, event.clientY);
  }, { passive: false });
  return api;
}

const STYLE = `
.pe-root {
  --panel: #36393f; --soft: #2f3237; --deep: #282c34; --edge: #44474d; --accent: #3b82f6;
  --ink: #ffffff; --sub: #9ca3af; --good: #86efac; --bad: #fca5a5;
  position: relative; display: flex; flex-direction: column; width: 100%; height: 100%;
  color: #e5e7eb; background: var(--panel); font: 13px/1.4 system-ui, sans-serif; overflow: hidden;
}
.pe-root button, .pe-root input, .pe-root select {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; flex: none;
  color: inherit; background: var(--soft); border: 1px solid var(--edge); border-radius: 6px;
  height: 30px; min-width: 30px; padding: 0 8px; font: inherit; white-space: nowrap; cursor: pointer;
}
.pe-root button:hover:not(:disabled), .pe-root :focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.pe-root button:disabled { opacity: .45; cursor: default; }
.pe-root button[aria-pressed=true], .pe-root .pe-primary { border-color: var(--accent); color: var(--ink); background: var(--accent); }
.pe-root .pe-row { display: flex; align-items: center; gap: 6px; padding: 7px 10px; flex: none; }
.pe-root .pe-tools { border-bottom: 1px solid var(--edge); flex-wrap: wrap; position: relative; }
.pe-root .pe-tools .pe-split { border-top-right-radius: 0; border-bottom-right-radius: 0; border-right: 0; }
.pe-root .pe-more {
  padding: 0; min-width: 24px; margin-left: -6px; font-size: 10px;
  border-top-left-radius: 0; border-bottom-left-radius: 0; border-left: 0;
  border-color: var(--accent); color: var(--ink); background: var(--accent);
  box-shadow: inset 1px 0 0 rgba(255,255,255,.45);
}
.pe-root .pe-more[hidden] { display: none; }
.pe-root .pe-more[aria-expanded=true] { background: #2563eb; }
.pe-root .pe-tools .pe-split:hover:not(:disabled), .pe-root .pe-more:hover:not(:disabled) { outline: 0; filter: brightness(1.1); }
.pe-root .pe-tools .pe-split:focus-visible, .pe-root .pe-more:focus-visible { outline-offset: -3px; }
.pe-root .pe-history { display: flex; gap: 4px; margin-right: 4px; padding-right: 8px; border-right: 1px solid var(--edge); }
.pe-root .pe-layers { margin-left: auto; display: flex; gap: 10px; }
.pe-root label { display: inline-flex; align-items: center; gap: 5px; white-space: nowrap; cursor: pointer; }
.pe-root input[type=checkbox] { width: 15px; height: 15px; min-width: 0; padding: 0; accent-color: var(--accent); }
.pe-root .pe-popup {
  position: absolute; z-index: 5; display: flex; flex-direction: column; gap: 6px; padding: 7px;
  background: var(--panel); border: 1px solid var(--edge); border-radius: 7px; box-shadow: 0 8px 22px rgba(0,0,0,.45);
}
.pe-root .pe-popup[hidden], .pe-root [hidden] { display: none !important; }
.pe-root .pe-view {
  touch-action: none; min-height: 0; flex: 1; overflow: auto; overscroll-behavior: contain; display: flex;
  background: #1e2126;
}
.pe-root .pe-sheet { margin: auto; flex: none; position: relative; box-shadow: 0 1px 9px rgba(0,0,0,.4); isolation: isolate; }
.pe-root .pe-sheet canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: crosshair; image-rendering: pixelated; }
.pe-root canvas.pe-checker { position: absolute; inset: 0; z-index: -1; pointer-events: none; }
.pe-root .pe-status { font-size: 12px; color: var(--sub); font-variant-numeric: tabular-nums; border-top: 1px solid var(--edge); }
.pe-root .pe-zoom { min-width: 46px; text-align: center; }
.pe-root .pe-colors { flex-wrap: wrap; border-top: 1px solid var(--edge); }
.pe-root .pe-ink { display: flex; align-items: center; gap: 6px; font-weight: 600; }
.pe-root .pe-ink output { font: 12px ui-monospace, monospace; min-width: 62px; }
.pe-root .pe-picker { width: 34px; box-shadow: inset 0 0 0 3px var(--soft); }
.pe-root .pe-search {
  display: flex; flex: 1 1 170px; align-items: center; height: 30px; min-width: 0;
  padding: 0 4px 0 8px; border-radius: 6px; border: 1px solid var(--edge); background: var(--deep);
  color: var(--sub); font: 12px ui-monospace, monospace;
}
.pe-root .pe-search:focus-within { border-color: var(--accent); }
.pe-root .pe-search input { flex: 1; min-width: 0; width: 0; height: 100%; padding: 0 3px; border: 0; outline: none; background: transparent; color: #f3f4f6; cursor: text; }
.pe-root .pe-search button { height: 22px; font: 12px system-ui; padding: 0 6px; min-width: 22px; }
.pe-root .pe-use i { display: inline-block; height: 12px; width: 12px; border: 1px solid var(--edge); border-radius: 2px; }
.pe-root .pe-use.pe-new { color: #fcd34d; border-color: currentColor; font-weight: 700; }
.pe-root .pe-clear-search { border: 0 !important; background: transparent !important; }
.pe-root .pe-swatches {
  flex: none; margin: 0 10px 8px; padding: 4px; overflow: auto; overscroll-behavior: contain;
  background: var(--deep); max-height: min(24dvh, 180px); scrollbar-width: thin; border-radius: 6px; position: relative;
}
.pe-root .pe-section > summary {
  cursor: pointer; padding: 2px 4px; font-weight: 600; font-size: 12px; user-select: none;
  position: sticky; top: -4px; z-index: 2; background: var(--deep); display: flex; align-items: center; gap: 4px;
}
.pe-root .pe-section > summary .pe-n { font-weight: 400; color: var(--sub); }
.pe-root .pe-section > summary button { height: 20px; min-width: 0; font-size: 11px; margin-left: auto; padding: 0 6px; }
.pe-root .pe-section + .pe-section { margin-top: 2px; border-top: 1px solid var(--edge); }
.pe-root .pe-empty { padding: 2px 4px 4px; color: var(--sub); font-size: 12px; }
.pe-root .pe-strip { position: relative; }
.pe-root .pe-strip button {
  position: absolute; width: 20px; height: 20px; min-width: 0; padding: 0; border: 0; border-radius: 0;
}
.pe-root .pe-strip [aria-pressed=true] { box-shadow: inset 0 0 0 2px white, inset 0 0 0 3px black; }
.pe-root .pe-strip .pe-hit { box-shadow: inset 0 0 0 2px gold, inset 0 0 0 3px black; }
.pe-root .pe-strip .pe-hit[aria-pressed=true] { box-shadow: inset 0 0 0 2px white, inset 0 0 0 3px black, 0 0 0 1px gold; }
.pe-root .pe-picks, .pe-root .pe-maskrow { flex: none; flex-wrap: wrap; padding-top: 0; }
.pe-root .pe-picks button { height: 28px; padding: 0 9px; }
.pe-root .pe-picks i { display: inline-block; width: 12px; height: 12px; border: 1px solid var(--edge); border-radius: 2px; }
.pe-root .pe-picked { flex: 1; min-width: 80px; font-size: 12px; color: var(--sub); }
.pe-root .pe-choose[aria-pressed=true] { background: var(--accent); }
.pe-root .pe-maskoff { height: 26px; font-size: 12px; color: #7dd3fc; border-color: currentColor; }
.pe-root .pe-choosing { touch-action: pan-y; }
.pe-root .pe-choosing .pe-strip button { cursor: cell; touch-action: pan-y; }
.pe-root .pe-choosing .pe-strip [aria-pressed=true]::before {
  content: '✓'; position: absolute; inset: 3px; border-radius: 50%; background: rgba(0,0,0,.75); color: #fff; font: 700 10px/14px system-ui; text-align: center;
}
.pe-root .pe-strip .pe-masked::after {
  --dash: linear-gradient(90deg, #7dd3fc 60%, #0c4a6e 0); --dashv: linear-gradient(#7dd3fc 60%, #0c4a6e 0);
  content: ''; position: absolute; inset: 0; pointer-events: none;
  background: var(--dash) 0 0 / 10px 2px repeat-x, var(--dash) 0 100% / 10px 2px repeat-x, var(--dashv) 0 0 / 2px 10px repeat-y, var(--dashv) 100% 0 / 2px 10px repeat-y;
  animation: pe-orbit .7s linear infinite;
}
.pe-root .pe-strip .pe-masked[aria-pressed=true] { box-shadow: inset 0 0 0 4px white, inset 0 0 0 5px black; }
@keyframes pe-orbit { to { background-position: 10px 0, -10px 100%, 0 -10px, 100% 10px; } }
@media (prefers-reduced-motion: reduce) { .pe-root .pe-strip .pe-masked::after { animation: none; } }
.pe-root .pe-swatches:not(.pe-choosing) .pe-strip button:is(:hover,:focus-visible) { z-index: 1; transform: scale(1.35); outline: 1px solid var(--panel); outline-offset: -1px; }
.pe-root .pe-footer { border-top: 1px solid var(--edge); flex-wrap: wrap; }
.pe-root .pe-footer button { font-weight: 600; padding: 0 14px; }
.pe-root .pe-stats { color: var(--sub); }
.pe-root .pe-error { color: #f87171; }
.pe-root .pe-error:not(:empty) { order: -1; width: 100%; }
.pe-root .pe-tip {
  position: fixed; z-index: 10000; pointer-events: none; display: none;
  padding: 6px 9px; border-radius: 7px; font-size: 12px; line-height: 1.4;
  background: #1e1e2e; border: 1px solid var(--edge); box-shadow: 0 8px 20px rgba(0,0,0,.6); color: #f5f5f5;
}
.pe-root .pe-tip b { font-family: ui-monospace, Menlo, Consolas, monospace; display: flex; align-items: center; gap: 6px; }
.pe-root .pe-tip i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; border: 1px solid rgba(255,255,255,.3); }
.pe-root .pe-tip div { color: var(--sub); margin-top: 2px; }
.pe-root .pe-sub-back { position: absolute; inset: 0; z-index: 20; background: rgba(0,0,0,.55); display: flex; align-items: center; justify-content: center; }
.pe-root .pe-sub {
  display: flex; flex-direction: column; gap: 9px; padding: 14px; width: min(440px, 94%); max-height: 92%;
  background: var(--panel); border: 1px solid var(--edge); border-radius: 10px; box-shadow: 0 14px 40px rgba(0,0,0,.5); overflow: auto;
}
.pe-root .pe-sub .pe-row { padding: 0; flex-wrap: wrap; }
.pe-root .pe-sub-back:has(.cp-dialog) { display: contents; }
.pe-root .cp-dialog {
  position: absolute; inset: 6px auto auto 6px; margin: 0; z-index: 10;
  width: min(390px, 96%); max-height: calc(100% - 12px); overflow: auto;
}
.pe-root .cp-layout { display: grid; grid-template-columns: 1fr; gap: 12px; }
.pe-root .cp-layout > div { min-width: 0; }
.pe-root .cp-head, .pe-root .cp-actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pe-root .cp-head { margin-bottom: 12px; }
.pe-root .cp-actions { justify-content: flex-end; margin-top: 6px; position: sticky; bottom: 0; padding: 6px 0; background: var(--panel); z-index: 2; }
.pe-root .cp-sample { width: 88px; height: 32px; display: flex; border: 1px solid var(--edge); overflow: hidden; border-radius: 6px; }
.pe-root .cp-sample i { flex: 1; }
.pe-root .cp-field {
    height: clamp(105px, 15dvh, 150px); position: relative; cursor: crosshair; touch-action: none;
    border-radius: 6px; background-image: linear-gradient(transparent, black), linear-gradient(to right, white, transparent);
}
.pe-root .cp-dot {
    position: absolute; width: 13px; height: 13px; border: 2px solid white; border-radius: 50%;
    transform: translate(-50%, -50%); box-shadow: 0 0 0 1px black, inset 0 0 0 1px black; pointer-events: none;
}
.pe-root .cp-dialog .cp-hue {
    display: block; appearance: none; width: 100%; height: 16px; margin: 14px 0; padding: 0;
    border-radius: 8px; border: 0; touch-action: none;
    background: linear-gradient(to right, red, yellow, lime, cyan, blue, magenta, red);
}
.pe-root .cp-hue::-webkit-slider-thumb { appearance: none; width: 10px; height: 21px; background: transparent; border-radius: 4px; border: 2px solid white; box-shadow: 0 0 0 1px black; }
.pe-root .cp-hue::-moz-range-thumb { width: 7px; height: 18px; background: transparent; border: 2px solid white; box-shadow: 0 0 0 1px black; }
.pe-root .cp-fields { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); gap: 7px; }
.pe-root .cp-fields label { display: flex; align-items: center; gap: 5px; color: var(--sub); }
.pe-root .cp-fields input { flex: 1; min-width: 0; width: 0; font: 13px ui-monospace, monospace; padding-inline: 5px; }
.pe-root .cp-fields input[type=number] { appearance: textfield; }
.pe-root .cp-fields input::-webkit-inner-spin-button { appearance: none; }
.pe-root .cp-fields input[aria-invalid=true] { border-color: var(--bad); }
.pe-root .cp-hex { grid-column: 1 / -1; }
.pe-root .cp-presets { display: grid; grid-template-columns: repeat(16,minmax(0,1fr)); margin-top: 8px; }
.pe-root .cp-presets button { border: 0; border-radius: 0; min-width: 0; padding: 0; width: 100%; height: auto; aspect-ratio: 1; }
.pe-root .cp-presets button:is(:hover,:focus-visible,[aria-pressed=true]) { outline: 2px solid white; outline-offset: -3px; box-shadow: inset 0 0 0 1px black, inset 0 0 0 4px black; z-index: 1; }
.pe-root .cp-dialog { padding: 12px; }
.pe-root .pe-status { order: 1; }
.pe-root .pe-brush-grid { display: grid; gap: 1px; width: min(260px, 100%); aspect-ratio: 1; margin: 0 auto; background: var(--edge); border: 1px solid var(--edge); touch-action: none; }
.pe-root .pe-brush-grid button { width: auto; height: auto; min-width: 0; padding: 0; border: 0; border-radius: 0; background: var(--deep); }
.pe-root .pe-brush-grid button[aria-pressed=true] { background: var(--accent); }
.pe-root .pe-brush-grid .pe-origin { box-shadow: inset 0 0 0 2px #fcd34d; }
.pe-root .pe-table { overflow: auto; max-height: 300px; border: 1px solid var(--edge); border-radius: 6px; }
.pe-root table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
.pe-root th, .pe-root td { padding: 3px 7px; text-align: right; border-bottom: 1px solid var(--edge); }
.pe-root th { position: sticky; top: 0; background: var(--soft); }
.pe-root th:first-child, .pe-root td:first-child { text-align: left; font-family: ui-monospace, monospace; white-space: nowrap; }
.pe-root td i { display: inline-block; width: 11px; height: 11px; margin-right: 5px; vertical-align: -1px; border: 1px solid var(--edge); }
.pe-root .pe-add { color: var(--good); }
.pe-root .pe-remove { color: var(--bad); }
.pe-root .pe-compose { position: absolute; inset: 0; z-index: 10; display: flex; flex-direction: column; background: var(--panel); }
.pe-root .pe-compose .pe-sheet canvas { cursor: move; }
.pe-root .pe-compose-bar { border-top: 1px solid var(--edge); flex-wrap: wrap; }
.pe-root .pe-compose-bar span { color: var(--sub); font-size: 12px; }
.pe-root canvas.pe-highlight {
  position: absolute; inset: 0; pointer-events: none; opacity: 0; transition: opacity 100ms;
}
.pe-root .pe-sidebar { display: contents; }
.pe-root .pe-toggle, .pe-root .pe-cancel { margin-left: auto; }

.pe-root .pe-tools { flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }
.pe-root .pe-tools button { padding: 0 7px; }
.pe-root .pe-options { min-height: 45px; gap: 12px; overflow-x: auto; scrollbar-width: thin; border-bottom: 1px solid var(--edge); font-size: 12px; }
.pe-root .pe-options > * { flex: none; display: inline-flex; align-items: center; gap: 5px; }
.pe-root .pe-options input[type=range], .pe-root .pe-opacity input { height: 20px; padding: 0; width: 90px; accent-color: var(--accent); }
.pe-root .pe-options input[type=number] { width: 48px; padding: 0 4px; cursor: text; }
.pe-root .pe-options select, .pe-root .pe-options button { height: 28px; }
.pe-root .pe-second { width: 24px; min-width: 24px; height: 24px; padding: 0; box-shadow: inset 0 0 0 2px var(--soft); }
.pe-root .pe-swap { height: 24px; min-width: 24px; padding: 0; }
.pe-root .pe-menu {
  position: absolute; z-index: 30; display: flex; flex-direction: column; min-width: 190px; max-height: 80%; overflow: auto; padding: 5px;
  background: var(--panel); border: 1px solid var(--edge); border-radius: 8px; box-shadow: 0 10px 28px rgba(0,0,0,.5);
}
.pe-root .pe-menu button { justify-content: space-between; gap: 18px; height: 28px; border: 0; background: transparent; }
.pe-root .pe-menu button:is(:hover,:focus-visible):not(:disabled) { background: var(--accent); outline: 0; }
.pe-root .pe-menu kbd { font: 11px system-ui; opacity: .65; }
.pe-root .pe-menu .pe-chip { width: 16px; height: 16px; opacity: 1; border: 1px solid var(--soft); border-radius: 3px; }
.pe-root .pe-menu hr { width: 100%; margin: 4px 0; border: 0; border-top: 1px solid var(--edge); }
.pe-root .pe-overlay { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
.pe-root .pe-overlay path { fill: none; vector-effect: non-scaling-stroke; stroke-width: 1; stroke: #fff; }
.pe-root .pe-overlay .pe-lines { fill: rgba(0,0,0,.3); stroke: none; }
.pe-root .pe-overlay .pe-ants { stroke: #000; stroke-dasharray: 4 4; }
.pe-root .pe-overlay .pe-ants.pe-march { animation: pe-march .6s linear infinite; }
@keyframes pe-march { to { stroke-dashoffset: 8; } }
@media (prefers-reduced-motion: reduce) { .pe-root .pe-overlay .pe-ants.pe-march { animation: none; } }
.pe-root canvas.pe-tint { position: absolute; inset: 0; pointer-events: none; }
.pe-root .pe-options .pe-tintcolor { width: 24px; min-width: 24px; height: 24px; padding: 0; box-shadow: inset 0 0 0 2px var(--soft); }
.pe-root .pe-layerbox { flex: none; border-top: 1px solid var(--edge); }
.pe-root .pe-layerbox > summary { padding: 6px 10px; font-weight: 600; cursor: pointer; user-select: none; }
.pe-root .pe-layerbox .pe-row { padding: 0 10px 6px; }
.pe-root .pe-llist { max-height: 176px; overflow: auto; margin: 0 10px 6px; background: var(--deep); border-radius: 6px; scrollbar-width: thin; }
.pe-root .pe-layer { display: flex; align-items: center; gap: 7px; padding: 3px 5px; cursor: pointer; border: 1px solid transparent; }
.pe-root .pe-layer[aria-selected=true] { background: rgba(59,130,246,.28); border-color: var(--accent); }
.pe-root .pe-layer.pe-over { border-top-color: gold; }
.pe-root .pe-layer canvas { width: 28px; height: 28px; image-rendering: pixelated; background: #4b5058; border: 1px solid var(--edge); }
.pe-root .pe-layer span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pe-root .pe-layer input { flex: 1; min-width: 0; height: 24px; justify-content: start; cursor: text; }
.pe-root .pe-layer button { height: 24px; min-width: 24px; padding: 0; border: 0; background: transparent; }
.pe-root .pe-layer button[aria-pressed=false] { opacity: .3; }
.pe-root .pe-lbtns button { flex: 1; min-width: 0; padding: 0; }
.pe-root .pe-opacity output { min-width: 36px; text-align: right; }
.pe-root .pe-opacity input { flex: 1; }
@media (min-width: 961px) and (min-height: 541px) {
  .pe-root {
    display: grid; grid-template-columns: clamp(360px, 26vw, 440px) minmax(0, 1fr);
    grid-template-rows: auto auto minmax(0, 1fr) auto;
  }
  .pe-root .pe-tools, .pe-root .pe-options { grid-column: 1 / -1; }
  .pe-root > .pe-view { grid-area: 3 / 2; }
  .pe-root .pe-sidebar {
    grid-area: 3 / 1 / -1; display: flex; flex-direction: column; min-height: 0;
    border-right: 1px solid var(--edge); overflow-y: auto;
  }
  .pe-root .pe-status { grid-area: 4 / 2; justify-content: flex-end; border-top: 1px solid var(--edge); }
  .pe-root .pe-coords { min-width: 100px; text-align: right; }
  .pe-root .pe-status .pe-toggle { margin-left: 8px; }
  .pe-root .pe-footer .pe-cancel { margin-left: 0; }
  .pe-root .cp-dialog { grid-area: 3 / 1 / -1 / 2; inset: 0; width: 100%; max-height: 100%; }
  .pe-root .pe-sort { flex: 1; min-width: 0; }
  .pe-root .pe-search { order: 1; flex-basis: calc(100% - 120px); }
  .pe-root .pe-choose { order: 2; }
  .pe-root .pe-swatches { flex: 1 0 80px; max-height: none; }
  .pe-root .pe-footer { display: grid; grid-template-columns: 1fr 1fr; }
  .pe-root .pe-error { grid-column: 1 / -1; overflow-wrap: anywhere; }
  .pe-root .pe-error:empty { display: none; }
  .pe-root .pe-stats { text-align: right; }
  .pe-root .pe-footer button { padding-inline: 4px; }
}
@media (max-width: 720px) {
  .pe-root .pe-tools button span { display: none; }
  .pe-root .pe-tools button { padding: 0 6px; }
  .pe-root .pe-layers { width: 100%; justify-content: center; margin-left: 0; font-size: 12px; }
  .pe-root .pe-coords, .pe-root .pe-ink > span { display: none; }
  .pe-root .pe-colors .pe-sort { flex: 1 1 60%; }
  .pe-root .pe-swatches { margin: 0 6px 6px; max-height: 22dvh; }
  .pe-root .pe-row { padding: 5px 7px; }
  .pe-root .pe-footer button { padding-inline: 6px; }
  .pe-root .pe-stats { display: none; }
}
@media (max-height: 540px) {
  .pe-root .pe-row { padding-block: 2px; }
  .pe-root .pe-tools button span { display: none; }
  .pe-root .pe-swatches { max-height: 64px; }
  .pe-root .pe-colors { flex-wrap: nowrap; overflow-x: auto; }
  .pe-root .pe-search { min-width: 140px; }
  .pe-root .pe-colors .pe-sort { flex: none; }
}
`;

export function mountDraw(root: HTMLElement, options: DrawOptions): DrawHandle {
  const { layer } = options;
  const { width, height } = layer;
  const draft = createDrawDoc(options.pixels, width, height, true);
  const host = document.createElement('div');
  host.className = 'pe-root';
  const PAINT = 'pencil eraser line shape';
  const choices = (list: string[][]) => list.map(([value, text]) => `<option value="${value}">${text}</option>`).join('');
  const slider = (key: string, label: string, min: number, max: number) => `${label}
    <input type="range" data-set="${key}" min="${min}" max="${max}" aria-label="${label}">
    <input type="number" data-set="${key}" min="${min}" max="${max}" aria-label="${label} value">`;
  host.innerHTML = `<style>${STYLE}</style>
    <div class="pe-row pe-tools">
      <div class="pe-history">
        <button class="pe-undo" aria-label="Undo" title="Undo (Ctrl+Z)">${icon('undo')}</button>
        <button class="pe-redo" aria-label="Redo" title="Redo (Ctrl+Y)">${icon('redo')}</button>
      </div>
      <button class="pe-edit" aria-haspopup="menu">Edit ▾</button>
      <div class="pe-layers">
        <label><input type="checkbox" class="pe-original" checked>Original</label>
        <label><input type="checkbox" class="pe-edits" checked>Edits</label>
        <label title="Green for painted or changed, red for erased, white for unchanged"><input type="checkbox" class="pe-mask">Mask</label>
      </div>
    </div>
    <div class="pe-row pe-options">
      <label data-for="shape">Shape <select data-set="shape">${choices([['rectangle', 'Rectangle'], ['ellipse', 'Ellipse'], ['triangle', 'Triangle'], ['diamond', 'Diamond'], ['hexagon', 'Hexagon'], ['star', 'Star']])}</select></label>
      <label data-for="shape">Style <select data-set="style">${choices([['outline', 'Outline'], ['fill', 'Filled'], ['both', 'Outline + second color']])}</select></label>
      <label data-for="select">Shape <select data-set="marquee">${choices([['rectangle', 'Rectangle'], ['ellipse', 'Ellipse'], ['lasso', 'Lasso']])}</select></label>
      <label data-for="select" title="Only select pixels painted on the current layer"><input type="checkbox" data-set="painted">Skip empty</label>
      <label data-for="gradient">Type <select data-set="gradient">${choices([['linear', 'Linear'], ['radial', 'Radial']])}</select></label>
      <label data-for="${PAINT}">${slider('size', 'Size', 1, 64)}</label>
      <label data-for="${PAINT}">Tip <select data-set="tip">${choices([['round', 'Round'], ['square', 'Square'], ['custom', 'Custom']])}</select></label>
      <button data-for="${PAINT}" class="pe-brushes">Edit tip…</button>
      <label data-for="fill wand">${slider('tolerance', 'Tolerance', 0, 255)}</label>
      <label data-for="select wand" title="Hold Shift to add, Alt to subtract, both to intersect">Mode <select data-set="mode">${choices([['replace', 'New'], ['add', 'Add'], ['subtract', 'Subtract'], ['intersect', 'Intersect']])}</select></label>
      <label data-for="fill wand" title="Only pixels touching the one you click"><input type="checkbox" data-set="contiguous">Connected</label>
      <label data-for="fill wand picker"><input type="checkbox" data-set="allLayers">All layers</label>
      <label data-for="gradient">Steps <select data-set="steps">${choices([['0', 'Smooth'], ...[2, 3, 4, 5, 6, 8, 12, 16, 24, 32].map(n => [String(n), String(n)])])}</select></label>
      <label data-for="gradient">Colors <select data-set="snap">${choices([['any', 'Any'], ['layer', 'Layer palette'], ['owned', 'Owned palette']])}</select></label>
      <label data-for="gradient"><input type="checkbox" data-set="dither">Dither</label>
      <label data-for="${PAINT} fill gradient" title="Below 100 leaves an even pattern of gaps">${slider('density', 'Density', 1, 100)}</label>
      <label data-for="pencil" title="Removes the extra corner pixels from 1 px lines"><input type="checkbox" data-set="perfect">Pixel perfect</label>
      <label data-for="${PAINT}"><input type="checkbox" data-set="mirrorX">Mirror ↔</label>
      <label data-for="${PAINT}"><input type="checkbox" data-set="mirrorY">Mirror ↕</label>
      <label data-for="${PAINT} fill gradient" title="Only recolor pixels that are already there"><input type="checkbox" data-set="lockAlpha">Lock transparency</label>
      <span data-for="move">${([['flipH', 'Flip horizontally'], ['flipV', 'Flip vertically'], ['rotateCCW', 'Rotate left'], ['rotateCW', 'Rotate right']])
    .map(([key, label]) => `<button data-turn="${key}" title="${label}" aria-label="${label}">${icon(key)}</button>`).join('')}</span>
      <span class="pe-tintbox">
        <label title="Color the selected area"><input type="checkbox" data-set="tint">Highlight</label>
        <button class="pe-tintcolor" aria-haspopup="dialog" aria-label="Highlight color" title="Highlight color"></button>
        <input type="range" data-set="tintOpacity" min="10" max="100" aria-label="Highlight opacity" title="Highlight opacity">
      </span>
    </div>
    <div class="pe-view">
      <div class="pe-sheet">
        <canvas class="pe-pixels" aria-label="Layer pixels"></canvas>
        <canvas class="pe-checker" aria-hidden="true"></canvas>
        <canvas class="pe-tint" aria-hidden="true" hidden></canvas>
        <canvas class="pe-highlight" aria-hidden="true"></canvas>
        <svg class="pe-overlay" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
          <path class="pe-lines" shape-rendering="crispEdges"/><path class="pe-stamp" shape-rendering="crispEdges"/><path class="pe-edge"/><path class="pe-ants"/><path class="pe-guide"/><path class="pe-guide pe-ants"/>
        </svg>
      </div>
    </div>
    <div class="pe-row pe-status">
      <span class="pe-dimensions"></span><span class="pe-coords"></span><span class="pe-selected"></span>
      <button class="pe-toggle" title="Show pixel grid at 8× or higher" aria-pressed="true">Grid</button>
      <button class="pe-out" aria-label="Zoom out">−</button>
      <span class="pe-zoom"></span>
      <button class="pe-in" aria-label="Zoom in">+</button>
      <button class="pe-fit">Fit</button>
    </div>
    <div class="pe-sidebar">
    <div class="pe-row pe-colors">
      <div class="pe-ink"><span>Paint</span><button class="pe-picker" aria-haspopup="dialog" aria-label="Choose paint color"></button>
        <button class="pe-second" aria-haspopup="dialog" aria-label="Choose second color" title="Second color"></button>
        <button class="pe-swap" aria-label="Swap colors" title="Swap colors (X)">⇄</button>
        <output class="pe-paint" aria-label="Selected paint color"></output></div>
      <div class="pe-search">
        <span aria-hidden="true">#</span>
        <input type="text" class="pe-search-input" aria-label="Search palette by hex" placeholder="Search hex" spellcheck="false" autocomplete="off">
        <button class="pe-use" hidden><i></i><span></span></button>
        <button class="pe-clear-search" aria-label="Clear search" hidden>×</button>
      </div>
      <select class="pe-sort" aria-label="Sort palette"></select>
      <button class="pe-choose" aria-pressed="false" title="Drag over palette colors to pick several">Select colors</button>
    </div>
    <div class="pe-row pe-picks" hidden>
      <span class="pe-picked" role="status"></span>
      <button data-pick="replace" title="Replace with paint color" aria-label="Replace with paint color">Replace <i></i></button>
      <button data-pick="mask" title="Paint only over these colors">Mask</button>
      <button data-pick="layer" title="Copy these colors to a new layer">New layer</button>
    </div>
    <div class="pe-row pe-maskrow" hidden><button class="pe-maskoff" title="Turn off the paint mask"></button></div>
    <div class="pe-swatches" role="group" aria-label="Palette">
      <details class="pe-section" data-key="image"><summary>Layer palette <span class="pe-n"></span></summary>
        <div class="pe-strip"></div><div class="pe-empty" hidden></div></details>
      <details class="pe-section" data-key="owned"><summary>Owned palette <span class="pe-n"></span></summary>
        <div class="pe-strip"></div><div class="pe-empty" hidden></div></details>
      <details class="pe-section" data-key="edits"><summary>New / edited colors <span class="pe-n"></span></summary>
        <div class="pe-strip"></div><div class="pe-empty" hidden></div></details>
    </div>
    <details class="pe-layerbox"><summary>Layers</summary>
      <div class="pe-llist" role="listbox" aria-label="Layers"></div>
      <label class="pe-row pe-opacity">Opacity <input type="range" min="0" max="100" aria-label="Layer opacity"><output></output></label>
      <div class="pe-row pe-lbtns">${([['add', 'New layer'], ['copy', 'Duplicate layer'], ['merge', 'Merge down'], ['up', 'Move layer up'], ['down', 'Move layer down'], ['trash', 'Delete layer']])
    .map(([key, label]) => `<button data-layer="${key}" title="${label}" aria-label="${label}">${icon(key)}</button>`).join('')}</div>
    </details>
    <div class="pe-row pe-footer">
      <button class="pe-preview">Preview in composition</button>
      <span class="pe-stats"></span>
      <span class="pe-error" role="alert"></span>
      <button class="pe-cancel">Cancel</button>
      <button class="pe-save pe-primary">Apply changes</button>
    </div>
    </div>
    <div class="pe-tip" role="tooltip"></div>`;
  root.appendChild(host);
  const get = <T extends Element = HTMLElement>(selector: string) => host.querySelector(selector) as T;

  get('.pe-dimensions').textContent = width + ' × ' + height;
  const canvas = get<HTMLCanvasElement>('.pe-pixels');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  // One checker tile per image pixel, so transparency lines up with pixels.
  const checker = get<HTMLCanvasElement>('.pe-checker');
  checker.width = width;
  checker.height = height;
  const tiles = new ImageData(width, height);
  const cells = new Uint32Array(tiles.data.buffer);
  const tileA = rgbaToWord(0x4b, 0x50, 0x58), tileB = rgbaToWord(0x35, 0x39, 0x40);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) cells[y * width + x] = (x + y) % 2 ? tileA : tileB;
  checker.getContext('2d')!.putImageData(tiles, 0, 0);
  draft.render(ctx, 'composite', true);

  const undoBtn = get<HTMLButtonElement>('.pe-undo'), redoBtn = get<HTMLButtonElement>('.pe-redo');
  const save = get<HTMLButtonElement>('.pe-save'), error = get('.pe-error');
  const view = get('.pe-view'), sheet = get('.pe-sheet');
  const picker = get<HTMLButtonElement>('.pe-picker'), second = get('.pe-second'), tintColor = get('.pe-tintcolor'), search = get<HTMLInputElement>('.pe-search-input');
  const gridBtn = get('.pe-toggle');
  const original = get<HTMLInputElement>('.pe-original'), edits = get<HTMLInputElement>('.pe-edits'), mask = get<HTMLInputElement>('.pe-mask');
  const tip = get('.pe-tip');
  let tool: Tool = 'pan';
  let held: Tool | null = null; // Space pans and Alt picks while held
  let stroke: null | {
    id: number; key: Tool; color: number; start: Point; last: Point; mode: SelectMode; path: Point[];
    left: number; top: number; x: number; y: number; shift: boolean; alt: boolean; menu: boolean;
  } = null;
  let panel: HTMLElement | null = null, menu: HTMLElement | null = null, compose: (() => void) | null = null, saving = false;
  let paint = 0, other = rgbaToWord(255, 255, 255); // color words
  const cleanups: (() => void)[] = [];

  function mode(): DraftMode {
    if (mask.checked) return 'mask';
    return !edits.checked ? 'original' : original.checked ? 'composite' : 'edits';
  }
  const activeTool = (): Tool => (mode() === 'original' ? 'pan' : held ?? tool);
  function cursor() {
    const key = activeTool();
    canvas.style.cursor = key === 'pan' ? 'grab' : key === 'move' ? 'move' : 'crosshair';
  }
  function refresh() {
    draft.render(ctx, mode());
    palette.refresh();
    undoBtn.disabled = !draft.canUndo;
    redoBtn.disabled = !draft.canRedo;
    save.disabled = !draft.dirty || saving;
    get('.pe-stats').textContent = draft.changed ? draft.changed.toLocaleString() + ' changed' : '';
    showLayers();
    showSelection();
  }
  for (const input of [original, edits, mask]) {
    input.onchange = () => {
      if (!edits.checked && !original.checked) (input === edits ? original : edits).checked = true;
      original.disabled = edits.disabled = mask.checked;
      draft.render(ctx, mode(), true);
      error.textContent = '';
      cursor();
    };
  }

  // ── Sub panels (brushes, colors, review) and menus ────────────────────
  function dismiss() {
    if (!panel) return;
    panel.remove();
    panel = null;
  }
  function openPanel(name: string, setup: (el: HTMLElement) => void) {
    if (panel || stroke || saving) return;
    panel = document.createElement('div');
    panel.className = 'pe-sub-back';
    const box = document.createElement('div');
    box.className = 'pe-sub';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', name);
    panel.appendChild(box);
    panel.onpointerdown = e => { if (e.target === panel) dismiss(); };
    host.appendChild(panel);
    setup(box);
    (box.querySelector<HTMLElement>('[autofocus], button.pe-primary'))?.focus();
  }
  function closeMenu() {
    menu?.remove();
    menu = null;
  }
  type MenuItem = null | { text: string; keys?: string; color?: number; off?: boolean; run: () => void };
  function openMenu(items: MenuItem[], x: number, y: number) {
    closeMenu();
    menu = document.createElement('div');
    menu.className = 'pe-menu';
    menu.setAttribute('role', 'menu');
    for (const item of items) {
      if (!item) { menu.append(document.createElement('hr')); continue; }
      const btn = document.createElement('button'), keys = document.createElement('kbd');
      btn.setAttribute('role', 'menuitem');
      btn.disabled = Boolean(item.off);
      keys.textContent = item.keys ?? '';
      if (item.color !== undefined) { keys.className = 'pe-chip'; keys.style.background = wordToCss(item.color); }
      btn.append(item.text, keys);
      btn.onclick = () => { closeMenu(); item.run(); };
      menu.append(btn);
    }
    host.append(menu);
    const box = host.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(x - box.left, box.width - menu.offsetWidth - 4)) + 'px';
    menu.style.top = Math.max(4, Math.min(y - box.top, box.height - menu.offsetHeight - 4)) + 'px';
  }
  host.addEventListener('pointerdown', e => {
    if (menu && !menu.contains(e.target as Node) && !get('.pe-edit').contains(e.target as Node)) {
      closeMenu();
      // Clicking away only closes the menu. It must not draw, or drop the selection.
      if (e.button === 0 && view.contains(e.target as Node)) e.stopPropagation();
    }
  }, true);

  // After a mouse click, give the keyboard back to the tools. Otherwise Space
  // presses the last button again instead of panning.
  host.addEventListener('click', e => {
    const used = (e.target as Element).closest<HTMLElement>('button, input[type=checkbox]');
    if (e.detail && used && !used.closest('.pe-sub')) used.blur();
  });

  // ── Tools and their options ───────────────────────────────────────────
  const settings = {
    size: 1, tip: 'round', shape: 'rectangle', style: 'outline', marquee: 'rectangle', painted: false, mode: 'replace',
    version: 2, tolerance: 0, contiguous: true, allLayers: true, gradient: 'linear', steps: '0', snap: 'any', dither: false,
    density: 100, perfect: false, mirrorX: false, mirrorY: false, lockAlpha: false,
    tint: false, tintColor: '#FF00FF', tintOpacity: 45,
    custom: { size: 5, points: [{ x: 0, y: 0 }] } as CustomBrush,
  };
  try {
    const saved = JSON.parse(localStorage.getItem('draw.settings') || '{}');
    // Before the Edits layer this was off by default; now Fill and Eyedropper need it on.
    if (saved.version !== settings.version) delete saved.allLayers;
    Object.assign(settings, saved, { version: settings.version });
  } catch { /* use defaults */ }
  const values = settings as unknown as Record<string, unknown>;
  const fields = Array.from(host.querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-set]'));
  let brush: Point[] = [];
  function applySettings(skip?: Element) {
    for (const el of fields) {
      if (el === skip) continue;
      const value = values[el.dataset.set!];
      if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = Boolean(value);
      else el.value = String(value);
    }
    const custom = settings.tip === 'custom';
    brush = custom ? settings.custom.points.map(p => ({ x: p.x, y: -p.y })) : brushPoints(settings.size, settings.tip === 'round');
    for (const el of fields) if (el.dataset.set === 'size') el.disabled = custom;
    const { density, mirrorX, mirrorY, lockAlpha } = settings;
    Object.assign(draft.options, { density, mirrorX, mirrorY, lockAlpha });
    showOptions();
    showTint();
    try { localStorage.setItem('draw.settings', JSON.stringify(settings)); } catch { /* private mode */ }
  }
  for (const el of fields) {
    const numeric = el instanceof HTMLInputElement && (el.type === 'range' || el.type === 'number');
    el.addEventListener(numeric ? 'input' : 'change', () => {
      const key = el.dataset.set!;
      if (el instanceof HTMLInputElement && el.type === 'checkbox') values[key] = el.checked;
      else if (el instanceof HTMLInputElement && numeric) {
        if (!Number.isFinite(el.valueAsNumber)) return; // still typing
        values[key] = Math.max(+el.min, Math.min(+el.max, Math.round(el.valueAsNumber)));
      } else values[key] = el.value;
      applySettings(numeric ? el : undefined);
      if (el instanceof HTMLSelectElement) el.blur(); // give the keyboard back to the tools
    });
    if (numeric) el.addEventListener('blur', () => applySettings());
  }
  function showOptions() {
    for (const el of Array.from(host.querySelectorAll<HTMLElement>('[data-for]'))) {
      el.hidden = !el.dataset.for!.split(' ').includes(tool) || (el.classList.contains('pe-brushes') && settings.tip !== 'custom');
    }
    // A selection outlives its tool, so its highlight can be changed from any of them.
    get('.pe-tintbox').hidden = !draft.mask && !SELECTING.includes(tool);
    tintColor.hidden = get('[data-set=tintOpacity]').hidden = !settings.tint;
  }
  const tools = TOOLS.map(([key, label, letter]) => {
    const btn = document.createElement('button');
    btn.dataset.tool = key;
    btn.title = `${label} (${letter.toUpperCase()})` + (key === 'pencil' ? ' · right-click erases' : SELECTING.includes(key) ? ' · right-click for menu' : '');
    btn.setAttribute('aria-label', label);
    btn.innerHTML = icon(key);
    btn.onclick = () => selectTool(key);
    get('.pe-edit').before(btn);
    return btn;
  });
  function selectTool(key: Tool) {
    tool = key;
    for (const btn of tools) btn.setAttribute('aria-pressed', String(btn.dataset.tool === key));
    showOptions();
    clearStamp();
    cursor();
  }
  get('.pe-brushes').onclick = () => openPanel('Brushes', el => brushPanel(el, settings.custom, next => {
    settings.custom = next;
    applySettings();
  }, dismiss));

  // ── Colors ────────────────────────────────────────────────────────────
  const palette = createPalette();
  function choose(word: number) {
    paint = word;
    picker.style.background = wordToCss(word);
    get('.pe-paint').textContent = wordToHex(word);
    palette.select(word);
    if (tool === 'picker' || tool === 'eraser') selectTool('pencil');
  }
  function chooseSecond(word: number) {
    other = word;
    second.style.background = wordToCss(word);
  }
  function swapColors() {
    const was = paint;
    paint = other;
    picker.style.background = wordToCss(paint);
    get('.pe-paint').textContent = wordToHex(paint);
    palette.select(paint);
    chooseSecond(was);
  }
  get('.pe-swap').onclick = swapColors;
  function pickColor(from: HTMLElement, name: string, word: () => number, use: (word: number) => void) {
    from.onclick = () => {
      if (panel) return dismiss();
      openPanel(name, el => colorPanel(el, wordToHex(word()), value => use(hexToWord(value)!), dismiss));
    };
  }
  pickColor(picker, 'Choose paint color', () => paint, choose);
  pickColor(second, 'Choose second color', () => other, chooseSecond);
  pickColor(tintColor, 'Choose highlight color', () => hexToWord(settings.tintColor)!, word => { settings.tintColor = wordToHex(word); applySettings(); });
  host.addEventListener('pointerdown', event => {
    if (!panel?.querySelector('.cp-dialog') || !(event.target instanceof Node) || panel.contains(event.target) ||
        [picker, second, tintColor].some(btn => btn.contains(event.target as Node))) return;
    dismiss();
    if (view.contains(event.target)) event.stopPropagation();
  }, true);
  function replaceColors(words: readonly number[]) {
    const before = draft.revision;
    if (!edit(() => draft.replaceColors(words, paint), 'replace') || draft.revision !== before) return;
    error.textContent = draft.mask ? 'None of those pixels are selected.'
      : draft.paintWords.length ? 'Outside the paint mask.' : draft.nothing('replace');
  }
  function maskColors(words: readonly number[]) {
    if (stroke || saving) return;
    error.textContent = '';
    draft.setPaintMask(words);
    palette.update();
  }
  function layerFromColors(words: readonly number[]) {
    if (stroke || saving) return;
    error.textContent = draft.layerFromColors(words, words.length === 1 ? wordToHex(words[0]) : words.length.toLocaleString() + ' colors');
    refresh();
  }
  const canMask = (words: readonly number[]) => words.some(w => draft.counts.get(w) || draft.paintWords.includes(w));
  function colorMenu(word: number, x: number, y: number) {
    const masked = draft.paintWords, on = masked.includes(word);
    openMenu([
      { text: 'Use as second color', run: () => chooseSecond(word) },
      { text: 'Select this color', run: () => { draft.selectColor(word, 0, settings.mode as SelectMode, true); refresh(); } },
      { text: 'Replace with paint color', off: word === paint, run: () => replaceColors([word]) },
      { text: 'New layer from this color', off: !draft.counts.get(word), run: () => layerFromColors([word]) },
      null,
      { text: on ? 'Remove from paint mask' : masked.length ? 'Add to paint mask' : 'Paint only over this color', off: !canMask([word]),
        run: () => maskColors(on ? masked.filter(w => w !== word) : [...masked, word]) },
    ], x, y);
  }

  function createPalette() {
    const overlay = get<HTMLCanvasElement>('.pe-highlight');
    let highlight: ImageData, words: Uint32Array;
    const swatches = get('.pe-swatches');
    const use = get('.pe-use'), clear = get('.pe-clear-search'), sort = get<HTMLSelectElement>('.pe-sort');
    const remember = (key: string, value: string) => { try { localStorage.setItem('draw.' + key, value); } catch { /* private mode */ } };
    const recall = (key: string) => { try { return localStorage.getItem('draw.' + key); } catch { return null; } };
    for (const option of SORTS) sort.add(new Option(option.text, option.value));
    const savedSort = recall('paletteSort');
    sort.value = SORTS.some(o => o.value === savedSort) ? savedSort! : 'default';
    let selected: number | null = null, hits = new Set<number>(), version = 0, ownedCache: number[] | null = null;
    let renderedRevision = -1, later = 0;
    cleanups.push(() => clearTimeout(later));
    const count = (word: number) => draft.counts.get(word) || 0;
    // A masked color stays listed once it is painted over, so it can be unmasked.
    const paintedOver = () => draft.paintWords.filter(w => !count(w));

    let choosing = false, picks = new Set<number>();
    let sweep: null | { id: number; on: boolean; x: number; y: number; before: number[] } = null;

    const defaults: Record<string, boolean> = { image: true, owned: false, edits: true };
    interface Section {
      key: string; el: HTMLDetailsElement; strip: HTMLElement; empty: HTMLElement; label: HTMLElement;
      colors: number[]; signature: string | null; pixels: (w: number) => number; base: () => number[]; note: string;
    }
    const sections: Section[] = Array.from(swatches.querySelectorAll<HTMLDetailsElement>('.pe-section'), el => {
      const key = el.dataset.key!;
      const stored = recall('section.' + key);
      el.open = stored === null ? defaults[key] : stored === '1';
      const section: Section = {
        key, el, strip: el.querySelector('.pe-strip')!, empty: el.querySelector('.pe-empty')!,
        label: el.querySelector('.pe-n')!, colors: [], signature: null,
        pixels: key === 'edits' ? w => draft.editCounts().get(w) || 0 : count,
        base() {
          if (key === 'owned') return (ownedCache ??= options.owned()).slice();
          if (key === 'edits') return Array.from(draft.editCounts().keys());
          return Array.from(draft.counts.keys()).filter(w => count(w) > 0).concat(paintedOver());
        },
        note: ({
          image: 'The layer has no pixels yet.',
          owned: 'No owned colors saved yet.',
          edits: 'Nothing painted yet.',
        } as Record<string, string>)[key],
      };
      el.addEventListener('toggle', () => {
        remember('section.' + key, el.open ? '1' : '0');
        section.signature = null;
        render();
      });
      return section;
    });
    if (options.fetchOwned) {
      const fetchBtn = document.createElement('button');
      fetchBtn.textContent = 'Fetch from GeoPixels…';
      fetchBtn.className = 'pe-fetch-owned';
      fetchBtn.onclick = e => { e.preventDefault(); options.fetchOwned!(); };
      sections.find(s => s.key === 'owned')!.el.querySelector('summary')!.appendChild(fetchBtn);
    }

    const terms = () => search.value.split(/[\s,]+/).map(t => t.toUpperCase()).filter(Boolean);
    // The # is implied (shown left of the field): keep hex digits and separators only.
    function clean() {
      const next = search.value.replace(/#/g, '').replace(/[^0-9a-f\s,]/gi, '').toUpperCase();
      if (next !== search.value) {
        const caret = Math.max(0, (search.selectionStart ?? next.length) - (search.value.length - next.length));
        search.value = next;
        search.setSelectionRange(caret, caret);
      }
    }
    // One complete hex is a paint candidate, flagged New when the layer lacks it.
    function candidate() {
      const list = terms();
      return list.length === 1 ? hexToWord(list[0]) : null;
    }
    function syncSearchControls() {
      const word = candidate();
      clear.hidden = !search.value;
      use.hidden = word === null;
      if (word === null) return;
      const isNew = !count(word);
      (use.querySelector('i') as HTMLElement).style.background = wordToCss(word);
      use.querySelector('span')!.textContent = isNew ? 'New' : 'Use';
      use.classList.toggle('pe-new', isNew);
      use.title = (isNew ? 'Not on this layer yet. ' : '') + 'Paint with ' + wordToHex(word) + ' (Enter)';
      use.setAttribute('aria-label', use.title);
    }
    function rebuild() {
      const list = terms();
      hits = new Set();
      const order = sort.value;
      for (const section of sections) {
        const base = section.base(), n = section.pixels;
        const local = new Set<number>();
        if (list.length) {
          for (const word of base) {
            const hex = wordToHex(word).slice(1);
            if (list.some(term => hex.includes(term))) { local.add(word); hits.add(word); }
          }
        }
        base.sort((a, b) => {
          if (local.size) {
            const ha = local.has(a), hb = local.has(b);
            if (ha !== hb) return ha ? -1 : 1;
          }
          const byHex = hexOrder(a) - hexOrder(b);
          switch (order) {
            case 'leastUsed': return (n(a) - n(b)) || byHex;
            case 'byColor': return byHex;
            case 'byColorRev': return -byHex;
            default: return (n(b) - n(a)) || byHex;
          }
        });
        section.colors = base;
        section.signature = null;
        const shown = base.length - (section.key === 'image' ? paintedOver().length : 0);
        section.label.textContent = '(' + shown.toLocaleString() + (local.size ? ', ' + local.size + ' found' : '') + ')';
        section.empty.hidden = base.length > 0;
        section.empty.textContent = section.note;
      }
      version++;
      syncSearchControls();
    }
    function describe(section: Section, word: number) {
      const n = section.pixels(word);
      return wordToHex(word) + ' · ' + n.toLocaleString() + (n === 1 ? ' pixel' : ' pixels') + (section.key === 'edits' ? ' painted' : '')
        + (draft.paintWords.includes(word) ? ' · paint mask' : '');
    }
    function showTip(e: MouseEvent, section: Section, word: number) {
      if ((e as PointerEvent).pointerType === 'touch') return;
      if (!highlight) {
        overlay.width = width;
        overlay.height = height;
        highlight = new ImageData(width, height);
        words = new Uint32Array(highlight.data.buffer);
      }
      draft.highlight(words, word, mode());
      overlay.getContext('2d')!.putImageData(highlight, 0, 0);
      overlay.style.opacity = '1';
      const n = section.pixels(word);
      tip.innerHTML = '';
      const head = document.createElement('b');
      const dot = document.createElement('i');
      dot.style.background = wordToCss(word);
      head.append(dot, wordToHex(word));
      const line = document.createElement('div');
      const total = width * height;
      line.textContent = n.toLocaleString() + ' px' + (section.key === 'edits' ? ' painted' : '')
        + (section.key !== 'edits' && n ? ' · ' + (n / total * 100).toFixed(n / total < 0.001 ? 3 : 1) + '%' : '');
      tip.append(head, line);
      tip.style.display = 'block';
      moveTip(e);
    }
    function moveTip(e: MouseEvent) {
      if (tip.style.display === 'none') return;
      const margin = 14, rect = tip.getBoundingClientRect();
      let left = e.clientX + margin, top = e.clientY + margin;
      if (left + rect.width > window.innerWidth) left = e.clientX - rect.width - margin;
      if (top + rect.height > window.innerHeight) top = e.clientY - rect.height - margin;
      tip.style.left = Math.max(4, left) + 'px';
      tip.style.top = Math.max(4, top) + 'px';
    }
    const hideTip = () => {
      tip.style.display = 'none';
      overlay.style.opacity = '0';
    };
    function renderSection(section: Section, box: DOMRect) {
      const { strip, colors } = section;
      if (!section.el.open) {
        if (strip.firstChild) {
          hideTip();
          strip.replaceChildren();
        }
        section.signature = null;
        return;
      }
      const columns = Math.max(1, Math.floor(strip.clientWidth / 20));
      strip.style.height = Math.ceil(colors.length / columns) * 20 + 'px';
      // Draw only the rows that intersect the scroll viewport.
      const top = strip.getBoundingClientRect().top;
      const firstRow = Math.max(0, Math.floor((box.top - top) / 20) - 1);
      const lastRow = Math.ceil((box.bottom - top) / 20) + 1;
      const first = Math.min(colors.length, firstRow * columns);
      const end = Math.max(first, Math.min(colors.length, lastRow * columns));
      const key = [first, end, columns, version].join('/');
      if (section.signature !== key) {
        section.signature = key;
        hideTip();
        strip.replaceChildren();
        for (let i = first; i < end; i++) {
          const word = colors[i];
          const btn = document.createElement('button');
          btn.dataset.word = String(word);
          btn.style.background = wordToCss(word);
          btn.style.left = (i % columns) * 20 + 'px';
          btn.style.top = Math.floor(i / columns) * 20 + 'px';
          btn.onpointerenter = e => showTip(e, section, word);
          btn.onpointermove = moveTip;
          btn.onpointerleave = hideTip;
          btn.onclick = e => {
            if (!choosing) return choose(word);
            if (e.detail) return; // the pointer already picked it
            if (!picks.delete(word)) picks.add(word);
            showPicks();
          };
          btn.oncontextmenu = e => {
            e.preventDefault();
            hideTip();
            if (!choosing) return colorMenu(word, e.clientX, e.clientY);
            sweep = null;
            picks.add(word);
            showPicks();
            pickMenu(e.clientX, e.clientY);
          };
          strip.appendChild(btn);
        }
      }
      const masked = new Set(draft.paintWords);
      for (const btn of Array.from(strip.children) as HTMLElement[]) {
        const word = Number(btn.dataset.word);
        btn.setAttribute('aria-label', describe(section, word));
        btn.setAttribute('aria-pressed', String(choosing ? picks.has(word) : word === selected));
        btn.classList.toggle('pe-masked', masked.has(word));
        btn.classList.toggle('pe-hit', hits.has(word));
      }
    }
    function render() {
      const box = swatches.getBoundingClientRect();
      for (const section of sections) renderSection(section, box);
    }
    function update() {
      rebuild();
      renderedRevision = draft.revision;
      render();
      showPicks();
      const n = draft.paintWords.length;
      get('.pe-maskrow').hidden = !n;
      get('.pe-maskoff').textContent = `Paint mask: ${n.toLocaleString()} ${n === 1 ? 'color' : 'colors'} ✕`;
    }

    // ── Picking several colors ──────────────────────────────────────────
    const chooseBtn = get('.pe-choose'), pickBar = get('.pe-picks');
    const pickActions: Record<string, (words: number[]) => void> = { replace: replaceColors, mask: maskColors, layer: layerFromColors };
    const cannot: Record<string, (words: number[]) => boolean> = {
      replace: words => !words.some(w => w !== paint && count(w)),
      mask: words => !canMask(words),
      layer: words => !words.some(count),
    };
    function showPicks() {
      if (!choosing) return;
      const words = Array.from(picks), n = words.reduce((sum, w) => sum + count(w), 0);
      get('.pe-picked').textContent = words.length
        ? `${words.length.toLocaleString()} ${words.length === 1 ? 'color' : 'colors'} · ${n.toLocaleString()} px` : 'Drag over colors';
      for (const btn of Array.from(pickBar.querySelectorAll<HTMLButtonElement>('[data-pick]'))) btn.disabled = cannot[btn.dataset.pick!](words);
      pickBar.querySelector('i')!.style.background = wordToCss(paint);
      render();
    }
    function setChoosing(on: boolean) {
      choosing = on;
      sweep = null;
      picks.clear();
      pickBar.hidden = !on;
      chooseBtn.setAttribute('aria-pressed', String(on));
      swatches.classList.toggle('pe-choosing', on);
      showPicks();
      render();
    }
    function runPick(key: string) {
      const words = Array.from(picks);
      setChoosing(false);
      pickActions[key](words);
    }
    function pickMenu(x: number, y: number) {
      const words = Array.from(picks), what = words.length === 1 ? 'this color' : words.length.toLocaleString() + ' colors';
      openMenu([
        { text: `Replace ${what} with paint color`, off: cannot.replace(words), run: () => runPick('replace') },
        { text: `Paint only over ${what}`, off: cannot.mask(words), run: () => runPick('mask') },
        { text: `New layer from ${what}`, off: cannot.layer(words), run: () => runPick('layer') },
      ], x, y);
    }
    chooseBtn.onclick = () => { closeMenu(); hideTip(); setChoosing(!choosing); };
    for (const btn of Array.from(pickBar.querySelectorAll<HTMLElement>('[data-pick]'))) btn.onclick = () => runPick(btn.dataset.pick!);
    get('.pe-maskoff').onclick = () => maskColors([]);

    /** The palette color at a screen position, from the layout alone. */
    function colorAt(x: number, y: number): number | undefined {
      const box = swatches.getBoundingClientRect();
      if (y < box.top || y >= box.bottom) return undefined;
      for (const { el, strip, colors } of sections) {
        if (!el.open) continue;
        const area = strip.getBoundingClientRect(), columns = Math.max(1, Math.floor(strip.clientWidth / 20));
        const column = Math.floor((x - area.left) / 20), row = Math.floor((y - area.top) / 20);
        if (y < Math.max(area.top, el.querySelector('summary')!.getBoundingClientRect().bottom) || y >= area.bottom) continue;
        return column >= 0 && column < columns ? colors[row * columns + column] : undefined;
      }
      return undefined;
    }
    /** Pick (or unpick) everything between the last position and this one. */
    function sweepTo(event: PointerEvent) {
      if (!sweep) return;
      const dx = event.clientX - sweep.x, dy = event.clientY - sweep.y, steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 6));
      for (let i = 0; i <= steps; i++) {
        const word = colorAt(sweep.x + dx * i / steps, sweep.y + dy * i / steps);
        if (word === undefined) continue;
        if (sweep.on) picks.add(word);
        else picks.delete(word);
      }
      sweep.x = event.clientX;
      sweep.y = event.clientY;
      showPicks();
    }
    swatches.addEventListener('pointerdown', e => {
      const word = colorAt(e.clientX, e.clientY);
      if (!choosing || sweep || e.button !== 0 || word === undefined || !(e.target as Element).closest('.pe-strip button')) return;
      hideTip();
      sweep = { id: e.pointerId, on: !picks.has(word), x: e.clientX, y: e.clientY, before: Array.from(picks) };
      try { swatches.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
      // A finger may be about to scroll: wait until it moves sideways or lifts.
      if (e.pointerType !== 'touch') sweepTo(e);
    });
    swatches.addEventListener('pointermove', e => { if (sweep?.id === e.pointerId) sweepTo(e); });
    swatches.addEventListener('pointerup', e => {
      if (sweep?.id !== e.pointerId) return;
      sweepTo(e);
      sweep = null;
    });
    swatches.addEventListener('pointercancel', e => {
      if (sweep?.id !== e.pointerId) return;
      picks = new Set(sweep.before);
      sweep = null;
      showPicks();
    });
    sort.onchange = () => { remember('paletteSort', sort.value); update(); };
    search.oninput = () => {
      clean();
      update();
      // Respect the visible palettes if a color occurs in several.
      const matches = sections.filter(s => hits.has(s.colors[0]));
      const target = matches.find(s => s.el.open) || matches[0];
      if (target) {
        if (!target.el.open) target.el.open = true;
        swatches.scrollTop += target.el.getBoundingClientRect().top - swatches.getBoundingClientRect().top;
      }
    };
    clear.onclick = () => { search.value = ''; update(); search.focus(); };
    use.onclick = () => pickSearch();
    function pickSearch() {
      const word = candidate();
      if (word !== null) choose(word);
    }
    const observer = new ResizeObserver(() => render());
    observer.observe(swatches);
    cleanups.push(() => observer.disconnect());
    swatches.onscroll = () => { hideTip(); render(); };
    update();
    return {
      select(word: number) { selected = word; render(); showPicks(); },
      update,
      get choosing() { return choosing; },
      stopChoosing: () => setChoosing(false),
      refresh() {
        // Pan and resize do not change the colors or their order.
        if (draft.revision === renderedRevision) return render();
        clearTimeout(later);
        // Photos can hold 100,000+ colors: sort those once drawing pauses.
        if (draft.counts.size > 5000 && renderedRevision >= 0) later = window.setTimeout(update, 300);
        else update();
      },
      refreshOwned() { ownedCache = null; update(); },
      pickSearch,
      hideTip,
    };
  }

  // ── Zoom, pan and gestures ────────────────────────────────────────────
  const surface = zoomSurface(view, sheet, width, height, zoom => {
    queueGrid();
    get('.pe-zoom').textContent = Math.round(zoom * 100) + '%';
  });
  const scale = (next: number, x?: number, y?: number, anchor?: { px: number; py: number }) => {
    if (!stroke) surface.scale(next, x, y, anchor);
  };
  get('.pe-in').onclick = () => scale(surface.zoom * 2 ** ZOOM_STEP);
  get('.pe-out').onclick = () => scale(surface.zoom / 2 ** ZOOM_STEP);
  get('.pe-fit').onclick = () => surface.fit();
  gridBtn.onclick = () => {
    gridBtn.setAttribute('aria-pressed', String(gridBtn.getAttribute('aria-pressed') !== 'true'));
    queueGrid();
  };

  // The grid is drawn in the overlay, in image pixels, so it always lands on the
  // picture's own edges. A repeating CSS background rounds every tile to a screen
  // pixel, and that error adds up along the image. Only visible lines are drawn.
  const lines = get<SVGPathElement>('.pe-lines');
  let gridFrame = 0;
  function queueGrid() {
    if (!gridFrame) gridFrame = requestAnimationFrame(drawGrid);
  }
  function drawGrid() {
    cancelAnimationFrame(gridFrame);
    gridFrame = 0;
    if (surface.zoom < 8 || gridBtn.getAttribute('aria-pressed') !== 'true') return lines.setAttribute('d', '');
    const seen = view.getBoundingClientRect(), rect = canvas.getBoundingClientRect();
    const sx = rect.width / width, sy = rect.height / height;
    const x0 = Math.max(0, Math.floor((seen.left - rect.left) / sx)), x1 = Math.min(width, Math.ceil((seen.right - rect.left) / sx));
    const y0 = Math.max(0, Math.floor((seen.top - rect.top) / sy)), y1 = Math.min(height, Math.ceil((seen.bottom - rect.top) / sy));
    // Whole screen pixels, plus a hair so rounding never drops a line.
    const dpr = window.devicePixelRatio || 1, thick = (Math.max(1, Math.floor(dpr)) + 0.004) / dpr;
    const parts: string[] = [];
    for (let x = x0; x < x1; x++) parts.push(`M${x} ${y0}h${thick / sx}V${y1}h${-thick / sx}z`);
    for (let y = y0; y < y1; y++) parts.push(`M${x0} ${y}H${x1}v${thick / sy}H${x0}z`);
    lines.setAttribute('d', parts.join(''));
  }
  view.addEventListener('scroll', queueGrid);
  window.addEventListener('resize', queueGrid);
  cleanups.push(() => { cancelAnimationFrame(gridFrame); window.removeEventListener('resize', queueGrid); });

  const viewResize = new ResizeObserver(() => {
    if (surface.fitting && !stroke && !compose && view.clientHeight) surface.fit();
    drawGrid();
  });
  viewResize.observe(view);
  cleanups.push(() => viewResize.disconnect());

  // ── Brush, selection and guide overlays ───────────────────────────────
  const stampPath = get<SVGPathElement>('.pe-stamp'), edgePath = get<SVGPathElement>('.pe-edge'), antsPath = get<SVGPathElement>('.pe-ants');
  const guides = Array.from(host.querySelectorAll<SVGPathElement>('.pe-guide'));
  const tint = get<HTMLCanvasElement>('.pe-tint');
  const guide = (d: string) => { for (const path of guides) path.setAttribute('d', d); };
  let shownBrush: Point[] | null = null, hover: PointerEvent | null = null;
  function clearStamp() {
    hover = null;
    stampPath.style.display = 'none';
  }
  function previewStamp(event: PointerEvent) {
    const key = activeTool();
    if (event.target !== canvas || event.pointerType === 'touch' || event.buttons || stroke || saving || panel ||
        !['pencil', 'eraser', 'line', 'shape'].includes(key)) return clearStamp();
    hover = event;
    if (shownBrush !== brush) {
      shownBrush = brush;
      const reach = Math.max(...brush.map(p => Math.max(Math.abs(p.x), Math.abs(p.y)))), n = reach * 2 + 1, cells = new Uint8Array(n * n);
      for (const p of brush) cells[(p.y + reach) * n + p.x + reach] = 1;
      // Filling needs closed loops, so draw one box per row of touching cells.
      const rows: string[] = [];
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          if (!cells[y * n + x]) continue;
          const from = x;
          while (x < n && cells[y * n + x]) x++;
          rows.push(`M${from - reach} ${y - reach}h${x - from}v1h${from - x}z`);
        }
      }
      stampPath.setAttribute('d', rows.join(''));
    }
    const p = raw(event), [r, g, b] = wordToRgba(paint), light = r * 299 + g * 587 + b * 114 > 128000;
    stampPath.setAttribute('transform', `translate(${p.x} ${p.y})`);
    stampPath.style.fill = key === 'eraser' ? 'rgba(255,255,255,.35)' : wordToCss(paint);
    stampPath.style.stroke = surface.zoom < 5 || brush.length > 1 && key !== 'eraser' ? 'none' : light ? 'rgba(0,0,0,.6)' : 'rgba(255,255,255,.75)';
    stampPath.style.display = '';
  }
  canvas.onpointerleave = clearStamp;
  view.addEventListener('pointerdown', clearStamp, true);
  function refreshStamp() {
    if (!hover) return;
    if (document.elementFromPoint(hover.clientX, hover.clientY) !== canvas) return clearStamp();
    move(hover);
  }
  view.addEventListener('wheel', refreshStamp);
  view.addEventListener('scroll', refreshStamp);

  /** Keeps the outline with the pixels while they are dragged. */
  function slideOutline(dx: number, dy: number) {
    for (const path of [edgePath, antsPath]) path.setAttribute('transform', `translate(${dx} ${dy})`);
  }
  let shownMask: Mask | null | undefined, detailed = false, tinted = '', tintedMask: Mask | null = null;
  /** Color the selection: when Highlight is on, or when it is too detailed to outline. */
  function showTint() {
    const now = draft.mask, box = draft.selectionBounds(), color = settings.tintColor;
    tintColor.style.background = color;
    tint.style.opacity = String(settings.tintOpacity / 100);
    tint.hidden = !now || !box || !(settings.tint || detailed);
    if (tint.hidden || !now || !box || (now === tintedMask && color === tinted)) return;
    tintedMask = now;
    tinted = color;
    const image = new ImageData(box.w, box.h), out = new Uint32Array(image.data.buffer), word = hexToWord(color)!;
    for (let y = 0, i = 0; y < box.h; y++) {
      for (let at = (box.y + y) * width + box.x, end = at + box.w; at < end; at++, i++) if (now[at]) out[i] = word;
    }
    tint.width = width; // also clears it
    tint.height = height;
    tint.getContext('2d')!.putImageData(image, box.x, box.y);
  }
  function showSelection() {
    const now = draft.mask;
    if (now === shownMask) return;
    shownMask = now;
    const box = draft.selectionBounds(), path = now && box ? maskOutline(now, width, height, 40000, box) : '';
    edgePath.setAttribute('d', path ?? '');
    antsPath.setAttribute('d', path ?? '');
    antsPath.classList.toggle('pe-march', Boolean(path) && path!.length < 20000);
    slideOutline(0, 0);
    detailed = path === null;
    showTint();
    showOptions();
    let n = 0;
    if (now) for (const v of now) n += v;
    get('.pe-selected').textContent = box ? `Selected ${box.w} × ${box.h} · ${n.toLocaleString()} px` : '';
  }

  // ── Layers ────────────────────────────────────────────────────────────
  const list = get('.pe-llist'), layerBox = get<HTMLDetailsElement>('.pe-layerbox'), opacity = get<HTMLInputElement>('.pe-opacity input');
  layerBox.open = window.matchMedia('(min-width: 961px) and (min-height: 541px)').matches;
  layerBox.addEventListener('toggle', () => showLayers());
  let renaming = false;
  function showLayers() {
    get('.pe-layerbox summary').textContent = `Layers (${draft.layers.length})`;
    if (!layerBox.open || renaming) return;
    list.replaceChildren(...draft.layers.slice().reverse().map(l => {
      const row = document.createElement('div');
      row.className = 'pe-layer';
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(l.id === draft.active));
      row.tabIndex = 0;
      row.draggable = true;
      const toggle = (key: 'visible' | 'locked', name: string, label: string) => {
        const btn = document.createElement('button');
        btn.innerHTML = icon(name);
        btn.title = label;
        btn.setAttribute('aria-label', label + ': ' + l.name);
        btn.setAttribute('aria-pressed', String(l[key]));
        btn.style.background = 'transparent';
        btn.onclick = e => { e.stopPropagation(); draft.setLayer(l.id, { [key]: !l[key] }); refresh(); };
        return btn;
      };
      const thumb = document.createElement('canvas'), side = 28, zoom = Math.max(width, height) / side;
      thumb.width = Math.max(1, Math.round(width / zoom));
      thumb.height = Math.max(1, Math.round(height / zoom));
      const image = new ImageData(thumb.width, thumb.height), out = new Uint32Array(image.data.buffer);
      for (let i = 0; i < out.length; i++) {
        const x = Math.floor((i % thumb.width + 0.5) * width / thumb.width), y = Math.floor((Math.floor(i / thumb.width) + 0.5) * height / thumb.height);
        out[i] = l.pixels[y * width + x];
      }
      thumb.getContext('2d')!.putImageData(image, 0, 0);
      const name = document.createElement('span');
      name.textContent = l.name;
      name.title = 'Double-click to rename';
      name.ondblclick = () => {
        const input = document.createElement('input');
        input.value = l.name;
        input.setAttribute('aria-label', 'Layer name');
        renaming = true;
        const done = (keep: boolean) => {
          if (!renaming) return;
          renaming = false;
          const next = input.value.trim();
          if (keep && next && next !== l.name) draft.setLayer(l.id, { name: next });
          refresh();
        };
        input.onblur = () => done(true);
        input.onkeydown = e => { if (e.key === 'Enter' || e.key === 'Escape') done(e.key === 'Enter'); };
        row.draggable = false;
        name.replaceWith(input);
        input.select();
      };
      const use = () => { if (draft.active !== l.id) { draft.active = l.id; error.textContent = ''; for (const el of Array.from(list.children)) el.setAttribute('aria-selected', String(el === row)); showLayerControls(); } };
      row.onclick = use;
      row.onkeydown = e => { if (e.target === row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); use(); } };
      row.ondragstart = e => { e.dataTransfer!.setData('text/x-draw-layer', String(l.id)); e.dataTransfer!.effectAllowed = 'move'; };
      row.ondragover = e => {
        if (!e.dataTransfer!.types.includes('text/x-draw-layer')) return;
        e.preventDefault();
        e.stopPropagation(); // the app treats drags as image files to import
        e.dataTransfer!.dropEffect = 'move';
        row.classList.add('pe-over');
      };
      row.ondragleave = () => row.classList.remove('pe-over');
      row.ondrop = e => {
        e.preventDefault();
        e.stopPropagation();
        draft.moveLayer(Number(e.dataTransfer!.getData('text/x-draw-layer')), draft.layers.findIndex(o => o.id === l.id));
        refresh();
      };
      row.append(toggle('visible', 'eye', 'Visible'), thumb, name, toggle('locked', 'lock', 'Locked'));
      return row;
    }));
    showLayerControls();
  }
  function showLayerControls() {
    const at = draft.layers.findIndex(l => l.id === draft.active), l = draft.layers[at];
    opacity.value = String(Math.round(l.opacity * 100));
    get('.pe-opacity output').textContent = opacity.value + '%';
    const off: Record<string, boolean> = { merge: at < 1, down: at < 1, up: at === draft.layers.length - 1, trash: draft.layers.length < 2 };
    for (const btn of Array.from(host.querySelectorAll<HTMLButtonElement>('[data-layer]'))) btn.disabled = Boolean(off[btn.dataset.layer!]);
  }
  // Redrawing a large image takes longer than a slider step, so do one per frame.
  let opacityFrame = 0, opacityNext = { id: 0, value: 1 };
  opacity.oninput = () => {
    opacityNext = { id: draft.active, value: Number(opacity.value) / 100 };
    opacityFrame ||= requestAnimationFrame(() => {
      opacityFrame = 0;
      draft.setLayer(opacityNext.id, { opacity: opacityNext.value });
      refresh();
    });
  };
  cleanups.push(() => cancelAnimationFrame(opacityFrame));
  const layerActions: Record<string, () => string | void> = {
    add: () => draft.addLayer(),
    copy: () => draft.duplicateLayer(),
    merge: () => draft.mergeDown(),
    up: () => draft.moveLayer(draft.active, draft.layers.findIndex(l => l.id === draft.active) + 1),
    down: () => draft.moveLayer(draft.active, draft.layers.findIndex(l => l.id === draft.active) - 1),
    trash: () => draft.removeLayer(),
  };
  for (const btn of Array.from(host.querySelectorAll<HTMLElement>('[data-layer]'))) {
    btn.onclick = () => { error.textContent = layerActions[btn.dataset.layer!]() || ''; refresh(); };
  }

  // ── Actions ───────────────────────────────────────────────────────────
  /** Run one undoable change on the active layer. */
  function edit(change: () => void, kind = 'edit'): boolean {
    if (stroke || saving) return false;
    const why = draft.begin();
    error.textContent = why;
    if (why) return false;
    change();
    draft.finish(kind);
    refresh();
    return true;
  }
  /** Fill the selection solid, whatever Density and Lock transparency are set to. */
  function fillSolid(word: number, kind?: string): boolean {
    const { density, lockAlpha } = draft.options;
    Object.assign(draft.options, { density: 100, lockAlpha: false });
    const ran = edit(() => draft.fillMask(null, word), kind);
    Object.assign(draft.options, { density, lockAlpha });
    return ran;
  }
  function erase() {
    if (!draft.mask) return;
    const before = draft.revision, ran = fillSolid(0, 'delete');
    if (ran && draft.revision === before) error.textContent = draft.nothing('delete');
  }
  /** An empty layer has nothing of its own to copy, so take what is visible. */
  const take = (allLayers = false) => (allLayers ? null : draft.copy()) ?? draft.copy(true);
  function copy(allLayers = false): boolean {
    const clip = take(allLayers);
    if (!clip) { error.textContent = 'Nothing to copy.'; return false; }
    clipboard = clip;
    clipboardShared = false;
    clipboardNewest = true;
    // Also hand the picture to other apps when the browser allows it.
    try {
      const png = encodePngExact(new Uint8ClampedArray(clip.words.slice().buffer), clip.w, clip.h).then(url => fetch(url)).then(r => r.blob());
      navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]).then(() => { if (clipboard === clip) clipboardShared = true; }, () => undefined);
    } catch { /* not supported here */ }
    return true;
  }
  function paste(clip: Clip | null) {
    if (!clip) { error.textContent = 'Nothing copied yet.'; return; }
    error.textContent = draft.addLayer(clip, 'Pasted');
    selectTool('move');
    refresh();
  }
  function turn(kind: TransformKind) {
    if (stroke || saving) return;
    error.textContent = draft.transform(kind);
    refresh();
  }
  function nudge(dx: number, dy: number) {
    if (stroke || saving) return;
    error.textContent = draft.beginMove();
    draft.endMove(dx, dy);
    refresh();
  }
  for (const btn of Array.from(host.querySelectorAll<HTMLElement>('[data-turn]'))) btn.onclick = () => turn(btn.dataset.turn as TransformKind);
  const select = (run: () => void) => () => { if (!stroke) { run(); refresh(); } };
  const actions = {
    all: select(() => draft.select(new Uint8Array(width * height).fill(1))),
    none: select(() => draft.select(null)),
    invert: select(() => draft.invertSelection()),
    grow: select(() => draft.growSelection(1)),
    shrink: select(() => draft.growSelection(-1)),
    copy: () => { copy(); },
    copyAll: () => { copy(true); },
    cut: () => {
      if (!draft.mask) return;
      if (!draft.copy()) error.textContent = draft.nothing('cut');
      else if (copy()) erase();
    },
    paste: () => paste(clipboard),
    lift: () => { const clip = take(); if (clip) { error.textContent = draft.addLayer(clip); refresh(); } },
    // The selection tools don't show Density or Lock transparency, so they don't apply there.
    fill: () => { if (SELECTING.includes(tool)) fillSolid(paint); else edit(() => draft.fillMask(null, paint)); },
    outline: () => { edit(() => draft.outline(paint, false)); },
  };
  get('.pe-edit').onclick = event => {
    if (menu) return closeMenu();
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect(), none = !draft.mask;
    openMenu([
      { text: 'Select all', keys: 'Ctrl+A', run: actions.all },
      { text: 'Deselect', keys: 'Ctrl+D', off: none, run: actions.none },
      { text: 'Invert selection', keys: 'Ctrl+Shift+I', off: none, run: actions.invert },
      { text: 'Expand by 1 px', off: none, run: actions.grow },
      { text: 'Contract by 1 px', off: none, run: actions.shrink },
      null,
      { text: 'Cut', keys: 'Ctrl+X', off: none, run: actions.cut },
      { text: 'Copy', keys: 'Ctrl+C', run: actions.copy },
      { text: 'Copy all layers', keys: 'Ctrl+Shift+C', run: actions.copyAll },
      { text: 'Paste as new layer', keys: 'Ctrl+V', off: !clipboard, run: actions.paste },
      { text: 'Copy to new layer', keys: 'Ctrl+J', run: actions.lift },
      { text: 'Delete selected pixels', keys: 'Del', off: none, run: erase },
      null,
      { text: none ? 'Fill layer with paint' : 'Fill selection with paint', run: actions.fill },
      { text: 'Outline layer with paint', run: actions.outline },
    ], box.left, box.bottom + 4);
  };
  /** Right-click menu of the selection tools. */
  function selectionMenu(x: number, y: number) {
    const none = !draft.mask;
    // Resizing keeps the menu open, so it can be clicked again.
    const resize = (run: () => void) => () => { run(); if (draft.mask) selectionMenu(x, y); };
    openMenu([
      { text: 'Fill with paint color', color: paint, off: none, run: actions.fill },
      { text: 'Fill with color…', off: none, run: () => openPanel('Choose fill color', el => colorPanel(el, wordToHex(paint), hex => fillSolid(hexToWord(hex)!), dismiss)) },
      null,
      { text: 'Expand by 1 px', off: none, run: resize(actions.grow) },
      { text: 'Contract by 1 px', off: none, run: resize(actions.shrink) },
      null,
      { text: 'Deselect', keys: 'Ctrl+D', off: none, run: actions.none },
    ], x, y);
  }

  // ── Drawing ───────────────────────────────────────────────────────────
  /** The pixel under the pointer, which may be off the canvas. */
  function raw(event: { clientX: number; clientY: number }): Point {
    const rect = canvas.getBoundingClientRect();
    return { x: Math.floor((event.clientX - rect.left) * width / rect.width), y: Math.floor((event.clientY - rect.top) * height / rect.height) };
  }
  const inside = (p: Point): Point => ({ x: Math.max(0, Math.min(width - 1, p.x)), y: Math.max(0, Math.min(height - 1, p.y)) });
  /** Shift keeps lines at 45° steps and shapes square; Alt draws from the middle. */
  function span(a: Point, b: Point, shift: boolean, alt: boolean, line: boolean): [Point, Point] {
    let dx = b.x - a.x, dy = b.y - a.y;
    if (shift) {
      const w = Math.abs(dx), h = Math.abs(dy), n = Math.max(w, h);
      if (line && w > h * 2) dy = 0;
      else if (line && h > w * 2) dx = 0;
      else { dx = dx < 0 ? -n : n; dy = dy < 0 ? -n : n; }
    }
    return [alt ? { x: a.x - dx, y: a.y - dy } : a, { x: a.x + dx, y: a.y + dy }];
  }
  function gradientOptions(): GradientOptions {
    const colors = settings.snap === 'layer' ? Array.from(draft.counts.keys()) : settings.snap === 'owned' ? options.owned() : null;
    const opaque = colors?.filter(w => alphaOf(w) === 255) ?? null;
    return {
      kind: settings.gradient as GradientOptions['kind'], colors: [paint, other], steps: Number(settings.steps), dither: settings.dither,
      // A photo's own palette is far too large to match against for every step.
      palette: opaque && opaque.length > 4096 ? opaque.sort((a, b) => draft.counts.get(b)! - draft.counts.get(a)!).slice(0, 4096) : opaque,
    };
  }
  let gradientColors: GradientOptions | null = null;
  /** Redraw a tool that starts over on every move. */
  function redraw() {
    if (!stroke) return;
    const { key, start, last, shift, alt } = stroke;
    if (key === 'move') {
      draft.moveBy(last.x - start.x, last.y - start.y);
      slideOutline(last.x - start.x, last.y - start.y);
      showTint();
    } else if (key === 'line' || key === 'shape') {
      const [a, b] = span(start, last, shift, alt, key === 'line');
      draft.revert();
      if (key === 'line') draft.line(a, b, brush, stroke.color);
      else draft.shape(settings.shape as ShapeKind, a, b, brush, settings.style === 'fill' ? null : paint, settings.style === 'outline' ? null : settings.style === 'fill' ? paint : other);
    } else if (key === 'gradient') {
      const [, b] = span(start, last, shift, false, true);
      guide(`M${start.x + 0.5} ${start.y + 0.5}L${b.x + 0.5} ${b.y + 0.5}`);
      const box = draft.selectionBounds() ?? { w: width, h: height };
      if (box.w * box.h > 1e6 && frame) return; // huge areas fill once, on release
      draft.revert();
      draft.gradient(start, b, gradientColors!);
    } else if (key === 'select') {
      const [a, b] = [inside(start), inside(last)], x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(a.x - b.x) + 1, h = Math.abs(a.y - b.y) + 1;
      if (settings.marquee === 'lasso') guide('M' + stroke.path.map(p => `${p.x + 0.5} ${p.y + 0.5}`).join('L') + 'z');
      else if (settings.marquee === 'ellipse') guide(`M${x} ${y + h / 2}a${w / 2} ${h / 2} 0 1 0 ${w} 0a${w / 2} ${h / 2} 0 1 0 ${-w} 0z`);
      else guide(`M${x} ${y}h${w}v${h}h${-w}z`);
      get('.pe-selected').textContent = `${w} × ${h}`;
      return;
    }
    draft.render(ctx, mode());
  }
  let frame = 0;
  function move(event: PointerEvent) {
    const at = raw(event), p = inside(at);
    get('.pe-coords').textContent = 'X ' + p.x + '  Y ' + p.y;
    if (!stroke) return previewStamp(event);
    if (stroke.id !== event.pointerId) return;
    const { key } = stroke;
    if (key === 'fill' || key === 'picker' || key === 'wand') return;
    if (key === 'pan') {
      view.scrollLeft = stroke.left + stroke.x - event.clientX;
      view.scrollTop = stroke.top + stroke.y - event.clientY;
      return;
    }
    if (key === 'pencil' || key === 'eraser') {
      // Browsers bundle fast movement into one event; use every point of it.
      const all = event.type === 'pointermove' ? event.getCoalescedEvents?.() ?? [] : [];
      for (const e of all.length ? all : [event]) {
        const next = raw(e);
        draft.stroke(stroke.last, next, brush, stroke.color, settings.perfect && key === 'pencil');
        stroke.last = next;
      }
      draft.render(ctx, mode());
      return;
    }
    stroke.last = at;
    stroke.shift = event.shiftKey;
    stroke.alt = event.altKey;
    const { path } = stroke;
    if (path[path.length - 1].x !== p.x || path[path.length - 1].y !== p.y) path.push(p);
    frame ||= requestAnimationFrame(() => { redraw(); frame = 0; });
  }
  function endFrame() {
    cancelAnimationFrame(frame);
    frame = 0;
    guide('');
  }
  function cancelStroke() {
    if (!stroke) return;
    const { key } = stroke;
    stroke = null;
    endFrame();
    if (key === 'move') draft.endMove(0, 0);
    else draft.revert();
    shownMask = undefined;
    refresh();
  }
  let anchor: { px: number; py: number; zoom: number } = { px: 0, py: 0, zoom: 1 };
  cleanups.push(attachGestures(view, canvas, (x, y) => {
    cancelStroke();
    anchor = surface.anchorAt(x, y);
  }, (x, y, ratio) => scale(anchor.zoom * ratio, x, y, anchor)));
  view.oncontextmenu = e => e.preventDefault();
  let lastDab: Point | null = null; // Shift+click continues from here
  view.onpointerdown = event => {
    if (saving || stroke || ![0, 1, 2].includes(event.button)) return;
    // Right-click erases with the pencil. Everything else pans, or opens a menu if it has one and the mouse stays put.
    const rightErase = event.button === 2 && activeTool() === 'pencil' && event.target === canvas;
    let key: Tool = rightErase ? 'eraser' : event.button !== 0 ? 'pan' : activeTool();
    if (event.target !== canvas && event.button === 0 && !['pan', 'select', 'move'].includes(key)) return;
    event.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    error.textContent = '';
    if (event.altKey && ['pencil', 'fill', 'gradient'].includes(key)) key = 'picker';
    if (['pencil', 'eraser', 'line', 'shape', 'gradient', 'fill', 'move'].includes(key)) {
      const why = key === 'move' ? draft.beginMove() : draft.begin();
      if (why) { error.textContent = why; return; }
    }
    if (key === 'gradient') gradientColors = gradientOptions();
    const at = raw(event), p = inside(at);
    const pick = event.shiftKey && event.altKey ? 'intersect' : event.shiftKey ? 'add' : event.altKey ? 'subtract' : settings.mode as SelectMode;
    try { canvas.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
    const freehand = key === 'pencil' || key === 'eraser';
    stroke = {
      id: event.pointerId, key, color: key === 'eraser' ? 0 : paint, start: at, last: freehand && event.shiftKey && lastDab ? lastDab : at,
      mode: pick, path: [p], left: view.scrollLeft, top: view.scrollTop, x: event.clientX, y: event.clientY, shift: event.shiftKey, alt: event.altKey,
      menu: event.button === 2 && SELECTING.includes(activeTool()),
    };
    move(event);
  };
  view.onpointermove = move;
  view.onpointerup = event => {
    if (stroke?.id !== event.pointerId) return;
    // Single-tap tools wait until we know the touch was not a gesture.
    const { key, color, mode: pick } = stroke, start = inside(stroke.start);
    const asks = stroke.menu && Math.hypot(event.clientX - stroke.x, event.clientY - stroke.y) < 4;
    const within = stroke.start.x === start.x && stroke.start.y === start.y;
    const { tolerance, contiguous, allLayers } = settings;
    if (key === 'picker') {
      const word = draft.wordAt(start.x, start.y, allLayers || draft.layers.length === 1);
      if (alphaOf(word)) choose(word);
      else if (tool === 'picker') selectTool('eraser');
    } else if (key === 'fill') draft.fillMask(draft.matchMask(start.x, start.y, { tolerance, contiguous, allLayers }), color);
    else if (key === 'wand') { if (within) draft.select(draft.matchMask(start.x, start.y, { tolerance, contiguous, allLayers }), pick); }
    else if (key !== 'pan') {
      move(event);
      if (key === 'pencil' || key === 'eraser') lastDab = stroke.last;
      else if (key === 'select') {
        const { last, path } = stroke;
        const still = last.x === stroke.start.x && last.y === stroke.start.y && path.length < 2;
        if (still) { if (pick === 'replace') draft.select(null); }
        else error.textContent = settings.marquee === 'lasso' ? draft.selectLasso(path, pick, settings.painted)
          : draft.selectShape(settings.marquee as 'rectangle' | 'ellipse', start, inside(last), pick, settings.painted);
      } else if (key === 'move') draft.endMove(stroke.last.x - stroke.start.x, stroke.last.y - stroke.start.y);
      else {
        cancelAnimationFrame(frame);
        frame = 0;
        redraw();
      }
    }
    stroke = null;
    endFrame();
    if (!draft.finish(key)) error.textContent = whyNothing(key, start, within);
    shownMask = undefined;
    refresh();
    if (asks) selectionMenu(event.clientX, event.clientY);
  };
  /** Explains a paint stroke that changed nothing, when the reason is not on screen. */
  function whyNothing(key: Tool, p: Point, within: boolean): string {
    if (!within || !['pencil', 'eraser', 'line', 'shape', 'fill', 'gradient'].includes(key)) return error.textContent ?? '';
    const wall = draft.blockedBy(p.x, p.y);
    if (wall) return `Outside the ${wall}.`;
    const alpha = alphaOf(draft.wordAt(p.x, p.y));
    if (key !== 'eraser' && settings.lockAlpha && alpha && alpha < 255 && !draft.wordAt(p.x, p.y, false)) {
      return 'That pixel is partly transparent. Paint on its own layer to keep it.';
    }
    if (key !== 'eraser' || !alpha) return '';
    if (!draft.wordAt(p.x, p.y, false)) return draft.nothing('erase', p);
    return settings.lockAlpha ? 'Transparency is locked.' : '';
  }
  view.onpointercancel = view.onlostpointercapture = event => { if (stroke?.id === event.pointerId) cancelStroke(); };

  function travel(back: boolean) {
    if (saving || stroke) return;
    error.textContent = '';
    draft.travel(back);
    refresh();
  }
  undoBtn.onclick = () => travel(true);
  redoBtn.onclick = () => travel(false);

  // ── Composition preview ───────────────────────────────────────────────
  get('.pe-preview').onclick = () => {
    if (saving || stroke || compose) return;
    try { compose = compositionPreview(); } catch (err) { error.textContent = (err as Error).message; }
  };
  function compositionPreview() {
    const info = options.composition();
    const el = document.createElement('div');
    el.className = 'pe-compose';
    el.innerHTML = `<div class="pe-view"><div class="pe-sheet"><canvas class="pe-composite" aria-label="Composition preview"></canvas></div></div>
      <div class="pe-row pe-compose-bar">
        <span class="pe-offset"></span>
        <button class="pe-out" aria-label="Zoom out">−</button><button class="pe-in" aria-label="Zoom in">+</button>
        <button class="pe-fit">Fit</button><button class="pe-reset">Reset position</button>
        <button class="pe-primary pe-return" style="margin-left:auto">Back to editor</button>
      </div>`;
    host.appendChild(el);
    const q = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector(s) as T;
    const cview = q('.pe-view'), csheet = q('.pe-sheet'), out = q<HTMLCanvasElement>('canvas');
    out.width = info.width;
    out.height = info.height;
    const octx = out.getContext('2d')!;
    octx.imageSmoothingEnabled = false;
    const draftCanvas = document.createElement('canvas');
    draftCanvas.width = width;
    draftCanvas.height = height;
    draftCanvas.getContext('2d')!.putImageData(draft.composite(), 0, 0);
    const images = new Map<string, HTMLImageElement>();
    const stack = info.layers.filter(l => l.visible).sort((a, b) => a.zIndex - b.zIndex);
    let dx = 0, dy = 0;
    // A fixed checker under the canvas, like the main view.
    const pattern = (() => {
      const tile = document.createElement('canvas');
      tile.width = tile.height = 16;
      const t = tile.getContext('2d')!;
      t.fillStyle = '#ffffff'; t.fillRect(0, 0, 16, 16);
      t.fillStyle = '#cccccc'; t.fillRect(0, 0, 8, 8); t.fillRect(8, 8, 8, 8);
      return octx.createPattern(tile, 'repeat');
    })();
    function draw() {
      octx.clearRect(0, 0, info.width, info.height);
      if (info.background) { octx.fillStyle = info.background; octx.fillRect(0, 0, info.width, info.height); }
      else if (pattern) { octx.fillStyle = pattern; octx.fillRect(0, 0, info.width, info.height); }
      for (const l of stack) {
        octx.globalAlpha = l.opacity ?? 1;
        if (l.id === layer.id) octx.drawImage(draftCanvas, Math.floor(l.x) + dx, Math.floor(l.y) + dy);
        else {
          const img = images.get(l.id);
          if (img) octx.drawImage(img, Math.floor(l.x), Math.floor(l.y));
        }
      }
      octx.globalAlpha = 1;
      q('.pe-offset').textContent = dx || dy
        ? 'Preview offset ' + (dx > 0 ? '+' : '') + dx + ', ' + (dy > 0 ? '+' : '') + dy + ' · not saved'
        : 'Drag to preview a position · not saved';
    }
    Promise.all(stack.filter(l => l.id !== layer.id).map(l => {
      const img = new Image();
      img.src = l.imageData;
      return img.decode().then(() => { images.set(l.id, img); }, () => undefined);
    })).then(() => { if (compose) draw(); });
    draw();
    const csurface = zoomSurface(cview, csheet, info.width, info.height, () => undefined);
    let canchor = { px: 0, py: 0, zoom: 1 };
    let drag: null | { id: number; x: number; y: number; dx: number; dy: number; pan: boolean; left: number; top: number } = null;
    const detach = attachGestures(cview, out, (x, y) => { drag = null; canchor = csurface.anchorAt(x, y); },
      (x, y, ratio) => csurface.scale(canchor.zoom * ratio, x, y, canchor), t => !!t.closest('.pe-compose-bar'));
    cview.oncontextmenu = e => e.preventDefault();
    cview.onpointerdown = e => {
      if (drag || ![0, 1, 2].includes(e.button)) return;
      e.preventDefault();
      try { out.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx, dy, pan: e.button !== 0 || e.target !== out, left: cview.scrollLeft, top: cview.scrollTop };
    };
    cview.onpointermove = e => {
      if (drag?.id !== e.pointerId) return;
      if (drag.pan) {
        cview.scrollLeft = drag.left + drag.x - e.clientX;
        cview.scrollTop = drag.top + drag.y - e.clientY;
        return;
      }
      const z = csurface.zoom;
      const nx = drag.dx + Math.round((e.clientX - drag.x) / z), ny = drag.dy + Math.round((e.clientY - drag.y) / z);
      if (nx !== dx || ny !== dy) { dx = nx; dy = ny; draw(); }
    };
    cview.onpointerup = cview.onpointercancel = e => { if (drag?.id === e.pointerId) drag = null; };
    q('.pe-in').onclick = () => csurface.scale(csurface.zoom * 2 ** ZOOM_STEP);
    q('.pe-out').onclick = () => csurface.scale(csurface.zoom / 2 ** ZOOM_STEP);
    q('.pe-fit').onclick = () => csurface.fit();
    q('.pe-reset').onclick = () => { dx = dy = 0; draw(); };
    q('.pe-return').onclick = () => close();
    requestAnimationFrame(() => csurface.fit());
    q<HTMLButtonElement>('.pe-return').focus();
    function close() {
      detach();
      el.remove();
      compose = null;
      get<HTMLButtonElement>('.pe-preview').focus();
    }
    return close;
  }

  // ── Close, apply ──────────────────────────────────────────────────────
  const hasUnsaved = () => draft.dirty || draft.layers.some(l => l.id !== 1 && l.pixels.some(Boolean));
  function requestClose() {
    if (menu) return closeMenu();
    if (panel) return dismiss();
    if (compose) return compose();
    if (stroke) return cancelStroke();
    if (!saving && (!hasUnsaved() || window.confirm('Discard your unapplied drawing?'))) options.close();
  }
  get('.pe-cancel').onclick = requestClose;
  save.onclick = () => {
    if (!draft.dirty) return;
    openPanel('Review changes', el => reviewPanel(el, draft, layer.name, () => { void commit(); }, dismiss));
  };
  async function commit() {
    saving = true;
    save.disabled = true;
    save.textContent = 'Applying…';
    try {
      await options.apply(draft.rgba);
    } catch (err) {
      error.textContent = (err as Error).message || 'Could not apply. Try again.';
      saving = false;
      save.textContent = 'Apply changes';
      refresh();
    }
  }

  // Keep the app's shortcuts (undo, delete, arrows, space-pan…) inert while open.
  // Immediate: the app's handlers also sit on window. Leave other dialogs
  // opened from here (e.g. Fetch from GeoPixels) their own keys.
  const elsewhere = (event: Event) => {
    const dialog = event.target instanceof Element ? event.target.closest('[role=dialog]') : null;
    return Boolean(dialog && !dialog.contains(host) && !host.contains(dialog));
  };
  function handleKey(event: KeyboardEvent) {
    if (elsewhere(event)) return;
    const target = event.target instanceof Element ? event.target : null;
    const inLayerName = target?.matches('.pe-layer input');
    if (!inLayerName && !target?.matches('.pe-layer')) event.stopImmediatePropagation();
    const key = event.key.toLowerCase();
    if (held && (event.type === 'keyup' ? key === (held === 'pan' ? ' ' : 'alt') : false)) {
      event.preventDefault();
      held = null;
      cursor();
      return;
    }
    if (event.type !== 'keydown' || inLayerName) return;
    if (panel && target?.closest('.cp-dialog')) {
      if (key === 'enter' && target.matches('.cp-fields input') && !event.isComposing) {
        event.preventDefault();
        panel.querySelector<HTMLButtonElement>('.cp-ok')?.click();
        return;
      }
      if (target.closest('.cp-presets') && key.startsWith('arrow')) {
        event.preventDefault();
        const buttons = Array.from(panel.querySelectorAll<HTMLButtonElement>('.cp-presets button'));
        const step = key === 'arrowup' ? -16 : key === 'arrowdown' ? 16 : key === 'arrowleft' ? -1 : 1;
        buttons[buttons.indexOf(target as HTMLButtonElement) + step]?.focus();
        return;
      }
    }
    if (target === search && key === 'enter' && !event.isComposing) {
      event.preventDefault();
      palette.pickSearch();
      return;
    }
    if (key === 'escape') {
      event.preventDefault();
      if (palette.choosing && !menu && !panel && !compose && !stroke) return palette.stopChoosing();
      return requestClose();
    }
    if (panel || compose || saving) return;
    const typing = Boolean(target?.matches('input:not([type=checkbox]):not([type=range]), select, textarea'));
    const sliding = Boolean(target?.matches('input[type=range]'));
    const ctrl = event.ctrlKey || event.metaKey, shift = event.shiftKey;
    const run = (action: () => void) => { event.preventDefault(); closeMenu(); if (!stroke) action(); };
    if (ctrl) {
      if (typing) return;
      if (key === 'z' || key === 'y') run(() => travel(key === 'z' && !shift));
      else if (key === 'a') run(actions.all);
      else if (key === 'd') run(actions.none);
      else if (key === 'i' && shift) run(actions.invert);
      else if (key === 'c') run(shift ? actions.copyAll : actions.copy);
      else if (key === 'x') run(actions.cut);
      else if (key === 'j') run(actions.lift);
      else if (key === 's') event.preventDefault(); // not the browser's own Save page
      return; // Ctrl+V arrives as a paste event
    }
    if (typing || event.altKey) return;
    if (key === ' ') {
      if (target?.matches('input:not([type=range]), summary, .pe-layer, button')) return;
      event.preventDefault();
      if (!held && !stroke) { held = 'pan'; clearStamp(); cursor(); }
    } else if (key.startsWith('arrow')) {
      if (sliding || !(tool === 'move' || draft.mask)) return;
      const n = shift ? 10 : 1;
      run(() => nudge(key === 'arrowleft' ? -n : key === 'arrowright' ? n : 0, key === 'arrowup' ? -n : key === 'arrowdown' ? n : 0));
    } else if (key === 'delete' || key === 'backspace') run(erase);
    else if (key === 'x') run(swapColors);
    else if (key === '[' || key === ']') run(() => { settings.size = Math.max(1, Math.min(64, settings.size + (key === ']' ? 1 : -1))); applySettings(); refreshStamp(); });
    else {
      const found = TOOLS.find(t => t[2] === key);
      if (found) run(() => selectTool(found[0]));
    }
  }
  function handlePaste(event: ClipboardEvent) {
    if (elsewhere(event)) return;
    event.stopImmediatePropagation();
    if (panel || compose || saving || stroke || (event.target instanceof Element && event.target.matches('input, textarea'))) return;
    event.preventDefault();
    const file = Array.from(event.clipboardData?.files ?? []).find(f => f.type.startsWith('image/'));
    if (!file || (clipboard && clipboardNewest && !clipboardShared)) return paste(clipboard);
    createImageBitmap(file).then(image => {
      const c = document.createElement('canvas');
      c.width = image.width;
      c.height = image.height;
      const cx = c.getContext('2d')!;
      cx.drawImage(image, 0, 0);
      const words = new Uint32Array(cx.getImageData(0, 0, c.width, c.height).data.buffer);
      for (let i = 0; i < words.length; i++) if (!alphaOf(words[i])) words[i] = 0;
      // Our own copy comes back as a plain picture: use the original pixels and position.
      const own = clipboard;
      if (own && c.width === own.w && c.height === own.h && words.every((w, i) => w === own.words[i] || (alphaOf(w) < 255 && alphaOf(w) === alphaOf(own.words[i])))) return paste(own);
      paste({ x: -1, y: -1, w: c.width, h: c.height, words });
    }).catch(() => { error.textContent = 'Could not read that image.'; });
  }
  const letGo = () => { held = null; cursor(); };
  window.addEventListener('keydown', handleKey, true);
  window.addEventListener('keyup', handleKey, true);
  window.addEventListener('paste', handlePaste, true);
  window.addEventListener('blur', letGo);
  cleanups.push(() => {
    window.removeEventListener('keydown', handleKey, true);
    window.removeEventListener('keyup', handleKey, true);
    window.removeEventListener('paste', handlePaste, true);
    window.removeEventListener('blur', letGo);
    cancelAnimationFrame(frame);
  });

  applySettings();
  selectTool('pan');
  {
    // Start with the most-used opaque color; faint pixels are rarely the intent.
    let first = 0, most = -1;
    for (const [word, n] of draft.counts) if (alphaOf(word) === 255 && n > most) { most = n; first = word; }
    choose(first || rgbaToWord(0, 0, 0));
    chooseSecond(paint === other ? rgbaToWord(0, 0, 0) : other);
  }
  refresh();
  requestAnimationFrame(() => { surface.fit(); palette.refresh(); });

  return {
    requestClose,
    hasUnsaved,
    refreshOwned: () => palette.refreshOwned(),
    destroy() {
      for (const fn of cleanups) fn();
      compose?.();
      host.remove();
    },
  };
}

// Brushes use the site's center-relative coordinates (Y up).
function brushPanel(panel: HTMLElement, brush: CustomBrush, apply: (b: CustomBrush) => void, dismiss: () => void) {
  panel.innerHTML = `
    <strong>Brushes</strong>
    <div class="pe-row">
      <label>Grid <select aria-label="Brush grid size"></select></label>
      <button class="pe-reset">Reset</button><button class="pe-clear">Clear</button>
    </div>
    <div style="color:var(--sub);font-size:12px">Tap or drag to toggle cells. The outlined cell is the pointer.</div>
    <div class="pe-brush-grid"></div>
    <div class="pe-row">
      <label>Preset <select aria-label="Brush preset"></select></label>
      <button class="pe-load">Load</button><button class="pe-store">Save preset</button>
    </div>
    <div class="pe-feedback" role="status" style="color:var(--sub);font-size:12px">Presets are saved in this browser.</div>
    <div class="pe-row"><button style="margin-left:auto" class="pe-back">Cancel</button>
      <button class="pe-primary pe-apply">Use brush</button></div>`;
  const get = <T extends HTMLElement = HTMLElement>(s: string) => panel.querySelector(s) as T;
  const grid = get('.pe-brush-grid'), feedback = get('.pe-feedback');
  const [size, slot] = Array.from(panel.querySelectorAll('select'));
  for (let n = 3; n <= 21; n += 2) size.add(new Option(n + ' × ' + n, String(n)));
  for (let i = 1; i <= 5; i++) slot.add(new Option(String(i), String(i - 1)));
  let pattern = new Set<string>();
  let drag: null | { id: number; on: boolean } = null;
  const active = (btn: HTMLElement, value: boolean) => {
    btn.setAttribute('aria-pressed', String(value));
    if (value) pattern.add(btn.dataset.point!);
    else pattern.delete(btn.dataset.point!);
    get<HTMLButtonElement>('.pe-apply').disabled = get<HTMLButtonElement>('.pe-store').disabled = !pattern.size;
  };
  const points = () => Array.from(pattern, key => {
    const [x, y] = key.split(',').map(Number);
    return { x, y };
  });
  function load(n: number, offsets: Point[]) {
    size.value = String(n);
    const center = Math.floor(n / 2);
    const selected = new Set(offsets.map(p => p.x + ',' + p.y));
    pattern = new Set();
    grid.replaceChildren();
    grid.style.gridTemplateColumns = 'repeat(' + n + ', 1fr)';
    grid.style.gridTemplateRows = 'repeat(' + n + ', 1fr)';
    for (let y = center; y >= -center; y--) {
      for (let x = -center; x <= center; x++) {
        const btn = document.createElement('button');
        btn.dataset.point = x + ',' + y;
        btn.setAttribute('aria-label', 'Offset ' + x + ', ' + y);
        if (!x && !y) btn.className = 'pe-origin';
        active(btn, selected.has(btn.dataset.point));
        btn.onclick = e => { if (!e.detail) active(btn, !pattern.has(btn.dataset.point!)); };
        grid.appendChild(btn);
      }
    }
  }
  grid.onpointerdown = event => {
    const cell = event.target as HTMLElement;
    if (!cell.dataset.point || drag) return;
    try { grid.setPointerCapture(event.pointerId); } catch { /* synthetic pointer */ }
    drag = { id: event.pointerId, on: !pattern.has(cell.dataset.point) };
    active(cell, drag.on);
  };
  grid.onpointermove = event => {
    if (drag?.id !== event.pointerId) return;
    const cell = document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
    if (cell?.parentNode === grid) active(cell, drag.on);
  };
  grid.onlostpointercapture = grid.onpointerup = grid.onpointercancel = () => { drag = null; };
  size.onchange = () => load(+size.value, points());
  get('.pe-reset').onclick = () => load(+size.value, [{ x: 0, y: 0 }]);
  get('.pe-clear').onclick = () => load(+size.value, []);
  const key = () => 'draw.brush.' + slot.value;
  get('.pe-store').onclick = () => {
    try {
      localStorage.setItem(key(), JSON.stringify({ size: +size.value, points: points() }));
      feedback.textContent = 'Saved preset ' + (+slot.value + 1);
    } catch { feedback.textContent = 'Could not save this preset.'; }
  };
  get('.pe-load').onclick = () => {
    try {
      const stored = JSON.parse(localStorage.getItem(key()) || 'null');
      const offsets: Point[] = stored?.points ?? [{ x: 0, y: 0 }];
      const n: number = stored?.size ?? 5;
      if (!Array.isArray(offsets) || !offsets.length || !Number.isInteger(n) || n > 21 || n < 1) throw new Error();
      load(Math.max(3, n | 1), offsets);
      feedback.textContent = stored ? 'Loaded preset ' + (+slot.value + 1) : 'Preset ' + (+slot.value + 1) + ' is empty.';
    } catch { feedback.textContent = 'Could not load this preset.'; }
  };
  get('.pe-back').onclick = dismiss;
  get('.pe-apply').onclick = () => { apply({ size: +size.value, points: points() }); dismiss(); };
  load(brush.size, brush.points);
}

function reviewPanel(panel: HTMLElement, draft: DrawDoc, name: string, confirm: () => void, dismiss: () => void) {
  const rows = draft.summary().sort((a, b) => (b.added + b.removed) - (a.added + a.removed));
  // draft.counts holds every color the layer has ever had in this session.
  const byWord = new Map(rows.map(r => [r.word, r]));
  let before = 0, after = 0;
  for (const [word, n] of draft.counts) {
    const row = byWord.get(word);
    if (n) after++;
    if (n + (row ? row.removed - row.added : 0) > 0) before++;
  }
  panel.innerHTML = `
    <strong>Apply pixel changes?</strong>
    <div class="pe-review-name" style="color:var(--sub);overflow-wrap:anywhere"></div>
    <div class="pe-row"><b>${draft.changed.toLocaleString()} ${draft.changed === 1 ? 'pixel' : 'pixels'} changed</b>
      <span style="margin-left:auto" class="pe-total">Total colors &nbsp; ${before} → ${after}</span></div>
    <div class="pe-table"><table>
      <thead><tr><th>Color</th><th>Before</th><th class="pe-remove">Removed</th><th class="pe-add">Added</th><th>After</th></tr></thead>
      <tbody></tbody>
    </table></div>
    <div class="pe-row"><button style="margin-left:auto" class="pe-back">Keep editing</button>
      <button class="pe-confirm pe-primary">Apply to layer</button></div>`;
  (panel.querySelector('.pe-review-name') as HTMLElement).textContent = name;
  const body = panel.querySelector('tbody')!;
  let cursor = 0;
  // Append in batches as the user scrolls through large change sets.
  function more() {
    const end = Math.min(cursor + 100, rows.length);
    for (; cursor < end; cursor++) {
      const { word, added, removed, after: count } = rows[cursor];
      const prior = count + removed - added;
      const tr = body.insertRow();
      const color = tr.insertCell();
      const swatch = document.createElement('i');
      swatch.style.background = wordToCss(word);
      color.append(swatch, wordToHex(word));
      color.className = !prior ? 'pe-add' : !count ? 'pe-remove' : '';
      color.title = !prior ? 'New color' : !count ? 'Removed color' : 'Updated color';
      tr.insertCell().textContent = prior.toLocaleString();
      const minus = tr.insertCell(), plus = tr.insertCell();
      minus.className = 'pe-remove';
      plus.className = 'pe-add';
      minus.textContent = removed ? '−' + removed.toLocaleString() : '—';
      plus.textContent = added ? '+' + added.toLocaleString() : '—';
      tr.insertCell().textContent = count.toLocaleString();
    }
  }
  more();
  const scroller = panel.querySelector('.pe-table') as HTMLElement;
  scroller.onscroll = () => {
    if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 200) more();
  };
  (panel.querySelector('.pe-back') as HTMLElement).onclick = dismiss;
  (panel.querySelector('.pe-confirm') as HTMLElement).onclick = () => { dismiss(); confirm(); };
}
