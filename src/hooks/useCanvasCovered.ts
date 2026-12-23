import { usePortraitMode } from './usePortraitMode';

/**
 * Dialogs fill small screens, so nothing drawn on the canvas behind them can be
 * seen. Show a CanvasPreview inside the dialog instead.
 */
export function useCanvasCovered(): boolean {
  const isPortrait = usePortraitMode(); // re-renders when the window turns
  return isPortrait || window.innerHeight <= 540;
}
