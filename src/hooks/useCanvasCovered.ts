import { useIsMobile } from './useIsMobile';

/**
 * Dialogs fill small screens, so nothing drawn on the canvas behind them can be
 * seen. Show a CanvasPreview inside the dialog instead.
 */
export function useCanvasCovered(): boolean {
  const isMobile = useIsMobile(); // re-renders when the window turns
  return isMobile || window.innerHeight <= 540;
}
