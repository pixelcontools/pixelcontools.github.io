/**
 * Main-canvas zoom levels. `ViewportState.zoom` is a percentage
 * (100 = actual size) and may be fractional below the smallest preset.
 */

/** Presets used by the − / + buttons, the wheel and the dropdown. */
export const ZOOM_PRESETS = [25, 33, 50, 66, 75, 100, 125, 150, 200, 400, 800, 1600, 3200];

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 3200;

export function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}
