/**
 * Main-canvas zoom levels. `ViewportState.zoom` is a percentage
 * (100 = actual size). Pinch zoom is continuous, and fit, wheel and the
 * − / + steps continue below the smallest preset, so a large image can
 * always be seen whole on a small screen.
 */

/** Presets used by the − / + buttons, the wheel and the dropdown. */
export const ZOOM_PRESETS = [25, 33, 50, 66, 75, 100, 125, 150, 200, 400, 800, 1600, 3200];

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 3200;

/** Factor per step below the smallest preset. */
const SUB_PRESET_STEP = 1.25;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** Keep stored zooms tidy: 0.01 steps below 10%, 0.1 steps above. */
export function roundZoom(zoom: number): number {
  return zoom < 10 ? Math.round(zoom * 100) / 100 : Math.round(zoom * 10) / 10;
}

/** Zoom as shown in the UI, without the % sign: one decimal below 10%, whole numbers above. */
export function formatZoom(zoom: number): string {
  return zoom < 10 ? String(Math.round(zoom * 10) / 10) : String(Math.round(zoom));
}

/** Next zoom in: continuous steps below the presets, then the next preset up. */
export function zoomInStep(current: number): number {
  if (current < ZOOM_PRESETS[0]) {
    return Math.min(ZOOM_PRESETS[0], clampZoom(roundZoom(current * SUB_PRESET_STEP)));
  }
  return ZOOM_PRESETS.find((z) => z > current) ?? MAX_ZOOM;
}

/** Next zoom out: the next preset down, then continuous steps below the presets. */
export function zoomOutStep(current: number): number {
  const lower = [...ZOOM_PRESETS].reverse().find((z) => z < current);
  if (lower !== undefined) return lower;
  return clampZoom(roundZoom(current / SUB_PRESET_STEP));
}

/**
 * Zoom that fits a canvas inside a container. Snaps to the preset one step
 * below the nearest, for breathing room. When even the smallest preset is
 * too big, returns 90% of the exact fit instead of cropping the image.
 */
export function computeFitZoom(containerW: number, containerH: number, canvasW: number, canvasH: number): number {
  if (containerW <= 0 || containerH <= 0 || canvasW <= 0 || canvasH <= 0) return 100;
  const exact = Math.min(containerW / canvasW, containerH / canvasH) * 100;
  const nearest = ZOOM_PRESETS.reduce((prev, curr) =>
    Math.abs(curr - exact) < Math.abs(prev - exact) ? curr : prev
  );
  const index = ZOOM_PRESETS.indexOf(nearest);
  const snapped = index > 0 ? ZOOM_PRESETS[index - 1] : nearest;
  if (snapped <= exact) return snapped;
  return clampZoom(roundZoom(exact * 0.9));
}

/** Fit zoom for the main canvas area (`[data-region="canvas"]`). */
export function fitZoomForCanvasArea(canvasW: number, canvasH: number): number {
  const container = document.querySelector('[data-region="canvas"]');
  if (!container) return 100;
  return computeFitZoom(container.clientWidth, container.clientHeight, canvasW, canvasH);
}
