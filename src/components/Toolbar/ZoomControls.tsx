import useCompositorStore from '../../store/compositorStore';
import { ZOOM_PRESETS, fitZoomForCanvasArea, formatZoom, zoomInStep, zoomOutStep } from '../../utils/zoom';

/**
 * Zoom controls component
 * Provides zoom in/out, reset, and preset zoom levels
 */
function ZoomControls() {
  const viewport = useCompositorStore((state) => state.project.viewport);
  const canvas = useCompositorStore((state) => state.project.canvas);
  const setViewport = useCompositorStore((state) => state.setViewport);

  const ZOOM_LEVELS = ZOOM_PRESETS;

  const handleZoom = (zoomLevel: number) => {
    // console.log(`[DEBUG] Zoom level changed to ${zoomLevel}%`);
    setViewport({ zoom: zoomLevel });
  };

  const handleZoomIn = () => {
    handleZoom(zoomInStep(viewport.zoom));
  };

  const handleZoomOut = () => {
    handleZoom(zoomOutStep(viewport.zoom));
  };

  const handleResetZoom = () => {
    const fitZoom = fitZoomForCanvasArea(canvas.width, canvas.height);
    setViewport({ zoom: fitZoom, panX: 0, panY: 0 });
  };

  return (
    <div className="flex items-center gap-2 bg-canvas-bg rounded px-2 py-1" data-region="zoom-controls">
      <button
        id="btn-zoom-out"
        onClick={handleZoomOut}
        className="px-2 py-1 text-sm font-medium text-gray-300 hover:text-white bg-panel-bg hover:bg-gray-700 rounded transition-colors"
        title="Zoom Out"
        aria-label="Zoom out"
      >
        −
      </button>

      <div className="relative group">
        <button
          id="btn-zoom-level"
          className="px-3 py-1 text-sm font-medium text-gray-300 hover:text-white bg-panel-bg hover:bg-gray-700 rounded transition-colors min-w-16 text-right"
          title="Click to select zoom level"
          aria-label={`Current zoom: ${formatZoom(viewport.zoom)}%`}
        >
          {formatZoom(viewport.zoom)}%
        </button>

        {/* Dropdown menu */}
        <div className="absolute right-0 mt-1 w-24 bg-panel-bg border border-border rounded shadow-lg opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all z-50">
          {ZOOM_LEVELS.map((zoom) => (
            <button
              key={zoom}
              id={`btn-zoom-preset-${zoom}`}
              onClick={() => handleZoom(zoom)}
              className={`w-full text-left px-3 py-1 text-sm transition-colors ${
                viewport.zoom === zoom
                  ? 'bg-blue-600 text-white'
                  : 'text-gray-300 hover:text-white hover:bg-gray-700'
              }`}
              aria-label={`Set zoom to ${zoom}%`}
            >
              {zoom}%
            </button>
          ))}
        </div>
      </div>

      <button
        id="btn-zoom-in"
        onClick={handleZoomIn}
        className="px-2 py-1 text-sm font-medium text-gray-300 hover:text-white bg-panel-bg hover:bg-gray-700 rounded transition-colors"
        title="Zoom In"
        aria-label="Zoom in"
      >
        +
      </button>

      <div className="w-px h-4 bg-border"></div>

      <button
        id="btn-zoom-reset"
        onClick={handleResetZoom}
        className="px-2 py-1 text-xs font-medium text-gray-400 hover:text-gray-300 hover:bg-gray-700 rounded transition-colors"
        title="Fit canvas to screen"
        aria-label="Fit canvas to screen"
      >
        Reset
      </button>
    </div>
  );
}

export default ZoomControls;
