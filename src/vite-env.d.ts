/// <reference types="vite/client" />

declare module '*?worker' {
  const workerConstructor: {
    new (): Worker;
  };
  export default workerConstructor;
}

interface Window {
  /** Fit the main canvas to the screen (set by useAutoResetZoom). */
  fitCanvasToScreen?: () => void;
  /** Open the text layer editor, for a new layer or an existing one (set by App). */
  openTextLayerModal?: (layer?: import('./types/compositor.types').Layer) => void;
  /** Open the shape layer editor, for a new layer or an existing one (set by App). */
  openShapeModal?: (layer?: import('./types/compositor.types').Layer) => void;
}
