import { useEffect, useRef, useCallback } from 'react';
import useCompositorStore from '../store/compositorStore';
import { fitZoomForCanvasArea } from '../utils/zoom';

/**
 * Hook that automatically resets zoom to fit canvas when layers appear on an
 * empty canvas. Also auto-crops canvas to layers on first layer add, but not when
 * a project is opened or undo / redo brings layers back: those keep their canvas.
 * Exposes window.fitCanvasToScreen() for other components.
 */
export function useAutoResetZoom() {
  const layers = useCompositorStore((state) => state.project.layers);
  const restored = useCompositorStore((state) => state.project.layers === state._restoredLayers);
  const cropCanvasToLayers = useCompositorStore((state) => state.cropCanvasToLayers);
  const hadLayersRef = useRef(false);

  // Fit-to-screen function that reads latest state
  const fitCanvasToScreen = useCallback(() => {
    // Defer to let DOM/state settle
    setTimeout(() => {
      const state = useCompositorStore.getState();
      const fitZoom = fitZoomForCanvasArea(state.project.canvas.width, state.project.canvas.height);
      state.setViewport({ zoom: fitZoom, panX: 0, panY: 0 });
    }, 50);
  }, []);

  // Expose globally so CanvasSettings (and others) can invoke after crop
  useEffect(() => {
    window.fitCanvasToScreen = fitCanvasToScreen;
    return () => { delete window.fitCanvasToScreen; };
  }, [fitCanvasToScreen]);

  useEffect(() => {
    const hasLayers = layers.length > 0;

    // Trigger crop + zoom reset when transitioning from no layers to having layers
    if (hasLayers && !hadLayersRef.current) {
      hadLayersRef.current = true;

      // First crop the canvas to fit added layers, then fit-to-screen
      const timer = setTimeout(() => {
        if (!restored) cropCanvasToLayers();

        // After crop state settles, fit zoom
        setTimeout(() => {
          const state = useCompositorStore.getState();
          const fitZoom = fitZoomForCanvasArea(state.project.canvas.width, state.project.canvas.height);
          state.setViewport({ zoom: fitZoom, panX: 0, panY: 0 });
        }, 50);
      }, 50);

      return () => clearTimeout(timer);
    }

    // Reset flag when all layers are removed
    if (!hasLayers) {
      hadLayersRef.current = false;
    }
  }, [layers.length, restored, cropCanvasToLayers]);
}
